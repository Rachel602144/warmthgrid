'use client';

import { Activity, AlertTriangle, LayoutGrid, LogOut, ShieldCheck, Truck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Logo } from '@/components/ui/Logo';
import { Button, Pill } from '@/components/ui/kit';
import { ActivityView } from './ActivityView';
import { BoardView } from './BoardView';
import { ProofView } from './ProofView';
import { useBoard } from './useBoard';
import { VolunteerView } from './VolunteerView';

type Tab = 'board' | 'volunteer' | 'activity' | 'proof';

// Every tab is visible to everyone so a first-time visitor (or judge) can explore the whole product.
// Write actions are still enforced server-side: volunteers see the Board read-only.
const TABS: { id: Tab; label: string; icon: typeof LayoutGrid; coordinatorOnly?: boolean }[] = [
  { id: 'board', label: 'Board', icon: LayoutGrid },
  { id: 'volunteer', label: 'Runs', icon: Truck },
  { id: 'activity', label: 'Activity', icon: Activity },
  { id: 'proof', label: 'Proof', icon: ShieldCheck },
];

export function Shell({ signOut }: { signOut: () => void }) {
  const { data, error, loading, refresh } = useBoard();
  const isCoordinator = data?.me.isCoordinator ?? false;
  const [tab, setTab] = useState<Tab>('volunteer');

  // Coordinators land on the board, volunteers on their runs. Hash keeps the tab on reload.
  useEffect(() => {
    if (!data) return;
    const fromHash = window.location.hash.replace('#', '') as Tab;
    const allowed = TABS.filter((t) => !t.coordinatorOnly || data.me.isCoordinator).map((t) => t.id);
    setTab(allowed.includes(fromHash) ? fromHash : data.me.isCoordinator ? 'board' : 'volunteer');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.me.isCoordinator]);

  const go = (t: Tab) => {
    setTab(t);
    history.replaceState(null, '', `#${t}`);
  };
  const visible = TABS.filter((t) => !t.coordinatorOnly || isCoordinator);

  return (
    <div className="min-h-screen bg-snow">
      <header className="sticky top-0 z-30 border-b border-line bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <a href="/" aria-label="WarmthGrid home"><Logo /></a>
            <Pill className="hidden bg-wool-soft text-wool-deep sm:inline-flex">Sample drive · Delhi</Pill>
          </div>
          <div className="flex items-center gap-2">
            {data && (
              <div className="hidden text-right text-sm sm:block">
                <p className="font-medium leading-tight">{data.me.name}</p>
                <p className="text-xs text-mute">{isCoordinator ? 'Coordinator' : 'Volunteer'}</p>
              </div>
            )}
            <Button variant="ghost" size="sm" onClick={signOut} aria-label="Sign out">
              <LogOut className="h-4 w-4" /> <span className="hidden sm:inline">Sign out</span>
            </Button>
          </div>
        </div>
        <nav className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-3" aria-label="Sections">
          {visible.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => go(id)}
              aria-current={tab === id ? 'page' : undefined}
              className={`flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${
                tab === id ? 'border-wool text-ink' : 'border-transparent text-mute hover:text-ink'
              }`}
            >
              <Icon className="h-4 w-4" /> {label}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">
        {error && (
          <div role="alert" className="mb-4 flex items-start gap-3 rounded-xl border border-ember/30 bg-ember-soft px-4 py-3 text-sm text-ember">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="flex-1">
              <p className="font-medium">Couldn&apos;t load the latest data</p>
              <p>{error}</p>
            </div>
            <Button size="sm" variant="danger" onClick={() => void refresh()}>Retry</Button>
          </div>
        )}
        {loading && !data ? (
          <Skeleton />
        ) : data ? (
          <>
            <GettingStarted isCoordinator={isCoordinator} go={go} />
            {tab === 'board' && <BoardView data={data} refresh={refresh} />}
            {tab === 'volunteer' && <VolunteerView data={data} refresh={refresh} />}
            {tab === 'activity' && <ActivityView />}
            {tab === 'proof' && <ProofView />}
          </>
        ) : null}
        {data && !isCoordinator && (
          <p className="mt-10 text-center text-xs text-mute">
            Coordinators: after being added to the coordinators group, sign out and back in to refresh your role.
          </p>
        )}
      </main>
    </div>
  );
}

const GUIDE_KEY = 'warmthgrid-guide-dismissed';

/** First-visit guide. Dismissal is remembered in this browser only (best effort). */
export function GettingStarted({ isCoordinator, go }: { isCoordinator: boolean; go: (t: Tab) => void }) {
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    try {
      setHidden(localStorage.getItem(GUIDE_KEY) === '1');
    } catch {
      setHidden(false);
    }
  }, []);
  if (hidden) return null;
  const dismiss = () => {
    setHidden(true);
    try {
      localStorage.setItem(GUIDE_KEY, '1');
    } catch {
      /* storage unavailable: hide for this session only */
    }
  };
  const steps: { text: string; tab: Tab; cta: string }[] = isCoordinator
    ? [
        { text: 'Plan deliveries and create runs. Each run shows why it was chosen.', tab: 'board', cta: 'Board' },
        { text: 'Open a private window, sign up as a volunteer, and claim the same run from both windows.', tab: 'volunteer', cta: 'Runs' },
        { text: 'Lower a shelter\'s need while a run is on the way. The volunteer gets a redirect.', tab: 'board', cta: 'Board' },
        { text: 'Fire 50 simultaneous claims at real DynamoDB.', tab: 'proof', cta: 'Proof' },
      ]
    : [
        { text: 'Claim an open run. Only one volunteer can ever hold it.', tab: 'volunteer', cta: 'Runs' },
        { text: 'Tap Picked up, then Delivered, and watch that shelter\'s bar fill on the Board.', tab: 'board', cta: 'Board' },
        { text: 'Fire 50 simultaneous claims at one bundle and see exactly one win.', tab: 'proof', cta: 'Proof' },
      ];
  return (
    <section aria-label="Getting started" className="mb-6 rounded-2xl border border-wool/40 bg-wool-soft/60 p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="font-semibold">Try WarmthGrid in a minute</p>
        <Button size="sm" variant="ghost" onClick={dismiss} aria-label="Dismiss guide">Got it</Button>
      </div>
      <ol className={`mt-2 grid gap-2 sm:grid-cols-2 ${steps.length === 3 ? "lg:grid-cols-3" : "lg:grid-cols-4"}`}>
        {steps.map((s, i) => (
          <li key={i} className="flex gap-2 rounded-xl bg-white/80 p-3 text-sm">
            <span className="font-mono text-xs text-wool-deep">{i + 1}</span>
            <span className="flex-1">
              {s.text}{' '}
              <button onClick={() => go(s.tab)} className="font-medium text-ink underline decoration-wool decoration-2 underline-offset-2">
                {s.cta}
              </button>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Skeleton() {
  return (
    <div className="grid gap-4 md:grid-cols-4" aria-busy="true" aria-label="Loading">
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className={`h-28 animate-pulse rounded-2xl bg-frost ${i > 3 ? 'md:col-span-2' : ''}`} />
      ))}
    </div>
  );
}
