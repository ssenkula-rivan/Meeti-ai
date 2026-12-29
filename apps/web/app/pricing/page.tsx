import Link from 'next/link';
import type { Metadata } from 'next';
import { LogoMark } from '@/components/logo';

export const metadata: Metadata = {
  title: 'Pricing',
  description: 'Meeti plans and pricing. Free plan available now; paid plans coming soon.',
  alternates: { canonical: '/pricing' },
  openGraph: { title: 'Meeti - Pricing', description: 'Meeti plans and pricing.', url: '/pricing' },
};

const plans = [
  {
    name: 'Free',
    slug: 'free',
    price: '$0',
    note: 'available now',
    features: [
      '60 transcription minutes / month',
      '1 GB storage',
      '10 meetings',
      '5 exports',
      'AI notes, summaries & action items',
      'PDF export',
    ],
  },
  {
    name: 'Pro',
    slug: 'pro',
    price: '$9.99',
    note: 'planned · not yet available',
    features: [
      '500 transcription minutes / month',
      '10 GB storage',
      '100 meetings',
      '50 exports',
      'Advanced AI analysis',
      'DOCX export & Google integrations',
      'Priority support',
    ],
  },
  {
    name: 'Business',
    slug: 'business',
    price: '$29.99',
    note: 'planned · not yet available',
    features: [
      '2000 transcription minutes / month',
      '100 GB storage',
      '1000 meetings',
      '500 exports',
      'Team collaboration (up to 50 members)',
      'Roles, shared workspaces and API access',
      'Priority support',
    ],
  },
];

async function checkoutEnabled(): Promise<boolean> {
  const base = process.env.NEXT_PUBLIC_API_URL || 'https://api.meeti.org.uk';
  try {
    const res = await fetch(`${base}/health`, { next: { revalidate: 3600 } });
    if (!res.ok) return false;
    const data = await res.json();
    return Boolean(data?.capabilities?.billing);
  } catch {
    return false;
  }
}

export default async function Pricing() {
  const live = await checkoutEnabled();
  return (
    <div className="min-h-screen bg-white text-gray-900">
      <header className="border-b">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2 text-2xl font-bold"><LogoMark className="h-8 w-8" />Meeti</Link>
          <Link href="/register" className="rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition hover:opacity-90">Start Free</Link>
        </div>
      </header>
      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-12">
        <h1 className="text-3xl font-bold mb-2 text-center">Pricing</h1>
        <p className="text-gray-600 text-center mb-6">Simple plans that scale with your meetings.</p>
        <div className="max-w-2xl mx-auto mb-10 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 text-center">
          {live ? (
            <>Paid plans are <strong>live</strong>. Upgrades are handled in Stripe Checkout and
            can be cancelled at any time from Settings &rarr; Billing.</>
          ) : (
            <>Paid plans are <strong>not yet available</strong>. Checkout is not active and we
            do not currently process any payment &mdash; only the Free plan can be used today.
            Pro and Business pricing below is indicative and subject to change.</>
          )}
        </div>
        <div className="grid md:grid-cols-3 gap-6">
          {plans.map((p) => (
            <div key={p.name} className="border rounded-2xl p-6 flex flex-col">
              <h2 className="text-lg font-semibold">{p.name}</h2>
              <div className="text-3xl font-bold mt-2">{p.price}</div>
              <div className="text-sm text-gray-500 mb-4">
                {p.slug === 'free' ? 'available now' : live ? 'per month, billed monthly' : p.note}
              </div>
              <ul className="space-y-2 text-sm text-gray-700 flex-1">
                {p.features.map((f) => (
                  <li key={f} className="flex gap-2"><span className="text-primary">•</span>{f}</li>
                ))}
              </ul>
              <Link
                href={p.slug === 'free' ? '/register' : live ? '/dashboard/billing' : '/register'}
                className={`mt-6 inline-flex items-center justify-center rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
                  p.slug === 'free'
                    ? 'border border-gray-300 text-gray-900 hover:bg-gray-50'
                    : 'bg-primary text-primary-foreground hover:opacity-90'
                }`}
              >
                {p.slug === 'free' ? 'Start free' : live ? `Choose ${p.name}` : `${p.name} coming soon`}
              </Link>
            </div>
          ))}
        </div>
        <p className="text-xs text-gray-400 text-center mt-8">
          {live
            ? 'Prices in USD, billed through Stripe. Cancel any time — see our '
            : 'Prices in USD. Paid billing is not currently offered — see our '}
          <Link href="/terms" className="underline">Terms of Service</Link>.
        </p>
      </main>
    </div>
  );
}
