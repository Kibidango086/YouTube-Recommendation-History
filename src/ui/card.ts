import type { VideoItem } from '../types';

/**
 * One snapshot card, built to mirror YouTube's own card anatomy:
 * 16:9 thumbnail with rounded corners, duration chip bottom-right,
 * 2-line title, channel name, then the views · date line.
 *
 * Built with createElement and textContent — never innerHTML with scraped
 * strings. Video titles are attacker-influenced content; the 1.x script pasted
 * them straight into innerHTML, which was an injection hole.
 */
export function createCard(item: VideoItem, onOpen: (item: VideoItem) => void): HTMLElement {
  const root = document.createElement('div');
  root.className = 'ytrec-card';
  root.dataset.videoId = item.id;

  const link = document.createElement('a');
  link.className = 'ytrec-card__link';
  link.href = item.url;
  link.setAttribute('aria-label', item.title);
  link.addEventListener('click', (event) => {
    // Keep YouTube's SPA navigation: only intercept modified clicks.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    onOpen(item);
  });

  const thumbWrap = document.createElement('div');
  thumbWrap.className = 'ytrec-card__thumb';

  const img = document.createElement('img');
  img.className = 'ytrec-card__image';
  img.loading = 'lazy';
  img.decoding = 'async';
  img.src = item.thumbnail;
  img.alt = '';
  // YouTube sometimes hands out signed thumbnail URLs that expire; fall back to
  // the stable per-id endpoint instead of showing a broken box forever.
  img.addEventListener(
    'error',
    () => {
      const fallback = `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg`;
      if (img.src !== fallback) img.src = fallback;
    },
    { once: true },
  );
  thumbWrap.appendChild(img);

  if (item.duration) {
    const badge = document.createElement('span');
    badge.className = 'ytrec-card__badge';
    badge.textContent = item.duration;
    thumbWrap.appendChild(badge);
  }

  if (item.kind === 'live') {
    const live = document.createElement('span');
    live.className = 'ytrec-card__badge ytrec-card__badge--live';
    live.textContent = 'LIVE';
    thumbWrap.appendChild(live);
  }

  link.appendChild(thumbWrap);

  const meta = document.createElement('div');
  meta.className = 'ytrec-card__meta';

  const title = document.createElement('h3');
  title.className = 'ytrec-card__title';
  title.textContent = item.title;
  title.title = item.title;
  meta.appendChild(title);

  if (item.channel) {
    const channel = document.createElement('div');
    channel.className = 'ytrec-card__channel';
    channel.textContent = item.channel;
    meta.appendChild(channel);
  }

  const sub = document.createElement('div');
  sub.className = 'ytrec-card__sub';
  const parts = [item.views, item.published].filter((part): part is string => Boolean(part));
  sub.textContent = parts.length > 0 ? parts.join(' · ') : (item.metaLine ?? '');
  if (sub.textContent) meta.appendChild(sub);

  link.appendChild(meta);
  root.appendChild(link);
  return root;
}

/** Grid of cards, using the measured column width so it matches the page. */
export function createGrid(
  items: readonly VideoItem[],
  onOpen: (item: VideoItem) => void,
): HTMLElement {
  const grid = document.createElement('div');
  grid.className = 'ytrec-grid';
  for (const item of items) grid.appendChild(createCard(item, onOpen));
  return grid;
}
