import type { SurfaceKey } from '../types';

/**
 * Turns the current route into the key snapshots are filed under.
 *
 * The old script only ever worked on `/`, which is why it silently disappeared
 * everywhere else. A surface is the thing a user thinks of as "the feed I was
 * looking at": home, one search, one channel's videos, one playlist.
 */
export function surfaceFromUrl(rawUrl: string): SurfaceKey | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (!/(^|\.)youtube\.com$/.test(url.hostname) && !/(^|\.)youtube-nocookie\.com$/.test(url.hostname)) {
    return null;
  }

  const path = url.pathname.replace(/\/+$/, '') || '/';
  const params = url.searchParams;

  if (path === '/' || path === '/feed/recommended') {
    return { key: 'home', label: 'Home', url: 'https://www.youtube.com/' };
  }

  if (path === '/results') {
    const query = params.get('search_query')?.trim();
    if (!query) return null;
    return { key: `search:${query.toLowerCase()}`, label: `Search: ${query}`, url: url.toString() };
  }

  const channel = /^\/@([^/]+)(?:\/(videos|shorts|streams|playlists))?$/.exec(path);
  if (channel) {
    // Handles are case-insensitive on YouTube, so the *key* is lowercased —
    // otherwise `/@YouTube` and `/@youtube` would each get their own history.
    const handle = channel[1];
    const tab = channel[2] ?? 'featured';
    return {
      key: `channel:@${handle.toLowerCase()}:${tab}`,
      label: `@${handle} · ${tab}`,
      url: url.toString(),
    };
  }

  const channelId = /^\/channel\/([^/]+)(?:\/(videos|shorts|streams|playlists))?$/.exec(path);
  if (channelId) {
    const tab = channelId[2] ?? 'featured';
    return { key: `channel:${channelId[1]}:${tab}`, label: `Channel · ${tab}`, url: url.toString() };
  }

  if (path === '/feed/subscriptions') {
    return { key: 'subs', label: 'Subscriptions', url: 'https://www.youtube.com/feed/subscriptions' };
  }

  if (path === '/feed/trending') {
    return { key: 'trending', label: 'Trending', url: 'https://www.youtube.com/feed/trending' };
  }

  const playlistId = params.get('list');
  if (path === '/playlist' && playlistId) {
    return { key: `playlist:${playlistId}`, label: `Playlist ${playlistId.slice(0, 8)}`, url: url.toString() };
  }

  return null;
}

/** Surfaces this script is meant for. The homepage is the product. */
const SUPPORTED = new Set(['home']);

/**
 * True when this route is one where a snapshot bar makes sense at all.
 *
 * `allowAll` exists only so the end-to-end harness can exercise the capture
 * pipeline on a page that actually renders cards (a logged-out homepage has
 * none). It is never set by the app itself.
 */
export function isFeedyRoute(rawUrl: string, allowAll = false): boolean {
  const surface = surfaceFromUrl(rawUrl);
  if (!surface) return false;
  return allowAll || SUPPORTED.has(surface.key);
}
