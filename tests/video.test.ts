import { describe, expect, it } from 'vitest';
import {
  canonicalWatchUrl,
  cleanTitle,
  fingerprintOf,
  isExtensionOf,
  jaccard,
  thumbnailFor,
  videoIdFromUrl,
} from '../src/core/video';
import { isFeedyRoute, surfaceFromUrl } from '../src/content/surface';
import type { VideoItem } from '../src/types';

describe('videoIdFromUrl', () => {
  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&pp=xyz&t=30', 'dQw4w9WgXcQ'],
    ['https://m.youtube.com/watch?app=desktop&v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/shorts/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/live/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/embed/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
  ])('parses %s', (url, expected) => {
    expect(videoIdFromUrl(url)).toBe(expected);
  });

  it.each(['https://www.youtube.com/feed/trending', 'https://www.youtube.com/watch?v=short', 'https://example.com/watch?v=dQw4w9WgXcQ', ''])(
    'rejects %s',
    (url) => {
      expect(videoIdFromUrl(url)).toBeNull();
    },
  );
});

describe('cleanTitle', () => {
  it('removes zero-width characters YouTube injects', () => {
    expect(cleanTitle('Hello\u200B World\uFEFF')).toBe('Hello World');
  });

  it('collapses newlines used for line clamping', () => {
    expect(cleanTitle('line one\n  line two')).toBe('line one line two');
  });
});

const stub = (id: string): VideoItem => ({
  id,
  title: id,
  url: `https://www.youtube.com/watch?v=${id}`,
  thumbnail: '',
  channel: '',
  kind: 'video',
});

describe('fingerprintOf', () => {
  const make = stub;
  it('is order independent', () => {
    expect(fingerprintOf([make('b'), make('a')])).toBe(fingerprintOf([make('a'), make('b')]));
  });
});

describe('jaccard', () => {
  const make = (...ids: string[]) => ids.map(stub);
  it('reports 1 for identical membership', () => {
    expect(jaccard(make('a', 'b'), make('b', 'a'))).toBe(1);
  });
  it('reports 0 for disjoint sets', () => {
    expect(jaccard(make('a'), make('b'))).toBe(0);
  });
  it('reports partial overlap', () => {
    expect(jaccard(make('a', 'b'), make('b', 'c'))).toBeCloseTo(1 / 3);
  });
});

describe('isExtensionOf', () => {
  it('is true when items were only appended and the head is unchanged', () => {
    expect(isExtensionOf(['a', 'b'], ['a', 'b', 'c'])).toBe(true);
  });
  it('is false when the head moved', () => {
    expect(isExtensionOf(['a', 'b'], ['b', 'a', 'c'])).toBe(false);
  });
  it('is false when an item disappeared', () => {
    expect(isExtensionOf(['a', 'b', 'c'], ['a', 'b', 'c', 'd'].filter((x) => x !== 'b'))).toBe(false);
  });
  it('is false for equal lengths', () => {
    expect(isExtensionOf(['a'], ['a'])).toBe(false);
  });
});

describe('thumbnailFor / canonicalWatchUrl', () => {
  it('builds stable urls', () => {
    expect(thumbnailFor('dQw4w9WgXcQ')).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
    expect(canonicalWatchUrl('dQw4w9WgXcQ')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  });
});

describe('surfaceFromUrl', () => {
  it('keys the home feed', () => {
    expect(surfaceFromUrl('https://www.youtube.com/')?.key).toBe('home');
    expect(surfaceFromUrl('https://www.youtube.com/?app=desktop')?.key).toBe('home');
  });

  it('keys a search by its query, case-insensitively', () => {
    expect(surfaceFromUrl('https://www.youtube.com/results?search_query=Lofi+Radio')?.key).toBe('search:lofi radio');
  });

  it('keys a channel tab separately from the channel home', () => {
    const videos = surfaceFromUrl('https://www.youtube.com/@YouTube/videos');
    const home = surfaceFromUrl('https://www.youtube.com/@YouTube');
    expect(videos?.key).toBe('channel:@youtube:videos');
    expect(home?.key).toBe('channel:@youtube:featured');
    expect(videos?.key).not.toBe(home?.key);
  });

  it('keys numeric channel ids', () => {
    expect(surfaceFromUrl('https://www.youtube.com/channel/UCabc123/videos')?.key).toBe('channel:UCabc123:videos');
  });

  it('keys subscriptions and trending', () => {
    expect(surfaceFromUrl('https://www.youtube.com/feed/subscriptions')?.key).toBe('subs');
    expect(surfaceFromUrl('https://www.youtube.com/feed/trending')?.key).toBe('trending');
  });

  it('returns null for routes with no feed', () => {
    expect(surfaceFromUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(surfaceFromUrl('https://example.com/')).toBeNull();
  });
});

describe('isFeedyRoute', () => {
  it('only enables the homepage feed', () => {
    expect(isFeedyRoute('https://www.youtube.com/')).toBe(true);
    expect(isFeedyRoute('https://www.youtube.com/?app=desktop')).toBe(true);
  });

  it('stays out of the way everywhere else', () => {
    // Search, channels and the watch page have their own feed semantics and
    // were never what this tool is for.
    expect(isFeedyRoute('https://www.youtube.com/results?search_query=lofi')).toBe(false);
    expect(isFeedyRoute('https://www.youtube.com/@YouTube/videos')).toBe(false);
    expect(isFeedyRoute('https://www.youtube.com/feed/subscriptions')).toBe(false);
    expect(isFeedyRoute('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(false);
  });
});
