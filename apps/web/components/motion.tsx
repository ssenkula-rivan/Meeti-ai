'use client';

import { useRef } from 'react';
import {
  MotionConfig,
  motion,
  useInView,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
} from 'motion/react';

export const EASE_OUT_EXPO = [0.16, 1, 0.3, 1] as [number, number, number, number];

type RevealProps = {
  children: React.ReactNode;
  className?: string;
  delay?: number;
  distance?: number;
  from?: 'up' | 'down' | 'left' | 'right' | 'scale' | 'fade';
  duration?: number;
  once?: boolean;
};

function offsetFor(from: NonNullable<RevealProps['from']>, distance: number) {
  if (from === 'up') return { y: distance };
  if (from === 'down') return { y: -distance };
  if (from === 'left') return { x: distance };
  if (from === 'right') return { x: -distance };
  return {};
}

export function Reveal({
  children,
  className = '',
  delay = 0,
  distance = 24,
  from = 'up',
  duration = 0.7,
  once = true,
}: RevealProps) {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once, margin: '0px 0px -10% 0px' });
  const hidden = { opacity: 0, ...(from === 'scale' ? { scale: 0.96 } : offsetFor(from, distance)) };
  const shown = { opacity: 1, x: 0, y: 0, scale: 1 };

  return (
    <MotionConfig reducedMotion="user">
      <motion.div
        ref={ref}
        className={`meeti-anim ${className}`}
        initial={hidden}
        animate={inView ? shown : hidden}
        transition={{ duration, delay, ease: EASE_OUT_EXPO }}
        style={{ willChange: 'transform, opacity' }}
      >
        {children}
      </motion.div>
    </MotionConfig>
  );
}

export function Lift({
  children,
  className = '',
  amount = 6,
}: {
  children: React.ReactNode;
  className?: string;
  amount?: number;
}) {
  return (
    <MotionConfig reducedMotion="user">
      <motion.div
        className={className}
        whileHover={{ y: -amount }}
        transition={{ type: 'spring', stiffness: 320, damping: 24 }}
      >
        {children}
      </motion.div>
    </MotionConfig>
  );
}

export function Float({
  children,
  className = '',
  amplitude = 10,
  duration = 6,
}: {
  children: React.ReactNode;
  className?: string;
  amplitude?: number;
  duration?: number;
}) {
  return (
    <MotionConfig reducedMotion="user">
      <motion.div
        className={className}
        animate={{ y: [0, -amplitude, 0] }}
        transition={{ duration, repeat: Infinity, ease: 'easeInOut' }}
      >
        {children}
      </motion.div>
    </MotionConfig>
  );
}

export function Parallax({
  children,
  className = '',
  distance = 40,
}: {
  children: React.ReactNode;
  className?: string;
  distance?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const span = reduce ? 0 : distance;
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'end start'] });
  const y = useTransform(scrollYProgress, [0, 1], [span, -span]);
  return (
    <div ref={ref} className={className}>
      <motion.div style={{ y }}>{children}</motion.div>
    </div>
  );
}

export function ScrollProgress({ className = '' }: { className?: string }) {
  const { scrollYProgress } = useScroll();
  const width = useSpring(scrollYProgress, { stiffness: 140, damping: 26, mass: 0.3 });
  return (
    <motion.div
      aria-hidden="true"
      className={`meeti-scroll-progress pointer-events-none fixed left-0 top-0 z-[60] h-0.5 w-full origin-left bg-gradient-to-r from-violet-500 via-violet-400 to-fuchsia-400 ${className}`}
      style={{ scaleX: width }}
    />
  );
}

export function Words({
  text,
  className = '',
  wordClassName = '',
  delay = 0,
  step = 0.06,
}: {
  text: string;
  className?: string;
  wordClassName?: string;
  delay?: number;
  step?: number;
}) {
  const words = text.split(' ');
  return (
    <MotionConfig reducedMotion="user">
      <span className={className}>
        {words.map((word, i) => (
          <span key={`${word}-${i}`} className="inline-block overflow-hidden align-bottom">
            <motion.span
              className={`meeti-anim inline-block ${wordClassName}`}
              initial={{ y: '110%', opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              transition={{ duration: 0.75, delay: delay + i * step, ease: EASE_OUT_EXPO }}
            >
              {word}
            </motion.span>
            {i < words.length - 1 ? <span>&nbsp;</span> : null}
          </span>
        ))}
      </span>
    </MotionConfig>
  );
}

export function Marquee({
  items,
  className = '',
  duration = 34,
}: {
  items: string[];
  className?: string;
  duration?: number;
}) {
  const track = (
    <ul className="flex shrink-0 items-center gap-10 pr-10" aria-hidden="true">
      {items.map((item, i) => (
        <li key={`${item}-${i}`} className="whitespace-nowrap text-sm font-semibold text-slate-500 dark:text-slate-400">
          {item}
        </li>
      ))}
    </ul>
  );

  return (
    <div className={`meeti-marquee relative w-full overflow-hidden ${className}`}>
      <div className="flex w-max" style={{ animationDuration: `${duration}s` }}>
        {track}
        {track}
      </div>
    </div>
  );
}
