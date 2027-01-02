import {
  IsoTimestampSchema,
  SourceSchema,
  type CreateProjectStateInput,
  type Decision,
  type Dependency,
  type EngineResult,
  type Item,
  type ProjectState,
  type Recommendation,
  type ReviewFlag,
  type Revision,
} from "@/lib/contracts";
import { verifyEvidence } from "./evidence";
import { validateExtraction } from "./extraction";
import { buildMissingDecisionsFromTemplates } from "./gaps";
import { validateProjectState } from "./integrity";
import {
  createSequentialIdFactory,
  fail,
  isBlockedByUnresolvedBudgetConflict,
  ok,
  preserveNumericBudgetQualifier,
  unique,
} from "./shared";

/**
 * Constructs an authoritative ProjectState from a verified ExtractionDraft.
 *
 * - Canonical IDs are generated independently of AI temporary IDs.
 * - All temporary references are mapped to canonical IDs.
 * - Items enter with `provenance: "client-quoted"`, `lifecycle: "active"`,
 *   and `reviewStatus: "pending"`.
 * - Decisions enter as `status: "open"`, `answer: null`.
 * - Recommendations enter as `status: "pending"`, strictly separate from items.
 * - Adaptive domain checklists and dependency execution are intentionally
 *   deferred to subsequent engine milestones.
 */
export function createProjectState(
  input: CreateProjectStateInput
): EngineResult<ProjectState> {
  if (typeof input.projectId !== "string" || input.projectId.trim().length === 0) {
    return fail("INVALID_SCHEMA", "projectId must be a non-empty string.");
  }

  const parsedNow = IsoTimestampSchema.safeParse(input.now);
  if (!parsedNow.success) {
    return fail("INVALID_SCHEMA", "now must be a valid ISO timestamp.", {
      issues: parsedNow.error.issues,
    });
  }

  const parsedSource = SourceSchema.safeParse(input.source);
  if (!parsedSource.success) {
    return fail("INVALID_SCHEMA", "Invalid source record.", {
      issues: parsedSource.error.issues,
    });
  }

  if (parsedSource.data.sequence !== undefined && parsedSource.data.sequence !== 1) {
    return fail(
      "INVALID_SCHEMA",
      `Initial source sequence must be 1 when supplied, received ${parsedSource.data.sequence}.`
    );
  }
  const source = { ...parsedSource.data, sequence: 1 };
  const checked = validateExtraction(source, input.draft);
  if (!checked.ok) {
    return checked;
  }

  const { draft, reviewFlags: rawFlags } = checked.value;
  const warnings = [...checked.warnings];
  const nextId = createSequentialIdFactory();

  // Map temporary IDs to engine-owned canonical IDs.
  const itemIdMap = new Map<string, string>();
  for (const item of draft.items) {
    itemIdMap.set(item.tempId, nextId("item"));
  }

  const decisionIdMap = new Map<string, string>();
  const optionIdMap = new Map<string, string>();
  for (const decision of draft.decisions) {
    decisionIdMap.set(decision.tempId, nextId("dec"));
    for (const option of decision.options) {
      optionIdMap.set(`${decision.tempId}::${option.tempId}`, nextId("opt"));
    }
  }

  // Build canonical items.
  const items: Item[] = [];
  for (const candidate of draft.items) {
    const evResult = verifyEvidence(source, candidate.evidenceQuotes);
    if (!evResult.ok) return evResult;
    if (evResult.value.verified.length === 0) {
      warnings.push(
        `Skipped item "${candidate.title}" during state construction: evidence could not be re-verified.`
      );
      continue;
    }

    const canonicalId = itemIdMap.get(candidate.tempId)!;
    const linkedDecisionIds = unique(
      candidate.linkedDecisionTempIds
        .map((tempId) => decisionIdMap.get(tempId))
        .filter((id): id is string => id !== undefined)
    );

    const srcMap = new Map([[source.id, source]]);
    items.push({
      id: canonicalId,
      title: candidate.title,
      description: preserveNumericBudgetQualifier(
        candidate.title,
        candidate.description,
        evResult.value.verified,
        srcMap
      ),
      provenance: "client-quoted",
      commitment: candidate.commitment,
      specStatus: candidate.specStatus,
      lifecycle: "active",
      reviewStatus: "pending",
      evidence: evResult.value.verified,
      linkedDecisionIds,
    });
  }

  // Build canonical decisions.
  const decisions: Decision[] = [];
  for (const candidate of draft.decisions) {
    const evResult = verifyEvidence(source, candidate.evidenceQuotes);
    if (!evResult.ok) return evResult;

    const canonicalId = decisionIdMap.get(candidate.tempId)!;
    const linkedItemIds = unique(
      candidate.linkedItemTempIds
        .map((tempId) => itemIdMap.get(tempId))
        .filter((id): id is string => id !== undefined)
    );

    decisions.push({
      id: canonicalId,
      title: candidate.title,
      question: candidate.question,
      linkedItemIds,
      evidence: evResult.value.verified,
      origin: candidate.origin,
      impact: candidate.impact,
      status: "open",
      options: candidate.options.map((opt) => ({
        id: optionIdMap.get(`${candidate.tempId}::${opt.tempId}`)!,
        label: opt.label,
      })),
      answer: null,
    });
  }

  // Build canonical dependencies (rules stored only; execution deferred).
  const dependencies: Dependency[] = [];
  for (const candidate of draft.dependencies) {
    const triggerDecisionId = decisionIdMap.get(candidate.triggerDecisionTempId);
    const optionId = optionIdMap.get(
      `${candidate.triggerDecisionTempId}::${candidate.condition.optionTempId}`
    );
    if (!triggerDecisionId || !optionId) continue;

    const effects: Dependency["effects"] = [];
    for (const effect of candidate.effects) {
      if (effect.targetType === "item") {
        const targetId = itemIdMap.get(effect.targetTempId);
        if (targetId) {
          effects.push({
            targetType: "item",
            targetId,
            action: effect.action,
          });
        }
      } else {
        const targetId = decisionIdMap.get(effect.targetTempId);
        if (targetId) {
          effects.push({
            targetType: "decision",
            targetId,
            action: effect.action,
          });
        }
      }
    }

    if (effects.length === 0) continue;

    dependencies.push({
      id: nextId("dep"),
      triggerDecisionId,
      condition: {
        operator: candidate.condition.operator,
        optionId,
      },
      effects,
    });
  }

  // Build separate recommendations.
  const recommendations: Recommendation[] = draft.recommendations.map((rec) => ({
    id: nextId("rec"),
    title: rec.title,
    description: rec.description,
    category: rec.category,
    status: "pending",
  }));

  // Map review flag item references from tempId to canonical itemId.
  const reviewFlags: ReviewFlag[] = rawFlags.map((flag) => ({
    id: flag.id,
    itemId: flag.itemId ? (itemIdMap.get(flag.itemId) ?? null) : null,
    reason: flag.reason,
    status: flag.status,
  }));

  const initialRevision: Revision = {
    id: nextId("rev"),
    sourceId: source.id,
    createdAt: parsedNow.data,
    summary: "Initial project state created from source.",
    changes: [],
  };

  const state: ProjectState = {
    schemaVersion: 1,
    id: input.projectId,
    title: draft.projectTitle,
    version: 1,
    createdAt: parsedNow.data,
    updatedAt: parsedNow.data,
    sources: [source],
    items,
    decisions,
    dependencies,
    recommendations,
    revisions: [initialRevision],
    reviewFlags,
  };

  // Append domain-aware missing decisions idempotently (never duplicating AI decisions).
  const missingDecisions = buildMissingDecisionsFromTemplates(state);
  const conflictFlags: ReviewFlag[] = [];
  let flagIdx = reviewFlags.length + 1;
  for (const item of items) {
    if (isBlockedByUnresolvedBudgetConflict(item, state)) {
      conflictFlags.push({
        id: `flag_conflict_${flagIdx++}`,
        itemId: item.id,
        reason: `Conflicting budget commitment "${item.title}" is linked to an open ambiguity/tension decision over competing amounts. Resolve the conflict before treating as finalized scope.`,
        status: "open",
        kind: "advisory",
      });
    }
  }
  const enrichedState: ProjectState =
    missingDecisions.length > 0 || conflictFlags.length > 0
      ? {
          ...state,
          decisions: [...state.decisions, ...missingDecisions],
          reviewFlags: [...state.reviewFlags, ...conflictFlags],
        }
      : state;

  const integrity = validateProjectState(enrichedState);
  if (!integrity.ok) {
    return integrity;
  }

  return ok(integrity.value, [...warnings, ...integrity.warnings]);
}
