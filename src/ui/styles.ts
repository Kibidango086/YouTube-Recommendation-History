import css from './styles.css?inline';

/**
 * Styles are authored in `styles.css` and inlined by Vite at build time.
 *
 * Keeping the CSS in its own file (rather than a template literal) means editor
 * tooling works and there is no way for a stray backtick in a comment to break
 * the bundle — which happened twice while building this.
 *
 * Every colour and size is a custom property set from `tokensToCss()`, so the
 * UI follows YouTube's own theme and metrics rather than a hardcoded guess.
 */
export const STYLE_ID = 'ytrec-styles';

export function installStyles(doc: Document = document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = css;
  (doc.head ?? doc.documentElement).appendChild(style);
}

export function removeStyles(doc: Document = document): void {
  doc.getElementById(STYLE_ID)?.remove();
}
