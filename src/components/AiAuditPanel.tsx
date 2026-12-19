import {useEffect, useState} from 'react';
import {RefreshCw} from 'lucide-react';
import type {AiAuditResult} from '../types';
import {formatDateTimeShort} from '../utils/metrics';

interface AiAuditPanelProps {
  audit: AiAuditResult | null | undefined;
  loading: boolean;
  error: string | null;
  titleLabel: string;
  onRunAudit: () => void;
}

export function AiAuditPanel({
  audit,
  loading,
  error,
  titleLabel,
  onRunAudit,
}: AiAuditPanelProps) {
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!loading) {
      setElapsedSec(0);
      return;
    }
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [loading]);

  const scoreTone = !audit
    ? 'text-[#0E0F12] dark:text-[#F5F6FA]'
    : audit.potentialScore >= 8
      ? 'text-[#16A34A] dark:text-[#22C55E]'
      : audit.potentialScore >= 5
        ? 'text-[#D97706] dark:text-[#FBBF24]'
        : 'text-[#DC2626] dark:text-[#FF453A]';

  return (
    <div className="surface-card p-5 flex flex-col gap-4">
      <div className="flex flex-col gap-3">
        <div>
          <h3 className="text-[15px] font-bold tracking-tight text-[#0E0F12] dark:text-[#F5F6FA]">
            {titleLabel}
          </h3>
          <p className="text-xs text-[#646973] dark:text-[#8B92A0] mt-1 leading-relaxed">
            Честный вердикт, оценка потенциала 1–10 и план роста по реальным цифрам.
          </p>
        </div>

        <button
          type="button"
          onClick={onRunAudit}
          disabled={loading}
          className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-4 rounded-2xl text-[13px] font-bold text-white bg-[#0E0F12] dark:bg-[#F5F6FA] dark:text-[#090A0D] active:scale-[0.98] transition-transform disabled:opacity-55"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          {loading
            ? `Анализирую… ${elapsedSec > 0 ? `${elapsedSec} с` : ''}`
            : audit
              ? 'Обновить разбор ИИ'
              : 'Запустить ИИ-разбор'}
        </button>
      </div>

      {error && (
        <div className="text-xs font-medium text-[#991B1B] dark:text-[#FCA5A5] bg-[#FEF2F2] dark:bg-[#2A1416] border border-[#FECACA] dark:border-[#5C2327] rounded-2xl px-4 py-3 leading-relaxed">
          {error}
        </div>
      )}

      {loading && !audit && (
        <div className="space-y-3 animate-pulse pt-1">
          <div className="h-4 bg-[#EEF0F4] dark:bg-[#1E222D] rounded-lg w-3/4" />
          <div className="h-3.5 bg-[#EEF0F4] dark:bg-[#1E222D] rounded-lg w-full" />
          <div className="h-3.5 bg-[#EEF0F4] dark:bg-[#1E222D] rounded-lg w-5/6" />
        </div>
      )}

      {audit && (
        <div className="flex flex-col gap-4 pt-4 border-t border-[#EAECEF] dark:border-white/8">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-mono tabular-nums text-[#646973] dark:text-[#8B92A0] mb-1.5">
                {formatDateTimeShort(audit.generatedAt)}
              </div>
              <p className="text-[13px] font-semibold text-[#0E0F12] dark:text-[#F5F6FA] leading-relaxed">
                {audit.verdict}
              </p>
            </div>
            <div className="metric-well px-3.5 py-2.5 text-center shrink-0">
              <div className="text-[10px] font-medium text-[#646973] dark:text-[#8B92A0]">
                Потенциал
              </div>
              <div
                className={`font-num font-extrabold text-[26px] leading-none mt-1 tracking-tight ${scoreTone}`}
              >
                {audit.potentialScore}
                <span className="text-xs font-bold text-[#8B92A0]">/10</span>
              </div>
            </div>
          </div>

          {audit.potentialReason && (
            <p className="text-[13px] text-[#3E434E] dark:text-[#C5CAD5] leading-relaxed">
              {audit.potentialReason}
            </p>
          )}

          {audit.contentBreakdown && (
            <div className="pt-3.5 border-t border-[#F0F1F4] dark:border-white/6">
              <div className="text-[13px] font-bold text-[#0E0F12] dark:text-[#F5F6FA] mb-1.5">
                Разбор контента
              </div>
              <p className="text-[13px] text-[#3E434E] dark:text-[#C5CAD5] leading-relaxed">
                {audit.contentBreakdown}
              </p>
            </div>
          )}

          <div className="space-y-3.5 pt-3.5 border-t border-[#F0F1F4] dark:border-white/6">
            <div>
              <div className="text-[13px] font-bold text-[#DC2626] dark:text-[#FF5A52] mb-2">
                Слабые места
              </div>
              <ul className="space-y-2 text-[13px] text-[#2D3139] dark:text-[#D1D5DF] leading-relaxed">
                {audit.weaknesses.map((w, idx) => (
                  <li key={idx} className="flex gap-2.5">
                    <span className="font-mono font-bold text-[#8B92A0] shrink-0">
                      {idx + 1}.
                    </span>
                    <span>{w}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <div className="text-[13px] font-bold text-[#16A34A] dark:text-[#22C55E] mb-2">
                Что работает
              </div>
              <ul className="space-y-2 text-[13px] text-[#2D3139] dark:text-[#D1D5DF] leading-relaxed">
                {audit.strengths.map((s, idx) => (
                  <li key={idx} className="flex gap-2.5">
                    <span className="font-mono font-bold text-[#8B92A0] shrink-0">
                      {idx + 1}.
                    </span>
                    <span>{s}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {audit.actionPlan.length > 0 && (
            <div className="pt-3.5 border-t border-[#F0F1F4] dark:border-white/6">
              <div className="text-[13px] font-bold text-[#0E0F12] dark:text-[#F5F6FA] mb-2">
                План роста
              </div>
              <ol className="space-y-2 text-[13px] font-medium text-[#0E0F12] dark:text-[#E8ECF4] leading-relaxed">
                {audit.actionPlan.map((step, idx) => (
                  <li key={idx} className="flex gap-2.5">
                    <span className="font-mono font-bold text-[#646973] dark:text-[#8B92A0] shrink-0">
                      0{idx + 1}.
                    </span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
