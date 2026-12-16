import { useId } from 'react';

type MarkProps = {
  className?: string;
  title?: string;
};

export function LogoMark({ className = 'h-9 w-9', title = 'Meeti' }: MarkProps) {
  const uid = useId().replace(/:/g, '');
  const tile = `tile-${uid}`;
  const glow = `glow-${uid}`;

  return (
    <svg
      viewBox="0 0 40 40"
      className={className}
      role="img"
      aria-label={title}
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id={tile} x1="4" y1="2" x2="36" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#241C4A" />
          <stop offset="0.52" stopColor="#3B2E8C" />
          <stop offset="1" stopColor="#6D5AF0" />
        </linearGradient>
        <radialGradient id={glow} cx="0.32" cy="0.26" r="0.78">
          <stop offset="0" stopColor="#A99CFF" stopOpacity="0.75" />
          <stop offset="1" stopColor="#A99CFF" stopOpacity="0" />
        </radialGradient>
      </defs>

      <rect x="1" y="1" width="38" height="38" rx="11" fill={`url(#${tile})`} />
      <rect x="1" y="1" width="38" height="38" rx="11" fill={`url(#${glow})`} />
      <rect
        x="1.6"
        y="1.6"
        width="36.8"
        height="36.8"
        rx="10.4"
        fill="none"
        stroke="#FFFFFF"
        strokeOpacity="0.16"
      />

      <path
        d="M14.2 9.6 L14.2 27.4 L19.1 22.9 L22.1 29.6 L25.4 28.2 L22.4 21.7 L28.6 21.4 Z"
        fill="#FFFFFF"
        stroke="#FFFFFF"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />

      <path
        d="M30.4 8.2 L31.5 11.3 L34.6 12.4 L31.5 13.5 L30.4 16.6 L29.3 13.5 L26.2 12.4 L29.3 11.3 Z"
        fill="#C9BEFF"
      />
      <path
        d="M9.6 28.4 L10.3 30.4 L12.3 31.1 L10.3 31.8 L9.6 33.8 L8.9 31.8 L6.9 31.1 L8.9 30.4 Z"
        fill="#C9BEFF"
        opacity="0.8"
      />
    </svg>
  );
}

export function Logo({
  className = '',
  markClass = 'h-9 w-9',
  textClass = 'text-xl font-bold tracking-tight',
}: {
  className?: string;
  markClass?: string;
  textClass?: string;
}) {
  return (
    <span className={`flex items-center gap-2.5 ${className}`}>
      <LogoMark className={markClass} />
      <span className={textClass}>Meeti</span>
    </span>
  );
}
