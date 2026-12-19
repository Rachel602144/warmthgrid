import { fmtKm, haversineKm } from './geo';
import type { Board, ItemType, NeedRow, Shelter } from './types';

export interface Proposal {
  pointId: string;
  pointName: string;
  shelterId: string;
  shelterName: string;
  item: ItemType;
  qty: number;
  distanceKm: number;
  /** 1 = served first. */
  priorityRank: number;
  reason: string;
}

export interface Unmet {
  shelterId: string;
  shelterName: string;
  item: ItemType;
  qty: number;
}

export interface AllocationResult {
  proposals: Proposal[];
  unmet: Unmet[];
}

export const URGENCY_LABEL: Record<number, string> = { 3: 'high', 2: 'medium', 1: 'low' };
const plural = (item: ItemType) => `${item}s`;
const key = (pointId: string, item: string) => `${pointId}|${item}`;

/**
 * Greedy, explainable allocation.
 *
 * 1. Every (shelter, item) with open need > 0 is a gap.
 * 2. Gaps are served in priority order: urgency, then the share of the request
 *    still unmet, then the absolute shortfall. Ties break on ids so the output
 *    is deterministic.
 * 3. Each gap takes stock from collection points nearest-first until it is
 *    filled or stock runs out. Runs are split so no task exceeds maxPerTask.
 *
 * Complexity: O(G log G + G * P log P) for G gaps and P points.
 * Trade-off: greedy does not minimise total travel distance (min-cost flow would),
 * but it is instant at drive scale, deterministic, and every decision has a
 * one-line reason a coordinator can check.
 *
 * Pure function: no I/O. The proposals are later committed with DynamoDB
 * conditions, so a stale plan can never over-reserve stock.
 */
export function allocate(
  board: Pick<Board, 'points' | 'shelters' | 'stock' | 'needs'>,
  opts: { maxPerTask?: number } = {},
): AllocationResult {
  const maxPerTask = Math.max(1, opts.maxPerTask ?? 30);
  const shelters = new Map(board.shelters.map((s) => [s.id, s]));

  const original = new Map<string, number>();
  const remaining = new Map<string, number>();
  for (const s of board.stock) {
    const avail = Math.max(0, Math.floor(s.available));
    original.set(key(s.pointId, s.item), avail);
    remaining.set(key(s.pointId, s.item), avail);
  }

  const gaps = board.needs
    .filter((n) => n.open > 0 && shelters.has(n.shelterId))
    .map((n) => ({ need: n, shelter: shelters.get(n.shelterId) as Shelter, fraction: n.open / Math.max(1, n.requested) }))
    .sort(
      (a, b) =>
        b.shelter.urgency - a.shelter.urgency ||
        b.fraction - a.fraction ||
        b.need.open - a.need.open ||
        a.shelter.id.localeCompare(b.shelter.id) ||
        a.need.item.localeCompare(b.need.item),
    );

  const proposals: Proposal[] = [];
  const unmet: Unmet[] = [];

  gaps.forEach((gap, idx) => {
    const { need, shelter } = gap;
    const rank = idx + 1;
    let left = need.open;
    const byDistance = board.points
      .map((p) => ({ p, d: haversineKm(p, shelter) }))
      .sort((a, b) => a.d - b.d || a.p.id.localeCompare(b.p.id));

    const skipped: string[] = [];
    let sourceIndex = 0;

    for (const { p, d } of byDistance) {
      if (left <= 0) break;
      const k = key(p.id, need.item);
      const avail = remaining.get(k) ?? 0;
      if (avail <= 0) {
        const hadStock = (original.get(k) ?? 0) > 0;
        skipped.push(
          `${p.name} (${fmtKm(d)}) ${hadStock ? 'was already allocated to higher-priority shelters' : `has no ${plural(need.item)}`}`,
        );
        continue;
      }
      const take = Math.min(avail, left);
      remaining.set(k, avail - take);
      left -= take;

      const runs = Math.ceil(take / maxPerTask);
      for (let r = 0; r < runs; r++) {
        const qty = Math.min(maxPerTask, take - r * maxPerTask);
        proposals.push({
          pointId: p.id,
          pointName: p.name,
          shelterId: shelter.id,
          shelterName: shelter.name,
          item: need.item,
          qty,
          distanceKm: Math.round(d * 10) / 10,
          priorityRank: rank,
          reason: buildReason({ need, shelter, pointName: p.name, d, sourceIndex, skipped, run: r + 1, runs, avail }),
        });
      }
      sourceIndex++;
    }

    if (left > 0) unmet.push({ shelterId: shelter.id, shelterName: shelter.name, item: need.item, qty: left });
  });

  return { proposals, unmet };
}

function buildReason(a: {
  need: NeedRow;
  shelter: Shelter;
  pointName: string;
  d: number;
  sourceIndex: number;
  skipped: string[];
  run: number;
  runs: number;
  avail: number;
}): string {
  const items = plural(a.need.item);
  const parts = [
    `${a.shelter.name} still needs ${a.need.open} of ${a.need.requested} ${items}, urgency ${URGENCY_LABEL[a.shelter.urgency]}.`,
    a.sourceIndex === 0
      ? `${a.pointName} is the nearest point with ${items} in stock (${fmtKm(a.d)}, ${a.avail} available).`
      : `${a.pointName} covers the rest (${fmtKm(a.d)}) after nearer points ran out.`,
  ];
  if (a.skipped.length) parts.push(`Skipped: ${a.skipped.join(', ')}.`);
  if (a.runs > 1) parts.push(`Run ${a.run} of ${a.runs}, split so one volunteer can carry it.`);
  return parts.join(' ');
}
