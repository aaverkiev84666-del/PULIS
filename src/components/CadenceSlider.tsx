import {type CSSProperties} from 'react';

export const CADENCE_STOPS = [
  {ms: 0, label: 'Пауза'},
  {ms: 300000, label: '5 мин'},
  {ms: 60000, label: '1 мин'},
  {ms: 30000, label: '30 с'},
  {ms: 15000, label: '15 с'},
  {ms: 10000, label: '10 с'},
  {ms: 5000, label: '5 с'},
  {ms: 2000, label: '2 с'},
  {ms: 1000, label: '1 с'},
  {ms: 500, label: '500 мс'},
  {ms: 250, label: '250 мс'},
] as const;

export function formatCadenceLabel(ms: number): string {
  const exact = CADENCE_STOPS.find((s) => s.ms === ms);
  if (exact) return exact.label;
  if (ms <= 0) return 'Пауза';
  if (ms < 1000) return `${ms} мс`;
  if (ms < 60000) return `${Math.round(ms / 1000)} с`;
  return `${Math.round(ms / 60000)} мин`;
}

export function msToStopIndex(ms: number): number {
  const idx = CADENCE_STOPS.findIndex((s) => s.ms === ms);
  if (idx !== -1) return idx;
  if (ms <= 0) return 0;
  let closest = 0;
  let bestDiff = Infinity;
  for (let i = 1; i < CADENCE_STOPS.length; i += 1) {
    const diff = Math.abs(CADENCE_STOPS[i].ms - ms);
    if (diff < bestDiff) {
      bestDiff = diff;
      closest = i;
    }
  }
  return closest;
}

interface CadenceSliderProps {
  intervalMs: number;
  onChange: (ms: number) => void;
  lastLatencyMs?: number | null;
  compact?: boolean;
  isDark?: boolean;
}

export function CadenceSlider({
  intervalMs,
  onChange,
  lastLatencyMs = null,
  compact = false,
  isDark = true,
}: CadenceSliderProps) {
  const maxIndex = CADENCE_STOPS.length - 1;
  const activeIndex = msToStopIndex(intervalMs);
  const pct = (activeIndex / maxIndex) * 100;
  const isFast = intervalMs > 0 && intervalMs < 2000;

  const trackBg = isDark
    ? `linear-gradient(90deg, ${isFast ? '#22C55E' : '#F5F6FA'} 0%, ${
        isFast ? '#22C55E' : '#F5F6FA'
      } ${pct}%, rgba(255,255,255,0.12) ${pct}%, rgba(255,255,255,0.12) 100%)`
    : `linear-gradient(90deg, ${isFast ? '#16A34A' : '#0E0F12'} 0%, ${
        isFast ? '#16A34A' : '#0E0F12'
      } ${pct}%, rgba(14,15,18,0.12) ${pct}%, rgba(14,15,18,0.12) 100%)`;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[11px] font-semibold text-[#646973] dark:text-[#8B92A0]">
          {compact ? 'Скорость опроса' : 'Интервал обновления'}
        </span>
        <div className="flex items-baseline gap-2 shrink-0">
          {lastLatencyMs !== null && (
            <span className="text-[10px] font-mono font-semibold tabular-nums text-[#646973] dark:text-[#8B92A0] min-w-[74px] text-right">
              ответ {lastLatencyMs} мс
            </span>
          )}
          <span
            className={`font-num font-extrabold text-[13px] ${
              isFast
                ? 'text-[#16A34A] dark:text-[#22C55E]'
                : 'text-[#0E0F12] dark:text-[#F5F6FA]'
            }`}
          >
            {formatCadenceLabel(intervalMs)}
          </span>
        </div>
      </div>

      <input
        type="range"
        min={0}
        max={maxIndex}
        step={1}
        value={activeIndex}
        aria-label="Скорость обновления метрик"
        onChange={(e) => {
          const idx = Number(e.target.value);
          onChange(CADENCE_STOPS[idx]?.ms ?? 0);
        }}
        className="cadence-slider"
        style={{'--slider-track': trackBg} as CSSProperties}
      />

      <div className="flex items-center justify-between text-[10px] font-mono font-semibold text-[#8B92A0]">
        <span>Пауза</span>
        <span>15 с</span>
        <span>1 с</span>
        <span>250 мс</span>
      </div>

      {isFast && !compact && (
        <p className="text-[11px] text-[#646973] dark:text-[#8B92A0] leading-relaxed pt-1">
          При частоте быстрее 2 с площадки могут временно ограничивать запросы — приложение само сделает паузу и продолжит без ошибок.
        </p>
      )}
    </div>
  );
}
