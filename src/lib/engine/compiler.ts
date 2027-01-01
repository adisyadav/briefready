import type {
  EngineResult,
  Item,
  ProjectArtifacts,
  ProjectState,
} from "@/lib/contracts";
import { validateProjectState } from "./integrity";
import {
  isDecisionRelevantToCurrentScope,
  prioritizeDecisions,
} from "./scopeguard";
import {
  canBeClientConfirmed,
  classifyReviewFlagKind,
  clauseContextAround,
  detectContextualSignals,
  extractNormalizedAmounts,
  fingerprintItemSemantics,
  getItemConflictStatus,
  getSourceSequenceMap,
  hasBuildExclusionNegation,
  hasDeferralQualifier,
  hasExactEvidenceSpan,
  isAdequateItemEvidence,
  isScopeGatingConditionalSentence,
  ok,
  sentenceContextAround,
} from "./shared";

function formatBriefSection(heading: string, lines: readonly string[]): string[] {
  if (lines.length === 0) return [];
  return [[heading, ...lines.map((line) => `- ${line}`)].join("\n")];
}

function itemLabel(item: Item): string {
  const title = item.title.trim();
  const desc = item.description.trim();
  let base = title;
  if (desc.length > 0) {
    const tLow = title.toLowerCase();
    const dLow = desc.toLowerCase();
    if (dLow === tLow || tLow.includes(dLow)) {
      base = title;
    } else if (dLow.includes(tLow)) {
      base = desc;
    } else {
      base = `${title}: ${desc}`;
    }
  }
  if (item.specStatus === "under-specified" && item.commitment !== "excluded") {
    return `${base} (To be confirmed: implementation details)`;
  }
  return base;
}

/**
 * Compiles deterministic, plain-text ProjectArtifacts from a single validated
 * ProjectState. Non-mutating, zero network/AI/storage calls.
 *
 * Safeguards:
 * - Only active, reviewed, `client-quoted`, evidence-verified `confirmed` items
 *   enter the agreed checklist.
 * - `builder-edited` items never silently appear as client-agreed commitments,
 *   even if they retain old evidence or are marked `reviewed`.
 * - Tentative, pending-review, excluded, inactive, and superseded items never
 *   enter agreed deliverables.
 * - Recommendations remain isolated from client scope.
 */
const STALE_RECOMMENDATION_RULES: ReadonlyArray<{
  scopePattern: RegExp;
  recPattern: RegExp;
  label: string;
}> = [
  {
    scopePattern:
      /\b(?:no|without|don'?t\s+need|not\s+needed|exclude[ds]?)\s+(?:an?\s+)?online\s+payment(?:\s+gateway|\s+processing)?\b/i,
    recPattern: /\b(?:payment\s+processing|payment\s+gateway)\b/i,
    label: "online payment processing",
  },
  {
    scopePattern: /\bphoto\s+gallery\b/i,
    recPattern: /\b(?:photo\s+gallery|gallery\s+images?)\b/i,
    label: "photo gallery",
  },
];

const GENERIC_SLOT_WORDS = new Set([
  "the", "and", "for", "with", "from", "into", "that", "this", "will", "want",
  "need", "have", "make", "keep", "only", "also", "more", "less", "some", "many",
  "each", "very", "just", "next", "last", "once", "then", "than", "when", "what",
  "data", "page", "site", "form", "link", "file", "item", "task", "work", "user",
  "users", "text", "copy", "date", "time", "week", "days", "cost", "rate", "flow",
]);

function tokenizeForSlotDiff(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9+#._-]+/i)
    .filter((t) => t.length > 0);
}

/**
 * Structurally extracts words explicitly replaced inside a shared frame
 * between `previous` and `next` text (e.g., "from PostgreSQL database" ->
 * "from Snowflake database" yields "postgresql").
 *
 * Uses NO technology lists and NO capitalization heuristics.
 * Requires at least one matching anchor token on the left OR right with a
 * non-empty replacement slot on both sides (pure additions/deletions return []).
 */
function extractReplacedSlotTerms(prevText: string, nextText: string): string[] {
  const prev = tokenizeForSlotDiff(prevText);
  const next = tokenizeForSlotDiff(nextText);
  if (prev.length < 2 || next.length < 2) return [];

  let prefix = 0;
  while (
    prefix < prev.length &&
    prefix < next.length &&
    prev[prefix] === next[prefix]
  ) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < prev.length - prefix &&
    suffix < next.length - prefix &&
    prev[prev.length - 1 - suffix] === next[next.length - 1 - suffix]
  ) {
    suffix++;
  }

  // Must have a genuine surrounding frame anchor AND non-empty slot on both sides.
  if (prefix === 0 && suffix === 0) return [];
  const removed = prev.slice(prefix, prev.length - suffix);
  const added = next.slice(prefix, next.length - suffix);
  if (removed.length === 0 || added.length === 0) return [];
  // Reject whole-sentence rewrites (too broad to attribute replacement cleanly).
  if (removed.length > 3 || added.length > 3) return [];

  const addedSet = new Set(added);
  return removed.filter(
    (tok) => tok.length >= 4 && !GENERIC_SLOT_WORDS.has(tok) && !addedSet.has(tok)
  );
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findStaleRecommendationWarnings(
  state: ProjectState
): { warnings: string[]; staleIds: Set<string> } {
  const warnings: string[] = [];
  const staleIds = new Set<string>();

  const inactiveOrExcluded = state.items.filter(
    (item) =>
      item.lifecycle === "superseded" ||
      item.lifecycle === "inactive" ||
      item.commitment === "excluded"
  );
  const activeNegatedItems = state.items.filter(
    (item) =>
      item.lifecycle === "active" &&
      /\b(?:no|without|don'?t\s+need|not\s+needed|exclude[ds]?)\s+(?:an?\s+)?online\s+payment/i.test(
        `${item.title} ${item.description}`
      )
  );

  // Structural revision-history replacement detection:
  const activeTextLower = state.items
    .filter((i) => i.lifecycle === "active" && i.commitment !== "excluded")
    .map((i) => `${i.title} ${i.description}`)
    .join(" ")
    .toLowerCase();

  const replacedTerms = new Set<string>();
  for (const rev of state.revisions) {
    for (const ch of rev.changes) {
      if (ch.type !== "update_item") continue;
      const pairs: Array<[unknown, unknown]> = [
        [ch.previous?.title, ch.next?.title],
        [ch.previous?.description, ch.next?.description],
      ];
      for (const [p, n] of pairs) {
        if (typeof p !== "string" || typeof n !== "string" || p === n) continue;
        for (const term of extractReplacedSlotTerms(p, n)) {
          if (!activeTextLower.includes(term)) {
            replacedTerms.add(term);
          }
        }
      }
    }
  }

  for (const rec of state.recommendations) {
    if (rec.status === "dismissed") continue;
    const recText = `${rec.title} ${rec.description}`;
    let matchedStale = false;
    for (const rule of STALE_RECOMMENDATION_RULES) {
      if (!rule.recPattern.test(recText)) continue;
      const matchesScope =
        inactiveOrExcluded.some((item) =>
          rule.scopePattern.test(`${item.title} ${item.description}`)
        ) ||
        activeNegatedItems.some((item) =>
          rule.scopePattern.test(`${item.title} ${item.description}`)
        );
      if (matchesScope) {
        staleIds.add(rec.id);
        warnings.push(
          `Suggestion "${rec.title}" mentions "${rule.label}", which is outside the current agreed scope. Review before sharing.`
        );
        matchedStale = true;
        break;
      }
    }
    if (matchedStale) continue;
    for (const term of replacedTerms) {
      const termRe = new RegExp(`\\b${escapeRegExp(term)}\\b`, "i");
      if (termRe.test(recText)) {
        staleIds.add(rec.id);
        warnings.push(
          `Suggestion "${rec.title}" mentions "${term}", which was replaced in current scope. Review before sharing.`
        );
        break;
      }
    }
  }
  return { warnings, staleIds };
}

export function compileArtifacts(
  project: ProjectState
): EngineResult<ProjectArtifacts> {
  const validated = validateProjectState(project);
  if (!validated.ok) {
    return validated;
  }

  const state = validated.value;
  const sourceMap = new Map(state.sources.map((s) => [s.id, s]));
  const activeItems = state.items.filter((item) => item.lifecycle === "active");

  // Generalized conflict isolation (P2 / P13): isolates budget conflicts as
  // well as multi-item tension/ambiguity clusters (deadlines, quantities,
  // platforms, Indian shorthand, tax-inclusive/exclusive terms) while preserving
  // confirmed parent deliverables linked 1-to-1 to implementation choices.
  const conflictingBudgetEntries = activeItems
    .map((item) => ({ item, conflict: getItemConflictStatus(item, state) }))
    .filter((entry) => entry.conflict !== "none");
  const conflictingIds = new Set(conflictingBudgetEntries.map((e) => e.item.id));
  const unresolvedBudgetItems = conflictingBudgetEntries
    .filter((e) => e.conflict === "unresolved")
    .map((e) => e.item);
  const supersededBudgetItems = conflictingBudgetEntries
    .filter((e) => e.conflict === "superseded")
    .map((e) => e.item);

  // Evidence-adequacy gate: items backed ONLY by non-informative evidence
  // (e.g., single-letter "a", punctuation, stopwords, mid-word fragments)
  // cannot become client-confirmed deliverables even after ordinary review.
  const hasAdequateEvidence = (item: Item): boolean =>
    item.evidence.some((ev) => {
      const source = sourceMap.get(ev.sourceId);
      return source !== undefined && isAdequateItemEvidence(ev, source);
    });
  const inadequateEvidenceItems = activeItems.filter(
    (item) =>
      !conflictingIds.has(item.id) &&
      item.reviewStatus === "reviewed" &&
      item.commitment === "confirmed" &&
      item.provenance === "client-quoted" &&
      canBeClientConfirmed(item, sourceMap) &&
      !hasAdequateEvidence(item)
  );
  const inadequateIds = new Set(inadequateEvidenceItems.map((i) => i.id));

  // Canonical source chronology via engine-assigned `source.sequence`
  // (falls back deterministically to timestamp then array index for legacy records).
  const sourceRank = getSourceSequenceMap(state.sources);

  // Enforceable persistent review gates: open explicit `authorization-hold`,
  // `conditional-scope`, or `conflict` flags (and legacy un-typed authorization
  // holds) block items out of agreed scope regardless of `reviewStatus` or
  // warning dismissal. Generic legacy extraction advisories about conditional/
  // conflict wording are enforced structurally below so behavioral UX rules and
  // resolved budget conflicts are not deadlocked.
  const gatedItemIds = new Set<string>();
  const decisionById = new Map(state.decisions.map((d) => [d.id, d]));
  for (const flag of state.reviewFlags) {
    if (flag.status !== "open" || !flag.itemId) continue;
    // An authorization hold on a *proposed* revision/withdrawal decision must
    // NOT suppress the previously agreed confirmed commitment on that item.
    if (flag.kind === "authorization-hold" && flag.decisionId) {
      const linkedDec = decisionById.get(flag.decisionId);
      if (linkedDec?.pendingChange?.status === "pending") {
        continue;
      }
    }
    const isExplicitGate =
      flag.kind === "authorization-hold" ||
      flag.kind === "conditional-scope" ||
      flag.kind === "conflict";
    const isLegacyAuthHold =
      flag.kind === undefined &&
      classifyReviewFlagKind(flag) === "authorization-hold";
    if (isExplicitGate || isLegacyAuthHold) {
      gatedItemIds.add(flag.itemId);
    }
  }

  const isInterrogativeContext = (ctx: string): boolean =>
    ctx.trim().endsWith("?");

  // Scope-gating conditional & unresolved uncertainty gate:
  // A restriction at canonical sequence `k` holds the item out of agreed
  // deliverables UNLESS cleared by:
  // 1. A resolved linked decision with strictly newer (`seq > k`) clean client evidence, OR
  // 2. An explicit governed `item.clearances[]` entry matching the item's current
  //    title snapshot with `clearsUpToSequence >= k` and strictly newer (`seq > k`)
  //    clean client evidence.
  // Topic-relevant unlinked prose does NOT automatically clear restrictions.
  const hasUnresolvedScopeConditionOrUncertainty = (item: Item): boolean => {
    let highestRestrictedRank = -1;

    for (const ev of item.evidence) {
      const source = sourceMap.get(ev.sourceId);
      if (!source) continue;
      const rank = sourceRank.get(ev.sourceId) ?? -1;
      const ctx = clauseContextAround(source.text, ev.start, ev.end);
      const isRestricted =
        isScopeGatingConditionalSentence(ctx) ||
        hasDeferralQualifier(ctx) ||
        hasBuildExclusionNegation(ctx) ||
        detectContextualSignals(ctx).some((s) => s.kind === "uncertainty");
      if (isRestricted && rank > highestRestrictedRank) {
        highestRestrictedRank = rank;
      }
    }

    if (highestRestrictedRank < 0) return false;

    const isCleanNewerEvidence = (ev: { sourceId: string; quote: string; start: number; end: number }) => {
      const source = sourceMap.get(ev.sourceId);
      if (!source) return false;
      const rank = sourceRank.get(ev.sourceId) ?? -1;
      if (rank <= highestRestrictedRank) return false;
      if (!hasExactEvidenceSpan(source, ev)) return false;
      const ctx = sentenceContextAround(source.text, ev.start, ev.end);
      return (
        !isInterrogativeContext(ctx) &&
        !isScopeGatingConditionalSentence(ctx) &&
        !hasDeferralQualifier(ctx) &&
        !detectContextualSignals(ctx).some((s) => s.kind === "uncertainty")
      );
    };

    // 1. Formal linked-decision clearing. Requires an applied, explicitly
    // builder-verified pendingChange targeting this item — topic-token overlap
    // alone is NEVER sufficient to clear conditional scope.
    const clearedByDecision = state.decisions.some((decision) => {
      if (decision.status !== "resolved" || !decision.answer) return false;
      if (
        decision.pendingChange?.targetItemId !== item.id ||
        decision.pendingChange.status !== "applied" ||
        decision.pendingChange.authorization?.mode !== "builder-verified"
      ) {
        return false;
      }
      return decision.answer.evidence.some(isCleanNewerEvidence);
    });
    if (clearedByDecision) return false;

    // 2. Governed ScopeClearance entry bound to full semantic item snapshot.
    const currentItemFp = fingerprintItemSemantics(item);
    const clearedByGovernance = (item.clearances ?? []).some(
      (clearance) =>
        clearance.itemId === item.id &&
        clearance.itemTitle === item.title &&
        (clearance.itemFingerprint === undefined ||
          clearance.itemFingerprint === currentItemFp) &&
        clearance.clearsUpToSequence >= highestRestrictedRank &&
        clearance.evidence.some(isCleanNewerEvidence)
    );
    return !clearedByGovernance;
  };
  const conditionalScopeItems = activeItems.filter(
    (item) =>
      !conflictingIds.has(item.id) &&
      !inadequateIds.has(item.id) &&
      item.reviewStatus === "reviewed" &&
      item.commitment === "confirmed" &&
      item.provenance === "client-quoted" &&
      canBeClientConfirmed(item, sourceMap) &&
      hasUnresolvedScopeConditionOrUncertainty(item)
  );
  const conditionalIds = new Set(conditionalScopeItems.map((i) => i.id));

  // Eligible client-confirmed deliverables
  const confirmedClientItems = activeItems.filter(
    (item) =>
      !conflictingIds.has(item.id) &&
      !inadequateIds.has(item.id) &&
      !conditionalIds.has(item.id) &&
      !gatedItemIds.has(item.id) &&
      item.reviewStatus === "reviewed" &&
      item.commitment === "confirmed" &&
      item.provenance === "client-quoted" &&
      canBeClientConfirmed(item, sourceMap)
  );

  // Builder-edited proposals (kept strictly distinct from client-quoted commitments)
  const builderProposals = activeItems.filter(
    (item) =>
      item.provenance === "builder-edited" && item.commitment !== "excluded"
  );

  // Pending-review client-quoted items
  const pendingReview = activeItems.filter(
    (item) =>
      !conflictingIds.has(item.id) &&
      item.provenance === "client-quoted" &&
      item.reviewStatus === "pending" &&
      item.commitment !== "excluded"
  );

  // Tentative client-quoted items (reviewed, not yet confirmed)
  const tentativeItems = activeItems.filter(
    (item) =>
      !conflictingIds.has(item.id) &&
      item.provenance === "client-quoted" &&
      item.reviewStatus === "reviewed" &&
      item.commitment === "tentative"
  );

  // Explicit exclusions with verified evidence
  const exclusions = activeItems.filter(
    (item) =>
      item.commitment === "excluded" && canBeClientConfirmed(item, sourceMap)
  );

  // Open decisions prioritized by ScopeGuard using the shared relevance predicate.
  const openDecisions = prioritizeDecisions(
    state.decisions.filter((decision) =>
      isDecisionRelevantToCurrentScope(decision, state.items)
    )
  );

  const staleRecs = findStaleRecommendationWarnings(state);

  // Detect resolved budget-conflict decisions so an evidence-backed winning
  // amount (e.g., INR 40,000) becomes authoritative scope, while a manual
  // resolution WITHOUT client evidence is never treated as a client commitment.
  const confirmedBudgetDecisions: string[] = [];
  const manualBudgetDecisionsPendingClient: string[] = [];
  for (const decision of state.decisions) {
    if (decision.status !== "resolved" || !decision.answer) continue;
    if (decision.origin !== "ambiguity" && decision.origin !== "tension") continue;
    const optionAmounts = new Set<string>();
    for (const opt of decision.options) {
      for (const amt of extractNormalizedAmounts(opt.label)) optionAmounts.add(amt);
    }
    if (optionAmounts.size < 2) continue;
    const answerAmounts = extractNormalizedAmounts(decision.answer.text);
    if (answerAmounts.length === 0) continue;

    const alreadyConfirmed = confirmedClientItems.some((item) => {
      const itemAmounts = extractNormalizedAmounts(`${item.title} ${item.description}`);
      return answerAmounts.some((amt) => itemAmounts.includes(amt));
    });
    if (alreadyConfirmed) continue;

    const hasVerifiedEvidence =
      decision.answer.evidence.length > 0 &&
      decision.answer.evidence.every((ev) => {
        const source = sourceMap.get(ev.sourceId);
        return source !== undefined && hasExactEvidenceSpan(source, ev);
      });

    if (hasVerifiedEvidence) {
      confirmedBudgetDecisions.push(`Budget is ${decision.answer.text}`);
    } else {
      manualBudgetDecisionsPendingClient.push(
        `Budget set to ${decision.answer.text} [awaiting client evidence]`
      );
    }
  }

  const briefSections: string[] = [
    state.title,
    ...formatBriefSection(
      "Confirmed client commitments",
      [...confirmedClientItems.map(itemLabel), ...confirmedBudgetDecisions]
    ),
    ...formatBriefSection(
      "Pending client confirmation (resolved without client evidence)",
      manualBudgetDecisionsPendingClient
    ),
    ...formatBriefSection(
      "Requirements with conditions (awaiting confirmation)",
      conditionalScopeItems.map((item) => `${itemLabel(item)} [condition to confirm]`)
    ),
    ...formatBriefSection(
      "Pending adequate client evidence (not agreed)",
      inadequateEvidenceItems.map((item) => `${item.title} [insufficient evidence quote]`)
    ),
    ...formatBriefSection(
      "Conflicting commitments (pending resolution)",
      unresolvedBudgetItems.map((item) => `${itemLabel(item)} [conflict unresolved]`)
    ),
    ...formatBriefSection(
      "Superseded conflicting commitments (not agreed)",
      supersededBudgetItems.map(
        (item) => `${item.title} [superseded by resolved budget conflict]`
      )
    ),
    ...formatBriefSection(
      "Pending review (not yet agreed)",
      pendingReview.map((item) => `${itemLabel(item)} [pending review]`)
    ),
    ...formatBriefSection(
      "Tentative requirements (To be confirmed)",
      tentativeItems.map((item) => `${itemLabel(item)} (To be confirmed)`)
    ),
    ...formatBriefSection(
      "Builder-added or edited proposals (not client-confirmed)",
      builderProposals.map((item) => `${itemLabel(item)} [builder-edited]`)
    ),
    ...formatBriefSection(
      "Explicit exclusions",
      exclusions.map(itemLabel)
    ),
    ...formatBriefSection(
      "Open clarification questions (To be confirmed)",
      openDecisions.map((decision) => `[${decision.impact}] ${decision.question}`)
    ),
    ...formatBriefSection(
      "Recommendations (separate from client scope)",
      state.recommendations
        .filter((rec) => !staleRecs.staleIds.has(rec.id))
        .map((rec) => `${rec.title} (${rec.status})`)
    ),
    ...formatBriefSection(
      "Outdated recommendations (replaced or excluded — retained for history)",
      state.recommendations
        .filter((rec) => staleRecs.staleIds.has(rec.id))
        .map((rec) => `${rec.title} (${rec.status}) [needs review against updated scope]`)
    ),
  ];

  const artifacts: ProjectArtifacts = {
    brief: briefSections.join("\n\n"),
    checklist: confirmedClientItems.map((item) => ({
      itemId: item.id,
      text: itemLabel(item),
    })),
    questions: openDecisions.map((decision) => ({
      decisionId: decision.id,
      text: decision.question,
      impact: decision.impact,
    })),
    exclusions: exclusions.map((item) => ({
      itemId: item.id,
      text: item.title,
    })),
  };

  return ok(artifacts, [...validated.warnings, ...staleRecs.warnings]);
}
