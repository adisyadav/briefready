import {
  IsoTimestampSchema,
  type EngineResult,
  type ProjectState,
  type Revision,
  type StateChange,
} from "@/lib/contracts";
import { propagateDependenciesInternal } from "./dependencies";
import {
  buildMissingDecisionsFromTemplates,
  reconcileDecisionLifecycle,
} from "./gaps";
import { validateProjectState } from "./integrity";
import { ensureSourceSequences, fail, ok } from "./shared";

export interface CommitMeta {
  changes: StateChange[];
  summary: string;
  sourceId?: string | null;
  now: string;
  revisionId: string;
}

/**
 * Atomic state transaction helper.
 *
 * - Validates `now` and checks `revisionId` uniqueness.
 * - Runs DecisionGraph propagation against the previous state.
 * - Appends any newly relevant adaptive gap decisions idempotently.
 * - Records direct + dependency-driven changes in a single Revision entry.
 * - Increments `version` exactly once per successful transaction.
 * - Validates the resulting state before returning; on any failure, returns
 *   a structured error leaving the original state untouched.
 */
export function commitTransaction(
  previous: ProjectState,
  nextPartial: Partial<ProjectState>,
  meta: CommitMeta
): EngineResult<ProjectState> {
  const parsedNow = IsoTimestampSchema.safeParse(meta.now);
  if (!parsedNow.success) {
    return fail("INVALID_SCHEMA", "Transaction timestamp must be a valid ISO datetime.");
  }

  if (previous.revisions.some((rev) => rev.id === meta.revisionId)) {
    return fail(
      "DUPLICATE_ID",
      `Revision ID "${meta.revisionId}" already exists in project "${previous.id}".`
    );
  }

  const rawSources = nextPartial.sources ?? previous.sources;
  const normalizedSources = ensureSourceSequences(rawSources);

  const candidate: ProjectState = {
    ...previous,
    ...nextPartial,
    sources: normalizedSources,
    version: previous.version + 1,
    updatedAt: parsedNow.data,
  };

  const propagated = propagateDependenciesInternal(candidate, previous);
  if (!propagated.ok) {
    return propagated;
  }

  const reconciled = reconcileDecisionLifecycle(propagated.value.state);

  const missingDecisions = buildMissingDecisionsFromTemplates(reconciled);
  const withGaps: ProjectState =
    missingDecisions.length > 0
      ? {
          ...reconciled,
          decisions: [...reconciled.decisions, ...missingDecisions],
        }
      : reconciled;

  const revision: Revision = {
    id: meta.revisionId,
    sourceId: meta.sourceId ?? null,
    createdAt: parsedNow.data,
    summary: meta.summary,
    changes: [...meta.changes, ...propagated.value.changes],
  };

  const finalState: ProjectState = {
    ...withGaps,
    reviewFlags:
      propagated.value.conflictFlags.length > 0
        ? [...withGaps.reviewFlags, ...propagated.value.conflictFlags]
        : withGaps.reviewFlags,
    revisions: [...previous.revisions, revision],
  };

  const verified = validateProjectState(finalState);
  if (!verified.ok) {
    return verified;
  }

  return ok(verified.value, [
    ...propagated.value.warnings,
    ...verified.warnings,
  ]);
}
