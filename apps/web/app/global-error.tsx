'use client';

import { useEffect, useState } from 'react';
import { DEFAULT_INTERFACE_LANGUAGE, getDocumentLanguage } from '@/lib/document-language';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [lang, setLang] = useState(DEFAULT_INTERFACE_LANGUAGE);

  useEffect(() => {
    setLang(getDocumentLanguage());
    console.error('Unhandled root error:', error);
    if (error?.digest) console.error('Error digest:', error.digest);
  }, [error]);

  return (
    <html lang={lang} suppressHydrationWarning>
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
          background: 'var(--background, #fff)',
          color: 'var(--foreground, #0f172a)',
          fontFamily: 'var(--font-sans, ui-sans-serif, system-ui, sans-serif)',
        }}
      >
        <div
          style={{
            maxWidth: 420,
            textAlign: 'center',
            padding: 32,
            borderRadius: 16,
            border: '1px solid var(--border, #e2e8f0)',
            background: 'var(--card, #fff)',
          }}
        >
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>MEETI could not load</h1>
          <p style={{ marginTop: 8, fontSize: 14, opacity: 0.7 }}>
            Something went wrong while rendering the page. Reloading usually fixes it.
          </p>
          <button
            type="button"
            onClick={reset}
            style={{
              marginTop: 20,
              padding: '10px 18px',
              fontSize: 14,
              fontWeight: 600,
              color: '#fff',
              border: 'none',
              borderRadius: 12,
              background: 'var(--primary, #4f46e5)',
              cursor: 'pointer',
            }}
          >
            Reload
          </button>
        </div>
      </body>
    </html>
  );
}
