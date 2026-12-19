import { DynamoDBClient, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  TransactWriteCommand,
  type TransactWriteCommandInput,
} from '@aws-sdk/lib-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { TABLE_NAME } from './config';
import { HttpError } from './errors';
import { idemPk } from './keys';
import type { User } from './types';

const client = new DynamoDBClient(
  process.env.DYNAMODB_ENDPOINT ? { endpoint: process.env.DYNAMODB_ENDPOINT } : {},
);

export const ddb = DynamoDBDocumentClient.from(client, {
  marshallOptions: { removeUndefinedValues: true },
});

export type TxItem = NonNullable<TransactWriteCommandInput['TransactItems']>[number];

export interface CancelReason {
  code: string;
  item?: Record<string, unknown>;
}

/** Thrown when DynamoDB rejects a transaction. reasons[i] lines up with TransactItems[i]. */
export class TxCancelledError extends Error {
  constructor(public reasons: CancelReason[]) {
    super(`Transaction cancelled: ${reasons.map((r) => r.code).join(',')}`);
  }
  conditionFailedAt(i: number) {
    return this.reasons[i]?.code === 'ConditionalCheckFailed';
  }
  get conflicted() {
    return this.reasons.some((r) => r.code === 'TransactionConflict');
  }
}

export interface Idempotency {
  /** Undefined when the client sent no Idempotency-Key: then no record is written. */
  pk?: string;
  action: string;
  /** What the caller returns on success, and what a replay returns. */
  response: unknown;
}

/**
 * Describes the expected response, plus the idempotency record to write if the client
 * sent a key. Keys are scoped per user, so two users can never collide on the same key.
 */
export function idempotencyFor(user: Pick<User, 'sub'>, key: string | undefined, action: string, response: unknown): Idempotency {
  return { pk: key ? idemPk(user.sub, key) : undefined, action, response };
}

/**
 * Runs a DynamoDB transaction. If an idempotency key is present, a record for it is
 * written INSIDE the same transaction, guarded by attribute_not_exists.
 *
 * - First attempt: state change, audit entry and idempotency record commit together.
 * - Retry with the same key: the record already exists, so DynamoDB cancels the whole
 *   transaction (nothing applied twice) and we return the stored response.
 *
 * We do not rely on DynamoDB's ClientRequestToken because it only lasts 10 minutes and
 * requires byte-identical parameters, and our parameters contain fresh timestamps.
 */
export async function transact<T>(items: TxItem[], idem?: Idempotency): Promise<{ replayed: boolean; response: T }> {
  const all = [...items];
  let idemIndex = -1;
  if (idem?.pk) {
    idemIndex = all.length;
    all.push({
      Put: {
        TableName: TABLE_NAME,
        Item: {
          PK: idem.pk,
          SK: 'IDEM',
          action: idem.action,
          response: idem.response,
          ttl: Math.floor(Date.now() / 1000) + 24 * 3600,
        },
        ConditionExpression: 'attribute_not_exists(PK)',
      },
    });
  }

  try {
    await ddb.send(new TransactWriteCommand({ TransactItems: all }));
    return { replayed: false, response: idem?.response as T };
  } catch (err) {
    if (err instanceof TransactionCanceledException || (err as Error)?.name === 'TransactionCanceledException') {
      const raw = (err as TransactionCanceledException).CancellationReasons ?? [];
      const reasons: CancelReason[] = raw.map((r) => ({
        code: r.Code ?? 'Unknown',
        item: r.Item ? unmarshall(r.Item as never) : undefined,
      }));
      if (idem?.pk && reasons[idemIndex]?.code === 'ConditionalCheckFailed') {
        const prior = await ddb.send(
          new GetCommand({ TableName: TABLE_NAME, Key: { PK: idem.pk, SK: 'IDEM' }, ConsistentRead: true }),
        );
        if (prior.Item) {
          if (prior.Item.action !== idem.action) {
            throw new HttpError(422, 'IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was already used for a different action');
          }
          return { replayed: true, response: prior.Item.response as T };
        }
      }
      throw new TxCancelledError(reasons);
    }
    throw err;
  }
}
