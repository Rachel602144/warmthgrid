'use client';

import { ArrowRight, Boxes, Check, Home, Info, MapPinned, PackageOpen, RotateCcw, Sparkles, Warehouse, X } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useMemo, useState } from 'react';
import { api, errorText } from '@/lib/api';
import { STATUS, URGENCY, itemLabel, km, timeAgo } from '@/lib/format';
import { ITEMS, type BoardResponse, type ItemType, type NeedRow, type PlanPreview, type Shelter, type Task } from '@/lib/types';
import { Button, Card, Empty, Pill, useToast } from '@/components/ui/kit';
import { ShareRuns } from './ShareRuns';

// Leaflet touches `window` on import, so the map loads in the browser only.
const RunMap = dynamic(() => import('./RunMap'), {
  ssr: false,
  loading: () => <div className="h-[380px] animate-pulse rounded-2xl bg-frost" aria-label="Loading map" />,
});

export function BoardView({ data, refresh }: { data: BoardResponse; refresh: () => Promise<void> }) {
  const { board } = data;
  const canEdit = data.me.isCoordinator;
  const [item, setItem] = useState<ItemType>('blanket');
  const toast = useToast();
  const [seeding, setSeeding] = useState(false);

  const seed = async () => {
    if (board.points.length && !window.confirm('Reset the sample drive? This deletes all runs and the activity log.')) return;
    setSeeding(true);
    try {
      await api('/seed', { method: 'POST', idempotent: true });
      toast('ok', 'Sample drive loaded.');
      await refresh();
    } catch (err) {
      toast('err', errorText(err));
    } finally {
      setSeeding(false);
    }
  };

  if (!board.points.length) {
    return (
      <Empty
        icon={<PackageOpen className="h-8 w-8" />}
        title="No drive yet"
        body={canEdit
          ? 'Load the sample drive: 4 collection points and 5 shelters in Delhi. All names are fictional sample data.'
          : 'A coordinator hasn\'t loaded a drive yet. This page refreshes on its own.'}
        action={canEdit ? <Button variant="warm" loading={seeding} onClick={seed}>Load sample drive</Button> : undefined}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            Drive board {!canEdit && <Pill className="bg-frost text-ink-soft">view only</Pill>}
          </h1>
          <p className="text-sm text-ink-soft">
            Live stock and needs. Updates every few seconds.{!canEdit && ' Coordinators plan runs and edit needs here.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div role="radiogroup" aria-label="Item type" className="flex rounded-lg border border-line bg-white p-0.5">
            {ITEMS.map((it) => (
              <button
                key={it}
                role="radio"
                aria-checked={item === it}
                onClick={() => setItem(it)}
                className={`rounded-md px-3 py-1.5 text-sm font-medium capitalize ${item === it ? 'bg-ink text-white' : 'text-ink-soft hover:text-ink'}`}
              >
                {itemLabel(it)}
              </button>
            ))}
          </div>
          <ShareRuns tasks={board.tasks} />
          {canEdit && (
            <Button variant="ghost" size="sm" loading={seeding} onClick={seed} title="Reset sample drive">
              <RotateCcw className="h-4 w-4" /> <span className="hidden sm:inline">Reset</span>
            </Button>
          )}
        </div>
      </div>

      <Stats data={data} item={item} />
      {canEdit && <PlanPanel refresh={refresh} />}

      <section aria-labelledby="map-h">
        <h2 id="map-h" className="mb-3 flex items-center gap-2 font-semibold"><MapPinned className="h-4 w-4" /> Map</h2>
        <RunMap board={board} item={item} />
      </section>

      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <section aria-labelledby="shelters-h">
          <h2 id="shelters-h" className="mb-3 flex items-center gap-2 font-semibold"><Home className="h-4 w-4" /> Shelters</h2>
          <div className="space-y-3">
            {board.shelters
              .slice()
              .sort((a, b) => b.urgency - a.urgency)
              .map((s) => {
                const need = board.needs.find((n) => n.shelterId === s.id && n.item === item);
                return need ? <ShelterCard key={s.id} shelter={s} need={need} refresh={refresh} canEdit={canEdit} /> : null;
              })}
          </div>
        </section>
        <section aria-labelledby="points-h">
          <h2 id="points-h" className="mb-3 flex items-center gap-2 font-semibold"><Warehouse className="h-4 w-4" /> Collection points</h2>
          <div className="space-y-3">
            {board.points.map((p) => {
              const st = board.stock.find((s) => s.pointId === p.id && s.item === item);
              return (
                <Card key={p.id} className="flex items-center justify-between p-4">
                  <div>
                    <p className="font-medium">{p.name}</p>
                    <p className="text-xs text-mute">{p.area}</p>
                  </div>
                  <div className="text-right">
                    <p className={`text-xl font-semibold tabular-nums ${st?.available ? '' : 'text-mute'}`}>{st?.available ?? 0}</p>
                    <p className="text-xs text-mute">available{st?.reserved ? ` · ${st.reserved} reserved` : ''}</p>
                  </div>
                </Card>
              );
            })}
          </div>
        </section>
      </div>

      <TaskList tasks={board.tasks} refresh={refresh} canEdit={canEdit} />
    </div>
  );
}

function Stats({ data, item }: { data: BoardResponse; item: ItemType }) {
  const { board } = data;
  const s = useMemo(() => {
    const stock = board.stock.filter((x) => x.item === item);
    const needs = board.needs.filter((x) => x.item === item);
    return {
      available: stock.reduce((a, x) => a + x.available, 0),
      unmet: needs.reduce((a, x) => a + Math.max(0, x.open), 0),
      inflight: board.tasks.filter((t) => t.item === item && ['OPEN', 'CLAIMED', 'PICKED_UP'].includes(t.status)).reduce((a, t) => a + t.qty, 0),
      delivered: needs.reduce((a, x) => a + x.delivered, 0),
      blocked: board.stats?.doubleClaimsBlocked ?? 0,
    };
  }, [board, item]);
  const cells = [
    { label: `${itemLabel(item)[0].toUpperCase()}${itemLabel(item).slice(1)} available`, value: s.available, hint: 'not yet promised' },
    { label: 'Still unmet', value: s.unmet, hint: 'no run planned yet', tone: s.unmet ? 'text-ember' : '' },
    { label: 'In runs', value: s.inflight, hint: 'planned, claimed or on the way' },
    { label: 'Delivered', value: s.delivered, hint: 'confirmed by volunteers', tone: 'text-pine' },
    { label: 'Double claims blocked', value: s.blocked, hint: 'each one a wasted trip avoided', tone: 'text-pine' },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
      {cells.map((c) => (
        <Card key={c.label} className="p-4">
          <p className="text-xs font-medium text-mute">{c.label}</p>
          <p className={`mt-1 text-3xl font-semibold tabular-nums ${c.tone ?? ''}`}>{c.value}</p>
          <p className="text-xs text-mute">{c.hint}</p>
        </Card>
      ))}
    </div>
  );
}

function ShelterCard({ shelter, need, refresh, canEdit }: { shelter: Shelter; need: NeedRow; refresh: () => Promise<void>; canEdit: boolean }) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(String(need.requested));
  const [saving, setSaving] = useState(false);
  const total = Math.max(need.requested, need.delivered + need.inbound, 1);
  const pct = (n: number) => `${(Math.max(0, n) / total) * 100}%`;
  const surplus = need.open < 0 ? -need.open : 0;
  const u = URGENCY[shelter.urgency];

  const save = async () => {
    const requested = Number(value);
    if (!Number.isInteger(requested) || requested < 0) {
      toast('err', 'Enter a whole number, 0 or more.');
      return;
    }
    setSaving(true);
    try {
      const r = await api<{ cancelled: string[]; flagged: { redirect?: { shelterName: string } }[] }>(
        `/shelters/${shelter.id}/needs/${need.item}`,
        { method: 'PUT', body: { requested }, idempotent: true },
      );
      const parts = ['Need updated.'];
      if (r.cancelled.length) parts.push(`${r.cancelled.length} unclaimed run${r.cancelled.length > 1 ? 's' : ''} cancelled, stock returned.`);
      if (r.flagged.length) parts.push(`${r.flagged.length} volunteer${r.flagged.length > 1 ? 's' : ''} on the way asked to redirect.`);
      toast('ok', parts.join(' '));
      setEditing(false);
      await refresh();
    } catch (err) {
      toast('err', errorText(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium">{shelter.name}</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <Pill className={u.cls}>{u.label}</Pill>
            {shelter.note && <span className="text-xs text-mute">{shelter.note}</span>}
          </div>
        </div>
        {editing ? (
          <form
            className="flex items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <label className="sr-only" htmlFor={`req-${shelter.id}`}>{itemLabel(need.item)} requested</label>
            <input
              id={`req-${shelter.id}`}
              type="number"
              min={0}
              inputMode="numeric"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              className="h-8 w-20 rounded-lg border border-line px-2 text-sm tabular-nums"
              autoFocus
            />
            <Button size="sm" type="submit" loading={saving} aria-label="Save need"><Check className="h-4 w-4" /></Button>
            <Button size="sm" variant="ghost" type="button" onClick={() => { setEditing(false); setValue(String(need.requested)); }} aria-label="Cancel edit"><X className="h-4 w-4" /></Button>
          </form>
        ) : !canEdit ? (
          <div className="px-2 py-1 text-right">
            <span className="block text-xl font-semibold tabular-nums">{need.requested}</span>
            <span className="block text-xs text-mute">requested</span>
          </div>
        ) : (
          <button onClick={() => { setValue(String(need.requested)); setEditing(true); }} className="rounded-lg px-2 py-1 text-right hover:bg-frost" title="Change how many this shelter needs">
            <span className="block text-xl font-semibold tabular-nums">{need.requested}</span>
            <span className="block text-xs text-mute underline decoration-dotted">requested · edit</span>
          </button>
        )}
      </div>
      <div className="mt-3 flex h-2.5 overflow-hidden rounded-full bg-frost" role="img" aria-label={`${need.delivered} delivered, ${need.inbound} in runs, ${Math.max(0, need.open)} unmet`}>
        <div className="bg-pine" style={{ width: pct(need.delivered) }} />
        <div className="bg-wool" style={{ width: pct(need.inbound) }} />
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft">
        <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-pine" />{need.delivered} delivered</span>
        <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-wool" />{need.inbound} in runs</span>
        {surplus ? (
          <span className="font-medium text-ember">{surplus} more than needed is on the way</span>
        ) : (
          <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-line" />{need.open} unmet</span>
        )}
      </div>
    </Card>
  );
}

function PlanPanel({ refresh }: { refresh: () => Promise<void> }) {
  const toast = useToast();
  const [plan, setPlan] = useState<PlanPreview | null>(null);
  const [busy, setBusy] = useState<'preview' | 'commit' | null>(null);

  const preview = async () => {
    setBusy('preview');
    try {
      setPlan(await api<PlanPreview>('/plan/preview', { method: 'POST' }));
    } catch (err) {
      toast('err', errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const commit = async () => {
    if (!plan) return;
    setBusy('commit');
    try {
      const r = await api<{ created: string[]; skipped: { reason: string }[] }>('/plan/commit', {
        method: 'POST',
        body: { proposals: plan.proposals },
        idempotent: true,
      });
      toast(r.skipped.length ? 'info' : 'ok', `${r.created.length} run${r.created.length === 1 ? '' : 's'} created${r.skipped.length ? `, ${r.skipped.length} skipped: ${r.skipped[0].reason}` : ''}.`);
      setPlan(null);
      await refresh();
    } catch (err) {
      toast('err', errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const total = plan?.proposals.reduce((a, p) => a + p.qty, 0) ?? 0;

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-ink p-4 text-white">
        <div className="flex items-center gap-3">
          <Sparkles className="h-5 w-5 text-wool" />
          <div>
            <p className="font-semibold">Plan deliveries</p>
            <p className="text-sm text-white/70">Urgent shelters first, nearest stock first. Every run comes with its reason.</p>
          </div>
        </div>
        {!plan ? (
          <Button variant="warm" loading={busy === 'preview'} onClick={preview}>Plan deliveries</Button>
        ) : (
          <div className="flex gap-2">
            <Button variant="ghost" className="text-white/80 hover:bg-white/10 hover:text-white" onClick={() => setPlan(null)}>Discard</Button>
            <Button variant="warm" loading={busy === 'commit'} disabled={!plan.proposals.length} onClick={commit}>
              Create {plan.proposals.length} run{plan.proposals.length === 1 ? '' : 's'}
            </Button>
          </div>
        )}
      </div>
      {plan && (
        <div className="divide-y divide-line">
          {plan.proposals.length === 0 ? (
            <p className="p-4 text-sm text-ink-soft">Nothing to plan: every need is either covered or there is no matching stock.</p>
          ) : (
            <p className="bg-frost px-4 py-2 text-xs text-ink-soft">
              {plan.proposals.length} runs, {total} items. Stock is only reserved when you press Create, and DynamoDB rejects any run whose stock was taken in the meantime.
            </p>
          )}
          {plan.proposals.map((p, i) => (
            <div key={i} className="grid gap-1 p-4 sm:grid-cols-[auto_1fr] sm:gap-4">
              <span className="font-mono text-xs text-mute">#{p.priorityRank}</span>
              <div>
                <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                  {p.qty} {itemLabel(p.item, p.qty)} <span className="text-mute">·</span> {p.pointName} <ArrowRight className="h-3.5 w-3.5 text-mute" /> {p.shelterName}
                  <span className="text-xs font-normal text-mute">({km(p.distanceKm)})</span>
                </p>
                <p className="mt-1 flex gap-1.5 text-sm text-ink-soft"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-wool-deep" />{p.reason}</p>
              </div>
            </div>
          ))}
          {plan.unmet.length > 0 && (
            <div className="bg-ember-soft/60 p-4 text-sm text-ember">
              <p className="font-medium">Still short after this plan</p>
              <ul className="mt-1 list-inside list-disc">
                {plan.unmet.map((u) => <li key={u.shelterId + u.item}>{u.shelterName}: {u.qty} {itemLabel(u.item, u.qty)} (no stock left anywhere)</li>)}
              </ul>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function TaskList({ tasks, refresh, canEdit }: { tasks: Task[]; refresh: () => Promise<void>; canEdit: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const active = tasks.filter((t) => ['OPEN', 'CLAIMED', 'PICKED_UP'].includes(t.status));
  const done = tasks.filter((t) => !['OPEN', 'CLAIMED', 'PICKED_UP'].includes(t.status)).slice(0, 8);

  const cancel = async (t: Task) => {
    if (!window.confirm(`Cancel ${t.qty} ${t.item}s to ${t.shelterName}? Stock goes back to ${t.pointName}.`)) return;
    setBusy(t.id);
    try {
      await api(`/tasks/${t.id}/cancel`, { method: 'POST', idempotent: true });
      toast('ok', 'Run cancelled, stock returned.');
      await refresh();
    } catch (err) {
      toast('err', errorText(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby="runs-h">
      <h2 id="runs-h" className="mb-3 flex items-center gap-2 font-semibold"><Boxes className="h-4 w-4" /> Runs</h2>
      {!tasks.length ? (
        <Empty icon={<Boxes className="h-7 w-7" />} title="No runs yet" body={canEdit ? 'Press Plan deliveries to turn stock and needs into runs volunteers can claim.' : 'Runs appear here once a coordinator plans deliveries.'} />
      ) : (
        <Card className="divide-y divide-line">
          {[...active, ...done].map((t) => (
            <div key={t.id} className={`flex flex-wrap items-center gap-x-4 gap-y-2 p-3 text-sm ${t.status === 'CANCELLED' ? 'opacity-60' : ''}`}>
              <Pill className={STATUS[t.status].cls}>{STATUS[t.status].label}</Pill>
              <p className="min-w-0 flex-1">
                <span className="font-medium">{t.qty} {itemLabel(t.item, t.qty)}</span>{' '}
                <span className="text-ink-soft">{t.pointName} → {t.shelterName}</span>
                {t.flag && <Pill className="ml-2 bg-ember-soft text-ember">over-supplied</Pill>}
              </p>
              <span className="text-xs text-mute">{t.volunteerName ? `${t.volunteerName} · ` : ''}{timeAgo(t.updatedAt)}</span>
              {canEdit && (t.status === 'OPEN' || t.status === 'CLAIMED') && (
                <Button size="sm" variant="danger" loading={busy === t.id} onClick={() => cancel(t)}>Cancel</Button>
              )}
            </div>
          ))}
        </Card>
      )}
    </section>
  );
}
