import 'dotenv/config';
import express, {type Request, type Response, type NextFunction} from 'express';
import {GoogleGenAI} from '@google/genai';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type Platform = 'youtube' | 'vk';
type ItemKind = 'video' | 'post';

type ParsedTarget =
  | {targetType: 'item'; platform: Platform; kind: ItemKind; objectId: string}
  | {
      targetType: 'page';
      platform: 'youtube';
      lookupType: 'id' | 'handle' | 'username' | 'custom';
      value: string;
    }
  | {
      targetType: 'page';
      platform: 'vk';
      lookupType: 'groupId' | 'userId' | 'screenName';
      value: string;
    };

interface MetricSnapshot {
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

interface PagePublication {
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

interface PageSnapshot {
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

interface AiAuditResult {
  generatedAt: string;
  verdict: string;
  potentialScore: number;
  potentialReason: string;
  strengths: string[];
  weaknesses: string[];
  contentBreakdown: string;
  actionPlan: string[];
}

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

const PORT = Number(process.env.PORT || 3000);
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 180;
const AI_RATE_MAX_REQUESTS = 12;
const ARCHIVE_RATE_MAX_REQUESTS = 10;
const MAX_RATE_BUCKETS = 5_000;
const MAX_BATCH_ITEMS = 15;
const MAX_RECENT_PUBLICATIONS = 50;
const MAX_VK_WALL_POSTS = 100;
const REQUEST_TIMEOUT_MS = 10_000;
const VK_API_VERSION = '5.199';

const YT_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const YT_CHANNEL_ID_RE = /^UC[A-Za-z0-9_-]{22}$/;
const YT_PLAYLIST_ID_RE = /^[A-Za-z0-9_-]{2,64}$/;
const YT_HANDLE_RE = /^@[A-Za-z0-9._-]{2,40}$/;
const YT_NAME_RE = /^[A-Za-z0-9._-]{2,64}$/;
const VK_ID_RE = /^-?\d{1,15}_\d{1,15}$/;
const VK_WALL_INLINE_RE = /wall(-?\d{1,15}_\d{1,15})/i;
const VK_VIDEO_INLINE_RE = /(?:video|clip)(-?\d{1,15}_\d{1,15})/i;
const VK_SCREEN_NAME_RE = /^[A-Za-z0-9_.]{2,48}$/;

const VK_RESERVED_PATHS = new Set([
  'feed',
  'im',
  'friends',
  'groups',
  'video',
  'audio',
  'photos',
  'settings',
  'apps',
  'market',
  'search',
  'clips',
  'bookmarks',
  'login',
  'join',
  'share.php',
]);

const rateBuckets = new Map<string, RateLimitBucket>();
const aiRateBuckets = new Map<string, RateLimitBucket>();
const archiveRateBuckets = new Map<string, RateLimitBucket>();

function getYoutubeKey(): string {
  return (process.env.YOUTUBE_API_KEY || '').trim();
}

function getVkToken(): string {
  return (process.env.VK_ACCESS_TOKEN || '').trim();
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {headers: {'User-Agent': 'aistudio-build'}},
  });
}

function safeHttpsUrl(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

function parseNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && /^\d+$/.test(val.trim())) {
    const parsed = Number(val.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseNonNegativeNumber(val: unknown): number | null {
  const num = parseNumber(val);
  return num !== null && num >= 0 ? num : null;
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return '';
  }
}

function sanitizeText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function parseTarget(rawInput: string): ParsedTarget | null {
  const input = rawInput.trim();
  if (!input || input.length > 500) return null;

  if (YT_VIDEO_ID_RE.test(input)) {
    return {targetType: 'item', platform: 'youtube', kind: 'video', objectId: input};
  }
  if (YT_CHANNEL_ID_RE.test(input)) {
    return {targetType: 'page', platform: 'youtube', lookupType: 'id', value: input};
  }
  if (YT_HANDLE_RE.test(input)) {
    return {targetType: 'page', platform: 'youtube', lookupType: 'handle', value: input};
  }

  const rawWall = input.match(/^wall(-?\d{1,15}_\d{1,15})$/i);
  if (rawWall) {
    return {targetType: 'item', platform: 'vk', kind: 'post', objectId: rawWall[1]};
  }

  const rawVideo = input.match(/^(?:video|clip)(-?\d{1,15}_\d{1,15})$/i);
  if (rawVideo) {
    return {targetType: 'item', platform: 'vk', kind: 'video', objectId: rawVideo[1]};
  }

  let parsedUrl: URL;
  try {
    const candidate = /^https?:\/\//i.test(input) ? input : `https://${input}`;
    parsedUrl = new URL(candidate);
  } catch {
    return null;
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    return null;
  }

  const host = parsedUrl.hostname.toLowerCase().replace(/^www\./, '');
  const parts = parsedUrl.pathname.split('/').filter(Boolean);

  // YouTube URLs
  if (host === 'youtu.be') {
    const id = parts[0] || '';
    if (YT_VIDEO_ID_RE.test(id)) {
      return {targetType: 'item', platform: 'youtube', kind: 'video', objectId: id};
    }
    return null;
  }

  if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
    const vParam = parsedUrl.searchParams.get('v') || '';
    if (YT_VIDEO_ID_RE.test(vParam)) {
      return {targetType: 'item', platform: 'youtube', kind: 'video', objectId: vParam};
    }

    if (parts.length >= 2 && ['shorts', 'live', 'embed', 'v'].includes(parts[0].toLowerCase())) {
      const id = parts[1];
      if (YT_VIDEO_ID_RE.test(id)) {
        return {targetType: 'item', platform: 'youtube', kind: 'video', objectId: id};
      }
    }

    const first = safeDecodeURIComponent(parts[0] || '');
    if (first.startsWith('@') && YT_HANDLE_RE.test(first)) {
      return {targetType: 'page', platform: 'youtube', lookupType: 'handle', value: first};
    }
    if (parts.length >= 2) {
      const prefix = first.toLowerCase();
      const val = safeDecodeURIComponent(parts[1] || '');
      if (prefix === 'channel' && YT_CHANNEL_ID_RE.test(val)) {
        return {targetType: 'page', platform: 'youtube', lookupType: 'id', value: val};
      }
      if (prefix === 'user' && YT_NAME_RE.test(val)) {
        return {targetType: 'page', platform: 'youtube', lookupType: 'username', value: val};
      }
      if (prefix === 'c' && YT_NAME_RE.test(val)) {
        return {targetType: 'page', platform: 'youtube', lookupType: 'custom', value: val};
      }
    }
    return null;
  }

  // VK URLs
  if (
    host === 'vk.com' ||
    host === 'm.vk.com' ||
    host === 'vk.ru' ||
    host === 'm.vk.ru' ||
    host === 'vkvideo.ru'
  ) {
    const wParam = parsedUrl.searchParams.get('w') || '';
    const zParam = parsedUrl.searchParams.get('z') || '';

    for (const candidate of [parsedUrl.pathname, wParam, zParam]) {
      const wallMatch = candidate.match(VK_WALL_INLINE_RE);
      if (wallMatch && VK_ID_RE.test(wallMatch[1])) {
        return {targetType: 'item', platform: 'vk', kind: 'post', objectId: wallMatch[1]};
      }
      const videoMatch = candidate.match(VK_VIDEO_INLINE_RE);
      if (videoMatch && VK_ID_RE.test(videoMatch[1])) {
        return {targetType: 'item', platform: 'vk', kind: 'video', objectId: videoMatch[1]};
      }
    }

    const slug = (parts[0] || '').trim();
    if (!slug || VK_RESERVED_PATHS.has(slug.toLowerCase())) {
      return null;
    }

    const groupMatch = slug.match(/^(?:club|public|event)(\d{1,15})$/i);
    if (groupMatch) {
      return {targetType: 'page', platform: 'vk', lookupType: 'groupId', value: groupMatch[1]};
    }

    const userMatch = slug.match(/^id(\d{1,15})$/i);
    if (userMatch) {
      return {targetType: 'page', platform: 'vk', lookupType: 'userId', value: userMatch[1]};
    }

    if (VK_SCREEN_NAME_RE.test(slug)) {
      return {targetType: 'page', platform: 'vk', lookupType: 'screenName', value: slug};
    }

    return null;
  }

  return null;
}

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function fetchYoutubeJson<T>(endpoint: URL): Promise<T> {
  const response = await fetch(endpoint, {signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)});
  const payload = (await response.json().catch(() => null)) as
    | (T & {error?: {message?: string; errors?: Array<{reason?: string}>}})
    | null;

  if (!response.ok || !payload) {
    const reason = payload?.error?.errors?.[0]?.reason || '';
    if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded') {
      throw new ApiError(
        429,
        'Дневная квота YouTube Data API исчерпана. Попробуйте позже или увеличьте интервал опроса.',
      );
    }
    if (reason === 'keyInvalid' || response.status === 400 || response.status === 403) {
      throw new ApiError(
        403,
        'YouTube API отклонил ключ YOUTUBE_API_KEY. Проверьте ключ и включённый YouTube Data API v3.',
      );
    }
    throw new ApiError(502, 'Не удалось получить данные от YouTube API.');
  }

  return payload;
}

async function fetchYoutubeItem(videoId: string): Promise<MetricSnapshot> {
  const apiKey = getYoutubeKey();
  if (!apiKey) {
    throw new ApiError(
      428,
      'YouTube API не подключён: добавьте переменную YOUTUBE_API_KEY в Secrets (раздел «Подключение»).',
    );
  }

  const endpoint = new URL('https://www.googleapis.com/youtube/v3/videos');
  endpoint.searchParams.set('part', 'snippet,statistics');
  endpoint.searchParams.set('id', videoId);
  endpoint.searchParams.set('key', apiKey);

  const payload = await fetchYoutubeJson<{
    items?: Array<{
      id?: string;
      snippet?: {
        title?: string;
        channelTitle?: string;
        publishedAt?: string;
        thumbnails?: Record<string, {url?: string}>;
      };
      statistics?: {
        viewCount?: string;
        likeCount?: string;
        commentCount?: string;
      };
    }>;
  }>(endpoint);

  const item = payload.items?.[0];
  if (!item) {
    throw new ApiError(404, 'Видео не найдено: возможно, оно удалено или скрыто настройками приватности.');
  }

  const thumbs = item.snippet?.thumbnails || {};
  const thumbUrl =
    safeHttpsUrl(thumbs.medium?.url) ||
    safeHttpsUrl(thumbs.high?.url) ||
    safeHttpsUrl(thumbs.standard?.url) ||
    safeHttpsUrl(thumbs.default?.url);

  return {
    platform: 'youtube',
    kind: 'video',
    objectId: videoId,
    title: (item.snippet?.title || `YouTube видео (${videoId})`).slice(0, 180),
    author: (item.snippet?.channelTitle || 'YouTube канал').slice(0, 120),
    canonicalUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
    thumbnailUrl: thumbUrl,
    publishedAt: typeof item.snippet?.publishedAt === 'string' ? item.snippet.publishedAt : null,
    capturedAt: new Date().toISOString(),
    views: parseNumber(item.statistics?.viewCount),
    likes: parseNumber(item.statistics?.likeCount),
    comments: parseNumber(item.statistics?.commentCount),
    reposts: null,
  };
}

async function fetchYoutubePage(
  lookupType: 'id' | 'handle' | 'username' | 'custom',
  value: string,
): Promise<PageSnapshot> {
  const apiKey = getYoutubeKey();
  if (!apiKey) {
    throw new ApiError(
      428,
      'YouTube API не подключён: добавьте переменную YOUTUBE_API_KEY в Secrets (раздел «Подключение»).',
    );
  }

  let channelItem:
    | {
        id?: string;
        snippet?: {
          title?: string;
          customUrl?: string;
          thumbnails?: Record<string, {url?: string}>;
        };
        statistics?: {
          subscriberCount?: string;
          hiddenSubscriberCount?: boolean;
          viewCount?: string;
          videoCount?: string;
        };
        contentDetails?: {
          relatedPlaylists?: {
            uploads?: string;
          };
        };
      }
    | undefined;

  if (lookupType === 'custom') {
    const searchUrl = new URL('https://www.googleapis.com/youtube/v3/search');
    searchUrl.searchParams.set('part', 'snippet');
    searchUrl.searchParams.set('type', 'channel');
    searchUrl.searchParams.set('maxResults', '1');
    searchUrl.searchParams.set('q', value);
    searchUrl.searchParams.set('key', apiKey);
    const searchData = await fetchYoutubeJson<{
      items?: Array<{id?: {channelId?: string}}>;
    }>(searchUrl);
    const foundId = searchData.items?.[0]?.id?.channelId || '';
    if (!YT_CHANNEL_ID_RE.test(foundId)) {
      throw new ApiError(404, 'Канал YouTube не найден. Попробуйте ссылку с @handle или /channel/UC...');
    }
    lookupType = 'id';
    value = foundId;
  }

  const channelUrl = new URL('https://www.googleapis.com/youtube/v3/channels');
  channelUrl.searchParams.set('part', 'snippet,statistics,contentDetails');
  if (lookupType === 'id') channelUrl.searchParams.set('id', value);
  else if (lookupType === 'handle') channelUrl.searchParams.set('forHandle', value);
  else channelUrl.searchParams.set('forUsername', value);
  channelUrl.searchParams.set('key', apiKey);

  const channelData = await fetchYoutubeJson<{items?: Array<typeof channelItem>}>(channelUrl);
  channelItem = channelData.items?.[0];

  if (!channelItem || !channelItem.id) {
    throw new ApiError(404, 'Канал YouTube не найден. Проверьте ссылку или @handle.');
  }

  const channelId = channelItem.id;
  const thumbs = channelItem.snippet?.thumbnails || {};
  const avatarUrl =
    safeHttpsUrl(thumbs.medium?.url) ||
    safeHttpsUrl(thumbs.high?.url) ||
    safeHttpsUrl(thumbs.default?.url);
  const customUrl = (channelItem.snippet?.customUrl || '').trim();
  const handle = customUrl ? (customUrl.startsWith('@') ? customUrl : `@${customUrl}`) : channelId;
  const uploadsPlaylistId = channelItem.contentDetails?.relatedPlaylists?.uploads || '';

  const recentPublications: PagePublication[] = [];

  if (uploadsPlaylistId && YT_PLAYLIST_ID_RE.test(uploadsPlaylistId)) {
    const playlistUrl = new URL('https://www.googleapis.com/youtube/v3/playlistItems');
    playlistUrl.searchParams.set('part', 'contentDetails');
    playlistUrl.searchParams.set('playlistId', uploadsPlaylistId);
    playlistUrl.searchParams.set('maxResults', String(MAX_RECENT_PUBLICATIONS));
    playlistUrl.searchParams.set('key', apiKey);

    const playlistData = await fetchYoutubeJson<{
      items?: Array<{contentDetails?: {videoId?: string}}>;
    }>(playlistUrl).catch(() => ({items: []}));

    const videoIds = (playlistData.items || [])
      .map((entry) => entry.contentDetails?.videoId || '')
      .filter((id) => YT_VIDEO_ID_RE.test(id));

    if (videoIds.length > 0) {
      const videosUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
      videosUrl.searchParams.set('part', 'snippet,statistics');
      videosUrl.searchParams.set('id', videoIds.join(','));
      videosUrl.searchParams.set('key', apiKey);

      const videosData = await fetchYoutubeJson<{
        items?: Array<{
          id?: string;
          snippet?: {
            title?: string;
            publishedAt?: string;
            thumbnails?: Record<string, {url?: string}>;
          };
          statistics?: {
            viewCount?: string;
            likeCount?: string;
            commentCount?: string;
          };
        }>;
      }>(videosUrl).catch(() => ({items: []}));

      for (const v of videosData.items || []) {
        if (!v.id || !YT_VIDEO_ID_RE.test(v.id)) continue;
        const vt = v.snippet?.thumbnails || {};
        recentPublications.push({
          platform: 'youtube',
          kind: 'video',
          objectId: v.id,
          title: (v.snippet?.title || `Видео (${v.id})`).slice(0, 160),
          canonicalUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}`,
          thumbnailUrl:
            safeHttpsUrl(vt.medium?.url) ||
            safeHttpsUrl(vt.default?.url) ||
            safeHttpsUrl(vt.high?.url),
          publishedAt: typeof v.snippet?.publishedAt === 'string' ? v.snippet.publishedAt : null,
          views: parseNumber(v.statistics?.viewCount),
          likes: parseNumber(v.statistics?.likeCount),
          comments: parseNumber(v.statistics?.commentCount),
          reposts: null,
        });
      }
    }
  }

  return {
    platform: 'youtube',
    pageId: channelId,
    title: (channelItem.snippet?.title || handle).slice(0, 140),
    handle: handle.slice(0, 64),
    canonicalUrl: customUrl
      ? `https://www.youtube.com/${encodeURIComponent(customUrl.startsWith('@') ? customUrl : `@${customUrl}`)}`
      : `https://www.youtube.com/channel/${encodeURIComponent(channelId)}`,
    avatarUrl,
    capturedAt: new Date().toISOString(),
    subscribers: channelItem.statistics?.hiddenSubscriberCount
      ? null
      : parseNumber(channelItem.statistics?.subscriberCount),
    totalViews: parseNumber(channelItem.statistics?.viewCount),
    videosCount: parseNumber(channelItem.statistics?.videoCount),
    postsCount: null,
    recentPublications,
  };
}

interface VkPhotoSize {
  url?: string;
  width?: number;
}

interface VkAttachment {
  type?: string;
  photo?: {sizes?: VkPhotoSize[]};
  video?: {image?: VkPhotoSize[]; first_frame?: VkPhotoSize[]};
  link?: {photo?: {sizes?: VkPhotoSize[]}};
}

interface VkEntity {
  id?: number;
  name?: string;
  screen_name?: string;
  first_name?: string;
  last_name?: string;
  photo_200?: string;
  photo_100?: string;
  members_count?: number;
  followers_count?: number;
  counters?: {
    videos?: number;
    followers?: number;
    friends?: number;
    photos?: number;
    posts?: number;
  };
}

interface VkWallPost {
  owner_id?: number;
  id?: number;
  date?: number;
  text?: string;
  attachments?: VkAttachment[];
  copy_history?: Array<{text?: string; attachments?: VkAttachment[]}>;
  views?: {count?: number};
  likes?: {count?: number};
  comments?: {count?: number};
  reposts?: {count?: number};
}

function pickBestVkImage(sizes?: VkPhotoSize[]): string {
  if (!Array.isArray(sizes) || sizes.length === 0) return '';
  const sorted = [...sizes].sort((a, b) => (a.width || 0) - (b.width || 0));
  const preferred =
    sorted.find((s) => (s.width || 0) >= 320 && safeHttpsUrl(s.url)) || sorted[sorted.length - 1];
  return safeHttpsUrl(preferred?.url);
}

function extractVkAttachmentThumb(attachments?: VkAttachment[]): string {
  if (!Array.isArray(attachments)) return '';
  for (const att of attachments) {
    if (att.type === 'photo') {
      const url = pickBestVkImage(att.photo?.sizes);
      if (url) return url;
    }
    if (att.type === 'video') {
      const url = pickBestVkImage(att.video?.image) || pickBestVkImage(att.video?.first_frame);
      if (url) return url;
    }
    if (att.type === 'link') {
      const url = pickBestVkImage(att.link?.photo?.sizes);
      if (url) return url;
    }
  }
  return '';
}

function resolveVkAuthor(ownerId: number | undefined, profiles?: VkEntity[], groups?: VkEntity[]): string {
  if (typeof ownerId !== 'number') return 'ВКонтакте';
  if (ownerId < 0 && Array.isArray(groups)) {
    const group = groups.find((g) => g.id === Math.abs(ownerId));
    if (group?.name) return group.name.slice(0, 120);
  }
  if (ownerId > 0 && Array.isArray(profiles)) {
    const profile = profiles.find((p) => p.id === ownerId);
    const full = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ').trim();
    if (full) return full.slice(0, 120);
  }
  return ownerId < 0 ? `Сообщество ${Math.abs(ownerId)}` : `Профиль ${ownerId}`;
}

function summarizeVkPostTitle(text: string | undefined, objectId: string): string {
  const cleaned = (text || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return `Пост ВКонтакте (${objectId})`;
  return cleaned.length > 96 ? `${cleaned.slice(0, 95).trim()}…` : cleaned;
}

function mapVkApiError(code: number | undefined, context: 'post' | 'video' | 'page'): ApiError {
  if (code === 5 || code === 27) {
    return new ApiError(
      403,
      'VK API отклонил токен VK_ACCESS_TOKEN. Проверьте ключ в Secrets и убедитесь, что он не отозван.',
    );
  }
  if (code === 6) {
    return new ApiError(429, 'Слишком много запросов к VK API. Увеличьте интервал автоопроса.');
  }
  if (code === 15 || code === 28 || code === 30) {
    if (context === 'video') {
      return new ApiError(
        403,
        'Для отдельных видео VK нужен пользовательский ключ с правом video (сервисный ключ лучше работает с открытыми постами и страницами).',
      );
    }
    return new ApiError(403, 'Нет доступа: страница или запись ВКонтакте закрыты настройками приватности.');
  }
  if (code === 104 || code === 113 || code === 210) {
    return new ApiError(404, 'Страница, запись или видео ВКонтакте не найдены.');
  }
  return new ApiError(502, `VK API вернул ошибку${code ? ` (код ${code})` : ''}. Попробуйте позже.`);
}

async function callVkMethod<T>(method: string, params: Record<string, string>): Promise<T> {
  const token = getVkToken();
  if (!token) {
    throw new ApiError(
      428,
      'VK API не подключён: добавьте переменную VK_ACCESS_TOKEN в Secrets (раздел «Подключение»).',
    );
  }
  const endpoint = new URL(`https://api.vk.com/method/${method}`);
  for (const [k, v] of Object.entries(params)) {
    endpoint.searchParams.set(k, v);
  }
  endpoint.searchParams.set('v', VK_API_VERSION);
  endpoint.searchParams.set('access_token', token);

  const response = await fetch(endpoint, {signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)});
  const payload = (await response.json().catch(() => null)) as {
    error?: {error_code?: number};
    response?: T;
  } | null;

  if (!response.ok || !payload) {
    throw new ApiError(502, 'Не удалось получить ответ от VK API.');
  }
  if (payload.error) {
    const context = method.startsWith('video.')
      ? 'video'
      : method === 'wall.getById'
        ? 'post'
        : 'page';
    throw mapVkApiError(payload.error.error_code, context);
  }
  return payload.response as T;
}

async function fetchVkItem(kind: ItemKind, objectId: string): Promise<MetricSnapshot> {
  if (kind === 'post') {
    const res = await callVkMethod<
      VkWallPost[] | {items?: VkWallPost[]; profiles?: VkEntity[]; groups?: VkEntity[]}
    >('wall.getById', {posts: objectId, extended: '1'});

    const items = Array.isArray(res) ? res : res?.items;
    const profiles = Array.isArray(res) ? undefined : res?.profiles;
    const groups = Array.isArray(res) ? undefined : res?.groups;
    const post = items?.[0];

    if (!post) {
      throw new ApiError(404, 'Пост ВКонтакте не найден или удалён.');
    }

    const text = post.text || post.copy_history?.[0]?.text;
    const thumb =
      extractVkAttachmentThumb(post.attachments) ||
      extractVkAttachmentThumb(post.copy_history?.[0]?.attachments);

    return {
      platform: 'vk',
      kind: 'post',
      objectId,
      title: summarizeVkPostTitle(text, objectId),
      author: resolveVkAuthor(post.owner_id, profiles, groups),
      canonicalUrl: `https://vk.com/wall${objectId}`,
      thumbnailUrl: thumb,
      publishedAt: typeof post.date === 'number' ? new Date(post.date * 1000).toISOString() : null,
      capturedAt: new Date().toISOString(),
      views: parseNumber(post.views?.count),
      likes: parseNumber(post.likes?.count),
      comments: parseNumber(post.comments?.count),
      reposts: parseNumber(post.reposts?.count),
    };
  }

  const res = await callVkMethod<{
    items?: Array<{
      owner_id?: number;
      id?: number;
      title?: string;
      date?: number;
      image?: VkPhotoSize[];
      first_frame?: VkPhotoSize[];
      views?: number;
      likes?: {count?: number};
      comments?: number;
      reposts?: {count?: number};
    }>;
    profiles?: VkEntity[];
    groups?: VkEntity[];
  }>('video.get', {videos: objectId, extended: '1'});

  const video = res?.items?.[0];
  if (!video) {
    throw new ApiError(404, 'Видео ВКонтакте не найдено или недоступно с текущим ключом.');
  }

  return {
    platform: 'vk',
    kind: 'video',
    objectId,
    title: (video.title || `Видео ВКонтакте (${objectId})`).slice(0, 180),
    author: resolveVkAuthor(video.owner_id, res?.profiles, res?.groups),
    canonicalUrl: `https://vk.com/video${objectId}`,
    thumbnailUrl: pickBestVkImage(video.image) || pickBestVkImage(video.first_frame),
    publishedAt: typeof video.date === 'number' ? new Date(video.date * 1000).toISOString() : null,
    capturedAt: new Date().toISOString(),
    views: parseNumber(video.views),
    likes: parseNumber(video.likes?.count),
    comments: parseNumber(video.comments),
    reposts: parseNumber(video.reposts?.count),
  };
}

async function fetchVkPage(
  lookupType: 'groupId' | 'userId' | 'screenName',
  value: string,
): Promise<PageSnapshot> {
  let ownerType: 'group' | 'user';
  let numericId: number;

  if (lookupType === 'groupId') {
    ownerType = 'group';
    numericId = Number(value);
  } else if (lookupType === 'userId') {
    ownerType = 'user';
    numericId = Number(value);
  } else {
    const resolved = await callVkMethod<{type?: string; object_id?: number} | Array<unknown>>(
      'utils.resolveScreenName',
      {screen_name: value},
    );
    if (!resolved || Array.isArray(resolved) || !resolved.object_id) {
      throw new ApiError(404, `Страница «${value}» во ВКонтакте не найдена.`);
    }
    if (resolved.type === 'group' || resolved.type === 'page' || resolved.type === 'event') {
      ownerType = 'group';
      numericId = resolved.object_id;
    } else if (resolved.type === 'user') {
      ownerType = 'user';
      numericId = resolved.object_id;
    } else {
      throw new ApiError(400, 'Эта ссылка ВКонтакте не ведёт на профиль или сообщество.');
    }
  }

  let title = '';
  let handle = '';
  let avatarUrl = '';
  let subscribers: number | null = null;
  let videosCount: number | null = null;
  const ownerId = ownerType === 'group' ? -numericId : numericId;

  if (ownerType === 'group') {
    const groupRes = await callVkMethod<VkEntity[] | {groups?: VkEntity[]}>('groups.getById', {
      group_id: String(numericId),
      fields: 'members_count,counters,photo_200',
    });
    const group = Array.isArray(groupRes) ? groupRes[0] : groupRes?.groups?.[0];
    if (!group) {
      throw new ApiError(404, 'Сообщество ВКонтакте не найдено.');
    }
    title = (group.name || `Сообщество ${numericId}`).slice(0, 140);
    handle = group.screen_name ? `@${group.screen_name}` : `club${numericId}`;
    avatarUrl = safeHttpsUrl(group.photo_200) || safeHttpsUrl(group.photo_100);
    subscribers = parseNumber(group.members_count);
    videosCount = parseNumber(group.counters?.videos);
  } else {
    const usersRes = await callVkMethod<VkEntity[]>('users.get', {
      user_ids: String(numericId),
      fields: 'counters,photo_200,screen_name,followers_count',
    });
    const user = usersRes?.[0];
    if (!user) {
      throw new ApiError(404, 'Профиль ВКонтакте не найден.');
    }
    title =
      [user.first_name, user.last_name].filter(Boolean).join(' ').trim() || `Профиль ${numericId}`;
    handle = user.screen_name ? `@${user.screen_name}` : `id${numericId}`;
    avatarUrl = safeHttpsUrl(user.photo_200) || safeHttpsUrl(user.photo_100);
    subscribers =
      parseNumber(user.followers_count) ??
      parseNumber(user.counters?.followers) ??
      parseNumber(user.counters?.friends) ??
      null;
    videosCount = parseNumber(user.counters?.videos);
  }

  let postsCount: number | null = null;
  const recentPublications: PagePublication[] = [];

  try {
    const wall = await callVkMethod<{count?: number; items?: VkWallPost[]}>('wall.get', {
      owner_id: String(ownerId),
      count: String(MAX_VK_WALL_POSTS),
    });
    postsCount = parseNumber(wall?.count);

    for (const post of wall?.items || []) {
      if (typeof post.id !== 'number') continue;
      const objId = `${ownerId}_${post.id}`;
      const text = post.text || post.copy_history?.[0]?.text;
      const thumb =
        extractVkAttachmentThumb(post.attachments) ||
        extractVkAttachmentThumb(post.copy_history?.[0]?.attachments);

      recentPublications.push({
        platform: 'vk',
        kind: 'post',
        objectId: objId,
        title: summarizeVkPostTitle(text, objId),
        canonicalUrl: `https://vk.com/wall${objId}`,
        thumbnailUrl: thumb,
        publishedAt: typeof post.date === 'number' ? new Date(post.date * 1000).toISOString() : null,
        views: parseNumber(post.views?.count),
        likes: parseNumber(post.likes?.count),
        comments: parseNumber(post.comments?.count),
        reposts: parseNumber(post.reposts?.count),
      });
    }
  } catch {
    // Wall may be closed even when public group/profile metadata is readable
  }

  const totalRecentViews = recentPublications.reduce(
    (sum, pub) => sum + (pub.views ?? 0),
    0,
  );

  return {
    platform: 'vk',
    pageId: String(ownerId),
    title,
    handle,
    canonicalUrl:
      ownerType === 'group'
        ? `https://vk.com/club${numericId}`
        : `https://vk.com/id${numericId}`,
    avatarUrl,
    capturedAt: new Date().toISOString(),
    subscribers,
    totalViews: recentPublications.length > 0 ? totalRecentViews : null,
    videosCount,
    postsCount,
    recentPublications,
  };
}

function makeRateLimiter(map: Map<string, RateLimitBucket>, maxReq: number) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const clientKey = req.ip || 'local';
    const now = Date.now();
    if (map.size >= MAX_RATE_BUCKETS) {
      for (const [key, entry] of map) {
        if (now > entry.resetAt) map.delete(key);
      }
      if (map.size >= MAX_RATE_BUCKETS) {
        const oldestKey = map.keys().next().value;
        if (oldestKey !== undefined) map.delete(oldestKey);
      }
    }
    const bucket = map.get(clientKey);
    if (!bucket || now > bucket.resetAt) {
      map.set(clientKey, {count: 1, resetAt: now + RATE_WINDOW_MS});
      next();
      return;
    }
    if (bucket.count >= maxReq) {
      res.status(429).json({
        error: 'Слишком частые запросы. Подождите минуту и повторите попытку.',
      });
      return;
    }
    bucket.count += 1;
    next();
  };
}

function verifySameOriginOnApi(req: Request, res: Response, next: NextFunction): void {
  const origin = req.get('origin');
  if (!origin) {
    next();
    return;
  }
  const forwardedHost = (req.get('x-forwarded-host') || req.get('host') || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (!forwardedHost) {
    next();
    return;
  }
  try {
    const originHost = new URL(origin).host.toLowerCase();
    if (originHost === forwardedHost) {
      next();
      return;
    }
  } catch {
    // Fall through to reject malformed Origin header
  }
  res.status(403).json({error: 'Запрос с другого домена запрещён.'});
}

const checkRateLimit = makeRateLimiter(rateBuckets, RATE_MAX_REQUESTS);
const checkAiRateLimit = makeRateLimiter(aiRateBuckets, AI_RATE_MAX_REQUESTS);
const checkArchiveRateLimit = makeRateLimiter(archiveRateBuckets, ARCHIVE_RATE_MAX_REQUESTS);

type ResolvedResult =
  | {targetType: 'item'; snapshot: MetricSnapshot}
  | {targetType: 'page'; pageSnapshot: PageSnapshot};

async function resolveAnyTarget(rawUrl: string): Promise<ResolvedResult> {
  const target = parseTarget(rawUrl);
  if (!target) {
    throw new ApiError(
      400,
      'Не удалось распознать ссылку. Подойдёт канал/видео YouTube (youtube.com/@handle, watch?v=...) или страница/пост ВКонтакте (vk.com/name, wall-123_456).',
    );
  }

  if (target.targetType === 'item') {
    const snapshot =
      target.platform === 'youtube'
        ? await fetchYoutubeItem(target.objectId)
        : await fetchVkItem(target.kind, target.objectId);
    return {targetType: 'item', snapshot};
  }

  const pageSnapshot =
    target.platform === 'youtube'
      ? await fetchYoutubePage(target.lookupType, target.value)
      : await fetchVkPage(target.lookupType, target.value);
  return {targetType: 'page', pageSnapshot};
}

const MAX_YT_ALL_VIDEOS = 500;
const MAX_VK_ALL_POSTS = 1000;

async function fetchAllYoutubePublications(
  channelId: string,
  requestedLimit: number,
): Promise<{publications: PagePublication[]; totalAvailable: number | null; hasMore: boolean}> {
  const apiKey = getYoutubeKey();
  if (!apiKey) {
    throw new ApiError(428, 'YouTube API не подключён.');
  }
  if (!YT_CHANNEL_ID_RE.test(channelId)) {
    throw new ApiError(400, 'Некорректный ID канала YouTube.');
  }

  const limit = Math.max(50, Math.min(MAX_YT_ALL_VIDEOS, Math.round(requestedLimit)));
  const channelUrl = new URL('https://www.googleapis.com/youtube/v3/channels');
  channelUrl.searchParams.set('part', 'contentDetails,statistics');
  channelUrl.searchParams.set('id', channelId);
  channelUrl.searchParams.set('key', apiKey);

  const channelData = await fetchYoutubeJson<{
    items?: Array<{
      contentDetails?: {relatedPlaylists?: {uploads?: string}};
      statistics?: {videoCount?: string};
    }>;
  }>(channelUrl);

  const channel = channelData.items?.[0];
  const uploadsPlaylistId = channel?.contentDetails?.relatedPlaylists?.uploads || '';
  const totalAvailable = parseNumber(channel?.statistics?.videoCount);

  if (!uploadsPlaylistId || !YT_PLAYLIST_ID_RE.test(uploadsPlaylistId)) {
    return {publications: [], totalAvailable, hasMore: false};
  }

  const collectedIds: string[] = [];
  let pageToken = '';
  let hasMore = false;

  while (collectedIds.length < limit) {
    const batchSize = Math.min(50, limit - collectedIds.length);
    const playlistUrl = new URL('https://www.googleapis.com/youtube/v3/playlistItems');
    playlistUrl.searchParams.set('part', 'contentDetails');
    playlistUrl.searchParams.set('playlistId', uploadsPlaylistId);
    playlistUrl.searchParams.set('maxResults', String(batchSize));
    if (pageToken) playlistUrl.searchParams.set('pageToken', pageToken);
    playlistUrl.searchParams.set('key', apiKey);

    const playlistData = await fetchYoutubeJson<{
      nextPageToken?: string;
      items?: Array<{contentDetails?: {videoId?: string}}>;
    }>(playlistUrl);

    const ids = (playlistData.items || [])
      .map((entry) => entry.contentDetails?.videoId || '')
      .filter((id) => YT_VIDEO_ID_RE.test(id));
    if (ids.length === 0) {
      hasMore = false;
      break;
    }
    collectedIds.push(...ids);

    if (playlistData.nextPageToken) {
      pageToken = playlistData.nextPageToken;
      hasMore = collectedIds.length >= limit;
    } else {
      hasMore = false;
      break;
    }
  }

  const publications: PagePublication[] = [];
  for (let i = 0; i < collectedIds.length; i += 50) {
    const chunk = collectedIds.slice(i, i + 50);
    const videosUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
    videosUrl.searchParams.set('part', 'snippet,statistics');
    videosUrl.searchParams.set('id', chunk.join(','));
    videosUrl.searchParams.set('key', apiKey);

    const videosData = await fetchYoutubeJson<{
      items?: Array<{
        id?: string;
        snippet?: {
          title?: string;
          publishedAt?: string;
          thumbnails?: Record<string, {url?: string}>;
        };
        statistics?: {
          viewCount?: string;
          likeCount?: string;
          commentCount?: string;
        };
      }>;
    }>(videosUrl);

    for (const v of videosData.items || []) {
      if (!v.id || !YT_VIDEO_ID_RE.test(v.id)) continue;
      const vt = v.snippet?.thumbnails || {};
      publications.push({
        platform: 'youtube',
        kind: 'video',
        objectId: v.id,
        title: (v.snippet?.title || `Видео (${v.id})`).slice(0, 160),
        canonicalUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}`,
        thumbnailUrl:
          safeHttpsUrl(vt.medium?.url) ||
          safeHttpsUrl(vt.default?.url) ||
          safeHttpsUrl(vt.high?.url),
        publishedAt: typeof v.snippet?.publishedAt === 'string' ? v.snippet.publishedAt : null,
        views: parseNumber(v.statistics?.viewCount),
        likes: parseNumber(v.statistics?.likeCount),
        comments: parseNumber(v.statistics?.commentCount),
        reposts: null,
      });
    }
  }

  publications.sort((a, b) => {
    const ta = a.publishedAt ? new Date(a.publishedAt).getTime() : 0;
    const tb = b.publishedAt ? new Date(b.publishedAt).getTime() : 0;
    return tb - ta;
  });

  return {publications, totalAvailable, hasMore};
}

async function fetchAllVkPublications(
  ownerIdRaw: string,
  requestedLimit: number,
): Promise<{publications: PagePublication[]; totalAvailable: number | null; hasMore: boolean}> {
  if (!/^-?\d{1,15}$/.test(ownerIdRaw)) {
    throw new ApiError(400, 'Некорректный ID страницы ВКонтакте.');
  }
  const ownerId = Number(ownerIdRaw);
  const limit = Math.max(100, Math.min(MAX_VK_ALL_POSTS, Math.round(requestedLimit)));

  const publications: PagePublication[] = [];
  let totalAvailable: number | null = null;
  let offset = 0;

  while (offset < limit) {
    const count = Math.min(100, limit - offset);
    if (offset > 0) {
      await new Promise((r) => setTimeout(r, 220));
    }
    const wall = await callVkMethod<{count?: number; items?: VkWallPost[]}>('wall.get', {
      owner_id: String(ownerId),
      offset: String(offset),
      count: String(count),
    });

    if (totalAvailable === null) {
      totalAvailable = parseNumber(wall?.count);
    }

    const items = wall?.items || [];
    if (items.length === 0) break;

    for (const post of items) {
      if (typeof post.id !== 'number') continue;
      const objId = `${ownerId}_${post.id}`;
      const text = post.text || post.copy_history?.[0]?.text;
      const thumb =
        offset < 100
          ? extractVkAttachmentThumb(post.attachments) ||
            extractVkAttachmentThumb(post.copy_history?.[0]?.attachments)
          : '';

      publications.push({
        platform: 'vk',
        kind: 'post',
        objectId: objId,
        title: summarizeVkPostTitle(text, objId),
        canonicalUrl: `https://vk.com/wall${objId}`,
        thumbnailUrl: thumb,
        publishedAt: typeof post.date === 'number' ? new Date(post.date * 1000).toISOString() : null,
        views: parseNumber(post.views?.count),
        likes: parseNumber(post.likes?.count),
        comments: parseNumber(post.comments?.count),
        reposts: parseNumber(post.reposts?.count),
      });
    }

    offset += items.length;
    if (items.length < count) break;
    if (totalAvailable !== null && offset >= totalAvailable) break;
  }

  const hasMore =
    totalAvailable !== null ? publications.length < totalAvailable && offset >= limit : false;

  return {publications, totalAvailable, hasMore};
}

async function runAiAudit(body: Record<string, unknown>): Promise<AiAuditResult> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new ApiError(503, 'ИИ-анализ сейчас недоступен: ключ Gemini не настроен на сервере.');
  }

  const mode = body.mode === 'page' ? 'page' : body.mode === 'item' ? 'item' : null;
  if (!mode) {
    throw new ApiError(400, 'Некорректный тип объекта для разбора.');
  }

  const platform = body.platform === 'vk' ? 'ВКонтакте' : 'YouTube';
  const title = sanitizeText(body.title, 180) || 'Без названия';
  const handleOrAuthor = sanitizeText(body.handleOrAuthor, 120);

  let dataBrief = '';
  if (mode === 'page') {
    const subscribers = parseNonNegativeNumber(body.subscribers);
    const totalViews = parseNonNegativeNumber(body.totalViews);
    const videosCount = parseNonNegativeNumber(body.videosCount);
    const postsCount = parseNonNegativeNumber(body.postsCount);
    const rawPubs = Array.isArray(body.recentPublications)
      ? body.recentPublications.slice(0, MAX_VK_WALL_POSTS)
      : [];

    const normalizedPubs = rawPubs.map((raw) => {
      const p = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      const views = parseNonNegativeNumber(p.views) ?? 0;
      const likes = parseNonNegativeNumber(p.likes) ?? 0;
      const comments = parseNonNegativeNumber(p.comments) ?? 0;
      const reposts = parseNonNegativeNumber(p.reposts);
      return {
        title: sanitizeText(p.title, 100) || 'Без заголовка',
        views,
        likes,
        comments,
        reposts,
        er: views > 0 ? ((likes / views) * 100).toFixed(2) : '—',
        dateStr: sanitizeText(p.publishedAt, 32).slice(0, 10) || 'неизвестно',
      };
    });

    const sampleViews = normalizedPubs.reduce((s, p) => s + p.views, 0);
    const sampleLikes = normalizedPubs.reduce((s, p) => s + p.likes, 0);
    const sampleComments = normalizedPubs.reduce((s, p) => s + p.comments, 0);
    const avgSampleViews =
      normalizedPubs.length > 0 ? Math.round(sampleViews / normalizedPubs.length) : 0;
    const avgSampleEr =
      sampleViews > 0 ? ((sampleLikes / sampleViews) * 100).toFixed(2) : '—';

    const byViews = [...normalizedPubs].sort((a, b) => b.views - a.views);
    const topPubs = byViews.slice(0, 5);
    const bottomPubs = byViews.length > 5 ? byViews.slice(-5).reverse() : [];

    const formatLine = (p: (typeof normalizedPubs)[number], idx: number) =>
      `${idx + 1}. "${p.title}" | ${p.dateStr} | просм: ${p.views} | лайки: ${p.likes} | комм: ${p.comments}${p.reposts !== null ? ` | репосты: ${p.reposts}` : ''} | ER: ${p.er}%`;

    const pubLines = normalizedPubs.slice(0, 35).map(formatLine);

    dataBrief = [
      `Площадка: ${platform}`,
      `Страница/канал: ${title} (${handleOrAuthor})`,
      `Подписчики: ${subscribers ?? 'скрыто/нет'}`,
      `Просмотры (общие/по выборке): ${totalViews ?? sampleViews}`,
      `Всего роликов: ${videosCount ?? 'нет данных'}`,
      `Всего записей на стене: ${postsCount ?? 'нет данных'}`,
      `Агрегаты по загруженной выборке (${normalizedPubs.length} шт.): суммарно ${sampleViews} просм., ${sampleLikes} лайк., ${sampleComments} комм., ср. просмотры: ${avgSampleViews}, ср. ER: ${avgSampleEr}%`,
      topPubs.length > 0 ? `Топ-5 по просмотрам:\n${topPubs.map(formatLine).join('\n')}` : '',
      bottomPubs.length > 0 ? `Худшие-5 по просмотрам:\n${bottomPubs.map(formatLine).join('\n')}` : '',
      `Свежие публикации (до 35 из ${normalizedPubs.length} шт.):`,
      pubLines.length > 0 ? pubLines.join('\n') : 'Публикации не загружены (стена закрыта или пуста).',
    ]
      .filter(Boolean)
      .join('\n\n');
  } else {
    const views = parseNonNegativeNumber(body.views);
    const likes = parseNonNegativeNumber(body.likes);
    const comments = parseNonNegativeNumber(body.comments);
    const reposts = parseNonNegativeNumber(body.reposts);
    const er = views && likes !== null && views > 0 ? ((likes / views) * 100).toFixed(2) : '—';
    const publishedAt = sanitizeText(body.publishedAt, 32).slice(0, 10) || 'неизвестно';
    const snapshotsCount = parseNonNegativeNumber(body.snapshotsCount) ?? 1;

    dataBrief = [
      `Площадка: ${platform}`,
      `Отдельная публикация: "${title}"`,
      `Автор: ${handleOrAuthor}`,
      `Дата публикации: ${publishedAt}`,
      `Просмотры: ${views ?? 'нет'}`,
      `Лайки: ${likes ?? 'нет'}`,
      `Комментарии: ${comments ?? 'нет'}`,
      `Репосты: ${reposts ?? 'нет'}`,
      `ER (лайки/просмотры): ${er}%`,
      `Число замеров динамики: ${snapshotsCount}`,
    ].join('\n');
  }

  const systemInstruction =
    'Ты — жёсткий, честный, острый на язык и практичный аналитик роста YouTube и ВКонтакте. Пиши строго на русском языке, без воды, комплиментов и шаблонных фраз. ' +
    'Опирайся ТОЛЬКО на переданные реальные цифры и заголовки — не выдумывай статистику. ' +
    'Оцени потенциал страницы/публикации по шкале от 1 до 10 честно: слабым цифрам ставь низкую оценку, сильным — высокую. ' +
    'План действий должен быть полностью легальным (упаковка, заголовки, хуки, удержание, частота, форматы, темы), без советов про накрутку или ботов.';

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: `Сделай жёсткий полный разбор на основе этих реальных метрик:\n\n${dataBrief}`,
    system_instruction: systemInstruction,
    generation_config: {
      thinking_level: 'low',
    },
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          verdict: {
            type: 'string',
            description: 'Жёсткий прямой вывод о текущем состоянии в 1–2 предложениях.',
          },
          potentialScore: {
            type: 'integer',
            description: 'Честная оценка потенциала роста от 1 до 10.',
          },
          potentialReason: {
            type: 'string',
            description: 'Почему именно такая оценка потенциала (2 коротких предложения с опорой на цифры).',
          },
          strengths: {
            type: 'array',
            items: {type: 'string'},
            description: '2–3 конкретные сильные стороны по фактам.',
          },
          weaknesses: {
            type: 'array',
            items: {type: 'string'},
            description: '2–4 слабых места и реальные причины потери охватов.',
          },
          contentBreakdown: {
            type: 'string',
            description: 'Разбор контента: какие именно темы/посты вытаскивают просмотры, а какие тянут вниз.',
          },
          actionPlan: {
            type: 'array',
            items: {type: 'string'},
            description: '3–4 конкретных легальных шага для кратного роста органических просмотров.',
          },
        },
        required: [
          'verdict',
          'potentialScore',
          'potentialReason',
          'strengths',
          'weaknesses',
          'contentBreakdown',
          'actionPlan',
        ],
      },
    },
  });

  const rawOutput = interaction.output_text?.trim() || '';
  if (!rawOutput) {
    throw new ApiError(502, 'Модель не вернула текст разбора. Попробуйте повторить запрос.');
  }

  // Safely strip optional markdown fences if a model wraps JSON output.
  const fencedMatch = rawOutput.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidateJson = fencedMatch ? fencedMatch[1].trim() : rawOutput;
  const braceStart = candidateJson.indexOf('{');
  const braceEnd = candidateJson.lastIndexOf('}');
  const jsonSlice =
    braceStart !== -1 && braceEnd > braceStart
      ? candidateJson.slice(braceStart, braceEnd + 1)
      : candidateJson;

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(jsonSlice) as Record<string, unknown>;
  } catch {
    throw new ApiError(502, 'Не удалось разобрать ответ ИИ. Попробуйте ещё раз.');
  }

  const scoreRaw = typeof parsed.potentialScore === 'number' ? Math.round(parsed.potentialScore) : 5;
  const potentialScore = Math.max(1, Math.min(10, scoreRaw));
  const toStrArray = (val: unknown) =>
    Array.isArray(val)
      ? val
          .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
          .map((x) => x.trim().slice(0, 320))
          .slice(0, 5)
      : [];

  return {
    generatedAt: new Date().toISOString(),
    verdict: sanitizeText(parsed.verdict, 400) || 'Разбор завершён.',
    potentialScore,
    potentialReason: sanitizeText(parsed.potentialReason, 400),
    strengths: toStrArray(parsed.strengths),
    weaknesses: toStrArray(parsed.weaknesses),
    contentBreakdown: sanitizeText(parsed.contentBreakdown, 700),
    actionPlan: toStrArray(parsed.actionPlan),
  };
}

async function startServer(): Promise<void> {
  const isProduction = process.env.NODE_ENV === 'production';
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (isProduction) {
      res.setHeader(
        'Content-Security-Policy',
        "object-src 'none'; base-uri 'self';",
      );
    }
    next();
  });
  app.use(express.json({limit: '192kb'}));
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err && typeof err === 'object' && 'status' in err && (err as {status?: number}).status === 413) {
      res.status(413).json({error: 'Слишком большой объём данных для одного запроса.'});
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({error: 'Некорректный формат запроса.'});
      return;
    }
    next(err);
  });

  app.get('/api/config-status', checkRateLimit, (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      youtubeConfigured: Boolean(getYoutubeKey()),
      vkConfigured: Boolean(getVkToken()),
    });
  });

  app.post('/api/metrics', verifySameOriginOnApi, checkRateLimit, async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const url = typeof req.body?.url === 'string' ? req.body.url : '';
    try {
      const resolved = await resolveAnyTarget(url);
      res.json(resolved);
    } catch (error) {
      if (error instanceof ApiError) {
        res.status(error.status).json({error: error.message});
        return;
      }
      if (error instanceof Error && error.name === 'TimeoutError') {
        res.status(504).json({error: 'Превышено время ожидания ответа от API площадки.'});
        return;
      }
      res.status(500).json({error: 'Внутренняя ошибка при запросе метрик.'});
    }
  });

  app.post('/api/page-posts', verifySameOriginOnApi, checkArchiveRateLimit, async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const platform = req.body?.platform === 'vk' ? 'vk' : req.body?.platform === 'youtube' ? 'youtube' : null;
    const pageId = typeof req.body?.pageId === 'string' ? req.body.pageId.trim() : '';
    const limitRaw = typeof req.body?.limit === 'number' ? req.body.limit : Number(req.body?.limit);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 200;

    if (!platform || !pageId) {
      res.status(400).json({error: 'Не указаны площадка или ID страницы.'});
      return;
    }

    try {
      const result =
        platform === 'youtube'
          ? await fetchAllYoutubePublications(pageId, limit)
          : await fetchAllVkPublications(pageId, limit);
      res.json(result);
    } catch (error) {
      if (error instanceof ApiError) {
        res.status(error.status).json({error: error.message});
        return;
      }
      if (error instanceof Error && error.name === 'TimeoutError') {
        res.status(504).json({error: 'Превышено время ожидания ответа при загрузке архива.'});
        return;
      }
      res.status(502).json({error: 'Не удалось догрузить архив публикаций.'});
    }
  });

  app.post('/api/metrics/batch', verifySameOriginOnApi, checkRateLimit, async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const urls = Array.isArray(req.body?.urls) ? req.body.urls : [];
    const safeUrls = urls
      .filter((u: unknown): u is string => typeof u === 'string' && u.trim().length > 0 && u.length <= 500)
      .slice(0, MAX_BATCH_ITEMS);

    if (safeUrls.length === 0) {
      res.status(400).json({error: 'Список ссылок для обновления пуст.'});
      return;
    }

    const settled = await Promise.allSettled(safeUrls.map((u: string) => resolveAnyTarget(u)));
    const results = settled.map((entry, idx) => {
      if (entry.status === 'fulfilled') {
        return {ok: true, url: safeUrls[idx], ...entry.value};
      }
      const message =
        entry.reason instanceof ApiError
          ? entry.reason.message
          : 'Не удалось обновить метрики для этой ссылки.';
      return {ok: false, url: safeUrls[idx], error: message};
    });

    res.json({results});
  });

  app.post('/api/ai-audit', verifySameOriginOnApi, checkAiRateLimit, async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    try {
      const audit = await runAiAudit(body);
      res.json({audit});
    } catch (error) {
      if (error instanceof ApiError) {
        res.status(error.status).json({error: error.message});
        return;
      }
      const errMsg = error instanceof Error ? error.message : '';
      if (/429|RESOURCE_EXHAUSTED/i.test(errMsg)) {
        res.status(429).json({
          error: 'Превышен лимит запросов к ИИ-модели. Попробуйте через минуту или проверьте Settings > Secrets.',
        });
        return;
      }
      if (/403|PERMISSION_DENIED|API_KEY_INVALID/i.test(errMsg)) {
        res.status(403).json({
          error: 'Проверьте ключ Gemini в панели Settings > Secrets.',
        });
        return;
      }
      res.status(502).json({error: 'Не удалось выполнить ИИ-разбор. Попробуйте позже.'});
    }
  });

  if (!isProduction) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true, hmr: false, ws: false},
      appType: 'spa',
    });
    // Vite 8's /@vite/client still attempts an HMR WebSocket connection to :24678
    // even when hmr/ws are disabled in middlewareMode. Replace the HMR transport
    // with a silent no-op so all client exports (updateStyle, removeStyle,
    // createHotContext) work without WebSocket or SendBeforeConnectError.
    app.get('/@vite/client', async (_req: Request, res: Response, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) {
          next();
          return;
        }
        const startMarker = 'const transport = normalizeModuleRunnerTransport(';
        const endMarker = 'let willUnload = false;';
        const startIdx = result.code.indexOf(startMarker);
        const endIdx = result.code.indexOf(endMarker, startIdx);
        const patched =
          startIdx !== -1 && endIdx !== -1
            ? `${result.code.slice(0, startIdx)}const transport = { connect: async () => {}, disconnect: async () => {}, send: async () => {}, invoke: async () => {}, timeout: 30000 };\n${result.code.slice(endIdx)}`
            : result.code;
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(patched);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(
        express.static(distDir, {
          setHeaders(res, filePath) {
            if (filePath.endsWith('sw.js') || filePath.endsWith('manifest.webmanifest')) {
              res.setHeader('Cache-Control', 'no-cache');
            }
            if (filePath.endsWith('manifest.webmanifest')) {
              res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            }
          },
        }),
      );
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Metric server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
