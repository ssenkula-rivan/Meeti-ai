import Link from 'next/link';
import type { Metadata } from 'next';
import { LogoMark } from '@/components/logo';

export const metadata: Metadata = {
  title: 'About',
  description: 'About Meeti and Cranictech, the company behind it.',
  alternates: { canonical: '/about' },
  openGraph: { title: 'About Meeti', description: 'About Meeti and Cranictech.', url: '/about' },
};

export default function About() {
  return (
    <div className="min-h-screen bg-white text-gray-900">
      <header className="border-b">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-5 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2 text-2xl font-bold"><LogoMark className="h-8 w-8" />Meeti</Link>
          <nav className="flex gap-4 text-sm text-gray-600">
            <Link href="/pricing" className="hover:text-gray-900">Pricing</Link>
            <Link href="/privacy" className="hover:text-gray-900">Privacy</Link>
          </nav>
        </div>
      </header>
      <main className="max-w-3xl mx-auto px-4 sm:px-6 py-12">
        <h1 className="text-3xl font-bold mb-6">About Meeti</h1>
        <div className="mb-6 rounded-lg border border-violet-200 bg-violet-50 px-4 py-3 text-sm text-violet-900">
          Meeti is in public beta and free to use. Paid plans are planned and are not
          purchasable yet.
        </div>
        <div className="space-y-5 leading-relaxed text-gray-800">
          <p>
            Meeti turns meetings into clear, actionable notes. Record a meeting, and
            Meeti produces a transcript, summary, decisions and action items &mdash;
            so nothing said in the room gets lost.
          </p>
          <p>
            Meeti runs on iPhone, Android and the web, and works in several languages. It
            is built for teams and individuals who want reliable meeting records without
            spending time writing them up.
          </p>
          <p>
            Meeti is operated by <strong>Cranictech</strong>, of Nasser Road, Printer&apos;s
            Miracle Centre, Uganda. For questions, contact{' '}
            <a href="mailto:support@meeti.org.uk" className="text-primary underline">support@meeti.org.uk</a>.
          </p>
          <p>
            The platform API, data layer and background processing are engineered by{' '}
            <a href="https://github.com/ssenkula-rivan" className="text-primary underline" rel="noreferrer">
              Rivan Ssenkula
            </a>.
          </p>
          <p className="text-sm text-gray-500">
            See our <Link href="/privacy" className="underline">Privacy Policy</Link>,{' '}
            <Link href="/terms" className="underline">Terms of Service</Link> and{' '}
            <Link href="/ai-policy" className="underline">AI Policy</Link>.
          </p>
        </div>
      </main>
    </div>
  );
}
