import { DRIVE_ID } from './config';
import type { Scope } from './types';

/**
 * Single-table design. Everything for one drive shares one partition key,
 * so a single Query loads the whole board.
 *
 *   PK = DRIVE#demo        SK = POINT#p1 | STOCK#p1#blanket | SHELTER#s1 | NEED#s1#blanket | TASK#t1
 *   PK = DRIVE#demo#LOG    SK = <iso time>#<random>                      (audit trail)
 *   PK = IDEM#<user>#<key> SK = IDEM                                     (idempotency records, TTL 24h)
 */
export const driveScope = (): Scope => ({ pk: `DRIVE#${DRIVE_ID}`, logPk: `DRIVE#${DRIVE_ID}#LOG` });

export const sk = {
  point: (id: string) => `POINT#${id}`,
  stock: (pointId: string, item: string) => `STOCK#${pointId}#${item}`,
  shelter: (id: string) => `SHELTER#${id}`,
  need: (shelterId: string, item: string) => `NEED#${shelterId}#${item}`,
  task: (id: string) => `TASK#${id}`,
  /** Drive-level counters, e.g. how many double claims were blocked. */
  stats: () => 'STATS',
};

export const idemPk = (userSub: string, key: string) => `IDEM#${userSub}#${key}`;
