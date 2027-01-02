import { z } from 'zod';
import type { ExtractionDraft, ReplyDraft, Source } from '@/lib/contracts';
import { verifyEvidenceWithRecovery } from '@/lib/engine';
import type { Prompt } from './prompts';

export interface RepairCandidate {
  key: string;
  kind: 'item' | 'decision' | 'newItem' | 'itemUpdate' | 'newDecision';
  title: string;
  description: string;
  commitment?: string;
  invalidQuotes: string[];
}

export interface RepairAuditRecord {
  attempted: boolean;
  repairedKeys: string[];
  rejectedKeys: string[];
  skippedReason?: 'clean' | 'budget-time' | 'provider-error' | 'invalid-response';
}

export const QuoteRepairResponseSchema = z.object({
  repairs: z.array(
    z.object({
      key: z.string().min(1),
      evidenceQuotes: z.array(z.string().min(1)).min(1),
    })
  ),
});

export type QuoteRepairResponse = z.infer<typeof QuoteRepairResponseSchema>;

const RELEVANCE_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'will', 'want',
  'need', 'have', 'make', 'keep', 'only', 'also', 'more', 'less', 'item', 'page',
  'client', 'builder', 'budget', 'deadline', 'confirmed', 'excluded', 'tentative',
  'update', 'should', 'would', 'could', 'must', 'please', 'about', 'after',
]);

function semanticTokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/i)
      .filter((t) => t.length >= 3 && !RELEVANCE_STOPWORDS.has(t))
  );
}

/**
 * Conservative semantic-relevance gate: prevents accepting an unrelated exact
 * substring (e.g., "Hi" or a different sentence) as repaired evidence.
 * Requires at least one meaningful shared token or matching numeric value.
 */
export function hasMinimalSemanticOverlap(
  candidateTitle: string,
  candidateDescription: string,
  quote: string
): boolean {
  const candText = `${candidateTitle} ${candidateDescription}`;
  const candTokens = semanticTokens(candText);
  const quoteTokens = semanticTokens(quote);
  for (const tok of candTokens) {
    if (quoteTokens.has(tok)) return true;
  }
  const candNums: string[] = candText.match(/\d+/g) ?? [];
  const quoteNums: string[] = quote.match(/\d+/g) ?? [];
  return candNums.some((n) => quoteNums.includes(n));
}

const CONTRADICTORY_NEGATION_RE =
  /\b(?:no|not|don'?t|do\s+not|doesn'?t|without|skip|exclude[ds]?|avoid|never|drop|remove|cancel|nahi|nhi|mat|bina|rehne\s+do|hata\s+do)\b/i;

const TENTATIVE_OR_DEFERRED_RE =
  /\b(?:maybe|might|possibly|perhaps|considering|thinking\s+about|potentially|probably|if\s+we|if\s+budget|if\s+time|depends\s+on|depending\s+on|subject\s+to|pending\s+approval|tbd|later|phase\s*2|shayad|dekhte\s+hain|baad\s+mein|agar|soch\s+rahe|ho\s+sakta)\b/i;

const MATERIAL_RESTRICTION_RE =
  /\b(?:only|except|excluding|exclusive\s+of|plus\s+(?:tax|gst)|up\s+to|at\s+most|at\s+least|maximum|max\b|minimum|min\b|no\s+more\s+than|cap(?:ped)?|ceiling|approx(?:imately)?|roughly|around|subject\s+to|provided\s+that|unless|sirf|ke\s+alawa|zyada\s+se\s+zyada)\b/i;

const MONTH_RE =
  /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/gi;

function normalizeMonth(raw: string): string {
  return raw.toLowerCase().slice(0, 3);
}

function extractNormalizedNumbers(text: string): string[] {
  const matches = text.match(/\d[\d,]*(?:\.\d+)?/g) ?? [];
  return matches.map((m) => m.replace(/,/g, ""));
}

const ENTITY_STOPWORDS = new Set([
  "The", "And", "For", "With", "From", "That", "This", "Into", "Will",
  "Want", "Need", "Have", "Make", "Keep", "Only", "Also", "More", "Less",
  "Please", "About", "After", "Before", "Build", "Create", "Setup", "Set",
  "Add", "Update", "Include", "Exclude", "Project", "Client", "Builder",
  "Budget", "Deadline", "Timeline", "Confirmed", "Tentative", "Excluded",
  "Jan", "January", "Feb", "February", "Mar", "March", "Apr", "April",
  "May", "Jun", "June", "Jul", "July", "Aug", "August", "Sep", "Sept",
  "September", "Oct", "October", "Nov", "November", "Dec", "December",
  "Mon", "Monday", "Tue", "Tuesday", "Wed", "Wednesday", "Thu", "Thursday",
  "Fri", "Friday", "Sat", "Saturday", "Sun", "Sunday", "AM", "PM",
]);

function collectMidSentenceCaps(text: string): Set<string> {
  const found = new Set<string>();
  const sentences = text.split(/[.!?\n]+/);
  for (const s of sentences) {
    const words = s.trim().match(/\b[A-Za-z][A-Za-z0-9]{1,}\b/g) ?? [];
    for (let i = 1; i < words.length; i++) {
      const w = words[i]!;
      if (!ENTITY_STOPWORDS.has(w) && /^[A-Z][a-z]+/.test(w)) {
        found.add(w.toLowerCase());
      }
    }
  }
  return found;
}

function extractDistinctiveEntities(
  text: string,
  referenceMidSentenceCaps?: ReadonlySet<string>
): Set<string> {
  const entities = new Set<string>();
  const words = text.match(/\b[A-Za-z][A-Za-z0-9]{1,}\b/g) ?? [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (ENTITY_STOPWORDS.has(w)) continue;
    const isAcronym = w.length >= 2 && w === w.toUpperCase() && /[A-Z]/.test(w);
    const isCamelOrMixed = /[a-z][A-Z]/.test(w);
    const isMidSentenceCap = i > 0 && /^[A-Z][a-z]+/.test(w);
    // Recognize sentence-initial proper nouns (e.g. "French audio guide...") when
    // the reference source confirms they are capitalized mid-sentence.
    const isConfirmedInitialProper =
      i === 0 &&
      /^[A-Z][a-z]+/.test(w) &&
      (referenceMidSentenceCaps?.has(w.toLowerCase()) ?? false);
    if (isAcronym || isCamelOrMixed || isMidSentenceCap || isConfirmedInitialProper) {
      entities.add(w.toLowerCase());
    }
  }
  return entities;
}

function enclosingSentence(sourceText: string, start: number, end: number): string {
  let left = start;
  while (left > 0 && !/[.!?\n]/.test(sourceText[left - 1]!)) {
    left--;
  }
  let right = end;
  while (right < sourceText.length && !/[.!?\n]/.test(sourceText[right]!)) {
    right++;
  }
  return sourceText.slice(left, right).trim();
}

/**
 * Stricter semantic validation for repaired quotations.
 * Lexical overlap alone is never sufficient; returns false (preserving quarantine)
 * on contradictory polarity, mismatched numbers/dates/entities, tentative evidence
 * for confirmed candidates, or omitted material restrictions/qualifiers.
 */
export function isRepairQuoteSemanticallySafe(
  candidate: Pick<RepairCandidate, "title" | "description" | "commitment">,
  sourceText: string,
  quote: string,
  start: number,
  end: number
): boolean {
  if (!hasMinimalSemanticOverlap(candidate.title, candidate.description, quote)) {
    return false;
  }

  const candText = `${candidate.title} ${candidate.description}`;
  const sentence = enclosingSentence(sourceText, start, end);

  // 1. Contradictory polarity: confirmed/positive candidate vs negated quote.
  if (candidate.commitment !== "excluded" && !CONTRADICTORY_NEGATION_RE.test(candText)) {
    if (CONTRADICTORY_NEGATION_RE.test(quote)) {
      return false;
    }
  }

  // 2. Tentative/deferred evidence supporting a confirmed candidate.
  if (candidate.commitment === "confirmed") {
    if (TENTATIVE_OR_DEFERRED_RE.test(quote) || TENTATIVE_OR_DEFERRED_RE.test(sentence)) {
      return false;
    }
  }

  // 3. Mismatched amounts/quantities.
  const candNums = extractNormalizedNumbers(candText);
  const quoteNums = extractNormalizedNumbers(quote);
  if (candNums.length > 0 && quoteNums.length > 0) {
    const missingFromQuote = candNums.some((n) => !quoteNums.includes(n));
    const unexpectedInQuote = quoteNums.some((n) => !candNums.includes(n));
    if (missingFromQuote && unexpectedInQuote) {
      return false;
    }
  }
  if (candNums.length > 0 && quoteNums.length === 0) {
    // Candidate specifies numeric constraint/amount, but quote omits all numbers
    // while the enclosing sentence contains a number.
    const sentenceNums = extractNormalizedNumbers(sentence);
    if (candNums.some((n) => sentenceNums.includes(n))) {
      return false;
    }
  }

  // 4. Mismatched month/date references.
  const candMonths = new Set(
    [...candText.matchAll(MONTH_RE)].map((m) => normalizeMonth(m[1]!))
  );
  const quoteMonths = new Set(
    [...quote.matchAll(MONTH_RE)].map((m) => normalizeMonth(m[1]!))
  );
  if (candMonths.size > 0 && quoteMonths.size > 0) {
    const hasMatch = [...candMonths].some((m) => quoteMonths.has(m));
    if (!hasMatch) {
      return false;
    }
  }

  // 5. Mismatched distinctive named entities / proper technical terms.
  const midSentenceCaps = collectMidSentenceCaps(sourceText);
  const candEntities = extractDistinctiveEntities(candText, midSentenceCaps);
  const quoteEntities = extractDistinctiveEntities(quote, midSentenceCaps);
  if (candEntities.size > 0 && quoteEntities.size > 0) {
    const hasEntityMatch = [...candEntities].some((e) => quoteEntities.has(e));
    const hasForeignEntity = [...quoteEntities].some((e) => !candEntities.has(e));
    if (!hasEntityMatch && hasForeignEntity) {
      return false;
    }
  }

  // 6. Material restrictions/qualifiers present in enclosing sentence but omitted from quote.
  const sentenceRestrictions = [...sentence.matchAll(new RegExp(MATERIAL_RESTRICTION_RE.source, "gi"))].map(
    (m) => m[0].toLowerCase()
  );
  if (sentenceRestrictions.length > 0) {
    const quoteLower = quote.toLowerCase();
    const omittedRestriction = sentenceRestrictions.some((r) => !quoteLower.includes(r));
    if (omittedRestriction) {
      return false;
    }
  }

  return true;
}

function makeTempSource(text: string): Source {
  return {
    id: 'repair_src',
    kind: 'initial',
    text,
    createdAt: '2027-01-01T00:00:00.000Z',
    sequence: 1,
  };
}

/**
 * Collects item/decision candidates whose evidence failed `verifyEvidenceWithRecovery`.
 * Intentionally EXCLUDES `decisionResolutions` so evidence repair can NEVER
 * authorize pending scope changes.
 */
export function collectInvalidExtractionCandidates(
  draft: ExtractionDraft,
  sourceText: string
): RepairCandidate[] {
  const src = makeTempSource(sourceText);
  const invalid: RepairCandidate[] = [];
  for (const item of draft.items) {
    const res = verifyEvidenceWithRecovery(src, item.evidenceQuotes);
    if (!res.ok || res.value.verified.length === 0) {
      invalid.push({
        key: `item:${item.tempId}`,
        kind: 'item',
        title: item.title,
        description: item.description,
        commitment: item.commitment,
        invalidQuotes: [...item.evidenceQuotes],
      });
    }
  }
  for (const dec of draft.decisions) {
    if (dec.evidenceQuotes.length === 0) continue;
    const res = verifyEvidenceWithRecovery(src, dec.evidenceQuotes);
    if (!res.ok || res.value.verified.length === 0) {
      invalid.push({
        key: `decision:${dec.tempId}`,
        kind: 'decision',
        title: dec.title,
        description: dec.question,
        invalidQuotes: [...dec.evidenceQuotes],
      });
    }
  }
  return invalid;
}

export function collectInvalidReplyCandidates(
  draft: ReplyDraft,
  replyText: string
): RepairCandidate[] {
  const src = makeTempSource(replyText);
  const invalid: RepairCandidate[] = [];
  for (const item of draft.newItems) {
    const res = verifyEvidenceWithRecovery(src, item.evidenceQuotes);
    if (!res.ok || res.value.verified.length === 0) {
      invalid.push({
        key: `newItem:${item.tempId}`,
        kind: 'newItem',
        title: item.title,
        description: item.description,
        commitment: item.commitment,
        invalidQuotes: [...item.evidenceQuotes],
      });
    }
  }
  draft.itemUpdates.forEach((upd, idx) => {
    const res = verifyEvidenceWithRecovery(src, upd.evidenceQuotes);
    if (!res.ok || res.value.verified.length === 0) {
      invalid.push({
        key: `itemUpdate:${upd.targetItemId}:${idx}`,
        kind: 'itemUpdate',
        title: upd.title ?? upd.targetItemId,
        description: upd.description ?? '',
        commitment: upd.commitment,
        invalidQuotes: [...upd.evidenceQuotes],
      });
    }
  });
  for (const dec of draft.newDecisions) {
    if (dec.evidenceQuotes.length === 0) continue;
    const res = verifyEvidenceWithRecovery(src, dec.evidenceQuotes);
    if (!res.ok || res.value.verified.length === 0) {
      invalid.push({
        key: `newDecision:${dec.tempId}`,
        kind: 'newDecision',
        title: dec.title,
        description: dec.question,
        invalidQuotes: [...dec.evidenceQuotes],
      });
    }
  }
  return invalid;
}

export function buildRepairQuotesPrompt(
  sourceText: string,
  candidates: readonly RepairCandidate[]
): Prompt {
  const system = `You fix broken evidence quotations ONLY. Do not change any requirement semantics or invent facts.
For each candidate key listed below, copy one short, unbroken, character-for-character verbatim substring from the client's text that genuinely supports that candidate.
Rules:
- Copy exact spelling, case, punctuation, and original script (never transliterate Hindi to Devanagari or vice versa).
- No quotation marks added around the quote, no "..." ellipses, no paraphrasing.
- Return JSON only matching { "repairs": [{ "key": "...", "evidenceQuotes": ["..."] }] }.
- Return only the exact candidate keys provided; omit a key if no exact verbatim supporting quote exists.`;
  const user = `CLIENT_TEXT:\n${sourceText}\n\nCANDIDATES_TO_REPAIR:\n${JSON.stringify(
    candidates.map(({ key, title, description, commitment, invalidQuotes }) => ({
      key,
      title,
      description,
      ...(commitment ? { commitment } : {}),
      invalidQuotes,
    }))
  )}`;
  return { system, user };
}

/**
 * Applies validated repair quotations strictly to matching candidate entries.
 * Rejects unknown keys, duplicate keys, unverified quotes, and unrelated quotes.
 * Never mutates titles, descriptions, commitments, specStatus, or decisionResolutions.
 */
export function applyValidatedRepairs<T extends ExtractionDraft | ReplyDraft>(
  draft: T,
  sourceText: string,
  candidates: readonly RepairCandidate[],
  response: QuoteRepairResponse
): { draft: T; audit: RepairAuditRecord } {
  const candidateByKey = new Map(candidates.map((c) => [c.key, c]));
  const seenKeys = new Set<string>();
  const duplicateKeys = new Set<string>();
  for (const r of response.repairs) {
    if (seenKeys.has(r.key)) duplicateKeys.add(r.key);
    seenKeys.add(r.key);
  }

  const src = makeTempSource(sourceText);
  const accepted = new Map<string, string[]>();
  const repairedKeys: string[] = [];
  const rejectedKeys: string[] = [];

  for (const r of response.repairs) {
    const cand = candidateByKey.get(r.key);
    if (!cand || duplicateKeys.has(r.key)) {
      rejectedKeys.push(r.key);
      continue;
    }
    const evRes = verifyEvidenceWithRecovery(src, r.evidenceQuotes);
    if (!evRes.ok || evRes.value.verified.length === 0) {
      rejectedKeys.push(r.key);
      continue;
    }
    const relevantQuotes = evRes.value.verified
      .filter((e) =>
        isRepairQuoteSemanticallySafe(cand, sourceText, e.quote, e.start, e.end)
      )
      .map((e) => e.quote);
    if (relevantQuotes.length === 0) {
      rejectedKeys.push(r.key);
      continue;
    }
    accepted.set(r.key, [...new Set(relevantQuotes)]);
    repairedKeys.push(r.key);
  }

  if (accepted.size === 0) {
    return {
      draft,
      audit: { attempted: true, repairedKeys, rejectedKeys },
    };
  }

  const next = structuredClone(draft);
  if ('items' in next) {
    for (const item of next.items) {
      const q = accepted.get(`item:${item.tempId}`);
      if (q) item.evidenceQuotes = q;
    }
    for (const dec of next.decisions) {
      const q = accepted.get(`decision:${dec.tempId}`);
      if (q) dec.evidenceQuotes = q;
    }
  } else {
    for (const item of next.newItems) {
      const q = accepted.get(`newItem:${item.tempId}`);
      if (q) item.evidenceQuotes = q;
    }
    next.itemUpdates.forEach((upd, idx) => {
      const q = accepted.get(`itemUpdate:${upd.targetItemId}:${idx}`);
      if (q) upd.evidenceQuotes = q;
    });
    for (const dec of next.newDecisions) {
      const q = accepted.get(`newDecision:${dec.tempId}`);
      if (q) dec.evidenceQuotes = q;
    }
  }

  return {
    draft: next,
    audit: { attempted: true, repairedKeys, rejectedKeys },
  };
}
