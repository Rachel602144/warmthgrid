import Link from 'next/link';
import { ArrowRight, Boxes, CheckCircle2, Hand, ListChecks, MapPinned, RefreshCcw, ShieldCheck } from 'lucide-react';
import { Logo } from '@/components/ui/Logo';

const problems = [
  {
    icon: Hand,
    title: 'Two volunteers, one bundle',
    body: 'In a group chat, two people reply "I\'ll take it" a second apart. Both drive to the same pickup. One trip, and a night of warmth, is wasted.',
  },
  {
    icon: RefreshCcw,
    title: 'Needs change mid-route',
    body: 'A shelter gets a donation from elsewhere while your volunteer is already on the way. Without a live view, surplus piles up in one place while another goes short.',
  },
  {
    icon: Boxes,
    title: 'Nobody knows the real stock',
    body: 'Spreadsheets drift. Coordinators promise blankets that were already promised to someone else.',
  },
];

const facts = [
  {
    value: '~7,092',
    label: 'beds in Delhi\'s ~197 permanent night shelters, before winter tents (DUSIB Winter Action Plan 2026-27)',
    source: 'Deccan Chronicle',
    href: 'https://www.deccanchronicle.com/amp/nation/in-other-news/delhi-govt-to-install-400-extra-winter-tents-for-homeless-2005115',
  },
  {
    value: '46,724',
    label: 'homeless people counted in Delhi by the 2011 Census',
    source: 'DNA',
    href: 'https://www.dnaindia.com/delhi/report-speak-up-delhi-this-winter-govt-swings-into-action-to-provide-warmth-to-homeless-2571980/amp',
  },
  {
    value: '474',
    label: 'homeless deaths in Delhi, 15 Nov 2024 to 10 Jan 2025, per a homeless-rights forum (officials dispute how many were caused by cold)',
    source: 'IDR',
    href: 'https://idronline.org/article/urban/the-toll-of-coldwaves-on-urban-homeless-populations/',
  },
];

const steps = [
  {
    icon: ListChecks,
    title: 'Coordinator plans',
    body: 'WarmthGrid matches every shelter gap to the nearest collection point with stock, urgent shelters first, and writes down why for each run.',
  },
  {
    icon: ShieldCheck,
    title: 'Volunteers claim, exactly once',
    body: 'Each run can be claimed by one person only. If two tap at the same instant, DynamoDB lets exactly one through and tells the other immediately.',
  },
  {
    icon: MapPinned,
    title: 'Stock and needs stay true',
    body: 'Pickups, deliveries, cancellations and redirects update stock, shelter needs and the audit log in a single transaction.',
  },
];

const aws = [
  ['AWS Amplify Hosting', 'Serves this site, redeploys on every push'],
  ['Amazon Cognito', 'Sign-up, sign-in, coordinator role'],
  ['Amazon API Gateway', 'HTTP API, verifies the login token before any code runs'],
  ['AWS Lambda', 'Allocation engine and every state change'],
  ['Amazon DynamoDB', 'Conditional writes and transactions: the exactly-once guarantee'],
  ['Amazon CloudWatch', 'Structured logs, claim metrics, live dashboard'],
];

export default function Landing() {
  return (
    <div className="bg-snow">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
        <Logo />
        <nav className="flex items-center gap-2 text-sm">
          <a href="#how" className="hidden rounded-lg px-3 py-2 text-ink-soft hover:text-ink sm:inline">How it works</a>
          <a href="#aws" className="hidden rounded-lg px-3 py-2 text-ink-soft hover:text-ink sm:inline">Built on AWS</a>
          <Link href="/app/" className="rounded-lg bg-ink px-4 py-2 font-medium text-white hover:bg-[#13293e]">Open the app</Link>
        </nav>
      </header>

      <section className="mx-auto grid max-w-6xl gap-10 px-5 pb-16 pt-8 md:grid-cols-[1.15fr_0.85fr] md:pt-16">
        <div>
          <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-line bg-white px-3 py-1 text-xs font-medium text-ink-soft">
            <span className="h-1.5 w-1.5 rounded-full bg-wool" /> For volunteer groups running winter blanket drives
          </p>
          <h1 className="text-4xl font-semibold leading-[1.05] tracking-tight text-ink sm:text-6xl">
            Every blanket claimed <span className="text-wool-deep">exactly once.</span>
          </h1>
          <p className="mt-5 max-w-xl text-lg leading-relaxed text-ink-soft">
            See what every collection point holds and what every shelter still needs. Plan deliveries with a reason for each one.
            Send volunteers on runs that can never collide.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/app/" className="inline-flex items-center gap-2 rounded-xl bg-ink px-5 py-3 font-medium text-white hover:bg-[#13293e]">
              Open WarmthGrid <ArrowRight className="h-4 w-4" />
            </Link>
            <a href="#how" className="inline-flex items-center gap-2 rounded-xl border border-line bg-white px-5 py-3 font-medium text-ink hover:border-ink-soft">
              How it works
            </a>
          </div>
        </div>

        <div className="rounded-2xl border border-line bg-white p-5 shadow-[0_20px_50px_-24px_rgba(11,27,43,0.35)]">
          <p className="font-mono text-[11px] uppercase tracking-widest text-mute">Concurrency proof · real DynamoDB</p>
          <p className="mt-2 text-sm text-ink-soft">50 volunteers tap “Claim” on the same bundle at the same instant.</p>
          <div className="mt-4 grid grid-cols-10 gap-1.5" aria-hidden="true">
            {Array.from({ length: 50 }, (_, i) => (
              <span key={i} className={`aspect-square rounded-[4px] ${i === 17 ? 'bg-pine' : 'bg-frost'}`} />
            ))}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-xl bg-pine-soft p-3">
              <p className="text-2xl font-semibold text-pine">1</p>
              <p className="text-ink-soft">gets the bundle</p>
            </div>
            <div className="rounded-xl bg-frost p-3">
              <p className="text-2xl font-semibold text-ink">49</p>
              <p className="text-ink-soft">told instantly it&apos;s taken</p>
            </div>
          </div>
          <p className="mt-3 text-xs text-mute">Illustration. Run it yourself from the Proof tab in the app.</p>
        </div>
      </section>

      <section className="border-y border-line bg-white">
        <div className="mx-auto max-w-6xl px-5 pt-14">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Why this matters</h2>
          <div className="mt-6 grid gap-4 sm:grid-cols-3">
            {facts.map((f) => (
              <div key={f.label} className="rounded-2xl bg-frost p-5">
                <p className="text-3xl font-semibold tabular-nums text-ink">{f.value}</p>
                <p className="mt-1 text-sm text-ink-soft">{f.label}</p>
                <a href={f.href} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-xs text-mute underline underline-offset-2 hover:text-ink">
                  Source: {f.source}
                </a>
              </div>
            ))}
          </div>
          <p className="mt-6 max-w-3xl text-ink-soft">
            Volunteer blanket drives fill part of that gap, and they are coordinated by hand: WhatsApp groups, phone calls, spreadsheets. That breaks in three ways.
          </p>
        </div>
        <div className="mx-auto grid max-w-6xl gap-4 px-5 pb-14 pt-6 md:grid-cols-3">
          {problems.map(({ icon: Icon, title, body }) => (
            <div key={title} className="rounded-2xl border border-line p-5">
              <Icon className="h-5 w-5 text-ember" />
              <h3 className="mt-3 font-semibold">{title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-soft">{body}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="how" className="mx-auto max-w-6xl px-5 py-16">
        <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">How it works</h2>
        <div className="mt-8 grid gap-4 md:grid-cols-3">
          {steps.map(({ icon: Icon, title, body }, i) => (
            <div key={title} className="relative rounded-2xl bg-frost p-5">
              <span className="font-mono text-xs text-mute">0{i + 1}</span>
              <Icon className="mt-2 h-5 w-5 text-ink" />
              <h3 className="mt-3 font-semibold">{title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-soft">{body}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="aws" className="bg-ink text-white">
        <div className="mx-auto max-w-6xl px-5 py-16">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Built on AWS, serverless end to end</h2>
          <p className="mt-3 max-w-2xl text-white/70">
            Six services, each doing one job. The hard part, never letting two volunteers claim the same run, is solved by DynamoDB itself, not by app code hoping for the best.
          </p>
          <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {aws.map(([name, job]) => (
              <div key={name} className="rounded-xl border border-white/10 bg-white/[0.04] p-4">
                <p className="flex items-center gap-2 font-medium"><CheckCircle2 className="h-4 w-4 text-wool" /> {name}</p>
                <p className="mt-1 text-sm text-white/65">{job}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <footer className="mx-auto flex max-w-6xl flex-col gap-2 px-5 py-8 text-xs text-mute sm:flex-row sm:items-center sm:justify-between">
        <span>Built for WeMakeDevs Winter Hacks 2026. The demo drive uses sample data: the shelters and collection points are fictional.</span>
        <Link href="/app/" className="font-medium text-ink hover:underline">Open the app →</Link>
      </footer>
    </div>
  );
}
