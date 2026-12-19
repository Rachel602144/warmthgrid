import { randomUUID } from 'node:crypto';
import { GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { auditPut } from '../lib/audit';
import { TABLE_NAME } from '../lib/config';
import { ddb } from '../lib/ddb';
import { HttpError } from '../lib/errors';
import { driveScope, sk } from '../lib/keys';
import { emitMetrics } from '../lib/metrics';
import type { Scope, User } from '../lib/types';
import { getTask } from './board';
import { claimTask } from './tasks';

export type Outcome = 'won' | 'rejected' | 'conflict' | 'error';

/**
 * Concurrency proof. Creates a throwaway task in its own PROOF#<run> partition
 * (auto-deleted by DynamoDB TTL after an hour) and fires N claims at it at once
 * from inside Lambda, against real DynamoDB.
 *
 * mode "safe"  uses the real claim code (conditional write in a transaction).
 * mode "naive" uses read-then-write with no condition, which is what a typical CRUD
 *              app does. It exists only to show the bug the safe path prevents.
 */
export async function runRace(user: User, mode: 'safe' | 'naive', attempts: number) {
  if (!Number.isInteger(attempts) || attempts < 2 || attempts > 100) {
    throw new HttpError(400, 'BAD_REQUEST', 'attempts must be an integer between 2 and 100');
  }
  const runId = randomUUID().slice(0, 8);
  const ttl = Math.floor(Date.now() / 1000) + 3600;
  const scope: Scope = { pk: `PROOF#${runId}`, logPk: `PROOF#${runId}#LOG`, ttl };
  const taskId = 'bundle';
  const iso = new Date().toISOString();
  await ddb.send(
    new PutCommand({
      TableName: TABLE_NAME,
      Item: {
        PK: scope.pk, SK: sk.task(taskId), type: 'task', id: taskId,
        pointId: 'proof', pointName: 'Proof point', shelterId: 'proof', shelterName: 'Proof shelter',
        item: 'blanket', qty: 1, status: 'OPEN', reason: 'Concurrency proof bundle',
        createdAt: iso, updatedAt: iso, version: 1, ttl,
      },
    }),
  );

  const racers: User[] = Array.from({ length: attempts }, (_, i) => ({
    sub: `racer-${String(i + 1).padStart(2, '0')}`,
    name: `Racer ${i + 1}`,
    isCoordinator: false,
  }));

  const t0 = performance.now();
  const outcomes: Outcome[] = await Promise.all(
    racers.map(async (u): Promise<Outcome> => {
      try {
        if (mode === 'safe') {
          await claimTask(scope, u, taskId, undefined, { metrics: false });
          return 'won';
        }
        return await naiveClaim(scope, u, taskId);
      } catch (err) {
        if (err instanceof HttpError && err.code === 'ALREADY_CLAIMED') return 'rejected';
        if (err instanceof HttpError && err.code === 'CONCURRENT_UPDATE') return 'conflict';
        console.error(JSON.stringify({ level: 'error', msg: 'race attempt failed', error: String(err) }));
        return 'error';
      }
    }),
  );
  const durationMs = Math.round(performance.now() - t0);
  const final = await getTask(scope, taskId);

  const count = (o: Outcome) => outcomes.filter((x) => x === o).length;
  const result = {
    runId,
    mode,
    attempts,
    toldTheyWon: count('won'),
    rejected: count('rejected'),
    conflicts: count('conflict'),
    errors: count('error'),
    actualHolder: final.volunteerName ?? null,
    winners: outcomes.flatMap((o, i) => (o === 'won' ? [racers[i].name] : [])),
    durationMs,
    outcomes,
  };

  emitMetrics(`proof-${mode}`, {
    ProofAttempts: attempts,
    ProofToldTheyWon: result.toldTheyWon,
    ProofRejected: result.rejected + result.conflicts,
  });

  const message =
    mode === 'safe'
      ? `Concurrency proof: ${attempts} simultaneous claims, ${result.toldTheyWon} succeeded, ${result.rejected + result.conflicts} rejected (${durationMs} ms)`
      : `Naive read-then-write demo: ${attempts} simultaneous claims, ${result.toldTheyWon} volunteers were told they won, only ${result.actualHolder} actually holds it`;
  const drive = driveScope();
  const audit = auditPut(drive, user, `proof.${mode}`, message);
  await ddb.send(new PutCommand(audit.Put as never));

  return result;
}

/** The buggy pattern, kept for comparison: check in application code, then write unconditionally. */
async function naiveClaim(scope: Scope, user: User, taskId: string): Promise<Outcome> {
  const r = await ddb.send(
    new GetCommand({ TableName: TABLE_NAME, Key: { PK: scope.pk, SK: sk.task(taskId) }, ConsistentRead: true }),
  );
  if (r.Item?.status !== 'OPEN') return 'rejected';
  await ddb.send(
    new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { PK: scope.pk, SK: sk.task(taskId) },
      UpdateExpression: 'SET #s = :c, #vid = :me, #vname = :name',
      ExpressionAttributeNames: { '#s': 'status', '#vid': 'volunteerId', '#vname': 'volunteerName' },
      ExpressionAttributeValues: { ':c': 'CLAIMED', ':me': user.sub, ':name': user.name },
    }),
  );
  return 'won';
}
