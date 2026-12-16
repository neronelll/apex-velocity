/** 35.04: deferred worker activation, old cache kept while waiting,
 *  page-side updater posts only on request, Game applies only in
 *  the finished state, and update/rollback paths are documented. */
import { describe, expect, it, vi } from 'vitest';
// @ts-ignore node types are not installed for tools/tests typecheck
import { readFileSync as rf } from 'node:fs';
import { OfflineUpdater, offlineUpdater, cacheName, staleCaches } from '../src/core/OfflineCache';

const read = rf as unknown as (p: string, e: string) => string;

function fakeWorker() {
  const messages: unknown[] = [];
  return { messages, postMessage(m: unknown) { messages.push(m); } };
}
function fakeRegistration(waiting: unknown) {
  return {
    waiting,
    active: fakeWorker(),
    installing: null,
    listeners: {} as Record<string, () => void>,
    addEventListener(name: string, fn: () => void) { this.listeners[name] = fn; },
  };
}

describe('35.04 worker: deferred activation', () => {
  it('install does not skipWaiting; SKIP_WAITING message does', () => {
    const src = read('public/sw.js', 'utf8');
    const installBlock = src.slice(src.indexOf("addEventListener('install'"), src.indexOf("addEventListener('message'"));
    const codeOnly = installBlock.replace(/\/\/[^\n]*/g, '');
    expect(codeOnly).not.toContain('skipWaiting');
    expect(src).toContain("event.data.type === 'SKIP_WAITING'");
    expect(src).toContain('self.skipWaiting()');
  });
  it('old caches are deleted only on activate (rollback window while waiting)', () => {
    const src = read('public/sw.js', 'utf8');
    const activate = src.slice(src.indexOf("addEventListener('activate'"));
    expect(activate).toContain("startsWith('apex-velocity-')");
    expect(activate).toContain('caches.delete');
    // staleCaches agrees: only other apex versions, never the current one.
    const current = cacheName('2.0.0');
    expect(staleCaches([current, cacheName('1.1.0'), 'user-data'], current)).toEqual([cacheName('1.1.0')]);
  });
});

describe('35.04 page updater', () => {
  it('no update: applyUpdate is a no-op', () => {
    const u = new OfflineUpdater();
    expect(u.hasUpdate()).toBe(false);
    expect(u.applyUpdate()).toBe(false);
    expect(u.state).toBe('none');
  });
  it('waiting worker: applyUpdate posts SKIP_WAITING once and flips state', () => {
    const w = fakeWorker();
    const u = new OfflineUpdater();
    u.attach(fakeRegistration(w) as never);
    expect(u.hasUpdate()).toBe(true);
    expect(u.state).toBe('waiting');
    expect(u.applyUpdate()).toBe(true);
    expect(w.messages).toEqual([{ type: 'SKIP_WAITING' }]);
    expect(u.state).toBe('applying');
    expect(u.applyUpdate()).toBe(false); // cannot apply twice
  });
  it('unsupported registration marks state unsupported', () => {
    const u = new OfflineUpdater();
    u.attach(null);
    expect(u.state).toBe('unsupported');
    expect(u.hasUpdate()).toBe(false);
  });
  it('shared offlineUpdater singleton exists for the game to read', () => {
    expect(offlineUpdater).toBeTruthy();
    expect(typeof offlineUpdater.applyUpdate).toBe('function');
  });
});

describe('35.04 wiring in Game', () => {
  it('updates apply only after results, from the finished state', () => {
    const src = read('src/core/Game.ts', 'utf8');
    expect(src).toContain("if (this.state !== 'finished') return;");
    expect(src).toContain('offlineUpdater.applyUpdate()');
    // both finish paths call it
    expect(src.match(/maybeApplyUpdate\(\)/g)?.length).toBeGreaterThanOrEqual(3);
  });
});

describe('first visit and race loading', () => {
  it('only reloads once for an explicitly applied update', () => {
    const events = new EventTarget();
    const reload = vi.fn();
    vi.stubGlobal('navigator', { serviceWorker: events });
    vi.stubGlobal('window', { location: { reload } });
    try {
      const updater = new OfflineUpdater();
      updater.attach(fakeRegistration(fakeWorker()) as never);
      events.dispatchEvent(new Event('controllerchange'));
      expect(reload).not.toHaveBeenCalled();
      expect(updater.applyUpdate()).toBe(true);
      events.dispatchEvent(new Event('controllerchange'));
      events.dispatchEvent(new Event('controllerchange'));
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('ignores a transient waiting worker during a fresh install', () => {
    const updater = new OfflineUpdater();
    const reg = fakeRegistration(fakeWorker());
    updater.attach({ ...reg, active: null } as never);
    expect(updater.hasUpdate()).toBe(false);
  });

  it('lets the active screen control loading visibility', () => {
    const tag = read('index.html', 'utf8').match(/<div id="screen-loading"[^>]*>/)?.[0];
    expect(tag).toBeDefined();
    expect(tag).not.toMatch(/\bhidden\b/);
  });
});
