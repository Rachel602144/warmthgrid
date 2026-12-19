import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { requireCoordinator, userFrom } from './lib/auth';
import { HOLD_MINUTES } from './lib/config';
import { HttpError, badRequest, notFound } from './lib/errors';
import { driveScope } from './lib/keys';
import { logJson } from './lib/metrics';
import { ITEMS, type ItemType } from './lib/types';
import { loadActivity, loadBoard } from './services/board';
import { updateNeed } from './services/needs';
import { commitPlan, parseProposals, previewPlan } from './services/plan';
import { runRace } from './services/proof';
import { resetDrive } from './services/seed';
import { acceptRedirect, cancelTask, claimTask, deliverTask, pickupTask, releaseTask } from './services/tasks';

type Event = APIGatewayProxyEventV2WithJWTAuthorizer;

const json = (statusCode: number, body: unknown): APIGatewayProxyStructuredResultV2 => ({
  statusCode,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: JSON.stringify(body),
});

function parseBody(event: Event): unknown {
  if (!event.body) return {};
  const text = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  try {
    return JSON.parse(text);
  } catch {
    throw badRequest('Body must be valid JSON');
  }
}

function idempotencyKey(event: Event): string | undefined {
  const key = event.headers?.['idempotency-key'];
  if (!key) return undefined;
  if (!/^[A-Za-z0-9-]{8,64}$/.test(key)) throw badRequest('Idempotency-Key must be 8-64 letters, digits or dashes');
  return key;
}

const TASK_ROUTE = /^\/tasks\/([A-Za-z0-9_-]{1,64})\/(claim|release|pickup|deliver|cancel|redirect)$/;
const NEED_ROUTE = /^\/shelters\/([A-Za-z0-9_-]{1,64})\/needs\/([a-z]+)$/;

async function route(event: Event): Promise<unknown> {
  const method = event.requestContext.http.method;
  const path = event.rawPath.replace(/\/+$/, '') || '/';

  if (method === 'GET' && path === '/health') return { ok: true, time: new Date().toISOString() };

  const user = userFrom(event);
  const scope = driveScope();
  const idem = idempotencyKey(event);

  if (method === 'GET' && path === '/board') {
    return { me: { name: user.name, isCoordinator: user.isCoordinator, sub: user.sub }, holdMinutes: HOLD_MINUTES, board: await loadBoard(scope) };
  }
  if (method === 'GET' && path === '/activity') return { entries: await loadActivity(scope) };

  if (method === 'POST' && path === '/plan/preview') {
    requireCoordinator(user);
    return previewPlan(scope);
  }
  if (method === 'POST' && path === '/plan/commit') {
    requireCoordinator(user);
    return commitPlan(scope, user, parseProposals(parseBody(event)), idem);
  }

  const t = method === 'POST' ? TASK_ROUTE.exec(path) : null;
  if (t) {
    const [, taskId, action] = t;
    switch (action) {
      case 'claim': return claimTask(scope, user, taskId, idem);
      case 'release': return releaseTask(scope, user, taskId, idem);
      case 'pickup': return pickupTask(scope, user, taskId, idem);
      case 'deliver': return deliverTask(scope, user, taskId, idem);
      case 'redirect': return acceptRedirect(scope, user, taskId, idem);
      case 'cancel':
        requireCoordinator(user);
        return cancelTask(scope, user, taskId, { idemKey: idem });
    }
  }

  const n = method === 'PUT' ? NEED_ROUTE.exec(path) : null;
  if (n) {
    requireCoordinator(user);
    const [, shelterId, item] = n;
    if (!ITEMS.includes(item as ItemType)) throw badRequest('Unknown item');
    const requested = Number((parseBody(event) as { requested?: unknown }).requested);
    return updateNeed(scope, user, shelterId, item as ItemType, requested, idem);
  }

  if (method === 'POST' && path === '/proof/race') {
    // Open to every signed-in user (judges included). It only touches a throwaway
    // PROOF#<run> partition that DynamoDB deletes via TTL, never real stock.
    const body = parseBody(event) as { mode?: string; attempts?: number };
    const mode = body.mode === 'naive' ? 'naive' : 'safe';
    return runRace(user, mode, Number(body.attempts ?? 50));
  }

  if (method === 'POST' && path === '/seed') {
    requireCoordinator(user);
    return resetDrive(scope, user);
  }

  throw notFound(`Route ${method} ${path}`);
}

export async function handler(event: Event): Promise<APIGatewayProxyStructuredResultV2> {
  const started = Date.now();
  const requestId = event.requestContext.requestId;
  const meta = { method: event.requestContext.http.method, path: event.rawPath, requestId };
  try {
    const body = await route(event);
    logJson('info', 'request', { ...meta, status: 200, ms: Date.now() - started });
    return json(200, body);
  } catch (err) {
    if (err instanceof HttpError) {
      logJson('warn', 'request rejected', { ...meta, status: err.status, code: err.code, ms: Date.now() - started });
      return json(err.status, { error: { code: err.code, message: err.message, details: err.details } });
    }
    logJson('error', 'unhandled error', { ...meta, error: String(err), stack: (err as Error)?.stack });
    return json(500, { error: { code: 'INTERNAL', message: `Something went wrong. Request id ${requestId}` } });
  }
}
