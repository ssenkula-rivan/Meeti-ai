import type { Metadata, Viewport } from 'next';
import './globals.css';
import { ThemeProvider } from '@/components/theme';
import { AppInstallPrompt } from '@/components/app-install';

const themeInitScript = `
(function(){try{var t=localStorage.getItem('meeti-theme');if(t!=='light'&&t!=='dark'){t='light';}var r=document.documentElement;r.classList.toggle('dark',t==='dark');}catch(e){document.documentElement.classList.remove('dark');}})();
`;

const pwaInitScript = `
(function(){window.__meetiBip=null;window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__meetiBip=e;});try{if('serviceWorker' in navigator&&!(window.matchMedia&&window.matchMedia('(display-mode: standalone)').matches)){navigator.serviceWorker.register('/sw.js',{scope:'/'}).catch(function(){});}}catch(e){}})();
`;

export const metadata: Metadata = {
  metadataBase: new URL('https://meeti.org.uk'),
  title: {
    default: 'Meeti - Turn meetings into actionable notes',
    template: '%s | Meeti',
  },
  description:
    'Meeti records or ingests your meetings and returns a transcript, summary, decisions and action items. Multi-language transcription with per-passage confidence.',
  applicationName: 'Meeti',
  authors: [{ name: 'Meeti' }],
  publisher: 'Meeti',
  category: 'productivity',
  keywords: [
    'AI meeting notes',
    'meeting transcription',
    'meeting summarizer',
    'action items from meetings',
    'recording transcript',
    'meeting decisions',
    'speech to text meetings',
    'meeting assistant',
  ],
  alternates: { canonical: '/' },
  formatDetection: { telephone: false, address: false, email: false },
  openGraph: {
    type: 'website',
    siteName: 'Meeti',
    locale: 'en_GB',
    url: '/',
    title: 'Meeti - Turn meetings into actionable notes',
    description:
      'AI meeting notes: transcription, summaries, decisions and action items, with confidence flags you can review before sharing.',
    images: [{ url: '/opengraph-image', width: 1200, height: 630, alt: 'Meeti - turn meetings into actionable notes' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Meeti - Turn meetings into actionable notes',
    description:
      'AI meeting notes: transcription, summaries, decisions and action items, with confidence flags you can review before sharing.',
    images: ['/opengraph-image'],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, 'max-image-preview': 'large', 'max-snippet': -1, 'max-video-preview': -1 },
  },
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    title: 'Meeti',
    statusBarStyle: 'default',
  },
  icons: {
    icon: [
      { url: '/favicon-16.png', sizes: '16x16', type: 'image/png' },
      { url: '/favicon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [
      { url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
    ],
  },
};

export const viewport: Viewport = {
  themeColor: '#6d5af0',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  colorScheme: 'light dark',
  viewportFit: 'cover',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta name="mobile-web-app-capable" content="yes" />
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        <script dangerouslySetInnerHTML={{ __html: pwaInitScript }} />
      </head>
      <body className="font-sans antialiased bg-background text-foreground">
        <ThemeProvider>
          {children}
          <AppInstallPrompt />
        </ThemeProvider>
      </body>
    </html>
  );
}

