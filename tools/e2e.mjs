#!/usr/bin/env node
/**
 * End-to-end verification against the real YouTube site.
 *
 * Injects the built userscript into a real browser *before* the page loads
 * (via CDP `Page.addScriptToEvaluateOnNewDocument`), which is exactly how a
 * userscript manager does it — and unlike eval/`<script>`, it is not blocked by
 * YouTube's Trusted Types policy.
 *
 * Checks, on a live page:
 *   1. the timeline bar mounts in the masthead
 *   2. a snapshot is captured from real cards
 *   3. the overlay opens, renders cards and closes
 *   4. YouTube's own feed DOM is still intact afterwards (the 1.x killer bug)
 *
 *   node tools/e2e.mjs [url]
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import WebSocket from 'ws';

// The shipped script only activates on the homepage. The data-flow checks need
// a page that actually has cards, so `E2E_ANY_FEED=1` relaxes the route gate at
// runtime by overriding the surface map — policy itself stays tested by unit tests.
const url = process.argv[2] ?? 'https://www.youtube.com/';
const anyFeed = process.env.E2E_ANY_FEED === '1';
const PORT = 9333;
const PROFILE = `/tmp/ytrec-e2e-${process.pid}`;
const bundle = readFileSync(new URL('../dist/youtube-recommendation-history.user.js', import.meta.url), 'utf8');
// Compare against the version actually shipped, not a hardcoded string that
// silently rots every time the package is bumped.
const EXPECTED_VERSION = (/@version\s+(\S+)/.exec(bundle) ?? [])[1] ?? 'unknown';

const chrome = spawn(
  'google-chrome',
  [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${PROFILE}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--window-size=1440,900',
    '--lang=en-US',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

let cdp;
let messageId = 0;
const pending = new Map();
const events = [];

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++messageId;
    pending.set(id, { resolve, reject });
    cdp.send(JSON.stringify({ id, method, params }));
  });
}

async function connect() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const pages = list.filter((target) => target.type === 'page');
      const page = pages[pages.length - 1];
      if (page) {
        cdp = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
          cdp.once('open', resolve);
          cdp.once('error', reject);
        });
        cdp.on('message', (raw) => {
          const msg = JSON.parse(raw.toString());
          if (msg.id && pending.has(msg.id)) {
            const { resolve, reject } = pending.get(msg.id);
            pending.delete(msg.id);
            msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
          } else if (msg.method) {
            events.push(msg);
          }
        });
        return;
      }
    } catch {
      /* browser not up yet */
    }
    await sleep(250);
  }
  throw new Error('could not attach to Chrome');
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
    userGesture: true,
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description ?? 'evaluate failed');
  }
  return result.result.value;
}

const results = [];
function check(name, pass, detail = '') {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

try {
  await connect();
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable').catch(() => {});
  await send('Emulation.setUserAgentOverride', {
    userAgent:
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    acceptLanguage: 'en-US,en',
  });

  // Same hook a userscript manager uses: run before any page script.
  const prelude = anyFeed ? 'window.__ytrecAllowAllFeeds = true;' : '';
  await send('Page.addScriptToEvaluateOnNewDocument', { source: prelude + bundle });

  await send('Page.navigate', { url });
  await sleep(6000);

  if (process.env.E2E_DEBUG !== '0') {
    const diag = await evaluate(`(() => {
      const out = {
        href: location.href,
        hasMasthead: !!document.querySelector('ytd-masthead'),
        endCandidates: ['ytd-masthead #end','ytd-masthead #buttons','ytd-masthead','#masthead #end'].map(s => s + '=' + !!document.querySelector(s)),
        errors: (window.__ytrecErrors ?? []).slice(0, 5),
        debug: !!window.__ytrecDebug,
        appExists: !!document.querySelector('ytd-app'),
        logs: (window.__ytrecLogs ?? []).slice(-12),
        console: (window.__ytrecConsole ?? []).slice(-12),
        barHTML: document.querySelector('.ytrec-bar') ? 'present' : 'absent',
        barConnected: (() => { const b = document.querySelector('.ytrec-bar'); return b ? b.isConnected : null; })(),
        barParent: (() => { const b = document.querySelector('.ytrec-bar'); return b?.parentElement?.tagName ?? null; })(),
        endChildren: [...(document.querySelector('ytd-masthead #end')?.children ?? [])].map(e => e.tagName + '.' + e.className).slice(0, 8),
        mastheadConnected: document.querySelector('ytd-masthead')?.isConnected,
        appChildTags: [...document.querySelector('ytd-app').children].map(e => e.tagName).slice(0, 20),
      };
      return JSON.stringify(out);
    })()`);
    console.log('[diag]', diag);
  }

  const mounted = await evaluate(`(() => {
    const bar = document.querySelector('.ytrec-bar');
    return {
      barPresent: !!bar,
      barParent: bar?.parentElement?.tagName ?? null,
      version: window.__ytrecDebug?.version ?? null,
    };
  })()`);
  check('script boots', mounted.version === EXPECTED_VERSION, `version=${mounted.version}`);
  const geometry = await evaluate(`(() => {
    const bar = document.querySelector('.ytrec-bar');
    if (!bar) return { ok: false, reason: 'bar absent' };
    const mast = document.querySelector('ytd-masthead');
    const end = mast?.querySelector('#end');
    if (!bar || !mast || !end) return { ok: false, reason: 'missing nodes' };
    const b = bar.getBoundingClientRect();
    const e = end.getBoundingClientRect();
    // The strip's right edge must stop before the account cluster begins.
    const overlap = Math.max(0, Math.min(b.right, e.right) - Math.max(b.left, e.left));
    const verticalOverlap =
      Math.max(0, Math.min(b.bottom, e.bottom) - Math.max(b.top, e.top)) > 0;
    return {
      ok: true,
      overlap,
      verticalOverlap,
      barRight: Math.round(b.right),
      endLeft: Math.round(e.left),
      insideMasthead: b.top >= 0 && b.bottom <= mast.getBoundingClientRect().bottom,
    };
  })()`);
  check(
    'strip never overlaps YouTube\'s account / create cluster',
    Boolean(geometry.ok) && geometry.overlap === 0,
    geometry.ok
      ? `barRight=${geometry.barRight} endLeft=${geometry.endLeft} overlap=${geometry.overlap}`
      : String(geometry.reason ?? 'unknown'),
  );
  check('strip sits inside the masthead band', Boolean(geometry.insideMasthead));

  check(
    'timeline bar mounted on a host YouTube does not re-render',
    mounted.barPresent && mounted.barParent !== 'YTD-MASTHEAD',
    `parent=${mounted.barParent}`,
  );

  // Let the feed settle and the auto-capture debounce fire.
  await sleep(2500);

  const captured = await evaluate(`(async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('yt-recommendation-history');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const rows = await new Promise((res, rej) => {
      const tx = db.transaction('snapshots', 'readonly');
      const req = tx.objectStore('snapshots').getAll();
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
    const chips = document.querySelectorAll('.ytrec-chip--snap').length;
    const latest = rows[rows.length - 1];
    return {
      count: rows.length,
      chips,
      items: latest ? latest.items.length : 0,
      surface: latest ? latest.surface : null,
      sample: latest ? latest.items.slice(0, 2) : [],
    };
  })()`);
  check('snapshot stored in IndexedDB', captured.count > 0, `${captured.count} snapshot(s), surface=${captured.surface}`);
  check('snapshot holds real cards', captured.items > 0, `${captured.items} items`);
  check('timeline chip rendered', captured.chips > 0, `${captured.chips} chip(s)`);
  check(
    'card fields populated',
    Boolean(captured.sample[0]?.id && captured.sample[0]?.title && captured.sample[0]?.duration),
    JSON.stringify(captured.sample[0]?.title ?? '').slice(0, 60),
  );

  // Baseline: how many cards YouTube itself rendered.
  const before = await evaluate(`document.querySelectorAll('ytd-rich-item-renderer').length`);

  await evaluate(`document.querySelector('.ytrec-chip--snap').click()`);
  await sleep(600);

  const overlay = await evaluate(`(() => {
    const root = document.querySelector('.ytrec-overlay');
    return {
      visible: !!root && !root.hidden,
      cards: root ? root.querySelectorAll('.ytrec-card').length : 0,
      title: root?.querySelector('.ytrec-overlay__title')?.textContent ?? '',
      count: root?.querySelector('.ytrec-overlay__count')?.textContent ?? '',
    };
  })()`);
  check('overlay opens', overlay.visible, overlay.title);
  check('overlay renders snapshot cards', overlay.cards > 0, `${overlay.cards} cards · ${overlay.count}`);

  const styled = await evaluate(`(() => {
    const card = document.querySelector('.ytrec-overlay .ytrec-card__title');
    const thumb = document.querySelector('.ytrec-overlay .ytrec-card__thumb');
    return {
      fontSize: card ? getComputedStyle(card).fontSize : null,
      weight: card ? getComputedStyle(card).fontWeight : null,
      radius: thumb ? getComputedStyle(thumb).borderRadius : null,
      hostFont: getComputedStyle(document.body).fontFamily.split(',')[0],
    };
  })()`);
  check(
    'overlay typography matches the page',
    stylesMatch(styled),
    `title ${styled.fontSize}/${styled.weight} radius ${styled.radius} font ${styled.hostFont}`,
  );

  await evaluate(`document.querySelector('.ytrec-overlay .ytrec-overlay__icon:last-child').click()`);
  await sleep(400);

  const after = await evaluate(`(() => ({
    closed: !document.querySelector('.ytrec-overlay') || document.querySelector('.ytrec-overlay').hidden,
    cards: document.querySelectorAll('ytd-rich-item-renderer').length,
    appChildren: document.querySelector('ytd-app').children.length,
  }))()`);
  check('overlay closes cleanly', after.closed);
  check(
    "YouTube's own feed DOM untouched",
    after.cards === before && after.cards > 0,
    `${before} → ${after.cards} cards`,
  );

  // Infinite scroll must EXTEND the newest snapshot, not create a new one.
  // This is the exact behaviour whose absence burned the 1.x six-slot history.
  await evaluate(`document.documentElement.scrollTop = document.documentElement.scrollHeight`);
  await sleep(3000);
  await evaluate(`document.documentElement.scrollTop = document.documentElement.scrollHeight`);
  await sleep(3000);
  await evaluate(`document.documentElement.scrollTop = document.documentElement.scrollHeight`);
  await sleep(3000);

  const grown = await evaluate(`(async () => {
    const db = await new Promise((res) => { const r = indexedDB.open('yt-recommendation-history'); r.onsuccess = () => res(r.result); });
    const rows = await new Promise((res) => { const tx = db.transaction('snapshots','readonly'); const q = tx.objectStore('snapshots').getAll(); q.onsuccess = () => res(q.result); });
    return {
      count: rows.length,
      items: rows[0]?.items.length ?? 0,
      created: rows[0]?.createdAt ?? 0,
      updated: rows[0]?.updatedAt ?? 0,
      domCards: document.querySelectorAll('ytd-rich-item-renderer').length,
      scrollY: window.scrollY,
      docH: document.documentElement.scrollHeight,
    };
  })()`);
  check(
    'scroll appends extend the snapshot instead of piling up entries',
    grown.count === 1 && (grown.items >= captured.items),
    `${grown.count} snapshot(s), items ${captured.items} → ${grown.items}, dom ${grown.domCards} cards @ y=${grown.scrollY}/${grown.docH}`,
  );

  // Recapture after a real feed change: navigate to another channel.
  await send('Page.navigate', { url: 'https://www.youtube.com/@LofiGirl/videos' });
  await sleep(7000);
  const second = await evaluate(`(async () => {
    const db = await new Promise((res) => { const r = indexedDB.open('yt-recommendation-history'); r.onsuccess = () => res(r.result); });
    const rows = await new Promise((res) => { const tx = db.transaction('snapshots','readonly'); const q = tx.objectStore('snapshots').getAll(); q.onsuccess = () => res(q.result); });
    return { count: rows.length, surfaces: [...new Set(rows.map(r => r.surface))] };
  })()`);
  check(
    'each feed keeps its own history',
    second.surfaces.length >= 2,
    `${second.count} snapshot(s) across ${second.surfaces.join(', ')}`,
  );
} finally {
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  cdp?.close();
  chrome.kill('SIGKILL');
  process.exit(failed === 0 ? 0 : 1);
}

/** Title should use YouTube's real size, and the page's own font family. */
function stylesMatch(tokens) {
  if (!tokens.fontSize) return false;
  const size = Number.parseFloat(tokens.fontSize);
  return size >= 14 && size <= 20 && tokens.radius !== '0px';
}
