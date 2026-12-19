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
import {ExternalLink, Plus, RefreshCw, Search} from 'lucide-react';
import {AiAuditPanel} from './AiAuditPanel';
import {RollingNumber} from './RollingNumber';
import type {
  AiAuditResult,
  PageChartMetric,
  PagePublication,
  TimeRange,
  TrackedPage,
} from '../types';
import {
  TIME_RANGE_OPTIONS,
  analyzePagePublications,
  calcEr,
  filterByTimeRange,
  formatAxisTime,
  formatCompact,
  formatCount,
  formatDateOnly,
  formatDelta,
  formatEr,
  platformLabel,
  safeExternalUrl,
  timeRangeLabel,
} from '../utils/metrics';

interface PageOverviewCardProps {
  page: TrackedPage;
  timeRange: TimeRange;
  onTimeRangeChange: (range: TimeRange) => void;
  onRefreshPage: (url: string) => void;
  onTrackPublication: (url: string) => void;
  trackedUrls: Set<string>;
  refreshing: boolean;
  onSaveAiAudit: (key: string, audit: AiAuditResult) => void;
  onReplacePublications: (
    key: string,
    publications: PagePublication[],
    totalAvailable: number | null,
    hasMore: boolean,
  ) => void;
  isDark: boolean;
}

type PostSort = 'newest' | 'views' | 'likes' | 'er';
type PostHistoryMetric = 'views' | 'likes' | 'comments';

const WEEKDAYS_RU = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];

function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function nextMilestone(value: number): number | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  const steps = [
    1_000, 5_000, 10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000, 2_500_000,
    5_000_000, 10_000_000, 25_000_000, 50_000_000, 100_000_000, 500_000_000, 1_000_000_000,
    10_000_000_000,
  ];
  for (const s of steps) {
    if (s > value) return s;
  }
  return Math.ceil(value / 1_000_000_000) * 1_000_000_000 + 1_000_000_000;
}

function formatDurationEstimate(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return '—';
  if (minutes < 60) return `~${Math.max(1, Math.round(minutes))} мин`;
  const hours = minutes / 60;
  if (hours < 48) return `~${hours.toFixed(1)} ч`;
  const days = hours / 24;
  if (days < 60) return `~${Math.round(days)} дн.`;
  return `~${(days / 30).toFixed(1)} мес.`;
}

function AvatarBox({page}: {page: TrackedPage}) {
  const [failed, setFailed] = useState(false);

  if (!page.avatarUrl || failed) {
    return (
      <div
        className={`w-12 h-12 rounded-full shrink-0 flex items-center justify-center text-sm font-num font-extrabold ${
          page.platform === 'youtube'
            ? 'bg-[#FEF2F2] text-[#DC2626] dark:bg-[#2A1416] dark:text-[#FF453A]'
            : 'bg-[#EFF6FF] text-[#0077FF] dark:bg-[#132238] dark:text-[#2E90FA]'
        }`}
      >
        {page.platform === 'youtube' ? 'YT' : 'VK'}
      </div>
    );
  }

  return (
    <img
      src={page.avatarUrl}
      alt={page.title}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="w-12 h-12 rounded-full object-cover shrink-0 bg-[#E6E8ED] dark:bg-[#1E222D]"
    />
  );
}

function PubThumb({
  url,
  alt,
  platform,
}: {
  url: string;
  alt: string;
  platform: 'youtube' | 'vk';
}) {
  const [failed, setFailed] = useState(false);
  if (!url || failed) {
    return (
      <div
        className={`w-14 h-10 rounded-xl shrink-0 flex items-center justify-center text-[10px] font-num font-extrabold ${
          platform === 'youtube'
            ? 'bg-[#FEF2F2] text-[#DC2626] dark:bg-[#2A1416] dark:text-[#FF453A]'
            : 'bg-[#EFF6FF] text-[#0077FF] dark:bg-[#132238] dark:text-[#2E90FA]'
        }`}
      >
        {platform === 'youtube' ? 'YT' : 'VK'}
      </div>
    );
  }
  return (
    <img
      src={url}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="w-14 h-10 rounded-xl object-cover shrink-0 bg-[#E6E8ED] dark:bg-[#1E222D]"
    />
  );
}

export function PageOverviewCard({
  page,
  timeRange,
  onTimeRangeChange,
  onRefreshPage,
  onTrackPublication,
  trackedUrls,
  refreshing,
  onSaveAiAudit,
  onReplacePublications,
  isDark,
}: PageOverviewCardProps) {
  const [chartMetric, setChartMetric] = useState<PageChartMetric>('subscribers');
  const [postMetric, setPostMetric] = useState<PostHistoryMetric>('views');
  const [postSort, setPostSort] = useState<PostSort>('newest');
  const [postSearch, setPostSearch] = useState('');
  const [showAllPosts, setShowAllPosts] = useState(false);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [loadingDepth, setLoadingDepth] = useState<number | null>(null);
  const [depthError, setDepthError] = useState<string | null>(null);

  const depthOptions = page.platform === 'vk' ? [100, 300, 600, 1000] : [50, 150, 300, 500];

  const accentColor =
    page.platform === 'youtube'
      ? isDark
        ? '#FF453A'
        : '#DC2626'
      : isDark
        ? '#2E90FA'
        : '#0077FF';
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
  const safeHref = safeExternalUrl(page.canonicalUrl);

  const handleLoadHistoryDepth = async (limit: number) => {
    setLoadingDepth(limit);
    setDepthError(null);
    try {
      const res = await fetch('/api/page-posts', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          platform: page.platform,
          pageId: page.pageId,
          limit,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        publications?: PagePublication[];
        totalAvailable?: number | null;
        hasMore?: boolean;
        error?: string;
      } | null;

      if (!res.ok || !Array.isArray(data?.publications)) {
        setDepthError(data?.error || 'Не удалось загрузить архив.');
        return;
      }
      onReplacePublications(
        page.key,
        data.publications,
        data.totalAvailable ?? null,
        Boolean(data.hasMore),
      );
      setShowAllPosts(true);
    } catch {
      setDepthError('Нет ответа от сервера при загрузке архива.');
    } finally {
      setLoadingDepth(null);
    }
  };

  const handleRunAudit = async () => {
    setAuditLoading(true);
    setAuditError(null);
    try {
      const latestSnap = page.snapshots[page.snapshots.length - 1];
      const compactPublications = page.recentPublications.slice(0, 100).map((pub) => ({
        title: pub.title.slice(0, 110),
        views: pub.views,
        likes: pub.likes,
        comments: pub.comments,
        reposts: pub.reposts,
        publishedAt: pub.publishedAt,
      }));
      const res = await fetch('/api/ai-audit', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          mode: 'page',
          platform: page.platform,
          title: page.title,
          handleOrAuthor: page.handle,
          subscribers: latestSnap?.subscribers ?? null,
          totalViews: latestSnap?.totalViews ?? null,
          videosCount: latestSnap?.videosCount ?? null,
          postsCount: latestSnap?.postsCount ?? null,
          recentPublications: compactPublications,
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
      onSaveAiAudit(page.key, data.audit);
    } catch {
      setAuditError('Нет ответа от сервера. Попробуйте ещё раз.');
    } finally {
      setAuditLoading(false);
    }
  };

  const filteredSnaps = useMemo(
    () => filterByTimeRange(page.snapshots, timeRange),
    [page.snapshots, timeRange],
  );

  const latest =
    filteredSnaps[filteredSnaps.length - 1] ?? page.snapshots[page.snapshots.length - 1] ?? null;
  const firstInRange = filteredSnaps.length > 1 ? filteredSnaps[0] : null;

  const deltaSubs =
    firstInRange && latest && latest.subscribers !== null && firstInRange.subscribers !== null
      ? latest.subscribers - firstInRange.subscribers
      : null;

  const deltaViews =
    firstInRange && latest && latest.totalViews !== null && firstInRange.totalViews !== null
      ? latest.totalViews - firstInRange.totalViews
      : null;

  const analysis = useMemo(
    () => analyzePagePublications(page.recentPublications),
    [page.recentPublications],
  );

  // Full professional calculator strictly from real loaded numbers
  const calculator = useMemo(() => {
    const pubs = page.recentPublications;
    let totalViews = 0;
    let totalLikes = 0;
    let totalComments = 0;
    let totalReposts = 0;
    const viewsList: number[] = [];
    const timestamps: number[] = [];
    const dayBuckets = new Map<number, {sum: number; count: number}>();

    for (const pub of pubs) {
      if (pub.views !== null && Number.isFinite(pub.views)) {
        totalViews += pub.views;
        viewsList.push(pub.views);
      }
      totalLikes += pub.likes ?? 0;
      totalComments += pub.comments ?? 0;
      totalReposts += pub.reposts ?? 0;
      if (pub.publishedAt) {
        const ts = new Date(pub.publishedAt).getTime();
        if (Number.isFinite(ts)) {
          timestamps.push(ts);
          const day = new Date(ts).getDay();
          const bucket = dayBuckets.get(day) ?? {sum: 0, count: 0};
          bucket.sum += pub.views ?? 0;
          bucket.count += 1;
          dayBuckets.set(day, bucket);
        }
      }
    }

    const medianViews = computeMedian(viewsList);
    const errPct =
      totalViews > 0 ? ((totalLikes + totalComments + totalReposts) / totalViews) * 100 : null;
    const hitsCount =
      medianViews !== null && medianViews > 0
        ? viewsList.filter((v) => v >= medianViews * 2).length
        : 0;
    const hitRatePct = viewsList.length > 0 ? (hitsCount / viewsList.length) * 100 : null;

    let postsPerWeek: number | null = null;
    if (timestamps.length >= 2) {
      const spanDays = (Math.max(...timestamps) - Math.min(...timestamps)) / 86_400_000;
      if (spanDays >= 1) {
        postsPerWeek = (timestamps.length / spanDays) * 7;
      }
    }

    let bestDayLabel: string | null = null;
    let bestDayAvg = -1;
    for (const [day, b] of dayBuckets.entries()) {
      if (b.count > 0) {
        const avg = b.sum / b.count;
        if (avg > bestDayAvg) {
          bestDayAvg = avg;
          bestDayLabel = WEEKDAYS_RU[day];
        }
      }
    }

    // Real milestone forecast strictly from observed positive snapshot delta
    let viewsPerMin: number | null = null;
    if (page.snapshots.length >= 2) {
      const sFirst = page.snapshots[0];
      const sLast = page.snapshots[page.snapshots.length - 1];
      const mins =
        (new Date(sLast.capturedAt).getTime() - new Date(sFirst.capturedAt).getTime()) / 60_000;
      if (mins > 0.02 && sFirst.totalViews !== null && sLast.totalViews !== null) {
        viewsPerMin = (sLast.totalViews - sFirst.totalViews) / mins;
      }
    }

    const currentTotal = latest?.totalViews ?? totalViews;
    const milestoneTarget = nextMilestone(currentTotal);
    const etaMinutes =
      viewsPerMin !== null && viewsPerMin > 0 && milestoneTarget !== null
        ? (milestoneTarget - currentTotal) / viewsPerMin
        : null;

    return {
      totalViews,
      totalLikes,
      totalComments,
      totalReposts,
      medianViews,
      errPct,
      hitRatePct,
      postsPerWeek,
      bestDayLabel,
      milestoneTarget,
      etaLabel: etaMinutes !== null ? formatDurationEstimate(etaMinutes) : null,
      viewsPerMin,
    };
  }, [page.recentPublications, page.snapshots, latest?.totalViews]);

  const chartData = useMemo(
    () =>
      filteredSnaps.map((snap) => ({
        time: formatAxisTime(snap.capturedAt, timeRange),
        fullTime: new Date(snap.capturedAt).toLocaleString('ru-RU'),
        subscribers: snap.subscribers,
        totalViews: snap.totalViews,
      })),
    [filteredSnaps, timeRange],
  );

  const postHistoryChartData = useMemo(() => {
    const withDates = [...page.recentPublications].reverse();
    return withDates.map((pub) => ({
      date: pub.publishedAt ? formatDateOnly(pub.publishedAt).slice(0, 5) : '—',
      fullTitle: pub.title,
      fullDate: pub.publishedAt ? formatDateOnly(pub.publishedAt) : 'без даты',
      views: pub.views ?? 0,
      likes: pub.likes ?? 0,
      comments: pub.comments ?? 0,
    }));
  }, [page.recentPublications]);

  const sortedFilteredPosts = useMemo(() => {
    const q = postSearch.trim().toLowerCase();
    const list = page.recentPublications.filter((pub) =>
      q ? pub.title.toLowerCase().includes(q) : true,
    );
    if (postSort === 'views') {
      return [...list].sort((a, b) => (b.views ?? 0) - (a.views ?? 0));
    }
    if (postSort === 'likes') {
      return [...list].sort((a, b) => (b.likes ?? 0) - (a.likes ?? 0));
    }
    if (postSort === 'er') {
      return [...list].sort(
        (a, b) => (calcEr(b.views, b.likes) ?? -1) - (calcEr(a.views, a.likes) ?? -1),
      );
    }
    return list;
  }, [page.recentPublications, postSearch, postSort]);

  const visiblePosts = showAllPosts ? sortedFilteredPosts : sortedFilteredPosts.slice(0, 15);
  const totalAvailable =
    page.totalPublicationsAvailable ??
    (page.platform === 'youtube' ? latest?.videosCount : latest?.postsCount) ??
    null;

  return (
    <div className="flex flex-col gap-4 animate-panel-in">
      <div className="surface-card p-5 flex flex-col gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <AvatarBox page={page} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-[11px] text-[#646973] dark:text-[#8B92A0] mb-0.5">
              <span
                className={
                  page.platform === 'youtube'
                    ? 'text-[#DC2626] dark:text-[#FF453A] font-bold'
                    : 'text-[#0077FF] dark:text-[#2E90FA] font-bold'
                }
              >
                {platformLabel(page.platform)}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono font-medium truncate">{page.handle}</span>
            </div>
            <h2 className="text-[18px] font-extrabold tracking-tight text-[#0E0F12] dark:text-[#F5F6FA] truncate">
              {page.title}
            </h2>
          </div>
          {safeHref && (
            <a
              href={safeHref}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Открыть страницу"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-2xl bg-[#F0F2F5] dark:bg-[#191C24] text-[#0E0F12] dark:text-[#F5F6FA] active:scale-[0.95] transition-transform shrink-0"
            >
              <ExternalLink className="w-4 h-4" />
            </a>
          )}
        </div>

        {page.lastError && (
          <div className="text-xs font-medium text-[#991B1B] dark:text-[#FCA5A5] bg-[#FEF2F2] dark:bg-[#2A1416] border border-[#FECACA] dark:border-[#5C2327] rounded-2xl px-4 py-3">
            {page.lastError}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div className="metric-well p-4">
            <div className="text-[11px] font-medium text-[#646973] dark:text-[#8B92A0] mb-1.5">
              Подписчики
            </div>
            <div className="text-[19px] leading-none text-[#0E0F12] dark:text-[#F5F6FA] overflow-hidden">
              <RollingNumber value={latest?.subscribers} />
            </div>
            <div className="font-mono font-semibold tabular-nums text-[11px] text-[#646973] dark:text-[#8B92A0] mt-2 truncate">
              {deltaSubs !== null ? (
                <span
                  className={
                    deltaSubs > 0
                      ? 'text-[#16A34A] dark:text-[#22C55E]'
                      : deltaSubs < 0
                        ? 'text-[#DC2626] dark:text-[#FF453A]'
                        : ''
                  }
                >
                  {formatDelta(deltaSubs)} · {timeRangeLabel(timeRange).toLowerCase()}
                </span>
              ) : (
                'живой снимок'
              )}
            </div>
          </div>

          <div className="metric-well p-4">
            <div className="text-[11px] font-medium text-[#646973] dark:text-[#8B92A0] mb-1.5">
              {page.platform === 'youtube' ? 'Просмотры (все)' : 'Охват ленты'}
            </div>
            <div className="text-[19px] leading-none text-[#0E0F12] dark:text-[#F5F6FA] overflow-hidden">
              <RollingNumber value={latest?.totalViews} />
            </div>
            <div className="font-mono font-semibold tabular-nums text-[11px] text-[#646973] dark:text-[#8B92A0] mt-2 truncate">
              {deltaViews !== null ? (
                <span
                  className={
                    deltaViews > 0
                      ? 'text-[#16A34A] dark:text-[#22C55E]'
                      : deltaViews < 0
                        ? 'text-[#DC2626] dark:text-[#FF453A]'
                        : ''
                  }
                >
                  {formatDelta(deltaViews)}
                </span>
              ) : (
                `ср. ${formatCount(analysis.avgViews)}`
              )}
            </div>
          </div>

          <div className="metric-well p-4">
            <div className="text-[11px] font-medium text-[#646973] dark:text-[#8B92A0] mb-1.5">
              {page.platform === 'youtube' ? 'Всего роликов' : 'Всего записей'}
            </div>
            <div className="text-[19px] leading-none text-[#0E0F12] dark:text-[#F5F6FA] overflow-hidden">
              <RollingNumber
                value={page.platform === 'youtube' ? latest?.videosCount : latest?.postsCount}
              />
            </div>
            <div className="text-[11px] text-[#646973] dark:text-[#8B92A0] mt-2 font-mono font-semibold tabular-nums">
              в архиве: {page.recentPublications.length}
            </div>
          </div>

          <div className="metric-well p-4">
            <div className="text-[11px] font-medium text-[#646973] dark:text-[#8B92A0] mb-1.5">
              Средний ER
            </div>
            <div className="text-[19px] leading-none text-[#0E0F12] dark:text-[#F5F6FA] overflow-hidden">
              {analysis.avgEr !== null ? (
                <RollingNumber value={analysis.avgEr} decimals={2} suffix="%" />
              ) : (
                <span className="font-num font-extrabold">—</span>
              )}
            </div>
            <div className="text-[11px] font-medium text-[#646973] dark:text-[#8B92A0] mt-2 truncate">
              {analysis.bestHourLabel ? `Пик: ${analysis.bestHourLabel}` : 'лайки / просм.'}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onRefreshPage(page.canonicalUrl)}
          disabled={refreshing}
          className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-2xl bg-[#F0F2F5] dark:bg-[#191C24] hover:bg-[#E4E7EC] dark:hover:bg-[#222631] text-[13px] font-bold text-[#0E0F12] dark:text-[#F5F6FA] active:scale-[0.97] transition-all disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          {refreshing ? 'Обновление…' : 'Обновить страницу'}
        </button>

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar -mx-1 px-1">
          {TIME_RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onTimeRangeChange(opt.id)}
              className={`min-h-[38px] px-3.5 text-xs font-bold rounded-xl transition-colors whitespace-nowrap shrink-0 ${
                timeRange === opt.id
                  ? 'bg-[#0E0F12] text-white dark:bg-[#F5F6FA] dark:text-[#090A0D]'
                  : 'bg-[#F0F2F5] text-[#646973] dark:bg-[#191C24] dark:text-[#8B92A0]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 bg-[#F0F2F5] dark:bg-[#191C24] rounded-2xl">
          {(
            [
              {id: 'subscribers', label: 'Подписчики'},
              {
                id: 'totalViews',
                label: page.platform === 'youtube' ? 'Просмотры' : 'Охват ленты',
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setChartMetric(tab.id)}
              className={`min-h-[38px] text-xs font-bold rounded-xl transition-colors whitespace-nowrap ${
                chartMetric === tab.id
                  ? 'bg-white text-[#0E0F12] shadow-xs dark:bg-[#090A0D] dark:text-[#F5F6FA]'
                  : 'text-[#646973] dark:text-[#8B92A0]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="h-[190px] w-full">
          {chartData.length < 2 ? (
            <div className="h-full flex flex-col items-center justify-center text-center border border-dashed border-[#D8DCE3] dark:border-white/12 rounded-2xl px-5 bg-[#FAFAFB] dark:bg-[#0D0F14]">
              <p className="text-sm font-bold text-[#0E0F12] dark:text-[#F5F6FA] mb-1">
                Снимок страницы сохранён
              </p>
              <p className="text-xs text-[#646973] dark:text-[#8B92A0] leading-relaxed">
                Сдвиньте ползунок скорости выше или нажмите «Обновить» — появится кривая роста.
              </p>
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{top: 8, right: 6, left: -12, bottom: 0}}>
                <defs>
                  <linearGradient id={`page-grad-${page.platform}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={accentColor} stopOpacity={isDark ? 0.32 : 0.22} />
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
                  formatter={(value) => [
                    formatCount(Number(value)),
                    chartMetric === 'subscribers' ? 'Подписчики' : 'Просмотры',
                  ]}
                />
                <Area
                  type="monotone"
                  dataKey={chartMetric}
                  stroke={accentColor}
                  strokeWidth={2.5}
                  fillOpacity={1}
                  fill={`url(#page-grad-${page.platform})`}
                  dot={{r: 3.5, fill: accentColor, strokeWidth: 0}}
                  activeDot={{r: 5.5, fill: accentColor}}
                  connectNulls
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* Professional Analytics Calculator */}
      <div className="surface-card p-5 flex flex-col gap-3.5">
        <div>
          <h3 className="text-[15px] font-bold tracking-tight text-[#0E0F12] dark:text-[#F5F6FA]">
            Вычислитель показателей
          </h3>
          <p className="text-xs text-[#646973] dark:text-[#8B92A0] mt-0.5">
            Точный расчёт по {page.recentPublications.length} загруженным публикациям
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="metric-well p-3.5">
            <div className="text-[11px] font-medium text-[#646973] dark:text-[#8B92A0]">
              Медиана просмотров
            </div>
            <div className="font-num font-extrabold text-[17px] text-[#0E0F12] dark:text-[#F5F6FA] mt-1">
              {calculator.medianViews !== null ? formatCompact(calculator.medianViews) : '—'}
            </div>
          </div>

          <div className="metric-well p-3.5">
            <div className="text-[11px] font-medium text-[#646973] dark:text-[#8B92A0]">
              ERR (все реакции)
            </div>
            <div className="font-num font-extrabold text-[17px] text-[#0E0F12] dark:text-[#F5F6FA] mt-1">
              {calculator.errPct !== null ? `${calculator.errPct.toFixed(2)}%` : '—'}
            </div>
          </div>

          <div className="metric-well p-3.5">
            <div className="text-[11px] font-medium text-[#646973] dark:text-[#8B92A0]">
              Доля «выстрелов» (×2)
            </div>
            <div className="font-num font-extrabold text-[17px] text-[#0E0F12] dark:text-[#F5F6FA] mt-1">
              {calculator.hitRatePct !== null ? `${calculator.hitRatePct.toFixed(0)}%` : '—'}
            </div>
          </div>

          <div className="metric-well p-3.5">
            <div className="text-[11px] font-medium text-[#646973] dark:text-[#8B92A0]">
              Темп выхода
            </div>
            <div className="font-num font-extrabold text-[17px] text-[#0E0F12] dark:text-[#F5F6FA] mt-1">
              {calculator.postsPerWeek !== null
                ? `${calculator.postsPerWeek.toFixed(1)}/нед`
                : '—'}
            </div>
          </div>
        </div>

        <div className="pt-2 border-t border-[#EAECEF] dark:border-white/8 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#646973] dark:text-[#8B92A0]">Лучший день и час</span>
            <span className="font-mono font-bold tabular-nums text-[#0E0F12] dark:text-[#F5F6FA]">
              {[calculator.bestDayLabel, analysis.bestHourLabel].filter(Boolean).join(' · ') || '—'}
            </span>
          </div>
          {analysis.bestPublication && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-[#646973] dark:text-[#8B92A0] shrink-0">Рекорд выборки</span>
              <span className="font-mono font-bold tabular-nums text-[#0E0F12] dark:text-[#F5F6FA] text-right truncate">
                {formatCount(analysis.bestPublication.views)}
                {analysis.bestMultiplier && analysis.bestMultiplier > 1.05
                  ? ` (×${analysis.bestMultiplier.toFixed(1)})`
                  : ''}
              </span>
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#646973] dark:text-[#8B92A0]">
              {calculator.milestoneTarget
                ? `До рубежа ${formatCompact(calculator.milestoneTarget)}`
                : 'Прогноз рубежа'}
            </span>
            <span className="font-mono font-bold tabular-nums text-[#0E0F12] dark:text-[#F5F6FA]">
              {calculator.etaLabel ?? 'нужен реальный рост'}
            </span>
          </div>
        </div>
      </div>

      <AiAuditPanel
        audit={page.aiAudit}
        loading={auditLoading}
        error={auditError}
        titleLabel={
          page.platform === 'youtube' ? 'ИИ-разбор канала' : 'ИИ-разбор страницы ВК'
        }
        onRunAudit={() => void handleRunAudit()}
      />

      {/* Full history depth loader + chronological bar chart */}
      <div className="surface-card p-5 flex flex-col gap-3.5">
        <div>
          <h3 className="text-[15px] font-bold tracking-tight text-[#0E0F12] dark:text-[#F5F6FA]">
            История публикаций за всё время
          </h3>
          <p className="text-xs text-[#646973] dark:text-[#8B92A0] mt-0.5">
            Загружено {page.recentPublications.length}
            {totalAvailable !== null ? ` из ${formatCount(totalAvailable)}` : ''} записей — выберите
            глубину архива
          </p>
        </div>

        <div className="grid grid-cols-4 gap-1.5">
          {depthOptions.map((limit) => {
            const active = page.recentPublications.length >= limit;
            const busy = loadingDepth === limit;
            return (
              <button
                key={limit}
                type="button"
                disabled={loadingDepth !== null}
                onClick={() => void handleLoadHistoryDepth(limit)}
                className={`min-h-[42px] rounded-xl font-num font-bold text-xs transition-all active:scale-[0.96] disabled:opacity-50 ${
                  active
                    ? 'bg-[#0E0F12] text-white dark:bg-[#F5F6FA] dark:text-[#090A0D]'
                    : 'bg-[#F0F2F5] text-[#0E0F12] dark:bg-[#191C24] dark:text-[#F5F6FA]'
                }`}
              >
                {busy ? '…' : limit}
              </button>
            );
          })}
        </div>

        {depthError && (
          <div className="text-xs font-medium text-[#991B1B] dark:text-[#FCA5A5] bg-[#FEF2F2] dark:bg-[#2A1416] border border-[#FECACA] dark:border-[#5C2327] rounded-2xl px-4 py-2.5">
            {depthError}
          </div>
        )}

        {page.recentPublications.length >= 2 && (
          <>
            <div className="grid grid-cols-3 gap-1 p-1 bg-[#F0F2F5] dark:bg-[#191C24] rounded-2xl">
              {(
                [
                  {id: 'views', label: 'Просмотры'},
                  {id: 'likes', label: 'Лайки'},
                  {id: 'comments', label: 'Комменты'},
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPostMetric(tab.id)}
                  className={`min-h-[36px] text-xs font-bold rounded-xl transition-colors whitespace-nowrap ${
                    postMetric === tab.id
                      ? 'bg-white text-[#0E0F12] shadow-xs dark:bg-[#090A0D] dark:text-[#F5F6FA]'
                      : 'text-[#646973] dark:text-[#8B92A0]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="h-[200px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={postHistoryChartData}
                  margin={{top: 8, right: 4, left: -12, bottom: 0}}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                  <XAxis
                    dataKey="date"
                    tick={{
                      fontSize: 9,
                      fill: tickColor,
                      fontFamily: 'JetBrains Mono',
                      fontWeight: 600,
                    }}
                    axisLine={{stroke: gridStroke}}
                    tickLine={false}
                    interval="preserveStartEnd"
                  />
                  <YAxis
                    tickFormatter={(v) => formatCompact(Number(v))}
                    tick={{
                      fontSize: 10,
                      fill: tickColor,
                      fontFamily: 'JetBrains Mono',
                      fontWeight: 600,
                    }}
                    axisLine={false}
                    tickLine={false}
                    width={48}
                  />
                  <Tooltip
                    cursor={{fill: isDark ? 'rgba(255,255,255,0.06)' : '#F2F4F7'}}
                    contentStyle={tooltipStyle}
                    labelFormatter={(_label, payload) => {
                      const row = payload?.[0]?.payload;
                      return row ? `${row.fullDate} · ${String(row.fullTitle).slice(0, 42)}` : '';
                    }}
                    formatter={(value) => [
                      formatCount(Number(value)),
                      postMetric === 'views'
                        ? 'Просмотры'
                        : postMetric === 'likes'
                          ? 'Лайки'
                          : 'Комментарии',
                    ]}
                  />
                  <Bar
                    dataKey={postMetric}
                    fill={accentColor}
                    radius={[3, 3, 0, 0]}
                    maxBarSize={18}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </>
        )}
      </div>

      <div className="surface-card overflow-hidden">
        <div className="p-4 border-b border-[#EAECEF] dark:border-white/8 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[15px] font-bold tracking-tight text-[#0E0F12] dark:text-[#F5F6FA]">
              {page.platform === 'youtube' ? 'Все видео' : 'Все публикации'}
            </h3>
            <span className="text-xs font-num font-bold text-[#646973] dark:text-[#8B92A0]">
              {sortedFilteredPosts.length} шт.
            </span>
          </div>

          {page.recentPublications.length > 0 && (
            <>
              <div className="text-[11px] font-mono font-semibold tabular-nums text-[#646973] dark:text-[#8B92A0]">
                Сумма: {formatCount(calculator.totalViews)} просм. ·{' '}
                {formatCount(calculator.totalLikes)} лайк. ·{' '}
                {formatCount(calculator.totalComments)} комм.
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-[#8B92A0] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={postSearch}
                  onChange={(e) => setPostSearch(e.target.value)}
                  placeholder="Найти пост или видео…"
                  className="w-full min-h-[42px] pl-10 pr-3 text-xs font-medium text-[#0E0F12] dark:text-[#F5F6FA] bg-[#F3F4F7] dark:bg-[#181B23] border border-transparent focus:border-[#0E0F12]/20 dark:focus:border-white/25 rounded-2xl focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {(
                  [
                    {id: 'newest', label: 'Новые'},
                    {id: 'views', label: 'Просмотры'},
                    {id: 'likes', label: 'Лайки'},
                    {id: 'er', label: 'ER %'},
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPostSort(opt.id)}
                    className={`min-h-[34px] px-3 text-[11px] font-bold rounded-xl whitespace-nowrap shrink-0 transition-colors ${
                      postSort === opt.id
                        ? 'bg-[#0E0F12] text-white dark:bg-[#F5F6FA] dark:text-[#090A0D]'
                        : 'bg-[#F0F2F5] text-[#646973] dark:bg-[#191C24] dark:text-[#8B92A0]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        {sortedFilteredPosts.length === 0 ? (
          <div className="py-10 px-4 text-center text-xs font-medium text-[#646973] dark:text-[#8B92A0]">
            {page.recentPublications.length === 0
              ? 'Публикации не найдены или стена закрыта.'
              : 'По вашему запросу ничего не найдено.'}
          </div>
        ) : (
          <>
            <ul className="divide-y divide-[#F0F1F4] dark:divide-white/6">
              {visiblePosts.map((pub) => {
                const isTracked = trackedUrls.has(pub.canonicalUrl);
                const sharePct =
                  calculator.totalViews > 0 && pub.views !== null
                    ? ((pub.views / calculator.totalViews) * 100).toFixed(1)
                    : null;
                return (
                  <li key={pub.objectId} className="p-3.5 flex items-start gap-3">
                    <PubThumb url={pub.thumbnailUrl} alt={pub.title} platform={pub.platform} />
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-semibold text-[#0E0F12] dark:text-[#F5F6FA] line-clamp-2 leading-snug">
                        {pub.title}
                      </div>
                      <div className="text-[12px] font-mono font-bold tabular-nums text-[#0E0F12] dark:text-[#E2E6F0] mt-1">
                        {formatCount(pub.views)} просм.
                        {sharePct !== null ? (
                          <span className="text-[#646973] dark:text-[#8B92A0] font-semibold">
                            {' '}
                            ({sharePct}%)
                          </span>
                        ) : null}
                      </div>
                      <div className="text-[11px] font-mono font-semibold tabular-nums text-[#646973] dark:text-[#8B92A0] mt-0.5">
                        {formatCount(pub.likes)} лайк. · {formatCount(pub.comments)} комм. · ER{' '}
                        {formatEr(pub.views, pub.likes)} · {formatDateOnly(pub.publishedAt)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onTrackPublication(pub.canonicalUrl)}
                      disabled={isTracked}
                      aria-label={isTracked ? 'В списке' : 'Отслеживать'}
                      className={`min-h-[42px] min-w-[42px] rounded-xl text-xs font-bold shrink-0 inline-flex items-center justify-center active:scale-[0.95] transition-transform ${
                        isTracked
                          ? 'text-[#16A34A] dark:text-[#22C55E] bg-[#F0FDF4] dark:bg-[#102619]'
                          : 'text-[#0E0F12] dark:text-[#F5F6FA] bg-[#F0F2F5] dark:bg-[#191C24]'
                      }`}
                    >
                      {isTracked ? '✓' : <Plus className="w-4 h-4" />}
                    </button>
                  </li>
                );
              })}
            </ul>

            {sortedFilteredPosts.length > 15 && (
              <div className="p-3.5 border-t border-[#EAECEF] dark:border-white/8">
                <button
                  type="button"
                  onClick={() => setShowAllPosts((v) => !v)}
                  className="w-full min-h-[44px] rounded-2xl bg-[#F0F2F5] dark:bg-[#191C24] text-xs font-bold text-[#0E0F12] dark:text-[#F5F6FA] active:scale-[0.97] transition-transform"
                >
                  {showAllPosts
                    ? 'Свернуть список'
                    : `Показать все (${sortedFilteredPosts.length})`}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
