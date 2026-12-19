/**
 * CloudWatch Embedded Metric Format: a JSON log line that CloudWatch turns into
 * custom metrics automatically. No extra API calls, no extra permissions.
 */
export function emitMetrics(operation: string, values: Record<string, number>) {
  console.log(
    JSON.stringify({
      _aws: {
        Timestamp: Date.now(),
        CloudWatchMetrics: [
          {
            Namespace: 'WarmthGrid',
            Dimensions: [['Operation']],
            Metrics: Object.keys(values).map((Name) => ({ Name, Unit: 'Count' })),
          },
        ],
      },
      Operation: operation,
      ...values,
    }),
  );
}

export function logJson(level: 'info' | 'warn' | 'error', msg: string, extra: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ level, msg, ...extra }));
}
