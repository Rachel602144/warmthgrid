import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { auditPut } from '../lib/audit';
import { TABLE_NAME } from '../lib/config';
import { ddb, idempotencyFor, transact, TxCancelledError } from '../lib/ddb';
import { HttpError, notFound } from '../lib/errors';
import { fmtKm, haversineKm } from '../lib/geo';
import { sk } from '../lib/keys';
import type { Board, ItemType, RedirectSuggestion, Scope, Task, User } from '../lib/types';
import { loadBoard } from './board';
import { cancelTask } from './tasks';

const SYSTEM = { sub: 'system', name: 'WarmthGrid' };

/** Nearest other shelter that still has room for the whole run. */
export function findRedirect(board: Board, task: Task): RedirectSuggestion | undefined {
  const from = board.shelters.find((s) => s.id === task.shelterId);
  if (!from) return undefined;
  const candidates = board.shelters
    .filter((s) => s.id !== task.shelterId)
    .map((s) => ({ s, need: board.needs.find((n) => n.shelterId === s.id && n.item === task.item) }))
    .filter((c) => c.need && c.need.open >= task.qty)
    .map((c) => ({ ...c, d: haversineKm(from, c.s) }))
    .sort((a, b) => b.s.urgency - a.s.urgency || a.d - b.d);
  const best = candidates[0];
  if (!best) return undefined;
  return {
    shelterId: best.s.id,
    shelterName: best.s.name,
    distanceKm: Math.round(best.d * 10) / 10,
    reason: `${best.s.name} still needs ${best.need!.open} ${task.item}s and is ${fmtKm(best.d)} from ${from.name}.`,
  };
}

/**
 * The shelter's need changed (often mid-route). Steps:
 * 1. Update requested and open with optimistic locking (#v = :ver).
 * 2. If the shelter is now over-supplied, cancel unclaimed runs first (stock goes back).
 * 3. Runs already claimed or picked up are flagged with a redirect suggestion,
 *    so the volunteer on the road sees it. Each step is individually atomic.
 */
export async function updateNeed(
  scope: Scope,
  user: User,
  shelterId: string,
  item: ItemType,
  requested: number,
  idemKey?: string,
) {
  if (!Number.isInteger(requested) || requested < 0 || requested > 100000) {
    throw new HttpError(400, 'BAD_REQUEST', 'requested must be an integer between 0 and 100000');
  }
  const board = await loadBoard(scope);
  const shelter = board.shelters.find((s) => s.id === shelterId);
  const need = board.needs.find((n) => n.shelterId === shelterId && n.item === item);
  if (!shelter || !need) throw notFound('Shelter need');

  const newOpen = requested - need.delivered - need.inbound;
  const response = { shelterId, item, requested, open: newOpen };
  try {
    await transact(
      [
        {
          Update: {
            TableName: TABLE_NAME,
            Key: { PK: scope.pk, SK: sk.need(shelterId, item) },
            UpdateExpression: 'SET #req = :req, #open = :open, #v = #v + :one',
            ConditionExpression: '#v = :ver',
            ExpressionAttributeNames: { '#req': 'requested', '#open': 'open', '#v': 'version' },
            ExpressionAttributeValues: { ':req': requested, ':open': newOpen, ':one': 1, ':ver': need.version },
          },
        },
        auditPut(scope, user, 'need.updated', `${user.name} changed ${shelter.name} ${item}s needed from ${need.requested} to ${requested}`),
      ],
      idempotencyFor(user, idemKey, `need:${shelterId}:${item}:${requested}`, response),
    );
  } catch (err) {
    if (err instanceof TxCancelledError && err.conditionFailedAt(0)) {
      throw new HttpError(409, 'NEED_CHANGED', 'Someone else changed this need at the same time. Refresh and retry.');
    }
    throw err;
  }

  // Board snapshot with the new need applied, used for redirect suggestions.
  need.requested = requested;
  need.open = newOpen;

  const cancelled: string[] = [];
  const flagged: { taskId: string; redirect?: RedirectSuggestion }[] = [];
  const inflight = board.tasks
    .filter((t) => t.shelterId === shelterId && t.item === item && ['OPEN', 'CLAIMED', 'PICKED_UP'].includes(t.status))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  if (newOpen < 0) {
    let surplus = -newOpen;
    for (const t of inflight.filter((t) => t.status === 'OPEN')) {
      if (surplus <= 0) break;
      if (t.qty > surplus) continue;
      try {
        await cancelTask(scope, SYSTEM, t.id, { onlyIfOpen: true, why: `${shelter.name} needs fewer ${item}s now` });
        surplus -= t.qty;
        cancelled.push(t.id);
        const n = board.needs.find((x) => x.shelterId === shelterId && x.item === item)!;
        n.open += t.qty;
      } catch (err) {
        if (!(err instanceof HttpError)) throw err; // claimed in the meantime, handled below
      }
    }
    for (const t of inflight.filter((t) => t.status !== 'OPEN' && !cancelled.includes(t.id))) {
      if (surplus <= 0) break;
      const redirect = findRedirect(board, t);
      await setFlag(scope, t.id, redirect);
      flagged.push({ taskId: t.id, redirect });
      surplus -= t.qty;
    }
  } else {
    for (const t of inflight.filter((t) => t.flag)) await clearFlag(scope, t.id);
  }

  return { ...response, cancelled, flagged };
}

async function setFlag(scope: Scope, taskId: string, redirect?: RedirectSuggestion) {
  try {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE_NAME,
        Key: { PK: scope.pk, SK: sk.task(taskId) },
        UpdateExpression: redirect ? 'SET #f = :f, #rd = :rd, #upd = :iso' : 'SET #f = :f, #upd = :iso REMOVE #rd',
        ConditionExpression: '#s = :claimed OR #s = :picked',
        ExpressionAttributeNames: { '#f': 'flag', '#rd': 'redirect', '#upd': 'updatedAt', '#s': 'status' },
        ExpressionAttributeValues: {
          ':f': 'OVERSUPPLY', ':iso': new Date().toISOString(), ':claimed': 'CLAIMED', ':picked': 'PICKED_UP',
          ...(redirect ? { ':rd': redirect } : {}),
        },
      }),
    );
  } catch (err) {
    if ((err as Error).name !== 'ConditionalCheckFailedException') throw err;
  }
}

async function clearFlag(scope: Scope, taskId: string) {
  await ddb.send(
    new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { PK: scope.pk, SK: sk.task(taskId) },
      UpdateExpression: 'REMOVE #f, #rd',
      ExpressionAttributeNames: { '#f': 'flag', '#rd': 'redirect' },
    }),
  );
}
