import {
  SourceSchema,
  type EngineResult,
  type Evidence,
  type Source,
  type VerifiedEvidenceResult,
} from "@/lib/contracts";
import {
  detectContextualSignals,
  fail,
  ok,
  sentenceContextAround,
} from "./shared";

export interface ExactSpan {
  start: number;
  end: number;
}

/**
 * Finds all exact, case-sensitive UTF-16 occurrences of `quote` in `text`.
 * Advances by 1 code unit after each match so overlapping repeats are detected.
 */
export function findAllExactOccurrences(
  text: string,
  quote: string
): ExactSpan[] {
  if (quote.length === 0) return [];
  const spans: ExactSpan[] = [];
  let cursor = 0;
  while (cursor <= text.length - quote.length) {
    const index = text.indexOf(quote, cursor);
    if (index === -1) break;
    spans.push({ start: index, end: index + quote.length });
    cursor = index + 1;
  }
  return spans;
}

function contextualSignature(
  text: string,
  span: ExactSpan
): { key: string; kinds: string[] } {
  const context = sentenceContextAround(text, span.start, span.end);
  const kinds = [...new Set(detectContextualSignals(context).map((s) => s.kind))].sort();
  return { key: kinds.join("|"), kinds };
}

export type EvidenceRecoveryKind =
  | "outer-quote-wrapper"
  | "edge-ellipsis"
  | "quote-and-edge-ellipsis"
  | "case-only";

export interface EvidenceRecoveryRecord {
  originalQuote: string;
  recoveredQuote: string;
  recoveryKind: EvidenceRecoveryKind;
  start: number;
  end: number;
}

export interface RecoveredEvidenceResult extends VerifiedEvidenceResult {
  recovered: EvidenceRecoveryRecord[];
}

const OUTER_WRAPPER_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['"', '"'],
  ["\u201C", "\u201D"],
];

const EDGE_ELLIPSIS_RE = /^(?:\.{3}|\u2026)+|(?:\.{3}|\u2026)+$/g;
const INTERNAL_ELLIPSIS_RE = /(?:\.{3}|\u2026)+/;
const MIN_CASE_ONLY_RECOVERY_LEN = 12;

/**
 * ASCII-only lowercasing preserving exact UTF-16 code-unit length.
 * Non-ASCII characters (Unicode punctuation, Devanagari, combining marks,
 * non-breaking hyphens) are left completely untouched.
 */
function toAsciiLower(input: string): string {
  return input.replace(/[A-Z]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) + 32)
  );
}

function findUniqueAsciiCaseInsensitiveSpan(
  sourceText: string,
  candidate: string
): ExactSpan | null {
  if (candidate.length < MIN_CASE_ONLY_RECOVERY_LEN) return null;
  const loweredSource = toAsciiLower(sourceText);
  const loweredCandidate = toAsciiLower(candidate);
  if (loweredSource.length !== sourceText.length) return null;
  if (loweredCandidate.length !== candidate.length) return null;

  const matches = findAllExactOccurrences(loweredSource, loweredCandidate);
  if (matches.length !== 1) return null;
  const span = matches[0]!;
  if (span.end - span.start !== candidate.length) return null;
  return span;
}

function stripMatchedOuterQuotes(input: string): { text: string; stripped: boolean } {
  const trimmed = input.trim();
  for (const [open, close] of OUTER_WRAPPER_PAIRS) {
    if (trimmed.length >= open.length + close.length + 1 && trimmed.startsWith(open) && trimmed.endsWith(close)) {
      const inner = trimmed.slice(open.length, trimmed.length - close.length).trim();
      if (inner.length > 0) {
        return { text: inner, stripped: true };
      }
    }
  }
  return { text: trimmed, stripped: false };
}

function stripEdgeEllipses(input: string): { text: string; stripped: boolean } {
  const trimmed = input.trim();
  const strippedText = trimmed.replace(EDGE_ELLIPSIS_RE, "").trim();
  return {
    text: strippedText,
    stripped: strippedText !== trimmed && strippedText.length > 0,
  };
}

/**
 * Attempts deterministic, conservative recovery of an exact contiguous UTF-16
 * source span from harmless outer formatting wrappers (symmetrically matched
 * outer double quotes and/or leading/trailing ellipses) or a unique ASCII
 * case-only mismatch (>= 12 chars, identical UTF-16 length).
 *
 * Internal ellipses, ambiguous matches, transliterations, Unicode folding,
 * and fuzzy matches are intentionally rejected.
 */
export function recoverEvidenceQuote(
  sourceText: string,
  rawQuote: string
): Omit<EvidenceRecoveryRecord, "originalQuote"> | null {
  if (rawQuote.length === 0 || rawQuote.trim().length === 0) return null;

  // Already exact — no recovery needed.
  if (findAllExactOccurrences(sourceText, rawQuote).length > 0) return null;

  const quoteResult = stripMatchedOuterQuotes(rawQuote);
  const edgeResult = stripEdgeEllipses(quoteResult.text);
  const candidate = edgeResult.text;
  if (candidate.length === 0) return null;

  // Never auto-recover internal ellipses — omitted words can conceal qualifiers.
  if (INTERNAL_ELLIPSIS_RE.test(candidate)) return null;

  if (quoteResult.stripped || edgeResult.stripped) {
    const matches = findAllExactOccurrences(sourceText, candidate);
    if (matches.length !== 1) return null;
    const span = matches[0]!;
    const slice = sourceText.slice(span.start, span.end);
    if (slice !== candidate) return null;

    const recoveryKind: EvidenceRecoveryKind =
      quoteResult.stripped && edgeResult.stripped
        ? "quote-and-edge-ellipsis"
        : quoteResult.stripped
          ? "outer-quote-wrapper"
          : "edge-ellipsis";

    return { recoveredQuote: slice, recoveryKind, start: span.start, end: span.end };
  }

  // Unique ASCII case-only fallback (never folds Unicode or accepts ambiguity).
  const caseSpan = findUniqueAsciiCaseInsensitiveSpan(sourceText, candidate);
  if (!caseSpan) return null;
  const exactSlice = sourceText.slice(caseSpan.start, caseSpan.end);
  if (exactSlice.length !== candidate.length) return null;
  return {
    recoveredQuote: exactSlice,
    recoveryKind: "case-only",
    start: caseSpan.start,
    end: caseSpan.end,
  };
}

/**
 * Deterministic evidence recovery stage followed by strict exact UTF-16
 * `verifyEvidence` verification as the final invariant.
 *
 * Original unmatched AI quotes are never silently rewritten: recovered quotes
 * are reported in `recovered` and emitted as review warnings.
 */
export function verifyEvidenceWithRecovery(
  source: Source,
  quotes: readonly string[]
): EngineResult<RecoveredEvidenceResult> {
  const parsedSource = SourceSchema.safeParse(source);
  if (!parsedSource.success) {
    return fail("INVALID_SCHEMA", "Invalid source record for evidence verification.", {
      issues: parsedSource.error.issues,
    });
  }

  const original = parsedSource.data;
  const candidateQuotes: string[] = [];
  const recovered: EvidenceRecoveryRecord[] = [];
  const warnings: string[] = [];

  for (const rawQuote of quotes) {
    if (rawQuote.length === 0 || rawQuote.trim().length === 0) {
      candidateQuotes.push(rawQuote);
      continue;
    }
    if (findAllExactOccurrences(original.text, rawQuote).length > 0) {
      candidateQuotes.push(rawQuote);
      continue;
    }
    const rec = recoverEvidenceQuote(original.text, rawQuote);
    if (rec) {
      candidateQuotes.push(rec.recoveredQuote);
      recovered.push({ originalQuote: rawQuote, ...rec });
      warnings.push(
        `Recovered exact evidence (${rec.recoveryKind}): original "${rawQuote}" -> verified "${rec.recoveredQuote}".`
      );
    } else {
      candidateQuotes.push(rawQuote);
    }
  }

  // Final invariant: always run strict exact UTF-16 verification.
  const strict = verifyEvidence(original, candidateQuotes);
  if (!strict.ok) return strict;

  return ok(
    {
      verified: strict.value.verified,
      unmatchedQuotes: strict.value.unmatchedQuotes,
      recovered,
    },
    [...warnings, ...strict.warnings]
  );
}

/**
 * Verifies verbatim evidence quotations against the original source text
 * using JavaScript UTF-16 code unit indices (inclusive start, exclusive end).
 *
 * - Empty, whitespace-only, unmatched, or fabricated quotes go into `unmatchedQuotes`.
 * - Repeated exact quotations are distinguished from missing quotes: all exact
 *   matching occurrences are retained in `verified` and an ambiguity warning is
 *   emitted noting whether their surrounding contexts are equivalent or conflicting.
 */
export function verifyEvidence(
  source: Source,
  quotes: readonly string[]
): EngineResult<VerifiedEvidenceResult> {
  const parsedSource = SourceSchema.safeParse(source);
  if (!parsedSource.success) {
    return fail("INVALID_SCHEMA", "Invalid source record for evidence verification.", {
      issues: parsedSource.error.issues,
    });
  }

  const original = parsedSource.data;
  const verified: Evidence[] = [];
  const unmatchedQuotes: string[] = [];
  const warnings: string[] = [];

  for (const quote of quotes) {
    if (quote.length === 0 || quote.trim().length === 0) {
      unmatchedQuotes.push(quote);
      warnings.push("Rejected empty or whitespace-only evidence quotation.");
      continue;
    }

    const matches = findAllExactOccurrences(original.text, quote);

    if (matches.length === 0) {
      unmatchedQuotes.push(quote);
      warnings.push(
        `Evidence quotation not found verbatim in source "${original.id}": "${quote}".`
      );
      continue;
    }

    if (matches.length > 1) {
      const signatures = matches.map((span) =>
        contextualSignature(original.text, span)
      );
      const uniqueKeys = new Set(signatures.map((s) => s.key));
      const allKinds = [...new Set(signatures.flatMap((s) => s.kinds))];

      for (const span of matches) {
        if (original.text.slice(span.start, span.end) === quote) {
          verified.push({
            sourceId: original.id,
            quote,
            start: span.start,
            end: span.end,
          });
        }
      }

      if (uniqueKeys.size > 1) {
        warnings.push(
          `Ambiguous repeated quotation (${matches.length} occurrences) with conflicting contextual signals (${allKinds.join(", ")}) in source "${original.id}": "${quote}". Retained all exact matches for review.`
        );
      } else {
        warnings.push(
          `Ambiguous repeated quotation (${matches.length} occurrences) with equivalent context in source "${original.id}": "${quote}". Retained all exact matches for review.`
        );
      }
      continue;
    }

    const span = matches[0]!;
    if (original.text.slice(span.start, span.end) !== quote) {
      unmatchedQuotes.push(quote);
      warnings.push(`Evidence span verification failed for quotation: "${quote}".`);
      continue;
    }

    verified.push({
      sourceId: original.id,
      quote,
      start: span.start,
      end: span.end,
    });
  }

  return ok({ verified, unmatchedQuotes }, warnings);
}
