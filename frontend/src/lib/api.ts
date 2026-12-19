import { fetchAuthSession } from 'aws-amplify/auth';
import { config } from './config';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

/**
 * Calls the WarmthGrid API with the Cognito ID token.
 * Mutations send an Idempotency-Key. On a network failure we retry ONCE with the SAME key,
 * so if the first request actually reached the server, the retry is a harmless replay.
 */
export async function api<T>(
  path: string,
  opts: { method?: 'GET' | 'POST' | 'PUT'; body?: unknown; idempotent?: boolean } = {},
): Promise<T> {
  const session = await fetchAuthSession();
  const token = session.tokens?.idToken?.toString();
  if (!token) throw new ApiError(401, 'UNAUTHENTICATED', 'Your session expired. Sign in again.');

  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.idempotent) headers['idempotency-key'] = crypto.randomUUID();

  const init: RequestInit = {
    method: opts.method ?? 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  };

  let res: Response | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      res = await fetch(`${config.apiUrl}${path}`, init);
      break;
    } catch (err) {
      if (attempt === 1 || !opts.idempotent) {
        throw new ApiError(0, 'NETWORK', 'Network error. Check your connection and try again.', String(err));
      }
    }
  }
  const data = await res!.json().catch(() => ({}));
  if (!res!.ok) {
    const e = (data as { error?: { code?: string; message?: string; details?: unknown }; message?: string }).error;
    const msg = e?.message ?? (data as { message?: string }).message ?? `Request failed (${res!.status})`;
    throw new ApiError(res!.status, e?.code ?? 'HTTP_' + res!.status, msg, e?.details);
  }
  return data as T;
}

export const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong');
