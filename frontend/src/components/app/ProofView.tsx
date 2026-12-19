'use client';

import { Bug, ShieldCheck, Timer } from 'lucide-react';
import { useState } from 'react';
import { api, errorText } from '@/lib/api';
import type { RaceResult } from '@/lib/types';
import { Button, Card, useToast } from '@/components/ui/kit';

const ATTEMPTS = 50;

export function ProofView() {
  const toast = useToast();
  const [busy, setBusy] = useState<'safe' | 'naive' | null>(null);
  const [results, setResults] = useState<{ safe?: RaceResult; naive?: RaceResult }>({});

  const run = async (mode: 'safe' | 'naive') => {
    setBusy(mode);
    try {
      const r = await api<RaceResult>('/proof/race', { method: 'POST', body: { mode, attempts: ATTEMPTS } });
      setResults((prev) => ({ ...prev, [mode]: r }));
    } catch (err) {
      toast('err', errorText(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Concurrency proof</h1>
        <p className="max-w-3xl text-sm text-ink-soft">
          Lambda creates a throwaway bundle in its own DynamoDB partition (deleted automatically by TTL) and fires {ATTEMPTS} claims at it
          at the same instant, against real DynamoDB. Compare WarmthGrid&apos;s conditional write with the read-then-write pattern most apps use.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <ProofCard
          mode="safe"
          title="WarmthGrid: conditional write"
          icon={<ShieldCheck className="h-5 w-5 text-pine" />}
          code={'ConditionExpression:\n  status = OPEN OR\n  (status = CLAIMED AND hold < now)'}
          result={results.safe}
          busy={busy === 'safe'}
          disabled={busy !== null}
          onRun={() => run('safe')}
        />
        <ProofCard
          mode="naive"
          title="Typical app: read, then write"
          icon={<Bug className="h-5 w-5 text-ember" />}
          code={'task = get(id)\nif task.status == OPEN:\n  update(id, CLAIMED)   # no condition'}
          result={results.naive}
          busy={busy === 'naive'}
          disabled={busy !== null}
          onRun={() => run('naive')}
        />
      </div>
      <p className="text-xs text-mute">Each run is recorded in the Activity log and as custom metrics on the CloudWatch dashboard.</p>
    </div>
  );
}

export function ProofCard({
  mode, title, icon, code, result, busy, disabled, onRun,
}: {
  mode: 'safe' | 'naive'; title: string; icon: React.ReactNode; code: string; result?: RaceResult;
  busy: boolean; disabled: boolean; onRun: () => void;
}) {
  const bad = result && result.toldTheyWon > 1;
  return (
    <Card className="flex flex-col p-5">
      <div className="flex items-center gap-2">{icon}<h2 className="font-semibold">{title}</h2></div>
      <pre className="mt-3 overflow-x-auto rounded-lg bg-ink p-3 font-mono text-[12px] leading-relaxed text-white/90">{code}</pre>
      <Button className="mt-4" variant={mode === 'safe' ? 'primary' : 'outline'} loading={busy} disabled={disabled} onClick={onRun}>
        Fire {ATTEMPTS} simultaneous claims
      </Button>

      {result && (
        <div className="mt-5 animate-pop">
          <div className="grid grid-cols-10 gap-1" aria-label={`${result.toldTheyWon} told they won out of ${result.attempts}`} role="img">
            {result.outcomes.map((o, i) => (
              <span
                key={i}
                title={`Racer ${i + 1}: ${o}`}
                className={`aspect-square rounded-[4px] ${o === 'won' ? (bad ? 'bg-ember' : 'bg-pine') : o === 'error' ? 'bg-ink' : 'bg-frost'}`}
              />
            ))}
          </div>
          <div className="mt-4 grid grid-cols-3 gap-2 text-center">
            <Stat value={result.toldTheyWon} label="told “it's yours”" tone={bad ? 'text-ember' : 'text-pine'} />
            <Stat value={result.rejected + result.conflicts} label="told it's taken" />
            <Stat value={`${result.durationMs} ms`} label="all claims" icon={<Timer className="mx-auto mb-0.5 h-3.5 w-3.5 text-mute" />} />
          </div>
          <p className={`mt-4 rounded-lg p-3 text-sm ${bad ? 'bg-ember-soft text-ember' : 'bg-pine-soft text-pine'}`}>
            {bad
              ? `${result.toldTheyWon} volunteers were told the bundle was theirs. The database says only ${result.actualHolder} has it. ${result.toldTheyWon - 1} people would drive to a pickup that isn't theirs.`
              : `Exactly one volunteer (${result.actualHolder}) got the bundle. The other ${result.attempts - 1} were told immediately that it was taken.`}
          </p>
        </div>
      )}
    </Card>
  );
}

function Stat({ value, label, tone = '', icon }: { value: number | string; label: string; tone?: string; icon?: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-frost p-3">
      {icon}
      <p className={`text-2xl font-semibold tabular-nums ${tone}`}>{value}</p>
      <p className="text-xs text-mute">{label}</p>
    </div>
  );
}
