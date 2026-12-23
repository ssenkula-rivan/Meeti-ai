'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { authApi, billingApi, organizationsApi, type UserProfileResponse, getAuthToken, clearAuthToken} from '@/lib/api';
import { setDocumentLanguage } from '@/lib/document-language';
import { Sidebar, TopBar, Icon, ProfileProvider } from '@/components/dashboard';

const ROLE_LABEL: Record<string, string> = {
  owner: 'Workspace owner',
  admin: 'Workspace admin',
  manager: 'Workspace manager',
  member: 'Workspace member',
};

type Workspace = { name: string; subtitle?: string; initial?: string };

export default function DashboardShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [profile, setProfile] = useState<UserProfileResponse | null>(null);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [role, setRole] = useState<string | undefined>();
  const [ready, setReady] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    const token = getAuthToken();
    if (!token) {
      router.push('/login');
      return;
    }
    authApi
      .getProfile()
      .then((res) => setProfile(res.data))
      .catch((error: any) => {
        // 404 means the token still verifies but the account is gone, which would leave
        // the shell loaded around a session that can never fetch anything.
        if (error?.response?.status === 401 || error?.response?.status === 404) {
          clearAuthToken();
          router.push('/login');
        }
      })
      .finally(() => setReady(true));
  }, []);

  useEffect(() => {
    const preferred = profile?.profile?.preferred_language;
    if (!preferred) return;
    setDocumentLanguage(preferred);
  }, [profile]);

  useEffect(() => {
    const userId = profile?.user?.id;
    if (!userId) return;
    let cancelled = false;

    (async () => {
      try {
        const [orgsRes, usageRes] = await Promise.all([
          organizationsApi.list(),
          billingApi.getUsageSummary().catch(() => null),
        ]);
        const plan = usageRes?.data?.plan?.name;
        const org = orgsRes.data?.[0];
        if (!org) {
          if (!cancelled) setWorkspace({ name: 'Personal workspace', subtitle: plan ? `${plan} plan` : undefined });
          return;
        }
        const detail = await organizationsApi.get(org.id).catch(() => null);
        const members: any[] = detail?.data?.members || [];
        const mine = members.find((m) => m.user_id === userId);
        if (cancelled) return;
        const bits = [plan ? `${plan} plan` : null, members.length ? `${members.length} members` : null].filter(Boolean);
        setWorkspace({ name: org.name, subtitle: bits.join(' · ') || undefined, initial: org.name });
        if (mine?.role) setRole(ROLE_LABEL[mine.role] || mine.role);
      } catch {
        setWorkspace((w) => w ?? { name: 'Workspace', subtitle: undefined, initial: 'W' });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [profile?.user?.id]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      router.push('/dashboard/search?q=' + encodeURIComponent(searchQuery.trim()));
    }
  };

  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="text-sm font-medium text-muted-foreground">Loading...</div>
      </div>
    );
  }

  const userName = profile?.profile?.full_name || 'there';
  const searchSlot = (
    <form onSubmit={handleSearch} className="relative w-72 lg:w-80">
      <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground">
        <Icon.Search className="h-4 w-4" />
      </span>
      <input
        ref={searchRef}
        type="text"
        value={searchQuery}
        onChange={(e) => setSearchQuery(e.target.value)}
        placeholder="Search meetings, notes, or actions..."
        className="w-full rounded-full border border-transparent bg-surface-soft py-2.5 pl-10 pr-14 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary/40 focus:bg-card focus:outline-none focus:ring-2 focus:ring-primary/15"
      />
      <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md border border-border bg-card px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
        ⌘K
      </kbd>
    </form>
  );

  return (
    <ProfileProvider value={profile}>
      <div className="flex min-h-screen bg-background">
        <Sidebar userName={userName} workspace={workspace ?? undefined} />
        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar
            userName={userName}
            role={role}
            email={profile?.user?.email}
            search={searchSlot}
            photoUrl={profile?.profile?.profile_photo_url || undefined}
          />
          {children}
        </div>
      </div>
    </ProfileProvider>
  );
}
