import { App } from './app';

/**
 * Entry point.
 *
 * Runs at `document-start`, but the controller itself waits for a usable DOM.
 * Guarded against double injection: if the script is both installed in Tampermonkey
 * and loaded from a dev build, only the first instance owns the page.
 */
declare global {
  interface Window {
    __ytrecHistory?: { app: App; version: string };
  }
}

const VERSION = '2.1.0';
const FLAG = '__ytrecHistory';

function boot(): void {
  if (window[FLAG]) return;

  // Mirror console output into a ring buffer so an external harness can read
  // it, since CDP Runtime.consoleAPICalled arrives after our own checks run.
  const ring = ((window as unknown as { __ytrecConsole?: string[] }).__ytrecConsole ??= []);
  for (const level of ['warn', 'error'] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      ring.push(`${level}: ${args.map((a) => (a instanceof Error ? a.message : String(a))).join(' ')}`);
      if (ring.length > 40) ring.shift();
      original(...args);
    };
  }

  // Diagnostics ring buffer, only filled when a test harness seeded it.
  if (!(window as unknown as { __ytrecLogs?: string[] }).__ytrecLogs) {
    (window as unknown as { __ytrecLogs?: string[] }).__ytrecLogs = [];
  }

  const app = new App();
  window[FLAG] = { app, version: VERSION };

  void app.start().catch((error: unknown) => {
    console.error('[ytrec] failed to start', error);
  });

  // Expose a tiny manual API for debugging from the console.
  Object.defineProperty(window, '__ytrecDebug', {
    value: {
      version: VERSION,
      app,
    },
    configurable: true,
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
