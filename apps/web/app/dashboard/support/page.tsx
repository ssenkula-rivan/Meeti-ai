'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Icon } from '@/components/dashboard';
import { getAuthToken } from '@/lib/api';

const SUPPORT_MAIL = 'support@meeti.org.uk';

const GUIDES = [
  {
    title: 'Record and transcribe a meeting',
    steps: ['Open My meetings and choose New meeting', 'Allow the microphone when the browser asks', 'Stop the recording, then review the generated notes'],
    href: '/dashboard/meetings',
    action: 'Go to meetings',
  },
  {
    title: 'Upload an existing recording',
    steps: ['Create a meeting without recording', 'Drag an MP3, WAV, M4A, WebM or OGG file onto the upload panel', 'The worker transcribes and summarises it'],
    href: '/dashboard/notes',
    action: 'Open recordings',
  },
  {
    title: 'Share notes with your team',
    steps: ['Open a meeting detail page', 'Choose Share, then email or Slack', 'Slack requires the integration to be connected'],
    href: '/dashboard/integrations',
    action: 'Open integrations',
  },
  {
    title: 'Find anything fast',
    steps: ['Press Command K to search meetings, notes and actions', 'Use folders and tags to group related meetings', 'Star the meetings you revisit often'],
    href: '/dashboard/search',
    action: 'Open search',
  },
];

const FAQ = [
  { q: 'Who can see my meeting notes?', a: 'Every meeting is private to your account. Nothing is shared until you use Export or Share, and shared links can be revoked from the meeting page.' },
  { q: 'How accurate are the AI notes?', a: 'Transcription confidence is shown per passage on the meeting detail page. Passages below 90 percent are marked for review so you can correct names and numbers before sharing.' },
  { q: 'What counts against my plan limits?', a: 'Transcription minutes, stored meetings and exports are metered. Current usage is always visible on the billing page.' },
  { q: 'Can I delete my data?', a: 'Deleting a meeting removes its transcript, summary, decisions and action items. Deleting your account removes everything tied to it.' },
];

export default function SupportPage() {
  const [open, setOpen] = useState<number | null>(0);
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    setSignedIn(Boolean(getAuthToken()));
  }, []);

  const subject = encodeURIComponent('Meeti support request');
  const body = encodeURIComponent(signedIn ? 'Signed in account issue:\n\nSteps to reproduce:\n\nWhat I expected:\n' : 'Signed out issue:\n\nSteps to reproduce:\n');

  return (
    <main className="flex-1 px-5 py-7 lg:px-8">
      <div className="mx-auto max-w-[1000px]">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Workspace</p>
        <h1 className="mt-2 text-[28px] font-bold tracking-tight text-foreground">Help &amp; support</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">Guides for the recording workflow, answers to the questions we get most, and the fastest way to reach a human.</p>

        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          <a
            href={`mailto:${SUPPORT_MAIL}?subject=${subject}&body=${body}`}
            className="rounded-2xl border border-border bg-card p-5 shadow-card transition hover:border-primary/40 hover:shadow-panel"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-nav-active text-primary"><Icon.Bell className="h-[18px] w-[18px]" /></span>
            <p className="mt-3 text-sm font-bold text-foreground">Email support</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{SUPPORT_MAIL} · replies within one business day</p>
          </a>
          <Link href="/security" className="rounded-2xl border border-border bg-card p-5 shadow-card transition hover:border-primary/40 hover:shadow-panel">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-nav-active text-primary"><Icon.Shield className="h-[18px] w-[18px]" /></span>
            <p className="mt-3 text-sm font-bold text-foreground">Security &amp; privacy</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">How recordings, tokens and transcripts are protected</p>
          </Link>
          <Link href="/ai-policy" className="rounded-2xl border border-border bg-card p-5 shadow-card transition hover:border-primary/40 hover:shadow-panel">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-nav-active text-primary"><Icon.Sparkles className="h-[18px] w-[18px]" /></span>
            <p className="mt-3 text-sm font-bold text-foreground">AI policy</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">What the assistant does with your meeting content</p>
          </Link>
        </div>

        <section className="mt-6 rounded-2xl border border-border bg-card p-6 shadow-card">
          <h2 className="text-[17px] font-bold text-foreground">Common workflows</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {GUIDES.map((g) => (
              <div key={g.title} className="rounded-xl border border-border p-4">
                <p className="text-sm font-semibold text-foreground">{g.title}</p>
                <ol className="mt-2 space-y-1.5">
                  {g.steps.map((s, i) => (
                    <li key={i} className="flex gap-2 text-xs leading-relaxed text-muted-foreground">
                      <span className="font-mono text-primary">{i + 1}</span>
                      <span>{s}</span>
                    </li>
                  ))}
                </ol>
                <Link href={g.href} className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline">
                  {g.action} <Icon.Arrow className="h-3.5 w-3.5" />
                </Link>
              </div>
            ))}
          </div>
        </section>

        <section className="mt-6 rounded-2xl border border-border bg-card p-6 shadow-card">
          <h2 className="text-[17px] font-bold text-foreground">Frequently asked</h2>
          <div className="mt-3 divide-y divide-border">
            {FAQ.map((item, i) => (
              <div key={item.q}>
                <button
                  onClick={() => setOpen(open === i ? null : i)}
                  className="flex w-full items-center justify-between gap-4 py-3.5 text-left"
                >
                  <span className="text-sm font-semibold text-foreground">{item.q}</span>
                  <Icon.ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition ${open === i ? 'rotate-180' : ''}`} />
                </button>
                {open === i ? <p className="pb-4 text-sm leading-relaxed text-muted-foreground">{item.a}</p> : null}
              </div>
            ))}
          </div>
        </section>

        <section className="mt-6 rounded-2xl bg-nav-active p-6">
          <h2 className="text-[15px] font-bold text-primary">Still stuck?</h2>
          <p className="mt-1.5 text-sm text-muted-foreground">
            Send the meeting title, the time it happened and what you expected. If the issue is a failed transcription or a stuck processing queue, include the browser console message.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <a
              href={`mailto:${SUPPORT_MAIL}?subject=${subject}&body=${body}`}
              className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-glow transition hover:bg-primary/90"
            >
              <Icon.Share className="h-4 w-4" /> Contact support
            </a>
            <Link href="/dashboard/settings" className="text-sm font-semibold text-primary hover:underline">Review account settings</Link>
          </div>
        </section>
      </div>
    </main>
  );
}
