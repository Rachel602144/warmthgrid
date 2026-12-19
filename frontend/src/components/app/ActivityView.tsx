'use client';

import { Activity, Ban, CheckCircle2, Hand, PackagePlus, RefreshCcw, ShieldCheck, Shuffle, SlidersHorizontal, Truck, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api, errorText } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import type { LogEntry } from '@/lib/types';
import { Button, Card, Empty } from '@/components/ui/kit';

const ICONS: Record<string, typeof Activity> = {
  'task.created': PackagePlus,
  'task.claimed': Hand,
  'task.released': Undo2,
  'task.picked_up': Truck,
  'task.delivered': CheckCircle2,
  'task.cancelled': Ban,
  'task.redirected': Shuffle,
  'need.updated': SlidersHorizontal,
  'drive.seeded': RefreshCcw,
  'proof.safe': ShieldCheck,
  'proof.naive': ShieldCheck,
};

export function ActivityView() {
  const [entries, setEntries] = useState<LogEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setEntries((await api<{ entries: LogEntry[] }>('/activity')).entries);
      setError(null);
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(() => document.visibilityState === 'visible' && void load(), 5000);
    return () => clearInterval(id);
  }, [load]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Activity</h1>
        <p className="text-sm text-ink-soft">
          Every change, newest first. Each entry is written in the same DynamoDB transaction as the change itself, so the log can&apos;t disagree with the data.
        </p>
      </div>
      {error && (
        <div role="alert" className="flex items-center justify-between rounded-xl border border-ember/30 bg-ember-soft px-4 py-3 text-sm text-ember">
          {error} <Button size="sm" variant="danger" onClick={() => void load()}>Retry</Button>
        </div>
      )}
      {entries === null ? (
        <div className="h-40 animate-pulse rounded-2xl bg-frost" aria-busy="true" />
      ) : entries.length === 0 ? (
        <Empty icon={<Activity className="h-7 w-7" />} title="Nothing yet" body="Actions on the board and runs will appear here." />
      ) : (
        <Card className="divide-y divide-line">
          {entries.map((e) => {
            const Icon = ICONS[e.action] ?? Activity;
            return (
              <div key={e.at + e.message} className="flex items-start gap-3 p-3 text-sm">
                <span className="mt-0.5 rounded-lg bg-frost p-1.5"><Icon className="h-4 w-4 text-ink-soft" /></span>
                <p className="flex-1">{e.message}</p>
                <time dateTime={e.at} className="shrink-0 text-xs text-mute" title={new Date(e.at).toLocaleString()}>{timeAgo(e.at)}</time>
              </div>
            );
          })}
        </Card>
      )}
    </div>
  );
}
