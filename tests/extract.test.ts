import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractCard, extractFeed, findFeedRoot } from '../src/content/extract';

const fixture = (name: string): string => readFileSync(resolve(process.cwd(), 'tests/fixtures', name), 'utf8');

const lockupHtml = fixture('lockup.html');
const searchHtml = fixture('search.html');

function mount(html: string): Document {
  const doc = document.implementation.createHTMLDocument('yt');
  doc.body.innerHTML = html;
  return doc;
}

/**
 * These run against markup captured from the live site, not hand-written
 * fixtures. When YouTube changes a card, the test fails here instead of the
 * script silently capturing nothing in the browser.
 */
describe('extractCard · new lockup renderer', () => {
  it('reads id, title, channel, views and age from one card', () => {
    const doc = mount(lockupHtml);
    const card = doc.querySelector('ytd-rich-item-renderer')!;
    const item = extractCard(card)!;

    expect(item.id).toBe('aUGLlqxVCSY');
    expect(item.url).toBe('https://www.youtube.com/watch?v=aUGLlqxVCSY');
    expect(item.title).toBe('5hours of GTAVI Launch Day chaos ft @FanumLive');
    expect(item.duration).toBe('5:05:34');
    expect(item.views).toBe('29K');
    expect(item.published).toBe('1d ago');
    expect(item.kind).toBe('video');
  });

  it('strips tracking params from the watch URL', () => {
    const doc = mount(lockupHtml);
    const items = extractFeed(doc);
    // The fixture href carries `pp=`, the stored URL must not.
    expect(items[0].url).not.toContain('pp=');
  });

  it('falls back to the stable thumbnail endpoint when the signed one is missing', () => {
    const doc = mount(
      `<yt-lockup-view-model>
         <a href="/watch?v=abcdefghijk"><h3 title="t"><span>t</span></h3></a>
       </yt-lockup-view-model>`,
    );
    const item = extractCard(doc.querySelector('yt-lockup-view-model')!)!;
    expect(item.thumbnail).toBe('https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg');
  });
});

describe('extractCard · legacy videoRenderer used by search', () => {
  it('reads the search card fields', () => {
    const doc = mount(searchHtml);
    const card = doc.querySelector('ytd-video-renderer')!;
    const item = extractCard(card)!;

    expect(item.id).toBe('rFZHOHl-L8A');
    expect(item.title).toBe('lofi radio 🎧 beats to relax/study to');
    expect(item.channel).toBe('Lofi Girl');
    expect(item.duration).toBe('1:02:44');
    expect(item.views).toBe('72K watching');
    expect(item.published).toBe('Streamed 6 years ago');
  });

  it('marks a LIVE badge as a live item, not a duration', () => {
    const doc = mount(searchHtml);
    const items = extractFeed(doc);
    const live = items.find((item) => item.id === 'jfKfPfyJRdk')!;
    expect(live.duration).toBe('LIVE');
    expect(live.kind).toBe('live');
  });
});

describe('extractFeed', () => {
  it('extracts every card once, in DOM order', () => {
    const doc = mount(lockupHtml);
    const items = extractFeed(doc);
    expect(items.map((item) => item.id)).toEqual(['aUGLlqxVCSY', 'dQw4w9WgXcQ']);
  });

  it('skips cards with no usable video id', () => {
    const doc = mount(
      `<ytd-rich-item-renderer><a href="/feed/trending">not a video</a></ytd-rich-item-renderer>
       <ytd-rich-item-renderer><a href="/watch?v=aaaaaaaaaaa"><h3 title="real"><span>real</span></h3></a></ytd-rich-item-renderer>`,
    );
    expect(extractFeed(doc)).toHaveLength(1);
  });

  it('does not return the same video twice when two renderers wrap it', () => {
    const doc = mount(
      `<ytd-rich-item-renderer>
         <yt-lockup-view-model><a href="/watch?v=aaaaaaaaaaa"><h3 title="x"><span>x</span></h3></a></yt-lockup-view-model>
       </ytd-rich-item-renderer>
       <ytd-rich-item-renderer>
         <yt-lockup-view-model><a href="/watch?v=aaaaaaaaaaa"><h3 title="x"><span>x</span></h3></a></yt-lockup-view-model>
       </ytd-rich-item-renderer>`,
    );
    expect(extractFeed(doc)).toHaveLength(1);
  });

  it('decodes HTML entities in titles', () => {
    const doc = mount(
      `<yt-lockup-view-model><a href="/watch?v=aaaaaaaaaaa">
         <h3 title="Rock &amp; Roll"><span>Rock &amp; Roll</span></h3>
       </a></yt-lockup-view-model>`,
    );
    expect(extractFeed(doc)[0].title).toBe('Rock & Roll');
  });
});

describe('findFeedRoot', () => {
  it('finds the search result list', () => {
    const doc = mount(searchHtml);
    const root = findFeedRoot(doc);
    expect(root).not.toBeNull();
    expect(root!.querySelectorAll('ytd-video-renderer').length).toBe(2);
  });

  it('returns null on a page with no feed', () => {
    const doc = mount('<div id="nothing"></div>');
    expect(findFeedRoot(doc)).toBeNull();
  });
});
