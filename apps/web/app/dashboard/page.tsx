'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  meetingsApi,
  actionItemsApi,
  billingApi,
  type Meeting,
  type ActionItem,
  type UsageSummary, clearAuthToken} from '@/lib/api';
import {
  StatTile,
  ActivityChart,
  Icon,
  useDashboardProfile,
} from '@/components/dashboard';

function sameDay(a: string | Date, b: Date) {
  const d = new Date(a);
  return d.getFullYear() === b.getFullYear() && d.getMonth() === b.getMonth() && d.getDate() === b.getDate();
}

function summaryTone(status: Meeting['status']) {
  if (status === 'completed') return { label: 'Ready', cls: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-300', icon: <Icon.Check className="h-3.5 w-3.5" /> };
  if (status === 'processing') return { label: 'Processing', cls: 'bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-300', icon: <Icon.Clock className="h-3.5 w-3.5" /> };
  if (status === 'recording') return { label: 'Recording', cls: 'bg-violet-50 text-violet-600 dark:bg-violet-500/10 dark:text-violet-300', icon: <Icon.Mic className="h-3.5 w-3.5" /> };
  if (status === 'failed') return { label: 'Failed', cls: 'bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-300', icon: <Icon.More className="h-3.5 w-3.5" /> };
  return { label: status || 'Draft', cls: 'bg-slate-100 text-slate-500 dark:bg-white/10 dark:text-slate-300', icon: <Icon.More className="h-3.5 w-3.5" /> };
}

function relativeDay(d: Date) {
  const now = new Date();
  if (sameDay(d, now)) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(d, yesterday)) return 'Yesterday';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function priorityTone(priority: string) {
  if (priority === 'high') return 'bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-300';
  if (priority === 'medium') return 'bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-300';
  return 'bg-slate-100 text-slate-500 dark:bg-white/10 dark:text-slate-300';
}

const TIME_SAVED_RATIO_PER_MINUTE = 3;

export default function DashboardPage() {
  const router = useRouter();
  const profile = useDashboardProfile();
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [actionItems, setActionItems] = useState<ActionItem[]>([]);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      const [meetingsRes, actionsRes, usageRes] = await Promise.all([
        meetingsApi.list(),
        actionItemsApi.getUserItems('pending').catch(() => ({ data: [] })),
        billingApi.getUsageSummary().catch(() => null),
      ]);
      setMeetings(Array.isArray(meetingsRes.data) ? meetingsRes.data : []);
      setActionItems(Array.isArray(actionsRes.data) ? actionsRes.data : []);
      setUsage(usageRes?.data ?? null);
    } catch (error: any) {
      console.error('Failed to load data:', error);
      if (error?.response?.status === 401) {
        clearAuthToken();
        router.push('/login');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleToggleTask = async (item: ActionItem) => {
    try {
      await actionItemsApi.updateStatus(item.id, 'completed');
      setActionItems((prev) => prev.filter((a) => a.id !== item.id));
    } catch (err) {
      console.error('Failed to mark task complete:', err);
    }
  };

  const stats = useMemo(() => {
    const now = new Date();
    const inRange = (m: Meeting, from: Date, to: Date) => {
      const t = new Date(m.created_at);
      return t >= from && t < to;
    };
    const minutesOf = (arr: Meeting[]) =>
      Math.round(arr.reduce((a, m) => a + (m.duration_seconds || 0), 0) / 60);
    const completedOf = (arr: Meeting[]) => arr.filter((m) => m.status === 'completed').length;
    const avgOf = (arr: Meeting[]) => (arr.length ? Math.round(minutesOf(arr) / arr.length) : 0);
    const pct = (cur: number, prev: number) =>
      prev > 0 ? `${cur >= prev ? '+' : ''}${(((cur - prev) / prev) * 100).toFixed(1)}%` : undefined;

    const startThis = new Date(now.getFullYear(), now.getMonth(), 1);
    const startPrev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const startNext = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const thisMonth = meetings.filter((m) => inRange(m, startThis, startNext));
    const prevMonth = meetings.filter((m) => inRange(m, startPrev, startThis));

    const totalMinutes = minutesOf(meetings);
    const completed = completedOf(meetings);
    const avgLength = avgOf(meetings);

    const deltas = {
      meetings: pct(thisMonth.length, prevMonth.length),
      minutes: pct(minutesOf(thisMonth), minutesOf(prevMonth)),
      summaries: pct(completedOf(thisMonth), completedOf(prevMonth)),
      avg: pct(avgOf(thisMonth), avgOf(prevMonth)),
    };

    const days: Date[] = [];
    for (let i = 6; i >= 0; i--) { const d = new Date(now); d.setDate(now.getDate() - i); days.push(d); }
    const labels = days.map((d) => `${d.toLocaleDateString(undefined, { weekday: 'short' })}, ${d.getDate()}`);
    const meetingsByDay = days.map((d) => meetings.filter((m) => sameDay(m.created_at, d)).length);
    const minutesByDay = days.map((d) => minutesOf(meetings.filter((m) => sameDay(m.created_at, d))));

    const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const monthLabel = `${now.toLocaleDateString(undefined, { month: 'short' })} 1 – ${lastDay}, ${now.getFullYear()}`;

    const timeSavedHrs = ((totalMinutes * TIME_SAVED_RATIO_PER_MINUTE) / 60).toFixed(1);

    return { totalMinutes, completed, avgLength, deltas, labels, meetingsByDay, minutesByDay, monthLabel, timeSavedHrs };
  }, [meetings]);

  const upNext = useMemo(() => {
    const cutoff = Date.now();
    return meetings
      .map((m) => ({ m, at: new Date(m.started_at || m.created_at).getTime() }))
      .filter((x) => x.at > cutoff)
      .sort((a, b) => a.at - b.at)[0];
  }, [meetings]);

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center py-24">
        <div className="text-sm font-medium text-muted-foreground">Loading dashboard...</div>
      </div>
    );
  }

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const firstName = (profile?.profile?.full_name || '').split(' ')[0];
  const recent = meetings.slice(0, 5);

  const planName = usage?.plan?.name;
  const usageLimit = usage?.transcriptionMinutes?.limit ?? 0;
  const usageUsed = usage?.transcriptionMinutes?.used ?? 0;
  const usagePct = usageLimit > 0 ? Math.min(100, Math.round((usageUsed / usageLimit) * 100)) : 0;
  const storageGB = usage?.limits?.storageGB ?? 0;
  const now = new Date();
  const resetsLabel = new Date(now.getFullYear(), now.getMonth() + 1, 1).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

  const inMinutes = upNext ? Math.round((upNext.at - Date.now()) / 60000) : 0;
  const whenLabel = !upNext ? '' : inMinutes <= 60 ? `In ${Math.max(inMinutes, 1)} minutes`
    : inMinutes < 1440 ? `In ${Math.round(inMinutes / 60)} hours`
    : new Date(upNext.at).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });

  return (
    <main className="flex-1 px-6 py-8">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <h1 className="flex items-center gap-2.5 text-3xl font-bold tracking-tight text-foreground">
                {greeting}{firstName ? `, ${firstName}` : ''}
                <Icon.Sun className="h-6 w-6 text-amber-400" />
              </h1>
              <p className="mt-1.5 text-sm text-muted-foreground">A little less busywork. A lot more meaningful conversations.</p>
            </div>
            <div className="flex items-center gap-3">
              <span className="hidden items-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5 text-sm font-semibold text-foreground sm:flex">
                <Icon.Calendar className="h-4 w-4 text-muted-foreground" /> {stats.monthLabel}
              </span>
              <Link href="/dashboard/meetings/new" className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-card transition hover:opacity-90">
                <Icon.Plus className="h-4 w-4" /> New meeting
              </Link>
            </div>
          </div>

          <div className="mt-7 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile label="Total meetings" value={meetings.length} delta={stats.deltas.meetings} tone="violet" icon={<Icon.Video className="h-5 w-5" />} spark={stats.meetingsByDay} />
            <StatTile label="Transcription minutes" value={stats.totalMinutes.toLocaleString()} delta={stats.deltas.minutes} tone="green" icon={<Icon.Headphones className="h-5 w-5" />} spark={stats.minutesByDay} />
            <StatTile label="AI summaries" value={stats.completed} delta={stats.deltas.summaries} tone="fuchsia" icon={<Icon.Sparkles className="h-5 w-5" />} spark={stats.meetingsByDay} />
            <StatTile label="Time saved" value={stats.timeSavedHrs} unit="hrs" delta={stats.deltas.avg} tone="blue" icon={<Icon.Clock className="h-5 w-5" />} spark={stats.minutesByDay} />
          </div>

          <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-3">
            <div className="space-y-6 xl:col-span-2">
              <section className="rounded-2xl border border-border bg-card p-6 shadow-card">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h2 className="text-lg font-semibold text-foreground">Meeting activity</h2>
                    <p className="text-sm text-muted-foreground">Your conversations, at a glance.</p>
                  </div>
                  <div className="flex rounded-lg bg-surface-soft p-0.5 text-xs font-medium">
                    <button className="rounded-md bg-card px-2.5 py-1 font-semibold text-foreground shadow-card">7 days</button>
                    <button className="px-2.5 py-1 text-muted-foreground hover:text-foreground">30 days</button>
                    <button className="px-2.5 py-1 text-muted-foreground hover:text-foreground">6 months</button>
                  </div>
                </div>
                <div className="mt-4 flex items-center gap-5 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-primary" /> Meetings</span>
                  <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-fuchsia-500" /> Minutes transcribed</span>
                  <span className="ml-auto">{meetings.length} meetings · {stats.totalMinutes.toLocaleString()} minutes this week</span>
                </div>
                <div className="mt-2">
                  <ActivityChart days={stats.labels} meetings={stats.meetingsByDay} minutes={stats.minutesByDay} />
                </div>
              </section>

              <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-card">
                <div className="flex items-center justify-between p-6 pb-4">
                  <div>
                    <h2 className="text-lg font-semibold text-foreground">Recent meetings</h2>
                    <p className="text-sm text-muted-foreground">Every conversation. Everything you need.</p>
                  </div>
                  <Link href="/dashboard/meetings" className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:opacity-80">
                    View all meetings <Icon.Arrow className="h-4 w-4" />
                  </Link>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-left text-sm">
                    <thead>
                      <tr className="bg-surface-soft text-[11px] uppercase tracking-wider text-muted-foreground">
                        <th className="px-6 py-3 font-semibold">Meeting name</th>
                        <th className="px-4 py-3 font-semibold">Date &amp; time</th>
                        <th className="px-4 py-3 font-semibold">Duration</th>
                        <th className="px-6 py-3 font-semibold">AI summary</th>
                        <th className="w-10 px-4 py-3" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {recent.length === 0 ? (
                        <tr><td colSpan={5} className="px-6 py-12 text-center text-muted-foreground">No meetings yet. Start a new meeting to generate notes.</td></tr>
                      ) : (
                        recent.map((m) => {
                          const tone = summaryTone(m.status);
                          const mins = Math.round((m.duration_seconds || 0) / 60);
                          const d = new Date(m.created_at);
                          return (
                            <tr key={m.id} className="group transition hover:bg-surface-soft/60">
                              <td className="px-6 py-4">
                                <Link href={`/dashboard/meetings/${m.id}`} className="flex items-center gap-3">
                                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Icon.Video className="h-5 w-5" /></span>
                                  <span className="min-w-0">
                                    <span className="block truncate font-semibold text-foreground group-hover:text-primary">{m.title}</span>
                                    <span className="block truncate text-xs text-muted-foreground">{m.meeting_type || 'General'}</span>
                                  </span>
                                </Link>
                              </td>
                              <td className="px-4 py-4">
                                <span className="block text-foreground">{relativeDay(d)}</span>
                                <span className="block text-xs text-muted-foreground">{d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span>
                              </td>
                              <td className="px-4 py-4 text-muted-foreground">{mins ? `${mins} min` : '--'}</td>
                              <td className="px-6 py-4">
                                <Link
                                  href={`/dashboard/meetings/${m.id}`}
                                  title={`Open ${m.title}`}
                                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition hover:ring-1 hover:ring-current ${tone.cls}`}
                                >
                                  {tone.icon}
                                  {tone.label}
                                </Link>
                              </td>
                              <td className="px-4 py-4 text-right">
                                <Link
                                  href={`/dashboard/meetings/${m.id}`}
                                  aria-label={`Open ${m.title}`}
                                  className="inline-flex rounded-md p-1 text-muted-foreground opacity-0 transition hover:bg-surface-soft hover:text-foreground group-hover:opacity-100"
                                >
                                  <Icon.More className="h-5 w-5" />
                                </Link>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-6 py-3.5 text-xs text-muted-foreground">
                  <span>Showing {recent.length} of {meetings.length} meetings</span>
                  <span className="inline-flex items-center gap-1.5"><Icon.Shield className="h-4 w-4" /> Private &amp; securely stored</span>
                </div>
              </section>

              <section className="rounded-2xl border border-border bg-card p-6 shadow-card">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-lg font-semibold text-foreground">Pending action items</h2>
                    <p className="text-sm text-muted-foreground">Tick things off as you finish them.</p>
                  </div>
                  <Link href="/dashboard/tasks" className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:opacity-80">
                    View all tasks <Icon.Arrow className="h-4 w-4" />
                  </Link>
                </div>
                <div className="mt-4 space-y-3">
                  {actionItems.length === 0 ? (
                    <p className="py-6 text-center text-sm text-muted-foreground">All tasks are up to date.</p>
                  ) : (
                    actionItems.slice(0, 5).map((item) => (
                      <div key={item.id} className="flex items-start gap-3 rounded-xl border border-border p-4">
                        <button
                          onClick={() => handleToggleTask(item)}
                          title="Mark as complete"
                          aria-label="Mark as complete"
                          className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border border-border text-transparent transition hover:border-primary hover:text-primary"
                        >
                          <Icon.Check className="h-3.5 w-3.5" />
                        </button>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-foreground">{item.task}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                            {item.assignee && <span>Assignee: <strong className="font-medium text-foreground">{item.assignee}</strong></span>}
                            {item.due_date && <span>Due: <strong className="font-medium text-foreground">{new Date(item.due_date).toLocaleDateString()}</strong></span>}
                          </div>
                        </div>
                        <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${priorityTone(item.priority)}`}>{item.priority || 'Normal'}</span>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>

            <div className="space-y-6">
              <section className="rounded-2xl border border-border bg-card p-6 shadow-card">
                <h2 className="text-base font-semibold text-foreground">Quick actions</h2>
                <div className="mt-4 grid grid-cols-2 gap-3">
                  {[
                    { href: '/dashboard/meetings/new', label: 'Start meeting', icon: <Icon.Video className="h-5 w-5" /> },
                    { href: '/dashboard/meetings/new', label: 'Schedule', icon: <Icon.Calendar className="h-5 w-5" /> },
                    { href: '/dashboard/meetings/new', label: 'Upload recording', icon: <Icon.Upload className="h-5 w-5" /> },
                    { href: '/dashboard/meetings', label: 'Join with link', icon: <Icon.Link className="h-5 w-5" /> },
                  ].map((a) => (
                    <Link key={a.label} href={a.href} className="flex flex-col gap-3 rounded-xl bg-surface-soft p-3.5 text-sm font-medium text-foreground transition hover:bg-primary/10 hover:text-primary">
                      <span className="text-primary">{a.icon}</span>
                      {a.label}
                    </Link>
                  ))}
                </div>
              </section>

              <section className="rounded-2xl border border-border bg-card p-6 shadow-card">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-foreground">Up next</h2>
                  {upNext && <span className="text-xs font-semibold text-primary">{whenLabel}</span>}
                </div>
                {upNext ? (
                  <div className="mt-4 flex items-start gap-3">
                    <span className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <span className="text-[10px] font-bold uppercase leading-none">{new Date(upNext.at).toLocaleDateString(undefined, { month: 'short' })}</span>
                      <span className="mt-0.5 text-base font-bold leading-none">{new Date(upNext.at).getDate()}</span>
                    </span>
                    <div className="min-w-0 flex-1">
                      <Link href={`/dashboard/meetings/${upNext.m.id}`} className="block truncate text-sm font-semibold text-foreground hover:text-primary">{upNext.m.title}</Link>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {new Date(upNext.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} – {new Date(upNext.at + (upNext.m.duration_seconds || 0) * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
                      </p>
                    </div>
                  </div>
                ) : (
                  <p className="mt-4 text-sm text-muted-foreground">No upcoming meetings scheduled.</p>
                )}
                <Link href="/dashboard/meetings/new" className={`mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition ${upNext ? 'bg-primary text-primary-foreground hover:opacity-90' : 'border border-border text-foreground hover:bg-surface-soft'}`}>
                  {upNext ? <><Icon.Video className="h-4 w-4" /> Join meeting</> : <><Icon.Calendar className="h-4 w-4" /> Schedule a meeting</>}
                </Link>
              </section>

              <section className="rounded-2xl border border-border bg-card p-6 shadow-card">
                <div className="flex items-center gap-2">
                  <Icon.Sparkles className="h-5 w-5 text-violet-600" />
                  <h2 className="text-base font-semibold text-foreground">Your AI, one step ahead</h2>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">The important things, without the replay.</p>
                <div className="mt-5 space-y-4">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-violet-50"><Icon.Check className="h-4 w-4 text-violet-600" /></span>
                    <div>
                      <p className="text-sm font-semibold text-foreground">{actionItems.length} action items need a follow-up</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">Keep things moving.</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-violet-50"><Icon.TrendUp className="h-4 w-4 text-violet-600" /></span>
                    <div>
                      <p className="text-sm font-semibold text-foreground">More focus. Shorter meetings.</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">Your average meeting is {stats.avgLength} minutes across {meetings.length} conversations.</p>
                    </div>
                  </div>
                </div>
                <Link href="/dashboard/ai" className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition hover:opacity-90">
                  Explore all insights <Icon.Arrow className="h-4 w-4" />
                </Link>
              </section>

              <section className="rounded-2xl border border-border bg-card p-6 shadow-card">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-foreground">Your workspace usage</h2>
                  {planName && <span className="rounded-md bg-primary/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary">{planName}</span>}
                </div>
                <div className="mt-4 space-y-3 text-sm">
                  <div>
                    <div className="flex items-center justify-between text-muted-foreground"><span>Transcription minutes</span><span className="font-semibold text-foreground">{usage ? `${usageUsed.toLocaleString()} / ${usageLimit.toLocaleString()}` : '—'}</span></div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-soft">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${usagePct}%` }} />
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-muted-foreground">
                    <span>Storage allowance</span>
                    <span className="font-semibold text-foreground">{storageGB ? `${storageGB} GB` : '—'}</span>
                  </div>
                  <div className="flex items-center justify-between text-muted-foreground">
                    <span>Resets {resetsLabel}</span>
                    <Link href="/dashboard/billing" className="inline-flex items-center gap-1 font-semibold text-primary hover:opacity-80">
                      Manage plan <Icon.ArrowUpRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>
              </section>
            </div>
          </div>
    </main>
  );
}
