/**
 * Reads YouTube's *own* current metrics instead of hardcoding a guess.
 *
 * The 1.x script hand-wrote colours and font sizes, so it drifted out of sync
 * the moment YouTube tweaked either theme or the rich grid. Here every number
 * the UI uses is measured from the live page at mount time, which is the only
 * way to stay pixel-identical across themes, zoom levels and viewport widths.
 */
export interface Tokens {
  bg: string;
  textPrimary: string;
  textSecondary: string;
  chipBg: string;
  chipBgHover: string;
  chipText: string;
  border: string;
  accent: string;
  accentText: string;
  fontFamily: string;
  titleSize: string;
  titleWeight: string;
  titleLineHeight: string;
  metaSize: string;
  metaWeight: string;
  badgeSize: string;
  badgeBg: string;
  thumbRadius: string;
  cardGap: string;
  minColumnWidth: string;
  columns: string;
  dark: boolean;
}

const FALLBACK: Tokens = {
  bg: '#0f0f0f',
  textPrimary: '#f1f1f1',
  textSecondary: '#aaaaaa',
  chipBg: 'rgba(255,255,255,0.1)',
  chipBgHover: 'rgba(255,255,255,0.2)',
  chipText: '#f1f1f1',
  border: 'rgba(255,255,255,0.2)',
  accent: '#3ea6ff',
  accentText: '#0f0f0f',
  fontFamily: 'Roboto, Arial, sans-serif',
  titleSize: '16px',
  titleWeight: '500',
  titleLineHeight: '22px',
  metaSize: '12px',
  metaWeight: '400',
  badgeSize: '12px',
  badgeBg: 'rgba(0,0,0,0.8)',
  thumbRadius: '12px',
  cardGap: '16px',
  minColumnWidth: '300px',
  columns: '3',
  dark: true,
};

function readVar(el: Element | null, name: string, fallback: string): string {
  if (!el) return fallback;
  const value = getComputedStyle(el).getPropertyValue(name).trim();
  return value || fallback;
}

function isDark(): boolean {
  const html = document.documentElement;
  if (html.hasAttribute('dark')) return true;
  const raw = getComputedStyle(html).getPropertyValue('--yt-spec-base-background').trim();
  if (!raw) {
    // Fall back to measuring the app shell's actual background luminance.
    const app = document.querySelector('ytd-app');
    const bg = app ? getComputedStyle(app).backgroundColor : '';
    const match = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(bg);
    if (match) {
      const [r, g, b] = [Number(match[1]), Number(match[2]), Number(match[3])];
      return (r * 299 + g * 587 + b * 114) / 1000 < 128;
    }
    return true;
  }
  return raw.includes('15, 15, 15') || raw.includes('#0f0f0f');
}

/** Measures the live grid so our snapshot grid lands on the same columns. */
export function measureTokens(doc: Document = document): Tokens {
  const dark = isDark();
  const grid = doc.querySelector('ytd-rich-grid-renderer') as HTMLElement | null;
  const card = doc.querySelector('ytd-rich-item-renderer') as HTMLElement | null;
  // Measure the element that actually carries the title text. YouTube's `h3`
  // wrapper is a layout reset with a small inherited size; the visible title
  // style lives on the inner anchor/span, and measuring the wrapper produced
  // 12px titles instead of the real 16px.
  const title = doc.querySelector(
    [
      '.ytLockupMetadataViewModelTitle',
      'ytd-rich-item-renderer h3 a',
      'yt-lockup-view-model h3 a',
      'ytd-video-renderer #video-title',
      'h3 a#video-title-link',
    ].join(', '),
  ) as HTMLElement | null;
  const bodyStyle = getComputedStyle(doc.body);

  const tokens: Tokens = {
    ...FALLBACK,
    dark,
    bg: dark ? '#0f0f0f' : '#ffffff',
    textPrimary: dark ? '#f1f1f1' : '#0f0f0f',
    textSecondary: dark ? '#aaaaaa' : '#606060',
    chipBg: dark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)',
    chipBgHover: dark ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.1)',
    chipText: dark ? '#f1f1f1' : '#0f0f0f',
    border: dark ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.1)',
    accent: dark ? '#3ea6ff' : '#065fd4',
    accentText: dark ? '#0f0f0f' : '#ffffff',
    fontFamily: bodyStyle.fontFamily || FALLBACK.fontFamily,
  };

  const base = doc.documentElement;
  tokens.bg = readVar(base, '--yt-spec-base-background', tokens.bg);
  tokens.textPrimary = readVar(base, '--yt-spec-text-primary', tokens.textPrimary);
  tokens.textSecondary = readVar(base, '--yt-spec-text-secondary', tokens.textSecondary);
  tokens.accent = readVar(base, '--yt-spec-call-to-action', tokens.accent);
  tokens.chipBg = readVar(base, '--yt-spec-badge-chip-background', tokens.chipBg);

  if (title) {
    const style = getComputedStyle(title);
    if (style.fontSize) tokens.titleSize = style.fontSize;
    if (style.fontWeight) tokens.titleWeight = style.fontWeight;
    if (style.lineHeight && style.lineHeight !== 'normal') tokens.titleLineHeight = style.lineHeight;
  }
  if (card) {
    const radius = getComputedStyle(card).borderRadius;
    if (radius && radius !== '0px') tokens.thumbRadius = radius;
  }

  if (grid) {
    const style = getComputedStyle(grid);
    const minWidth = style.getPropertyValue('--ytd-rich-grid-item-min-width').trim();
    const columns = style.getPropertyValue('--ytd-rich-grid-items-per-row').trim();
    const gutter = style.getPropertyValue('--ytd-rich-grid-gutter-margin').trim();
    if (minWidth) tokens.minColumnWidth = minWidth;
    if (columns) tokens.columns = columns;
    if (gutter && gutter !== '0px') tokens.cardGap = gutter;
  }

  return tokens;
}

/** Serialises tokens as CSS custom properties for the snapshot surface. */
export function tokensToCss(tokens: Tokens): string {
  const map: Record<string, string> = {
    '--ytrec-bg': tokens.bg,
    '--ytrec-text': tokens.textPrimary,
    '--ytrec-text-secondary': tokens.textSecondary,
    '--ytrec-chip-bg': tokens.chipBg,
    '--ytrec-chip-bg-hover': tokens.chipBgHover,
    '--ytrec-chip-text': tokens.chipText,
    '--ytrec-border': tokens.border,
    '--ytrec-accent': tokens.accent,
    '--ytrec-accent-text': tokens.accentText,
    '--ytrec-font': tokens.fontFamily,
    '--ytrec-title-size': tokens.titleSize,
    '--ytrec-title-weight': tokens.titleWeight,
    '--ytrec-title-line': tokens.titleLineHeight,
    '--ytrec-meta-size': tokens.metaSize,
    '--ytrec-meta-weight': tokens.metaWeight,
    '--ytrec-badge-size': tokens.badgeSize,
    '--ytrec-badge-bg': tokens.badgeBg,
    '--ytrec-thumb-radius': tokens.thumbRadius,
    '--ytrec-gap': tokens.cardGap,
    '--ytrec-min-column': tokens.minColumnWidth,
    '--ytrec-columns': tokens.columns,
  };
  return Object.entries(map)
    .map(([key, value]) => `${key}: ${value};`)
    .join(' ');
}
