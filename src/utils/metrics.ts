import type {PagePublication, SnapshotPoint, TimeRange, TrackedItem} from '../types';

export const TIME_RANGE_OPTIONS: ReadonlyArray<{id: TimeRange; label: string; ms: number | null}> = [
  {id: '1h', label: '1 час', ms: 60 * 60 * 1000},
  {id: '24h', label: '24 часа', ms: 24 * 60 * 60 * 1000},
  {id: '7d', label: '7 дней', ms: 7 * 24 * 60 * 60 * 1000},
  {id: '30d', label: '30 дней', ms: 30 * 24 * 60 * 60 * 1000},
  {id: 'all', label: 'Всё время', ms: null},
];

export function timeRangeLabel(range: TimeRange): string {
  return TIME_RANGE_OPTIONS.find((opt) => opt.id === range)?.label ?? 'Всё время';
}

export function filterByTimeRange<T extends {capturedAt: string}>(
  points: T[],
  range: TimeRange,
): T[] {
  const option = TIME_RANGE_OPTIONS.find((opt) => opt.id === range);
  if (!option || option.ms === null) return points;
  const cutoff = Date.now() - option.ms;
  return points.filter((p) => {
    const t = new Date(p.capturedAt).getTime();
    return Number.isFinite(t) && t >= cutoff;
  });
}

export function formatCount(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('ru-RU').format(value);
}

export function formatCompact(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('ru-RU', {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(value);
}

export function formatDelta(value: number | null): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  if (value === 0) return '0';
  const sign = value > 0 ? '+' : '';
  return `${sign}${new Intl.NumberFormat('ru-RU').format(value)}`;
}

export function calcEr(views: number | null | undefined, likes: number | null | undefined): number | null {
  if (typeof views !== 'number' || typeof likes !== 'number' || views <= 0) return null;
  return (likes / views) * 100;
}

export function formatEr(views: number | null | undefined, likes: number | null | undefined): string {
  const er = calcEr(views, likes);
  if (er === null) return '—';
  return `${er.toFixed(er >= 10 ? 1 : 2)}%`;
}

export function formatTimeShort(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatAxisTime(iso: string, range: TimeRange): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  if (range === '1h' || range === '24h') {
    return date.toLocaleTimeString('ru-RU', {hour: '2-digit', minute: '2-digit'});
  }
  return date.toLocaleDateString('ru-RU', {day: '2-digit', month: '2-digit'});
}

export function formatDateTimeShort(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatDateOnly(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function platformLabel(platform: 'youtube' | 'vk'): string {
  return platform === 'youtube' ? 'YouTube' : 'ВКонтакте';
}

export function kindLabel(kind: 'video' | 'post'): string {
  return kind === 'video' ? 'Видео' : 'Пост';
}

export function safeExternalUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export interface ItemStats {
  latest: SnapshotPoint | null;
  firstInRange: SnapshotPoint | null;
  deltaViews: number | null;
  deltaLikes: number | null;
  deltaComments: number | null;
  viewsPerMinute: number | null;
}

export function computeItemStats(item: TrackedItem, range: TimeRange = 'all'): ItemStats {
  const filtered = filterByTimeRange(item.snapshots, range);
  const len = filtered.length;
  if (len === 0) {
    return {
      latest: item.snapshots[item.snapshots.length - 1] ?? null,
      firstInRange: null,
      deltaViews: null,
      deltaLikes: null,
      deltaComments: null,
      viewsPerMinute: null,
    };
  }
  const latest = filtered[len - 1];
  const firstInRange = len > 1 ? filtered[0] : null;

  const deltaViews =
    firstInRange && latest.views !== null && firstInRange.views !== null
      ? latest.views - firstInRange.views
      : null;
  const deltaLikes =
    firstInRange && latest.likes !== null && firstInRange.likes !== null
      ? latest.likes - firstInRange.likes
      : null;
  const deltaComments =
    firstInRange && latest.comments !== null && firstInRange.comments !== null
      ? latest.comments - firstInRange.comments
      : null;

  let viewsPerMinute: number | null = null;
  if (firstInRange && deltaViews !== null) {
    const elapsedMin =
      (new Date(latest.capturedAt).getTime() - new Date(firstInRange.capturedAt).getTime()) /
      60_000;
    if (elapsedMin > 0.05) {
      viewsPerMinute = deltaViews / elapsedMin;
    }
  }

  return {latest, firstInRange, deltaViews, deltaLikes, deltaComments, viewsPerMinute};
}

export interface PageAnalysis {
  avgViews: number | null;
  avgEr: number | null;
  bestPublication: PagePublication | null;
  bestMultiplier: number | null;
  bestHourLabel: string | null;
}

export function analyzePagePublications(publications: PagePublication[]): PageAnalysis {
  if (publications.length === 0) {
    return {
      avgViews: null,
      avgEr: null,
      bestPublication: null,
      bestMultiplier: null,
      bestHourLabel: null,
    };
  }

  const withViews = publications.filter((p) => typeof p.views === 'number' && p.views >= 0);
  const avgViews =
    withViews.length > 0
      ? Math.round(withViews.reduce((sum, p) => sum + (p.views ?? 0), 0) / withViews.length)
      : null;

  const ers = publications
    .map((p) => calcEr(p.views, p.likes))
    .filter((v): v is number => v !== null);
  const avgEr = ers.length > 0 ? ers.reduce((a, b) => a + b, 0) / ers.length : null;

  const bestPublication =
    withViews.length > 0
      ? [...withViews].sort((a, b) => (b.views ?? 0) - (a.views ?? 0))[0]
      : null;

  const bestMultiplier =
    bestPublication && avgViews && avgViews > 0 && bestPublication.views !== null
      ? bestPublication.views / avgViews
      : null;

  const hourBuckets = new Map<number, {sum: number; count: number}>();
  for (const pub of withViews) {
    if (!pub.publishedAt) continue;
    const date = new Date(pub.publishedAt);
    if (Number.isNaN(date.getTime())) continue;
    const hour = date.getHours();
    const prev = hourBuckets.get(hour) ?? {sum: 0, count: 0};
    hourBuckets.set(hour, {sum: prev.sum + (pub.views ?? 0), count: prev.count + 1});
  }

  let bestHour: number | null = null;
  let bestHourAvg = -1;
  for (const [hour, bucket] of hourBuckets.entries()) {
    const avg = bucket.sum / bucket.count;
    if (avg > bestHourAvg) {
      bestHourAvg = avg;
      bestHour = hour;
    }
  }

  const bestHourLabel =
    bestHour !== null
      ? `${String(bestHour).padStart(2, '0')}:00–${String((bestHour + 1) % 24).padStart(2, '0')}:00`
      : null;

  return {avgViews, avgEr, bestPublication, bestMultiplier, bestHourLabel};
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const formulaSafe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${formulaSafe.replace(/"/g, '""')}"`;
}

export function exportSnapshotsCsv(items: TrackedItem[]): void {
  const header = [
    'Время замера',
    'Площадка',
    'Тип',
    'ID объекта',
    'Автор',
    'Заголовок',
    'Просмотры',
    'Прирост просмотров',
    'Лайки',
    'Прирост лайков',
    'Комментарии',
    'Репосты',
    'ER %',
    'Ссылка',
  ];

  const rows: string[] = [header.map(escapeCsvCell).join(';')];

  for (const item of items) {
    let prev: SnapshotPoint | null = null;
    for (const snap of item.snapshots) {
      const dViews =
        prev && snap.views !== null && prev.views !== null ? snap.views - prev.views : '';
      const dLikes =
        prev && snap.likes !== null && prev.likes !== null ? snap.likes - prev.likes : '';
      const er = calcEr(snap.views, snap.likes);

      rows.push(
        [
          formatDateTimeShort(snap.capturedAt),
          platformLabel(item.platform),
          kindLabel(item.kind),
          item.objectId,
          item.author,
          item.title,
          snap.views ?? '',
          dViews,
          snap.likes ?? '',
          dLikes,
          snap.comments ?? '',
          snap.reposts ?? '',
          er === null ? '' : er.toFixed(2),
          item.canonicalUrl,
        ]
          .map(escapeCsvCell)
          .join(';'),
      );
      prev = snap;
    }
  }

  const blob = new Blob([`\uFEFF${rows.join('\n')}`], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `puls-metrik-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
