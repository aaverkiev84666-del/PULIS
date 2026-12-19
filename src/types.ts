export type Platform = 'youtube' | 'vk';
export type ItemKind = 'video' | 'post';
export type ViewTab = 'overview' | 'log' | 'setup';
export type ChartMetric = 'views' | 'likes' | 'deltaViews';
export type PageChartMetric = 'subscribers' | 'totalViews';
export type TimeRange = '1h' | '24h' | '7d' | '30d' | 'all';

export interface ConfigStatus {
  youtubeConfigured: boolean;
  vkConfigured: boolean;
}

export interface MetricSnapshot {
  platform: Platform;
  kind: ItemKind;
  objectId: string;
  title: string;
  author: string;
  canonicalUrl: string;
  thumbnailUrl: string;
  publishedAt: string | null;
  capturedAt: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  reposts: number | null;
}

export interface SnapshotPoint {
  capturedAt: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  reposts: number | null;
}

export interface AiAuditResult {
  generatedAt: string;
  verdict: string;
  potentialScore: number;
  potentialReason: string;
  strengths: string[];
  weaknesses: string[];
  contentBreakdown: string;
  actionPlan: string[];
}

export interface TrackedItem {
  key: string; // `${platform}:${kind}:${objectId}`
  platform: Platform;
  kind: ItemKind;
  objectId: string;
  title: string;
  author: string;
  canonicalUrl: string;
  thumbnailUrl: string;
  publishedAt: string | null;
  addedAt: string;
  lastError: string | null;
  snapshots: SnapshotPoint[];
  aiAudit?: AiAuditResult | null;
}

export interface PagePublication {
  platform: Platform;
  kind: ItemKind;
  objectId: string;
  title: string;
  canonicalUrl: string;
  thumbnailUrl: string;
  publishedAt: string | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  reposts: number | null;
}

export interface PageSnapshot {
  platform: Platform;
  pageId: string;
  title: string;
  handle: string;
  canonicalUrl: string;
  avatarUrl: string;
  capturedAt: string;
  subscribers: number | null;
  totalViews: number | null;
  videosCount: number | null;
  postsCount: number | null;
  recentPublications: PagePublication[];
}

export interface PageSnapshotPoint {
  capturedAt: string;
  subscribers: number | null;
  totalViews: number | null;
  videosCount: number | null;
  postsCount: number | null;
}

export interface TrackedPage {
  key: string; // `page:${platform}:${pageId}`
  platform: Platform;
  pageId: string;
  title: string;
  handle: string;
  canonicalUrl: string;
  avatarUrl: string;
  addedAt: string;
  lastError: string | null;
  recentPublications: PagePublication[];
  totalPublicationsAvailable?: number | null;
  hasMorePublications?: boolean;
  snapshots: PageSnapshotPoint[];
  aiAudit?: AiAuditResult | null;
}
