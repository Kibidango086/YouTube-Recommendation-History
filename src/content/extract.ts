import type { VideoItem } from '../types';
import {
  cleanTitle,
  firstAttr,
  firstImageSrc,
  firstText,
  isShortUrl,
  textOf,
  thumbnailFor,
  videoIdFromUrl,
} from '../core/video';

/**
 * All YouTube DOM knowledge lives in this file.
 *
 * YouTube currently runs two card implementations side by side:
 *   - `yt-lockup-view-model`  → home, subscriptions, channel pages (new)
 *   - `ytd-video-renderer`    → search results (old)
 *   - `ytd-compact-video-renderer` → watch-page sidebar (old)
 * Every extractor returns the same normalised `VideoItem`, so the rest of the
 * app never branches on which renderer YouTube felt like shipping today.
 *
 * If YouTube changes its markup, this is the only file that needs editing, and
 * `tests/extract.test.ts` runs against real captured markup so a regression is
 * caught before it reaches the browser.
 */

interface SelectorSet {
  /** Container elements that each hold exactly one video card. */
  containers: string[];
  /** Selectors inside a container, in priority order. */
  title: string[];
  link: string[];
  thumbnail: string[];
  channel: string[];
  channelLink: string[];
  duration: string[];
  metadataRows: string[];
}

const LOCKUP: SelectorSet = {
  containers: [
    'ytd-rich-item-renderer yt-lockup-view-model',
    'ytd-rich-grid-media yt-lockup-view-model',
    'yt-lockup-view-model',
  ],
  title: ['h3 a', 'h3 span', 'a.ytLockupMetadataViewModelTitle'],
  link: ['a.ytLockupMetadataViewModelTitle', 'a.ytLockupViewModelContentImage', 'a[href*="/watch"]'],
  thumbnail: ['yt-thumbnail-view-model img', 'img'],
  channel: ['.ytContentMetadataViewModelMetadataRow span'],
  channelLink: ['a[href^="/@"]', 'a[href*="/channel/"]'],
  duration: ['yt-thumbnail-badge-view-model', 'ytd-thumbnail-overlay-time-status-renderer'],
  metadataRows: ['.ytContentMetadataViewModelMetadataRow'],
};

const VIDEO_RENDERER: SelectorSet = {
  containers: ['ytd-video-renderer', 'ytd-compact-video-renderer', 'ytd-grid-video-renderer'],
  title: ['#video-title', 'h3 a', 'a#video-title-link'],
  link: ['a#video-title', 'a#thumbnail', 'a[href*="/watch"]'],
  thumbnail: ['ytd-thumbnail img', 'img'],
  channel: ['#channel-name a', 'ytd-channel-name a', '.ytd-channel-name a'],
  channelLink: ['#channel-name a', 'a[href^="/@"]', 'a[href*="/channel/"]'],
  duration: ['ytd-thumbnail-overlay-time-status-renderer #text', 'span.ytd-thumbnail-overlay-time-status-renderer'],
  metadataRows: ['#metadata-line'],
};

/**
 * Broadest-first, so a card's outermost element wins and the dedupe by video id
 * removes the inner match. Selection order also keeps DOM order for rendering.
 */
export const CARD_SELECTOR = [
  'ytd-rich-item-renderer',
  'ytd-rich-grid-media',
  'yt-lockup-view-model',
  'ytd-video-renderer',
  'ytd-compact-video-renderer',
  'ytd-grid-video-renderer',
].join(', ');

/** The feed roots we are willing to snapshot, in priority order. */
export const FEED_ROOTS: string[] = [
  'ytd-browse[page-subtype="home"] ytd-rich-grid-renderer',
  'ytd-two-column-browse-results-renderer ytd-rich-grid-renderer',
  'ytd-section-list-renderer #contents',
  'ytd-search ytd-section-list-renderer #contents',
  'ytd-browse ytd-rich-grid-renderer',
];

/**
 * Resolves a card href.
 *
 * Always against YouTube's origin, never the ambient one: relative hrefs like
 * `/watch?v=…` are YouTube paths by definition, and resolving them against a
 * stray `base` would make the id parser reject them as off-site links.
 */
function resolveHref(href: string | null): string | null {
  if (!href) return null;
  try {
    return new URL(href, 'https://www.youtube.com').toString();
  } catch {
    return null;
  }
}

function looksLikeVideo(href: string | null): boolean {
  if (!href) return false;
  return Boolean(videoIdFromUrl(href));
}

const VIEWS_PATTERN = /\b(view|watching|观看|次|播放)\b/i;
const VIEWS_SHORT = /^\d[\d.,]*\s*[KMB万亿]?$/i;
const AGE_PATTERN = /(ago|前|小时|分钟|天|周|月|年|小时前)/i;

/**
 * Reads channel name, views, publish date and any other breadcrumb text.
 *
 * YouTube splits this across one *or several* metadata rows depending on the
 * card and locale (e.g. views in row 1, age in row 2), so every row is merged
 * before the pieces are classified. Guessing from a single row silently lost
 * the publish date on half the homepage.
 */
function readMetadata(container: Element, set: SelectorSet): {
  channel: string;
  views?: string;
  published?: string;
  metaLine?: string;
} {
  const pieces: string[] = [];
  for (const rowSelector of set.metadataRows) {
    for (const row of container.querySelectorAll(rowSelector)) {
      for (const span of row.querySelectorAll('span')) {
        const text = textOf(span);
        if (text && !pieces.includes(text)) pieces.push(text);
      }
    }
  }

  if (pieces.length === 0) {
    return { channel: firstText(container, set.channel) };
  }

  let views: string | undefined;
  let published: string | undefined;
  const leftovers: string[] = [];

  for (const piece of pieces) {
    if (!published && AGE_PATTERN.test(piece)) {
      published = piece;
      continue;
    }
    if (!views && (VIEWS_PATTERN.test(piece) || VIEWS_SHORT.test(piece))) {
      views = piece;
      continue;
    }
    leftovers.push(piece);
  }

  const channel = leftovers[0] || firstText(container, set.channel);
  return { channel, views, published, metaLine: pieces.join(' · ') };
}

/** Extracts one card. Returns null when the element is not a usable video. */
export function extractCard(container: Element): VideoItem | null {
  const set = container.querySelector('yt-lockup-view-model') ? LOCKUP : VIDEO_RENDERER;

  const rawHref = firstAttr(container, set.link, 'href');
  const url = resolveHref(rawHref);
  if (!looksLikeVideo(url)) return null;
  const id = videoIdFromUrl(url);
  if (!id) return null;

  const rawTitle = firstText(container, set.title) || (container.querySelector('h3')?.getAttribute('title') ?? '');
  const title = cleanTitle(rawTitle);
  if (!title) return null;

  const meta = readMetadata(container, set);
  const thumb = firstImageSrc(container, set.thumbnail);
  const channelHref = resolveHref(firstAttr(container, set.channelLink, 'href'));
  const duration = firstText(container, set.duration);

  return {
    id,
    title,
    url: `https://www.youtube.com/watch?v=${id}`,
    thumbnail: thumb || thumbnailFor(id),
    channel: meta.channel,
    channelUrl: channelHref ?? undefined,
    duration: duration || undefined,
    views: meta.views,
    published: meta.published,
    metaLine: meta.metaLine,
    kind: isShortUrl(url ?? '') ? 'short' : /LIVE/i.test(duration ?? '') ? 'live' : 'video',
  };
}

/** Reads every card under `root`, dropping duplicates by video id. */
export function extractFeed(root: ParentNode): VideoItem[] {
  const seen = new Set<string>();
  const items: VideoItem[] = [];
  const cards = root.querySelectorAll(CARD_SELECTOR);
  for (const card of cards) {
    const item = extractCard(card);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
  }
  return items;
}

/** Picks the feed root that actually contains cards right now. */
export function findFeedRoot(doc: Document = document): Element | null {
  for (const selector of FEED_ROOTS) {
    const root = doc.querySelector(selector);
    if (root && root.querySelector(CARD_SELECTOR)) return root;
  }
  // Search pages wrap results differently; fall back to the list itself.
  const list = doc.querySelector('#contents.ytd-item-section-renderer, ytd-item-section-renderer > #contents');
  if (list && list.querySelector(CARD_SELECTOR)) return list;
  return null;
}
