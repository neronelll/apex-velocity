import { describe, expect, it } from 'vitest';
import { UIManager, NAV_PARENT, NAV_SCREENS, type ScreenName, type UIActions } from '../src/ui/UIManager';

// Small DOM stub for the node test environment (same pattern as navigation.test.ts).
class FakeClassList {
  private set = new Set<string>();
  toggle(name: string, force?: boolean) {
    if (force === undefined) {
      if (this.set.has(name)) this.set.delete(name);
      else this.set.add(name);
    } else if (force) this.set.add(name);
    else this.set.delete(name);
  }
  add(name: string) { this.set.add(name); }
  remove(name: string) { this.set.delete(name); }
  contains(name: string) { return this.set.has(name); }
}

class FakeEl {
  classList = new FakeClassList();
  dataset: Record<string, string> = {};
  textContent = '';
  innerHTML = '';
  style: Record<string, string> = {};
  children: FakeEl[] = [];
  private listeners = new Map<string, Array<() => void>>();
  constructor(public id = '') {}
  addEventListener(event: string, cb: () => void) {
    const list = this.listeners.get(event) ?? [];
    list.push(cb);
    this.listeners.set(event, list);
  }
  click() {
    for (const cb of this.listeners.get('click') ?? []) cb();
  }
  querySelectorAll<T extends FakeEl>(_sel: string): T[] {
    return [] as T[];
  }
  querySelector<T extends FakeEl>(_sel: string): T | null {
    return null;
  }
  appendChild(child: FakeEl) {
    this.children.push(child);
    return child;
  }
  remove() {}
}

const byId = new Map<string, FakeEl>();
function el(id: string): FakeEl {
  let node = byId.get(id);
  if (!node) {
    node = new FakeEl(id);
    byId.set(id, node);
  }
  return node;
}

for (const name of ['title', 'garage', 'tracks', 'help', 'career', 'shop', 'events', 'profile', 'settings', 'pause', 'results', 'loading', 'countdown'] as ScreenName[]) {
  el(`screen-${name}`);
}
for (const id of [
  'car-list', 'track-grid', 'preview-name', 'preview-class', 'preview-stats',
  'garage-track-name', 'tracks-car-name', 'countdown-number', 'sound-icon', 'loading-text',
  'save-status', 'title-money', 'career-money', 'shop-money', 'events-money', 'preview-canvas',
  'paint-swatches', 'garage-assist-profile', 'tracks-assist-profile', 'title-car', 'title-track',
]) {
  el(id);
}

const actionButtons: FakeEl[] = [];
for (const action of ['go-events', 'go-garage', 'go-tracks', 'go-help', 'go-career', 'go-profile', 'go-settings', 'back-title', 'shop-back']) {
  const button = new FakeEl();
  button.dataset.action = action;
  actionButtons.push(button);
}

(globalThis as Record<string, unknown>).document = {
  getElementById: (id: string) => el(id),
  querySelectorAll: (sel: string) => (sel === '[data-action]' ? actionButtons : []),
  querySelector: () => null,
  createElement: () => new FakeEl(),
};
(globalThis as Record<string, unknown>).requestAnimationFrame = () => 0;
(globalThis as Record<string, unknown>).window = { setTimeout, devicePixelRatio: 1 };

class FakeSave {
  data = {
    lastCar: 'vipr',
    lastTrack: 'costa-aurora',
    difficulty: 'pro' as const,
    laps: 2,
    money: 1000,
    volume: 1,
    fxEnabled: true,
    bestLaps: {},
    settings: { autoGas: false, steeringAssist: false, brakeAssist: 'off' as const },
  };
  save() {}
  paintFor(_id: string, fallback: number) { return fallback; }
  setPaint() {}
  getBestLap() { return 0; }
}

class FakeAudio {
  enabled = true;
  init() {}
  uiClick() {}
  toggleMute() { return !this.enabled; }
}

function makeUI(overrides: Partial<UIActions> = {}): UIManager {
  const actions: UIActions = {
    startRace: () => {},
    resume: () => {},
    restart: () => {},
    quit: () => {},
    toGarage: () => {},
    openCareer: () => {},
    startCareerStage: () => {},
    newCareer: () => {},
    openShop: () => {},
    closeShop: () => {},
    changeCar: () => {},
    continueCareer: () => {},
    carPicked: () => {},
    startTimeTrial: () => {},
    openProfile: () => {},
    openSettings: () => {},
    ...overrides,
  };
  return new UIManager(new FakeSave() as never, new FakeAudio() as never, actions);
}

function button(action: string): FakeEl {
  return actionButtons.find((b) => b.dataset.action === action)!;
}

describe('Apex Trials navigation', () => {
  it('registers the events hub as a menu screen with title as its parent', () => {
    expect(NAV_SCREENS).toContain('events');
    expect(NAV_PARENT.events).toBe('title');
    expect(NAV_SCREENS).toContain('title');
    expect(NAV_SCREENS).toContain('career');
  });

  it('title tile opens the events hub and back returns to title', () => {
    let opened = 0;
    const ui = makeUI({ openEvents: () => { opened++; } });
    ui.init();
    ui.navigateTo('title');
    button('go-events').click();
    expect(opened).toBe(1);
    // Game.openTrials joins the same stack.
    ui.navigateTo('events');
    expect(ui.currentScreen).toBe('events');
    expect(ui.backTarget).toBe('title');
    expect(ui.navigationStack).toEqual(['title', 'events']);
    ui.goBack();
    expect(ui.currentScreen).toBe('title');
  });

  it('updates every money readout including the events header', () => {
    const ui = makeUI();
    ui.init();
    ui.setMoney(4321);
    for (const id of ['title-money', 'career-money', 'shop-money', 'events-money']) {
      expect(el(id).textContent, id).toBe('4321');
    }
  });

  it('does not crash when an older action set has no openEvents handler', () => {
    const ui = makeUI();
    ui.init();
    ui.navigateTo('title');
    expect(() => button('go-events').click()).not.toThrow();
  });

  it('reopening events from the stack never duplicates it', () => {
    const ui = makeUI();
    ui.init();
    ui.navigateTo('title');
    ui.navigateTo('events');
    ui.navigateTo('events');
    expect(ui.navigationStack).toEqual(['title', 'events']);
  });
});
