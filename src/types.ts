/** A single recommendation card captured from one of YouTube's feeds. */
export interface VideoItem {
  /** YouTube video id (`dQw4w9WgXcQ`). Primary identity — never the title. */
  id: string;
  title: string;
  /** Absolute URL, always normalised to https://www.youtube.com/watch?v=<id>. */
  url: string;
  thumbnail: string;
  channel: string;
  channelUrl?: string;
  /** Human formatted duration badge, e.g. `12:04`. */
  duration?: string;
  /** Localised "1.2M views". */
  views?: string;
  /** Localised "3 days ago". */
  published?: string;
  /** Breadcrumb/metadata line rendered under the title, already joined. */
  metaLine?: string;
  /** Detected content kind, so Shorts can be labelled instead of guessed at. */
  kind: 'video' | 'short' | 'live';
}

/** Which YouTube surface a snapshot came from. Snapshots never mix surfaces. */
export interface SurfaceKey {
  /** Stable route key, e.g. `home`, `search:lofi`, `channel:@YouTube`. */
  key: string;
  /** Human label shown in the review bar, e.g. `Home`, `Search: lofi`. */
  label: string;
  /** Page URL the snapshot was taken on. */
  url: string;
}

export interface Snapshot {
  id: string;
  surface: string;
  surfaceLabel: string;
  url: string;
  /** Epoch ms. */
  createdAt: number;
  updatedAt: number;
  items: VideoItem[];
  /** Sorted video-id fingerprint, used for cheap equality checks. */
  fingerprint: string;
  /** Why this snapshot exists: initial load, feed refresh, explicit capture. */
  reason: CaptureReason;
}

export type CaptureReason = 'initial' | 'refresh' | 'manual' | 'extended';

export interface Settings {
  /** Master switch for automatic capture. */
  autoCapture: boolean;
  /** How many snapshots to keep per surface. */
  maxPerSurface: number;
  /** Drop snapshots older than this (ms). */
  maxAgeMs: number;
  /** Hard cap on items stored per snapshot. */
  maxItems: number;
  /** Jaccard similarity above which two captures count as "the same feed". */
  sameFeedThreshold: number;
  /** Show the timeline bar above the feed. */
  showBar: boolean;
  /** UI language, `auto` follows the YouTube page language. */
  language: 'auto' | 'zh' | 'en';
}

export const DEFAULT_SETTINGS: Settings = {
  autoCapture: true,
  maxPerSurface: 20,
  maxAgeMs: 7 * 24 * 60 * 60 * 1000,
  maxItems: 60,
  sameFeedThreshold: 0.85,
  showBar: true,
  language: 'auto',
};
