import { ImageResponse } from 'next/og';
import { LOGO_DATA_URI } from '@/lib/logo-data';

export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export const runtime = 'edge';
export const dynamic = 'force-dynamic';

export default function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          background: '#f7f7fc',
          padding: '72px 90px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 30 }}>
          <img src={LOGO_DATA_URI} width={104} height={104} alt="" />
          <div style={{ display: 'flex', fontSize: 62, fontWeight: 700, color: '#1b1b2f', letterSpacing: -1.5 }}>
            Meeti
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
          <div style={{ display: 'flex', fontSize: 76, fontWeight: 700, color: '#141429', letterSpacing: -2.5, lineHeight: 1.05 }}>
            Turn meetings into actionable notes
          </div>
          <div style={{ display: 'flex', fontSize: 32, color: '#5b5b78' }}>
            Transcription, summaries, decisions and action items - automatically.
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', fontSize: 26, color: '#6D5AF0', fontWeight: 600 }}>
            meeti.org.uk
          </div>
          <div style={{ display: 'flex', fontSize: 24, color: '#8a8aa5' }}>
            Free plan - 60 minutes a month
          </div>
        </div>
      </div>
    ),
    { ...size },
  );
}
