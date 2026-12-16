'use client';

export function AppShell({ children }: { children: React.ReactNode; userName?: string; userEmail?: string; search?: React.ReactNode }) {
  return <main className="flex-1 px-6 py-8">{children}</main>;
}
