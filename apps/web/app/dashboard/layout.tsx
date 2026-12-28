import type { Metadata } from 'next';
import DashboardShell from '@/components/dashboard-shell';
import { AssistantLauncher, AssistantPanel, AssistantProvider } from '@/components/assistant';

export const metadata: Metadata = {
  title: {
    default: 'Dashboard',
    template: '%s | Meeti dashboard',
  },
  robots: {
    index: false,
    follow: false,
    googleBot: { index: false, follow: false },
  },
};

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <AssistantProvider>
      <DashboardShell>{children}</DashboardShell>
      <AssistantPanel />
      <AssistantLauncher />
    </AssistantProvider>
  );
}
