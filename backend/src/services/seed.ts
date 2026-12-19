import { BatchWriteCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { auditPut } from '../lib/audit';
import { TABLE_NAME } from '../lib/config';
import { ddb } from '../lib/ddb';
import { sk } from '../lib/keys';
import type { ItemType, Point, Scope, Shelter, User } from '../lib/types';
import { queryAll } from './board';

/**
 * SAMPLE DATA ONLY. Area names are real Delhi neighbourhoods so distances are realistic.
 * The collection points and shelters are fictional and labelled "Sample".
 */
export const SAMPLE_POINTS: (Point & { stock: Record<ItemType, number> })[] = [
  { id: 'p1', name: 'Sample Point, Connaught Place', area: 'Connaught Place', lat: 28.6315, lng: 77.2167, stock: { blanket: 60, jacket: 20 } },
  { id: 'p2', name: 'Sample Point, Lajpat Nagar', area: 'Lajpat Nagar', lat: 28.5677, lng: 77.2433, stock: { blanket: 25, jacket: 40 } },
  { id: 'p3', name: 'Sample Point, Karol Bagh', area: 'Karol Bagh', lat: 28.6519, lng: 77.1909, stock: { blanket: 0, jacket: 15 } },
  { id: 'p4', name: 'Sample Point, Dwarka', area: 'Dwarka', lat: 28.5921, lng: 77.046, stock: { blanket: 80, jacket: 10 } },
];

export const SAMPLE_SHELTERS: (Shelter & { need: Record<ItemType, number> })[] = [
  { id: 's1', name: 'Sample Shelter, Kashmere Gate', area: 'Kashmere Gate', lat: 28.6675, lng: 77.228, urgency: 3, note: 'Families with children, no heating', need: { blanket: 70, jacket: 25 } },
  { id: 's2', name: 'Sample Shelter, Nizamuddin', area: 'Nizamuddin', lat: 28.5893, lng: 77.2507, urgency: 3, note: 'Elderly residents', need: { blanket: 45, jacket: 30 } },
  { id: 's3', name: 'Sample Shelter, Sarai Kale Khan', area: 'Sarai Kale Khan', lat: 28.5889, lng: 77.258, urgency: 2, need: { blanket: 30, jacket: 10 } },
  { id: 's4', name: 'Sample Shelter, Yamuna Pushta', area: 'Yamuna Pushta', lat: 28.651, lng: 77.244, urgency: 2, need: { blanket: 40, jacket: 20 } },
  { id: 's5', name: 'Sample Shelter, Rajouri Garden', area: 'Rajouri Garden', lat: 28.6492, lng: 77.122, urgency: 1, need: { blanket: 25, jacket: 10 } },
];

export function sampleItems(scope: Scope): Record<string, unknown>[] {
  const items: Record<string, unknown>[] = [];
  for (const { stock, ...p } of SAMPLE_POINTS) {
    items.push({ PK: scope.pk, SK: sk.point(p.id), type: 'point', ...p });
    for (const [item, qty] of Object.entries(stock)) {
      items.push({ PK: scope.pk, SK: sk.stock(p.id, item), type: 'stock', pointId: p.id, item, available: qty, reserved: 0 });
    }
  }
  for (const { need, ...s } of SAMPLE_SHELTERS) {
    items.push({ PK: scope.pk, SK: sk.shelter(s.id), type: 'shelter', ...s });
    for (const [item, qty] of Object.entries(need)) {
      items.push({
        PK: scope.pk, SK: sk.need(s.id, item), type: 'need', shelterId: s.id, item,
        requested: qty, inbound: 0, delivered: 0, open: qty, version: 1,
      });
    }
  }
  return items;
}

async function batchWrite(requests: Record<string, unknown>[]) {
  for (let i = 0; i < requests.length; i += 25) {
    let pending: Record<string, unknown>[] | undefined = requests.slice(i, i + 25);
    for (let attempt = 0; pending && pending.length && attempt < 6; attempt++) {
      const r = await ddb.send(new BatchWriteCommand({ RequestItems: { [TABLE_NAME]: pending as never } }));
      pending = r.UnprocessedItems?.[TABLE_NAME] as Record<string, unknown>[] | undefined;
      if (pending?.length) await new Promise((res) => setTimeout(res, 100 * 2 ** attempt));
    }
    if (pending?.length) throw new Error('BatchWrite left unprocessed items after retries');
  }
}

/** Coordinator-only: wipe this drive (data and log) and load the sample drive. */
export async function resetDrive(scope: Scope, user: User) {
  const existing = [...(await queryAll(scope.pk)), ...(await queryAll(scope.logPk))];
  await batchWrite(existing.map((it) => ({ DeleteRequest: { Key: { PK: it.PK, SK: it.SK } } })));
  const items = sampleItems(scope);
  await batchWrite(items.map((Item) => ({ PutRequest: { Item } })));
  const audit = auditPut(scope, user, 'drive.seeded', `${user.name} loaded the sample drive (${SAMPLE_POINTS.length} points, ${SAMPLE_SHELTERS.length} shelters)`);
  await ddb.send(new PutCommand(audit.Put as never));
  return { deleted: existing.length, created: items.length };
}
