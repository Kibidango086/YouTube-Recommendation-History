import type { Snapshot, VideoItem } from '../types';
import { relativeTime } from '../core/snapshot';
import { createGrid } from './card';

export interface OverlayHandlers {
  onOpen: (item: VideoItem) => void;
  onClose: () => void;
  onStep: (delta: -1 | 1) => void;
  onDelete: (snapshot: Snapshot) => void;
  onCapture: () => void;
  onOpenSettings: () => void;
}

export interface OverlayState {
  snapshot: Snapshot;
  /** 0-based position within the surface timeline. */
  index: number;
  total: number;
  ago: string;
  mode: 'live' | 'snapshot';
}

/**
 * The snapshot viewer.
 *
 * Deliberately an overlay, not a replacement: YouTube's feed stays mounted
 * underneath, so closing this costs nothing, the player keeps running, and no
 * Polymer element is ever orphaned. That single design decision is what fixes
 * "恢复后页面失效".
 */
export class Overlay {
  private root: HTMLElement | null = null;
  private body: HTMLElement | null = null;
  private titleEl: HTMLElement | null = null;
  private countEl: HTMLElement | null = null;
  private prevBtn: HTMLButtonElement | null = null;
  private nextBtn: HTMLButtonElement | null = null;
  private keydown: ((event: KeyboardEvent) => void) | null = null;
  private state: OverlayState | null = null;

  constructor(private readonly handlers: OverlayHandlers) {}

  get isOpen(): boolean {
    return this.root !== null;
  }

  mount(doc: Document = document): void {
    if (this.root) return;
    const root = doc.createElement('div');
    root.className = 'ytrec-overlay';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.hidden = true;

    const shell = doc.createElement('div');
    shell.className = 'ytrec-overlay__shell';

    const header = doc.createElement('div');
    header.className = 'ytrec-overlay__header';

    const left = doc.createElement('div');
    left.className = 'ytrec-overlay__heading';

    const titleEl = doc.createElement('div');
    titleEl.className = 'ytrec-overlay__title';
    const countEl = doc.createElement('div');
    countEl.className = 'ytrec-overlay__count';
    left.append(titleEl, countEl);

    const actions = doc.createElement('div');
    actions.className = 'ytrec-overlay__actions';

    const liveBtn = this.button(doc, 'ytrec-overlay__pill', '', () => this.handlers.onClose());
    liveBtn.dataset.role = 'live';
    const prevBtn = this.iconButton(doc, 'M15.4 3.6 6 12l9.4 8.4 1.4-1.5L8.9 12l7.9-6.9z', () => this.handlers.onStep(-1));
    const nextBtn = this.iconButton(doc, 'M8.6 3.6 7.2 5.1 15.1 12l-7.9 6.9 1.4 1.5L18 12z', () => this.handlers.onStep(1));
    const deleteBtn = this.iconButton(
      doc,
      'M9 3h6l1 2h4v2H4V5h4l1-2zm-3 6h12l-1 12H7L6 9z',
      () => this.state && this.handlers.onDelete(this.state.snapshot),
    );
    deleteBtn.classList.add('ytrec-overlay__pill--danger');
    const closeBtn = this.iconButton(
      doc,
      'M18.3 5.7 12 12l6.3 6.3-1.4 1.4L10.6 13.4 4.3 19.7 2.9 18.3 9.2 12 2.9 5.7 4.3 4.3l6.3 6.3 6.3-6.3z',
      () => this.handlers.onClose(),
    );

    actions.append(liveBtn, prevBtn, nextBtn, deleteBtn, closeBtn);
    header.append(left, actions);

    const body = doc.createElement('div');
    body.className = 'ytrec-overlay__body';

    shell.append(header, body);
    root.appendChild(shell);
    root.addEventListener('mousedown', (event) => {
      if (event.target === root) this.handlers.onClose();
    });

    doc.body.appendChild(root);

    this.root = root;
    this.body = body;
    this.titleEl = titleEl;
    this.countEl = countEl;
    this.prevBtn = prevBtn;
    this.nextBtn = nextBtn;

    this.keydown = (event: KeyboardEvent) => {
      if (!this.root || this.root.hidden) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        this.handlers.onClose();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        this.handlers.onStep(-1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        this.handlers.onStep(1);
      }
    };
    doc.addEventListener('keydown', this.keydown, true);
  }

  private button(doc: Document, className: string, label: string, onClick: () => void): HTMLButtonElement {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = label;
    button.addEventListener('click', onClick);
    return button;
  }

  private iconButton(doc: Document, path: string, onClick: () => void): HTMLButtonElement {
    const button = this.button(doc, 'ytrec-overlay__icon', '', onClick);
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const shape = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
    shape.setAttribute('d', path);
    shape.setAttribute('fill', 'currentColor');
    svg.appendChild(shape);
    button.appendChild(svg);
    return button;
  }

  /** Renders a snapshot into the overlay body. */
  show(state: OverlayState, doc: Document = document): void {
    if (!this.root || !this.body) this.mount(doc);
    if (!this.root || !this.body) return;

    this.state = state;
    const { snapshot } = state;

    if (this.titleEl) this.titleEl.textContent = snapshot.surfaceLabel;
    if (this.countEl) {
      this.countEl.textContent = `${state.index + 1} / ${state.total} · ${state.ago} · ${snapshot.items.length} videos`;
    }
    if (this.prevBtn) this.prevBtn.disabled = state.index <= 0;
    if (this.nextBtn) this.nextBtn.disabled = state.index >= state.total - 1;

    this.body.replaceChildren();
    const grid = createGrid(snapshot.items, this.handlers.onOpen);
    grid.style.gridTemplateColumns = 'repeat(auto-fill, minmax(var(--ytrec-min-column), 1fr))';
    this.body.appendChild(grid);

    this.root.hidden = false;
    this.root.classList.add('ytrec-overlay--visible');
    (this.body.querySelector('.ytrec-card__link') as HTMLElement | null)?.focus?.({ preventScroll: true });
    doc.documentElement.classList.add('ytrec-overlay-open');
  }

  hide(doc: Document = document): void {
    if (!this.root) return;
    this.root.hidden = true;
    this.root.classList.remove('ytrec-overlay--visible');
    this.body?.replaceChildren();
    this.state = null;
    doc.documentElement.classList.remove('ytrec-overlay-open');
  }

  destroy(): void {
    this.hide();
    if (this.keydown) {
      document.removeEventListener('keydown', this.keydown, true);
      this.keydown = null;
    }
    this.root?.remove();
    this.root = null;
    this.body = null;
  }

  /** Keeps the relative timestamp fresh while the overlay is open. */
  refreshTime(now: number, locale: string, doc: Document = document): void {
    if (!this.root || !this.state || !this.countEl) return;
    const ago = relativeTime(this.state.snapshot.createdAt, now, locale);
    this.countEl.textContent = `${this.state.index + 1} / ${this.state.total} · ${ago} · ${this.state.snapshot.items.length} videos`;
    void doc;
  }
}
