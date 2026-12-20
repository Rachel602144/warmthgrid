import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { TABLE_NAME } from '../lib/config';
import { ddb } from '../lib/ddb';
import { notFound } from '../lib/errors';
import { sk } from '../lib/keys';
import type { Board, LogEntry, NeedRow, Point, Scope, Shelter, StockRow, Task } from '../lib/types';

/** Reads every item in a partition, following pagination. */
export async function queryAll(pk: string, consistent = true): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const r = await ddb.send(
      new QueryCommand({
        TableName: TABLE_NAME,
        KeyConditionExpression: 'PK = :pk',
        ExpressionAttributeValues: { ':pk': pk },
        ConsistentRead: consistent,
        ExclusiveStartKey: start,
      }),
    );
    out.push(...((r.Items as Record<string, unknown>[]) ?? []));
    start = r.LastEvaluatedKey as Record<string, unknown> | undefined;
  } while (start);
  return out;
}

const strip = <T>(item: Record<string, unknown>): T => {
  const { PK, SK, type, ttl, ...rest } = item;
  void PK; void SK; void type; void ttl;
  return rest as T;
};

/** One Query loads the whole board, because every record of a drive shares one partition. */
export async function loadBoard(scope: Scope): Promise<Board> {
  const items = await queryAll(scope.pk);
  const board: Board = { points: [], shelters: [], stock: [], needs: [], tasks: [], stats: { doubleClaimsBlocked: 0 } };
  for (const it of items) {
    switch (it.type) {
      case 'point': board.points.push(strip<Point>(it)); break;
      case 'shelter': board.shelters.push(strip<Shelter>(it)); break;
      case 'stock': board.stock.push(strip<StockRow>(it)); break;
      case 'need': board.needs.push(strip<NeedRow>(it)); break;
      case 'task': board.tasks.push(strip<Task>(it)); break;
      case 'stats': board.stats = { doubleClaimsBlocked: Number(it.doubleClaimsBlocked ?? 0) }; break;
    }
  }
  board.points.sort((a, b) => a.id.localeCompare(b.id));
  board.shelters.sort((a, b) => a.id.localeCompare(b.id));
  board.tasks.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  return board;
}

export async function loadActivity(scope: Scope, limit = 40): Promise<LogEntry[]> {
  const r = await ddb.send(
    new QueryCommand({
      TableName: TABLE_NAME,
      KeyConditionExpression: 'PK = :pk',
      ExpressionAttributeValues: { ':pk': scope.logPk },
      ScanIndexForward: false,
      Limit: limit,
    }),
  );
  return ((r.Items as Record<string, unknown>[]) ?? []).map((i) => strip<LogEntry>(i));
}

export async function getTask(scope: Scope, id: string): Promise<Task> {
  const r = await ddb.send(
    new GetCommand({ TableName: TABLE_NAME, Key: { PK: scope.pk, SK: sk.task(id) }, ConsistentRead: true }),
  );
  if (!r.Item) throw notFound('Task');
  return strip<Task>(r.Item);
}

export async function getNeed(scope: Scope, shelterId: string, item: string): Promise<NeedRow> {
  const r = await ddb.send(
    new GetCommand({ TableName: TABLE_NAME, Key: { PK: scope.pk, SK: sk.need(shelterId, item) }, ConsistentRead: true }),
  );
  if (!r.Item) throw notFound('Shelter need');
  return strip<NeedRow>(r.Item);
}
