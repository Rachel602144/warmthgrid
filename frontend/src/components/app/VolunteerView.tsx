'use client';

import { AlertTriangle, ArrowRight, CheckCircle2, Clock, Hand, Info, MapPin, Package, Truck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError, api, errorText } from '@/lib/api';
import { haversineKm, itemLabel, km, timeAgo } from '@/lib/format';
import type { BoardResponse, Task } from '@/lib/types';
import { Button, Card, Empty, Pill, useToast } from '@/components/ui/kit';
import { ShareRuns } from './ShareRuns';

type Action = 'claim' | 'release' | 'pickup' | 'deliver' | 'redirect';

export function VolunteerView({ data, refresh }: { data: BoardResponse; refresh: () => Promise<void> }) {
  const { board, me } = data;
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const now = useNow();

  const distance = (t: Task) => {
    const p = board.points.find((x) => x.id === t.pointId);
    const s = board.shelters.find((x) => x.id === t.shelterId);
    return p && s ? haversineKm(p, s) : undefined;
  };

  const mine = board.tasks.filter((t) => t.volunteerId === me.sub && (t.status === 'CLAIMED' || t.status === 'PICKED_UP'));
  const claimable = board.tasks.filter(
    (t) => t.status === 'OPEN' || (t.status === 'CLAIMED' && t.volunteerId !== me.sub && (t.holdExpiresAt ?? 0) < now),
  );
  const delivered = board.tasks.filter((t) => t.volunteerId === me.sub && t.status === 'DELIVERED').slice(0, 5);

  const act = async (t: Task, action: Action) => {
    setBusy(`${t.id}:${action}`);
    try {
      await api(`/tasks/${t.id}/${action}`, { method: 'POST', idempotent: true });
      const msg: Record<Action, string> = {
        claim: `It's yours. Pick up ${t.qty} ${itemLabel(t.item, t.qty)} at ${t.pointName}.`,
        release: 'Released. Someone else can take this run now.',
        pickup: `Picked up. Head to ${t.shelterName}.`,
        deliver: 'Delivered. Thank you. The shelter\'s count is updated.',
        redirect: `Redirected to ${t.redirect?.shelterName}.`,
      };
      toast('ok', msg[action]);
    } catch (err) {
      toast(err instanceof ApiError && err.status === 409 ? 'info' : 'err', errorText(err));
    } finally {
      setBusy(null);
      await refresh();
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Runs</h1>
          <p className="text-sm text-ink-soft">Claim a run, pick it up, deliver it. Only one volunteer can ever hold a run.</p>
        </div>
        <ShareRuns tasks={board.tasks} />
      </div>

      {mine.length > 0 && (
        <section aria-labelledby="mine-h" className="space-y-3">
          <h2 id="mine-h" className="font-semibold">Your active runs</h2>
          {mine.map((t) => (
            <ActiveRun key={t.id} task={t} km={distance(t)} now={now} busy={busy} act={act} holdMinutes={data.holdMinutes} />
          ))}
        </section>
      )}

      <section aria-labelledby="open-h" className="space-y-3">
        <h2 id="open-h" className="font-semibold">Open runs <span className="font-normal text-mute">({claimable.length})</span></h2>
        {claimable.length === 0 ? (
          <Empty
            icon={<Package className="h-7 w-7" />}
            title="No open runs right now"
            body={me.isCoordinator ? 'Go to the Board and press Plan deliveries to create runs.' : 'Your coordinator hasn\'t planned new runs yet. This page refreshes on its own.'}
          />
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {claimable.map((t) => {
              const d = distance(t);
              const expired = t.status === 'CLAIMED';
              return (
                <Card key={t.id} className="flex flex-col p-4">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-lg font-semibold">{t.qty} {itemLabel(t.item, t.qty)}</p>
                    {expired ? <Pill className="bg-wool-soft text-wool-deep">hold expired</Pill> : d !== undefined && <Pill className="bg-frost text-ink-soft">{km(d)}</Pill>}
                  </div>
                  <p className="mt-1 flex flex-wrap items-center gap-1 text-sm text-ink-soft">
                    <MapPin className="h-3.5 w-3.5" /> {t.pointName} <ArrowRight className="h-3.5 w-3.5" /> {t.shelterName}
                  </p>
                  <details className="mt-2 text-sm text-ink-soft">
                    <summary className="cursor-pointer text-xs font-medium text-mute">Why this run?</summary>
                    <p className="mt-1">{t.reason}</p>
                  </details>
                  <Button className="mt-4" loading={busy === `${t.id}:claim`} onClick={() => act(t, 'claim')}>
                    <Hand className="h-4 w-4" /> Claim this run
                  </Button>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {delivered.length > 0 && (
        <section aria-labelledby="done-h">
          <h2 id="done-h" className="mb-2 font-semibold">Delivered by you</h2>
          <Card className="divide-y divide-line">
            {delivered.map((t) => (
              <p key={t.id} className="flex items-center gap-2 p-3 text-sm">
                <CheckCircle2 className="h-4 w-4 text-pine" /> {t.qty} {itemLabel(t.item, t.qty)} to {t.shelterName}
                <span className="ml-auto text-xs text-mute">{timeAgo(t.updatedAt)}</span>
              </p>
            ))}
          </Card>
        </section>
      )}
    </div>
  );
}

function ActiveRun({
  task: t, km: d, now, busy, act, holdMinutes,
}: {
  task: Task; km?: number; now: number; busy: string | null; act: (t: Task, a: Action) => void; holdMinutes: number;
}) {
  const step = t.status === 'CLAIMED' ? 1 : 2;
  const minsLeft = t.holdExpiresAt ? Math.max(0, Math.ceil((t.holdExpiresAt - now) / 60000)) : holdMinutes;
  return (
    <Card className="overflow-hidden border-ink/20">
      <div className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-lg font-semibold">{t.qty} {itemLabel(t.item, t.qty)}</p>
            <p className="mt-0.5 flex flex-wrap items-center gap-1 text-sm text-ink-soft">
              {t.pointName} <ArrowRight className="h-3.5 w-3.5" /> <span className="font-medium text-ink">{t.shelterName}</span>
              {d !== undefined && <span className="text-mute">({km(d)})</span>}
            </p>
          </div>
          {t.status === 'CLAIMED' && (
            <Pill className={minsLeft <= 5 ? 'bg-ember-soft text-ember' : 'bg-frost text-ink-soft'}>
              <Clock className="h-3 w-3" /> held for {minsLeft} min
            </Pill>
          )}
        </div>

        <ol className="mt-4 grid grid-cols-3 gap-2 text-xs" aria-label="Progress">
          {['Claimed', 'Picked up', 'Delivered'].map((label, i) => (
            <li key={label} className={`rounded-lg px-2 py-1.5 text-center font-medium ${i < step ? 'bg-ink text-white' : 'bg-frost text-mute'}`}>{label}</li>
          ))}
        </ol>

        {t.flag === 'OVERSUPPLY' && (
          <div role="alert" className="mt-4 rounded-xl border border-wool/40 bg-wool-soft p-3 text-sm text-ink">
            <p className="flex items-center gap-2 font-medium"><AlertTriangle className="h-4 w-4 text-wool-deep" /> {t.shelterName} needs fewer {itemLabel(t.item)} now</p>
            {t.redirect ? (
              <>
                <p className="mt-1 text-ink-soft">{t.redirect.reason}</p>
                <Button className="mt-3 h-auto min-h-8 py-1.5 text-left" size="sm" variant="warm" loading={busy === `${t.id}:redirect`} onClick={() => act(t, 'redirect')}>
                  Take them to {t.redirect.shelterName} instead
                </Button>
              </>
            ) : (
              <p className="mt-1 text-ink-soft">No other shelter has room for this run. Deliver as planned and the shelter will hold the surplus.</p>
            )}
          </div>
        )}

        <details className="mt-3 text-sm text-ink-soft">
          <summary className="cursor-pointer text-xs font-medium text-mute"><Info className="mr-1 inline h-3 w-3" />Why this run?</summary>
          <p className="mt-1">{t.reason}</p>
        </details>
      </div>
      <div className="flex flex-wrap gap-2 border-t border-line bg-frost/50 p-3">
        {t.status === 'CLAIMED' ? (
          <>
            <Button loading={busy === `${t.id}:pickup`} onClick={() => act(t, 'pickup')}><Truck className="h-4 w-4" /> I&apos;ve picked them up</Button>
            <Button variant="ghost" loading={busy === `${t.id}:release`} onClick={() => act(t, 'release')}>Release</Button>
          </>
        ) : (
          <Button variant="warm" loading={busy === `${t.id}:deliver`} onClick={() => act(t, 'deliver')}><CheckCircle2 className="h-4 w-4" /> Delivered</Button>
        )}
      </div>
    </Card>
  );
}

function useNow(intervalMs = 15000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}
