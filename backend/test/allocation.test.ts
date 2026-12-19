import { describe, expect, it } from 'vitest';
import { allocate } from '../src/lib/allocation';
import { haversineKm } from '../src/lib/geo';
import type { Board, ItemType, NeedRow, Point, Shelter, StockRow, Urgency } from '../src/lib/types';

type Mini = Pick<Board, 'points' | 'shelters' | 'stock' | 'needs'>;

const point = (id: string, lat: number, lng: number): Point => ({ id, name: `Point ${id}`, area: id, lat, lng });
const shelter = (id: string, lat: number, lng: number, urgency: Urgency): Shelter => ({ id, name: `Shelter ${id}`, area: id, lat, lng, urgency });
const stock = (pointId: string, available: number, item: ItemType = 'blanket'): StockRow => ({ pointId, item, available, reserved: 0 });
const need = (shelterId: string, requested: number, item: ItemType = 'blanket', delivered = 0, inbound = 0): NeedRow => ({
  shelterId, item, requested, delivered, inbound, open: requested - delivered - inbound, version: 1,
});

describe('haversineKm', () => {
  it('is about 111 km per degree of latitude', () => {
    expect(haversineKm({ lat: 28, lng: 77 }, { lat: 29, lng: 77 })).toBeGreaterThan(110);
    expect(haversineKm({ lat: 28, lng: 77 }, { lat: 29, lng: 77 })).toBeLessThan(112);
  });
  it('is zero for the same point', () => {
    expect(haversineKm({ lat: 28.6, lng: 77.2 }, { lat: 28.6, lng: 77.2 })).toBe(0);
  });
});

describe('allocate', () => {
  it('returns nothing when no shelter needs anything', () => {
    const b: Mini = { points: [point('a', 28.6, 77.2)], shelters: [shelter('x', 28.61, 77.2, 3)], stock: [stock('a', 50)], needs: [need('x', 10, 'blanket', 10)] };
    expect(allocate(b)).toEqual({ proposals: [], unmet: [] });
  });

  it('picks the nearest point that has stock and explains skipped closer points', () => {
    const b: Mini = {
      points: [point('near', 28.6, 77.2), point('far', 28.7, 77.2)],
      shelters: [shelter('x', 28.6, 77.21, 2)],
      stock: [stock('near', 0), stock('far', 40)],
      needs: [need('x', 20)],
    };
    const { proposals } = allocate(b);
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({ pointId: 'far', shelterId: 'x', qty: 20 });
    expect(proposals[0].reason).toContain('Skipped: Point near');
    expect(proposals[0].reason).toContain('has no blankets');
  });

  it('serves higher urgency first when stock is scarce', () => {
    const b: Mini = {
      points: [point('a', 28.6, 77.2)],
      shelters: [shelter('low', 28.6, 77.201, 1), shelter('high', 28.65, 77.25, 3)],
      stock: [stock('a', 30)],
      needs: [need('low', 30), need('high', 30)],
    };
    const { proposals, unmet } = allocate(b);
    expect(proposals.map((p) => p.shelterId)).toEqual(['high']);
    expect(unmet).toEqual([{ shelterId: 'low', shelterName: 'Shelter low', item: 'blanket', qty: 30 }]);
  });

  it('says when a closer point was used up by higher-priority shelters', () => {
    const b: Mini = {
      points: [point('a', 28.6, 77.2), point('b', 28.7, 77.3)],
      shelters: [shelter('first', 28.6, 77.2, 3), shelter('second', 28.6, 77.201, 1)],
      stock: [stock('a', 10), stock('b', 10)],
      needs: [need('first', 10), need('second', 10)],
    };
    const second = allocate(b).proposals.find((p) => p.shelterId === 'second')!;
    expect(second.pointId).toBe('b');
    expect(second.reason).toContain('already allocated to higher-priority shelters');
  });

  it('splits across points when the nearest is not enough', () => {
    const b: Mini = {
      points: [point('a', 28.6, 77.2), point('b', 28.62, 77.2)],
      shelters: [shelter('x', 28.6, 77.2, 2)],
      stock: [stock('a', 10), stock('b', 15)],
      needs: [need('x', 20)],
    };
    const { proposals } = allocate(b);
    expect(proposals.map((p) => [p.pointId, p.qty])).toEqual([['a', 10], ['b', 10]]);
    expect(proposals[1].reason).toContain('covers the rest');
  });

  it('never creates a run larger than maxPerTask', () => {
    const b: Mini = { points: [point('a', 28.6, 77.2)], shelters: [shelter('x', 28.6, 77.2, 2)], stock: [stock('a', 100)], needs: [need('x', 70)] };
    const { proposals } = allocate(b, { maxPerTask: 30 });
    expect(proposals.map((p) => p.qty)).toEqual([30, 30, 10]);
    expect(proposals[0].reason).toContain('Run 1 of 3');
  });

  it('keeps item types separate', () => {
    const b: Mini = {
      points: [point('a', 28.6, 77.2)],
      shelters: [shelter('x', 28.6, 77.2, 2)],
      stock: [stock('a', 50, 'jacket')],
      needs: [need('x', 10, 'blanket')],
    };
    const r = allocate(b);
    expect(r.proposals).toEqual([]);
    expect(r.unmet[0]).toMatchObject({ item: 'blanket', qty: 10 });
  });

  it('is deterministic', () => {
    const b: Mini = {
      points: [point('a', 28.6, 77.2), point('b', 28.6, 77.2)],
      shelters: [shelter('x', 28.6, 77.2, 2), shelter('y', 28.6, 77.2, 2)],
      stock: [stock('a', 7), stock('b', 9)],
      needs: [need('x', 8), need('y', 8)],
    };
    expect(allocate(b)).toEqual(allocate(b));
  });

  it('never allocates more than stock or more than need (200 random boards)', () => {
    let seed = 42;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    for (let run = 0; run < 200; run++) {
      const P = 1 + Math.floor(rand() * 5);
      const S = 1 + Math.floor(rand() * 6);
      const points = Array.from({ length: P }, (_, i) => point(`p${i}`, 28.5 + rand() * 0.3, 77 + rand() * 0.3));
      const shelters = Array.from({ length: S }, (_, i) => shelter(`s${i}`, 28.5 + rand() * 0.3, 77 + rand() * 0.3, (1 + Math.floor(rand() * 3)) as Urgency));
      const items: ItemType[] = ['blanket', 'jacket'];
      const stockRows = points.flatMap((p) => items.map((it) => stock(p.id, Math.floor(rand() * 60), it)));
      const needRows = shelters.flatMap((s) => items.map((it) => need(s.id, Math.floor(rand() * 60), it)));
      const { proposals } = allocate({ points, shelters, stock: stockRows, needs: needRows }, { maxPerTask: 1 + Math.floor(rand() * 40) });

      for (const s of stockRows) {
        const used = proposals.filter((p) => p.pointId === s.pointId && p.item === s.item).reduce((a, p) => a + p.qty, 0);
        expect(used).toBeLessThanOrEqual(s.available);
      }
      for (const n of needRows) {
        const got = proposals.filter((p) => p.shelterId === n.shelterId && p.item === n.item).reduce((a, p) => a + p.qty, 0);
        expect(got).toBeLessThanOrEqual(Math.max(0, n.open));
      }
      for (const p of proposals) expect(p.qty).toBeGreaterThan(0);
    }
  });
});
