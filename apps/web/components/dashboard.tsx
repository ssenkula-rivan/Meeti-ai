'use client';

import Link from 'next/link';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { actionItemsApi, authApi, clearAuthToken, type UserProfileResponse } from '@/lib/api';
import { signOutFailure } from '@/lib/sign-out';
import { useAssistant } from '@/components/assistant';
import { LogoMark } from '@/components/logo';


const ProfileContext = createContext<UserProfileResponse | null>(null);
export const ProfileProvider = ProfileContext.Provider;
export function useDashboardProfile() {
  return useContext(ProfileContext);
}

type IconProps = { className?: string };

const base = 'h-5 w-5';
export const Icon = {
  Grid: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></svg>
  ),
  Video: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="6" width="14" height="12" rx="2" /><path d="m16 10 6-3v10l-6-3z" /></svg>
  ),
  Play: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="m10 8 6 4-6 4z" /></svg>
  ),
  Check: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M9 11l3 3L22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></svg>
  ),
  Calendar: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>
  ),
  Sparkles: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l1.8 4.7L18.5 9l-4.7 1.8L12 15l-1.8-4.2L5.5 9l4.7-1.3z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></svg>
  ),
  Users: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></svg>
  ),
  Plug: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M9 2v6M15 2v6M6 8h12v3a6 6 0 0 1-12 0z" /><path d="M12 17v5" /></svg>
  ),
  Upload: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="M17 8l-5-5-5 5M12 3v12" /></svg>
  ),
  Link: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1" /><path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1" /></svg>
  ),
  Clock: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
  ),
  Search: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
  ),
  Bell: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.7 21a2 2 0 0 1-3.4 0" /></svg>
  ),
  Plus: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 5v14M5 12h14" /></svg>
  ),
  Arrow: ({ className = 'h-4 w-4' }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
  ),
  Settings: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 1 1-4 0v-.1A1.6 1.6 0 0 0 7 19.4a1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0-1.1-2.7H1a2 2 0 1 1 0-4h.1A1.6 1.6 0 0 0 2.6 7a1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 2.7-1.1V1a2 2 0 1 1 4 0v.1A1.6 1.6 0 0 0 17 2.6a1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0 1.1 2.7H23a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z" /></svg>
  ),
  Help: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2.5-3 4" /><path d="M12 17h.01" /></svg>
  ),
  Folder: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
  ),
  Tag: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M20.6 13.4 12 22l-9-9V3h10z" /><circle cx="7.5" cy="7.5" r="1.5" /></svg>
  ),
  Headphones: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 15v-3a8 8 0 0 1 16 0v3" /><rect x="2" y="14" width="5" height="7" rx="2" /><rect x="17" y="14" width="5" height="7" rx="2" /></svg>
  ),
  Mic: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v4" /></svg>
  ),
  Sun: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
  ),
  ChevronDown: ({ className = 'h-4 w-4' }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
  ),
  ChevronRight: ({ className = 'h-4 w-4' }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m9 18 6-6-6-6" /></svg>
  ),
  ChevronUpDown: ({ className = 'h-4 w-4' }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m8 10 4-4 4 4M8 14l4 4 4-4" /></svg>
  ),
  More: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="19" cy="12" r="1.7" /></svg>
  ),
  Download: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="M7 10l5 5 5-5M12 15V3" /></svg>
  ),
  Share: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4" /></svg>
  ),
  Lock: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg>
  ),
  Shield: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><path d="m9 12 2 2 4-4" /></svg>
  ),
  PlaySolid: ({ className = 'h-5 w-5' }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z" /></svg>
  ),
  ArrowUpRight: ({ className = 'h-4 w-4' }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M7 17 17 7M8 7h9v9" /></svg>
  ),
  TrendUp: ({ className = 'h-4 w-4' }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m3 17 6-6 4 4 8-8" /><path d="M15 7h6v6" /></svg>
  ),
  List: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></svg>
  ),
  Grid3: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="8" height="8" rx="1.5" /><rect x="13" y="3" width="8" height="8" rx="1.5" /><rect x="3" y="13" width="8" height="8" rx="1.5" /><rect x="13" y="13" width="8" height="8" rx="1.5" /></svg>
  ),
  Filter: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 6h16M7 12h10M10 18h4" /></svg>
  ),
  Star: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" /></svg>
  ),
  Archive: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="4" rx="1" /><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4" /></svg>
  ),
  Trash: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M10 4h4M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13M10 11v6M14 11v6" /></svg>
  ),
  Template: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18M9 9v12" /></svg>
  ),
  Sliders: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 6h10M18 6h2M4 12h2M10 12h10M4 18h8M16 18h4" /><circle cx="16" cy="6" r="2" /><circle cx="8" cy="12" r="2" /><circle cx="14" cy="18" r="2" /></svg>
  ),
  Logout: ({ className = base }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="m16 17 5-5-5-5M21 12H9" /></svg>
  ),
  Close: ({ className = 'h-4 w-4' }: IconProps) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
  ),
};

type NavEntry = {
  href: string;
  label: string;
  icon: (p: IconProps) => JSX.Element;
  exact?: boolean;
  showBadge?: boolean;
  section?: string;
};

const WORKSPACE_NAV: NavEntry[] = [
  { href: '/dashboard', label: 'Dashboard', exact: true, icon: Icon.Grid },
  { href: '/dashboard/meetings', label: 'My meetings', icon: Icon.Video },
  { href: '/dashboard/notes', label: 'Recordings', icon: Icon.Play },
  { href: '/dashboard/tasks', label: 'Action items', icon: Icon.Check, showBadge: true },
  { href: '/dashboard/calendar', label: 'Calendar', icon: Icon.Calendar },
  { href: '/dashboard/ai', label: 'AI assistant', icon: Icon.Sparkles },
];

const MANAGE_NAV: NavEntry[] = [
  { href: '/dashboard/organizations', label: 'Team members', icon: Icon.Users, section: 'Manage' },
  { href: '/dashboard/integrations', label: 'Integrations', icon: Icon.Plug, section: 'Manage' },
];

const ORGANIZATION_NAV: NavEntry[] = [
  { href: '/dashboard/search', label: 'Search', icon: Icon.Search, section: 'Organization' },
  { href: '/dashboard/meetings?view=filters', label: 'Filters', icon: Icon.Sliders, section: 'Organization' },
  { href: '/dashboard/folders', label: 'Folders', icon: Icon.Folder, section: 'Organization' },
  { href: '/dashboard/tags', label: 'Tags', icon: Icon.Tag, section: 'Organization' },
  { href: '/dashboard/meetings?view=starred', label: 'Starred', icon: Icon.Star, section: 'Organization' },
  { href: '/dashboard/meetings?view=archived', label: 'Archive', icon: Icon.Archive, section: 'Organization' },
  { href: '/dashboard/notes?view=templates', label: 'Meeting templates', icon: Icon.Template, section: 'Organization' },
];

const ALL_NAV = [...WORKSPACE_NAV, ...ORGANIZATION_NAV, ...MANAGE_NAV];

function useViewParam(): string {
  const pathname = usePathname();
  const [view, setView] = useState('');
  useEffect(() => {
    setView(new URLSearchParams(window.location.search).get('view') || '');
  }, [pathname]);
  return view;
}

function useCrumbs(): string[] {
  const pathname = usePathname();
  const view = useViewParam();

  const best = ALL_NAV
    .filter((n) => {
      const path = n.href.split('?')[0];
      return n.exact ? pathname === path : pathname === path || pathname.startsWith(path + '/');
    })
    .sort((a, b) => b.href.split('?')[0].length - a.href.split('?')[0].length)[0];

  if (!best) return ['Workspace', 'Dashboard'];

  const crumbs = ['Workspace'];
  if (best.section) crumbs.push(best.section);
  crumbs.push(view && view !== best.label.toLowerCase() ? view.charAt(0).toUpperCase() + view.slice(1) : best.label);

  const basePath = best.href.split('?')[0];
  if (basePath !== '/dashboard/meetings' || pathname === basePath) return crumbs;
  const tail = pathname.slice(basePath.length + 1).split('/')[0];
  if (!tail) return crumbs;
  if (tail === 'new') {
    crumbs.push('New meeting');
  } else {
    crumbs.push('Meeting detail');
    const sub = pathname.slice(basePath.length + 1).split('/')[1];
    if (sub === 'record') crumbs.push('Recording');
    if (sub === 'processing') crumbs.push('Processing');
  }
  return crumbs;
}

function NavItem({
  href,
  label,
  icon: IconCmp,
  active,
  badge,
}: {
  href: string;
  label: string;
  icon: (p: IconProps) => JSX.Element;
  active: boolean;
  badge?: number;
}) {
  return (
    <Link
      href={href}
      className={`group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition ${
        active
          ? 'bg-nav-active font-semibold text-primary'
          : 'font-medium text-muted-foreground hover:bg-surface-soft hover:text-foreground'
      }`}
    >
      <IconCmp className={`h-[18px] w-[18px] ${active ? 'text-primary' : 'text-muted-foreground group-hover:text-foreground'}`} />
      <span className="flex-1 truncate">{label}</span>
      {badge ? (
        <span className="inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-md bg-primary/10 px-1.5 text-[11px] font-bold text-primary">
          {badge}
        </span>
      ) : null}
    </Link>
  );
}

type WorkspaceMeta = { name: string; subtitle?: string; initial?: string };

export function Sidebar({
  userName,
  workspace,
}: {
  userName?: string;
  workspace?: WorkspaceMeta;
}) {
  const pathname = usePathname();
  const profile = useDashboardProfile();
  const [pendingItems, setPendingItems] = useState<number | undefined>(undefined);

  useEffect(() => {
    actionItemsApi
      .getUserItems('pending')
      .then((res) => setPendingItems(res.data.length))
      .catch(() => {});
  }, []);

  const view = useViewParam();
  const { openPanel } = useAssistant();

  const isActive = (href: string, exact?: boolean) => {
    const path = href.split('?')[0];
    const query = href.includes('?') ? new URLSearchParams(href.split('?')[1]).get('view') : null;
    if (query) return path === pathname && view === query;
    return exact ? pathname === path : pathname === path || pathname.startsWith(path + '/');
  };

  const fallbackName = profile?.profile?.full_name
    ? `${profile.profile.full_name.split(' ')[0]}\u2019s workspace`
    : 'Personal workspace';
  const wsName = workspace?.name || fallbackName;
  const wsInitial = (workspace?.initial || wsName).trim().charAt(0).toUpperCase();

  return (
    <aside className="sticky top-0 hidden h-screen w-[260px] shrink-0 flex-col border-r border-border bg-card px-4 py-6 lg:flex">
      <div className="flex items-center gap-2.5 px-1">
        <LogoMark className="h-9 w-9" />
        <span className="text-xl font-bold tracking-tight text-foreground">Meeti</span>
      </div>

      <button className="mt-6 flex w-full items-center gap-3 rounded-xl border border-border bg-card px-3 py-2.5 text-left transition hover:border-primary/40 hover:shadow-card">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-sm font-bold text-primary">{wsInitial}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-foreground">{wsName}</span>
          <span className="block truncate text-xs text-muted-foreground">{workspace?.subtitle || userName || 'Personal account'}</span>
        </span>
        <Icon.ChevronUpDown className="h-4 w-4 shrink-0 text-muted-foreground" />
      </button>

      <div className="mt-6 flex-1 space-y-6 overflow-y-auto pb-2">
        <nav className="space-y-0.5">
          <p className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Workspace</p>
          {WORKSPACE_NAV.map((item) => (
            <NavItem key={item.href} {...item} badge={item.showBadge ? pendingItems : undefined} active={isActive(item.href, item.exact)} />
          ))}
        </nav>
        <nav className="space-y-0.5">
          <p className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Organization</p>
          {ORGANIZATION_NAV.map((item) => (
            <NavItem key={item.href} {...item} active={isActive(item.href, item.exact)} />
          ))}
        </nav>
        <nav className="space-y-0.5">
          <p className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Manage</p>
          {MANAGE_NAV.map((item) => (
            <NavItem key={item.href} {...item} active={isActive(item.href, item.exact)} />
          ))}
        </nav>
      </div>

      <div className="mt-4 rounded-2xl bg-accent p-4">
        <Icon.Sparkles className="h-5 w-5 text-primary" />
        <p className="mt-2.5 text-sm font-semibold text-foreground">Less notes. More focus.</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Let Meeti capture the details while you stay in the conversation.</p>
        <button type="button" onClick={() => openPanel()} className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground transition hover:opacity-90">
          Meet your AI assistant
        </button>
      </div>

      <div className="mt-4 space-y-0.5 border-t border-border pt-4">
        <NavItem href="/dashboard/settings" label="Settings" icon={Icon.Settings} active={isActive('/dashboard/settings')} />
        <NavItem href="/dashboard/support" label="Help & support" icon={Icon.Help} active={false} />
      </div>
    </aside>
  );
}

const ACCOUNT_MENU: { href: string; label: string; icon: (p: IconProps) => JSX.Element }[] = [
  { href: '/dashboard/billing', label: 'Billing & plan', icon: Icon.TrendUp },
  { href: '/dashboard/organizations', label: 'Team members', icon: Icon.Users },
  { href: '/dashboard/integrations', label: 'Integrations', icon: Icon.Plug },
  { href: '/dashboard/developer', label: 'API & webhooks', icon: Icon.Link },
  { href: '/dashboard/support', label: 'Help & support', icon: Icon.Help },
];

function AccountAvatar({
  name,
  photoUrl,
  className,
  textClass = 'text-xs',
}: {
  name?: string;
  photoUrl?: string;
  className: string;
  textClass?: string;
}) {
  const initials = (name || 'User')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase();
  return photoUrl ? (
    <img
      src={photoUrl}
      alt={name || 'Account'}
      referrerPolicy="no-referrer"
      className={`${className} rounded-full object-cover`}
    />
  ) : (
    <span className={`flex ${className} items-center justify-center rounded-full bg-primary/10 font-bold text-primary ${textClass}`}>
      {initials}
    </span>
  );
}

export function TopBar({
  userName,
  role,
  email,
  search,
  photoUrl,
}: {
  userName?: string;
  role?: string;
  email?: string;
  search?: React.ReactNode;
  photoUrl?: string;
}) {
  const crumbs = useCrumbs();
  const router = useRouter();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutNotice, setSignOutNotice] = useState('');
  const accountRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      if (!accountRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  const toggleAccountMenu = () => {
    if (menuOpen) {
      setMenuOpen(false);
      return;
    }
    setSignOutNotice('');
    setMenuOpen(true);
  };

  const finishSignOut = () => {
    clearAuthToken();
    setMenuOpen(false);
    router.replace('/login');
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    setSignOutNotice('');
    try {
      await authApi.logout();
      finishSignOut();
    } catch (error) {
      const outcome = signOutFailure(error);
      if (outcome.ended) {
        finishSignOut();
        return;
      }
      setSignOutNotice(outcome.message);
      setSigningOut(false);
    }
  };

  return (
    <header className="sticky top-0 z-20 flex min-h-[68px] items-center gap-4 border-b border-border bg-background/85 px-6 py-3 backdrop-blur">
      <nav className="hidden items-center gap-2 text-sm sm:flex">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <span key={`${c}-${i}`} className="flex items-center gap-2">
              {i > 0 && <Icon.ChevronRight className="h-3.5 w-3.5 text-muted-foreground/60" />}
              <span className={last ? 'font-semibold text-foreground' : 'text-muted-foreground'}>{c}</span>
            </span>
          );
        })}
      </nav>
      <div className="ml-auto flex items-center gap-4">
        <div className="hidden md:block">{search}</div>
        <button
          aria-label="Notifications"
          className="relative flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-surface-soft hover:text-foreground"
        >
          <Icon.Bell className="h-5 w-5" />
          <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full border-2 border-background bg-primary" />
        </button>
        <div ref={accountRef} className="relative flex items-center border-l border-border pl-2.5">
          <button
            type="button"
            onClick={toggleAccountMenu}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="Account menu"
            className={`flex items-center gap-2.5 rounded-xl px-1 py-0.5 transition sm:pr-2.5 ${
              menuOpen ? 'bg-surface-soft' : 'hover:bg-surface-soft'
            }`}
          >
            <AccountAvatar name={userName} photoUrl={photoUrl} className="h-10 w-10 shrink-0 ring-2 ring-primary/25" />
            <span className="hidden text-left sm:block">
              <span className="block text-[13px] font-semibold leading-tight text-foreground">{userName || 'Account'}</span>
              <span className="block text-[11px] leading-tight text-muted-foreground">{role || 'Workspace member'}</span>
            </span>
            <Icon.ChevronDown className={`hidden h-4 w-4 text-muted-foreground transition-transform sm:block ${menuOpen ? 'rotate-180' : ''}`} />
          </button>

          {menuOpen && (
            <div
              role="menu"
              aria-label="Account"
              className="absolute right-0 top-[calc(100%+10px)] w-[min(21rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-border bg-card shadow-panel"
            >
              <div className="flex items-start gap-3 bg-surface-soft/70 px-4 py-4">
                <AccountAvatar name={userName} photoUrl={photoUrl} className="h-11 w-11 ring-2 ring-primary/20" textClass="text-[13px]" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-foreground">{userName || 'Account'}</span>
                  {email ? <span className="mt-0.5 block truncate text-xs text-muted-foreground">{email}</span> : null}
                  {role ? (
                    <span className="mt-1.5 inline-flex items-center rounded-md bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">{role}</span>
                  ) : null}
                </span>
                <button
                  type="button"
                  aria-label="Close account menu"
                  onClick={() => setMenuOpen(false)}
                  className="-mr-1 -mt-1 rounded-lg p-1.5 text-muted-foreground transition hover:bg-card hover:text-foreground"
                >
                  <Icon.Close className="h-4 w-4" />
                </button>
              </div>

              <div className="p-2">
                <Link
                  href="/dashboard/settings"
                  role="menuitem"
                  onClick={() => setMenuOpen(false)}
                  className="flex items-center gap-3 rounded-xl bg-primary/5 px-3 py-2.5 text-sm font-semibold text-primary transition hover:bg-primary/10"
                >
                  <Icon.Settings className="h-[18px] w-[18px]" />
                  <span className="flex-1 truncate">Manage your account</span>
                  <Icon.Arrow className="h-4 w-4" />
                </Link>
              </div>

              <div className="border-t border-border p-2 pt-1">
                {ACCOUNT_MENU.map((item) => {
                  const IconCmp = item.icon;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      role="menuitem"
                      onClick={() => setMenuOpen(false)}
                      className="group flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-muted-foreground transition hover:bg-surface-soft hover:text-foreground"
                    >
                      <IconCmp className="h-[18px] w-[18px]" />
                      <span className="flex-1 truncate">{item.label}</span>
                      <Icon.ChevronRight className="h-3.5 w-3.5 opacity-0 transition group-hover:opacity-100" />
                    </Link>
                  );
                })}
              </div>

              <div className="border-t border-border p-2 pt-1">
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleSignOut}
                  disabled={signingOut}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-muted-foreground transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-60 dark:hover:bg-rose-500/10 dark:hover:text-rose-300"
                >
                  <Icon.Logout className="h-[18px] w-[18px]" />
                  <span className="flex-1 text-left">{signingOut ? 'Signing out…' : 'Sign out'}</span>
                </button>
                {signOutNotice ? (
                  <p role="alert" className="px-3 pb-1 text-xs font-medium leading-relaxed text-rose-600 dark:text-rose-300">
                    {signOutNotice}
                  </p>
                ) : null}
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

export function Sparkline({ points, className = '' }: { points: number[]; className?: string }) {
  if (points.length < 2) return null;
  const w = 96;
  const h = 32;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const step = w / (points.length - 1);
  const d = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${(i * step).toFixed(1)} ${(h - ((p - min) / span) * h).toFixed(1)}`)
    .join(' ');
  return (
    <svg className={className} width={w} height={h} viewBox={`0 0 ${w} ${h}`} fill="none" preserveAspectRatio="none">
      <path d={d} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function StatTile({
  label,
  value,
  unit,
  delta,
  tone,
  icon,
  spark,
}: {
  label: string;
  value: string | number;
  unit?: string;
  delta?: string;
  tone: 'violet' | 'green' | 'fuchsia' | 'blue';
  icon: React.ReactNode;
  spark: number[];
}) {
  const tones: Record<string, string> = {
    violet: 'bg-primary/10 text-primary',
    green: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-300',
    fuchsia: 'bg-fuchsia-50 text-fuchsia-600 dark:bg-fuchsia-500/10 dark:text-fuchsia-300',
    blue: 'bg-sky-50 text-sky-600 dark:bg-sky-500/10 dark:text-sky-300',
  };
  const sparkTone: Record<string, string> = {
    violet: 'text-primary',
    green: 'text-emerald-500',
    fuchsia: 'text-fuchsia-500',
    blue: 'text-sky-500',
  };
  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
      <div className="flex items-center gap-3">
        <span className={`flex h-9 w-9 items-center justify-center rounded-lg ${tones[tone]}`}>{icon}</span>
        <span className="text-sm font-medium text-muted-foreground">{label}</span>
      </div>
      <div className="mt-4 flex items-end justify-between gap-2">
        <div>
          <div className="flex items-baseline gap-1">
            <span className="text-3xl font-bold tracking-tight text-foreground">{value}</span>
            {unit && <span className="text-sm font-medium text-muted-foreground">{unit}</span>}
          </div>
          {delta && (
            <div className="mt-1.5 flex items-center gap-1 text-xs">
              <Icon.TrendUp className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              <span className="font-semibold text-emerald-600 dark:text-emerald-400">{delta}</span>
              <span className="text-muted-foreground">vs last month</span>
            </div>
          )}
        </div>
        <Sparkline points={spark} className={sparkTone[tone]} />
      </div>
    </div>
  );
}

export function ActivityChart({
  days,
  meetings,
  minutes,
}: {
  days: string[];
  meetings: number[];
  minutes: number[];
}) {
  const w = 720;
  const h = 220;
  const pad = 28;
  const maxM = Math.max(...meetings, 1);
  const maxMin = Math.max(...minutes, 1);
  const slot = (w - pad * 2) / meetings.length;
  const barW = Math.min(34, slot * 0.5);
  const linePts = minutes
    .map((m, i) => {
      const x = pad + slot * i + slot / 2;
      const y = h - pad - (m / maxMin) * (h - pad * 2);
      return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-56 w-full" fill="none" preserveAspectRatio="none">
      {[0, 0.25, 0.5, 0.75, 1].map((t) => (
        <g key={t}>
          <line x1={pad + 16} x2={w - pad} y1={pad + t * (h - pad * 2)} y2={pad + t * (h - pad * 2)} stroke="currentColor" className="text-border" strokeWidth="1" />
          <text x={pad} y={pad + t * (h - pad * 2) + 3} className="fill-slate-400 text-[10px]">{Math.round(maxM * (1 - t))}</text>
        </g>
      ))}
      {meetings.map((m, i) => {
        const bh = (m / maxM) * (h - pad * 2);
        const x = pad + slot * i + (slot - barW) / 2;
        const y = h - pad - bh;
        return <rect key={i} x={x} y={y} width={barW} height={Math.max(bh, 2)} rx="6" className={i === meetings.indexOf(Math.max(...meetings)) ? 'fill-primary' : 'fill-primary/30'} />;
      })}
      <path d={linePts} stroke="currentColor" className="text-fuchsia-500" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      {days.map((d, i) => (
        <text key={i} x={pad + slot * i + slot / 2} y={h - 6} textAnchor="middle" className="fill-slate-400 text-[10px]">{d}</text>
      ))}
    </svg>
  );
}

export function AvatarStack({ initials, extra }: { initials: string[]; extra?: number }) {
  const tones = ['bg-primary/10 text-primary', 'bg-sky-100 text-sky-700', 'bg-emerald-100 text-emerald-700', 'bg-amber-100 text-amber-700'];
  return (
    <div className="flex items-center -space-x-2">
      {initials.map((n, i) => (
        <span key={i} className={`flex h-7 w-7 items-center justify-center rounded-full border-2 border-card text-[10px] font-bold ${tones[i % tones.length]}`}>
          {n}
        </span>
      ))}
      {extra ? <span className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-card bg-surface-soft text-[10px] font-bold text-muted-foreground">+{extra}</span> : null}
    </div>
  );
}
