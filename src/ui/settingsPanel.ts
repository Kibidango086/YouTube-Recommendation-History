import type { Settings } from '../types';
import { DEFAULT_SETTINGS } from '../types';

export interface SettingsHandlers {
  onChange: (settings: Settings) => void;
  onClear: () => void;
  onExport: () => void;
  onClose: () => void;
}

/** Minimal settings dialog — only knobs that actually change behaviour. */
export class SettingsPanel {
  private root: HTMLElement | null = null;
  private draft: Settings = { ...DEFAULT_SETTINGS };

  constructor(private readonly handlers: SettingsHandlers) {}

  get isOpen(): boolean {
    return this.root !== null && !this.root.hidden;
  }

  show(settings: Settings, doc: Document = document): void {
    this.draft = { ...settings };
    if (!this.root) this.build(doc);
    if (!this.root) return;
    this.syncInputs();
    this.root.hidden = false;
  }

  hide(): void {
    if (this.root) this.root.hidden = true;
  }

  private build(doc: Document): void {
    const root = doc.createElement('div');
    root.className = 'ytrec-settings';
    root.hidden = true;

    const panel = doc.createElement('div');
    panel.className = 'ytrec-settings__panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');

    const title = doc.createElement('h2');
    title.className = 'ytrec-settings__title';
    title.textContent = 'Recommendation history';
    panel.appendChild(title);

    panel.appendChild(
      this.numberRow(doc, 'maxPerSurface', 'Snapshots per feed', 'How many versions to keep for each feed', 1, 200),
    );
    panel.appendChild(
      this.numberRow(doc, 'maxAgeMs', 'Keep for (days)', 'Older snapshots are deleted automatically', 1, 365, (value) => value * 86_400_000, (value) => Math.round(value / 86_400_000)),
    );
    panel.appendChild(
      this.numberRow(doc, 'maxItems', 'Videos per snapshot', 'Cards captured from the top of the feed', 5, 200),
    );
    panel.appendChild(this.toggleRow(doc, 'autoCapture', 'Capture automatically', 'Save a new version when the feed actually changes'));
    panel.appendChild(this.toggleRow(doc, 'showBar', 'Show the timeline bar', 'Turn off to hide the chips in the header'));

    const actions = doc.createElement('div');
    actions.className = 'ytrec-settings__actions';

    const exportBtn = this.button(doc, 'Export JSON', 'ytrec-settings__btn', () => this.handlers.onExport());
    const clearBtn = this.button(doc, 'Delete all history', 'ytrec-settings__btn ytrec-settings__btn--danger', () => {
      this.handlers.onClear();
      this.hide();
    });
    const cancelBtn = this.button(doc, 'Cancel', 'ytrec-settings__btn', () => this.handlers.onClose());
    const saveBtn = this.button(doc, 'Save', 'ytrec-settings__btn ytrec-settings__btn--primary', () => {
      this.handlers.onChange({ ...this.draft });
      this.hide();
    });

    actions.append(exportBtn, clearBtn, cancelBtn, saveBtn);
    panel.appendChild(actions);

    root.appendChild(panel);
    root.addEventListener('mousedown', (event) => {
      if (event.target === root) this.handlers.onClose();
    });

    doc.body.appendChild(root);
    this.root = root;
    this.syncInputs();
  }

  private numberRow(
    doc: Document,
    key: keyof Settings,
    label: string,
    hint: string,
    min: number,
    max: number,
    toInput: (value: number) => number = (value) => value,
    fromInput: (value: number) => number = (value) => value,
  ): HTMLElement {
    const row = doc.createElement('div');
    row.className = 'ytrec-settings__row';
    const text = doc.createElement('div');
    text.className = 'ytrec-settings__label';
    const name = doc.createElement('span');
    name.textContent = label;
    const sub = doc.createElement('span');
    sub.className = 'ytrec-settings__hint';
    sub.textContent = hint;
    text.append(name, sub);

    const input = doc.createElement('input');
    input.type = 'number';
    input.min = String(min);
    input.max = String(max);
    input.dataset.key = key;
    input.addEventListener('change', () => {
      const raw = Number(input.value);
      const clamped = Math.min(max, Math.max(min, Number.isFinite(raw) ? raw : min));
      (this.draft as unknown as Record<string, number>)[key] = fromInput(clamped);
      input.value = String(toInput(clamped));
    });

    row.append(text, input);
    return row;
  }

  private toggleRow(doc: Document, key: keyof Settings, label: string, hint: string): HTMLElement {
    const row = doc.createElement('div');
    row.className = 'ytrec-settings__row';
    const text = doc.createElement('div');
    text.className = 'ytrec-settings__label';
    const name = doc.createElement('span');
    name.textContent = label;
    const sub = doc.createElement('span');
    sub.className = 'ytrec-settings__hint';
    sub.textContent = hint;
    text.append(name, sub);

    const input = doc.createElement('input');
    input.type = 'checkbox';
    input.dataset.key = key;
    input.addEventListener('change', () => {
      (this.draft as unknown as Record<string, boolean>)[key] = input.checked;
    });

    row.append(text, input);
    return row;
  }

  private button(doc: Document, label: string, className: string, onClick: () => void): HTMLButtonElement {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = label;
    button.addEventListener('click', onClick);
    return button;
  }

  private syncInputs(): void {
    if (!this.root) return;
    this.root.querySelectorAll<HTMLInputElement>('input[data-key]').forEach((input) => {
      const key = input.dataset.key as keyof Settings;
      if (input.type === 'checkbox') {
        input.checked = Boolean(this.draft[key]);
      } else if (key === 'maxAgeMs') {
        input.value = String(Math.round(this.draft.maxAgeMs / 86_400_000));
      } else {
        input.value = String(this.draft[key]);
      }
    });
  }

  destroy(): void {
    this.root?.remove();
    this.root = null;
  }
}
