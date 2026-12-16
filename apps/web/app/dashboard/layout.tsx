import type { Metadata } from 'next';
import DashboardShell from '@/components/dashboard-shell';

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
  return <DashboardShell>{children}</DashboardShell>;
}
