import { DEFAULT_SETTINGS, type Settings } from '../types';
import type { CaptureReason, Snapshot, SurfaceKey, VideoItem } from '../types';
import { fingerprintOf, isExtensionOf, jaccard } from './video';

export interface CaptureDecision {
  action: 'create' | 'extend' | 'ignore';
  reason: CaptureReason;
  /** Human readable explanation, surfaced in debug logging only. */
  why: string;
}

/**
 * Decides what to do with a freshly read feed.
 *
 * This is the piece the old script was missing: it stored every mutation as a
 * new entry, so infinite scroll and lazy thumbnails burned all six slots within
 * seconds and the real "previous feed" was gone. The rule here is that a
 * snapshot is a *feed state*, not a DOM mutation.
 */
export function decideCapture(
  previous: Snapshot | undefined,
  incoming: readonly VideoItem[],
  settings: Settings,
  trigger: 'load' | 'refresh' | 'append' | 'manual',
): CaptureDecision {
  if (incoming.length === 0) {
    return { action: 'ignore', reason: 'refresh', why: 'empty feed' };
  }

  if (trigger === 'manual') {
    return { action: 'create', reason: 'manual', why: 'user requested' };
  }

  if (!previous) {
    return { action: 'create', reason: 'initial', why: 'first capture for surface' };
  }

  const prevIds = previous.items.map((item) => item.id);
  const nextIds = incoming.map((item) => item.id);

  if (prevIds.join() === nextIds.join()) {
    return { action: 'ignore', reason: 'refresh', why: 'identical item order' };
  }

  if (isExtensionOf(prevIds, nextIds)) {
    return { action: 'extend', reason: 'extended', why: 'scroll appended items' };
  }

  const similarity = jaccard(previous.items, incoming);
  if (similarity >= settings.sameFeedThreshold) {
    // Same set of videos, slightly reordered or one item swapped: that is
    // YouTube reshuffling, not a new feed worth a timeline entry.
    return { action: 'ignore', reason: 'refresh', why: `similarity ${similarity.toFixed(2)}` };
  }

  return {
    action: 'create',
    reason: trigger === 'refresh' ? 'refresh' : 'initial',
    why: `similarity ${similarity.toFixed(2)} below ${settings.sameFeedThreshold}`,
  };
}

/** Applies the item cap and drops entries without a usable id. */
export function normaliseItems(items: readonly VideoItem[], maxItems: number): VideoItem[] {
  const seen = new Set<string>();
  const out: VideoItem[] = [];
  for (const item of items) {
    if (!item.id || seen.has(item.id)) continue;
    // Shorts share the watch id space but are not what the feed list is about;
    // keep them, they are part of the recommendation mix, just capped.
    seen.add(item.id);
    out.push(item);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function createSnapshot(
  surface: SurfaceKey,
  items: readonly VideoItem[],
  reason: CaptureReason,
  now: number,
): Snapshot {
  return {
    id: `${surface.key}#${now.toString(36)}#${Math.random().toString(36).slice(2, 7)}`,
    surface: surface.key,
    surfaceLabel: surface.label,
    url: surface.url,
    createdAt: now,
    updatedAt: now,
    items: [...items],
    fingerprint: fingerprintOf(items),
    reason,
  };
}

export function extendSnapshot(snapshot: Snapshot, items: readonly VideoItem[], now: number): Snapshot {
  return {
    ...snapshot,
    items: [...items],
    fingerprint: fingerprintOf(items),
    updatedAt: now,
  };
}

export interface RetentionInput {
  snapshots: readonly Snapshot[];
  now: number;
  settings: Settings;
}

/**
 * Retention is computed, not guessed: per-surface cap by recency, plus an age
 * cutoff. Returns the ids that must be deleted.
 */
export function selectExpired({ snapshots, now, settings }: RetentionInput): string[] {
  const expired = new Set<string>();
  const bySurface = new Map<string, Snapshot[]>();

  for (const snapshot of snapshots) {
    if (now - snapshot.createdAt > settings.maxAgeMs) {
      expired.add(snapshot.id);
      continue;
    }
    const list = bySurface.get(snapshot.surface) ?? [];
    list.push(snapshot);
    bySurface.set(snapshot.surface, list);
  }

  for (const list of bySurface.values()) {
    list.sort((a, b) => b.createdAt - a.createdAt);
    for (const stale of list.slice(settings.maxPerSurface)) {
      expired.add(stale.id);
    }
  }

  return [...expired];
}

/** Ordered oldest → newest, for the timeline bar. */
export function sortChronologically(snapshots: readonly Snapshot[]): Snapshot[] {
  return [...snapshots].sort((a, b) => a.createdAt - b.createdAt);
}

export function relativeTime(from: number, now: number, locale: string): string {
  const diff = Math.max(0, now - from);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return locale.startsWith('zh') ? '刚刚' : 'just now';
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (minutes < 60) return rtf.format(-minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return rtf.format(-hours, 'hour');
  const days = Math.floor(hours / 24);
  if (days < 30) return rtf.format(-days, 'day');
  return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(from);
}

export const SETTINGS_FALLBACK = DEFAULT_SETTINGS;
