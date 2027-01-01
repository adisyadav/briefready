import { z } from 'zod';
import { ExtractionDraftSchema, ReplyDraftSchema } from '@/lib/contracts';
import { AiError, type AiAdapter, type AiErrorCode } from './adapter';
import { analysePrompt, replyPrompt, type Prompt } from './prompts';
import {
  QuoteRepairResponseSchema,
  applyValidatedRepairs,
  buildRepairQuotesPrompt,
  collectInvalidExtractionCandidates,
  collectInvalidReplyCandidates,
  type RepairAuditRecord,
  type RepairCandidate,
} from './repair';

export const DEFAULT_MODEL = 'openai/gpt-oss-120b';
export const TIMEOUT_MS = 25_000;
const URL = 'https://api.groq.com/openai/v1/chat/completions';

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);
// Lengths are checked by Zod after the reply; the provider only needs the shape.
const DROP = ['$schema', 'minLength', 'maxLength', 'minItems', 'maxItems'];

/** One object that allows what any branch allows. Zod still checks the exact branch afterwards. */
function mergeBranches(branches: Json[]): Json {
  const merged: Record<string, Json> = {};
  for (const { properties } of branches)
    for (const [key, value] of Object.entries(properties as Record<string, Json>)) {
      const values = [merged[key], value].flatMap((v) => (v?.enum as unknown[] | undefined) ?? (v && 'const' in v ? [v.const] : []));
      merged[key] = values.length ? { type: 'string', enum: [...new Set(values)] } : value;
    }
  return { type: 'object', properties: merged, required: Object.keys(merged) };
}

/** Groq's strict mode: every property required, nothing extra, no oneOf or const. Optional fields become nullable. */
export function strictSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(strictSchema);
  if (!isObject(node)) return node;
  // The analyse schema was refused with its union of objects in place, so that union is sent as one object.
  if (Array.isArray(node.oneOf) && node.oneOf.every((b) => isObject(b) && isObject(b.properties))) return strictSchema(mergeBranches(node.oneOf));
  if (isObject(node.properties)) {
    const required = node.required as string[] | undefined;
    const properties = Object.fromEntries(
      Object.entries(node.properties).map(([k, v]) => [k, required?.includes(k) ? strictSchema(v) : { anyOf: [strictSchema(v), { type: 'null' }] }]),
    );
    return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
  }
  return Object.fromEntries(
    Object.entries(node)
      .filter(([k]) => !DROP.includes(k))
      .map(([k, v]) => (k === 'const' ? ['enum', [v]] : [k === 'oneOf' ? 'anyOf' : k, strictSchema(v)])),
  );
}

/** Removes the nulls that stand for "left out" in optional fields. Real nullable fields keep theirs. */
export function dropNulls(schema: unknown, value: unknown): unknown {
  if (!isObject(schema)) return value;
  if (Array.isArray(value)) return value.map((v) => dropNulls(schema.items, v));
  const { properties, required } = schema;
  if (!isObject(value) || !isObject(properties)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([k, v]) => v !== null || !(k in properties) || (required as string[] | undefined)?.includes(k))
      .map(([k, v]) => [k, dropNulls(properties[k], v)]),
  );
}

const Completion = z.object({ choices: z.array(z.object({ message: z.object({ content: z.string().nullish() }) })) });

async function call(
  key: string,
  model: string,
  prompt: Prompt,
  name: string,
  schema: unknown,
  timeoutMs: number = TIMEOUT_MS
): Promise<string> {
  const response = await fetch(URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user },
      ],
      response_format: { type: 'json_schema', json_schema: { name, strict: true, schema } },
      ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
    }),
  });
  // A 400 is what Groq sends when the output did not fit the schema: worth one more try.
  if (response.status === 400) return '';
  if (!response.ok) {
    // 401 and 403 mean the key is wrong; 413 means the prompt is over the model's token limit.
    const codes: Record<number, AiErrorCode> = { 401: 'no-key', 403: 'no-key', 413: 'too-large', 429: 'rate-limited' };
    throw new AiError(codes[response.status] ?? 'failed');
  }
  return Completion.safeParse(await response.json()).data?.choices[0]?.message.content ?? '';
}

/** One retry, only when the answer is not valid JSON or fails Zod. */
async function structured<T>(prompt: Prompt, name: string, shape: z.ZodType<T>): Promise<T> {
  const key = process.env.GROQ_API_KEY?.trim();
  if (!key) throw new AiError('no-key');
  const model = process.env.GROQ_MODEL?.trim() || DEFAULT_MODEL;
  const schema = z.toJSONSchema(shape);

  for (let attempt = 0; attempt < 2; attempt++) {
    let text: string;
    try {
      text = await call(key, model, prompt, name, strictSchema(schema));
    } catch (error) {
      // Network errors can carry request details, so they are replaced.
      if (error instanceof AiError) throw error;
      throw new AiError(error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'failed');
    }
    try {
      const parsed = shape.safeParse(dropNulls(schema, JSON.parse(text)));
      if (parsed.success) return parsed.data;
    } catch {
      // Not JSON: try again.
    }
  }
  throw new AiError('bad-output');
}

const MIN_REPAIR_TIMEOUT_MS = 2_500;

function recordRepairAudit(audit: RepairAuditRecord): void {
  // Credential-free, source-text-free audit summary (keys and outcome only).
  console.info('[briefready:ai-repair]', audit);
}

async function attemptBoundedRepair<T extends import('@/lib/contracts').ExtractionDraft | import('@/lib/contracts').ReplyDraft>(
  draft: T,
  sourceText: string,
  invalidCandidates: RepairCandidate[],
  deadlineMs: number
): Promise<T> {
  if (invalidCandidates.length === 0) return draft;
  const remainingMs = deadlineMs - Date.now();
  if (remainingMs < MIN_REPAIR_TIMEOUT_MS) {
    recordRepairAudit({
      attempted: false,
      repairedKeys: [],
      rejectedKeys: invalidCandidates.map((c) => c.key),
      skippedReason: 'budget-time',
    });
    return draft;
  }

  const key = process.env.GROQ_API_KEY?.trim();
  if (!key) return draft;
  const model = process.env.GROQ_MODEL?.trim() || DEFAULT_MODEL;
  const schema = z.toJSONSchema(QuoteRepairResponseSchema);
  const prompt = buildRepairQuotesPrompt(sourceText, invalidCandidates);

  try {
    const raw = await call(
      key,
      model,
      prompt,
      'quote_repair',
      strictSchema(schema),
      Math.min(TIMEOUT_MS, remainingMs)
    );
    const parsed = QuoteRepairResponseSchema.safeParse(dropNulls(schema, JSON.parse(raw)));
    if (!parsed.success) {
      recordRepairAudit({
        attempted: true,
        repairedKeys: [],
        rejectedKeys: invalidCandidates.map((c) => c.key),
        skippedReason: 'invalid-response',
      });
      return draft;
    }
    const result = applyValidatedRepairs(draft, sourceText, invalidCandidates, parsed.data);
    recordRepairAudit(result.audit);
    return result.draft;
  } catch {
    // On timeout, 429, malformed JSON, or provider error, retain original draft safely.
    recordRepairAudit({
      attempted: true,
      repairedKeys: [],
      rejectedKeys: invalidCandidates.map((c) => c.key),
      skippedReason: 'provider-error',
    });
    return draft;
  }
}

export const groq: AiAdapter = {
  analyse: async ({ text }) => {
    const deadlineMs = Date.now() + TIMEOUT_MS;
    const draft = await structured(analysePrompt(text), 'extraction', ExtractionDraftSchema);
    const invalid = collectInvalidExtractionCandidates(draft, text);
    return attemptBoundedRepair(draft, text, invalid, deadlineMs);
  },
  reply: async ({ project, reply }) => {
    const deadlineMs = Date.now() + TIMEOUT_MS;
    const draft = await structured(replyPrompt(project, reply), 'reply_changes', ReplyDraftSchema);
    const invalid = collectInvalidReplyCandidates(draft, reply);
    return attemptBoundedRepair(draft, reply, invalid, deadlineMs);
  },
};
