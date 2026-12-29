import LegalLayout from '../../components/LegalLayout';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description: 'How Meeti collects, uses and protects your personal data.',
  alternates: { canonical: '/privacy' },
  openGraph: { title: 'Meeti - Privacy Policy', description: 'How Meeti collects, uses and protects your personal data.', url: '/privacy' },
};

const SUPPORT_MAIL = 'support@meeti.org.uk';

const Mail = () => (
  <a href={`mailto:${SUPPORT_MAIL}`} className="text-primary underline">{SUPPORT_MAIL}</a>
);

export default function Privacy() {
  return (
    <LegalLayout
      title="Privacy Policy"
      updated="16 December 2026"
      notice="Meeti is in public beta. This policy describes exactly what we collect and where it goes — there are no advertising or analytics trackers."
    >
      <p>
        This Privacy Policy explains how Meeti (&quot;we&quot;, &quot;us&quot;) collects,
        uses and protects your personal data when you use our web, iPhone and Android
        apps at <a href="https://meeti.org.uk" className="text-primary underline">meeti.org.uk</a>.
        It should be read with our{' '}
        <a href="/terms" className="text-primary underline">Terms of Service</a> and{' '}
        <a href="/ai-policy" className="text-primary underline">AI Policy</a>.
      </p>

      <h2 className="text-xl font-semibold pt-4">1. Who we are</h2>
      <p>
        Meeti is operated by <strong>Cranictech</strong>, of Nasser Road, Printer&apos;s
        Miracle Centre, Uganda. Data protection contact: <Mail />.
      </p>

      <h2 className="text-xl font-semibold pt-4">2. Data we collect</h2>
      <ul className="list-disc pl-6 space-y-1">
        <li><strong>Account data:</strong> your email address and password (stored only as a bcrypt hash).</li>
        <li><strong>Profile data:</strong> any details you choose to add, such as your name, country, timezone and language preferences.</li>
        <li><strong>Meeting content:</strong> audio recordings you upload or capture, and the transcripts, summaries, decisions and action items generated from them.</li>
        <li><strong>Usage metadata:</strong> meeting titles, dates, detected language and processing status.</li>
        <li><strong>Analytics:</strong> we do not use third-party analytics or advertising trackers.</li>
      </ul>

      <h2 className="text-xl font-semibold pt-4">3. How we use your data and legal basis</h2>
      <ul className="list-disc pl-6 space-y-1">
        <li>To provide transcription, AI summaries, task tracking and exports &mdash; performance of a contract.</li>
        <li>To authenticate you and secure your account &mdash; legitimate interest / contract.</li>
        <li>To comply with law and prevent abuse &mdash; legal obligation / legitimate interest.</li>
      </ul>

      <h2 className="text-xl font-semibold pt-4">4. Who we share your data with</h2>
      <ul className="list-disc pl-6 space-y-1">
        <li><strong>OpenAI</strong> &mdash; to transcribe audio (<code>whisper-1</code>) and generate summaries and translations (<code>gpt-4o</code>, falling back to <code>gpt-4o-mini</code>). See our AI Policy.</li>
        <li><strong>Amazon Web Services (AWS)</strong> &mdash; our hosting provider. The application server, the PostgreSQL database and your audio recordings run on AWS infrastructure in us-east-1. Recordings are kept on the application server&apos;s own storage volume, so a copy is not held in separate object storage yet.</li>
        <li><strong>Cloudflare</strong> &mdash; delivers the website to your browser through Cloudflare Workers.</li>
        <li><strong>Google</strong> (Drive, Gmail, Calendar) and <strong>Slack</strong> &mdash; only if you connect them and choose to export content.</li>
        <li><strong>Payments:</strong> we do not currently process payments; paid checkout is not active, so no card or payment data is collected.</li>
        <li>We do not sell your personal data.</li>
      </ul>

      <h2 className="text-xl font-semibold pt-4">5. International transfers</h2>
      <p>
        Your data is stored and processed on AWS servers in the <strong>United States</strong>{' '}
        (region us-east-1), and AI requests are processed by OpenAI in the{' '}
        <strong>United States</strong>. If you are in Uganda, the UK or elsewhere, this means
        your data is transferred outside your country and processed under the laws of the
        United States. Our{' '}
        <a href="/security" className="text-primary underline">Security page</a> describes the
        technical measures that protect it in transit and at rest.
      </p>

      <h2 className="text-xl font-semibold pt-4">6. Retention</h2>
      <ul className="list-disc pl-6 space-y-1">
        <li>We keep your recordings and notes until you delete them or delete your account.</li>
        <li>You can delete an individual meeting at any time in the app; this also removes that meeting&apos;s stored audio.</li>
        <li>You can permanently delete your account and all associated data from Settings &gt; Delete Account. We ask you to confirm with your password, or with a code sent to your email if the account has no password.</li>
        <li>We may retain limited data where the law requires it.</li>
      </ul>

      <h2 className="text-xl font-semibold pt-4">7. Your rights</h2>
      <p>
        Subject to applicable law, you can request access, correction, deletion,
        objection, data portability, and withdrawal of consent. You can exercise most of
        these directly in the app (editing your profile, deleting meetings, deleting your
        account). For anything else, contact <Mail />. You also have the right to
        complain to a data protection authority &mdash; see section 10.
      </p>

      <h2 className="text-xl font-semibold pt-4">8. Security</h2>
      <ul className="list-disc pl-6 space-y-1">
        <li>All traffic between your device and our servers is encrypted in transit using HTTPS/TLS.</li>
        <li>Passwords are hashed with bcrypt and are never stored in plain text.</li>
        <li>Access to the app uses signed session tokens (JWT) that expire after 7 days, rather than exposing your credentials.</li>
        <li>
          <strong>Honest limitation:</strong> every HTTPS connection is encrypted in
          transit, but encryption <em>at rest</em> for the recording volume and the
          PostgreSQL volume is not yet enforced, and recordings do not yet have an off-box
          copy. We are tracking this on our public issue board. No
          method of transmission or storage is perfectly secure.
        </li>
      </ul>

      <h2 className="text-xl font-semibold pt-4">9. Children</h2>
      <p>
        Meeti is intended for adults. The minimum age is <strong>18</strong> and we do not
        knowingly collect data from children.
      </p>

      <h2 className="text-xl font-semibold pt-4">10. Complaints and regulator</h2>
      <p>
        You may complain to the data protection authority in your country. For users in
        Uganda this is the <strong>Personal Data Protection Office</strong> (under the Data
        Protection and Privacy Act, 2019); for UK users, the{' '}
        <strong>Information Commissioner&apos;s Office (ICO)</strong>. Start with us at{' '}
        <Mail /> &mdash; we will handle a request before you need to escalate it.
      </p>

      <h2 className="text-xl font-semibold pt-4">11. Changes</h2>
      <p>
        We may update this policy. Material changes will be announced on this page, by
        email to the address on your account, or by notice in the app.
      </p>
    </LegalLayout>
  );
}
