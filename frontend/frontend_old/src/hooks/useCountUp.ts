import { useEffect, useState } from 'react';

/**
 * Animate a whole number from 0 to its target with an ease-out curve.
 * Returns null when the target is null or undefined. Jumps straight to the
 * target when the user prefers reduced motion.
 */
export function useCountUp(target: number | null | undefined, duration = 650): number | null {
  const [value, setValue] = useState<number | null>(target ?? null);

  useEffect(() => {
    if (target === null || target === undefined || !Number.isFinite(target)) {
      setValue(null);
      return;
    }
    const reduce =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      setValue(Math.round(target));
      return;
    }

    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setValue(Math.round(target * eased));
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, duration]);

  return value;
}
