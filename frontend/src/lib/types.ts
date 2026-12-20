// Mirrors backend/src/lib/types.ts (kept in sync by hand: small surface).
export type ItemType = 'blanket' | 'jacket';
export const ITEMS: ItemType[] = ['blanket', 'jacket'];
export type TaskStatus = 'OPEN' | 'CLAIMED' | 'PICKED_UP' | 'DELIVERED' | 'CANCELLED';

export interface Point { id: string; name: string; area: string; lat: number; lng: number }
export interface Shelter { id: string; name: string; area: string; lat: number; lng: number; urgency: 1 | 2 | 3; note?: string }
export interface StockRow { pointId: string; item: ItemType; available: number; reserved: number }
export interface NeedRow { shelterId: string; item: ItemType; requested: number; inbound: number; delivered: number; open: number; version: number }
export interface RedirectSuggestion { shelterId: string; shelterName: string; distanceKm: number; reason: string }
export interface Task {
  id: string; pointId: string; pointName: string; shelterId: string; shelterName: string;
  item: ItemType; qty: number; status: TaskStatus; volunteerId?: string; volunteerName?: string;
  holdExpiresAt?: number; reason: string; createdAt: string; updatedAt: string; version: number;
  flag?: 'OVERSUPPLY'; redirect?: RedirectSuggestion;
}
export interface Board {
  points: Point[]; shelters: Shelter[]; stock: StockRow[]; needs: NeedRow[]; tasks: Task[];
  stats?: { doubleClaimsBlocked: number };
}
export interface BoardResponse { me: { name: string; isCoordinator: boolean; sub: string }; holdMinutes: number; board: Board }
export interface Proposal {
  pointId: string; pointName: string; shelterId: string; shelterName: string; item: ItemType; qty: number;
  distanceKm: number; priorityRank: number; reason: string;
}
export interface PlanPreview { proposals: Proposal[]; unmet: { shelterId: string; shelterName: string; item: ItemType; qty: number }[] }
export interface LogEntry { at: string; actorId: string; actorName: string; action: string; taskId?: string; message: string }
export type Outcome = 'won' | 'rejected' | 'conflict' | 'error';
export interface RaceResult {
  runId: string; mode: 'safe' | 'naive'; attempts: number; toldTheyWon: number; rejected: number; conflicts: number;
  errors: number; actualHolder: string | null; winners: string[]; durationMs: number; outcomes: Outcome[];
}
