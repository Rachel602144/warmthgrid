import { createHash, randomUUID } from 'node:crypto';
import { allocate } from '../lib/allocation';
import { auditPut } from '../lib/audit';
import { MAX_PER_TASK, TABLE_NAME } from '../lib/config';
import { idempotencyFor, transact, TxCancelledError } from '../lib/ddb';
import { badRequest } from '../lib/errors';
import { sk } from '../lib/keys';
import { ITEMS, type ItemType, type Scope, type Task, type User } from '../lib/types';
import { loadBoard } from './board';
import { describe } from './tasks';

export async function previewPlan(scope: Scope) {
  const board = await loadBoard(scope);
  return allocate(board, { maxPerTask: MAX_PER_TASK });
}

export interface ProposalInput {
  pointId: string;
  shelterId: string;
  item: ItemType;
  qty: number;
  reason?: string;
}

export function parseProposals(body: unknown): ProposalInput[] {
  const list = (body as { proposals?: unknown })?.proposals;
  if (!Array.isArray(list) || list.length === 0) throw badRequest('proposals must be a non-empty array');
  if (list.length > 60) throw badRequest('At most 60 proposals per commit');
  return list.map((p, i) => {
    const o = p as Record<string, unknown>;
    const qty = Number(o.qty);
    if (typeof o.pointId !== 'string' || typeof o.shelterId !== 'string') throw badRequest(`proposal ${i}: pointId and shelterId required`);
    if (!ITEMS.includes(o.item as ItemType)) throw badRequest(`proposal ${i}: unknown item`);
    if (!Number.isInteger(qty) || qty < 1 || qty > 1000) throw badRequest(`proposal ${i}: qty must be an integer 1-1000`);
    return { pointId: o.pointId, shelterId: o.shelterId, item: o.item as ItemType, qty, reason: typeof o.reason === 'string' ? o.reason.slice(0, 600) : undefined };
  });
}

/**
 * Commits the plan the coordinator reviewed. Each proposal is its own transaction:
 *   stock.available -= q   only if available >= q   (no overselling)
 *   need.open       -= q   only if open >= q        (no over-promising a shelter)
 *   task created           only if it does not exist (deterministic id per idempotency key)
 *   audit entry
 * A stale or tampered plan cannot break invariants: DynamoDB rejects the proposal and
 * we report it as skipped. Task ids derive from the Idempotency-Key, so a retried
 * commit recreates nothing.
 */
export async function commitPlan(scope: Scope, user: User, proposals: ProposalInput[], idemKey?: string) {
  const board = await loadBoard(scope);
  const points = new Map(board.points.map((p) => [p.id, p]));
  const shelters = new Map(board.shelters.map((s) => [s.id, s]));
  const created: string[] = [];
  const skipped: { index: number; reason: string }[] = [];

  for (let i = 0; i < proposals.length; i++) {
    const p = proposals[i];
    const point = points.get(p.pointId);
    const shelter = shelters.get(p.shelterId);
    if (!point || !shelter) {
      skipped.push({ index: i, reason: 'Unknown point or shelter' });
      continue;
    }
    const taskId = idemKey
      ? createHash('sha256').update(`${user.sub}:${idemKey}:${i}`).digest('hex').slice(0, 12)
      : randomUUID().replace(/-/g, '').slice(0, 12);
    const iso = new Date().toISOString();
    const task: Task = {
      id: taskId,
      pointId: point.id,
      pointName: point.name,
      shelterId: shelter.id,
      shelterName: shelter.name,
      item: p.item,
      qty: p.qty,
      status: 'OPEN',
      reason: p.reason ?? 'Planned by coordinator.',
      createdAt: iso,
      updatedAt: iso,
      version: 1,
    };
    try {
      const r = await transact<{ taskId: string }>(
        [
          {
            Update: {
              TableName: TABLE_NAME,
              Key: { PK: scope.pk, SK: sk.stock(point.id, p.item) },
              UpdateExpression: 'SET #a = #a - :q, #r = #r + :q',
              ConditionExpression: 'attribute_exists(PK) AND #a >= :q',
              ExpressionAttributeNames: { '#a': 'available', '#r': 'reserved' },
              ExpressionAttributeValues: { ':q': p.qty },
            },
          },
          {
            Update: {
              TableName: TABLE_NAME,
              Key: { PK: scope.pk, SK: sk.need(shelter.id, p.item) },
              UpdateExpression: 'SET #in = #in + :q, #open = #open - :q, #v = #v + :one',
              ConditionExpression: 'attribute_exists(PK) AND #open >= :q',
              ExpressionAttributeNames: { '#in': 'inbound', '#open': 'open', '#v': 'version' },
              ExpressionAttributeValues: { ':q': p.qty, ':one': 1 },
            },
          },
          {
            Put: {
              TableName: TABLE_NAME,
              Item: { PK: scope.pk, SK: sk.task(taskId), type: 'task', ...task, ...(scope.ttl ? { ttl: scope.ttl } : {}) },
              ConditionExpression: 'attribute_not_exists(PK)',
            },
          },
          auditPut(scope, user, 'task.created', `${user.name} planned ${describe(task)}`, taskId),
        ],
        idempotencyFor(user, idemKey ? `${idemKey}-${i}` : undefined, `plan:${i}`, { taskId }),
      );
      created.push(r.response?.taskId ?? taskId);
    } catch (err) {
      if (err instanceof TxCancelledError) {
        skipped.push({
          index: i,
          reason: err.conditionFailedAt(0)
            ? `${point.name} no longer has ${p.qty} ${p.item}s available`
            : err.conditionFailedAt(1)
              ? `${shelter.name}'s ${p.item} need is already covered`
              : err.conflicted
                ? 'Another update touched this stock at the same moment. Plan again.'
                : 'Rejected',
        });
        continue;
      }
      throw err;
    }
  }
  return { created, skipped };
}
