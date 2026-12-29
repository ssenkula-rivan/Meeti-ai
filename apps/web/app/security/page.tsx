import Link from 'next/link';
import type { Metadata } from 'next';
import { LogoMark } from '@/components/logo';

export const metadata: Metadata = {
  title: 'Security',
  description: 'How Meeti protects your meetings, recordings and account.',
  alternates: { canonical: '/security' },
  openGraph: { title: 'Meeti - Security', description: 'How Meeti protects your meetings and account.', url: '/security' },
};

export default function Security() {
  return (
    <div className="min-h-screen bg-white text-gray-900">
      <header className="border-b">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-5 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2 text-2xl font-bold"><LogoMark className="h-8 w-8" />Meeti</Link>
          <nav className="flex gap-4 text-sm text-gray-600">
            <Link href="/privacy" className="hover:text-gray-900">Privacy</Link>
            <Link href="/terms" className="hover:text-gray-900">Terms</Link>
            <Link href="/ai-policy" className="hover:text-gray-900">AI Policy</Link>
          </nav>
        </div>
      </header>
      <main className="max-w-3xl mx-auto px-4 sm:px-6 py-12">
        <h1 className="text-3xl font-bold mb-6">Security</h1>
        <div className="mb-6 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Meeti is in public beta. We describe what is actually implemented, including the
          gaps, rather than claiming protections we have not built.
        </div>
        <div className="space-y-6 leading-relaxed text-gray-800">
          <p>
            We protect your meetings with industry-standard measures across transport,
            storage and access.
          </p>
          <ul className="list-disc pl-6 space-y-2">
            <li><strong>Encryption in transit:</strong> all traffic between your device and our servers uses HTTPS/TLS (certificates issued by Let&apos;s Encrypt).</li>
            <li><strong>Storage:</strong> the application server runs on Amazon EC2 and your recordings are held on that server&apos;s attached storage volume rather than a separate object store, so there is not yet an off-box copy of a recording. Both sit behind account-level access controls. <em>Encryption of data at rest is not yet enabled</em> &mdash; we state this honestly rather than claim a protection we have not implemented.</li>
            <li><strong>Passwords:</strong> hashed with bcrypt; we never store plaintext passwords.</li>
            <li><strong>Secrets at rest:</strong> third-party credentials we hold on your behalf (Google and Slack OAuth tokens, webhook and API secrets) are encrypted in the database with AES-256-GCM using an application key. The service refuses to store such a secret if the key is missing rather than writing it in plaintext.</li>
            <li><strong>Transport hardening:</strong> the API is served behind helmet security headers and CORS is restricted to known origins. Authentication and upload endpoints are rate-limited per client.</li>
            <li><strong>Server-side request protection:</strong> any URL you ask us to fetch (for example a meeting join link) is validated against a guard that blocks internal and loopback addresses.</li>
            <li><strong>Session security:</strong> access uses signed tokens (JWT) with a 7-day expiry rather than exposing your credentials. We plan to move to short-lived access tokens with refresh-token rotation and revocation; until then we do not describe the current 7-day token as &quot;short-lived&quot;.</li>
            <li><strong>Least-privilege AI processing:</strong> audio and text are sent to OpenAI only to transcribe and summarise, and are not used to train models.</li>
            <li><strong>Access controls:</strong> your meetings are scoped to your account; you can delete any meeting at any time.</li>
          </ul>
          <p>
            No system is perfectly secure. To report a security issue, email{' '}
            <a href="mailto:support@meeti.org.uk" className="text-primary underline">support@meeti.org.uk</a>.
          </p>
        </div>
      </main>
    </div>
  );
}
