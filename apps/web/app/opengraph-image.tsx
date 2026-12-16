import { ImageResponse } from 'next/og';

export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

const MARK = `
<svg width="170" height="170" viewBox="0 0 40 40" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="t" x1="4" y1="2" x2="36" y2="38" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#241C4A"/>
      <stop offset="0.52" stop-color="#3B2E8C"/>
      <stop offset="1" stop-color="#6D5AF0"/>
    </linearGradient>
  </defs>
  <rect x="1" y="1" width="38" height="38" rx="11" fill="url(#t)"/>
  <path d="M14.2 9.6 L14.2 27.4 L19.1 22.9 L22.1 29.6 L25.4 28.2 L22.4 21.7 L28.6 21.4 Z" fill="#FFFFFF" stroke="#FFFFFF" stroke-width="1.4" stroke-linejoin="round"/>
  <path d="M30.4 8.2 L31.5 11.3 L34.6 12.4 L31.5 13.5 L30.4 16.6 L29.3 13.5 L26.2 12.4 L29.3 11.3 Z" fill="#C9BEFF"/>
</svg>
`;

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
          <img src={`data:image/svg+xml;base64,${btoa(MARK)}`} width={104} height={104} alt="" />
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
