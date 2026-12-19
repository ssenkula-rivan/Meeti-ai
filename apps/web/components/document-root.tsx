'use client';

import { useSyncExternalStore } from 'react';
import {
  getDocumentLanguage,
  getServerDocumentLanguage,
  subscribeDocumentLanguage,
} from '@/lib/document-language';

type DocumentRootProps = {
  children: React.ReactNode;
  themeInitScript: string;
  langInitScript: string;
  pwaInitScript: string;
};

export default function DocumentRoot({
  children,
  themeInitScript,
  langInitScript,
  pwaInitScript,
}: DocumentRootProps) {
  const lang = useSyncExternalStore(
    subscribeDocumentLanguage,
    getDocumentLanguage,
    getServerDocumentLanguage,
  );

  return (
    <html lang={lang} suppressHydrationWarning>
      {/* eslint-disable-next-line @next/next/no-head-element */}
      <head>
        <meta name="mobile-web-app-capable" content="yes" />
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        <script dangerouslySetInnerHTML={{ __html: langInitScript }} />
        <script dangerouslySetInnerHTML={{ __html: pwaInitScript }} />
      </head>
      <body className="font-sans antialiased bg-background text-foreground">{children}</body>
    </html>
  );
}
