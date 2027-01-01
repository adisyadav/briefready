import type {
  AuthorizationBinding,
  EngineErrorCode,
  EngineResult,
  Evidence,
  Item,
  ItemProvenance,
  PendingItemOperation,
  ReviewFlag,
  ReviewFlagKind,
  Source,
} from "@/lib/contracts";

export type ContextualSignalKind =
  | "negation"
  | "uncertainty"
  | "conditional"
  | "retraction";

export interface ContextualSignal {
  kind: ContextualSignalKind;
  match: string;
}

const CONTEXTUAL_SIGNAL_PATTERNS: ReadonlyArray<{
  kind: ContextualSignalKind;
  pattern: RegExp;
}> = [
  {
    kind: "retraction",
    pattern:
      /\b(?:actually|instead|never\s*mind|scratch\s+that|ignore\s+that|forget\s+that|no\s+longer|changed\s+our\s+mind|drop\s+the|cancel\s+the)\b/i,
  },
  {
    kind: "uncertainty",
    pattern:
      /\b(?:maybe|might|perhaps|possibly|not\s+sure|unsure|haven't\s+decided|havent\s+decided|undecided|tbd|to\s+be\s+confirmed|probably|hopefully|shayad|dekhte\s+hain|pakka\s+nahi|confirm\s+nahi|soch\s+rahe)\b/i,
  },
  {
    kind: "conditional",
    pattern:
      /\b(?:if|unless|depending\s+on|only\s+when|assuming|provided\s+that|in\s+case|whether)\b|\bagar\b(?=[^.!?\n]{1,60}\b(?:toh|to|ho|hoga|hogi|hua|rahi|raha|rahe|mile|chahte|chahiye|zaroorat|sales|budget|revenue|team|client|possible)\b)/i,
  },
  {
    kind: "negation",
    pattern:
      /\b(?:no|not|never|don't|do\s+not|without|exclude|excluding|skip|none|nahi|nhi|hata\s+do|rehne\s+do|cancel\s+karo)\b|\bmat\s+(?:karo|karna|add|lagao|daalo|daalna|rakhna|banao|use|include)\b|\bbina\s+(?:[a-z]+\s+){0,2}(?:payment|login|app|gallery|signup|booking|checkout|extra|kisi|delay|charge|cost)\b/i,
  },
];

const IDIOMATIC_APPROVAL_EXEMPTION =
  /\b(?:no\s+problems?|no\s+issues?|koi\s+(?:dikkat|issue|tension)\s+nahi)\b/gi;

const DEFERRAL_QUALIFIER_PATTERN =
  /\b(?:not\s+now|not\s+yet|hold\s+off|pause\s+for\s+now|wait\s+until|for\s+now|later|next\s+(?:quarter|month|year)|after\s+launch|in\s+phase\s*(?:2|two)|phase\s*(?:2|two)|once\s+we|down\s+the\s+road|someday|eventually|abhi\s+nahi|baad\s+mein|bad\s+me|agle\s+(?:mahine|saal|quarter)|abhi\s+ke\s+liye|dekhte\s+hain|dekhenge)\b/i;

const QUALIFIED_ACCEPTANCE_PATTERN =
  /\b(?:only\s+though|as\s+long\s+as|within\s+(?:₹|rs\.?|inr|usd|\$)\s*\d|except\s+(?:for\s+)?[a-z0-9]|subject\s+to)\b/i;

const ANTI_WITHDRAWAL_PATTERN =
  /\b(?:keep\s+it|keep\s+the\b|still\s+need|don't\s+remove|do\s+not\s+remove|mat\s+hatao|rakhna\s+hai)\b/i;

const BEHAVIORAL_NEGATION_EXEMPTION =
  /\b(?:don't\s+allow|do\s+not\s+allow|prevent\b|cannot\b|never\s+(?:show|expose|allow)|without\s+(?:an?\s+)?(?:internet|refreshing|reloading|login))\b/i;

const BUILD_EXCLUSION_NEGATION_PATTERN =
  /\b(?:don't\s+(?:build|include|add|need)|do\s+not\s+(?:build|include|add|need)|exclude[ds]?|skip\b|no\s+longer\s+need|hata\s+do|nahi\s+chahiye|rehne\s+do)\b/i;

export function hasBuildExclusionNegation(text: string): boolean {
  const plain = text.replace(/[\u2018\u2019]/g, "'");
  if (BEHAVIORAL_NEGATION_EXEMPTION.test(plain)) return false;
  return BUILD_EXCLUSION_NEGATION_PATTERN.test(plain);
}

/**
 * Isolates the contrastive clause containing `[start, end)` when a sentence
 * has a clear `, though` / `, but` / `, however` boundary (P8A).
 * Prevents uncertainty in a trailing contrastive clause from contaminating
 * an unconditional launch requirement in the first clause.
 */
export function clauseContextAround(
  text: string,
  start: number,
  end: number
): string {
  const safeStart = Math.max(0, start);
  const safeEnd = Math.min(text.length, Math.max(safeStart, end));
  let from = safeStart;
  while (from > 0 && !isSentenceBoundary(text, from - 1)) {
    from--;
  }
  let to = safeEnd;
  if (!(safeEnd > safeStart && isSentenceBoundary(text, safeEnd - 1))) {
    while (to < text.length && !isSentenceBoundary(text, to)) {
      to++;
    }
  }
  const sentence = text.slice(from, to);
  const relStart = safeStart - from;
  const relEnd = safeEnd - from;
  const contrastMatch = /,\s+(?:though|but|however)\b/i.exec(sentence);
  if (!contrastMatch) return sentence;
  const splitIdx = contrastMatch.index;
  if (relEnd <= splitIdx) return sentence.slice(0, splitIdx);
  if (relStart >= splitIdx) return sentence.slice(splitIdx + 1).trimStart();
  return sentence;
}

export function ok<T>(value: T, warnings: string[] = []): EngineResult<T> {
  return { ok: true, value, warnings };
}

export function fail<T = never>(
  code: EngineErrorCode,
  message: string,
  details?: Record<string, unknown>
): EngineResult<T> {
  return {
    ok: false,
    error: details ? { code, message, details } : { code, message },
  };
}

export function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

/**
 * Checks whether an Evidence record points to an exact UTF-16 span
 * in the referenced Source text (inclusive start, exclusive end).
 */
export function hasExactEvidenceSpan(
  source: Source,
  evidence: Evidence
): boolean {
  if (evidence.sourceId !== source.id) return false;
  if (!Number.isInteger(evidence.start) || !Number.isInteger(evidence.end)) {
    return false;
  }
  if (evidence.start < 0 || evidence.end <= evidence.start) return false;
  if (evidence.end > source.text.length) return false;
  if (evidence.quote.length === 0) return false;
  return source.text.slice(evidence.start, evidence.end) === evidence.quote;
}

function isSentenceBoundary(text: string, index: number): boolean {
  const ch = text.charAt(index);
  if (ch === "\n" || ch === "!" || ch === "?") return true;
  if (ch === ".") {
    // Do not split on decimals (e.g., 1,250.50) or abbreviations lacking following space/end.
    const next = text.charAt(index + 1);
    return next === "" || /\s/.test(next);
  }
  return false;
}

/**
 * Extracts the surrounding sentence span for contextual warning checks
 * without altering the original source text.
 */
export function sentenceContextAround(
  text: string,
  start: number,
  end: number
): string {
  const safeStart = Math.max(0, start);
  const safeEnd = Math.min(text.length, Math.max(safeStart, end));
  let from = safeStart;
  while (from > 0 && !isSentenceBoundary(text, from - 1)) {
    from--;
  }
  // If the quote itself ends with sentence punctuation, stop before crossing into the next sentence.
  if (safeEnd > safeStart && isSentenceBoundary(text, safeEnd - 1)) {
    return text.slice(from, safeEnd);
  }
  let to = safeEnd;
  while (to < text.length && !isSentenceBoundary(text, to)) {
    to++;
  }
  return text.slice(from, to);
}

/**
 * Detects linguistic/contextual signals (negation, uncertainty, conditional
 * language, retraction) to surface for human review. Does not determine
 * semantic truth.
 */
export function detectContextualSignals(text: string): ContextualSignal[] {
  const signals: ContextualSignal[] = [];
  // phones and word processors type ’ where the patterns expect '
  const plain = text.replace(/[\u2018\u2019]/g, "'");
  const forNegation = plain.replace(IDIOMATIC_APPROVAL_EXEMPTION, " ");
  for (const { kind, pattern } of CONTEXTUAL_SIGNAL_PATTERNS) {
    const target = kind === "negation" ? forNegation : plain;
    const match = pattern.exec(target);
    if (match) {
      signals.push({ kind, match: match[0] });
    }
  }
  return signals;
}

export function createSequentialIdFactory(): (prefix: string) => string {
  const counters = new Map<string, number>();
  return (prefix: string) => {
    const next = (counters.get(prefix) ?? 0) + 1;
    counters.set(prefix, next);
    return `${prefix}_${next}`;
  };
}

/**
 * Returns true only when an item has non-empty evidence whose spans match the
 * referenced source texts verbatim. Neither `builder-edited` provenance nor
 * `reviewStatus: "reviewed"` establishes client agreement on its own.
 */
const BUDGET_CEILING_RE =
  /\b(?:up\s+to|cap(?:\s+for\s+[^.!?,]{0,24})?\s+is|max(?:imum)?(?:\s+budget|\s+spend)?(?:\s+is)?|at\s+most|no\s+more\s+than|not\s+exceed(?:ing)?|tak\s+stretch|stretch(?:\s+up)?\s+to|budget\s+ceiling)\b/i;
const BUDGET_APPROX_RE =
  /\b(?:around|approx(?:imately)?|roughly|nearly|ke\s+aas[- ]?paas|aas[- ]?paas|estimated|est\.?)\b|\babout\s+(?:[$£€₹]|\d|inr|usd|eur|gbp|rs\.?)|~/i;
const BUDGET_TITLE_HAS_QUALIFIER_RE =
  /\b(?:up\s+to|cap|max(?:imum)?|at\s+most|ceiling|around|approx(?:imately)?|roughly|about\s+(?:[$£€₹]|\d)|nearly|aas[- ]?paas|estimated|flexible|stretch)\b|~/i;
const PROJECT_BUDGET_RE =
  /\b(?:budget|price\s+cap|cost\s+cap|quote\s+cap|max(?:imum)?\s+spend|spend\s+cap|total\s+cost|fixed\s+price|project\s+fee|investment)\b/i;
const NON_BUDGET_MONEY_RE =
  /\b(?:deposit|transaction\s+fee|platform\s+fee|booking\s+fee|shipping\s+fee|late\s+fee|subscription|monthly\s+fee|per\s+(?:month|year|user|seat|unit|order|booking|ticket)|unit\s+(?:cost|price)|commission|hourly\s+rate|refundable)\b/i;

const BARE_BUDGET_NUM_RE = /\bbudget\b[^.!?\n]{0,24}?(\d[\d,]*(?:\.\d+)?(?:\s*(?:k|m|lakhs?|lacs?))?)\b/i;

function extractBudgetMatchAmounts(text: string): string[] {
  const normalized = extractNormalizedAmounts(text);
  if (normalized.length > 0) return normalized;
  const bare = BARE_BUDGET_NUM_RE.exec(text);
  if (bare?.[1]) return [bare[1].replace(/,/g, "").toLowerCase().trim()];
  return [];
}

const ENGINE_CEILING_NOTE = "Budget ceiling (maximum per client quote).";
const ENGINE_APPROX_NOTE = "Approximate budget (not a fixed final quote).";
const ENGINE_QUALIFIER_NOTES_RE =
  /\s*(?:Budget ceiling \(maximum per client quote\)\.|Approximate budget \(not a fixed final quote\)\.)/g;

function stripEngineQualifierNotes(description: string): string {
  return description.replace(ENGINE_QUALIFIER_NOTES_RE, "").trim();
}

/**
 * Preserves ceiling or approximate budget qualifiers inside authoritative
 * `item.description` when the AI flattened `item.title` to a bare fixed amount
 * (e.g., "Budget is $13,500" when the quote says "up to $13,500").
 *
 * Lifecycle:
 * - Always strips previously appended engine qualifier notes before evaluating
 *   current evidence, so transitions (approximate -> fixed, ceiling -> fixed,
 *   fixed -> approximate, approximate -> ceiling) replace rather than accumulate.
 * - Inspects only evidence attached to this item matching the exact same
 *   normalized numeric amount as `title` (ignores historical or unrelated amounts).
 * - When multiple evidence spans match the same amount, inspects only the
 *   highest canonical source sequence so old qualifiers never leak forward.
 * - Never modifies `item.title` or introduces schema changes.
 */
export function preserveNumericBudgetQualifier(
  title: string,
  description: string,
  evidence: readonly Evidence[],
  sourceMap: ReadonlyMap<string, Source>,
  sourceSeqMap?: ReadonlyMap<string, number>
): string {
  const cleanedDescription = stripEngineQualifierNotes(description);
  // Restrict automatic qualifier annotations to actual project budget constraints;
  // never annotate deposits, transaction fees, subscriptions, or unit costs.
  if (
    !PROJECT_BUDGET_RE.test(title) ||
    (NON_BUDGET_MONEY_RE.test(title) && !/\bbudget\b/i.test(title))
  ) {
    return cleanedDescription;
  }
  if (BUDGET_TITLE_HAS_QUALIFIER_RE.test(`${title} ${cleanedDescription}`)) {
    return cleanedDescription;
  }

  const titleAmounts = extractBudgetMatchAmounts(title);
  if (titleAmounts.length !== 1) return cleanedDescription;
  const targetAmt = titleAmounts[0]!;

  // Find verified evidence matching the exact same amount; pick highest sequence.
  const matching: Array<{ ev: Evidence; seq: number; ctx: string }> = [];
  for (const ev of evidence) {
    const src = sourceMap.get(ev.sourceId);
    if (!src) continue;
    const ctx = clauseContextAround(src.text, ev.start, ev.end);
    const ctxAmounts = extractBudgetMatchAmounts(ctx);
    if (!ctxAmounts.includes(targetAmt)) continue;
    const seq = sourceSeqMap?.get(ev.sourceId) ?? src.sequence ?? 0;
    matching.push({ ev, seq, ctx });
  }
  if (matching.length === 0) return cleanedDescription;

  const maxSeq = Math.max(...matching.map((m) => m.seq));
  const latest = matching.filter((m) => m.seq === maxSeq);

  // Ambiguity check: require consistent qualifier verdict across latest matches.
  const verdicts = new Set<string>();
  for (const m of latest) {
    if (BUDGET_CEILING_RE.test(m.ctx)) verdicts.add("ceiling");
    else if (BUDGET_APPROX_RE.test(m.ctx)) verdicts.add("approximate");
    else verdicts.add("exact");
  }
  if (verdicts.size !== 1) return cleanedDescription;
  const verdict = [...verdicts][0]!;
  if (verdict === "exact") return cleanedDescription;

  const note = verdict === "ceiling" ? ENGINE_CEILING_NOTE : ENGINE_APPROX_NOTE;
  return cleanedDescription.length > 0 ? `${cleanedDescription} ${note}` : note;
}

export function canBeClientConfirmed(
  item: Pick<Item, "evidence">,
  sourceMap: ReadonlyMap<string, Source>
): boolean {
  if (item.evidence.length === 0) return false;
  return item.evidence.every((ev) => {
    const source = sourceMap.get(ev.sourceId);
    return source !== undefined && hasExactEvidenceSpan(source, ev);
  });
}

export interface PendingChangeAuthResult {
  authorized: boolean;
  errorCode?: "EVIDENCE_NOT_FOUND" | "INVALID_TRANSITION";
  reason?: string;
}

/**
 * Shared deferred-change authorization check used identically by
 * `buildProposalFromReply` and direct `resolveDecision`.
 *
 * Rejects:
 * - Reuse of the original tentative proposal evidence.
 * - Unrelated historical evidence from sources strictly earlier than the
 *   pending change's proposal source.
 * - Surrounding client context containing uncertainty, conditional,
 *   retraction, negation, or temporal-deferral qualifiers.
 *
 * Does NOT block concrete future delivery dates (e.g., "by March 15",
 * "within 2 weeks").
 */
export function fingerprintOperation(operation: PendingItemOperation): string {
  const canonical = (value: unknown): string =>
    JSON.stringify(value, (_key, current: unknown) => {
      if (current && typeof current === "object" && !Array.isArray(current)) {
        return Object.fromEntries(
          Object.entries(current as Record<string, unknown>)
            .filter(([, v]) => v !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        );
      }
      return current;
    });
  return `op:${canonical(operation)}`;
}

/**
 * Deterministic semantic fingerprint of an Item used to bind `ScopeClearance`
 * records so material edits to title, description, commitment, or specStatus
 * invalidate stale clearances automatically.
 */
export function fingerprintItemSemantics(
  item: Pick<Item, "id" | "title" | "description" | "commitment" | "specStatus">
): string {
  return `item:${JSON.stringify({
    commitment: item.commitment,
    description: item.description,
    id: item.id,
    specStatus: item.specStatus,
    title: item.title,
  })}`;
}

/**
 * Normalizes legacy unsequenced sources in place (immutably) without altering
 * already-assigned sequences. Deterministic and idempotent.
 */
export function ensureSourceSequences(sources: readonly Source[]): Source[] {
  if (sources.every((s) => s.sequence !== undefined)) {
    return sources as Source[];
  }
  const seqMap = getSourceSequenceMap(sources);
  return sources.map((src) => ({
    ...src,
    sequence: src.sequence ?? seqMap.get(src.id)!,
  }));
}

/**
 * Returns a deterministic chronological sequence number for each source.
 * Uses engine-assigned `source.sequence` when present (immune to equal
 * timestamps and array reordering). For legacy sources lacking `sequence`,
 * derives a deterministic order from `(createdAt, arrayIndex)`.
 */
export function getSourceSequenceMap(
  sources: readonly Source[]
): Map<string, number> {
  const map = new Map<string, number>();
  const unsequenced: Array<{ id: string; idx: number; time: number }> = [];
  let maxAssigned = 0;

  for (let i = 0; i < sources.length; i++) {
    const src = sources[i]!;
    if (src.sequence !== undefined) {
      map.set(src.id, src.sequence);
      maxAssigned = Math.max(maxAssigned, src.sequence);
    } else {
      unsequenced.push({ id: src.id, idx: i, time: Date.parse(src.createdAt) });
    }
  }

  unsequenced.sort((a, b) => {
    if (Number.isFinite(a.time) && Number.isFinite(b.time) && a.time !== b.time) {
      return a.time - b.time;
    }
    return a.idx - b.idx;
  });

  let next = maxAssigned + 1;
  for (const entry of unsequenced) {
    map.set(entry.id, next++);
  }
  return map;
}

export function nextSourceSequence(sources: readonly Source[]): number {
  let maxSeq = 0;
  for (const src of sources) {
    if (src.sequence !== undefined) {
      maxSeq = Math.max(maxSeq, src.sequence);
    }
  }
  return Math.max(maxSeq, sources.length) + 1;
}

/**
 * Classifies a ReviewFlag without blindly downgrading legacy flags lacking
 * an explicit `kind` field.
 */
export function classifyReviewFlagKind(flag: ReviewFlag): ReviewFlagKind {
  if (flag.kind !== undefined) return flag.kind;
  const lower = flag.reason.toLowerCase();
  if (
    lower.includes("deferred change") ||
    lower.includes("authorization") ||
    lower.includes("stays open") ||
    lower.includes("shared confirmation")
  ) {
    return "authorization-hold";
  }
  if (
    lower.includes("conditional") ||
    lower.includes("scope-gating") ||
    lower.includes("uncertainty")
  ) {
    return "conditional-scope";
  }
  if (lower.includes("conflict")) {
    return "conflict";
  }
  return "advisory";
}

export function checkPendingChangeAuthorization(input: {
  pendingChange: NonNullable<import("@/lib/contracts").Decision["pendingChange"]>;
  decisionId?: string;
  baseVersion?: number;
  authorizationBinding?: AuthorizationBinding;
  requireBuilderVerified?: boolean;
  answerText: string;
  evidence: readonly Evidence[];
  sourceMap: ReadonlyMap<string, Source>;
  projectSources: readonly Source[];
  targetItemTitle?: string;
}): PendingChangeAuthResult {
  const {
    pendingChange,
    decisionId,
    baseVersion,
    authorizationBinding,
    requireBuilderVerified = false,
    answerText,
    evidence,
    sourceMap,
    projectSources,
    targetItemTitle,
  } = input;

  // Normalize legacy unsequenced sources BEFORE chronology/authorization checks.
  const normalizedSources = ensureSourceSequences(projectSources);
  const normalizedSourceMap = new Map<string, Source>(
    normalizedSources.map((s) => [s.id, s])
  );

  const isSameAsProposal = (ev: Evidence) =>
    pendingChange.proposalEvidence.some(
      (p) =>
        p.sourceId === ev.sourceId &&
        p.start === ev.start &&
        p.end === ev.end &&
        p.quote === ev.quote
    );

  const distinctEvidence = evidence.filter((ev) => !isSameAsProposal(ev));
  if (distinctEvidence.length === 0) {
    return {
      authorized: false,
      errorCode: "EVIDENCE_NOT_FOUND",
      reason: `Original uncertain proposal evidence for "${pendingChange.id}" cannot authorize its own confirmation.`,
    };
  }

  // Explicit builder-verified binding gate across all applying entrypoints.
  if (requireBuilderVerified) {
    if (
      !authorizationBinding ||
      authorizationBinding.mode !== "builder-verified"
    ) {
      return {
        authorized: false,
        reason: `Deferred change "${pendingChange.id}" requires an explicit builder-verified AuthorizationBinding before applying.`,
      };
    }
  }

  // Validate explicit AuthorizationBinding when supplied.
  if (authorizationBinding) {
    if (decisionId !== undefined && authorizationBinding.decisionId !== decisionId) {
      return {
        authorized: false,
        reason: `Authorization binding targets decision "${authorizationBinding.decisionId}", not "${decisionId}".`,
      };
    }
    if (authorizationBinding.pendingChangeId !== pendingChange.id) {
      return {
        authorized: false,
        reason: `Authorization binding targets pending change "${authorizationBinding.pendingChangeId}", not "${pendingChange.id}".`,
      };
    }
    const expectedFp = fingerprintOperation(pendingChange.operation);
    if (authorizationBinding.operationFingerprint !== expectedFp) {
      return {
        authorized: false,
        reason: `Authorization binding for "${pendingChange.id}" is stale: proposed operation has changed.`,
      };
    }
    if (
      baseVersion !== undefined &&
      authorizationBinding.baseVersion !== baseVersion
    ) {
      return {
        authorized: false,
        reason: `Authorization binding baseVersion ${authorizationBinding.baseVersion} does not match current version ${baseVersion}.`,
      };
    }
    if (authorizationBinding.mode === "manual-override") {
      return {
        authorized: false,
        reason: `Manual override without client consent cannot confirm client-quoted pending change "${pendingChange.id}".`,
      };
    }
  }

  // Require confirmation evidence from a distinct, strictly subsequent source.
  // Canonical `source.sequence` takes precedence over timestamps and array order.
  const proposalSourceIds = new Set(
    pendingChange.proposalEvidence.map((p) => p.sourceId)
  );
  const seqMap = getSourceSequenceMap(normalizedSources);
  const allProposalHaveSeq = [...proposalSourceIds].every(
    (id) => normalizedSourceMap.get(id)?.sequence !== undefined
  );
  let proposalSourceIdx = -1;
  let maxProposalTime = -Infinity;
  let maxProposalSeq = -Infinity;
  for (let i = 0; i < normalizedSources.length; i++) {
    const src = normalizedSources[i]!;
    if (proposalSourceIds.has(src.id)) {
      proposalSourceIdx = Math.max(proposalSourceIdx, i);
      const t = Date.parse(src.createdAt);
      if (Number.isFinite(t)) {
        maxProposalTime = Math.max(maxProposalTime, t);
      }
      const seq = seqMap.get(src.id);
      if (seq !== undefined) {
        maxProposalSeq = Math.max(maxProposalSeq, seq);
      }
    }
  }

  for (const ev of distinctEvidence) {
    if (proposalSourceIds.has(ev.sourceId)) {
      return {
        authorized: false,
        reason: `Evidence from the same message as the tentative proposal cannot authorize deferred change "${pendingChange.id}".`,
      };
    }
    const evSrc = normalizedSourceMap.get(ev.sourceId) ?? sourceMap.get(ev.sourceId);
    if (!evSrc) {
      return {
        authorized: false,
        errorCode: "EVIDENCE_NOT_FOUND",
        reason: `Unknown confirmation evidence source "${ev.sourceId}" for deferred change "${pendingChange.id}".`,
      };
    }
    const evSeq = seqMap.get(ev.sourceId);
    if (
      allProposalHaveSeq &&
      evSrc.sequence !== undefined &&
      evSeq !== undefined &&
      Number.isFinite(maxProposalSeq)
    ) {
      if (evSeq <= maxProposalSeq) {
        return {
          authorized: false,
          reason: `Historical evidence from an earlier message cannot authorize deferred change "${pendingChange.id}".`,
        };
      }
      continue;
    }

    const evTime = Date.parse(evSrc.createdAt);
    const idx = normalizedSources.findIndex((s) => s.id === ev.sourceId);
    if (
      Number.isFinite(evTime) &&
      Number.isFinite(maxProposalTime) &&
      evTime < maxProposalTime
    ) {
      return {
        authorized: false,
        reason: `Historical evidence from an earlier message cannot authorize deferred change "${pendingChange.id}".`,
      };
    }
    if (
      proposalSourceIdx >= 0 &&
      idx >= 0 &&
      idx < proposalSourceIdx &&
      (!Number.isFinite(evTime) ||
        !Number.isFinite(maxProposalTime) ||
        evTime === maxProposalTime)
    ) {
      return {
        authorized: false,
        reason: `Historical evidence from an earlier message cannot authorize deferred change "${pendingChange.id}".`,
      };
    }
  }

  const contextsToCheck: string[] = [answerText];
  for (const ev of distinctEvidence) {
    const src = sourceMap.get(ev.sourceId);
    if (!src) continue;
    contextsToCheck.push(sentenceContextAround(src.text, ev.start, ev.end));
  }

  const isWithdrawal = pendingChange.operation.kind === "supersede";

  for (const ctx of contextsToCheck) {
    const plainCtx = ctx.replace(/[\u2018\u2019]/g, "'");
    if (DEFERRAL_QUALIFIER_PATTERN.test(plainCtx)) {
      return {
        authorized: false,
        reason: `Deferred change "${pendingChange.id}" stays open: acceptance is qualified or deferred to a later time.`,
      };
    }
    if (QUALIFIED_ACCEPTANCE_PATTERN.test(plainCtx)) {
      return {
        authorized: false,
        reason: `Deferred change "${pendingChange.id}" stays open: acceptance materially qualifies or narrows the proposed scope.`,
      };
    }
    if (isWithdrawal && ANTI_WITHDRAWAL_PATTERN.test(plainCtx)) {
      return {
        authorized: false,
        reason: `Deferred withdrawal "${pendingChange.id}" stays open: reply asks to keep or retain the item.`,
      };
    }
    const signals = detectContextualSignals(ctx);
    const blocking = signals.find((s) =>
      isWithdrawal
        ? s.kind === "uncertainty" || s.kind === "conditional"
        : s.kind === "uncertainty" ||
          s.kind === "conditional" ||
          s.kind === "retraction" ||
          s.kind === "negation"
    );
    if (blocking) {
      return {
        authorized: false,
        reason: `Deferred change "${pendingChange.id}" stays open: acceptance contains ${blocking.kind} wording ("${blocking.match}").`,
      };
    }
  }

  // Same-reply target-conflict check: if another sentence in the confirmation
  // message references the target item's distinguishing tokens alongside
  // negation/deferral/uncertainty cues, hold for explicit review.
  if (targetItemTitle) {
    const titleTokens = (
      targetItemTitle.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
    ).filter((tok) => tok.length >= 4 && !STOPWORDS.has(tok));
    if (titleTokens.length > 0) {
      const checkedSources = new Set<string>();
      for (const ev of distinctEvidence) {
        if (checkedSources.has(ev.sourceId)) continue;
        checkedSources.add(ev.sourceId);
        const src = sourceMap.get(ev.sourceId);
        if (!src) continue;
        const sentences = src.text
          .split(/(?<=[.!?\n])\s+/)
          .map((s) => s.trim())
          .filter(Boolean);
        for (const sentence of sentences) {
          if (sentence.includes(ev.quote)) continue;
          const lower = sentence.toLowerCase();
          if (!titleTokens.some((tok) => lower.includes(tok))) continue;
          const hasDeferral = DEFERRAL_QUALIFIER_PATTERN.test(sentence);
          const hasBlockingSignal = detectContextualSignals(sentence).some(
            (s) =>
              s.kind === "uncertainty" ||
              s.kind === "conditional" ||
              s.kind === "retraction" ||
              s.kind === "negation"
          );
          if (hasDeferral || hasBlockingSignal) {
            return {
              authorized: false,
              reason: `Deferred change "${pendingChange.id}" stays open: another sentence in the same reply defers or contradicts "${targetItemTitle}".`,
            };
          }
        }
      }
    }
  }

  return { authorized: true };
}

const STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "but", "to", "of", "in", "on", "at", "by",
  "for", "with", "is", "are", "was", "were", "be", "been", "it", "this", "that",
  "these", "those", "we", "i", "you", "they", "our", "your", "my", "as", "so",
  "if", "not", "no", "yes", "ok", "need", "want", "please", "also", "just",
]);

const TOKEN_CHAR = /[\p{L}\p{N}\p{M}]/u;
const POLARITY_PREFIXES = new Set([
  "non",
  "un",
  "anti",
  "no",
  "ex",
  "pre",
  "post",
]);

/**
 * Conservative evidence-adequacy check for **item/requirement claims**.
 * Intentionally NOT applied to direct short decision replies (e.g., "Yes", "No", "2").
 *
 * Enforces:
 * - Non-empty, non-punctuation, non-stopword quotes with length >= 2.
 * - Whole-token Unicode boundaries (`[\p{L}\p{N}\p{M}]`) at ALL lengths
 *   (blocks mid-word slices and split NFD combining marks).
 * - Numeric continuity (blocks slicing `"000"` from `"25,000"` or `"50"` from `"12.50"`).
 * - Hyphenated polarity-prefix guard (blocks `"refundable"` from `"non-refundable"`).
 *
 * NOTE: Lexical adequacy does NOT establish semantic entailment.
 */
export function isAdequateItemEvidence(
  ev: Evidence,
  source: Source
): boolean {
  if (!hasExactEvidenceSpan(source, ev)) return false;
  const trimmed = ev.quote.trim();
  if (trimmed.length < 2) return false;
  if (!/[\p{L}\p{N}]/u.test(trimmed)) return false;

  const words = trimmed.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  if (words.length === 0) return false;
  if (words.every((w) => STOPWORDS.has(w))) return false;

  const leadingWs = ev.quote.length - ev.quote.trimStart().length;
  const trailingWs = ev.quote.length - ev.quote.trimEnd().length;
  const effectiveStart = ev.start + leadingWs;
  const effectiveEnd = ev.end - trailingWs;
  const prev = effectiveStart > 0 ? source.text.charAt(effectiveStart - 1) : "";
  const next =
    effectiveEnd < source.text.length ? source.text.charAt(effectiveEnd) : "";
  const firstChar = source.text.charAt(effectiveStart);
  const lastChar = source.text.charAt(effectiveEnd - 1);

  // Whole-token boundary check at ALL lengths (covers Unicode combining marks).
  if (TOKEN_CHAR.test(firstChar) && TOKEN_CHAR.test(prev)) {
    return false;
  }
  if (TOKEN_CHAR.test(lastChar) && TOKEN_CHAR.test(next)) {
    return false;
  }

  // Numeric continuity guard (e.g., reject "000" from "25,000" or "50" from "12.50").
  if (/\p{N}/u.test(firstChar) && (prev === "," || prev === ".")) {
    const beforeSep =
      effectiveStart >= 2 ? source.text.charAt(effectiveStart - 2) : "";
    if (/\p{N}/u.test(beforeSep)) return false;
  }
  if (/\p{N}/u.test(lastChar) && (next === "," || next === ".")) {
    const afterSep =
      effectiveEnd + 1 < source.text.length
        ? source.text.charAt(effectiveEnd + 1)
        : "";
    if (/\p{N}/u.test(afterSep)) return false;
  }

  // Hyphenated polarity-prefix guard (e.g., reject "refundable" from "non-refundable").
  if (prev === "-" || prev === "\u2013") {
    const prefixSlice = source.text.slice(0, effectiveStart - 1);
    const prefixMatch = /([\p{L}]+)$/u.exec(prefixSlice);
    if (prefixMatch && POLARITY_PREFIXES.has(prefixMatch[1]!.toLowerCase())) {
      return false;
    }
  }

  return true;
}

export function hasDeferralQualifier(text: string): boolean {
  return DEFERRAL_QUALIFIER_PATTERN.test(text);
}

export function getContentTokens(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(
    (tok) => tok.length >= 3 && !STOPWORDS.has(tok)
  );
}

const SCOPE_GATING_LEADING_CLAUSE =
  /^\s*(?:depending\s+on|assuming|provided\s+that|subject\s+to)\b/i;
const SCOPE_GATING_BUSINESS_CONDITION =
  /\b(?:if|unless|only\s+if|depending\s+on|assuming|provided\s+that|in\s+case)\b[^.!?\n]{0,80}\b(?:sales|revenue|funding|budget|team\s+expands?|we\s+grow|go(?:es)?\s+well|picks?\s+up|works?\s+out|phase\s*(?:2|two)|next\s+(?:quarter|month|year)|after\s+launch|traffic\s+grows?|approv(?:ed|al)|if\s+needed|if\s+required|if\s+time\s+allows?|if\s+possible|later)\b|\bagar\b[^.!?\n]{0,80}\b(?:sales|revenue|funding|budget|team|achhi|achha|bada|badi|hoga|hogi|hua|toh|baad\s+mein|zaroorat)\b/i;
const BEHAVIORAL_UX_CONDITION =
  /\b(?:if|when)\s+(?:a\s+|the\s+)?(?:login|password|form|payment|request|upload|search|user|order|session|photo|image|link|api|server|email)\b[^.!?\n]{0,50}\b(?:fails?|wrong|invalid|empty|missing|times?\s+out|errors?|submitted?|placed|succeeds?|expires?)\b|\bagar\b[^.!?\n]{0,50}\b(?:payment|login|form|order|upload|request|api|server)\b[^.!?\n]{0,30}\b(?:fail\s+ho|galat\s+ho|invalid\s+ho|error\s+aaye|khali\s+ho)\b/i;

/**
 * Distinguishes **scope-gating conditions** (conditions governing *whether* a
 * requirement is authorized to be built) from **behavioral/UX conditions**
 * (conditions describing *how* confirmed functionality should behave).
 */
export function isScopeGatingConditionalSentence(text: string): boolean {
  if (SCOPE_GATING_LEADING_CLAUSE.test(text)) return true;
  if (BEHAVIORAL_UX_CONDITION.test(text)) return false;
  if (SCOPE_GATING_BUSINESS_CONDITION.test(text)) return true;
  return false;
}

const BUDGET_CONFLICT_CUE =
  /\b(?:budget|price\s+cap|fixed\s+price|quote\s+cap|max(?:imum)?\s+spend|cost\s+cap)\b/i;
const CONFLICT_MONEY_AMOUNT =
  /(?:(?:[\$£€₹]|\b(?:inr|usd|eur|gbp|rs\.?))\s*\d[\d,]*(?:\.\d+)?(?:\s*(?:k|m|lakhs?|lacs?)\b)?|\d[\d,]*(?:\.\d+)?(?:\s*(?:k|m|lakhs?|lacs?))?\s*(?:inr|usd|eur|gbp|rs\.?|dollars?|rupees?)\b)/gi;

export function extractNormalizedAmounts(text: string): string[] {
  const matches = text.match(CONFLICT_MONEY_AMOUNT) ?? [];
  return [
    ...new Set(matches.map((m) => m.toLowerCase().replace(/\s+/g, " ").trim())),
  ];
}

export type BudgetConflictStatus = "none" | "unresolved" | "superseded";

/**
 * Classifies whether an active `confirmed` budget item is blocked by a linked
 * ambiguity/tension decision presenting >=2 competing money amounts:
 * - `"unresolved"`: the conflict decision is still `open`.
 * - `"superseded"`: the conflict decision was `resolved` in favor of a
 *   different money amount than this item states.
 * - `"none"`: no conflict, or resolved in favor of this item's amount.
 *
 * Conservative by design: does NOT affect non-budget items, `"missing"`
 * inclusion/tax decisions, or fixed budgets with unresolved implementation details.
 */
export function getBudgetConflictStatus(
  item: Item,
  state: Pick<import("@/lib/contracts").ProjectState, "items" | "decisions">
): BudgetConflictStatus {
  if (item.lifecycle !== "active" || item.commitment !== "confirmed") {
    return "none";
  }
  const text = `${item.title} ${item.description}`;
  const itemAmounts = extractNormalizedAmounts(text);
  if (!BUDGET_CONFLICT_CUE.test(text) || itemAmounts.length === 0) {
    return "none";
  }

  for (const decision of state.decisions) {
    if (decision.origin !== "ambiguity" && decision.origin !== "tension") {
      continue;
    }
    const isLinked =
      item.linkedDecisionIds.includes(decision.id) ||
      decision.linkedItemIds.includes(item.id);
    if (!isLinked) continue;

    const amounts = new Set<string>();
    for (const option of decision.options) {
      for (const a of extractNormalizedAmounts(option.label)) amounts.add(a);
    }
    if (amounts.size < 2) {
      for (const other of state.items) {
        if (other.lifecycle !== "active" || other.commitment === "excluded") {
          continue;
        }
        const linkedToDecision =
          other.linkedDecisionIds.includes(decision.id) ||
          decision.linkedItemIds.includes(other.id);
        if (!linkedToDecision) continue;
        for (const a of extractNormalizedAmounts(`${other.title} ${other.description}`)) {
          amounts.add(a);
        }
      }
    }
    if (amounts.size < 2) continue;

    if (decision.status === "open") {
      return "unresolved";
    }
    if (decision.status === "resolved" && decision.answer) {
      const answerAmounts = extractNormalizedAmounts(decision.answer.text);
      if (
        answerAmounts.length > 0 &&
        !itemAmounts.some((amt) => answerAmounts.includes(amt))
      ) {
        return "superseded";
      }
    }
  }
  return "none";
}

export function isBlockedByUnresolvedBudgetConflict(
  item: Item,
  state: Pick<import("@/lib/contracts").ProjectState, "items" | "decisions">
): boolean {
  return getBudgetConflictStatus(item, state) === "unresolved";
}

/**
 * Generalized structural conflict isolation (P2 / P13).
 *
 * Isolates an active `confirmed` item if:
 * 1. `getBudgetConflictStatus` detects a budget conflict (open or superseded), OR
 * 2. It belongs to a multi-item conflict cluster: a `tension` (or `ambiguity`
 *    presenting competing items) decision linking >= 2 active non-excluded items.
 *    When open, all cluster items are `"unresolved"`. When resolved with an
 *    option label matching a different cluster item, losing items are `"superseded"`.
 *
 * Conservative by design: a confirmed parent deliverable linked 1-to-1 to an
 * open implementation-choice decision (e.g., "SMS vs. WhatsApp reminders")
 * has < 2 linked active items and remains `"none"`.
 */
export function getItemConflictStatus(
  item: Item,
  state: Pick<
    import("@/lib/contracts").ProjectState,
    "items" | "decisions" | "dependencies"
  >
): BudgetConflictStatus {
  const budgetStatus = getBudgetConflictStatus(item, state);
  if (budgetStatus !== "none") return budgetStatus;
  if (item.lifecycle !== "active" || item.commitment !== "confirmed") {
    return "none";
  }

  for (const decision of state.decisions) {
    if (decision.origin !== "tension" && decision.origin !== "ambiguity") {
      continue;
    }
    const isItemLinked =
      item.linkedDecisionIds.includes(decision.id) ||
      decision.linkedItemIds.includes(item.id);
    if (!isItemLinked) continue;

    // Collect distinct active non-excluded items linked to this decision.
    const clusterItems = state.items.filter(
      (other) =>
        other.lifecycle === "active" &&
        other.commitment !== "excluded" &&
        (other.linkedDecisionIds.includes(decision.id) ||
          decision.linkedItemIds.includes(other.id))
    );
    if (clusterItems.length < 2) continue;

    // For `ambiguity` (as opposed to explicit `tension`), require either
    // competing amounts or option labels matching multiple cluster items so
    // complementary requirements linked to a shared clarification stay confirmed.
    if (decision.origin === "ambiguity") {
      const amounts = new Set<string>();
      for (const opt of decision.options) {
        for (const a of extractNormalizedAmounts(opt.label)) amounts.add(a);
      }
      const optionTokens = decision.options.map((opt) =>
        getContentTokens(opt.label)
      );
      const matchedItems = clusterItems.filter((ci) => {
        const text = `${ci.title} ${ci.description}`.toLowerCase();
        return optionTokens.some(
          (toks) => toks.length > 0 && toks.every((t) => text.includes(t))
        );
      });
      if (amounts.size < 2 && matchedItems.length < 2) {
        continue;
      }
    }

    if (decision.status === "open") {
      return "unresolved";
    }
    if (decision.status === "resolved" && decision.answer) {
      const answerTokens = getContentTokens(decision.answer.text);
      if (answerTokens.length > 0) {
        const itemText = `${item.title} ${item.description}`.toLowerCase();
        const itemMatches = answerTokens.every((t) => itemText.includes(t));
        const otherMatches = clusterItems.some((other) => {
          if (other.id === item.id) return false;
          const otherText = `${other.title} ${other.description}`.toLowerCase();
          return answerTokens.every((t) => otherText.includes(t));
        });
        if (!itemMatches && otherMatches) {
          return "superseded";
        }
      }
    }
  }

  return "none";
}

/**
 * Determines provenance after a builder edit. Modifying any semantic field
 * (`title`, `description`, `commitment`, or `specStatus`) switches provenance
 * to `"builder-edited"` so builder-altered requirements never retain
 * `"client-quoted"` attribution. Review-only updates preserve provenance.
 */
export function resolveEditedProvenance(
  before: Pick<
    Item,
    "provenance" | "title" | "description" | "commitment" | "specStatus"
  >,
  patch: {
    title?: string;
    description?: string;
    commitment?: Item["commitment"];
    specStatus?: Item["specStatus"];
  }
): ItemProvenance {
  const titleChanged = patch.title !== undefined && patch.title !== before.title;
  const descriptionChanged =
    patch.description !== undefined && patch.description !== before.description;
  const commitmentChanged =
    patch.commitment !== undefined && patch.commitment !== before.commitment;
  const specStatusChanged =
    patch.specStatus !== undefined && patch.specStatus !== before.specStatus;
  return titleChanged ||
    descriptionChanged ||
    commitmentChanged ||
    specStatusChanged
    ? "builder-edited"
    : before.provenance;
}
