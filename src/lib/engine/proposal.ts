import {
  ChangeProposalSchema,
  ReplyDraftSchema,
  SourceSchema,
  type ApplyProposalInput,
  type BuildProposalFromReplyInput,
  type ChangeProposal,
  type Decision,
  type Dependency,
  type EngineResult,
  type Evidence,
  type Item,
  type ProjectState,
  type Recommendation,
  type ReviewFlag,
  type StateChange,
  type ValidateProposalInput,
} from "@/lib/contracts";
import { hasDependencyCycle } from "./dependencies";
import { verifyEvidence, verifyEvidenceWithRecovery } from "./evidence";
import { validateProjectState } from "./integrity";
import {
  canBeClientConfirmed,
  checkPendingChangeAuthorization,
  classifyReviewFlagKind,
  detectContextualSignals,
  ensureSourceSequences,
  fail,
  fingerprintOperation,
  hasExactEvidenceSpan,
  isAdequateItemEvidence,
  nextSourceSequence,
  ok,
  preserveNumericBudgetQualifier,
  resolveEditedProvenance,
  sentenceContextAround,
  unique,
} from "./shared";
import { commitTransaction } from "./transaction";

function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, current: unknown) => {
    if (current && typeof current === "object" && !Array.isArray(current)) {
      return Object.fromEntries(
        Object.entries(current as Record<string, unknown>).sort(([a], [b]) =>
          a < b ? -1 : a > b ? 1 : 0
        )
      );
    }
    return current;
  });
}

function nextUniqueId(existing: Set<string>, prefix: string): string {
  let index = 1;
  while (existing.has(`${prefix}_${index}`)) {
    index++;
  }
  const id = `${prefix}_${index}`;
  existing.add(id);
  return id;
}

function partialMatches(
  current: Record<string, unknown>,
  expected: Record<string, unknown>
): boolean {
  for (const [key, value] of Object.entries(expected)) {
    if (value === undefined) continue;
    if (canonicalJson(current[key]) !== canonicalJson(value)) {
      return false;
    }
  }
  return true;
}

const STOP_WORDS_FOR_CLAUSE = new Set([
  "the", "and", "for", "with", "that", "this", "from", "will", "want", "need",
  "have", "keep", "same", "your", "our", "are", "was", "now", "can", "you",
  "into", "also", "then", "than", "just", "quick", "update", "client", "send",
  "actually", "instead",
]);

function significantTokens(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    .split(/[^a-z0-9]+/i)
    .filter((t) => t.length >= 3 && !STOP_WORDS_FOR_CLAUSE.has(t));
  return new Set(tokens);
}

const SHARED_CLAUSE_CONDITION_RE =
  /\b(?:except(?:\s+for)?|unless|provided\s+that|subject\s+to|if\s+(?:approved|confirmed|budget|sales|management|board|client|we\s+get\s+approval|they\s+approve))\b/i;

/**
 * Isolates a single coordinated clause (split on `, and ` or `; `) when a
 * reply update's tokens unambiguously match only one side of the sentence.
 * Falls back conservatively to the full sentence whenever matching is ambiguous
 * or when the sentence contains a potentially shared trailing condition,
 * approval gate, or exception.
 */
function isolatedClauseForUpdate(
  sourceText: string,
  span: Evidence,
  targetText: string
): string {
  const sentence = sentenceContextAround(sourceText, span.start, span.end);
  if (SHARED_CLAUSE_CONDITION_RE.test(sentence)) return sentence;
  const parts = sentence
    .split(/,\s+and\s+|;\s+/i)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (parts.length < 2) return sentence;

  const targetTokens = significantTokens(targetText);
  if (targetTokens.size === 0) return sentence;

  const matchedPartIndices: number[] = [];
  for (let i = 0; i < parts.length; i++) {
    const partTokens = significantTokens(parts[i]!);
    let overlap = 0;
    for (const tok of targetTokens) {
      if (partTokens.has(tok)) overlap++;
    }
    if (overlap > 0) matchedPartIndices.push(i);
  }

  if (matchedPartIndices.length === 1) {
    return parts[matchedPartIndices[0]!]!;
  }
  return sentence;
}

function hasStrongUncertaintyOrConditional(
  sourceText: string,
  spans: readonly Evidence[],
  targetText?: string
): string[] {
  const hits = new Set<string>();
  for (const ev of spans) {
    const context = targetText
      ? isolatedClauseForUpdate(sourceText, ev, targetText)
      : sentenceContextAround(sourceText, ev.start, ev.end);
    for (const signal of detectContextualSignals(context)) {
      hits.add(signal.kind);
    }
  }
  return [...hits];
}

/**
 * ClarifyLoop: Converts untrusted ReplyDraft candidates into a reviewable
 * ChangeProposal bound to `project.id` and `project.version`.
 *
 * Does not mutate `project`, apply changes, or make AI calls.
 */
export function buildProposalFromReply({
  project,
  source,
  replyDraft,
  proposalId,
}: BuildProposalFromReplyInput): EngineResult<ChangeProposal> {
  const validProject = validateProjectState(project);
  if (!validProject.ok) return validProject;

  if (typeof proposalId !== "string" || proposalId.trim().length === 0) {
    return fail("INVALID_SCHEMA", "proposalId must be a non-empty string.");
  }

  const parsedSource = SourceSchema.safeParse(source);
  if (!parsedSource.success) {
    return fail("INVALID_SCHEMA", "Invalid reply source record.", {
      issues: parsedSource.error.issues,
    });
  }

  const parsedDraft = ReplyDraftSchema.safeParse(replyDraft);
  if (!parsedDraft.success) {
    return fail("INVALID_SCHEMA", "Reply draft failed schema validation.", {
      issues: parsedDraft.error.issues,
    });
  }

  const state = validProject.value;
  const normalizedProjectSources = ensureSourceSequences(state.sources);
  const expectedSeq = nextSourceSequence(normalizedProjectSources);
  if (
    parsedSource.data.sequence !== undefined &&
    parsedSource.data.sequence !== expectedSeq
  ) {
    return fail(
      "INVALID_SCHEMA",
      `Reply source sequence must be ${expectedSeq}, received ${parsedSource.data.sequence}.`
    );
  }
  const replySource = { ...parsedSource.data, sequence: expectedSeq };
  const draft = parsedDraft.data;

  if (state.sources.some((s) => s.id === replySource.id)) {
    return fail(
      "DUPLICATE_ID",
      `Source ID "${replySource.id}" already exists in project "${state.id}".`
    );
  }

  const allIds = new Set<string>([
    ...state.items.map((i) => i.id),
    ...state.decisions.map((d) => d.id),
    ...state.recommendations.map((r) => r.id),
    ...state.dependencies.map((d) => d.id),
  ]);
  const flagIds = new Set<string>(state.reviewFlags.map((f) => f.id));

  const changes: StateChange[] = [];
  const reviewFlags: ReviewFlag[] = [];
  const warnings: string[] = [];

  const pushFlag = (
    itemId: string | null,
    reason: string,
    kind?: ReviewFlag["kind"],
    decisionId?: string | null
  ) => {
    const resolvedKind =
      kind ??
      classifyReviewFlagKind({
        id: "tmp",
        itemId,
        reason,
        status: "open",
        ...(decisionId !== undefined ? { decisionId } : {}),
      });
    reviewFlags.push({
      id: nextUniqueId(flagIds, "flag_reply"),
      itemId,
      reason,
      status: "open",
      kind: resolvedKind,
      ...(decisionId !== undefined ? { decisionId } : {}),
    });
  };

  // 1. New items
  const newItemIdMap = new Map<string, string>();
  for (const candidate of draft.newItems) {
    const evResult = verifyEvidenceWithRecovery(replySource, candidate.evidenceQuotes);
    if (!evResult.ok) return evResult;

    if (evResult.value.verified.length === 0) {
      const msg = `Quarantined reply item "${candidate.title}": no verbatim evidence matched the reply.`;
      pushFlag(null, msg);
      warnings.push(msg);
      continue;
    }

    if (evResult.value.recovered.length > 0) {
      for (const rec of evResult.value.recovered) {
        const msg = `Recovered exact evidence for reply item "${candidate.title}" (${rec.recoveryKind}): original "${rec.originalQuote}" -> verified "${rec.recoveredQuote}".`;
        pushFlag(null, msg);
        warnings.push(msg);
      }
    }

    const itemId = nextUniqueId(allIds, "item_reply");
    newItemIdMap.set(candidate.tempId, itemId);

    const signals = hasStrongUncertaintyOrConditional(
      replySource.text,
      evResult.value.verified
    );
    if (evResult.warnings.length > 0) {
      warnings.push(...evResult.warnings);
      for (const w of evResult.warnings) pushFlag(itemId, w);
    }
    if (signals.length > 0) {
      const msg = `Contextual signal (${signals.join(", ")}) detected for reply item "${candidate.title}". Review before confirming.`;
      pushFlag(itemId, msg);
      warnings.push(msg);
    }
    if (!evResult.value.verified.some((ev) => isAdequateItemEvidence(ev, replySource))) {
      const msg = `Evidence quote for "${candidate.title}" is too short or non-informative to support an agreed requirement. Provide a more specific client quote.`;
      pushFlag(itemId, msg);
      warnings.push(msg);
    }

    const validDecisionIds = unique(
      candidate.linkedDecisionTempIds.filter((id) =>
        state.decisions.some((d) => d.id === id)
      )
    );

    const newItem: Item = {
      id: itemId,
      title: candidate.title,
      description: preserveNumericBudgetQualifier(
        candidate.title,
        candidate.description,
        evResult.value.verified,
        new Map([[replySource.id, replySource]])
      ),
      provenance: "client-quoted",
      commitment: candidate.commitment,
      specStatus: candidate.specStatus,
      lifecycle: "active",
      reviewStatus: "pending",
      evidence: evResult.value.verified,
      linkedDecisionIds: validDecisionIds,
    };

    changes.push({ type: "add_item", item: newItem });
  }

  // 2. Updates / withdrawals (supersede) of existing items
  for (const update of draft.itemUpdates) {
    const existing = state.items.find((i) => i.id === update.targetItemId);
    if (!existing) {
      const msg = `Ignored reply update targeting unknown item "${update.targetItemId}".`;
      pushFlag(null, msg);
      warnings.push(msg);
      continue;
    }
    if (existing.lifecycle === "superseded") {
      const msg = `Ignored reply update targeting already superseded item "${existing.id}".`;
      pushFlag(existing.id, msg);
      warnings.push(msg);
      continue;
    }

    const evResult = verifyEvidenceWithRecovery(replySource, update.evidenceQuotes);
    if (!evResult.ok) return evResult;
    if (evResult.value.verified.length === 0) {
      const msg = `Quarantined reply update for item "${existing.title}": no verbatim evidence matched the reply.`;
      pushFlag(existing.id, msg);
      warnings.push(msg);
      continue;
    }

    const signals = hasStrongUncertaintyOrConditional(
      replySource.text,
      evResult.value.verified,
      `${existing.title} ${update.title ?? ""} ${update.description ?? ""}`
    );
    const isUncertainOrConditional =
      signals.includes("uncertainty") || signals.includes("conditional");

    if (evResult.warnings.length > 0) {
      warnings.push(...evResult.warnings);
      for (const w of evResult.warnings) pushFlag(existing.id, w);
    }

    if (update.supersede) {
      if (isUncertainOrConditional) {
        const duplicatePending = state.decisions.some(
          (d) =>
            d.status === "open" &&
            d.pendingChange?.status === "pending" &&
            d.pendingChange.targetItemId === existing.id &&
            d.pendingChange.operation.kind === "supersede"
        );
        if (duplicatePending) {
          const msg = `Skipped duplicate pending withdrawal for "${existing.title}"; an open clarification decision already exists.`;
          pushFlag(existing.id, msg);
          warnings.push(msg);
          continue;
        }
        const msg = `Withdrawal of "${existing.title}" held open: reply contains ${signals.join(", ")} signal(s). Item remains active pending clarification.`;
        pushFlag(existing.id, msg, "advisory");
        warnings.push(msg);
        const keepOptId = nextUniqueId(allIds, "opt_reply");
        const acceptOptId = nextUniqueId(allIds, "opt_reply");
        changes.push({
          type: "add_decision",
          decision: {
            id: nextUniqueId(allIds, "dec_reply"),
            title: `Confirm withdrawal of "${existing.title}"`,
            question: `Should "${existing.title}" be kept in scope or removed?`,
            linkedItemIds: [existing.id],
            evidence: evResult.value.verified,
            origin: "ambiguity",
            impact: "effort-shaping",
            status: "open",
            options: [
              { id: keepOptId, label: "Keep requirement" },
              { id: acceptOptId, label: "Remove requirement" },
            ],
            answer: null,
            pendingChange: {
              id: nextUniqueId(allIds, "pchg"),
              targetItemId: existing.id,
              acceptOptionId: acceptOptId,
              operation: {
                kind: "supersede",
                previousLifecycle: existing.lifecycle,
              },
              proposalEvidence: evResult.value.verified,
              status: "pending",
            },
          },
        });
        continue;
      }

      if (signals.length > 0) {
        const msg = `Contextual signal (${signals.join(", ")}) detected on withdrawal of "${existing.title}". Verify before applying.`;
        pushFlag(existing.id, msg);
        warnings.push(msg);
      }

      changes.push({
        type: "supersede_item",
        itemId: existing.id,
        supersededByItemId: null,
        previousLifecycle: existing.lifecycle,
        nextLifecycle: "superseded",
      });
      // Retire open advisory flags tied to the superseded item (preserving audit history).
      // Persistent gates (authorization-hold, conditional-scope, conflict) are NOT auto-closed.
      for (const fl of state.reviewFlags) {
        if (fl.status === "open" && fl.itemId === existing.id) {
          const flKind = fl.kind ?? classifyReviewFlagKind(fl);
          if (flKind === "advisory") {
            changes.push({
              type: "resolve_review_flag",
              flagId: fl.id,
              previousStatus: "open",
              nextStatus: "resolved",
            });
          }
        }
      }
      continue;
    }

    if (isUncertainOrConditional) {
      const duplicatePending = state.decisions.some(
        (d) =>
          d.status === "open" &&
          d.pendingChange?.status === "pending" &&
          d.pendingChange.targetItemId === existing.id &&
          d.pendingChange.operation.kind === "revise" &&
          d.pendingChange.operation.next.title === update.title
      );
      if (duplicatePending) {
        const msg = `Skipped duplicate pending revision for "${existing.title}"; an open clarification decision already exists.`;
        pushFlag(existing.id, msg);
        warnings.push(msg);
        continue;
      }
      const msg = `Revision of "${existing.title}" held open: reply contains ${signals.join(", ")} signal(s). Existing requirement remains unchanged pending confirmation.`;
      pushFlag(existing.id, msg, "advisory");
      warnings.push(msg);
      const keepOptId = nextUniqueId(allIds, "opt_reply");
      const acceptOptId = nextUniqueId(allIds, "opt_reply");
      const prevFields: Record<string, unknown> = {};
      const nextFields: Record<string, unknown> = {};
      if (update.title !== undefined && update.title !== existing.title) {
        prevFields.title = existing.title;
        nextFields.title = update.title;
      }
      if (
        update.description !== undefined &&
        update.description !== existing.description
      ) {
        prevFields.description = existing.description;
        nextFields.description = update.description;
      }
      if (
        update.commitment !== undefined &&
        update.commitment !== existing.commitment
      ) {
        prevFields.commitment = existing.commitment;
        nextFields.commitment = update.commitment;
      }
      if (
        update.specStatus !== undefined &&
        update.specStatus !== existing.specStatus
      ) {
        prevFields.specStatus = existing.specStatus;
        nextFields.specStatus = update.specStatus;
      }
      changes.push({
        type: "add_decision",
        decision: {
          id: nextUniqueId(allIds, "dec_reply"),
          title: `Confirm proposed revision to "${existing.title}"`,
          question: `Should "${existing.title}" stay as agreed or be updated${update.title ? ` to "${update.title}"` : ""}?`,
          linkedItemIds: [existing.id],
          evidence: evResult.value.verified,
          origin: "ambiguity",
          impact: "effort-shaping",
          status: "open",
          options: [
            { id: keepOptId, label: "Keep current requirement" },
            { id: acceptOptId, label: "Apply proposed revision" },
          ],
          answer: null,
          pendingChange: {
            id: nextUniqueId(allIds, "pchg"),
            targetItemId: existing.id,
            acceptOptionId: acceptOptId,
            operation: {
              kind: "revise",
              previous: prevFields,
              next: nextFields,
            },
            proposalEvidence: evResult.value.verified,
            status: "pending",
          },
        },
      });
      continue;
    }

    if (signals.length > 0) {
      const msg = `Contextual signal (${signals.join(", ")}) detected for reply update on "${existing.title}". Review before confirming.`;
      pushFlag(existing.id, msg);
      warnings.push(msg);
    }

    const previous: Record<string, unknown> = {};
    const next: Record<string, unknown> = {};

    if (update.title !== undefined && update.title !== existing.title) {
      previous.title = existing.title;
      next.title = update.title;
    }
    if (
      update.description !== undefined &&
      update.description !== existing.description &&
      // Never allow a partial non-withdrawal update carrying an empty description
      // to silently erase previously established material details.
      !(
        update.description.trim() === "" &&
        existing.description.trim() !== "" &&
        update.commitment !== "excluded"
      )
    ) {
      previous.description = existing.description;
      next.description = update.description;
    }
    const effectiveTitle = typeof next.title === "string" ? next.title : existing.title;
    const effectiveDesc =
      typeof next.description === "string" ? next.description : existing.description;
    const qualifiedDesc = preserveNumericBudgetQualifier(
      effectiveTitle,
      effectiveDesc,
      evResult.value.verified,
      new Map([[replySource.id, replySource]])
    );
    if (qualifiedDesc !== effectiveDesc) {
      previous.description = existing.description;
      next.description = qualifiedDesc;
    }
    if (
      update.commitment !== undefined &&
      update.commitment !== existing.commitment
    ) {
      previous.commitment = existing.commitment;
      next.commitment = update.commitment;
    }
    if (
      update.specStatus !== undefined &&
      update.specStatus !== existing.specStatus
    ) {
      previous.specStatus = existing.specStatus;
      next.specStatus = update.specStatus;
    }

    if (Object.keys(next).length > 0) {
      previous.evidence = existing.evidence;
      next.evidence = [...existing.evidence, ...evResult.value.verified];
      previous.provenance = existing.provenance;
      next.provenance = "client-quoted";
      previous.reviewStatus = existing.reviewStatus;
      next.reviewStatus = "pending";
      changes.push({
        type: "update_item",
        itemId: existing.id,
        previous,
        next,
      });
    }
  }

  // Pre-scan reply decisionResolutions to detect exact shared confirmation spans
  // across >=2 distinct pendingChange acceptances (P3B). Such replies are held
  // for explicit decision-specific verification rather than silently auto-applied.
  const pendingSpanUsage = new Map<string, Set<string>>();
  for (const res of draft.decisionResolutions) {
    const d = state.decisions.find((dec) => dec.id === res.targetDecisionId);
    if (
      !d ||
      d.status !== "open" ||
      d.pendingChange?.status !== "pending" ||
      res.selectedOptionId !== d.pendingChange.acceptOptionId
    ) {
      continue;
    }
    const evCheck = verifyEvidence(replySource, res.evidenceQuotes);
    if (!evCheck.ok) continue;
    for (const ev of evCheck.value.verified) {
      const key = `${ev.sourceId}:${ev.start}:${ev.end}`;
      const set = pendingSpanUsage.get(key) ?? new Set<string>();
      set.add(d.id);
      pendingSpanUsage.set(key, set);
    }
  }
  const sharedPendingSpanKeys = new Set(
    [...pendingSpanUsage.entries()]
      .filter(([, ids]) => ids.size >= 2)
      .map(([k]) => k)
  );

  // 3. Decision resolutions (supports predefined options & custom answers)
  for (const res of draft.decisionResolutions) {
    const decision = state.decisions.find((d) => d.id === res.targetDecisionId);
    if (!decision) {
      const msg = `Ignored reply resolution for unknown decision "${res.targetDecisionId}".`;
      pushFlag(null, msg);
      warnings.push(msg);
      continue;
    }

    const evResult = verifyEvidence(replySource, res.evidenceQuotes);
    if (!evResult.ok) return evResult;
    if (evResult.value.verified.length === 0) {
      const msg = `Decision "${decision.title}" stays unresolved: no verbatim evidence matched the reply.`;
      pushFlag(null, msg);
      warnings.push(msg);
      continue;
    }

    const signals = hasStrongUncertaintyOrConditional(
      replySource.text,
      evResult.value.verified
    );
    if (signals.includes("uncertainty")) {
      const msg = `Decision "${decision.title}" stays open: reply contains uncertainty signal.`;
      pushFlag(null, msg);
      warnings.push(msg);
      continue;
    }

    const validOption =
      res.selectedOptionId !== null
        ? decision.options.find((o) => o.id === res.selectedOptionId)
        : undefined;

    if (res.selectedOptionId !== null && !validOption) {
      const msg = `Ignored invalid optionId "${res.selectedOptionId}" for decision "${decision.title}".`;
      pushFlag(null, msg);
      warnings.push(msg);
      continue;
    }

    const answerText =
      res.customAnswerText?.trim() ||
      validOption?.label ||
      evResult.value.verified[0]!.quote;

    // Unified authorization check for accepting a deferred pendingChange.
    if (
      decision.pendingChange?.status === "pending" &&
      res.selectedOptionId === decision.pendingChange.acceptOptionId
    ) {
      const hasSharedSpan = evResult.value.verified.some((ev) =>
        sharedPendingSpanKeys.has(`${ev.sourceId}:${ev.start}:${ev.end}`)
      );
      if (hasSharedSpan) {
        const msg = `Decision "${decision.title}" stays open: shared confirmation quote cannot automatically authorize multiple deferred changes without decision-specific verification.`;
        pushFlag(
          decision.pendingChange.targetItemId,
          msg,
          "authorization-hold",
          decision.id
        );
        warnings.push(msg);
        continue;
      }
      const targetForAuth = state.items.find(
        (i) => i.id === decision.pendingChange!.targetItemId
      );
      const auth = checkPendingChangeAuthorization({
        pendingChange: decision.pendingChange,
        decisionId: decision.id,
        baseVersion: state.version,
        requireBuilderVerified: false,
        answerText,
        evidence: evResult.value.verified,
        sourceMap: new Map([
          ...normalizedProjectSources.map((s) => [s.id, s] as const),
          [replySource.id, replySource],
        ]),
        projectSources: [...normalizedProjectSources, replySource],
        targetItemTitle: targetForAuth?.title,
      });
      if (!auth.authorized) {
        const msg =
          auth.reason ??
          `Decision "${decision.title}" stays open: acceptance is not definitively authorized.`;
        pushFlag(decision.pendingChange.targetItemId, msg);
        warnings.push(msg);
        continue;
      }
    }

    const isPendingAcceptance =
      decision.pendingChange?.status === "pending" &&
      validOption?.id === decision.pendingChange.acceptOptionId;
    const candidateBinding = isPendingAcceptance
      ? {
          decisionId: decision.id,
          pendingChangeId: decision.pendingChange!.id,
          operationFingerprint: fingerprintOperation(
            decision.pendingChange!.operation
          ),
          baseVersion: state.version,
          mode: "ai-proposal" as const,
          evidence: evResult.value.verified,
          verifiedAt: replySource.createdAt,
        }
      : undefined;
    if (isPendingAcceptance) {
      const holdMsg = `Pending change "${decision.pendingChange!.id}" requires explicit builder verification before applying.`;
      pushFlag(
        decision.pendingChange!.targetItemId,
        holdMsg,
        "authorization-hold",
        decision.id
      );
      warnings.push(holdMsg);
    }

    changes.push({
      type: "resolve_decision",
      decisionId: decision.id,
      previousStatus: decision.status,
      previousAnswer: decision.answer,
      nextStatus: "resolved",
      nextAnswer: {
        optionId: validOption?.id ?? null,
        text: answerText,
        evidence: evResult.value.verified,
        ...(candidateBinding ? { authorizationBinding: candidateBinding } : {}),
      },
    });

    // Complete deferred scope change lifecycle when a reply resolves a pendingChange decision.
    if (decision.pendingChange && decision.pendingChange.status === "pending") {
      const pc = decision.pendingChange;
      if (validOption && validOption.id === pc.acceptOptionId) {
        const target = state.items.find((i) => i.id === pc.targetItemId);
        const isStale =
          !target ||
          target.lifecycle === "superseded" ||
          (pc.operation.kind === "supersede" &&
            target.lifecycle !== pc.operation.previousLifecycle) ||
          (pc.operation.kind === "revise" &&
            Object.entries(pc.operation.previous).some(
              ([k, v]) => v !== undefined && target[k as keyof Item] !== v
            ));

        if (isStale || !target) {
          const invalidatedPc = {
            ...pc,
            status: "invalidated" as const,
            confirmationEvidence: evResult.value.verified,
          };
          changes.push({
            type: "update_decision",
            decisionId: decision.id,
            previous: { pendingChange: pc },
            next: { pendingChange: invalidatedPc },
          });
          const msg = `Deferred change "${pc.id}" invalidated because target item "${pc.targetItemId}" changed or was superseded.`;
          pushFlag(target ? target.id : null, msg);
          warnings.push(msg);
        } else {
          const appliedPc = {
            ...pc,
            status: "applied" as const,
            confirmationEvidence: evResult.value.verified,
          };
          changes.push({
            type: "update_decision",
            decisionId: decision.id,
            previous: { pendingChange: pc },
            next: { pendingChange: appliedPc },
          });
          if (pc.operation.kind === "supersede") {
            changes.push({
              type: "supersede_item",
              itemId: target.id,
              supersededByItemId: null,
              previousLifecycle: target.lifecycle,
              nextLifecycle: "superseded",
            });
          } else {
            changes.push({
              type: "update_item",
              itemId: target.id,
              previous: {
                ...pc.operation.previous,
                provenance: target.provenance,
                reviewStatus: target.reviewStatus,
                evidence: target.evidence,
              },
              next: {
                ...pc.operation.next,
                provenance: "client-quoted",
                reviewStatus: "pending",
                evidence: [
                  ...target.evidence,
                  ...pc.proposalEvidence,
                  ...evResult.value.verified,
                ],
              },
            });
          }
        }
      } else if (validOption && validOption.id !== pc.acceptOptionId) {
        changes.push({
          type: "update_decision",
          decisionId: decision.id,
          previous: { pendingChange: pc },
          next: { pendingChange: { ...pc, status: "rejected" } },
        });
      }
      // Custom/partial answers (validOption === undefined) leave pendingChange.status === "pending".
    }
  }

  // 4. New decisions from reply
  for (const candidate of draft.newDecisions) {
    const evResult = verifyEvidenceWithRecovery(replySource, candidate.evidenceQuotes);
    if (!evResult.ok) return evResult;

    if (evResult.value.recovered.length > 0) {
      for (const rec of evResult.value.recovered) {
        const msg = `Recovered exact evidence for reply decision "${candidate.title}" (${rec.recoveryKind}): original "${rec.originalQuote}" -> verified "${rec.recoveredQuote}".`;
        pushFlag(null, msg);
        warnings.push(msg);
      }
    }

    const decisionId = nextUniqueId(allIds, "dec_reply");
    const linkedItemIds = unique(
      candidate.linkedItemTempIds
        .map((id) => newItemIdMap.get(id) ?? (state.items.some((i) => i.id === id) ? id : undefined))
        .filter((id): id is string => id !== undefined)
    );

    const decision: Decision = {
      id: decisionId,
      title: candidate.title,
      question: candidate.question,
      linkedItemIds,
      evidence: evResult.value.verified,
      origin: evResult.value.verified.length > 0 ? candidate.origin : "missing",
      impact: candidate.impact,
      status: "open",
      options: candidate.options.map((opt) => ({
        id: nextUniqueId(allIds, "opt_reply"),
        label: opt.label,
      })),
      answer: null,
    };

    changes.push({ type: "add_decision", decision });
  }

  // 5. New recommendations (strictly isolated from client scope)
  for (const candidate of draft.newRecommendations) {
    const recommendation: Recommendation = {
      id: nextUniqueId(allIds, "rec_reply"),
      title: candidate.title,
      description: candidate.description,
      category: candidate.category,
      status: "pending",
    };
    changes.push({ type: "add_recommendation", recommendation });
  }

  const proposal: ChangeProposal = {
    id: proposalId,
    projectId: state.id,
    baseVersion: state.version,
    source: replySource,
    changes,
    reviewFlags,
  };

  return ok(proposal, warnings);
}

function validateEvidenceArray(
  sourceMap: ReadonlyMap<string, ProjectState["sources"][number]>,
  evidence: readonly Evidence[],
  ownerLabel: string
): EngineResult<true> {
  for (const ev of evidence) {
    const src = sourceMap.get(ev.sourceId);
    if (!src || !hasExactEvidenceSpan(src, ev)) {
      return fail(
        "EVIDENCE_NOT_FOUND",
        `${ownerLabel} contains invalid or fabricated evidence span.`
      );
    }
  }
  return ok(true);
}

function applyProposalChanges(
  project: ProjectState,
  prop: ChangeProposal
): Pick<
  ProjectState,
  "sources" | "items" | "decisions" | "dependencies" | "recommendations" | "reviewFlags"
> {
  let items: Item[] = project.items.map((i) => ({ ...i }));
  let decisions: Decision[] = project.decisions.map((d) => ({ ...d }));
  let dependencies: Dependency[] = project.dependencies.map((d) => ({ ...d }));
  let recommendations: Recommendation[] = project.recommendations.map((r) => ({ ...r }));
  const existingFlagIds = new Set(project.reviewFlags.map((f) => f.id));
  let reviewFlags: ReviewFlag[] = [
    ...project.reviewFlags.map((f) => ({ ...f })),
    ...prop.reviewFlags
      .filter((f) => !existingFlagIds.has(f.id))
      .map((f) => ({ ...f })),
  ];

  for (const change of prop.changes) {
    switch (change.type) {
      case "add_item":
        items.push({ ...change.item });
        break;
      case "update_item":
        items = items.map((item) => {
          if (item.id !== change.itemId) return item;
          const hasReplyEvidence = (change.next.evidence ?? []).some(
            (ev) =>
              ev.sourceId === prop.source.id &&
              hasExactEvidenceSpan(prop.source, ev)
          );
          const provenance =
            change.next.provenance === "client-quoted" && hasReplyEvidence
              ? "client-quoted"
              : change.next.provenance === "builder-edited"
                ? "builder-edited"
                : resolveEditedProvenance(item, {
                    title: change.next.title,
                    description: change.next.description,
                  });
          return { ...item, ...change.next, provenance };
        });
        break;
      case "supersede_item":
        items = items.map((item) =>
          item.id === change.itemId
            ? { ...item, lifecycle: "superseded" as const }
            : item
        );
        break;
      case "add_decision":
        decisions.push({ ...change.decision });
        break;
      case "update_decision":
        decisions = decisions.map((d) =>
          d.id === change.decisionId ? { ...d, ...change.next } : d
        );
        break;
      case "resolve_decision":
        decisions = decisions.map((d) =>
          d.id === change.decisionId
            ? { ...d, status: "resolved" as const, answer: change.nextAnswer }
            : d
        );
        break;
      case "reopen_decision":
        decisions = decisions.map((d) =>
          d.id === change.decisionId
            ? { ...d, status: "open" as const, answer: null }
            : d
        );
        break;
      case "add_dependency":
        dependencies.push({ ...change.dependency });
        break;
      case "update_dependency":
        dependencies = dependencies.map((d) =>
          d.id === change.dependencyId ? { ...d, ...change.next } : d
        );
        break;
      case "remove_dependency":
        dependencies = dependencies.filter((d) => d.id !== change.dependencyId);
        break;
      case "add_recommendation":
        recommendations.push({ ...change.recommendation });
        break;
      case "update_recommendation":
        recommendations = recommendations.map((r) =>
          r.id === change.recommendationId ? { ...r, ...change.next } : r
        );
        break;
      case "resolve_review_flag":
        reviewFlags = reviewFlags.map((f) =>
          f.id === change.flagId ? { ...f, status: "resolved" as const } : f
        );
        break;
    }
  }

  const alreadyHasCanonicalSource = project.sources.some(
    (s) => s.id === prop.source.id
  );
  return {
    sources: alreadyHasCanonicalSource
      ? [...project.sources]
      : [...project.sources, { ...prop.source }],
    items,
    decisions,
    dependencies,
    recommendations,
    reviewFlags,
  };
}

/**
 * Validates a ChangeProposal against the current authoritative ProjectState
 * and the prospective post-proposal state without mutating input.
 * Rejects stale, mismatched, duplicate, malformed, ungrounded, or cyclic proposals.
 */
export function validateProposal({
  project,
  proposal,
}: ValidateProposalInput): EngineResult<ChangeProposal> {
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

  if (prop.baseVersion !== state.version) {
    return fail(
      "STALE_VERSION",
      `Proposal baseVersion ${prop.baseVersion} does not match current project version ${state.version}.`
    );
  }

  const existingSource = state.sources.find((s) => s.id === prop.source.id);
  const targetsOpenPendingChange = prop.changes.some(
    (c) =>
      c.type === "resolve_decision" &&
      state.decisions.some(
        (d) =>
          d.id === c.decisionId &&
          d.pendingChange?.status === "pending" &&
          c.nextAnswer.optionId === d.pendingChange.acceptOptionId
      )
  );
  const hasAuthHoldFlag = prop.reviewFlags.some(
    (f) => f.status === "open" && classifyReviewFlagKind(f) === "authorization-hold"
  );
  // An ID suffix alone is never proof of trusted origin: require exact byte-for-byte
  // canonical source equality INCLUDING sequence, AND an actual open pending-change
  // authorization target. All authorization/provenance checks still run below.
  const isReboundHeldSource =
    prop.id.endsWith(":held") &&
    existingSource !== undefined &&
    existingSource.kind === prop.source.kind &&
    existingSource.text === prop.source.text &&
    existingSource.createdAt === prop.source.createdAt &&
    prop.source.sequence !== undefined &&
    existingSource.sequence === prop.source.sequence &&
    (targetsOpenPendingChange || hasAuthHoldFlag);

  if (existingSource && !isReboundHeldSource) {
    return fail(
      "DUPLICATE_ID",
      `Proposal source ID "${prop.source.id}" already exists in project "${state.id}".`
    );
  }

  if (!existingSource) {
    const expectedPropSeq = nextSourceSequence(state.sources);
    if (
      prop.source.sequence !== undefined &&
      prop.source.sequence !== expectedPropSeq
    ) {
      return fail(
        "INVALID_SCHEMA",
        `Proposal source sequence must be ${expectedPropSeq}, received ${prop.source.sequence}.`
      );
    }
  }

  const pendingAuthSpanOwner = new Map<string, string>();

  const sourceMap = new Map(state.sources.map((s) => [s.id, s]));
  sourceMap.set(prop.source.id, prop.source);

  const itemIds = new Set(state.items.map((i) => i.id));
  const decisionIds = new Set(state.decisions.map((d) => d.id));
  const recommendationIds = new Set(state.recommendations.map((r) => r.id));
  const dependencyIds = new Set(state.dependencies.map((d) => d.id));
  const addedItemIds = new Set(
    prop.changes.flatMap((c) => (c.type === "add_item" ? [c.item.id] : []))
  );

  for (const change of prop.changes) {
    switch (change.type) {
      case "add_item": {
        if (itemIds.has(change.item.id) || decisionIds.has(change.item.id)) {
          return fail("DUPLICATE_ID", `Item ID "${change.item.id}" already exists.`);
        }
        if (change.item.lifecycle !== "active") {
          return fail("INVALID_TRANSITION", `New item "${change.item.id}" must start active.`);
        }
        const evCheck = validateEvidenceArray(
          sourceMap,
          change.item.evidence,
          `New item "${change.item.id}"`
        );
        if (!evCheck.ok) return evCheck;
        if (
          change.item.commitment === "confirmed" &&
          !canBeClientConfirmed(change.item, sourceMap)
        ) {
          return fail(
            "EVIDENCE_NOT_FOUND",
            `Confirmed item "${change.item.id}" lacks valid verbatim evidence.`
          );
        }
        itemIds.add(change.item.id);
        break;
      }

      case "update_item": {
        const current = state.items.find((i) => i.id === change.itemId);
        if (!current) {
          return fail("NOT_FOUND", `Item "${change.itemId}" not found.`);
        }
        if (current.lifecycle === "superseded") {
          return fail(
            "INVALID_TRANSITION",
            `Superseded item "${change.itemId}" cannot be updated.`
          );
        }
        if (
          !partialMatches(
            current as unknown as Record<string, unknown>,
            change.previous as unknown as Record<string, unknown>
          )
        ) {
          return fail(
            "INVALID_TRANSITION",
            `Item "${change.itemId}" previous values do not match current state.`
          );
        }
        const mergedEvidence = change.next.evidence ?? current.evidence;
        const evCheck = validateEvidenceArray(
          sourceMap,
          mergedEvidence,
          `Updated item "${change.itemId}"`
        );
        if (!evCheck.ok) return evCheck;
        const mergedCommitment = change.next.commitment ?? current.commitment;
        if (
          mergedCommitment === "confirmed" &&
          !canBeClientConfirmed({ evidence: mergedEvidence }, sourceMap)
        ) {
          return fail(
            "EVIDENCE_NOT_FOUND",
            `Updated item "${change.itemId}" cannot be confirmed without valid evidence.`
          );
        }
        break;
      }

      case "supersede_item": {
        const current = state.items.find((i) => i.id === change.itemId);
        if (!current) {
          return fail("NOT_FOUND", `Item "${change.itemId}" not found.`);
        }
        if (current.lifecycle === "superseded") {
          return fail(
            "INVALID_TRANSITION",
            `Item "${change.itemId}" is already superseded.`
          );
        }
        if (current.lifecycle !== change.previousLifecycle) {
          return fail(
            "INVALID_TRANSITION",
            `Item "${change.itemId}" previousLifecycle does not match current state.`
          );
        }
        if (
          change.supersededByItemId !== null &&
          !itemIds.has(change.supersededByItemId) &&
          !addedItemIds.has(change.supersededByItemId)
        ) {
          return fail(
            "INVALID_REFERENCE",
            `Replacement item "${change.supersededByItemId}" does not exist.`
          );
        }
        break;
      }

      case "add_decision": {
        if (decisionIds.has(change.decision.id) || itemIds.has(change.decision.id)) {
          return fail("DUPLICATE_ID", `Decision ID "${change.decision.id}" already exists.`);
        }
        if (change.decision.status !== "open" || change.decision.answer !== null) {
          return fail(
            "INVALID_TRANSITION",
            `New decision "${change.decision.id}" must be open with null answer.`
          );
        }
        const evCheck = validateEvidenceArray(
          sourceMap,
          change.decision.evidence,
          `New decision "${change.decision.id}"`
        );
        if (!evCheck.ok) return evCheck;
        decisionIds.add(change.decision.id);
        break;
      }

      case "update_decision": {
        const current = state.decisions.find((d) => d.id === change.decisionId);
        if (!current) {
          return fail("NOT_FOUND", `Decision "${change.decisionId}" not found.`);
        }
        if (
          !partialMatches(
            current as unknown as Record<string, unknown>,
            change.previous as unknown as Record<string, unknown>
          )
        ) {
          return fail(
            "INVALID_TRANSITION",
            `Decision "${change.decisionId}" previous values do not match current state.`
          );
        }
        const mergedEvidence = change.next.evidence ?? current.evidence;
        const evCheck = validateEvidenceArray(
          sourceMap,
          mergedEvidence,
          `Updated decision "${change.decisionId}"`
        );
        if (!evCheck.ok) return evCheck;
        if (change.next.answer) {
          const answerEvCheck = validateEvidenceArray(
            sourceMap,
            change.next.answer.evidence,
            `Updated decision "${change.decisionId}" answer`
          );
          if (!answerEvCheck.ok) return answerEvCheck;
        }
        break;
      }

      case "resolve_decision": {
        const current = state.decisions.find((d) => d.id === change.decisionId);
        if (!current) {
          return fail("NOT_FOUND", `Decision "${change.decisionId}" not found.`);
        }
        if (
          current.status !== change.previousStatus ||
          canonicalJson(current.answer) !== canonicalJson(change.previousAnswer)
        ) {
          return fail(
            "INVALID_TRANSITION",
            `Decision "${change.decisionId}" previous status/answer does not match current state.`
          );
        }
        if (
          change.nextAnswer.optionId !== null &&
          !current.options.some((opt) => opt.id === change.nextAnswer.optionId)
        ) {
          return fail(
            "INVALID_REFERENCE",
            `Answer optionId "${change.nextAnswer.optionId}" does not exist on decision "${change.decisionId}".`
          );
        }
        const answerEvCheck = validateEvidenceArray(
          sourceMap,
          change.nextAnswer.evidence,
          `Decision "${change.decisionId}" answer`
        );
        if (!answerEvCheck.ok) return answerEvCheck;
        if (
          current.pendingChange?.status === "pending" &&
          change.nextAnswer.optionId === current.pendingChange.acceptOptionId
        ) {
          for (const ev of change.nextAnswer.evidence) {
            const spanKey = `${ev.sourceId}:${ev.start}:${ev.end}`;
            const priorDecisionId = pendingAuthSpanOwner.get(spanKey);
            if (priorDecisionId && priorDecisionId !== change.decisionId) {
              return fail(
                "INVALID_TRANSITION",
                `Shared confirmation evidence span cannot automatically authorize multiple deferred changes ("${priorDecisionId}" and "${change.decisionId}").`
              );
            }
            pendingAuthSpanOwner.set(spanKey, change.decisionId);
          }
          const targetForAuth = state.items.find(
            (i) => i.id === current.pendingChange!.targetItemId
          );
          const auth = checkPendingChangeAuthorization({
            pendingChange: current.pendingChange,
            decisionId: change.decisionId,
            baseVersion: state.version,
            authorizationBinding: change.nextAnswer.authorizationBinding,
            requireBuilderVerified: true,
            answerText: change.nextAnswer.text,
            evidence: change.nextAnswer.evidence,
            sourceMap,
            projectSources: ensureSourceSequences([...state.sources, prop.source]),
            targetItemTitle: targetForAuth?.title,
          });
          if (!auth.authorized) {
            return fail(
              auth.errorCode ?? "INVALID_TRANSITION",
              auth.reason ??
                `Deferred change "${current.pendingChange.id}" is not authorized by the supplied evidence.`
            );
          }
        }
        break;
      }

      case "reopen_decision": {
        const current = state.decisions.find((d) => d.id === change.decisionId);
        if (!current) {
          return fail("NOT_FOUND", `Decision "${change.decisionId}" not found.`);
        }
        if (
          current.status !== change.previousStatus ||
          canonicalJson(current.answer) !== canonicalJson(change.previousAnswer)
        ) {
          return fail(
            "INVALID_TRANSITION",
            `Decision "${change.decisionId}" previous state does not match current state.`
          );
        }
        break;
      }

      case "add_dependency": {
        if (dependencyIds.has(change.dependency.id)) {
          return fail(
            "DUPLICATE_ID",
            `Dependency ID "${change.dependency.id}" already exists.`
          );
        }
        dependencyIds.add(change.dependency.id);
        break;
      }

      case "update_dependency": {
        const current = state.dependencies.find((d) => d.id === change.dependencyId);
        if (!current) {
          return fail("NOT_FOUND", `Dependency "${change.dependencyId}" not found.`);
        }
        break;
      }

      case "remove_dependency": {
        const current = state.dependencies.find((d) => d.id === change.dependencyId);
        if (!current) {
          return fail("NOT_FOUND", `Dependency "${change.dependencyId}" not found.`);
        }
        break;
      }

      case "add_recommendation": {
        if (
          recommendationIds.has(change.recommendation.id) ||
          itemIds.has(change.recommendation.id)
        ) {
          return fail(
            "DUPLICATE_ID",
            `Recommendation ID "${change.recommendation.id}" already exists.`
          );
        }
        if (change.recommendation.status !== "pending") {
          return fail(
            "INVALID_TRANSITION",
            `New recommendation "${change.recommendation.id}" must start pending.`
          );
        }
        recommendationIds.add(change.recommendation.id);
        break;
      }

      case "update_recommendation": {
        const current = state.recommendations.find(
          (r) => r.id === change.recommendationId
        );
        if (!current) {
          return fail(
            "NOT_FOUND",
            `Recommendation "${change.recommendationId}" not found.`
          );
        }
        if (
          !partialMatches(
            current as unknown as Record<string, unknown>,
            change.previous as unknown as Record<string, unknown>
          )
        ) {
          return fail(
            "INVALID_TRANSITION",
            `Recommendation "${change.recommendationId}" previous values do not match current state.`
          );
        }
        break;
      }

      case "resolve_review_flag": {
        const current = state.reviewFlags.find((f) => f.id === change.flagId);
        if (!current) {
          return fail("NOT_FOUND", `ReviewFlag "${change.flagId}" not found.`);
        }
        if (current.status !== change.previousStatus) {
          return fail(
            "INVALID_TRANSITION",
            `ReviewFlag "${change.flagId}" status does not match previousStatus.`
          );
        }
        break;
      }
    }
  }

  // Validate the coherent prospective post-proposal state without mutating `project`.
  const prospective: ProjectState = {
    ...state,
    ...applyProposalChanges(state, prop),
  };

  const prospectiveCheck = validateProjectState(prospective);
  if (!prospectiveCheck.ok) {
    return prospectiveCheck;
  }

  if (hasDependencyCycle(prospectiveCheck.value.dependencies)) {
    return fail(
      "DEPENDENCY_CYCLE",
      "Proposal introduces a cycle in the dependency graph."
    );
  }

  return ok(prop, prospectiveCheck.warnings);
}

function summarizeProposalChanges(prop: ChangeProposal): string {
  if (prop.changes.length === 0) {
    return "Reviewed client reply with no scope changes applied.";
  }
  const counts = new Map<string, number>();
  for (const c of prop.changes) {
    counts.set(c.type, (counts.get(c.type) ?? 0) + 1);
  }
  const parts: string[] = [];
  const label = (key: string, singular: string, plural: string) => {
    const n = counts.get(key) ?? 0;
    if (n > 0) parts.push(`${n} ${n === 1 ? singular : plural}`);
  };
  label("add_item", "item added", "items added");
  label("update_item", "item updated", "items updated");
  label("supersede_item", "item removed", "items removed");
  label("resolve_decision", "decision resolved", "decisions resolved");
  label("reopen_decision", "decision reopened", "decisions reopened");
  label("add_decision", "question added", "questions added");
  label("update_decision", "question updated", "questions updated");
  label("add_recommendation", "suggestion added", "suggestions added");
  const total = prop.changes.length;
  const detail = parts.length > 0 ? ` (${parts.join(", ")})` : "";
  return `Applied ${total} ${total === 1 ? "change" : "changes"} from client reply${detail}.`;
}

/**
 * Governed builder action upgrading selected pending-change resolutions inside
 * a `ChangeProposal` from `mode: "ai-proposal"` to `mode: "builder-verified"`.
 * Integrates directly with selective proposal approval so one intentional
 * builder action can authorize and apply the selected operations via `applyProposal`.
 */
export function authorizeProposalPendingChanges(input: {
  project: ProjectState;
  proposal: ChangeProposal;
  decisionIds: readonly string[];
  verifiedAt: string;
}): EngineResult<ChangeProposal> {
  const validProject = validateProjectState(input.project);
  if (!validProject.ok) return validProject;
  const parsedProposal = ChangeProposalSchema.safeParse(input.proposal);
  if (!parsedProposal.success) {
    return fail("INVALID_SCHEMA", "ChangeProposal failed schema validation.", {
      issues: parsedProposal.error.issues,
    });
  }
  const state = validProject.value;
  const prop = parsedProposal.data;
  const selected = new Set(input.decisionIds);
  const normalizedSources = ensureSourceSequences([...state.sources, prop.source]);
  const sourceMap = new Map(normalizedSources.map((s) => [s.id, s]));

  const nextChanges: StateChange[] = [];
  for (const change of prop.changes) {
    if (change.type === "resolve_decision" && selected.has(change.decisionId)) {
      const decision = state.decisions.find((d) => d.id === change.decisionId);
      const pc = decision?.pendingChange;
      if (
        decision &&
        pc?.status === "pending" &&
        change.nextAnswer.optionId === pc.acceptOptionId
      ) {
        const target = state.items.find((i) => i.id === pc.targetItemId);
        const auth = checkPendingChangeAuthorization({
          pendingChange: pc,
          decisionId: decision.id,
          baseVersion: state.version,
          requireBuilderVerified: false,
          answerText: change.nextAnswer.text,
          evidence: change.nextAnswer.evidence,
          sourceMap,
          projectSources: normalizedSources,
          targetItemTitle: target?.title,
        });
        if (!auth.authorized) {
          return fail(
            auth.errorCode ?? "INVALID_TRANSITION",
            auth.reason ?? `Cannot authorize pending change "${pc.id}".`
          );
        }
        nextChanges.push({
          ...change,
          nextAnswer: {
            ...change.nextAnswer,
            authorizationBinding: {
              decisionId: decision.id,
              pendingChangeId: pc.id,
              operationFingerprint: fingerprintOperation(pc.operation),
              baseVersion: state.version,
              mode: "builder-verified",
              evidence: [...change.nextAnswer.evidence],
              verifiedAt: input.verifiedAt,
            },
          },
        });
        continue;
      }
    }
    if (
      change.type === "update_decision" &&
      selected.has(change.decisionId) &&
      change.next.pendingChange?.status === "applied"
    ) {
      const decision = state.decisions.find((d) => d.id === change.decisionId);
      const pc = decision?.pendingChange;
      if (decision && pc?.status === "pending") {
        const matchingResolve = nextChanges.find(
          (c) => c.type === "resolve_decision" && c.decisionId === decision.id
        );
        if (
          matchingResolve &&
          matchingResolve.type === "resolve_decision" &&
          matchingResolve.nextAnswer.authorizationBinding
        ) {
          nextChanges.push({
            ...change,
            next: {
              ...change.next,
              pendingChange: {
                ...change.next.pendingChange,
                authorization: matchingResolve.nextAnswer.authorizationBinding,
              },
            },
          });
          continue;
        }
      }
    }
    nextChanges.push(change);
  }

  return ok({ ...prop, changes: nextChanges });
}

/**
 * Atomically applies a validated ChangeProposal to produce a new ProjectState.
 * Never mutates the original project.
 */
export function applyProposal({
  project,
  proposal,
  now,
  revisionId,
}: ApplyProposalInput): EngineResult<ProjectState> {
  const checked = validateProposal({ project, proposal });
  if (!checked.ok) return checked;

  const prop = checked.value;
  return commitTransaction(
    project,
    applyProposalChanges(project, prop),
    {
      changes: prop.changes,
      summary: summarizeProposalChanges(prop),
      sourceId: prop.source.id,
      now,
      revisionId,
    }
  );
}
