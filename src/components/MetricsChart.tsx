import {useMemo, useState} from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {ExternalLink, RefreshCw} from 'lucide-react';
import {AiAuditPanel} from './AiAuditPanel';
import {RollingNumber} from './RollingNumber';
import type {AiAuditResult, ChartMetric, TimeRange, TrackedItem} from '../types';
import {
  TIME_RANGE_OPTIONS,
  computeItemStats,
  filterByTimeRange,
  formatAxisTime,
  formatCompact,
  formatCount,
  formatDateOnly,
  formatDelta,
  formatEr,
  formatTimeShort,
  kindLabel,
  platformLabel,
  safeExternalUrl,
  timeRangeLabel,
} from '../utils/metrics';

interface MetricsChartProps {
  item: TrackedItem;
  timeRange: TimeRange;
  onTimeRangeChange: (range: TimeRange) => void;
  onRefreshItem: (url: string) => void;
  refreshing: boolean;
  onSaveAiAudit: (key: string, audit: AiAuditResult) => void;
  isDark: boolean;
}

interface ChartDatum {
  time: string;
  fullTime: string;
  views: number | null;
  likes: number | null;
  deltaViews: number;
}

export function MetricsChart({
  item,
  timeRange,
  onTimeRangeChange,
  onRefreshItem,
  refreshing,
  onSaveAiAudit,
  isDark,
}: MetricsChartProps) {
  const [metric, setMetric] = useState<ChartMetric>('views');
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const stats = useMemo(() => computeItemStats(item, timeRange), [item, timeRange]);
  const accentColor = item.platform === 'youtube' ? (isDark ? '#FF453A' : '#DC2626') : isDark ? '#2E90FA' : '#0077FF';
  const gridStroke = isDark ? 'rgba(255,255,255,0.07)' : '#EAECEF';
  const tickColor = isDark ? '#8B92A0' : '#646973';
  const tooltipStyle = {
    backgroundColor: isDark ? '#181B23' : '#FFFFFF',
    border: isDark ? '1px solid rgba(255,255,255,0.12)' : '1px solid #E2E5EA',
    borderRadius: '12px',
    color: isDark ? '#F5F6FA' : '#0E0F12',
    fontSize: '12px',
    fontFamily: 'JetBrains Mono',
    fontWeight: 700,
  };
  const safeHref = safeExternalUrl(item.canonicalUrl);

  const handleRunAudit = async () => {
    setAuditLoading(true);
    setAuditError(null);
    try {
      const latestSnap = item.snapshots[item.snapshots.length - 1];
      const res = await fetch('/api/ai-audit', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          mode: 'item',
          platform: item.platform,
          title: item.title,
          handleOrAuthor: item.author,
          publishedAt: item.publishedAt,
          views: latestSnap?.views ?? null,
          likes: latestSnap?.likes ?? null,
          comments: latestSnap?.comments ?? null,
          reposts: latestSnap?.reposts ?? null,
          snapshotsCount: item.snapshots.length,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        audit?: AiAuditResult;
        error?: string;
      } | null;
      if (!res.ok || !data?.audit) {
        setAuditError(data?.error || 'Не удалось выполнить ИИ-разбор. Попробуйте ещё раз.');
        return;
      }
      onSaveAiAudit(item.key, data.audit);
    } catch {
      setAuditError('Нет ответа от сервера. Попробуйте ещё раз.');
    } finally {
      setAuditLoading(false);
    }
  };

  const chartData = useMemo<ChartDatum[]>(() => {
    const filtered = filterByTimeRange(item.snapshots, timeRange);
    return filtered.map((snap, idx) => {
      const prev = idx > 0 ? filtered[idx - 1] : null;
      const deltaViews =
        prev && snap.views !== null && prev.views !== null ? snap.views - prev.views : 0;
      return {
        time: formatAxisTime(snap.capturedAt, timeRange),
        fullTime: new Date(snap.capturedAt).toLocaleString('ru-RU'),
        views: snap.views,
        likes: snap.likes,
        deltaViews,
      };
    });
  }, [item.snapshots, timeRange]);

  const metricLabel =
    metric === 'views'
      ? 'Просмотры'
      : metric === 'likes'
        ? 'Лайки'
        : 'Прирост просмотров';

  const latest = stats.latest;

  return (
    <div className="flex flex-col gap-4">
      <div className="surface-card p-5 flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-[11px] text-[#646973] dark:text-[#8B92A0] mb-1">
              <span
                className={
                  item.platform === 'youtube'
                    ? 'text-[#DC2626] dark:text-[#FF453A] font-bold'
                    : 'text-[#0077FF] dark:text-[#2E90FA] font-bold'
                }
              >
                {platformLabel(item.platform)}
              </span>
              <span aria-hidden="true">·</span>
              <span>{kindLabel(item.kind)}</span>
              {item.publishedAt && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{formatDateOnly(item.publishedAt)}</span>
                </>
              )}
            </div>
            <h2 className="text-[17px] font-bold tracking-tight text-[#0E0F12] dark:text-[#F5F6FA] leading-snug line-clamp-2">
              {item.title}
            </h2>
            <div className="text-xs font-medium text-[#646973] dark:text-[#8B92A0] truncate mt-1">
              {item.author}
            </div>
          </div>

          {safeHref && (
            <a
              href={safeHref}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Открыть публикацию"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-2xl bg-[#F0F2F5] dark:bg-[#191C24] text-[#0E0F12] dark:text-[#F5F6FA] active:scale-[0.96] transition-transform shrink-0"
            >
              <ExternalLink className="w-4 h-4" />
            </a>
          )}
        </div>

        {item.lastError && (
          <div className="text-xs font-medium text-[#991B1B] dark:text-[#FCA5A5] bg-[#FEF2F2] dark:bg-[#2A1416] border border-[#FECACA] dark:border-[#5C2327] rounded-2xl px-4 py-3">
            {item.lastError}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div className="metric-well p-4">
            <div className="text-[11px] font-medium text-[#646973] dark:text-[#8B92A0] mb-1.5">
              Просмотры
            </div>
            <div className="text-[19px] leading-none text-[#0E0F12] dark:text-[#F5F6FA] overflow-hidden">
              <RollingNumber value={latest?.views} />
            </div>
            <div className="font-mono font-semibold tabular-nums text-[11px] text-[#646973] dark:text-[#8B92A0] mt-2 truncate">
              {stats.deltaViews !== null ? (
                <span
                  className={
                    stats.deltaViews > 0
                      ? 'text-[#16A34A] dark:text-[#22C55E]'
                      : stats.deltaViews < 0
                        ? 'text-[#DC2626] dark:text-[#FF453A]'
                        : ''
                  }
                >
                  {formatDelta(stats.deltaViews)} · {timeRangeLabel(timeRange).toLowerCase()}
                </span>
              ) : (
                'первый замер'
              )}
            </div>
          </div>

          <div className="metric-well p-4">
            <div className="text-[11px] font-medium text-[#646973] dark:text-[#8B92A0] mb-1.5">
              Лайки
            </div>
            <div className="text-[19px] leading-none text-[#0E0F12] dark:text-[#F5F6FA] overflow-hidden">
              <RollingNumber value={latest?.likes} />
            </div>
            <div className="font-mono font-semibold tabular-nums text-[11px] text-[#646973] dark:text-[#8B92A0] mt-2 truncate">
              {stats.deltaLikes !== null ? (
                <span
                  className={
                    stats.deltaLikes > 0
                      ? 'text-[#16A34A] dark:text-[#22C55E]'
                      : stats.deltaLikes < 0
                        ? 'text-[#DC2626] dark:text-[#FF453A]'
                        : ''
                  }
                >
                  {formatDelta(stats.deltaLikes)}
                </span>
              ) : (
                `ER ${formatEr(latest?.views, latest?.likes)}`
              )}
            </div>
          </div>

          <div className="metric-well p-4">
            <div className="text-[11px] font-medium text-[#646973] dark:text-[#8B92A0] mb-1.5">
              Комментарии
            </div>
            <div className="text-[19px] leading-none text-[#0E0F12] dark:text-[#F5F6FA] overflow-hidden">
              <RollingNumber value={latest?.comments} />
            </div>
            <div className="font-mono font-semibold tabular-nums text-[11px] text-[#646973] dark:text-[#8B92A0] mt-2 truncate">
              {latest?.reposts !== null && latest?.reposts !== undefined
                ? `Репосты: ${formatCount(latest.reposts)}`
                : `Замеров: ${item.snapshots.length}`}
            </div>
          </div>

          <div className="metric-well p-4">
            <div className="text-[11px] font-medium text-[#646973] dark:text-[#8B92A0] mb-1.5">
              Скорость
            </div>
            <div className="text-[19px] leading-none text-[#0E0F12] dark:text-[#F5F6FA] overflow-hidden">
              {stats.viewsPerMinute !== null ? (
                <RollingNumber
                  value={stats.viewsPerMinute}
                  prefix={stats.viewsPerMinute >= 0 ? '+' : ''}
                  decimals={1}
                  className={
                    stats.viewsPerMinute < 0
                      ? 'text-[#DC2626] dark:text-[#FF453A]'
                      : stats.viewsPerMinute > 0
                        ? 'text-[#16A34A] dark:text-[#22C55E]'
                        : ''
                  }
                />
              ) : (
                <span className="font-mono font-extrabold tabular-nums">—</span>
              )}
            </div>
            <div className="text-[11px] font-medium text-[#646973] dark:text-[#8B92A0] mt-2">
              {stats.viewsPerMinute !== null ? 'просм. / мин' : 'нужно ≥ 2 замера'}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onRefreshItem(item.canonicalUrl)}
          disabled={refreshing}
          className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-2xl bg-[#F0F2F5] dark:bg-[#191C24] hover:bg-[#E4E7EC] dark:hover:bg-[#222631] text-[13px] font-bold text-[#0E0F12] dark:text-[#F5F6FA] active:scale-[0.98] transition-all disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          {refreshing ? 'Обновление…' : 'Обновить счётчики'}
        </button>

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar -mx-1 px-1">
          {TIME_RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onTimeRangeChange(opt.id)}
              className={`min-h-[38px] px-3.5 text-xs font-bold rounded-xl whitespace-nowrap shrink-0 transition-colors ${
                timeRange === opt.id
                  ? 'bg-[#0E0F12] text-white dark:bg-[#F5F6FA] dark:text-[#090A0D]'
                  : 'bg-[#F0F2F5] text-[#646973] dark:bg-[#191C24] dark:text-[#8B92A0]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-3 gap-1 p-1 bg-[#F0F2F5] dark:bg-[#191C24] rounded-2xl">
          {(
            [
              {id: 'views', label: 'Просмотры'},
              {id: 'likes', label: 'Лайки'},
              {id: 'deltaViews', label: 'Прирост'},
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMetric(tab.id)}
              className={`min-h-[38px] text-xs font-bold rounded-xl transition-colors whitespace-nowrap ${
                metric === tab.id
                  ? 'bg-white text-[#0E0F12] shadow-xs dark:bg-[#090A0D] dark:text-[#F5F6FA]'
                  : 'text-[#646973] dark:text-[#8B92A0]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="h-[210px] w-full">
          {chartData.length < 2 ? (
            <div className="h-full flex flex-col items-center justify-center text-center border border-dashed border-[#D8DCE3] dark:border-white/12 rounded-2xl px-5 bg-[#FAFAFB] dark:bg-[#0D0F14]">
              <p className="text-sm font-bold text-[#0E0F12] dark:text-[#F5F6FA] mb-1">
                {chartData.length === 0 ? 'За период замеров нет' : 'Первый замер готов'}
              </p>
              <p className="text-xs text-[#646973] dark:text-[#8B92A0] leading-relaxed">
                {chartData.length === 0
                  ? 'Выберите «Всё время» или обновите счётчики.'
                  : 'Подождите автообновление или нажмите «Обновить счётчики» — построится график.'}
              </p>
            </div>
          ) : metric === 'deltaViews' ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData.slice(1)} margin={{top: 8, right: 6, left: -12, bottom: 0}}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                <XAxis
                  dataKey="time"
                  tick={{fontSize: 10, fill: tickColor, fontFamily: 'JetBrains Mono', fontWeight: 600}}
                  axisLine={{stroke: gridStroke}}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={(v) => formatCompact(Number(v))}
                  tick={{fontSize: 10, fill: tickColor, fontFamily: 'JetBrains Mono', fontWeight: 600}}
                  axisLine={false}
                  tickLine={false}
                  width={48}
                />
                <Tooltip
                  cursor={{fill: isDark ? 'rgba(255,255,255,0.05)' : '#F4F5F7'}}
                  contentStyle={tooltipStyle}
                  labelFormatter={(_label, payload) => payload?.[0]?.payload?.fullTime || ''}
                  formatter={(value) => [formatDelta(Number(value)), metricLabel]}
                />
                <Bar dataKey="deltaViews" fill={accentColor} radius={[6, 6, 0, 0]} maxBarSize={32} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{top: 8, right: 6, left: -12, bottom: 0}}>
                <defs>
                  <linearGradient id={`grad-${item.platform}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={accentColor} stopOpacity={isDark ? 0.3 : 0.2} />
                    <stop offset="95%" stopColor={accentColor} stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                <XAxis
                  dataKey="time"
                  tick={{fontSize: 10, fill: tickColor, fontFamily: 'JetBrains Mono', fontWeight: 600}}
                  axisLine={{stroke: gridStroke}}
                  tickLine={false}
                />
                <YAxis
                  domain={['auto', 'auto']}
                  tickFormatter={(v) => formatCompact(Number(v))}
                  tick={{fontSize: 10, fill: tickColor, fontFamily: 'JetBrains Mono', fontWeight: 600}}
                  axisLine={false}
                  tickLine={false}
                  width={48}
                />
                <Tooltip
                  contentStyle={tooltipStyle}
                  labelFormatter={(_label, payload) => payload?.[0]?.payload?.fullTime || ''}
                  formatter={(value) => [formatCount(Number(value)), metricLabel]}
                />
                <Area
                  type="monotone"
                  dataKey={metric}
                  stroke={accentColor}
                  strokeWidth={2.5}
                  fillOpacity={1}
                  fill={`url(#grad-${item.platform})`}
                  dot={{r: 3.5, fill: accentColor, strokeWidth: 0}}
                  activeDot={{r: 5.5, fill: accentColor}}
                  connectNulls
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>

        {latest && (
          <div className="text-[11px] text-[#646973] dark:text-[#8B92A0] font-mono font-semibold tabular-nums text-center">
            Обновлено {formatTimeShort(latest.capturedAt)} · замеров: {item.snapshots.length}
          </div>
        )}
      </div>

      <AiAuditPanel
        audit={item.aiAudit}
        loading={auditLoading}
        error={auditError}
        titleLabel="ИИ-разбор публикации"
        onRunAudit={() => void handleRunAudit()}
      />
    </div>
  );
}
