import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Sign in to Meeti',
  description:
    'Log in to Meeti to reach your recordings, transcripts, summaries and action items.',
  robots: {
    index: false,
    follow: false,
    googleBot: { index: false, follow: false },
  },
};

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return children;
}
