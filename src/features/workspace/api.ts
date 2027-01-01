import type { ZodType } from 'zod';
import {
  AnalyseResponseSchema,
  ReplyResponseSchema,
  type ApiError,
  type ApiErrorResponse,
  type ChangeProposal,
  type ProjectState,
} from '@/lib/contracts';

export class WorkspaceApiError extends Error {
  readonly code: ApiError['code'] | 'NETWORK_ERROR' | 'ABORTED';
  readonly retryable: boolean;

  constructor(
    message: string,
    code: ApiError['code'] | 'NETWORK_ERROR' | 'ABORTED',
    retryable: boolean
  ) {
    super(message);
    this.name = 'WorkspaceApiError';
    this.code = code;
    this.retryable = retryable;
  }
}

async function postJson<T>(
  url: string,
  body: unknown,
  shape: ZodType<{ success: true; data: T } | ApiErrorResponse>,
  signal: AbortSignal
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (signal.aborted) {
      throw new WorkspaceApiError(
        'Request cancelled. Your text is still here.',
        'ABORTED',
        true
      );
    }
    throw new WorkspaceApiError(
      error instanceof Error && error.message
        ? "Couldn't reach the server. Check your internet connection and try again."
        : "Couldn't reach the server. Try again.",
      'NETWORK_ERROR',
      true
    );
  }

  const json = await response.json().catch(() => null);
  const parsed = shape.safeParse(json);
  if (parsed.success) {
    if (parsed.data.success) {
      return parsed.data.data;
    }
    const err = parsed.data.error;
    throw new WorkspaceApiError(err.message, err.code, err.retryable);
  }

  throw new WorkspaceApiError(
    "The server returned an unexpected response. Try again.",
    'INTERNAL_ERROR',
    true
  );
}

export function analyseClientRequest(
  text: string,
  signal: AbortSignal
): Promise<{ project: ProjectState; warnings: string[] }> {
  return postJson('/api/analyse', { text }, AnalyseResponseSchema, signal);
}

export function analyseClientReply(
  project: ProjectState,
  reply: string,
  signal: AbortSignal
): Promise<{ proposal: ChangeProposal; warnings: string[] }> {
  return postJson(
    '/api/reply',
    { project, reply },
    ReplyResponseSchema,
    signal
  );
}
