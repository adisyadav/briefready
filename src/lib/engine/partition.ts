import {
  ChangeProposalSchema,
  type ChangeProposal,
  type EngineResult,
  type Evidence,
  type ProjectState,
  type ReviewFlag,
  type StateChange,
} from "@/lib/contracts";
import { validateProjectState } from "./integrity";
import { applyProposal, validateProposal } from "./proposal";
import {
  classifyReviewFlagKind,
  fail,
  ok,
} from "./shared";

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function partialMatches(
  current: Record<string, unknown>,
  expected: Record<string, unknown>
): boolean {
  for (const [key, value] of Object.entries(expected)) {
    if (value === undefined) continue;
    if (!deepEqual(current[key], value)) return false;
  }
  return true;
}

export interface HeldDependencyGroup {
  rootDecisionIds: string[];
  changeIndices: number[];
  reasons: string[];
}

export interface ProposalPartition {
  applicableProposal: ChangeProposal | null;
  heldProposal: ChangeProposal | null;
  heldGroups: HeldDependencyGroup[];
}

export interface PartitionProposalInput {
  project: ProjectState;
  proposal: ChangeProposal;
}

export interface RebindHeldProposalInput {
  previousProject: ProjectState;
  nextProject: ProjectState;
  heldProposal: ChangeProposal;
}

export interface ApplyIndependentWithHoldInput {
  project: ProjectState;
  proposal: ChangeProposal;
  now: string;
  revisionId: string;
}

export interface ApplyIndependentWithHoldResult {
  project: ProjectState;
  appliedProposal: ChangeProposal | null;
  heldProposal: ChangeProposal | null;
  heldGroups: HeldDependencyGroup[];
  appliedChangesCount: number;
  heldChangesCount: number;
}

const ANAPHORIC_BACK_REF_RE =
  /\b(?:same\s+(?:date|deadline|timeline|change)|new\s+(?:date|deadline|timeline)|revised\s+(?:date|deadline|scope)|above\s+change|that\s+change|this\s+change|both\s+changes|those\s+changes|updated\s+(?:date|deadline|timeline))\b/i;

const MONTH_DAY_RE =
  /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?\b|\b\d{1,2}(?:st|nd|rd|th)?\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/gi;

function evidenceSpansOverlap(a: Evidence, b: Evidence): boolean {
  if (a.sourceId !== b.sourceId) return false;
  return a.start < b.end && b.start < a.end;
}

function getChangeEvidence(change: StateChange): Evidence[] {
  switch (change.type) {
    case "add_item":
      return change.item.evidence;
    case "update_item":
      return change.next.evidence ?? [];
    case "add_decision":
      return change.decision.evidence;
    case "resolve_decision":
      return change.nextAnswer.evidence;
    default:
      return [];
  }
}

function getChangeText(change: StateChange): string {
  switch (change.type) {
    case "add_item":
      return `${change.item.title} ${change.item.description}`;
    case "update_item":
      return `${change.next.title ?? ""} ${change.next.description ?? ""}`;
    case "add_decision":
      return `${change.decision.title} ${change.decision.question}`;
    case "resolve_decision":
      return change.nextAnswer.text ?? "";
    case "add_recommendation":
      return `${change.recommendation.title} ${change.recommendation.description}`;
    case "update_recommendation":
      return `${change.next.title ?? ""} ${change.next.description ?? ""}`;
    default:
      return "";
  }
}

function getChangeItemIds(change: StateChange): string[] {
  switch (change.type) {
    case "add_item":
      return [change.item.id];
    case "update_item":
    case "supersede_item":
      return [change.itemId];
    case "add_decision":
      return [...change.decision.linkedItemIds];
    case "add_dependency":
      return change.dependency.effects
        .filter((e) => e.targetType === "item")
        .map((e) => e.targetId);
    case "update_dependency":
      return (change.next.effects ?? [])
        .filter((e) => e.targetType === "item")
        .map((e) => e.targetId);
    default:
      return [];
  }
}

function getChangeDecisionIds(change: StateChange): string[] {
  switch (change.type) {
    case "add_item":
      return [...change.item.linkedDecisionIds];
    case "update_item":
      return [...(change.next.linkedDecisionIds ?? [])];
    case "add_decision":
      return [change.decision.id];
    case "update_decision":
    case "resolve_decision":
    case "reopen_decision":
      return [change.decisionId];
    case "add_dependency":
      return [
        change.dependency.triggerDecisionId,
        ...change.dependency.effects
          .filter((e) => e.targetType === "decision")
          .map((e) => e.targetId),
      ];
    default:
      return [];
  }
}

function getFlagItemIds(flag: ReviewFlag): string[] {
  return flag.itemId ? [flag.itemId] : [];
}

function isPositiveSelfContainedType(change: StateChange): boolean {
  return (
    change.type === "add_item" ||
    change.type === "update_item" ||
    change.type === "add_decision" ||
    change.type === "add_recommendation" ||
    change.type === "update_recommendation"
  );
}

/**
 * Extracts distinctive proposed target tokens/dates from a pending change's
 * `next` operation so unrelated-looking changes that semantically anchor to
 * the unconfirmed value (e.g. "5 days before August 29") are conservatively held.
 * Used ONLY to HOLD changes — never to establish independence.
 */
function extractPendingTargetReferences(
  project: ProjectState,
  heldDecisionIds: ReadonlySet<string>
): string[] {
  const refs = new Set<string>();
  for (const decisionId of heldDecisionIds) {
    const decision = project.decisions.find((d) => d.id === decisionId);
    const pc = decision?.pendingChange;
    if (!pc || pc.operation.kind !== "revise") continue;
    const nextText = `${pc.operation.next.title ?? ""} ${pc.operation.next.description ?? ""}`;
    for (const m of nextText.matchAll(MONTH_DAY_RE)) {
      refs.add(m[0].toLowerCase().replace(/\s+/g, " ").trim());
    }
    const prevText = `${pc.operation.previous.title ?? ""} ${pc.operation.previous.description ?? ""}`;
    // Distinctive currency/numeric amounts introduced by the pending revision.
    const prevNums = new Set(prevText.match(/\$?\d[\d,]*(?:\.\d+)?/g) ?? []);
    for (const num of nextText.match(/\$?\d[\d,]*(?:\.\d+)?/g) ?? []) {
      if (!prevNums.has(num) && num.length >= 2) {
        refs.add(num.toLowerCase());
      }
    }
  }
  return [...refs];
}

function isNonAdvisoryFlag(flag: ReviewFlag): boolean {
  return classifyReviewFlagKind(flag) !== "advisory";
}

function makeHeldProposalId(baseId: string): string {
  return baseId.endsWith(":held") ? baseId : `${baseId}:held`;
}

function makeApplicableProposalId(baseId: string): string {
  return baseId.endsWith(":independent") ? baseId : `${baseId}:independent`;
}

/**
 * Deterministically partitions a `ChangeProposal` into:
 * - `applicableProposal`: strictly self-contained changes with NO dependency on
 *   any unverified authorization hold, conflict, or conditional-scope gate.
 * - `heldProposal`: authorization-dependent changes plus their full conservative
 *   transitive dependency closure.
 *
 * Preserves original `source` (including `sequence`), evidence, provenance, and
 * `mode: "ai-proposal"`. Never mutates inputs or upgrades authorization.
 */
export function partitionProposalByAuthorization({
  project,
  proposal,
}: PartitionProposalInput): EngineResult<ProposalPartition> {
  const validProject = validateProjectState(project);
  if (!validProject.ok) return validProject;
  const parsedProposal = ChangeProposalSchema.safeParse(proposal);
  if (!parsedProposal.success) {
    return fail("INVALID_SCHEMA", "ChangeProposal failed schema validation.", {
      issues: parsedProposal.error.issues,
    });
  }

  const state = validProject.value;
  const prop = parsedProposal.data;
  if (prop.projectId !== state.id) {
    return fail(
      "PROJECT_MISMATCH",
      `Proposal targets project "${prop.projectId}", expected "${state.id}".`
    );
  }

  const heldIndices = new Set<number>();
  const holdReasons = new Map<number, string[]>();
  const heldDecisionIds = new Set<string>();
  const heldItemIds = new Set<string>();
  const rootDecisionIds = new Set<string>();

  const markHeld = (idx: number, reason: string): void => {
    heldIndices.add(idx);
    const list = holdReasons.get(idx) ?? [];
    if (!list.includes(reason)) list.push(reason);
    holdReasons.set(idx, list);
    const change = prop.changes[idx]!;
    for (const id of getChangeDecisionIds(change)) heldDecisionIds.add(id);
    for (const id of getChangeItemIds(change)) heldItemIds.add(id);
  };

  // 1. Seed held set with unverified pending-change acceptances & their targets.
  prop.changes.forEach((change, idx) => {
    if (change.type === "resolve_decision") {
      const dec = state.decisions.find((d) => d.id === change.decisionId);
      const pc = dec?.pendingChange;
      if (
        dec &&
        pc?.status === "pending" &&
        change.nextAnswer.optionId === pc.acceptOptionId &&
        change.nextAnswer.authorizationBinding?.mode !== "builder-verified"
      ) {
        rootDecisionIds.add(dec.id);
        heldItemIds.add(pc.targetItemId);
        markHeld(
          idx,
          `Pending change "${pc.id}" on decision "${dec.id}" requires explicit builder verification.`
        );
      }
    }
    if (change.type === "update_decision") {
      const dec = state.decisions.find((d) => d.id === change.decisionId);
      const pc = dec?.pendingChange;
      if (
        dec &&
        pc?.status === "pending" &&
        change.next.pendingChange?.status === "applied" &&
        change.next.pendingChange.authorization?.mode !== "builder-verified"
      ) {
        rootDecisionIds.add(dec.id);
        heldItemIds.add(pc.targetItemId);
        markHeld(
          idx,
          `Pending change "${pc.id}" transition requires explicit builder verification.`
        );
      }
    }
  });

  // Also seed from open authorization-hold flags attached to the proposal itself.
  for (const flag of prop.reviewFlags) {
    if (flag.status === "open" && classifyReviewFlagKind(flag) === "authorization-hold") {
      if (flag.decisionId) {
        rootDecisionIds.add(flag.decisionId);
        heldDecisionIds.add(flag.decisionId);
      }
      for (const itemId of getFlagItemIds(flag)) heldItemIds.add(itemId);
    }
  }

  // If nothing requires authorization, the whole proposal is independent.
  if (rootDecisionIds.size === 0 && heldIndices.size === 0) {
    return ok({
      applicableProposal: prop,
      heldProposal: null,
      heldGroups: [],
    });
  }

  // 2. Conservative transitive dependency closure.
  const semanticRefs = extractPendingTargetReferences(state, heldDecisionIds);
  let changed = true;
  while (changed) {
    changed = false;

    // Expand decision/item sets across project.dependencies.
    for (const dep of state.dependencies) {
      if (heldDecisionIds.has(dep.triggerDecisionId)) {
        for (const eff of dep.effects) {
          if (eff.targetType === "item" && !heldItemIds.has(eff.targetId)) {
            heldItemIds.add(eff.targetId);
            changed = true;
          }
          if (eff.targetType === "decision" && !heldDecisionIds.has(eff.targetId)) {
            heldDecisionIds.add(eff.targetId);
            changed = true;
          }
        }
      }
    }

    // Collect evidence spans of currently held changes.
    const heldSpans: Evidence[] = [];
    for (const hIdx of heldIndices) {
      heldSpans.push(...getChangeEvidence(prop.changes[hIdx]!));
    }

    prop.changes.forEach((change, idx) => {
      if (heldIndices.has(idx)) return;

      const cDecIds = getChangeDecisionIds(change);
      const cItemIds = getChangeItemIds(change);

      // (a) Shared decision or item ID.
      if (cDecIds.some((id) => heldDecisionIds.has(id))) {
        markHeld(idx, "Linked to a held decision.");
        changed = true;
        return;
      }
      if (cItemIds.some((id) => heldItemIds.has(id))) {
        markHeld(idx, "Targets or links to a held requirement.");
        changed = true;
        return;
      }

      // (b) Existing open non-advisory review flag on the item/decision.
      const hasBlockingFlag = [...state.reviewFlags, ...prop.reviewFlags].some(
        (flag) =>
          flag.status === "open" &&
          isNonAdvisoryFlag(flag) &&
          ((flag.itemId && cItemIds.includes(flag.itemId)) ||
            (flag.decisionId && cDecIds.includes(flag.decisionId)))
      );
      if (hasBlockingFlag) {
        markHeld(idx, "Associated with an open non-advisory review gate.");
        changed = true;
        return;
      }

      // (c) Overlapping evidence span in the same source.
      const cEvidence = getChangeEvidence(change);
      if (
        cEvidence.some((ev) => heldSpans.some((hev) => evidenceSpansOverlap(ev, hev)))
      ) {
        markHeld(idx, "Shares overlapping client evidence with a held change.");
        changed = true;
        return;
      }

      // (d) Material semantic reference to a held pending change's target value/date.
      const cText = getChangeText(change).toLowerCase();
      if (semanticRefs.some((ref) => cText.includes(ref))) {
        markHeld(idx, "References a value/date controlled by a held pending change.");
        changed = true;
        return;
      }

      // (e) Anaphoric back-reference that could implicitly point to a held change.
      if (ANAPHORIC_BACK_REF_RE.test(cText)) {
        markHeld(idx, "Contains a contextual back-reference that cannot be verified as independent.");
        changed = true;
        return;
      }

      // (f) Require positive justification that the change is self-contained.
      if (!isPositiveSelfContainedType(change)) {
        markHeld(idx, `Change type "${change.type}" is conservatively held alongside pending authorization.`);
        changed = true;
      }
    });
  }

  const applicableChanges: StateChange[] = [];
  const heldChanges: StateChange[] = [];
  const heldChangeIndices: number[] = [];

  prop.changes.forEach((change, idx) => {
    if (heldIndices.has(idx)) {
      heldChanges.push(change);
      heldChangeIndices.push(idx);
    } else {
      applicableChanges.push(change);
    }
  });

  if (applicableChanges.length === 0) {
    return ok({
      applicableProposal: null,
      heldProposal: prop,
      heldGroups: [
        {
          rootDecisionIds: [...rootDecisionIds],
          changeIndices: heldChangeIndices,
          reasons: [...new Set([...holdReasons.values()].flat())],
        },
      ],
    });
  }

  // Partition proposal reviewFlags strictly by whether they attach to held items/decisions.
  const isHeldFlag = (flag: ReviewFlag): boolean =>
    (flag.decisionId != null && heldDecisionIds.has(flag.decisionId)) ||
    (flag.itemId != null && heldItemIds.has(flag.itemId)) ||
    classifyReviewFlagKind(flag) === "authorization-hold";

  const applicableFlags = prop.reviewFlags.filter((f) => !isHeldFlag(f));
  const heldFlags = prop.reviewFlags.filter(isHeldFlag);

  const applicableProposal: ChangeProposal = {
    ...prop,
    id: makeApplicableProposalId(prop.id),
    changes: applicableChanges,
    reviewFlags: applicableFlags,
  };

  const heldProposal: ChangeProposal = {
    ...prop,
    id: makeHeldProposalId(prop.id),
    changes: heldChanges,
    reviewFlags: heldFlags,
  };

  return ok({
    applicableProposal,
    heldProposal,
    heldGroups: [
      {
        rootDecisionIds: [...rootDecisionIds],
        changeIndices: heldChangeIndices,
        reasons: [...new Set([...holdReasons.values()].flat())],
      },
    ],
  });
}

/**
 * Safely rebinds a retained `heldProposal` to `nextProject` after applying the
 * disjoint independent portion of the original proposal.
 *
 * - Never upgrades `mode: "ai-proposal"` authorization.
 * - Preserves original `source` (including canonical `sequence`), evidence, and provenance.
 * - Fails closed if any precondition snapshot changed or a held `pendingChange` was invalidated.
 */
export function rebindHeldProposal({
  previousProject,
  nextProject,
  heldProposal,
}: RebindHeldProposalInput): EngineResult<ChangeProposal> {
  const validPrev = validateProjectState(previousProject);
  if (!validPrev.ok) return validPrev;
  const validNext = validateProjectState(nextProject);
  if (!validNext.ok) return validNext;
  const parsedHeld = ChangeProposalSchema.safeParse(heldProposal);
  if (!parsedHeld.success) {
    return fail("INVALID_SCHEMA", "Held ChangeProposal failed schema validation.", {
      issues: parsedHeld.error.issues,
    });
  }

  const prev = validPrev.value;
  const next = validNext.value;
  const held = parsedHeld.data;

  if (held.projectId !== next.id || prev.id !== next.id) {
    return fail("PROJECT_MISMATCH", "Held proposal project does not match target state.");
  }

  // Verify every held item/decision precondition still matches nextProject.
  for (const change of held.changes) {
    if (change.type === "update_item") {
      const current = next.items.find((i) => i.id === change.itemId);
      if (
        !current ||
        !partialMatches(
          current as unknown as Record<string, unknown>,
          change.previous as unknown as Record<string, unknown>
        )
      ) {
        return fail(
          "INVALID_TRANSITION",
          `Cannot rebind held change for item "${change.itemId}": precondition no longer matches.`
        );
      }
    }
    if (change.type === "resolve_decision") {
      const current = next.decisions.find((d) => d.id === change.decisionId);
      if (!current || current.status !== change.previousStatus) {
        return fail(
          "INVALID_TRANSITION",
          `Cannot rebind held resolution for decision "${change.decisionId}": decision status changed.`
        );
      }
      if (
        current.pendingChange?.status !== "pending" &&
        change.nextAnswer.authorizationBinding
      ) {
        return fail(
          "INVALID_TRANSITION",
          `Cannot rebind held pending change for decision "${change.decisionId}": pending change is no longer pending.`
        );
      }
    }
    if (change.type === "update_decision") {
      const current = next.decisions.find((d) => d.id === change.decisionId);
      if (
        !current ||
        !partialMatches(
          current as unknown as Record<string, unknown>,
          change.previous as unknown as Record<string, unknown>
        )
      ) {
        return fail(
          "INVALID_TRANSITION",
          `Cannot rebind held decision update for "${change.decisionId}": precondition no longer matches.`
        );
      }
    }
  }

  const rebound: ChangeProposal = {
    ...held,
    id: makeHeldProposalId(held.id),
    baseVersion: next.version,
  };

  // Validate structural integrity of the rebound proposal against nextProject
  // (expecting unverified authorization hold to remain enforced).
  const check = validateProposal({ project: next, proposal: rebound });
  if (
    !check.ok &&
    !check.error.message.includes("builder-verified AuthorizationBinding")
  ) {
    return check;
  }

  return ok(rebound);
}

/**
 * Shared engine orchestration path for partial application of mixed proposals.
 * Used identically by the frontend workflow and evaluation harness.
 *
 * - Keeps `applyProposal` strictly atomic.
 * - Preserves one canonical source identity and sequence across both transactions.
 * - Fails closed without returning a partially applied state if rebinding fails.
 */
export function applyIndependentChangesWithHold({
  project,
  proposal,
  now,
  revisionId,
}: ApplyIndependentWithHoldInput): EngineResult<ApplyIndependentWithHoldResult> {
  const partitioned = partitionProposalByAuthorization({ project, proposal });
  if (!partitioned.ok) return partitioned;

  const { applicableProposal, heldProposal, heldGroups } = partitioned.value;

  // Nothing held: apply the full proposal atomically.
  if (!heldProposal) {
    const applied = applyProposal({ project, proposal, now, revisionId });
    if (!applied.ok) return applied;
    return ok(
      {
        project: applied.value,
        appliedProposal: proposal,
        heldProposal: null,
        heldGroups: [],
        appliedChangesCount: proposal.changes.length,
        heldChangesCount: 0,
      },
      applied.warnings
    );
  }

  // Nothing independent: hold everything untouched without mutating state.
  if (!applicableProposal) {
    return ok({
      project,
      appliedProposal: null,
      heldProposal,
      heldGroups,
      appliedChangesCount: 0,
      heldChangesCount: heldProposal.changes.length,
    });
  }

  // Apply only the strictly independent portion via the atomic primitive.
  const applied = applyProposal({
    project,
    proposal: applicableProposal,
    now,
    revisionId,
  });
  if (!applied.ok) return applied;

  // Rebind the retained held proposal to the new state version; fail closed on error.
  const rebound = rebindHeldProposal({
    previousProject: project,
    nextProject: applied.value,
    heldProposal,
  });
  if (!rebound.ok) return rebound;

  return ok(
    {
      project: applied.value,
      appliedProposal: applicableProposal,
      heldProposal: rebound.value,
      heldGroups,
      appliedChangesCount: applicableProposal.changes.length,
      heldChangesCount: rebound.value.changes.length,
    },
    applied.warnings
  );
}
