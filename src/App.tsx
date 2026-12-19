import {useCallback, useEffect, useMemo, useRef, useState, type FormEvent} from 'react';
import {
  Home,
  Moon,
  Plus,
  PlusCircle,
  RefreshCw,
  Settings,
  Sun,
  Trash2,
} from 'lucide-react';
import {CadenceSlider} from './components/CadenceSlider';
import {MetricsChart} from './components/MetricsChart';
import {OfflineBanner} from './components/OfflineBanner';
import {PageOverviewCard} from './components/PageOverviewCard';
import {RollingNumber} from './components/RollingNumber';
import {SetupGuide} from './components/SetupGuide';
import type {
  AiAuditResult,
  ConfigStatus,
  MetricSnapshot,
  PagePublication,
  PageSnapshot,
  TimeRange,
  TrackedItem,
  TrackedPage,
} from './types';
import {
  calcEr,
  computeItemStats,
  formatCount,
  formatDelta,
  kindLabel,
  platformLabel,
  safeExternalUrl,
  timeRangeLabel,
} from './utils/metrics';

type MobileTab = 'home' | 'connect' | 'settings';

const ITEMS_STORAGE_KEY = 'puls_metrik_items_v1';
const PAGES_STORAGE_KEY = 'puls_metrik_pages_v1';
const THEME_STORAGE_KEY = 'puls_metrik_theme_v1';
const INTERVAL_MS_STORAGE_KEY = 'puls_metrik_interval_ms_v1';
const MAX_SNAPSHOTS_PER_ENTRY = 240;

type SelectionTarget = {type: 'page'; key: string} | {type: 'item'; key: string} | null;

function loadStoredTheme(): boolean {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) !== 'light';
  } catch {
    return true;
  }
}

function loadStoredIntervalMs(): number {
  try {
    const raw = localStorage.getItem(INTERVAL_MS_STORAGE_KEY);
    if (raw === null) return 15000;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 15000;
  } catch {
    return 15000;
  }
}

function loadStoredItems(): TrackedItem[] {
  try {
    const raw = localStorage.getItem(ITEMS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (entry): entry is TrackedItem =>
          entry &&
          typeof entry.key === 'string' &&
          (entry.platform === 'youtube' || entry.platform === 'vk') &&
          typeof entry.canonicalUrl === 'string' &&
          safeExternalUrl(entry.canonicalUrl) !== null &&
          Array.isArray(entry.snapshots),
      )
      .map((entry) => ({
        ...entry,
        canonicalUrl: safeExternalUrl(entry.canonicalUrl)!,
        thumbnailUrl:
          typeof entry.thumbnailUrl === 'string' ? (safeExternalUrl(entry.thumbnailUrl) ?? '') : '',
      }));
  } catch {
    return [];
  }
}

function loadStoredPages(): TrackedPage[] {
  try {
    const raw = localStorage.getItem(PAGES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (entry): entry is TrackedPage =>
          entry &&
          typeof entry.key === 'string' &&
          (entry.platform === 'youtube' || entry.platform === 'vk') &&
          typeof entry.canonicalUrl === 'string' &&
          safeExternalUrl(entry.canonicalUrl) !== null &&
          Array.isArray(entry.snapshots),
      )
      .map((entry) => ({
        ...entry,
        canonicalUrl: safeExternalUrl(entry.canonicalUrl)!,
        avatarUrl:
          typeof entry.avatarUrl === 'string' ? (safeExternalUrl(entry.avatarUrl) ?? '') : '',
        recentPublications: Array.isArray(entry.recentPublications)
          ? entry.recentPublications
              .filter(
                (pub) =>
                  pub &&
                  typeof pub.canonicalUrl === 'string' &&
                  safeExternalUrl(pub.canonicalUrl) !== null,
              )
              .map((pub) => ({
                ...pub,
                canonicalUrl: safeExternalUrl(pub.canonicalUrl)!,
                thumbnailUrl:
                  typeof pub.thumbnailUrl === 'string'
                    ? (safeExternalUrl(pub.thumbnailUrl) ?? '')
                    : '',
              }))
          : [],
      }));
  } catch {
    return [];
  }
}

const SAME_POINT_WINDOW_MS = 30_000;

function mergeSnapshotIntoItems(prevItems: TrackedItem[], snap: MetricSnapshot): TrackedItem[] {
  const key = `${snap.platform}:${snap.kind}:${snap.objectId}`;
  const point = {
    capturedAt: snap.capturedAt,
    views: snap.views,
    likes: snap.likes,
    comments: snap.comments,
    reposts: snap.reposts,
  };

  const existingIdx = prevItems.findIndex((item) => item.key === key);
  if (existingIdx === -1) {
    return [
      {
        key,
        platform: snap.platform,
        kind: snap.kind,
        objectId: snap.objectId,
        title: snap.title,
        author: snap.author,
        canonicalUrl: snap.canonicalUrl,
        thumbnailUrl: snap.thumbnailUrl,
        publishedAt: snap.publishedAt,
        addedAt: snap.capturedAt,
        lastError: null,
        snapshots: [point],
      },
      ...prevItems,
    ];
  }

  return prevItems.map((item, idx) => {
    if (idx !== existingIdx) return item;
    const prevLast = item.snapshots[item.snapshots.length - 1];
    const unchanged =
      prevLast &&
      prevLast.views === point.views &&
      prevLast.likes === point.likes &&
      prevLast.comments === point.comments &&
      prevLast.reposts === point.reposts &&
      new Date(point.capturedAt).getTime() - new Date(prevLast.capturedAt).getTime() <
        SAME_POINT_WINDOW_MS;

    if (unchanged && !item.lastError) {
      return item;
    }

    const nextSnapshots = unchanged
      ? [...item.snapshots.slice(0, -1), point]
      : [...item.snapshots, point].slice(-MAX_SNAPSHOTS_PER_ENTRY);

    return {
      ...item,
      title: snap.title,
      author: snap.author,
      canonicalUrl: snap.canonicalUrl,
      thumbnailUrl: snap.thumbnailUrl || item.thumbnailUrl,
      publishedAt: snap.publishedAt || item.publishedAt,
      lastError: null,
      snapshots: nextSnapshots,
    };
  });
}

function publicationsLookSame(a: PagePublication[], b: PagePublication[]): boolean {
  if (a.length !== b.length) return false;
  if (a.length === 0) return true;
  const check = Math.min(a.length, 10);
  for (let i = 0; i < check; i += 1) {
    if (
      a[i].objectId !== b[i].objectId ||
      a[i].views !== b[i].views ||
      a[i].likes !== b[i].likes ||
      a[i].comments !== b[i].comments ||
      a[i].reposts !== b[i].reposts
    ) {
      return false;
    }
  }
  return true;
}

function mergeSnapshotIntoPages(prevPages: TrackedPage[], snap: PageSnapshot): TrackedPage[] {
  const key = `page:${snap.platform}:${snap.pageId}`;
  const point = {
    capturedAt: snap.capturedAt,
    subscribers: snap.subscribers,
    totalViews: snap.totalViews,
    videosCount: snap.videosCount,
    postsCount: snap.postsCount,
  };

  const existingIdx = prevPages.findIndex((p) => p.key === key);
  if (existingIdx === -1) {
    return [
      {
        key,
        platform: snap.platform,
        pageId: snap.pageId,
        title: snap.title,
        handle: snap.handle,
        canonicalUrl: snap.canonicalUrl,
        avatarUrl: snap.avatarUrl,
        addedAt: snap.capturedAt,
        lastError: null,
        recentPublications: snap.recentPublications,
        snapshots: [point],
      },
      ...prevPages,
    ];
  }

  return prevPages.map((p, idx) => {
    if (idx !== existingIdx) return p;

    const prevLast = p.snapshots[p.snapshots.length - 1];
    const statsUnchanged =
      prevLast &&
      prevLast.subscribers === point.subscribers &&
      prevLast.totalViews === point.totalViews &&
      prevLast.videosCount === point.videosCount &&
      prevLast.postsCount === point.postsCount &&
      new Date(point.capturedAt).getTime() - new Date(prevLast.capturedAt).getTime() <
        SAME_POINT_WINDOW_MS;

    const pubsSame =
      p.recentPublications.length === snap.recentPublications.length
        ? publicationsLookSame(p.recentPublications, snap.recentPublications)
        : false;

    if (statsUnchanged && pubsSame && !p.lastError) {
      return p;
    }

    // Preserve deeper archive if user already loaded > fresh batch
    const nextPubs =
      p.recentPublications.length > snap.recentPublications.length
        ? (() => {
            const freshById = new Map(snap.recentPublications.map((pub) => [pub.objectId, pub]));
            let changedAny = false;
            const updated = p.recentPublications.map((pub) => {
              const fresh = freshById.get(pub.objectId);
              if (!fresh) return pub;
              if (
                fresh.views === pub.views &&
                fresh.likes === pub.likes &&
                fresh.comments === pub.comments &&
                fresh.reposts === pub.reposts
              ) {
                return pub;
              }
              changedAny = true;
              return fresh;
            });
            const knownIds = new Set(updated.map((pub) => pub.objectId));
            const brandNew = snap.recentPublications.filter((pub) => !knownIds.has(pub.objectId));
            if (!changedAny && brandNew.length === 0) return p.recentPublications;
            return [...brandNew, ...updated];
          })()
        : pubsSame
          ? p.recentPublications
          : snap.recentPublications;

    const nextSnapshots = statsUnchanged
      ? [...p.snapshots.slice(0, -1), point]
      : [...p.snapshots, point].slice(-MAX_SNAPSHOTS_PER_ENTRY);

    return {
      ...p,
      title: snap.title,
      handle: snap.handle,
      canonicalUrl: snap.canonicalUrl,
      avatarUrl: snap.avatarUrl || p.avatarUrl,
      lastError: null,
      recentPublications: nextPubs,
      snapshots: nextSnapshots,
    };
  });
}

function MiniMedia({
  src,
  alt,
  platform,
  round,
}: {
  src: string;
  alt: string;
  platform: 'youtube' | 'vk';
  round?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const shape = round ? 'w-11 h-11 rounded-full' : 'w-12 h-9 rounded-xl';

  if (!src || failed) {
    return (
      <div
        className={`${shape} shrink-0 flex items-center justify-center text-[10px] font-num font-extrabold ${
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
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${shape} object-cover shrink-0 bg-[#E6E8ED] dark:bg-[#1E222D]`}
    />
  );
}

type ApiSingleResponse =
  | {targetType: 'item'; snapshot: MetricSnapshot}
  | {targetType: 'page'; pageSnapshot: PageSnapshot}
  | {error?: string};

export default function App() {
  const [activeTab, setActiveTab] = useState<MobileTab>('home');
  const [isDark, setIsDark] = useState<boolean>(() => loadStoredTheme());
  const [timeRange, setTimeRange] = useState<TimeRange>('all');
  const [config, setConfig] = useState<ConfigStatus | null>(null);
  const [checkingConfig, setCheckingConfig] = useState(false);

  const [pages, setPages] = useState<TrackedPage[]>(() => loadStoredPages());
  const [items, setItems] = useState<TrackedItem[]>(() => loadStoredItems());
  const [selection, setSelection] = useState<SelectionTarget>(() => {
    const p = loadStoredPages();
    if (p.length > 0) return {type: 'page', key: p[0].key};
    const i = loadStoredItems();
    if (i.length > 0) return {type: 'item', key: i[0].key};
    return null;
  });

  const [urlInput, setUrlInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [refreshingKey, setRefreshingKey] = useState<string | null>(null);
  const [intervalMs, setIntervalMs] = useState<number>(() => loadStoredIntervalMs());
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);
  const [sweepKey, setSweepKey] = useState(0);

  const itemsRef = useRef<TrackedItem[]>(items);
  itemsRef.current = items;
  const pagesRef = useRef<TrackedPage[]>(pages);
  pagesRef.current = pages;
  const inFlightRef = useRef(false);
  const backoffMsRef = useRef(0);
  const lastSweepAtRef = useRef(0);

  const triggerSweep = useCallback(() => {
    const now = Date.now();
    if (now - lastSweepAtRef.current < 2000) return;
    lastSweepAtRef.current = now;
    setSweepKey((k) => k + 1);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
    } catch {
      // Ignore storage error
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', isDark ? '#090A0D' : '#F4F5F7');
    }
  }, [isDark]);

  useEffect(() => {
    try {
      localStorage.setItem(INTERVAL_MS_STORAGE_KEY, String(intervalMs));
    } catch {
      // Ignore storage error
    }
    backoffMsRef.current = 0;
  }, [intervalMs]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(ITEMS_STORAGE_KEY, JSON.stringify(items));
      } catch {
        // Ignore quota errors
      }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [items]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(PAGES_STORAGE_KEY, JSON.stringify(pages));
      } catch {
        // If deep archive exceeds localStorage quota, persist compact 100-post slice
        try {
          const trimmed = pages.map((p) => ({
            ...p,
            recentPublications: p.recentPublications.slice(0, 100),
          }));
          localStorage.setItem(PAGES_STORAGE_KEY, JSON.stringify(trimmed));
        } catch {
          // Ignore quota errors
        }
      }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [pages]);

  const fetchConfigStatus = useCallback(async () => {
    setCheckingConfig(true);
    try {
      const res = await fetch('/api/config-status', {cache: 'no-store'});
      if (res.ok) setConfig((await res.json()) as ConfigStatus);
    } catch {
      // Ignore transient network hiccup
    } finally {
      setCheckingConfig(false);
    }
  }, []);

  useEffect(() => {
    void fetchConfigStatus();
  }, [fetchConfigStatus]);

  const ingestTarget = useCallback(async (rawUrl: string): Promise<boolean> => {
    setFormError(null);
    const t0 = performance.now();
    const res = await fetch('/api/metrics', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({url: rawUrl}),
    });
    const elapsed = Math.round(performance.now() - t0);
    const data = (await res.json().catch(() => null)) as ApiSingleResponse | null;

    if (!res.ok || !data || !('targetType' in data)) {
      const msg =
        (data && 'error' in data && data.error) || 'Не удалось получить данные по этой ссылке.';
      setFormError(msg);
      return false;
    }

    setLastLatencyMs(elapsed);
    triggerSweep();

    if (data.targetType === 'page') {
      const key = `page:${data.pageSnapshot.platform}:${data.pageSnapshot.pageId}`;
      setPages((prev) => mergeSnapshotIntoPages(prev, data.pageSnapshot));
      setSelection({type: 'page', key});
      setActiveTab('home');
      return true;
    }

    const key = `${data.snapshot.platform}:${data.snapshot.kind}:${data.snapshot.objectId}`;
    setItems((prev) => mergeSnapshotIntoItems(prev, data.snapshot));
    setSelection({type: 'item', key});
    setActiveTab('home');
    return true;
  }, [triggerSweep]);

  const handleAddSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed) {
      setFormError('Вставьте ссылку на канал, страницу, видео или пост.');
      return;
    }
    setSubmitting(true);
    try {
      const ok = await ingestTarget(trimmed);
      if (ok) setUrlInput('');
    } catch {
      setFormError('Нет ответа от сервера. Проверьте интернет.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRefreshOne = useCallback(async (url: string, key: string, type: 'page' | 'item') => {
    setRefreshingKey(key);
    try {
      const t0 = performance.now();
      const res = await fetch('/api/metrics', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({url}),
      });
      const elapsed = Math.round(performance.now() - t0);
      const data = (await res.json().catch(() => null)) as ApiSingleResponse | null;

      if (!res.ok || !data || !('targetType' in data)) {
        const msg = (data && 'error' in data && data.error) || 'Ошибка обновления.';
        if (type === 'page') {
          setPages((prev) => prev.map((p) => (p.key === key ? {...p, lastError: msg} : p)));
        } else {
          setItems((prev) => prev.map((i) => (i.key === key ? {...i, lastError: msg} : i)));
        }
        return;
      }

      setLastLatencyMs(elapsed);
      triggerSweep();

      if (data.targetType === 'page') {
        setPages((prev) => mergeSnapshotIntoPages(prev, data.pageSnapshot));
      } else {
        setItems((prev) => mergeSnapshotIntoItems(prev, data.snapshot));
      }
    } catch {
      const msg = 'Нет ответа от сервера.';
      if (type === 'page') {
        setPages((prev) => prev.map((p) => (p.key === key ? {...p, lastError: msg} : p)));
      } else {
        setItems((prev) => prev.map((i) => (i.key === key ? {...i, lastError: msg} : i)));
      }
    } finally {
      setRefreshingKey(null);
    }
  }, [triggerSweep]);

  const totalTracked = pages.length + items.length;

  const handleRefreshAll = useCallback(async (silent = false) => {
    if (inFlightRef.current) return;
    const urls = [
      ...pagesRef.current.map((p) => p.canonicalUrl),
      ...itemsRef.current.map((i) => i.canonicalUrl),
    ].slice(0, 15);
    if (urls.length === 0) return;

    inFlightRef.current = true;
    if (!silent) setRefreshingAll(true);
    try {
      const t0 = performance.now();
      const res = await fetch('/api/metrics/batch', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({urls}),
      });
      const elapsed = Math.round(performance.now() - t0);

      if (res.status === 429) {
        backoffMsRef.current = 5000;
        return;
      }

      const data = (await res.json().catch(() => null)) as {
        results?: Array<
          | {ok: true; url: string; targetType: 'item'; snapshot: MetricSnapshot}
          | {ok: true; url: string; targetType: 'page'; pageSnapshot: PageSnapshot}
          | {ok: false; url: string; error: string}
        >;
      } | null;

      if (!res.ok || !Array.isArray(data?.results)) return;

      backoffMsRef.current = 0;
      setLastLatencyMs(elapsed);

      let nextItems = itemsRef.current;
      let nextPages = pagesRef.current;
      let hitRateLimit = false;
      let anyChanged = false;

      for (const r of data.results) {
        if (r.ok && r.targetType === 'page') {
          const updated = mergeSnapshotIntoPages(nextPages, r.pageSnapshot);
          if (updated.some((p, i) => p !== nextPages[i])) anyChanged = true;
          nextPages = updated;
        } else if (r.ok && r.targetType === 'item') {
          const updated = mergeSnapshotIntoItems(nextItems, r.snapshot);
          if (updated.some((it, i) => it !== nextItems[i])) anyChanged = true;
          nextItems = updated;
        } else if (!r.ok) {
          if (/Слишком много|лимит/i.test(r.error)) hitRateLimit = true;
          nextPages = nextPages.map((p) =>
            p.canonicalUrl === r.url ? {...p, lastError: r.error} : p,
          );
          nextItems = nextItems.map((i) =>
            i.canonicalUrl === r.url ? {...i, lastError: r.error} : i,
          );
          anyChanged = true;
        }
      }

      if (hitRateLimit) backoffMsRef.current = 5000;

      if (anyChanged) {
        setPages(nextPages);
        setItems(nextItems);
        triggerSweep();
      }
    } catch {
      backoffMsRef.current = 3000;
    } finally {
      inFlightRef.current = false;
      if (!silent) setRefreshingAll(false);
    }
  }, [triggerSweep]);

  // Non-overlapping setTimeout polling loop supporting down to 250ms cadence
  useEffect(() => {
    if (intervalMs <= 0 || totalTracked === 0) return;
    let cancelled = false;
    let timerId: number | undefined;

    const tick = async () => {
      if (cancelled) return;
      if (!document.hidden) {
        await handleRefreshAll(intervalMs < 2000);
      }
      if (cancelled) return;
      const delay = Math.max(intervalMs, backoffMsRef.current);
      timerId = window.setTimeout(() => void tick(), delay);
    };

    timerId = window.setTimeout(() => void tick(), intervalMs);
    return () => {
      cancelled = true;
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, [intervalMs, totalTracked, handleRefreshAll]);

  const handleRemovePage = (key: string) => {
    setPages((prev) => {
      const next = prev.filter((p) => p.key !== key);
      if (selection?.type === 'page' && selection.key === key) {
        if (next.length > 0) setSelection({type: 'page', key: next[0].key});
        else if (itemsRef.current.length > 0)
          setSelection({type: 'item', key: itemsRef.current[0].key});
        else setSelection(null);
      }
      return next;
    });
  };

  const handleRemoveItem = (key: string) => {
    setItems((prev) => {
      const next = prev.filter((i) => i.key !== key);
      if (selection?.type === 'item' && selection.key === key) {
        if (next.length > 0) setSelection({type: 'item', key: next[0].key});
        else if (pagesRef.current.length > 0)
          setSelection({type: 'page', key: pagesRef.current[0].key});
        else setSelection(null);
      }
      return next;
    });
  };

  const handleSavePageAudit = useCallback((key: string, audit: AiAuditResult) => {
    setPages((prev) => prev.map((p) => (p.key === key ? {...p, aiAudit: audit} : p)));
  }, []);

  const handleSaveItemAudit = useCallback((key: string, audit: AiAuditResult) => {
    setItems((prev) => prev.map((i) => (i.key === key ? {...i, aiAudit: audit} : i)));
  }, []);

  const handleReplacePublications = useCallback(
    (
      key: string,
      publications: PagePublication[],
      totalAvailable: number | null,
      hasMore: boolean,
    ) => {
      setPages((prev) =>
        prev.map((p) =>
          p.key === key
            ? {
                ...p,
                recentPublications: publications,
                totalPublicationsAvailable: totalAvailable,
                hasMorePublications: hasMore,
              }
            : p,
        ),
      );
    },
    [],
  );

  const handleClearHistory = () => {
    setItems([]);
    setPages([]);
    setSelection(null);
  };

  const activePage = useMemo(
    () => (selection?.type === 'page' ? pages.find((p) => p.key === selection.key) ?? null : null),
    [pages, selection],
  );

  const activeItem = useMemo(
    () => (selection?.type === 'item' ? items.find((i) => i.key === selection.key) ?? null : null),
    [items, selection],
  );

  const trackedItemUrls = useMemo(() => new Set(items.map((i) => i.canonicalUrl)), [items]);

  const summary = useMemo(() => {
    let totalViews = 0;
    let deltaViewsSum = 0;
    let hasDelta = false;
    let totalLikes = 0;
    let hasLikes = false;
    let totalSpeed = 0;
    let hasSpeed = false;
    const erValues: number[] = [];

    for (const p of pages) {
      const last = p.snapshots[p.snapshots.length - 1];
      if (!last) continue;
      if (last.totalViews !== null) totalViews += last.totalViews;
      const first = p.snapshots[0];
      if (p.snapshots.length > 1 && first && first.totalViews !== null && last.totalViews !== null) {
        deltaViewsSum += last.totalViews - first.totalViews;
        hasDelta = true;
        const mins =
          (new Date(last.capturedAt).getTime() - new Date(first.capturedAt).getTime()) / 60_000;
        if (mins > 0.02) {
          totalSpeed += (last.totalViews - first.totalViews) / mins;
          hasSpeed = true;
        }
      }
      for (const pub of p.recentPublications) {
        if (pub.likes !== null) {
          totalLikes += pub.likes;
          hasLikes = true;
        }
      }
    }

    for (const item of items) {
      const stats = computeItemStats(item, timeRange);
      if (stats.latest?.views !== null && stats.latest?.views !== undefined) {
        totalViews += stats.latest.views;
      }
      if (stats.latest?.likes !== null && stats.latest?.likes !== undefined) {
        totalLikes += stats.latest.likes;
        hasLikes = true;
      }
      if (stats.deltaViews !== null) {
        deltaViewsSum += stats.deltaViews;
        hasDelta = true;
      }
      if (stats.viewsPerMinute !== null) {
        totalSpeed += stats.viewsPerMinute;
        hasSpeed = true;
      }
      const er = calcEr(stats.latest?.views, stats.latest?.likes);
      if (er !== null) erValues.push(er);
    }

    const avgEr =
      erValues.length > 0 ? erValues.reduce((a, b) => a + b, 0) / erValues.length : null;

    return {totalViews, deltaViewsSum, hasDelta, totalLikes, hasLikes, totalSpeed, hasSpeed, avgEr};
  }, [items, pages, timeRange]);

  const tabTitle =
    activeTab === 'home'
      ? 'Пульс'
      : activeTab === 'connect'
        ? 'Подключить'
        : 'Настройки';

  const navItems: ReadonlyArray<{
    id: MobileTab;
    label: string;
    Icon: typeof Home;
  }> = [
    {id: 'home', label: 'Главная', Icon: Home},
    {id: 'connect', label: 'Подключить', Icon: PlusCircle},
    {id: 'settings', label: 'Настройки', Icon: Settings},
  ];

  return (
    <div className="min-h-dvh w-full bg-[#E6E8ED] dark:bg-[#040507] flex justify-center transition-colors">
      <div className="w-full max-w-[460px] min-h-dvh bg-[#F4F5F7] dark:bg-[#090A0D] text-[#0E0F12] dark:text-[#F5F6FA] flex flex-col relative md:border-x md:border-[#D7DAE2] md:dark:border-white/8 md:shadow-[0_0_60px_rgba(0,0,0,0.45)] transition-colors">
        <header className="sticky top-0 z-30 h-[56px] pt-safe bg-white/88 dark:bg-[#090A0D]/86 backdrop-blur-md border-b border-[#E6E8EC] dark:border-white/8 px-4 flex items-center justify-between gap-2">
          <h1 className="font-num text-[15px] font-extrabold tracking-tight text-[#0E0F12] dark:text-[#F5F6FA] truncate">
            {tabTitle}
          </h1>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setIsDark((d) => !d)}
              aria-label={isDark ? 'Светлая тема' : 'Тёмная тема'}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-[#F0F2F5] dark:bg-[#191C24] text-[#0E0F12] dark:text-[#F5F6FA] active:scale-[0.92] transition-transform"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => void handleRefreshAll(false)}
              disabled={refreshingAll || totalTracked === 0}
              aria-label="Обновить все"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-[#F0F2F5] dark:bg-[#191C24] text-[#0E0F12] dark:text-[#F5F6FA] active:scale-[0.92] transition-transform disabled:opacity-35"
            >
              <RefreshCw className={`w-4 h-4 ${refreshingAll ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </header>

        <OfflineBanner />

        <main className="flex-1 px-4 pt-4 pb-24 flex flex-col gap-4">
          {activeTab === 'home' && (
            <div className="flex flex-col gap-4 animate-panel-in">
              <div className="hero-card p-5 flex flex-col gap-4">
                {sweepKey > 0 && (
                  <span key={sweepKey} aria-hidden="true" className="hero-sweep-layer" />
                )}
                <div className="flex items-end justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] font-semibold text-[#646973] dark:text-[#8B92A0] mb-1.5">
                      Всего просмотров
                    </div>
                    <div className="text-[24px] leading-none text-[#0E0F12] dark:text-[#F5F6FA] overflow-hidden">
                      {totalTracked > 0 ? (
                        <RollingNumber value={summary.totalViews} />
                      ) : (
                        <span className="font-num font-extrabold">—</span>
                      )}
                    </div>
                  </div>
                  {summary.hasSpeed && (
                    <div className="text-right shrink-0">
                      <div className="text-[10px] font-medium text-[#646973] dark:text-[#8B92A0]">
                        Скорость
                      </div>
                      <div
                        className={`text-xs font-num font-extrabold ${
                          summary.totalSpeed < 0
                            ? 'text-[#DC2626] dark:text-[#FF453A]'
                            : 'text-[#16A34A] dark:text-[#22C55E]'
                        }`}
                      >
                        {summary.totalSpeed >= 0 ? '+' : ''}
                        {summary.totalSpeed.toFixed(1)}/м
                      </div>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3 pt-3.5 border-t border-[#EAECEF] dark:border-white/8">
                  <div>
                    <div className="text-[11px] font-medium text-[#646973] dark:text-[#8B92A0]">
                      Лайки (архив)
                    </div>
                    <div className="text-[16px] leading-tight text-[#0E0F12] dark:text-[#F5F6FA] mt-1">
                      {summary.hasLikes ? (
                        <RollingNumber value={summary.totalLikes} />
                      ) : (
                        <span className="font-num font-extrabold">—</span>
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-medium text-[#646973] dark:text-[#8B92A0]">
                      Прирост ({timeRangeLabel(timeRange).toLowerCase()})
                    </div>
                    <div
                      className={`text-[16px] font-num font-extrabold leading-tight mt-1 ${
                        summary.hasDelta && summary.deltaViewsSum > 0
                          ? 'text-[#16A34A] dark:text-[#22C55E]'
                          : summary.hasDelta && summary.deltaViewsSum < 0
                            ? 'text-[#DC2626] dark:text-[#FF453A]'
                            : 'text-[#0E0F12] dark:text-[#F5F6FA]'
                      }`}
                    >
                      {summary.hasDelta ? formatDelta(summary.deltaViewsSum) : '—'}
                    </div>
                  </div>
                </div>

                {totalTracked > 0 && (
                  <div className="pt-3.5 border-t border-[#EAECEF] dark:border-white/8">
                    <CadenceSlider
                      intervalMs={intervalMs}
                      onChange={setIntervalMs}
                      lastLatencyMs={lastLatencyMs}
                      compact
                      isDark={isDark}
                    />
                  </div>
                )}
              </div>

              {totalTracked === 0 ? (
                <div className="surface-card p-6 text-center flex flex-col items-center gap-3.5">
                  <h2 className="font-num text-[17px] font-extrabold tracking-tight text-[#0E0F12] dark:text-[#F5F6FA]">
                    Подключите канал или пост
                  </h2>
                  <p className="text-xs text-[#646973] dark:text-[#8B92A0] leading-relaxed max-w-[300px]">
                    Живые просмотры, лайки, вычислитель показателей, полная история постов и жёсткий ИИ-разбор YouTube и ВКонтакте.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('connect')}
                    className="w-full min-h-[50px] rounded-2xl bg-[#0E0F12] dark:bg-[#F5F6FA] text-white dark:text-[#090A0D] text-sm font-bold active:scale-[0.97] transition-transform inline-flex items-center justify-center gap-2 mt-1"
                  >
                    <Plus className="w-4 h-4" />
                    Подключить первую ссылку
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-2 overflow-x-auto no-scrollbar -mx-1 px-1">
                    {pages.map((p) => {
                      const active = selection?.type === 'page' && selection.key === p.key;
                      return (
                        <button
                          key={p.key}
                          type="button"
                          onClick={() => setSelection({type: 'page', key: p.key})}
                          className={`min-h-[40px] px-4 rounded-2xl text-xs font-bold whitespace-nowrap shrink-0 transition-all active:scale-[0.96] ${
                            active
                              ? 'bg-[#0E0F12] text-white dark:bg-[#F5F6FA] dark:text-[#090A0D]'
                              : 'bg-white dark:bg-[#101218] border border-[#E6E8EC] dark:border-white/10 text-[#0E0F12] dark:text-[#F5F6FA]'
                          }`}
                        >
                          {p.title}
                        </button>
                      );
                    })}
                    {items.map((item) => {
                      const active = selection?.type === 'item' && selection.key === item.key;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => setSelection({type: 'item', key: item.key})}
                          className={`min-h-[40px] px-4 rounded-2xl text-xs font-bold whitespace-nowrap shrink-0 max-w-[180px] truncate transition-all active:scale-[0.96] ${
                            active
                              ? 'bg-[#0E0F12] text-white dark:bg-[#F5F6FA] dark:text-[#090A0D]'
                              : 'bg-white dark:bg-[#101218] border border-[#E6E8EC] dark:border-white/10 text-[#0E0F12] dark:text-[#F5F6FA]'
                          }`}
                        >
                          {item.title}
                        </button>
                      );
                    })}
                  </div>

                  {activePage ? (
                    <PageOverviewCard
                      page={activePage}
                      timeRange={timeRange}
                      onTimeRangeChange={setTimeRange}
                      refreshing={refreshingKey === activePage.key || refreshingAll}
                      onRefreshPage={(url) => void handleRefreshOne(url, activePage.key, 'page')}
                      onTrackPublication={(url) => void ingestTarget(url)}
                      trackedUrls={trackedItemUrls}
                      onSaveAiAudit={handleSavePageAudit}
                      onReplacePublications={handleReplacePublications}
                      isDark={isDark}
                    />
                  ) : activeItem ? (
                    <MetricsChart
                      item={activeItem}
                      timeRange={timeRange}
                      onTimeRangeChange={setTimeRange}
                      refreshing={refreshingKey === activeItem.key || refreshingAll}
                      onRefreshItem={(url) => void handleRefreshOne(url, activeItem.key, 'item')}
                      onSaveAiAudit={handleSaveItemAudit}
                      isDark={isDark}
                    />
                  ) : null}
                </>
              )}
            </div>
          )}

          {activeTab === 'connect' && (
            <div className="flex flex-col gap-4 animate-panel-in">
              <form onSubmit={handleAddSubmit} className="surface-card p-5 flex flex-col gap-4">
                <div>
                  <h2 className="font-num text-[17px] font-extrabold tracking-tight text-[#0E0F12] dark:text-[#F5F6FA]">
                    Подключить канал или пост
                  </h2>
                  <p className="text-xs text-[#646973] dark:text-[#8B92A0] mt-1 leading-relaxed">
                    Вставьте ссылку на YouTube или ВКонтакте — всё загрузится и начнёт обновляться автоматически.
                  </p>
                </div>

                <input
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="https://youtube.com/@... или vk.com/..."
                  className="w-full min-h-[52px] px-4 text-sm font-medium text-[#0E0F12] dark:text-[#F5F6FA] placeholder:text-[#8B92A0] bg-[#F3F4F7] dark:bg-[#181B23] border border-[#E6E8EC] dark:border-white/10 rounded-2xl focus:outline-none focus:ring-2 focus:ring-[#0E0F12]/20 dark:focus:ring-white/25"
                />

                {formError && (
                  <div className="text-xs font-medium text-[#991B1B] dark:text-[#FCA5A5] bg-[#FEF2F2] dark:bg-[#2A1416] border border-[#FECACA] dark:border-[#5C2327] rounded-2xl px-4 py-3 flex flex-col gap-2">
                    <span>{formError}</span>
                    {formError.includes('не подключён') && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('settings')}
                        className="self-start font-bold underline"
                      >
                        Открыть настройки
                      </button>
                    )}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[52px] rounded-2xl bg-[#0E0F12] dark:bg-[#F5F6FA] text-white dark:text-[#090A0D] text-sm font-extrabold active:scale-[0.97] transition-transform disabled:opacity-50"
                >
                  {submitting ? 'Загрузка…' : 'Подключить и смотреть'}
                </button>
              </form>

              {totalTracked > 0 && (
                <div className="surface-card overflow-hidden">
                  <div className="px-4 py-3.5 border-b border-[#EAECEF] dark:border-white/8 flex items-center justify-between">
                    <span className="text-[13px] font-bold text-[#0E0F12] dark:text-[#F5F6FA]">
                      Подключено ({totalTracked})
                    </span>
                  </div>
                  <ul className="divide-y divide-[#F0F1F4] dark:divide-white/6">
                    {pages.map((p) => {
                      const last = p.snapshots[p.snapshots.length - 1];
                      return (
                        <li
                          key={p.key}
                          onClick={() => {
                            setSelection({type: 'page', key: p.key});
                            setActiveTab('home');
                          }}
                          className="p-3.5 flex items-center gap-3 active:bg-[#F3F4F7] dark:active:bg-[#191C24] cursor-pointer"
                        >
                          <MiniMedia src={p.avatarUrl} alt={p.title} platform={p.platform} round />
                          <div className="min-w-0 flex-1">
                            <div className="text-[11px] text-[#646973] dark:text-[#8B92A0]">
                              <span
                                className={
                                  p.platform === 'youtube'
                                    ? 'text-[#DC2626] dark:text-[#FF453A] font-bold'
                                    : 'text-[#0077FF] dark:text-[#2E90FA] font-bold'
                                }
                              >
                                {platformLabel(p.platform)}
                              </span>{' '}
                              · {formatCount(last?.subscribers)} подп.
                            </div>
                            <div className="text-[13px] font-bold text-[#0E0F12] dark:text-[#F5F6FA] truncate">
                              {p.title}
                            </div>
                          </div>
                          <button
                            type="button"
                            aria-label={`Удалить ${p.title}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemovePage(p.key);
                            }}
                            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-[#8B92A0] hover:text-[#DC2626] dark:hover:text-[#FF453A]"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </li>
                      );
                    })}
                    {items.map((item) => {
                      const stats = computeItemStats(item, timeRange);
                      return (
                        <li
                          key={item.key}
                          onClick={() => {
                            setSelection({type: 'item', key: item.key});
                            setActiveTab('home');
                          }}
                          className="p-3.5 flex items-center gap-3 active:bg-[#F3F4F7] dark:active:bg-[#191C24] cursor-pointer"
                        >
                          <MiniMedia src={item.thumbnailUrl} alt={item.title} platform={item.platform} />
                          <div className="min-w-0 flex-1">
                            <div className="text-[11px] text-[#646973] dark:text-[#8B92A0]">
                              <span
                                className={
                                  item.platform === 'youtube'
                                    ? 'text-[#DC2626] dark:text-[#FF453A] font-bold'
                                    : 'text-[#0077FF] dark:text-[#2E90FA] font-bold'
                                }
                              >
                                {platformLabel(item.platform)}
                              </span>{' '}
                              · {kindLabel(item.kind)} · {formatCount(stats.latest?.views)}
                            </div>
                            <div className="text-[13px] font-bold text-[#0E0F12] dark:text-[#F5F6FA] truncate">
                              {item.title}
                            </div>
                          </div>
                          <button
                            type="button"
                            aria-label={`Удалить ${item.title}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveItem(item.key);
                            }}
                            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-[#8B92A0] hover:text-[#DC2626] dark:hover:text-[#FF453A]"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          )}

          {activeTab === 'settings' && (
            <SetupGuide
              config={config}
              onRecheck={() => void fetchConfigStatus()}
              checking={checkingConfig}
              isDark={isDark}
              onThemeChange={setIsDark}
              intervalMs={intervalMs}
              onIntervalChange={setIntervalMs}
              lastLatencyMs={lastLatencyMs}
              items={items}
              totalTracked={totalTracked}
              onClearHistory={handleClearHistory}
            />
          )}
        </main>

        <nav className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[460px] z-40 bg-white/92 dark:bg-[#090A0D]/92 backdrop-blur-md border-t border-[#E6E8EC] dark:border-white/8 pb-safe">
          <div className="grid grid-cols-3 h-[64px] items-center">
            {navItems.map(({id, label, Icon}) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`h-full flex flex-col items-center justify-center gap-1 active:scale-[0.92] transition-all ${
                    active
                      ? 'text-[#0E0F12] dark:text-[#F5F6FA]'
                      : 'text-[#8B92A0] dark:text-[#666D7B]'
                  }`}
                >
                  <Icon className="w-[22px] h-[22px]" strokeWidth={active ? 2.5 : 1.9} />
                  <span className="text-[11px] font-bold tracking-tight leading-none">
                    {label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>
    </div>
  );
}
