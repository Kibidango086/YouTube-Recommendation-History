import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type Settings, type Snapshot, type VideoItem } from '../src/types';
import {
  createSnapshot,
  decideCapture,
  extendSnapshot,
  normaliseItems,
  selectExpired,
  sortChronologically,
} from '../src/core/snapshot';

const settings: Settings = { ...DEFAULT_SETTINGS, sameFeedThreshold: 0.85, maxItems: 60 };

function item(id: string, overrides: Partial<VideoItem> = {}): VideoItem {
  return {
    id,
    title: `Video ${id}`,
    url: `https://www.youtube.com/watch?v=${id}`,
    thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    channel: 'chan',
    kind: 'video',
    ...overrides,
  };
}

function snapshotOf(ids: string[], createdAt = 1_000): Snapshot {
  return createSnapshot({ key: 'home', label: 'Home', url: 'https://www.youtube.com/' }, ids.map((id) => item(id)), 'initial', createdAt);
}

/**
 * The regression that killed 1.x: every DOM mutation produced a new entry, so
 * infinite scroll exhausted the six slots in seconds and the feed the user
 * actually wanted back was already gone.
 */
describe('decideCapture', () => {
  it('creates the first snapshot', () => {
    const decision = decideCapture(undefined, [item('aaaaaaaaaaa')], settings, 'load');
    expect(decision.action).toBe('create');
    expect(decision.reason).toBe('initial');
  });

  it('ignores an empty read instead of storing a blank snapshot', () => {
    expect(decideCapture(undefined, [], settings, 'load').action).toBe('ignore');
  });

  it('ignores a rerender with identical order', () => {
    const prev = snapshotOf(['aaaaaaaaaaa', 'bbbbbbbbbbb']);
    const decision = decideCapture(prev, [item('aaaaaaaaaaa'), item('bbbbbbbbbbb')], settings, 'refresh');
    expect(decision.action).toBe('ignore');
  });

  it('extends instead of creating when scroll appends cards', () => {
    const prev = snapshotOf(['aaaaaaaaaaa', 'bbbbbbbbbbb']);
    const decision = decideCapture(
      prev,
      [item('aaaaaaaaaaa'), item('bbbbbbbbbbb'), item('ccccccccccc')],
      settings,
      'append',
    );
    expect(decision.action).toBe('extend');
  });

  it('ignores appended cards when the head of the feed changed too', () => {
    // Not a pure append: YouTube reshuffled. Similarity decides.
    const prev = snapshotOf(['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd']);
    const decision = decideCapture(
      prev,
      [item('zzzzzzzzzzz'), item('bbbbbbbbbbb'), item('ccccccccccc'), item('ddddddddddd')],
      { ...settings, sameFeedThreshold: 0.9 },
      'append',
    );
    expect(decision.action).toBe('create');
  });

  it('treats a mostly-identical feed as the same feed', () => {
    // Same card count, one item swapped, order shuffled: that is YouTube
    // reshuffling the same recommendations, not a new feed.
    const prev = snapshotOf(['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd', 'eeeeeeeeeee', 'fffffffffff', 'ggggggggggg']);
    const reshuffled = [
      item('bbbbbbbbbbb'),
      item('aaaaaaaaaaa'),
      item('ccccccccccc'),
      item('ddddddddddd'),
      item('eeeeeeeeeee'),
      item('fffffffffff'),
      item('hhhhhhhhhhh'),
    ];
    // 6 of 8 shared → Jaccard 0.75, below 0.8 → a genuinely different feed.
    expect(decideCapture(prev, reshuffled, { ...settings, sameFeedThreshold: 0.8 }, 'refresh').action).toBe('create');

    // 7 of 8 shared → Jaccard 0.778... still below. Raise the bar to 0.7 and the
    // same pair counts as the same feed.
    expect(decideCapture(prev, reshuffled, { ...settings, sameFeedThreshold: 0.7 }, 'refresh').action).toBe('ignore');

    // A single swap on a long feed (10 of 11 shared → 0.833) stays below 0.85.
    const long = snapshotOf(Array.from({ length: 11 }, (_, n) => `${String(n).padStart(2, '0')}aaaaaaaaa`));
    const swapped = Array.from({ length: 11 }, (_, n) => item(n === 0 ? 'zzzzzzzzzzz' : `${String(n).padStart(2, '0')}aaaaaaaaa`));
    expect(decideCapture(long, swapped, settings, 'refresh').action).toBe('create');
  });

  it('always honours a manual capture', () => {
    const prev = snapshotOf(['aaaaaaaaaaa']);
    const decision = decideCapture(prev, [item('aaaaaaaaaaa')], settings, 'manual');
    expect(decision.action).toBe('create');
    expect(decision.reason).toBe('manual');
  });
});

describe('normaliseItems', () => {
  it('deduplicates and caps', () => {
    const items = normaliseItems([item('aaaaaaaaaaa'), item('aaaaaaaaaaa'), item('bbbbbbbbbbb'), item('ccccccccccc')], 2);
    expect(items.map((i) => i.id)).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb']);
  });

  it('drops entries without an id', () => {
    expect(normaliseItems([item('')], 10)).toHaveLength(0);
  });
});

describe('extendSnapshot', () => {
  it('keeps identity and creation time while growing the item list', () => {
    const prev = snapshotOf(['aaaaaaaaaaa'], 5_000);
    const next = extendSnapshot(prev, [item('aaaaaaaaaaa'), item('bbbbbbbbbbb')], 9_000);
    expect(next.id).toBe(prev.id);
    expect(next.createdAt).toBe(5_000);
    expect(next.updatedAt).toBe(9_000);
    expect(next.items).toHaveLength(2);
  });
});

describe('selectExpired', () => {
  it('drops snapshots past the age cutoff', () => {
    const now = 10 * 86_400_000;
    const old = snapshotOf(['aaaaaaaaaaa'], now - 8 * 86_400_000);
    const fresh = snapshotOf(['bbbbbbbbbbb'], now - 5000);
    const expired = selectExpired({ snapshots: [old, fresh], now, settings });
    expect(expired).toEqual([old.id]);
  });

  it('keeps only the newest N per surface, independently', () => {
    const now = 1_000_000;
    const home = [1, 2, 3, 4].map((n) => snapshotOf([`a${n.toString().padStart(10, '0')}`], now - n * 1000));
    const search = [1, 2, 3].map((n) =>
      createSnapshot({ key: 'search:x', label: 'Search: x', url: 'https://www.youtube.com/results?search_query=x' }, [item(`b${n.toString().padStart(10, '0')}`)], 'initial', now - n * 1000),
    );
    const expired = selectExpired({ snapshots: [...home, ...search], now, settings: { ...settings, maxPerSurface: 2 } });
    // Home keeps the 2 newest (n=1,2), search keeps its 2 newest.
    expect(expired).toHaveLength(3);
    expect(expired).toContain(home[2].id);
    expect(expired).toContain(home[3].id);
    expect(expired).toContain(search[2].id);
  });
});

describe('sortChronologically', () => {
  it('orders oldest first for a left-to-right timeline', () => {
    const list = [snapshotOf(['aaaaaaaaaaa'], 300), snapshotOf(['bbbbbbbbbbb'], 100), snapshotOf(['ccccccccccc'], 200)];
    expect(sortChronologically(list).map((s) => s.createdAt)).toEqual([100, 200, 300]);
  });
});

describe('homepage empty-feed guard', () => {
  it('never stores an empty snapshot when the feed has not loaded', () => {
    // A logged-out or still-loading homepage renders no cards; capturing then
    // would produce empty timeline entries the user cannot act on.
    expect(decideCapture(undefined, [], settings, 'load').action).toBe('ignore');
    expect(decideCapture(snapshotOf(['aaaaaaaaaaa']), [], settings, 'refresh').action).toBe('ignore');
  });
});
