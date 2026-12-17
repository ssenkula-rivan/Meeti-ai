type MarkProps = {
  className?: string;
  title?: string;
};

const LOGO_SRC = '/meeti-logo.png';

export function LogoMark({ className = 'h-9 w-9', title = 'Meeti' }: MarkProps) {
  return (
    <img
      src={LOGO_SRC}
      alt={title}
      width={192}
      height={192}
      className={`shrink-0 select-none object-contain ${className}`}
      draggable={false}
    />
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
