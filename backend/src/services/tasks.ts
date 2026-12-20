import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { auditPut } from '../lib/audit';
import { HOLD_MINUTES, TABLE_NAME } from '../lib/config';
import { ddb, idempotencyFor, transact, TxCancelledError } from '../lib/ddb';
import { HttpError } from '../lib/errors';
import { sk } from '../lib/keys';
import { emitMetrics, logJson } from '../lib/metrics';
import type { Scope, Task, User } from '../lib/types';
import { getTask } from './board';

export const describe = (t: Pick<Task, 'qty' | 'item' | 'pointName' | 'shelterName'>) =>
  `${t.qty} ${t.item}s, ${t.pointName} → ${t.shelterName}`;

const taskKey = (scope: Scope, id: string) => ({ PK: scope.pk, SK: sk.task(id) });

/**
 * Counts a claim that was blocked because someone else already held the run.
 * ADD is atomic in DynamoDB, so concurrent rejections never lose a count.
 * Best effort: a failed count must never turn a correct 409 into a 500.
 * Proof runs (scopes with a TTL) are excluded so the number reflects real volunteers only.
 */
async function countBlockedClaim(scope: Scope) {
  if (scope.ttl) return;
  try {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE_NAME,
        Key: { PK: scope.pk, SK: sk.stats() },
        UpdateExpression: 'SET #t = :t ADD #n :one',
        ExpressionAttributeNames: { '#t': 'type', '#n': 'doubleClaimsBlocked' },
        ExpressionAttributeValues: { ':t': 'stats', ':one': 1 },
      }),
    );
  } catch (err) {
    logJson('warn', 'could not count blocked claim', { error: String(err) });
  }
}

/**
 * CLAIM: OPEN → CLAIMED, exactly once.
 *
 * We read the task first only to build a readable audit message. The decision is made
 * by the ConditionExpression, which DynamoDB evaluates atomically on the server:
 * if 50 volunteers send this at the same instant, exactly one condition passes.
 *
 * A claim older than HOLD_MINUTES can be taken over (lazy expiry): the expiry check
 * lives inside the condition, so no scheduler or cron job is needed.
 */
export async function claimTask(
  scope: Scope,
  user: User,
  taskId: string,
  idemKey?: string,
  opts: { metrics?: boolean } = {},
) {
  const task = await getTask(scope, taskId);
  const at = Date.now();
  const holdExpiresAt = at + HOLD_MINUTES * 60_000;
  const response = { taskId, status: 'CLAIMED' as const, volunteerId: user.sub, volunteerName: user.name, holdExpiresAt };

  try {
    const r = await transact<typeof response>(
      [
        {
          Update: {
            TableName: TABLE_NAME,
            Key: taskKey(scope, taskId),
            UpdateExpression: 'SET #s = :claimed, #vid = :me, #vname = :name, #hold = :hold, #upd = :iso, #v = #v + :one',
            ConditionExpression: '#s = :open OR (#s = :claimed AND #hold < :now)',
            ExpressionAttributeNames: {
              '#s': 'status', '#vid': 'volunteerId', '#vname': 'volunteerName',
              '#hold': 'holdExpiresAt', '#upd': 'updatedAt', '#v': 'version',
            },
            ExpressionAttributeValues: {
              ':claimed': 'CLAIMED', ':open': 'OPEN', ':me': user.sub, ':name': user.name,
              ':hold': holdExpiresAt, ':iso': new Date(at).toISOString(), ':one': 1, ':now': at,
            },
            ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
          },
        },
        auditPut(scope, user, 'task.claimed', `${user.name} claimed ${describe(task)}`, taskId, at),
      ],
      idempotencyFor(user, idemKey, `claim:${taskId}`, response),
    );
    if (opts.metrics !== false) emitMetrics('claim', { ClaimSucceeded: 1, ClaimRejected: 0 });
    return r.response;
  } catch (err) {
    if (err instanceof TxCancelledError) {
      if (opts.metrics !== false) emitMetrics('claim', { ClaimSucceeded: 0, ClaimRejected: 1 });
      if (err.conditionFailedAt(0)) {
        const cur = (err.reasons[0].item as Partial<Task> | undefined) ?? (await getTask(scope, taskId));
        const mine = cur.volunteerId === user.sub;
        if (!mine) await countBlockedClaim(scope);
        throw new HttpError(
          409,
          'ALREADY_CLAIMED',
          mine ? 'You already hold this task.' : cur.status === 'CLAIMED' ? `Already claimed by ${cur.volunteerName ?? 'another volunteer'}.` : `This task is ${String(cur.status).toLowerCase().replace('_', ' ')}.`,
          { status: cur.status, holder: cur.volunteerName },
        );
      }
      if (err.conflicted) {
        await countBlockedClaim(scope);
        throw new HttpError(409, 'CONCURRENT_UPDATE', 'Someone else is claiming this task right now. Refresh and try again.');
      }
    }
    throw err;
  }
}

/** RELEASE: CLAIMED → OPEN, only by the holder. */
export async function releaseTask(scope: Scope, user: User, taskId: string, idemKey?: string) {
  const task = await getTask(scope, taskId);
  const at = Date.now();
  const response = { taskId, status: 'OPEN' as const };
  try {
    const r = await transact<typeof response>(
      [
        {
          Update: {
            TableName: TABLE_NAME,
            Key: taskKey(scope, taskId),
            UpdateExpression: 'SET #s = :open, #upd = :iso, #v = #v + :one REMOVE #vid, #vname, #hold',
            ConditionExpression: '#s = :claimed AND #vid = :me',
            ExpressionAttributeNames: {
              '#s': 'status', '#vid': 'volunteerId', '#vname': 'volunteerName',
              '#hold': 'holdExpiresAt', '#upd': 'updatedAt', '#v': 'version',
            },
            ExpressionAttributeValues: {
              ':open': 'OPEN', ':claimed': 'CLAIMED', ':me': user.sub, ':iso': new Date(at).toISOString(), ':one': 1,
            },
          },
        },
        auditPut(scope, user, 'task.released', `${user.name} released ${describe(task)}`, taskId, at),
      ],
      idempotencyFor(user, idemKey, `release:${taskId}`, response),
    );
    return r.response;
  } catch (err) {
    if (err instanceof TxCancelledError && err.conditionFailedAt(0)) {
      throw new HttpError(409, 'NOT_YOUR_CLAIM', 'Only the volunteer holding this task can release it.');
    }
    throw err;
  }
}

/**
 * PICK UP: CLAIMED → PICKED_UP. The items physically leave the collection point,
 * so the point's reserved count drops in the same transaction.
 * #v = :ver is optimistic locking: the qty and point we read cannot have changed.
 */
export async function pickupTask(scope: Scope, user: User, taskId: string, idemKey?: string) {
  const task = await getTask(scope, taskId);
  const at = Date.now();
  const response = { taskId, status: 'PICKED_UP' as const };
  try {
    const r = await transact<typeof response>(
      [
        {
          Update: {
            TableName: TABLE_NAME,
            Key: taskKey(scope, taskId),
            UpdateExpression: 'SET #s = :picked, #pu = :iso, #upd = :iso, #v = #v + :one',
            ConditionExpression: '#s = :claimed AND #vid = :me AND #v = :ver',
            ExpressionAttributeNames: { '#s': 'status', '#vid': 'volunteerId', '#pu': 'pickedUpAt', '#upd': 'updatedAt', '#v': 'version' },
            ExpressionAttributeValues: {
              ':picked': 'PICKED_UP', ':claimed': 'CLAIMED', ':me': user.sub,
              ':ver': task.version, ':iso': new Date(at).toISOString(), ':one': 1,
            },
          },
        },
        {
          Update: {
            TableName: TABLE_NAME,
            Key: { PK: scope.pk, SK: sk.stock(task.pointId, task.item) },
            UpdateExpression: 'SET #r = #r - :q',
            ConditionExpression: '#r >= :q',
            ExpressionAttributeNames: { '#r': 'reserved' },
            ExpressionAttributeValues: { ':q': task.qty },
          },
        },
        auditPut(scope, user, 'task.picked_up', `${user.name} picked up ${describe(task)}`, taskId, at),
      ],
      idempotencyFor(user, idemKey, `pickup:${taskId}`, response),
    );
    return r.response;
  } catch (err) {
    if (err instanceof TxCancelledError && err.conditionFailedAt(0)) {
      throw new HttpError(409, 'INVALID_STATE', task.volunteerId !== user.sub ? 'Only the volunteer holding this task can pick it up.' : 'This task changed. Refresh and try again.');
    }
    throw err;
  }
}

/** DELIVER: PICKED_UP → DELIVERED. The shelter's inbound moves to delivered atomically. */
export async function deliverTask(scope: Scope, user: User, taskId: string, idemKey?: string) {
  const task = await getTask(scope, taskId);
  const at = Date.now();
  const response = { taskId, status: 'DELIVERED' as const };
  try {
    const r = await transact<typeof response>(
      [
        {
          Update: {
            TableName: TABLE_NAME,
            Key: taskKey(scope, taskId),
            UpdateExpression: 'SET #s = :delivered, #da = :iso, #upd = :iso, #v = #v + :one REMOVE #hold, #f, #rd',
            ConditionExpression: '#s = :picked AND #vid = :me AND #v = :ver',
            ExpressionAttributeNames: {
              '#s': 'status', '#vid': 'volunteerId', '#da': 'deliveredAt', '#upd': 'updatedAt',
              '#v': 'version', '#hold': 'holdExpiresAt', '#f': 'flag', '#rd': 'redirect',
            },
            ExpressionAttributeValues: {
              ':delivered': 'DELIVERED', ':picked': 'PICKED_UP', ':me': user.sub,
              ':ver': task.version, ':iso': new Date(at).toISOString(), ':one': 1,
            },
          },
        },
        {
          Update: {
            TableName: TABLE_NAME,
            Key: { PK: scope.pk, SK: sk.need(task.shelterId, task.item) },
            UpdateExpression: 'SET #in = #in - :q, #del = #del + :q',
            ConditionExpression: '#in >= :q',
            ExpressionAttributeNames: { '#in': 'inbound', '#del': 'delivered' },
            ExpressionAttributeValues: { ':q': task.qty },
          },
        },
        auditPut(scope, user, 'task.delivered', `${user.name} delivered ${describe(task)}`, taskId, at),
      ],
      idempotencyFor(user, idemKey, `deliver:${taskId}`, response),
    );
    return r.response;
  } catch (err) {
    if (err instanceof TxCancelledError && err.conditionFailedAt(0)) {
      throw new HttpError(409, 'INVALID_STATE', task.status !== 'PICKED_UP' ? 'Mark the task as picked up first.' : 'This task changed. Refresh and try again.');
    }
    throw err;
  }
}

/**
 * CANCEL (coordinator or system): OPEN/CLAIMED → CANCELLED.
 * Reserved stock goes back to available and the shelter's inbound is released,
 * all in one transaction. Picked-up tasks cannot be cancelled: the blankets are
 * already in someone's hands, so they must be delivered or redirected.
 */
export async function cancelTask(
  scope: Scope,
  user: Pick<User, 'sub' | 'name'>,
  taskId: string,
  opts: { idemKey?: string; onlyIfOpen?: boolean; why?: string } = {},
) {
  const task = await getTask(scope, taskId);
  if (task.status === 'DELIVERED' || task.status === 'CANCELLED') {
    throw new HttpError(409, 'ALREADY_FINISHED', `This task is already ${task.status.toLowerCase()}.`);
  }
  if (task.status === 'PICKED_UP') {
    throw new HttpError(409, 'ALREADY_PICKED_UP', 'Already picked up. It must be delivered or redirected.');
  }
  const at = Date.now();
  const response = { taskId, status: 'CANCELLED' as const };
  const statusCond = opts.onlyIfOpen ? '#s = :open' : '(#s = :open OR #s = :claimed)';
  try {
    const r = await transact<typeof response>(
      [
        {
          Update: {
            TableName: TABLE_NAME,
            Key: taskKey(scope, taskId),
            UpdateExpression: 'SET #s = :cancelled, #upd = :iso, #v = #v + :one REMOVE #hold, #f, #rd',
            ConditionExpression: `#v = :ver AND ${statusCond}`,
            ExpressionAttributeNames: {
              '#s': 'status', '#upd': 'updatedAt', '#v': 'version', '#hold': 'holdExpiresAt', '#f': 'flag', '#rd': 'redirect',
            },
            ExpressionAttributeValues: {
              ':cancelled': 'CANCELLED', ':open': 'OPEN', ...(opts.onlyIfOpen ? {} : { ':claimed': 'CLAIMED' }),
              ':ver': task.version, ':iso': new Date(at).toISOString(), ':one': 1,
            },
          },
        },
        {
          Update: {
            TableName: TABLE_NAME,
            Key: { PK: scope.pk, SK: sk.stock(task.pointId, task.item) },
            UpdateExpression: 'SET #a = #a + :q, #r = #r - :q',
            ConditionExpression: '#r >= :q',
            ExpressionAttributeNames: { '#a': 'available', '#r': 'reserved' },
            ExpressionAttributeValues: { ':q': task.qty },
          },
        },
        {
          Update: {
            TableName: TABLE_NAME,
            Key: { PK: scope.pk, SK: sk.need(task.shelterId, task.item) },
            UpdateExpression: 'SET #in = #in - :q, #open = #open + :q',
            ConditionExpression: '#in >= :q',
            ExpressionAttributeNames: { '#in': 'inbound', '#open': 'open' },
            ExpressionAttributeValues: { ':q': task.qty },
          },
        },
        auditPut(scope, user, 'task.cancelled', `${user.name} cancelled ${describe(task)}${opts.why ? ` (${opts.why})` : ''}`, taskId, at),
      ],
      idempotencyFor(user, opts.idemKey, `cancel:${taskId}`, response),
    );
    return r.response;
  } catch (err) {
    if (err instanceof TxCancelledError && err.conditionFailedAt(0)) {
      throw new HttpError(409, 'TASK_CHANGED', 'This task changed while you were cancelling it. Refresh and try again.');
    }
    throw err;
  }
}

/**
 * ACCEPT REDIRECT: the volunteer takes an over-supplied run to the suggested shelter.
 * Old shelter's inbound goes down, new shelter's inbound goes up, task is re-pointed,
 * in one transaction. The new shelter must still have room (#open >= :q), so two
 * volunteers cannot both be redirected into the same gap.
 */
export async function acceptRedirect(scope: Scope, user: User, taskId: string, idemKey?: string) {
  const task = await getTask(scope, taskId);
  if (!task.redirect) throw new HttpError(409, 'NO_REDIRECT', 'There is no redirect suggestion for this task.');
  if (task.volunteerId !== user.sub) throw new HttpError(403, 'NOT_YOUR_CLAIM', 'Only the volunteer holding this task can redirect it.');
  const to = task.redirect;
  const at = Date.now();
  const response = { taskId, status: task.status, shelterId: to.shelterId, shelterName: to.shelterName };
  try {
    const r = await transact<typeof response>(
      [
        {
          Update: {
            TableName: TABLE_NAME,
            Key: taskKey(scope, taskId),
            UpdateExpression: 'SET #sid = :sid, #sname = :sname, #reason = :reason, #upd = :iso, #v = #v + :one REMOVE #f, #rd',
            ConditionExpression: '#v = :ver AND #vid = :me AND (#s = :claimed OR #s = :picked)',
            ExpressionAttributeNames: {
              '#sid': 'shelterId', '#sname': 'shelterName', '#reason': 'reason', '#upd': 'updatedAt', '#v': 'version',
              '#f': 'flag', '#rd': 'redirect', '#vid': 'volunteerId', '#s': 'status',
            },
            ExpressionAttributeValues: {
              ':sid': to.shelterId, ':sname': to.shelterName,
              ':reason': `Redirected from ${task.shelterName}: ${to.reason}`,
              ':iso': new Date(at).toISOString(), ':one': 1, ':ver': task.version, ':me': user.sub,
              ':claimed': 'CLAIMED', ':picked': 'PICKED_UP',
            },
          },
        },
        {
          Update: {
            TableName: TABLE_NAME,
            Key: { PK: scope.pk, SK: sk.need(task.shelterId, task.item) },
            UpdateExpression: 'SET #in = #in - :q, #open = #open + :q',
            ConditionExpression: '#in >= :q',
            ExpressionAttributeNames: { '#in': 'inbound', '#open': 'open' },
            ExpressionAttributeValues: { ':q': task.qty },
          },
        },
        {
          Update: {
            TableName: TABLE_NAME,
            Key: { PK: scope.pk, SK: sk.need(to.shelterId, task.item) },
            UpdateExpression: 'SET #in = #in + :q, #open = #open - :q',
            ConditionExpression: '#open >= :q',
            ExpressionAttributeNames: { '#in': 'inbound', '#open': 'open' },
            ExpressionAttributeValues: { ':q': task.qty },
          },
        },
        auditPut(scope, user, 'task.redirected', `${user.name} redirected ${task.qty} ${task.item}s from ${task.shelterName} to ${to.shelterName}`, taskId, at),
      ],
      idempotencyFor(user, idemKey, `redirect:${taskId}`, response),
    );
    return r.response;
  } catch (err) {
    if (err instanceof TxCancelledError) {
      if (err.conditionFailedAt(2)) throw new HttpError(409, 'REDIRECT_TARGET_FULL', `${to.shelterName} no longer needs ${task.qty} ${task.item}s. Deliver to the original shelter.`);
      if (err.conditionFailedAt(0)) throw new HttpError(409, 'TASK_CHANGED', 'This task changed. Refresh and try again.');
    }
    throw err;
  }
}
