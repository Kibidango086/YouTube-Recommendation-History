import type { Snapshot } from '../types';
import { relativeTime } from '../core/snapshot';

/**
 * Builds an SVG icon without `innerHTML`.
 *
 * YouTube enforces a Trusted Types policy, so assigning markup to innerHTML
 * throws and takes the whole script down with it. Everything the UI creates is
 * built from DOM APIs instead.
 */
function svgIcon(doc: Document, path: string): SVGSVGElement {
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const shape = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
  shape.setAttribute('fill', 'currentColor');
  shape.setAttribute('d', path);
  svg.appendChild(shape);
  return svg;
}

export interface BarHandlers {
  onSelect: (snapshot: Snapshot, index: number) => void;
  onCapture: () => void;
  onToggleLive: () => void;
  onSettings: () => void;
}

export interface BarState {
  snapshots: readonly Snapshot[];
  /** Index of the snapshot currently being viewed, or -1 for live feed. */
  activeIndex: number;
  viewing: boolean;
  locale: string;
  now: number;
  autoCapture: boolean;
}

/**
 * The control strip that lives in the masthead.
 *
 * Placement is measured, not guessed: it is slotted into the free space between
 * YouTube's `#center` (search box) and `#end` (create / notifications / avatar)
 * and re-measured on resize. A hardcoded offset is what put the 1.x-era strip
 * on top of the "创建" button.
 *
 * Visual language is YouTube's own: same 32px pill height, same chip background
 * tokens, same Roboto metrics, same focus ring.
 */
export class TimelineBar {
  private root: HTMLElement | null = null;
  private list: HTMLElement | null = null;
  private liveChip: HTMLButtonElement | null = null;
  private raf = 0;
  private resizeHandler: (() => void) | null = null;
  private mastheadObserver: MutationObserver | null = null;

  constructor(private readonly handlers: BarHandlers) {}

  mount(_host: HTMLElement, doc: Document = document): void {
    if (this.root) return;

    const root = doc.createElement('div');
    root.className = 'ytrec-bar';
    root.setAttribute('role', 'toolbar');
    root.setAttribute('aria-label', 'Recommendation history');

    const liveChip = doc.createElement('button');
    liveChip.type = 'button';
    liveChip.className = 'ytrec-chip ytrec-chip--live';
    liveChip.addEventListener('click', () => this.handlers.onToggleLive());

    const list = doc.createElement('div');
    list.className = 'ytrec-bar__list';

    const capture = this.actionButton(doc, 'Snapshot the current feed', 'M9 3 7.5 5H4a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3.5L15 3H9Zm3 5.5a5 5 0 1 1 0 10 5 5 0 0 1 0-10Zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z');
    capture.addEventListener('click', () => this.handlers.onCapture());

    const settings = this.actionButton(doc, 'History settings', 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm8.4 4c0 .5-.05 1-.13 1.47l2.05 1.6-2 3.46-2.44-1a8.2 8.2 0 0 1-2.55 1.47L15 21.5h-4l-.33-2.5a8.2 8.2 0 0 1-2.55-1.47l-2.44 1-2-3.46 2.05-1.6a8.6 8.6 0 0 1 0-2.94l-2.05-1.6 2-3.46 2.44 1A8.2 8.2 0 0 1 10.67 5L11 2.5h4l.33 2.5a8.2 8.2 0 0 1 2.55 1.47l2.44-1 2 3.46-2.05 1.6c.08.47.13.97.13 1.47Z');

    root.append(liveChip, list, capture, settings);
    doc.body.appendChild(root);

    this.root = root;
    this.list = list;
    this.liveChip = liveChip;

    this.place();
    // YouTube rebuilds the masthead on navigation and when the guide collapses.
    this.resizeHandler = () => this.place();
    window.addEventListener('resize', this.resizeHandler, { passive: true });
    this.watchMasthead();
  }

  private actionButton(doc: Document, label: string, iconPath: string): HTMLButtonElement {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'ytrec-chip ytrec-chip--icon';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.appendChild(svgIcon(doc, iconPath));
    return button;
  }

  /**
   * Places the strip to the LEFT of YouTube's account cluster.
   *
   * Instead of computing an offset from the viewport (which silently breaks
   * whenever the layout viewport and window width disagree, and put the 1.x
   * strip on top of the create button), the strip is inserted as a sibling
   * immediately before `#end`. The masthead's own flex layout then reserves
   * space for it, so by construction it can never overlap the buttons and it
   * survives window resizes without re-measuring.
   */
  private place(): void {
    const root = this.root;
    if (!root) return;
    const masthead = document.querySelector('ytd-masthead');
    if (!masthead) return;

    const end = masthead.querySelector('#end');
    if (end && end.parentElement) {
      // Same flex row as the account cluster, immediately before it.
      if (root.parentElement !== end.parentElement || root.nextElementSibling !== end) {
        end.parentElement.insertBefore(root, end);
      }
      root.dataset.placement = 'before-end';
    } else if (root.parentElement !== masthead) {
      masthead.appendChild(root);
      root.dataset.placement = 'masthead';
    }

    const height = masthead.getBoundingClientRect().height || 56;
    root.style.top = `${Math.max(4, (height - 32) / 2)}px`;
    root.style.right = 'auto';
    root.style.left = 'auto';
    // Static flow inside the masthead row; the stylesheet switches to
    // position:static for this placement.
    root.classList.add('ytrec-bar--inline');
  }

  update(state: BarState, doc: Document = document): void {
    if (!this.root || !this.list || !this.liveChip) return;

    this.root.classList.toggle('ytrec-bar--viewing', state.viewing);
    this.liveChip.classList.toggle('ytrec-chip--active', !state.viewing);
    this.liveChip.textContent = state.viewing ? 'Live' : 'Live';
    this.liveChip.setAttribute('aria-pressed', String(!state.viewing));
    this.liveChip.title = state.viewing ? 'Back to the live feed' : 'You are on the live feed';

    const signature = `${state.snapshots.length}|${state.activeIndex}|${state.locale}`;
    if (this.list.dataset.signature === signature) {
      const chips = this.list.querySelectorAll<HTMLElement>('.ytrec-chip--snap');
      chips.forEach((chip, index) => {
        const active = index === state.activeIndex && state.viewing;
        chip.classList.toggle('ytrec-chip--active', active);
        chip.setAttribute('aria-current', active ? 'true' : 'false');
      });
      this.repaintLabels(state, doc);
      return;
    }

    this.list.dataset.signature = signature;
    this.list.replaceChildren();

    if (state.snapshots.length === 0) {
      const empty = doc.createElement('span');
      empty.className = 'ytrec-bar__empty';
      empty.textContent = 'No snapshots yet';
      this.list.appendChild(empty);
      return;
    }

    state.snapshots.forEach((snapshot, index) => {
      const chip = doc.createElement('button');
      chip.type = 'button';
      chip.className = 'ytrec-chip ytrec-chip--snap';
      chip.dataset.index = String(index);
      const active = index === state.activeIndex && state.viewing;
      chip.classList.toggle('ytrec-chip--active', active);
      chip.setAttribute('aria-current', active ? 'true' : 'false');
      chip.title = `${snapshot.items.length} videos · ${new Date(snapshot.createdAt).toLocaleString()}`;
      chip.addEventListener('click', () => this.handlers.onSelect(snapshot, index));
      this.list!.appendChild(chip);
    });

    this.repaintLabels(state, doc);
  }

  private repaintLabels(state: BarState, doc: Document): void {
    if (!this.list) return;
    const chips = this.list.querySelectorAll<HTMLElement>('.ytrec-chip--snap');
    chips.forEach((chip, index) => {
      const snapshot = state.snapshots[index];
      if (!snapshot) return;
      const label = relativeTime(snapshot.createdAt, state.now, state.locale);
      if (chip.textContent !== label) chip.textContent = label;
    });
    void doc;
  }

  startClock(getState: () => BarState): void {
    if (this.raf) return;
    const tick = () => {
      this.repaintLabels(getState(), document);
      this.raf = window.setTimeout(tick, 30_000);
    };
    this.raf = window.setTimeout(tick, 30_000);
  }

  stopClock(): void {
    if (this.raf) window.clearTimeout(this.raf);
    this.raf = 0;
  }

  setVisible(visible: boolean): void {
    if (this.root) this.root.hidden = !visible;
  }

  /** Re-places itself if YouTube ever drops it from the masthead row. */
  private watchMasthead(): void {
    this.mastheadObserver?.disconnect();
    const masthead = document.querySelector('ytd-masthead');
    if (!masthead) return;
    this.mastheadObserver = new MutationObserver(() => {
      const root = this.root;
      if (!root || !root.isConnected) {
        if (this.surfaceAlive()) this.place();
        return;
      }
      const end = masthead.querySelector('#end');
      if (end && root.nextElementSibling !== end && end.parentElement) {
        end.parentElement.insertBefore(root, end);
      }
    });
    this.mastheadObserver.observe(masthead, { childList: true, subtree: true });
  }

  private surfaceAlive(): boolean {
    return Boolean(this.root);
  }

  destroy(): void {
    this.stopClock();
    if (this.resizeHandler) window.removeEventListener('resize', this.resizeHandler);
    this.resizeHandler = null;
    this.mastheadObserver?.disconnect();
    this.mastheadObserver = null;
    this.root?.remove();
    this.root = null;
    this.list = null;
    this.liveChip = null;
  }
}
