import type { CaptureReason, Settings, Snapshot, SurfaceKey, VideoItem } from './types';
import { DEFAULT_SETTINGS } from './types';
import { SnapshotStore, loadSettings, migrateLegacy, saveSettings } from './core/store';
import {
  createSnapshot,
  decideCapture,
  extendSnapshot,
  normaliseItems,
  relativeTime,
  sortChronologically,
} from './core/snapshot';
import { extractFeed, findFeedRoot } from './content/extract';
import { isFeedyRoute, surfaceFromUrl } from './content/surface';
import { Overlay } from './ui/overlay';
import { TimelineBar, type BarState } from './ui/bar';
import { SettingsPanel } from './ui/settingsPanel';
import { installStyles, removeStyles } from './ui/styles';
import { measureTokens, tokensToCss, type Tokens } from './ui/tokens';

const LOG_PREFIX = '[ytrec]';
/**
 * Where the strip is allowed to live.
 *
 * NOT inside `ytd-masthead` or `ytd-app`: both are Polymer-managed and YouTube
 * stamps their light DOM wholesale during boot and on navigation, silently
 * discarding foreign children (observed: the strip mounts, then vanishes).
 * `document.body` is never re-rendered, so the strip lives there and is
 * positioned over the masthead with `position: fixed`.
 */
const HOST_SELECTORS = ['body'];
const FEED_SETTLE_MS = 1200;
const MAX_MOUNT_ATTEMPTS = 40;

/**
 * Wires extraction, storage and UI together and keeps them honest across
 * YouTube's SPA navigation.
 *
 * The controller owns exactly one rule that made the rewrite necessary:
 * **it never mutates YouTube's feed DOM.** Viewing a snapshot mounts an overlay;
 * going live hides it. Nothing is ever cleared, re-rendered or re-parented, so
 * YouTube's own listeners, IntersectionObservers and player state survive.
 */
export class App {
  private store = new SnapshotStore();
  private settings: Settings = { ...DEFAULT_SETTINGS };
  private states: { apply(tokens: Tokens): void; destroy(): void }[] = [];
  private overlay: Overlay;
  private bar: TimelineBar;
  private settingsPanel: SettingsPanel;

  private surface: SurfaceKey | null = null;
  private snapshots: Snapshot[] = [];
  private activeId: string | null = null;
  private viewing = false;

  private observer: MutationObserver | null = null;
  private captureTimer = 0;
  private mountTimer = 0;
  private mountAttempts = 0;
  private routeWatcher: MutationObserver | null = null;
  private lastHref = '';
  private ownNodes = new WeakSet<Node>();
  private started = false;
  private locale = 'en';

  constructor() {
    this.overlay = new Overlay({
      onOpen: (item) => this.openVideo(item),
      onClose: () => this.goLive(),
      onStep: (delta) => this.step(delta),
      onDelete: (snapshot) => void this.deleteSnapshot(snapshot),
      onCapture: () => void this.capture('manual'),
      onOpenSettings: () => this.openSettings(),
    });

    this.bar = new TimelineBar({
      onSelect: (snapshot) => this.viewSnapshot(snapshot.id),
      onCapture: () => void this.capture('manual'),
      onToggleLive: () => this.goLive(),
      onSettings: () => this.openSettings(),
    });

    this.settingsPanel = new SettingsPanel({
      onChange: (next) => void this.applySettings(next),
      onClear: () => void this.clearAll(),
      onExport: () => void this.exportJson(),
      onClose: () => this.settingsPanel.hide(),
    });
  }

  async start(): Promise<void> {
    const trace = (window as unknown as { __ytrecLogs?: string[] }).__ytrecLogs;
    trace?.push('start()');
    if (this.started) return;
    this.started = true;

    this.settings = loadSettings();
    this.locale = detectLocale(this.settings);
    installStyles(document);

    try {
      const imported = await migrateLegacy(this.store);
      if (imported > 0) log(`imported ${imported} legacy snapshot(s)`);
    } catch (error) {
      warn('legacy migration failed', error);
    }

    this.watchRoute();
    await this.enterRoute();

    // Modeled after YouTube's own event, which fires after the new view's data
    // is committed — more reliable than polling `location.href`.
    document.addEventListener('yt-navigate-finish', () => void this.enterRoute());
    document.addEventListener('yt-page-data-updated', () => this.scheduleCapture('refresh'));
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) this.scheduleCapture('refresh');
    });
  }

  /** Rebuilds everything that depends on the current route. */
  private async enterRoute(): Promise<void> {
    const trace = (window as unknown as { __ytrecLogs?: string[] }).__ytrecLogs;
    trace?.push(`enterRoute ${location.pathname}`);
    const href = location.href;
    if (href !== this.lastHref) this.lastHref = href;
    this.viewing = false;
    this.activeId = null;
    this.overlay.hide();
    this.teardownRoute();

    const surface = surfaceFromUrl(href);
    this.surface = surface;

    const allowAll = (window as unknown as { __ytrecAllowAllFeeds?: boolean }).__ytrecAllowAllFeeds === true;
    if (!surface || !isFeedyRoute(href, allowAll)) {
      this.bar.destroy();
      return;
    }

    trace?.push(`surface=${surface.key}`);
    try {
      this.snapshots = await this.store.list(surface.key);
      trace?.push(`listed ${this.snapshots.length}`);
    } catch (error) {
      trace?.push(`list failed ${String(error)}`);
      warn('failed to read snapshots', error);
      this.snapshots = [];
    }

    this.mountBar();
    this.observeFeed();
    this.scheduleCapture('load');
    this.renderBar();
  }

  private teardownRoute(): void {
    this.observer?.disconnect();
    this.observer = null;
    if (this.captureTimer) window.clearTimeout(this.captureTimer);
    this.captureTimer = 0;
    if (this.mountTimer) window.clearInterval(this.mountTimer);
    this.mountTimer = 0;
    this.mountAttempts = 0;
  }

  /**
   * Watches for route changes without trusting a single event. YouTube fires
   * events, but extension ordering and lazy navigation mean neither is
   * guaranteed, so the URL is also compared on a light interval.
   */
  private watchRoute(): void {
    this.lastHref = location.href;
    let last = this.lastHref;
    window.setInterval(() => {
      if (location.href === last) return;
      last = location.href;
      void this.enterRoute();
    }, 500);

    this.routeWatcher?.disconnect();
    this.routeWatcher = null;
  }

  private mountBar(): void {
    const trace = (window as unknown as { __ytrecLogs?: string[] }).__ytrecLogs;
    trace?.push('mountBar');
    const findHost = (): HTMLElement | null => {
      for (const selector of HOST_SELECTORS) {
        const el = document.querySelector(selector);
        if (el instanceof HTMLElement) return el;
      }
      return null;
    };

    const tryMount = () => {
      const host = findHost();
      if (!host) {
        this.mountAttempts += 1;
        if (this.mountAttempts > MAX_MOUNT_ATTEMPTS && this.mountTimer) {
          window.clearInterval(this.mountTimer);
          this.mountTimer = 0;
        }
        return;
      }
      trace?.push('bar.mount');
      this.bar.mount(host);
      if (this.mountTimer) {
        window.clearInterval(this.mountTimer);
        this.mountTimer = 0;
      }
      this.applyTokens();
      this.renderBar();
    };

    tryMount();
    // Re-attach if YouTube ever removes our node (navigation, layout rebuild).
    this.mountTimer = window.setInterval(() => {
      if (!this.surface) return;
      const mounted = document.querySelector('.ytrec-bar');
      if (!mounted || !mounted.isConnected) tryMount();
    }, 1000);
  }

  private applyTokens(): void {
    for (const state of this.states) state.destroy();
    this.states = [];

    const tokens = measureTokens(document);
    const css = tokensToCss(tokens);

    const barRoot = document.querySelector<HTMLElement>('.ytrec-bar');
    if (barRoot) {
      barRoot.setAttribute('style', css);
      const media = window.matchMedia('(prefers-color-scheme: dark)');
      const onChange = () => {
        const next = measureTokens(document);
        barRoot.setAttribute('style', tokensToCss(next));
        document.querySelectorAll<HTMLElement>('.ytrec-overlay, .ytrec-settings').forEach((el) => {
          el.setAttribute('style', tokensToCss(next));
        });
      };
      media.addEventListener('change', onChange);
      this.states.push({
        apply: () => undefined,
        destroy: () => media.removeEventListener('change', onChange),
      });
    }

    document.querySelectorAll<HTMLElement>('.ytrec-overlay, .ytrec-settings').forEach((el) => {
      el.setAttribute('style', css);
    });

    // YouTube toggles `dark` on <html> without a media query; follow it.
    const htmlObserver = new MutationObserver(() => {
      const next = measureTokens(document);
      const nextCss = tokensToCss(next);
      document.querySelectorAll<HTMLElement>('.ytrec-bar, .ytrec-overlay, .ytrec-settings').forEach((el) => {
        el.setAttribute('style', nextCss);
      });
    });
    htmlObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['dark'] });
    this.states.push({ apply: () => undefined, destroy: () => htmlObserver.disconnect() });
  }

  private observeFeed(): void {
    this.observer?.disconnect();
    const root = findFeedRoot();
    if (!root) {
      // Feed is not in the DOM yet (slow network / skeleton). Retry once the
      // shell settles rather than giving up.
      window.setTimeout(() => {
        if (this.surface) this.observeFeed();
      }, 1500);
      return;
    }

    this.observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (this.ownNodes.has(node)) continue;
          if (node.nodeType !== 1 && node.nodeType !== 3) continue;
          this.scheduleCapture('append');
          return;
        }
      }
    });
    this.observer.observe(root, { childList: true, subtree: true });
  }

  private scheduleCapture(trigger: 'load' | 'append' | 'refresh'): void {
    if (!this.settings.autoCapture && trigger !== 'load') return;
    if (this.captureTimer) window.clearTimeout(this.captureTimer);
    // Coalesce bursts: infinite scroll adds a card at a time, and a capture per
    // card is exactly the bug that ate the old six-slot history.
    this.captureTimer = window.setTimeout(() => {
      this.captureTimer = 0;
      void this.capture(trigger === 'load' ? 'initial' : trigger === 'append' ? 'extended' : 'refresh');
    }, FEED_SETTLE_MS);
  }

  /** Reads the feed and persists it according to `decideCapture`. */
  private async capture(reason: CaptureReason | 'extended' | 'refresh' | 'initial'): Promise<void> {
    const surface = this.surface;
    if (!surface) return;
    if (this.viewing && reason !== 'manual') return;

    const root = findFeedRoot();
    if (!root) return;
    const raw = extractFeed(root);
    if (raw.length === 0) return;
    const items = normaliseItems(raw, this.settings.maxItems);

    const latest = this.snapshots[this.snapshots.length - 1];
    const trigger =
      reason === 'manual'
        ? 'manual'
        : reason === 'extended'
          ? 'append'
          : reason === 'refresh'
            ? 'refresh'
            : 'load';

    const decision = decideCapture(latest, items, this.settings, trigger);
    if (decision.action === 'ignore') return;

    const now = Date.now();
    let saved: Snapshot;
    if (decision.action === 'extend' && latest) {
      saved = extendSnapshot(latest, items, now);
      log(`extended snapshot (${decision.why}) → ${items.length} items`);
    } else {
      saved = createSnapshot(surface, items, reason as CaptureReason, now);
      log(`new snapshot (${decision.why}) → ${items.length} items`);
    }

    this.snapshots = replaceSnapshot(this.snapshots, saved);

    try {
      await this.store.put(saved);
      const pruned = await this.store.prune(this.settings, now);
      if (pruned > 0) {
        this.snapshots = await this.store.list(surface.key);
      }
    } catch (error) {
      warn('failed to persist snapshot', error);
    }

    this.renderBar();

    if (this.viewing && this.activeId === saved.id) {
      this.showSnapshot(saved.id);
    }
  }

  private renderBar(): void {
    if (!this.surface) return;
    const state: BarState = {
      snapshots: this.snapshots,
      activeIndex: this.activeId ? this.snapshots.findIndex((s) => s.id === this.activeId) : -1,
      viewing: this.viewing,
      locale: this.locale,
      now: Date.now(),
      autoCapture: this.settings.autoCapture,
    };
    if (!this.settings.showBar) {
      this.bar.setVisible(false);
      return;
    }
    this.bar.setVisible(true);
    this.bar.update(state);
    this.bar.startClock(() => ({ ...state, now: Date.now() }));
  }

  private viewSnapshot(id: string): void {
    const snapshot = this.snapshots.find((s) => s.id === id);
    if (!snapshot) return;
    this.activeId = id;
    this.viewing = true;
    this.showSnapshot(id);
    this.renderBar();
  }

  private showSnapshot(id: string): void {
    const index = this.snapshots.findIndex((s) => s.id === id);
    const snapshot = index >= 0 ? this.snapshots[index] : undefined;
    if (!snapshot) return;
    this.overlay.show({
      snapshot,
      index,
      total: this.snapshots.length,
      ago: relativeTime(snapshot.createdAt, Date.now(), this.locale),
      mode: 'snapshot',
    });
    this.restyleOverlay();
  }

  private restyleOverlay(): void {
    const el = document.querySelector<HTMLElement>('.ytrec-overlay');
    if (el) el.setAttribute('style', tokensToCss(measureTokens(document)));
  }

  private step(delta: -1 | 1): void {
    if (!this.viewing || !this.activeId) return;
    const index = this.snapshots.findIndex((s) => s.id === this.activeId);
    const next = this.snapshots[index + delta];
    if (!next) return;
    this.activeId = next.id;
    this.showSnapshot(next.id);
    this.renderBar();
  }

  private goLive(): void {
    this.viewing = false;
    this.activeId = null;
    this.overlay.hide();
    this.renderBar();
    // The live feed was never touched, so there is nothing to "restore". A
    // single capture keeps the newest state recorded after the user returns.
    this.scheduleCapture('refresh');
  }

  private openVideo(item: VideoItem): void {
    this.overlay.hide();
    this.viewing = false;
    this.activeId = null;
    this.renderBar();
    navigateToVideo(item);
  }

  private openSettings(): void {
    this.settingsPanel.show(this.settings);
    const el = document.querySelector<HTMLElement>('.ytrec-settings');
    if (el) el.setAttribute('style', tokensToCss(measureTokens(document)));
  }

  private async applySettings(next: Settings): Promise<void> {
    this.settings = next;
    saveSettings(next);
    this.locale = detectLocale(next);
    try {
      await this.store.prune(next);
      if (this.surface) this.snapshots = await this.store.list(this.surface.key);
    } catch (error) {
      warn('prune after settings change failed', error);
    }
    this.renderBar();
  }

  private async deleteSnapshot(snapshot: Snapshot): Promise<void> {
    try {
      await this.store.delete([snapshot.id]);
    } catch (error) {
      warn('delete failed', error);
    }
    this.snapshots = this.snapshots.filter((s) => s.id !== snapshot.id);
    this.viewing = false;
    this.activeId = null;
    this.overlay.hide();
    this.renderBar();
  }

  private async clearAll(): Promise<void> {
    try {
      await this.store.clearSurface(this.surface?.key);
    } catch (error) {
      warn('clear failed', error);
    }
    this.snapshots = [];
    this.viewing = false;
    this.activeId = null;
    this.overlay.hide();
    this.renderBar();
  }

  private async exportJson(): Promise<void> {
    const all = await this.store.list(this.surface?.key);
    const payload = JSON.stringify({ exportedAt: new Date().toISOString(), surface: this.surface?.key, snapshots: all }, null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `yt-recommendation-history-${Date.now()}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  destroy(): void {
    this.teardownRoute();
    this.routeWatcher?.disconnect();
    for (const state of this.states) state.destroy();
    this.states = [];
    this.overlay.destroy();
    this.bar.destroy();
    this.settingsPanel.destroy();
    removeStyles(document);
    this.started = false;
  }
}

function replaceSnapshot(list: readonly Snapshot[], next: Snapshot): Snapshot[] {
  const without = list.filter((snapshot) => snapshot.id !== next.id);
  return sortChronologically([...without, next]);
}

/** Keeps SPA navigation intact instead of forcing a full page load. */
function navigateToVideo(item: VideoItem): void {
  const anchor = document.createElement('a');
  anchor.href = item.url;
  const app = document.querySelector('ytd-app');
  if (app) {
    app.dispatchEvent(
      new CustomEvent('yt-navigate', {
        bubbles: true,
        composed: true,
        detail: { endpoint: { commandMetadata: { webCommandMetadata: { url: `/watch?v=${item.id}` } } } },
      }),
    );
  }
  // Fallback that always works: let YouTube's own router see a real anchor click.
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

function detectLocale(settings: Settings): string {
  if (settings.language === 'zh') return 'zh-CN';
  if (settings.language === 'en') return 'en';
  const lang = document.documentElement.lang || navigator.language || 'en';
  return lang.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
}

function log(...args: unknown[]): void {
  if (!DEBUG) return;
  console.info(LOG_PREFIX, ...args);
}

function warn(...args: unknown[]): void {
  console.warn(LOG_PREFIX, ...args);
}

const DEBUG = false;
