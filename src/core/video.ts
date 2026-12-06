import type { VideoItem } from '../types';

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOST = /(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be)$/i;

/**
 * Extracts the 11-char video id from any *YouTube* URL shape.
 *
 * The host check is load-bearing: the feed occasionally links out to
 * non-YouTube pages that happen to carry a `?v=` parameter, and capturing those
 * would put garbage cards in the snapshot.
 */
export function videoIdFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;

  let host: string;
  try {
    host = new URL(url, 'https://www.youtube.com').hostname;
  } catch {
    return null;
  }
  if (!YOUTUBE_HOST.test(host)) return null;

  const match =
    /(?:\/watch\?(?:[^#]*&)?v=|youtu\.be\/|\/shorts\/|\/embed\/|\/live\/|\/v\/)([A-Za-z0-9_-]{11})/.exec(
      url,
    );
  if (!match) return null;
  return VIDEO_ID.test(match[1]) ? match[1] : null;
}

/** Canonical watch URL; drops tracking params like `pp=` and `t=`. */
export function canonicalWatchUrl(id: string): string {
  return `https://www.youtube.com/watch?v=${id}`;
}

/** Resolves DOM-relative hrefs against the current origin. */
export function absolutise(href: string | null, base: string): string | null {
  if (!href) return null;
  try {
    return new URL(href, base).toString();
  } catch {
    return null;
  }
}

export function textOf(el: Element | null | undefined): string {
  return (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** First non-empty text among candidate selectors. */
export function firstText(root: ParentNode, selectors: readonly string[]): string {
  for (const selector of selectors) {
    const el = root.querySelector(selector);
    if (!el) continue;
    const title = el.getAttribute('title');
    const text = textOf(el);
    if (text) return text;
    if (title) return title.trim();
  }
  return '';
}

/** First non-empty attribute among candidate selectors. */
export function firstAttr(
  root: ParentNode,
  selectors: readonly string[],
  attribute: string,
): string {
  for (const selector of selectors) {
    const el = root.querySelector(selector);
    const value = el?.getAttribute(attribute);
    if (value) return value.trim();
  }
  return '';
}

export function firstImageSrc(root: ParentNode, selectors: readonly string[]): string {
  for (const selector of selectors) {
    const img = root.querySelector(selector) as HTMLImageElement | null;
    if (!img) continue;
    const src = img.currentSrc || img.getAttribute('src') || img.getAttribute('data-thumb') || '';
    if (src && !src.startsWith('data:')) return src;
  }
  return '';
}

/** Makes a thumbnail crisp without shipping the ?sqp signature around. */
export function thumbnailFor(id: string): string {
  return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
}

export function isShortUrl(url: string): boolean {
  return /\/shorts\//.test(url);
}

/** Strips zero-width and duplicate whitespace YouTube sprinkles into titles. */
export function cleanTitle(raw: string): string {
  return raw.replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
}

/**
 * Sorts ids so two feeds with the same videos in a different order compare equal.
 * Order still matters for rendering — this fingerprint is only for equality.
 */
export function fingerprintOf(items: readonly VideoItem[]): string {
  return items
    .map((item) => item.id)
    .sort()
    .join(',');
}

/** Jaccard similarity between two id sets; 1 means identical membership. */
export function jaccard(a: readonly VideoItem[], b: readonly VideoItem[]): number {
  const setA = new Set(a.map((item) => item.id));
  const setB = new Set(b.map((item) => item.id));
  if (setA.size === 0 && setB.size === 0) return 1;
  let shared = 0;
  for (const id of setA) if (setB.has(id)) shared += 1;
  const union = setA.size + setB.size - shared;
  return union === 0 ? 1 : shared / union;
}

/**
 * True when `next` looks like `prev` plus more items appended by infinite scroll:
 * every original id is still present, and the first item is unchanged.
 */
export function isExtensionOf(prev: readonly string[], next: readonly string[]): boolean {
  if (prev.length === 0 || next.length <= prev.length) return false;
  if (prev[0] !== next[0]) return false;
  const nextIds = new Set(next);
  return prev.every((id) => nextIds.has(id));
}
