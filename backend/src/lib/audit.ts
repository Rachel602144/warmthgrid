import { randomBytes } from 'node:crypto';
import { TABLE_NAME } from './config';
import type { TxItem } from './ddb';
import type { Scope, User } from './types';

/**
 * An audit entry as a transaction item. Because it is written in the SAME transaction
 * as the state change, the log can never claim something happened that did not,
 * and nothing can happen without being logged.
 */
export function auditPut(
  scope: Scope,
  user: Pick<User, 'sub' | 'name'>,
  action: string,
  message: string,
  taskId?: string,
  at = Date.now(),
): TxItem {
  const iso = new Date(at).toISOString();
  return {
    Put: {
      TableName: TABLE_NAME,
      Item: {
        PK: scope.logPk,
        SK: `${iso}#${randomBytes(4).toString('hex')}`,
        type: 'log',
        at: iso,
        actorId: user.sub,
        actorName: user.name,
        action,
        taskId,
        message,
        ...(scope.ttl ? { ttl: scope.ttl } : {}),
      },
    },
  };
}
