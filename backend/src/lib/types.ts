export const ITEMS = ['blanket', 'jacket'] as const;
export type ItemType = (typeof ITEMS)[number];

export type TaskStatus = 'OPEN' | 'CLAIMED' | 'PICKED_UP' | 'DELIVERED' | 'CANCELLED';
export type Urgency = 1 | 2 | 3;

/** The signed-in caller, derived from the Cognito token that API Gateway already verified. */
export interface User {
  sub: string;
  name: string;
  email?: string;
  isCoordinator: boolean;
}

/**
 * Where a set of records lives. The real drive uses DRIVE#<id>.
 * Concurrency proof runs use a throwaway PROOF#<run> partition with a TTL,
 * so they never touch real stock.
 */
export interface Scope {
  pk: string;
  logPk: string;
  ttl?: number;
}

export interface Point {
  id: string;
  name: string;
  area: string;
  lat: number;
  lng: number;
}

export interface Shelter {
  id: string;
  name: string;
  area: string;
  lat: number;
  lng: number;
  urgency: Urgency;
  note?: string;
}

/** Stock of one item type at one collection point. One DynamoDB item per (point, item). */
export interface StockRow {
  pointId: string;
  item: ItemType;
  /** Not yet promised to any task. */
  available: number;
  /** Promised to a task, still physically at the point. */
  reserved: number;
}

/** Need of one item type at one shelter. One DynamoDB item per (shelter, item). */
export interface NeedRow {
  shelterId: string;
  item: ItemType;
  requested: number;
  /** Promised by tasks that are not delivered yet. */
  inbound: number;
  delivered: number;
  /**
   * requested - delivered - inbound, stored so DynamoDB conditions can compare it
   * (condition expressions cannot do arithmetic). Negative means over-supplied.
   */
  open: number;
  version: number;
}

export interface RedirectSuggestion {
  shelterId: string;
  shelterName: string;
  distanceKm: number;
  reason: string;
}

export interface Task {
  id: string;
  pointId: string;
  pointName: string;
  shelterId: string;
  shelterName: string;
  item: ItemType;
  qty: number;
  status: TaskStatus;
  volunteerId?: string;
  volunteerName?: string;
  /** Epoch ms. A claim older than this can be taken over by someone else. */
  holdExpiresAt?: number;
  reason: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  flag?: 'OVERSUPPLY';
  redirect?: RedirectSuggestion;
}

export interface LogEntry {
  at: string;
  actorId: string;
  actorName: string;
  action: string;
  taskId?: string;
  message: string;
}

export interface DriveStats {
  /** Claims rejected because another volunteer already held the run: each one is a wasted trip avoided. */
  doubleClaimsBlocked: number;
}

export interface Board {
  points: Point[];
  shelters: Shelter[];
  stock: StockRow[];
  needs: NeedRow[];
  tasks: Task[];
  stats: DriveStats;
}
