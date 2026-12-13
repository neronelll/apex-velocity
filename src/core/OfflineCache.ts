/**
 * Offline core (35.01): the versioned cache name and the precache /
 * runtime strategy shared by the service worker and the tests.
 *
 * The build stamps the asset list into `sw.js` (see
 * tools/stamp-sw.mjs); this module is the source of truth for the
 * cache naming, the shell fallback and which requests may be cached,
 * so the browser behaviour can be checked headlessly.
 */

/** Bump when the caching strategy changes; the app version rides along. */
export const CACHE_SCHEMA = 1;

export function cacheName(appVersion: string): string {
  return `apex-velocity-v${CACHE_SCHEMA}-${appVersion}`;
}

export function parseCacheName(name: string): { schema: number; version: string } | null {
  const m = /^apex-velocity-v(\d+)-(.+)$/.exec(name);
  if (!m) return null;
  return { schema: Number(m[1]), version: m[2] };
}

/** Shell entries that must always resolve offline (relative to scope). */
export const SHELL_PATHS = ['./', './index.html', './manifest.webmanifest', './sw.js'];

/** Only same-origin GETs are ever cached; anything else passes through. */
export function shouldCache(method: string, sameOrigin: boolean): boolean {
  return method === 'GET' && sameOrigin;
}

/**
 * Decide a fetch's strategy:
 * - navigations: network first, cached shell when offline;
 * - versioned assets (hashed names under /assets/): cache first;
 * - everything else same-origin: stale-while-revalidate.
 */
export type FetchStrategy = 'navigation' | 'cache-first' | 'swr' | 'passthrough';

export function fetchStrategy(req: { mode: string; url: string; sameOrigin: boolean }): FetchStrategy {
  if (!req.sameOrigin) return 'passthrough';
  if (req.mode === 'navigate') return 'navigation';
  const path = new URL(req.url).pathname;
  if (path.includes('/assets/')) return 'cache-first';
  return 'swr';
}

/** Cache names from a previous version that this build may delete. */
export function staleCaches(names: string[], current: string): string[] {
  return names.filter((n) => {
    const parsed = parseCacheName(n);
    return parsed !== null && n !== current;
  });
}

export type UpdateState =
  | 'none'        // no update waiting
  | 'waiting'     // new worker installed, not yet active
  | 'applying'    // page asked it to take over
  | 'unsupported';

/**
 * 35.04 update tracking: holds the registration and the waiting
 * worker. `applyUpdate()` is called by the game only when no race
 * is running; the worker then activates and the page reloads once.
 */
export class OfflineUpdater {
  private registration: ServiceWorkerRegistration | null = null;
  private waiting: ServiceWorker | null = null;
  private reloadArmed = false;
  state: UpdateState = 'none';
  /** Test/subscribe hook: called whenever a waiting update appears. */
  onWaiting: (() => void) | null = null;

  attach(registration: ServiceWorkerRegistration | null): void {
    this.registration = registration;
    if (!registration) { this.state = 'unsupported'; return; }
    if (registration.waiting) this.markWaiting(registration.waiting);
    registration.addEventListener('updatefound', () => {
      const worker = registration.installing;
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && registration.waiting) {
          this.markWaiting(registration.waiting);
        }
      });
    });
  }

  private markWaiting(worker: ServiceWorker): void {
    this.waiting = worker;
    this.state = 'waiting';
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && !this.reloadArmed) {
      this.reloadArmed = true;
      const onControllerChange = () => {
        // New worker controls the page: reload into the new build
        // exactly once. The game calls applyUpdate() only between
        // races, so this never interrupts a race.
        try { window.location.reload(); } catch { /* headless/test env */ }
      };
      navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
    }
    this.onWaiting?.();
  }

  hasUpdate(): boolean { return this.state === 'waiting' && this.waiting !== null; }

  /** Ask the waiting worker to activate. Call only outside a race. */
  applyUpdate(): boolean {
    if (!this.hasUpdate() || !this.waiting) return false;
    this.state = 'applying';
    this.waiting.postMessage({ type: 'SKIP_WAITING' });
    return true;
  }
}

/** Shared updater wired by registerOfflineCore(), read by the game. */
export const offlineUpdater = new OfflineUpdater();

/**
 * Register the worker from the page (production builds only).
 * Returns the registration or null when unsupported; never throws —
 * offline support must not break the game on old browsers.
 */
export async function registerOfflineCore(appVersion: string): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  const env = (import.meta as { env?: { DEV?: boolean } }).env;
  if (env?.DEV) return null;
  try {
    const registration = await navigator.serviceWorker.register('./sw.js', { scope: './' });
    offlineUpdater.attach(registration);
    return registration;
  } catch {
    return null;
  }
}
