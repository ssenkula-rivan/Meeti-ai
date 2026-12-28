'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { meetingsApi, exportsApi, type Meeting, clearAuthToken } from '@/lib/api';
import { exportFailureMessage, exportFilename, saveBlob } from '@/lib/google-sync';
import { Icon } from '@/components/dashboard';

const TYPE_LABELS: Record<string, string> = {
  business: 'Business meeting',
  team: 'Team meeting',
  client: 'Client meeting',
  interview: 'Interview',
  class: 'Class',
  research: 'Research',
  church: 'Church meeting',
  personal: 'Personal notes',
};

const PAGE_SIZE = 8;
const STAR_KEY = 'meeti.starred.meetings';

type Tab = 'all' | 'completed' | 'processing' | 'draft';
type RangeKey = 'all' | '7d' | '30d' | 'month' | 'quarter';
type SortKey = 'recent' | 'oldest' | 'longest' | 'title';

const RANGES: { key: RangeKey; label: string }[] = [
  { key: 'all', label: 'All time' },
  { key: '7d', label: 'Last 7 days' },
  { key: '30d', label: 'Last 30 days' },
  { key: 'month', label: 'This month' },
  { key: 'quarter', label: 'This quarter' },
];

const SORTS: { key: SortKey; label: string }[] = [
  { key: 'recent', label: 'Most recent' },
  { key: 'oldest', label: 'Oldest first' },
  { key: 'longest', label: 'Longest first' },
  { key: 'title', label: 'Title A–Z' },
];

function toneOf(status: Meeting['status']) {
  if (status === 'completed') return { label: 'Ready', cls: 'bg-green-100 text-green-700' };
  if (status === 'processing') return { label: 'Processing', cls: 'bg-amber-100 text-amber-700' };
  if (status === 'recording') return { label: 'Recording', cls: 'bg-purple-100 text-purple-700' };
  if (status === 'failed') return { label: 'Failed', cls: 'bg-red-100 text-red-700' };
  if (status === 'archived') return { label: 'Archived', cls: 'bg-gray-100 text-gray-700' };
  return { label: 'Draft', cls: 'bg-blue-100 text-blue-700' };
}

function dateOf(m: Meeting) {
  return new Date(m.started_at || m.created_at).getTime();
}

function dayLabel(ts: number) {
  const now = new Date();
  const d = new Date(ts);
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((startOf(now) - startOf(d)) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return null;
}

function formatDuration(seconds?: number) {
  if (!seconds) return '--';
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} min`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

function rangeBounds(key: RangeKey): [number, number] {
  const now = new Date();
  const end = now.getTime();
  if (key === '7d') return [end - 7 * 86400000, end];
  if (key === '30d') return [end - 30 * 86400000, end];
  if (key === 'month') return [new Date(now.getFullYear(), now.getMonth(), 1).getTime(), end];
  if (key === 'quarter') return [new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1).getTime(), end];
  return [0, end];
}

function rangeLabel(key: RangeKey) {
  if (key === 'all') return 'All time';
  const [from, to] = rangeBounds(key);
  const a = new Date(from);
  const b = new Date(to);
  const fmt = (d: Date, withYear: boolean) =>
    d.toLocaleDateString('en-US', withYear ? { month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' });
  return `${fmt(a, a.getFullYear() !== b.getFullYear())} – ${fmt(b, true)}`;
}

export default function MeetingsPage() {
  const router = useRouter();
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>('all');
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [range, setRange] = useState<RangeKey>('all');
  const [type, setType] = useState('all');
  const [sort, setSort] = useState<SortKey>('recent');
  const [showFilters, setShowFilters] = useState(false);
  const [grid, setGrid] = useState(false);
  const [page, setPage] = useState(1);
  const [starred, setStarred] = useState<string[]>([]);
  const [view, setView] = useState('');
  const [menu, setMenu] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [downloading, setDownloading] = useState('');

  const load = async () => {
    try {
      const res = await meetingsApi.list();
      setMeetings(res.data || []);
    } catch (err: any) {
      console.error('Failed to load meetings:', err);
      if (err?.response?.status === 401) {
        clearAuthToken();
        router.push('/login');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    setStarred(JSON.parse(window.localStorage.getItem(STAR_KEY) || '[]'));
    const param = new URLSearchParams(window.location.search).get('view') || '';
    setView(param);
    if (param === 'filters') setShowFilters(true);
    if (param === 'archived') setTab('all');
  }, []);

  useEffect(() => {
    setPage(1);
  }, [tab, query, range, type, sort, starred, view]);

  const scoped = useMemo(() => {
    if (view === 'starred') return meetings.filter((m) => starred.includes(m.id));
    if (view === 'archived') return meetings.filter((m) => m.status === 'archived');
    return meetings;
  }, [meetings, view, starred]);

  const counts = useMemo(
    () => ({
      all: scoped.length,
      completed: scoped.filter((m) => m.status === 'completed').length,
      processing: scoped.filter((m) => m.status === 'processing').length,
      draft: scoped.filter((m) => m.status === 'draft').length,
    }),
    [scoped]
  );

  const types = useMemo(() => {
    const found = new Set(scoped.map((m) => m.meeting_type).filter(Boolean) as string[]);
    Object.keys(TYPE_LABELS).forEach((t) => found.add(t));
    return Array.from(found);
  }, [scoped]);

  const filtered = useMemo(() => {
    const [from, to] = rangeBounds(range);
    const rows = scoped.filter((m) => {
      if (view !== 'archived' && tab !== 'all' && m.status !== tab) return false;
      if (type !== 'all' && (m.meeting_type || 'business') !== type) return false;
      const at = dateOf(m);
      if (range !== 'all' && (at < from || at > to)) return false;
      return true;
    });
    const sorted = [...rows];
    sorted.sort((a, b) => {
      if (sort === 'title') return a.title.localeCompare(b.title);
      if (sort === 'longest') return (b.duration_seconds || 0) - (a.duration_seconds || 0);
      if (sort === 'oldest') return dateOf(a) - dateOf(b);
      return dateOf(b) - dateOf(a);
    });
    return sorted;
  }, [scoped, tab, type, range, sort, view]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const visible = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const featured = useMemo(() => {
    const now = Date.now();
    const dated = [...scoped].sort((a, b) => dateOf(a) - dateOf(b));
    const future = dated.find((m) => dateOf(m) > now);
    if (future) return { kind: 'up' as const, m: future };
    const live = dated.find((m) => m.status === 'recording');
    if (live) return { kind: 'live' as const, m: live };
    const working = dated.find((m) => m.status === 'processing');
    if (working) return { kind: 'processing' as const, m: working };
    const last = [...dated].reverse()[0];
    return last ? { kind: 'recent' as const, m: last } : null;
  }, [scoped]);

  const weekStats = useMemo(() => {
    const from = Date.now() - 7 * 86400000;
    const rows = meetings.filter((m) => dateOf(m) >= from);
    return { count: rows.length, minutes: Math.round(rows.reduce((s, m) => s + (m.duration_seconds || 0), 0) / 60) };
  }, [meetings]);

  const runSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) {
      setSearched(false);
      await load();
      return;
    }
    try {
      setSearching(true);
      const res = await meetingsApi.search(query.trim());
      setMeetings(res.data || []);
      setSearched(true);
    } catch (err) {
      console.error('Search failed:', err);
      setNotice('Search could not reach the server.');
    } finally {
      setSearching(false);
    }
  };

  const resetSearch = async () => {
    setQuery('');
    setSearched(false);
    await load();
  };

  const toggleStar = (id: string) => {
    const next = starred.includes(id) ? starred.filter((s) => s !== id) : [...starred, id];
    setStarred(next);
    window.localStorage.setItem(STAR_KEY, JSON.stringify(next));
  };

  const exportCsv = () => {
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const rows = [
      ['Meeting', 'Date', 'Duration (min)', 'Type', 'Status'].join(','),
      ...filtered.map((m) =>
        [
          esc(m.title),
          esc(new Date(dateOf(m)).toISOString()),
          String(Math.round((m.duration_seconds || 0) / 60)),
          esc(m.meeting_type || 'business'),
          esc(m.status),
        ].join(',')
      ),
    ].join('\n');
    const url = URL.createObjectURL(new Blob([rows], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `imeet-meetings-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const setStatus = async (m: Meeting, status: string) => {
    setBusy(m.id);
    try {
      await meetingsApi.update(m.id, { status } as Partial<Meeting>);
      setMeetings((prev) => prev.map((x) => (x.id === m.id ? { ...x, status: status as Meeting['status'] } : x)));
      setMenu('');
      setNotice(status === 'archived' ? `“${m.title}” moved to Archive.` : `“${m.title}” restored.`);
    } catch {
      setNotice('Could not update that meeting. Try again.');
    } finally {
      setBusy('');
    }
  };

  const remove = async (m: Meeting) => {
    if (!window.confirm(`Delete “${m.title}”? The transcript and notes are removed permanently.`)) return;
    setBusy(m.id);
    try {
      await meetingsApi.delete(m.id);
      setMeetings((prev) => prev.filter((x) => x.id !== m.id));
      setMenu('');
      setNotice(`“${m.title}” deleted.`);
    } catch {
      setNotice('Delete failed. The meeting is still there.');
    } finally {
      setBusy('');
    }
  };

  const downloadExport = async (m: Meeting, format: 'pdf' | 'docx') => {
    setMenu('');
    setDownloading(`${m.id}:${format}`);
    try {
      const res = format === 'pdf' ? await exportsApi.downloadPDF(m.id) : await exportsApi.downloadDOCX(m.id);
      const filename = exportFilename(m.title, format);
      const saved = saveBlob(res.data, filename, format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      setNotice(saved
        ? `${format.toUpperCase()} saved to your downloads — upload it wherever you need it.`
        : 'Your browser blocked the download. Allow downloads for this site and try again.');
    } catch (err: any) {
      setNotice(exportFailureMessage(err?.response?.status));
    } finally {
      setDownloading('');
    }
  };

  const tabDefs: { key: Tab; label: string }[] = [
    { key: 'all', label: view === 'starred' ? 'Starred' : view === 'archived' ? 'Archived' : 'All meetings' },
    { key: 'completed', label: 'Ready' },
    { key: 'processing', label: 'Processing' },
    { key: 'draft', label: 'Draft' },
  ];

  const chip =
    'inline-flex items-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5 text-sm font-semibold text-foreground transition hover:bg-surface-soft';
  const field =
    'w-full rounded-xl border border-border bg-card px-3.5 py-2.5 text-sm text-foreground outline-none transition placeholder:text-muted-foreground focus:border-primary focus:ring-2 focus:ring-primary/20';

  if (loading) {
    return (
      <main className="flex flex-1 items-center justify-center py-24">
        <p className="text-sm font-medium text-muted-foreground">Loading meetings…</p>
      </main>
    );
  }

  return (
    <main className="flex-1 px-6 py-8 lg:px-8">
      <div className="mx-auto max-w-[1180px]">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-foreground">My meetings</h1>
            <p className="mt-1.5 text-sm text-muted-foreground">Every conversation. Everything you need, in one place.</p>
          </div>
          <div className="flex items-center gap-3">
            <Link href="/dashboard/meetings/new" className={chip}>
              <Icon.Link className="h-4 w-4 text-muted-foreground" /> Join with link
            </Link>
            <Link
              href="/dashboard/meetings/new"
              className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-glow transition hover:opacity-90"
            >
              <Icon.Plus className="h-4 w-4" /> New meeting
            </Link>
          </div>
        </div>

        <div className="mt-6 grid gap-4 lg:grid-cols-[1fr_320px]">
          {featured ? (
            <section className="rounded-2xl border border-border bg-nav-active p-6 shadow-card">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="rounded-md bg-primary/10 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-primary">
                      {featured.kind === 'up' ? 'Up next' : featured.kind === 'live' ? 'Recording now' : featured.kind === 'processing' ? 'Processing' : 'Most recent'}
                    </span>
                    <span className="text-xs font-semibold text-primary">
                      {featured.kind === 'up'
                        ? `In ${Math.max(1, Math.round((dateOf(featured.m) - Date.now()) / 60000))} minutes`
                        : featured.kind === 'recent'
                        ? dayLabel(dateOf(featured.m)) || new Date(dateOf(featured.m)).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
                        : 'Just now'}
                    </span>
                  </div>
                  <h2 className="mt-3 truncate text-xl font-bold text-foreground">{featured.m.title}</h2>
                  <p className="mt-1.5 text-sm text-muted-foreground">
                    {new Date(dateOf(featured.m)).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} ·{' '}
                    {new Date(dateOf(featured.m)).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} ·{' '}
                    {formatDuration(featured.m.duration_seconds)}
                  </p>
                </div>
                <Link
                  href={
                    featured.kind === 'up' || featured.kind === 'live'
                      ? `/dashboard/meetings/${featured.m.id}/record`
                      : `/dashboard/meetings/${featured.m.id}`
                  }
                  className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition hover:opacity-90"
                >
                  {featured.kind === 'recent' ? <Icon.Arrow className="h-4 w-4" /> : <Icon.Video className="h-4 w-4" />}
                  {featured.kind === 'up' ? 'Join meeting' : featured.kind === 'live' ? 'Resume recording' : featured.kind === 'processing' ? 'Check status' : 'Open notes'}
                </Link>
              </div>
            </section>
          ) : (
            <section className="rounded-2xl border border-dashed border-border bg-card p-6">
              <h2 className="text-base font-semibold text-foreground">No meetings yet</h2>
              <p className="mt-1.5 text-sm text-muted-foreground">Start a recording and Meeti turns it into notes, decisions and next steps.</p>
              <Link href="/dashboard/meetings/new" className="mt-4 inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition hover:opacity-90">
                <Icon.Plus className="h-4 w-4" /> Start your first meeting
              </Link>
            </section>
          )}

          <section className="rounded-2xl border border-border bg-card p-6 shadow-card">
            <p className="text-sm text-muted-foreground">Recorded this week</p>
            <div className="mt-1 flex items-end justify-between gap-3">
              <p className="text-3xl font-bold tracking-tight text-foreground">
                {weekStats.count} {weekStats.count === 1 ? 'meeting' : 'meetings'}
              </p>
              <Link href="/dashboard/meetings/new" className={chip}>
                <Icon.Calendar className="h-4 w-4 text-muted-foreground" /> New
              </Link>
            </div>
            <p className="mt-2 truncate text-xs text-muted-foreground">
              {weekStats.minutes > 0
                ? `${weekStats.minutes.toLocaleString()} transcription minutes this week`
                : 'Nothing recorded in the last 7 days'}
            </p>
          </section>
        </div>

        <section className="mt-6 rounded-2xl border border-border bg-card p-6 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex rounded-xl border border-border bg-surface-soft p-1">
              {tabDefs.map((t) => (
                <button
                  key={t.key}
                  onClick={() => {
                    setTab(t.key);
                    if (view === 'archived' && t.key !== 'all') setView('');
                  }}
                  className={`rounded-lg px-3.5 py-1.5 text-sm font-semibold transition ${
                    tab === t.key ? 'border border-border bg-card text-primary shadow-card' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {t.label}
                  <span className="ml-1.5 text-xs font-medium opacity-60">{counts[t.key]}</span>
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <button onClick={exportCsv} className={chip} disabled={filtered.length === 0}>
                <Icon.Download className="h-4 w-4 text-muted-foreground" /> Export
              </button>
              <button onClick={() => setGrid((g) => !g)} className={chip}>
                {grid ? <Icon.List className="h-4 w-4 text-muted-foreground" /> : <Icon.Grid3 className="h-4 w-4 text-muted-foreground" />}
                {grid ? 'List view' : 'Grid view'}
              </button>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <form onSubmit={runSearch} className="relative min-w-[260px] flex-1">
              <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground">
                <Icon.Search className="h-4 w-4" />
              </span>
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search meetings by name or transcript"
                className={`${field} pl-10 pr-20 py-2.5`}
              />
              {query ? (
                <button type="button" onClick={resetSearch} className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted-foreground hover:text-foreground">
                  Clear
                </button>
              ) : (
                <button type="submit" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground">
                  {searching ? 'Searching…' : 'Search'}
                </button>
              )}
            </form>

            <div className="relative">
              <select value={range} onChange={(e) => setRange(e.target.value as RangeKey)} className={`${chip} appearance-none pr-8`}>
                {RANGES.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.key === 'all' ? 'All time' : r.label}
                  </option>
                ))}
              </select>
              <Icon.ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            </div>

            <div className="relative">
              <select value={type} onChange={(e) => setType(e.target.value)} className={`${chip} appearance-none pr-8`}>
                <option value="all">All types</option>
                {types.map((t) => (
                  <option key={t} value={t}>
                    {TYPE_LABELS[t] || t}
                  </option>
                ))}
              </select>
              <Icon.ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            </div>

            <button onClick={() => setShowFilters((f) => !f)} className={`${chip} ${showFilters ? 'border-primary text-primary' : ''}`}>
              <Icon.Sliders className="h-4 w-4 text-muted-foreground" /> Filters
            </button>
          </div>

          {showFilters && (
            <div className="mt-3 grid gap-4 rounded-xl border border-border bg-surface-soft p-4 sm:grid-cols-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Sort by</p>
                <div className="mt-2 space-y-1.5">
                  {SORTS.map((s) => (
                    <label key={s.key} className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                      <input type="radio" name="sort" checked={sort === s.key} onChange={() => setSort(s.key)} className="h-3.5 w-3.5 accent-[hsl(var(--primary))]" />
                      {s.label}
                    </label>
                  ))}
                </div>
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Show</p>
                <div className="mt-2 space-y-1.5 text-sm text-foreground">
                  <label className="flex cursor-pointer items-center gap-2">
                    <input type="checkbox" checked={tab === 'completed'} onChange={() => setTab(tab === 'completed' ? 'all' : 'completed')} className="h-3.5 w-3.5 rounded accent-[hsl(var(--primary))]" />
                    Ready only
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input type="checkbox" checked={view === 'starred'} onChange={() => setView(view === 'starred' ? '' : 'starred')} className="h-3.5 w-3.5 rounded accent-[hsl(var(--primary))]" />
                    Starred only
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input type="checkbox" checked={view === 'archived'} onChange={() => setView(view === 'archived' ? '' : 'archived')} className="h-3.5 w-3.5 rounded accent-[hsl(var(--primary))]" />
                    Archived only
                  </label>
                </div>
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Range</p>
                <p className="mt-2 text-sm text-foreground">{rangeLabel(range)}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {filtered.length} of {meetings.length} meetings match
                </p>
                <button
                  onClick={() => {
                    setRange('all');
                    setType('all');
                    setTab('all');
                    setSort('recent');
                    setView('');
                  }}
                  className="mt-2 text-xs font-semibold text-primary hover:opacity-80"
                >
                  Reset filters
                </button>
              </div>
            </div>
          )}

          {notice && (
            <p className="mt-3 flex items-center gap-2 rounded-lg bg-accent px-3 py-2 text-xs font-medium text-accent-foreground">
              <Icon.Check className="h-4 w-4" /> {notice}
            </p>
          )}

          {visible.length === 0 ? (
            <div className="py-16 text-center">
              <p className="text-sm text-muted-foreground">
                {searched
                  ? `No meetings found matching “${query}”.`
                  : view === 'starred'
                  ? 'Nothing starred yet. Star a meeting to keep it one click away on this device.'
                  : view === 'archived'
                  ? 'No archived meetings.'
                  : tab === 'all'
                  ? 'No meetings recorded yet.'
                  : `No ${tab} meetings yet.`}
              </p>
              {searched ? (
                <button onClick={resetSearch} className="mt-3 text-sm font-semibold text-primary hover:opacity-80">
                  Reset search
                </button>
              ) : (
                <Link href="/dashboard/meetings/new" className="mt-4 inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition hover:opacity-90">
                  <Icon.Plus className="h-4 w-4" /> Start your first meeting
                </Link>
              )}
            </div>
          ) : grid ? (
            <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {visible.map((m) => {
                const t = toneOf(m.status);
                return (
                  <div key={m.id} className="group relative rounded-xl border border-border bg-card p-4 transition hover:border-primary/40 hover:shadow-panel">
                    <div className="flex items-start gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent text-primary">
                        <Icon.Video className="h-5 w-5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <Link href={`/dashboard/meetings/${m.id}`} className="block truncate text-sm font-semibold text-foreground hover:text-primary">
                          {m.title}
                        </Link>
                        <p className="truncate text-xs text-muted-foreground">{TYPE_LABELS[m.meeting_type || 'business'] || m.meeting_type}</p>
                      </div>
                      <button onClick={() => toggleStar(m.id)} className={`shrink-0 transition ${starred.includes(m.id) ? 'text-amber-500' : 'text-muted-foreground opacity-0 group-hover:opacity-100'}`}>
                        <Icon.Star className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
                      <span>{new Date(dateOf(m)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
                      <span>{formatDuration(m.duration_seconds)}</span>
                    </div>
                    <div className="mt-3">
                      <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${t.cls}`}>{t.label}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead>
                  <tr className="bg-surface-soft text-[11px] uppercase tracking-wide text-muted-foreground">
                    <th className="rounded-l-lg px-4 py-3 font-semibold">Meeting name</th>
                    <th className="px-4 py-3 font-semibold">Date &amp; time</th>
                    <th className="px-4 py-3 font-semibold">Duration</th>
                    <th className="px-4 py-3 font-semibold">AI summary</th>
                    <th className="rounded-r-lg px-4 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {visible.map((m) => {
                    const t = toneOf(m.status);
                    const at = dateOf(m);
                    const dl = dayLabel(at);
                    return (
                      <tr key={m.id} className="group transition hover:bg-surface-soft">
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-3">
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent text-primary">
                              <Icon.Video className="h-5 w-5" />
                            </span>
                            <span className="min-w-0">
                              <Link href={`/dashboard/meetings/${m.id}`} className="block truncate font-semibold text-foreground group-hover:text-primary">
                                {m.title}
                              </Link>
                              <span className="block truncate text-xs text-muted-foreground">{TYPE_LABELS[m.meeting_type || 'business'] || m.meeting_type}</span>
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-foreground">
                          <span className="block whitespace-nowrap text-sm">
                            {dl ? `${dl} · ` : ''}
                            {new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                          </span>
                          <span className="block text-xs text-muted-foreground">{new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-muted-foreground">{formatDuration(m.duration_seconds)}</td>
                        <td className="px-4 py-3.5">
                          <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${t.cls}`}>{t.label}</span>
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              onClick={() => toggleStar(m.id)}
                              title={starred.includes(m.id) ? 'Remove star' : 'Star meeting'}
                              className={`rounded-lg p-1.5 transition hover:bg-accent ${starred.includes(m.id) ? 'text-amber-500' : 'text-muted-foreground opacity-0 group-hover:opacity-100'}`}
                            >
                              <Icon.Star className="h-4 w-4" />
                            </button>
                            <div className="relative">
                              <button
                                onClick={() => setMenu(menu === m.id ? '' : m.id)}
                                className="rounded-lg p-1.5 text-muted-foreground transition hover:bg-accent hover:text-foreground"
                              >
                                <Icon.More className="h-4 w-4" />
                              </button>
                              {menu === m.id && (
                                <>
                                  <div className="fixed inset-0 z-10" onClick={() => setMenu('')} />
                                  <div className="absolute right-0 z-20 mt-1 w-52 overflow-hidden rounded-xl border border-border bg-card py-1 shadow-panel">
                                    <Link href={`/dashboard/meetings/${m.id}`} className="block px-3.5 py-2 text-sm text-foreground hover:bg-surface-soft">
                                      Open meeting
                                    </Link>
                                    <button
                                      onClick={() => downloadExport(m, 'pdf')}
                                      disabled={downloading === `${m.id}:pdf`}
                                      className="block w-full px-3.5 py-2 text-left text-sm text-foreground hover:bg-surface-soft disabled:opacity-50"
                                    >
                                      {downloading === `${m.id}:pdf` ? 'Preparing PDF…' : 'Download PDF'}
                                    </button>
                                    <button
                                      onClick={() => downloadExport(m, 'docx')}
                                      disabled={downloading === `${m.id}:docx`}
                                      className="block w-full px-3.5 py-2 text-left text-sm text-foreground hover:bg-surface-soft disabled:opacity-50"
                                    >
                                      {downloading === `${m.id}:docx` ? 'Preparing DOCX…' : 'Download DOCX'}
                                    </button>
                                    <button
                                      onClick={() => setStatus(m, m.status === 'archived' ? 'completed' : 'archived')}
                                      disabled={busy === m.id}
                                      className="block w-full px-3.5 py-2 text-left text-sm text-foreground hover:bg-surface-soft disabled:opacity-50"
                                    >
                                      {m.status === 'archived' ? 'Restore from archive' : 'Move to archive'}
                                    </button>
                                    <button
                                      onClick={() => remove(m)}
                                      disabled={busy === m.id}
                                      className="block w-full px-3.5 py-2 text-left text-sm text-red-700 hover:bg-surface-soft disabled:opacity-50"
                                    >
                                      Delete permanently
                                    </button>
                                  </div>
                                </>
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {visible.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
              <p className="text-xs text-muted-foreground">
                Showing {visible.length} of {filtered.length} {filtered.length === 1 ? 'meeting' : 'meetings'}
                {tab !== 'all' ? ` · ${tab}` : ''}
              </p>
              {pages > 1 && (
                <div className="flex items-center gap-2">
                  <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1} className={`${chip} py-2 disabled:opacity-40`}>
                    Previous
                  </button>
                  {Array.from({ length: pages }, (_, i) => i + 1).map((p) => (
                    <button
                      key={p}
                      onClick={() => setPage(p)}
                      className={`h-9 w-9 rounded-lg text-sm font-semibold transition ${
                        p === page ? 'bg-primary text-primary-foreground' : 'border border-border bg-card text-foreground hover:bg-surface-soft'
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                  <button onClick={() => setPage((p) => Math.min(pages, p + 1))} disabled={page === pages} className={`${chip} py-2 disabled:opacity-40`}>
                    Next
                  </button>
                </div>
              )}
            </div>
          )}
        </section>

        <p className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
          <Icon.Shield className="h-4 w-4" /> Meetings and notes are private to you. Workspace admins manage sharing permissions.
        </p>
      </div>
    </main>
  );
}
