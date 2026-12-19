import {useEffect, useMemo, useRef, useState} from 'react';

interface RollingNumberProps {
  value: number | null | undefined;
  suffix?: string;
  prefix?: string;
  decimals?: number;
  className?: string;
}

const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

function DigitDrum({digit, delayMs}: {digit: number; delayMs: number}) {
  return (
    <span
      className="inline-block overflow-hidden h-[1.24em] leading-[1.24em] align-baseline relative drum-mask"
      aria-hidden="true"
    >
      <span
        className="flex flex-col will-change-transform transition-transform duration-450 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
        style={{
          transform: `translateY(-${digit * 10}%)`,
          transitionDelay: `${delayMs}ms`,
        }}
      >
        {DIGITS.map((d) => (
          <span key={d} className="block h-[1.24em] leading-[1.24em] text-center">
            {d}
          </span>
        ))}
      </span>
    </span>
  );
}

export function RollingNumber({
  value,
  suffix = '',
  prefix = '',
  decimals = 0,
  className = '',
}: RollingNumberProps) {
  const prevValueRef = useRef<number | null>(null);
  const [flashDir, setFlashDir] = useState<'up' | 'down' | null>(null);

  useEffect(() => {
    if (typeof value !== 'number' || !Number.isFinite(value)) return;
    if (prevValueRef.current !== null && value !== prevValueRef.current) {
      setFlashDir(value > prevValueRef.current ? 'up' : 'down');
      const t = window.setTimeout(() => setFlashDir(null), 620);
      prevValueRef.current = value;
      return () => window.clearTimeout(t);
    }
    prevValueRef.current = value;
  }, [value]);

  const formatted = useMemo(() => {
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    if (decimals > 0) {
      return value.toFixed(decimals);
    }
    return new Intl.NumberFormat('ru-RU').format(Math.round(value));
  }, [value, decimals]);

  if (formatted === null) {
    return <span className={`font-num font-extrabold ${className}`}>—</span>;
  }

  const fullText = `${prefix}${formatted}${suffix}`;
  const chars = Array.from(formatted);
  const totalDigits = chars.filter((c) => c >= '0' && c <= '9').length;
  let seenDigits = 0;

  return (
    <span
      className={`inline-flex items-baseline font-num font-extrabold ${className}`}
    >
      <span className="sr-only">{fullText}</span>
      {prefix && (
        <span aria-hidden="true" className="leading-[1.24em] mr-[0.04em]">
          {prefix}
        </span>
      )}
      <span
        className={`inline-flex items-baseline ${
          flashDir === 'up'
            ? 'animate-tick-flash'
            : flashDir === 'down'
              ? 'animate-tick-flash-down'
              : ''
        }`}
      >
        {chars.map((char, idx) => {
          if (char >= '0' && char <= '9') {
            const posFromRight = totalDigits - 1 - seenDigits;
            const delay = Math.min(seenDigits * 16, 120);
            seenDigits += 1;
            return (
              <DigitDrum
                key={`dr-${posFromRight}`}
                digit={Number(char)}
                delayMs={delay}
              />
            );
          }
          const sepFromRight = chars.length - 1 - idx;
          return (
            <span
              key={`sr-${sepFromRight}`}
              aria-hidden="true"
              className="inline-block leading-[1.24em] whitespace-pre"
            >
              {char === '\u00A0' || char === ' ' ? '\u2009' : char}
            </span>
          );
        })}
      </span>
      {suffix && (
        <span aria-hidden="true" className="leading-[1.24em] ml-[0.06em] text-[0.78em] opacity-85">
          {suffix}
        </span>
      )}
    </span>
  );
}
