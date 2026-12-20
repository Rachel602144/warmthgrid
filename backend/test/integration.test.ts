/**
 * Integration tests against a DynamoDB-compatible endpoint.
 * Run with DynamoDB Local, or moto started one request at a time (moto's default threaded
 * server does not apply concurrent conditional writes atomically, see test/serial_moto.py):
 *   python test/serial_moto.py 5005
 *   DYNAMODB_ENDPOINT=http://localhost:5005 npx vitest run test/integration.test.ts
 * Skipped when DYNAMODB_ENDPOINT is not set.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

const endpoint = process.env.DYNAMODB_ENDPOINT;
process.env.TABLE_NAME = 'WarmthGridTest';
process.env.AWS_REGION ??= 'ap-south-1';
process.env.AWS_ACCESS_KEY_ID ??= 'test';
process.env.AWS_SECRET_ACCESS_KEY ??= 'test';

type Mods = {
  board: typeof import('../src/services/board');
  tasks: typeof import('../src/services/tasks');
  plan: typeof import('../src/services/plan');
  needs: typeof import('../src/services/needs');
  seed: typeof import('../src/services/seed');
  proof: typeof import('../src/services/proof');
  keys: typeof import('../src/lib/keys');
  ddb: typeof import('../src/lib/ddb');
  lib: typeof import('@aws-sdk/lib-dynamodb');
};
let m: Mods;

const coord = { sub: 'coord-1', name: 'Coordinator', isCoordinator: true };
const vol = (n: number) => ({ sub: `vol-${n}`, name: `Volunteer ${n}`, isCoordinator: false });

describe.skipIf(!endpoint)('WarmthGrid against DynamoDB', () => {
  beforeAll(async () => {
    const { DynamoDBClient, CreateTableCommand, DeleteTableCommand } = await import('@aws-sdk/client-dynamodb');
    const raw = new DynamoDBClient({ endpoint });
    await raw.send(new DeleteTableCommand({ TableName: 'WarmthGridTest' })).catch(() => undefined);
    await raw.send(
      new CreateTableCommand({
        TableName: 'WarmthGridTest',
        BillingMode: 'PAY_PER_REQUEST',
        AttributeDefinitions: [{ AttributeName: 'PK', AttributeType: 'S' }, { AttributeName: 'SK', AttributeType: 'S' }],
        KeySchema: [{ AttributeName: 'PK', KeyType: 'HASH' }, { AttributeName: 'SK', KeyType: 'RANGE' }],
      }),
    );
    m = {
      board: await import('../src/services/board'),
      tasks: await import('../src/services/tasks'),
      plan: await import('../src/services/plan'),
      needs: await import('../src/services/needs'),
      seed: await import('../src/services/seed'),
      proof: await import('../src/services/proof'),
      keys: await import('../src/lib/keys'),
      ddb: await import('../src/lib/ddb'),
      lib: await import('@aws-sdk/lib-dynamodb'),
    };
  });

  const scope = () => m.keys.driveScope();
  const stockOf = async (pointId: string, item = 'blanket') =>
    (await m.board.loadBoard(scope())).stock.find((s) => s.pointId === pointId && s.item === item)!;
  const needOf = async (shelterId: string, item = 'blanket') =>
    (await m.board.loadBoard(scope())).needs.find((n) => n.shelterId === shelterId && n.item === item)!;

  /** Creates one OPEN task of qty blankets from p1 to s1 and returns its id. */
  async function oneTask(qty = 10, key?: string) {
    const r = await m.plan.commitPlan(scope(), coord, [{ pointId: 'p1', shelterId: 's1', item: 'blanket', qty }], key);
    expect(r.created).toHaveLength(1);
    return r.created[0];
  }

  beforeEach(async () => {
    await m.seed.resetDrive(scope(), coord);
  });

  it('loads the sample drive in one query', async () => {
    const b = await m.board.loadBoard(scope());
    expect(b.points).toHaveLength(4);
    expect(b.shelters).toHaveLength(5);
    expect(b.stock).toHaveLength(8);
    expect(b.needs).toHaveLength(10);
  });

  it('plans and commits: stock moves to reserved, need moves to inbound', async () => {
    const preview = await m.plan.previewPlan(scope());
    expect(preview.proposals.length).toBeGreaterThan(0);
    const r = await m.plan.commitPlan(scope(), coord, preview.proposals, 'plan-key-0001');
    expect(r.skipped).toEqual([]);
    const b = await m.board.loadBoard(scope());
    const reserved = b.stock.reduce((a, s) => a + s.reserved, 0);
    const proposed = preview.proposals.reduce((a, p) => a + p.qty, 0);
    expect(reserved).toBe(proposed);
    for (const n of b.needs) expect(n.open).toBe(n.requested - n.delivered - n.inbound);
  });

  it('a retried plan commit with the same Idempotency-Key creates nothing new', async () => {
    const preview = await m.plan.previewPlan(scope());
    const first = await m.plan.commitPlan(scope(), coord, preview.proposals, 'plan-key-0002');
    const second = await m.plan.commitPlan(scope(), coord, preview.proposals, 'plan-key-0002');
    expect(second.created).toEqual(first.created);
    const b = await m.board.loadBoard(scope());
    expect(b.tasks).toHaveLength(first.created.length);
  });

  it('a stale plan cannot oversell: second commit of the same plan without a key is skipped', async () => {
    const proposal = [{ pointId: 'p1', shelterId: 's1', item: 'blanket' as const, qty: 60 }];
    const a = await m.plan.commitPlan(scope(), coord, proposal);
    const b = await m.plan.commitPlan(scope(), coord, proposal);
    expect(a.created).toHaveLength(1);
    expect(b.created).toHaveLength(0);
    expect(b.skipped[0].reason).toContain('no longer has 60 blankets');
    expect((await stockOf('p1')).available).toBe(0);
  });

  it('50 concurrent claims on one task: exactly one wins', async () => {
    const taskId = await oneTask();
    const outcomes = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        m.tasks.claimTask(scope(), vol(i), taskId, undefined, { metrics: false }).then(
          () => 'won',
          (e) => e.code as string,
        ),
      ),
    );
    expect(outcomes.filter((o) => o === 'won')).toHaveLength(1);
    expect(outcomes.every((o) => ['won', 'ALREADY_CLAIMED', 'CONCURRENT_UPDATE'].includes(o))).toBe(true);
    const winnerIdx = outcomes.indexOf('won');
    const t = await m.board.getTask(scope(), taskId);
    expect(t.volunteerId).toBe(`vol-${winnerIdx}`);
    const claims = (await m.board.loadActivity(scope(), 100)).filter((e) => e.action === 'task.claimed');
    expect(claims).toHaveLength(1);
    expect((await m.board.loadBoard(scope())).stats.doubleClaimsBlocked).toBe(49);
  });

  it('counts a blocked double claim, but not the holder re-tapping and not proof runs', async () => {
    const taskId = await oneTask();
    expect((await m.board.loadBoard(scope())).stats.doubleClaimsBlocked).toBe(0);
    await m.tasks.claimTask(scope(), vol(1), taskId, undefined, { metrics: false });
    await expect(m.tasks.claimTask(scope(), vol(1), taskId, undefined, { metrics: false })).rejects.toMatchObject({ code: 'ALREADY_CLAIMED' });
    expect((await m.board.loadBoard(scope())).stats.doubleClaimsBlocked).toBe(0);
    await expect(m.tasks.claimTask(scope(), vol(2), taskId, undefined, { metrics: false })).rejects.toMatchObject({ code: 'ALREADY_CLAIMED' });
    expect((await m.board.loadBoard(scope())).stats.doubleClaimsBlocked).toBe(1);
    await m.proof.runRace(coord, 'safe', 10);
    expect((await m.board.loadBoard(scope())).stats.doubleClaimsBlocked).toBe(1);
    await m.seed.resetDrive(scope(), coord);
    expect((await m.board.loadBoard(scope())).stats.doubleClaimsBlocked).toBe(0);
  });

  it('20 concurrent plan commits against 60 blankets never oversell', async () => {
    const proposal = [{ pointId: 'p1', shelterId: 's1', item: 'blanket' as const, qty: 10 }];
    const results = await Promise.all(Array.from({ length: 20 }, () => m.plan.commitPlan(scope(), coord, proposal)));
    const created = results.reduce((a, r) => a + r.created.length, 0);
    expect(created).toBe(6);
    const s = await stockOf('p1');
    expect(s.available).toBe(0);
    expect(s.reserved).toBe(60);
  });

  it('idempotent claim: same key twice returns the same result and logs once', async () => {
    const taskId = await oneTask();
    const a = await m.tasks.claimTask(scope(), vol(1), taskId, 'claim-key-0001', { metrics: false });
    const b = await m.tasks.claimTask(scope(), vol(1), taskId, 'claim-key-0001', { metrics: false });
    expect(b).toEqual(a);
    const claims = (await m.board.loadActivity(scope(), 100)).filter((e) => e.action === 'task.claimed');
    expect(claims).toHaveLength(1);
  });

  it('reusing an Idempotency-Key for a different action is refused', async () => {
    const taskId = await oneTask();
    await m.tasks.claimTask(scope(), vol(1), taskId, 'reuse-key-0001', { metrics: false });
    await expect(m.tasks.releaseTask(scope(), vol(1), taskId, 'reuse-key-0001')).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  });

  it('full lifecycle updates stock and need consistently', async () => {
    const taskId = await oneTask(10);
    expect(await stockOf('p1')).toMatchObject({ available: 50, reserved: 10 });
    expect(await needOf('s1')).toMatchObject({ requested: 70, inbound: 10, delivered: 0, open: 60 });

    await m.tasks.claimTask(scope(), vol(1), taskId, undefined, { metrics: false });
    await m.tasks.pickupTask(scope(), vol(1), taskId);
    expect(await stockOf('p1')).toMatchObject({ available: 50, reserved: 0 });

    await m.tasks.deliverTask(scope(), vol(1), taskId);
    expect(await needOf('s1')).toMatchObject({ inbound: 0, delivered: 10, open: 60 });
    expect((await m.board.getTask(scope(), taskId)).status).toBe('DELIVERED');
  });

  it('only the holder can pick up or release', async () => {
    const taskId = await oneTask();
    await m.tasks.claimTask(scope(), vol(1), taskId, undefined, { metrics: false });
    await expect(m.tasks.pickupTask(scope(), vol(2), taskId)).rejects.toMatchObject({ status: 409 });
    await expect(m.tasks.releaseTask(scope(), vol(2), taskId)).rejects.toMatchObject({ code: 'NOT_YOUR_CLAIM' });
  });

  it('cannot deliver before pickup', async () => {
    const taskId = await oneTask();
    await m.tasks.claimTask(scope(), vol(1), taskId, undefined, { metrics: false });
    await expect(m.tasks.deliverTask(scope(), vol(1), taskId)).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });

  it('an expired hold can be taken over, a live one cannot', async () => {
    const taskId = await oneTask();
    await m.tasks.claimTask(scope(), vol(1), taskId, undefined, { metrics: false });
    await expect(m.tasks.claimTask(scope(), vol(2), taskId, undefined, { metrics: false })).rejects.toMatchObject({ code: 'ALREADY_CLAIMED' });
    await m.ddb.ddb.send(
      new m.lib.UpdateCommand({
        TableName: 'WarmthGridTest',
        Key: { PK: scope().pk, SK: `TASK#${taskId}` },
        UpdateExpression: 'SET holdExpiresAt = :past',
        ExpressionAttributeValues: { ':past': Date.now() - 1000 },
      }),
    );
    const r = await m.tasks.claimTask(scope(), vol(2), taskId, undefined, { metrics: false });
    expect(r.volunteerId).toBe('vol-2');
  });

  it('cancel returns reserved stock and releases the shelter need', async () => {
    const taskId = await oneTask(10);
    await m.tasks.cancelTask(scope(), coord, taskId);
    expect(await stockOf('p1')).toMatchObject({ available: 60, reserved: 0 });
    expect(await needOf('s1')).toMatchObject({ inbound: 0, open: 70 });
  });

  it('need drops mid-route: open runs are cancelled, claimed runs flagged and redirected atomically', async () => {
    const open1 = await oneTask(20);
    const claimed = await oneTask(20);
    await m.tasks.claimTask(scope(), vol(1), claimed, undefined, { metrics: false });
    await m.tasks.pickupTask(scope(), vol(1), claimed);

    // s1 now only needs 0 more blankets: 40 inbound is surplus.
    const r = await m.needs.updateNeed(scope(), coord, 's1', 'blanket', 0);
    expect(r.cancelled).toEqual([open1]);
    expect(r.flagged.map((f) => f.taskId)).toEqual([claimed]);
    expect(r.flagged[0].redirect?.shelterId).toBeDefined();
    expect((await stockOf('p1')).available).toBe(40); // 20 returned from the cancelled run

    const target = r.flagged[0].redirect!.shelterId;
    const before = await needOf(target);
    await m.tasks.acceptRedirect(scope(), vol(1), claimed);
    const after = await needOf(target);
    expect(after.inbound).toBe(before.inbound + 20);
    expect(after.open).toBe(before.open - 20);
    expect(await needOf('s1')).toMatchObject({ inbound: 0, open: 0 });
    const t = await m.board.getTask(scope(), claimed);
    expect(t.shelterId).toBe(target);
    expect(t.flag).toBeUndefined();
  });

  it('concurrency proof (safe mode) reports exactly one winner', async () => {
    const r = await m.proof.runRace(coord, 'safe', 30);
    expect(r.toldTheyWon).toBe(1);
    expect(r.rejected + r.conflicts).toBe(29);
    expect(r.errors).toBe(0);
    expect(r.actualHolder).toBe(r.winners[0]);
  });

  it('concurrency proof (naive mode) runs and records who actually holds the bundle', async () => {
    const r = await m.proof.runRace(coord, 'naive', 30);
    expect(r.toldTheyWon).toBeGreaterThanOrEqual(1);
    expect(r.actualHolder).toBeTruthy();
    console.log(`naive mode on this emulator: ${r.toldTheyWon} of 30 told they won`);
  });
});
