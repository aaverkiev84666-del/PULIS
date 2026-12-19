// @ts-nocheck
const origFetch = window.fetch.bind(window);

function parseNum(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const s = raw.replace(/\u00a0|\u202f/g, ' ').trim().toLowerCase();
  const m = s.match(/([\d\s.,]+)\s*(млрд|млн|тыс|b|m|k)?/);
  if (!m) return null;
  let num = parseFloat(m[1].replace(/\s/g, '').replace(',', '.'));
  if (!Number.isFinite(num)) return null;
  const u = m[2] || '';
  if (u === 'тыс' || u === 'k') num *= 1e3;
  if (u === 'млн' || u === 'm') num *= 1e6;
  if (u === 'млрд' || u === 'b') num *= 1e9;
  return Math.round(num);
}

async function fetchText(url: string): Promise<string> {
  const proxies = [
    `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(url)}`,
    `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
  ];
  for (const p of proxies) {
    try {
      const r = await origFetch(p);
      if (!r.ok) continue;
      const t = await r.text();
      if (t && t.length > 300) return t;
    } catch {}
  }
  throw new Error('Не удалось получить данные');
}

async function getYouTubeVideo(id: string): Promise<any> {
  let views = null, likes = null, title = 'YouTube видео', author = 'YouTube', thumb = '';
  try {
    const r = await origFetch(`https://returnyoutubedislikeapi.com/votes?videoId=${encodeURIComponent(id)}`);
    if (r.ok) {
      const d = await r.json();
      if (typeof d.viewCount === 'number') views = d.viewCount;
      if (typeof d.likes === 'number') likes = d.likes;
    }
  } catch {}
  try {
    const r = await origFetch(`https://www.youtube.com/oembed?url=${encodeURIComponent('https://www.youtube.com/watch?v=' + id)}&format=json`);
    if (r.ok) {
      const d = await r.json();
      if (d.title) title = d.title;
      if (d.author_name) author = d.author_name;
      if (d.thumbnail_url) thumb = d.thumbnail_url;
    }
  } catch {}
  return {
    platform: 'youtube', kind: 'video', objectId: id, title, author,
    canonicalUrl: `https://www.youtube.com/watch?v=${id}`, thumbnailUrl: thumb,
    publishedAt: null, capturedAt: new Date().toISOString(),
    views, likes, comments: null, reposts: null,
  };
}

async function getYouTubePage(url: string): Promise<any> {
  const html = await fetchText(url);
  const title = html.match(/<meta property="og:title" content="([^"]+)"/)?.[1]
    || html.match(/<title>([^<]+)<\/title>/)?.[1]?.replace(/\s*-\s*YouTube$/, '') || 'YouTube канал';
  const avatarUrl = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1] || '';
  const subRaw = html.match(/"subscriberCountText":\{"simpleText":"([^"]+)"/)?.[1]
    || html.match(/([\d\s\u00a0.,]+\s*(?:тыс\.?|млн\.?)?)\s*подписчик/)?.[1];
  const vidRaw = html.match(/"videosCountText":\{"runs":\[\{"text":"([^"]+)"/)?.[1]
    || html.match(/([\d\s\u00a0.,]+\s*(?:тыс\.?|млн\.?)?)\s*видео/)?.[1];
  const handle = url.match(/@([^/?#]+)/)?.[1] ? '@' + url.match(/@([^/?#]+)/)[1] : url.split('/').filter(Boolean).pop() || '';
  return {
    platform: 'youtube', pageId: html.match(/"externalId":"(UC[^"]+)"/)?.[1] || handle,
    title, handle, canonicalUrl: url, avatarUrl, capturedAt: new Date().toISOString(),
    subscribers: parseNum(subRaw), totalViews: null, videosCount: parseNum(vidRaw),
    postsCount: null, recentPublications: [],
  };
}

async function getVk(rawUrl: string): Promise<any> {
  const u = new URL(rawUrl);
  const path = u.pathname + u.search;
  let html = '';
  try { html = await fetchText('https://m.vk.com' + path); }
  catch { html = await fetchText('https://vk.com' + path); }
  const title = html.match(/<meta property="og:title" content="([^"]+)"/)?.[1] || 'ВКонтакте';
  const image = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1] || '';
  const desc = html.match(/<meta property="og:description" content="([^"]+)"/)?.[1] || '';
  const capturedAt = new Date().toISOString();
  if (/\/(wall|video|clip|photo|topic)/.test(path)) {
    const idMatch = path.match(/(?:wall|video|clip)(-?\d+_\d+)/);
    return {
      targetType: 'item',
      snapshot: {
        platform: 'vk', kind: /video|clip/.test(path) ? 'video' : 'post',
        objectId: idMatch ? idMatch[1] : path.slice(1).replace(/\W+/g, '_'),
        title, author: title, canonicalUrl: rawUrl, thumbnailUrl: image,
        publishedAt: null, capturedAt,
        views: parseNum(desc.match(/([\d\s\u00a0.,]+)\s*просмотр/)?.[1]),
        likes: parseNum(desc.match(/([\d\s\u00a0.,]+)\s*(?:нравится|лайк)/i)?.[1]),
        comments: parseNum(desc.match(/([\d\s\u00a0.,]+)\s*комментар/)?.[1]),
        reposts: parseNum(desc.match(/([\d\s\u00a0.,]+)\s*(?:репост|поделил)/)?.[1]),
      },
    };
  }
  return {
    targetType: 'page',
    pageSnapshot: {
      platform: 'vk', pageId: u.pathname.replace(/^\//, '') || 'vk',
      title, handle: u.pathname.replace(/^\//, ''), canonicalUrl: rawUrl,
      avatarUrl: image, capturedAt,
      subscribers: parseNum(desc.match(/([\d\s\u00a0.,]+)\s*(?:подписчик|участник)/)?.[1]),
      totalViews: null, videosCount: null,
      postsCount: parseNum(desc.match(/([\d\s\u00a0.,]+)\s*запис/)?.[1]),
      recentPublications: [],
    },
  };
}

async function resolveMetrics(rawUrl: string): Promise<any> {
  const url = rawUrl.trim();
  if (/youtube\.com|youtu\.be/i.test(url)) {
    let id = '';
    if (/youtu\.be\/([^?&/]+)/.test(url)) id = url.match(/youtu\.be\/([^?&/]+)/)![1];
    else if (/[?&]v=([^?&/]+)/.test(url)) id = url.match(/[?&]v=([^?&/]+)/)![1];
    else if (/\/shorts\/([^?&/]+)/.test(url)) id = url.match(/\/shorts\/([^?&/]+)/)![1];
    if (id) return {targetType: 'item', snapshot: await getYouTubeVideo(id)};
    return {targetType: 'page', pageSnapshot: await getYouTubePage(url)};
  }
  if (/vk\.com|vk\.ru/i.test(url)) return await getVk(url);
  throw new Error('Поддерживаются ссылки YouTube и VK');
}

window.fetch = async (input: any, init?: any) => {
  const urlStr = typeof input === 'string' ? input : input?.url || '';
  if (urlStr.includes('/api/')) {
    const jsonRes = (obj: any, status = 200) =>
      new Response(JSON.stringify(obj), {status, headers: {'Content-Type': 'application/json'}});

    if (urlStr.includes('/api/config-status')) {
      return jsonRes({hasApiKey: false, configured: false, aiConfigured: false});
    }
    if (urlStr.includes('/api/metrics/batch')) {
      let urls: string[] = [];
      try { urls = JSON.parse(init?.body || '{}').urls || []; } catch {}
      const results = [];
      for (const u of urls.slice(0, 15)) {
        try {
          const r = await resolveMetrics(u);
          if (r.targetType === 'page') results.push({ok: true, url: u, targetType: 'page', pageSnapshot: r.pageSnapshot});
          else results.push({ok: true, url: u, targetType: 'item', snapshot: r.snapshot});
        } catch (e: any) {
          results.push({ok: false, url: u, error: e?.message || 'Ошибка'});
        }
      }
      return jsonRes({results});
    }
    if (urlStr.includes('/api/metrics')) {
      let rawUrl = '';
      try { rawUrl = JSON.parse(init?.body || '{}').url || ''; } catch {}
      try { return jsonRes(await resolveMetrics(rawUrl)); }
      catch (e: any) { return jsonRes({error: e?.message || 'Ошибка'}, 400); }
    }
    return jsonRes({error: 'ИИ-разбор сейчас недоступен'}, 400);
  }
  return origFetch(input, init);
};
