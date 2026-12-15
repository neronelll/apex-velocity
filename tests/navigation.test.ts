import { describe, expect, it } from 'vitest';
import { UIManager, NAV_SCREENS, NAV_PARENT, type ScreenName, type UIActions } from '../src/ui/UIManager';

// Minimal DOM stub for the node test environment: screens, lists,
// buttons and the few readouts UIManager touches at construction.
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

const screenNames: ScreenName[] = ['title', 'garage', 'tracks', 'help', 'career', 'shop', 'profile', 'settings', 'pause', 'results', 'loading', 'countdown'];
for (const name of screenNames) el(`screen-${name}`);
for (const id of ['car-list', 'track-grid', 'preview-name', 'preview-class', 'preview-stats', 'garage-track-name', 'tracks-car-name', 'countdown-number', 'sound-icon', 'loading-text', 'save-status', 'title-money', 'career-money', 'shop-money', 'preview-canvas', 'paint-swatches', 'garage-assist-profile', 'tracks-assist-profile']) {
  el(id);
}
const actionButtons: FakeEl[] = [];
for (const action of ['go-garage', 'go-tracks', 'go-help', 'go-career', 'go-profile', 'go-settings', 'back-title', 'shop-back']) {
  const b = new FakeEl();
  b.dataset.action = action;
  actionButtons.push(b);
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

function makeUI(spies: { openCareer: number; openProfile: number; openSettings: number; openShop: number; closeShop: number; changeCar: number }) {
  const actions: UIActions = {
    startRace: () => {},
    resume: () => {},
    restart: () => {},
    quit: () => {},
    toGarage: () => {},
    openCareer: () => { spies.openCareer++; },
    startCareerStage: () => {},
    newCareer: () => {},
    openShop: () => { spies.openShop++; },
    closeShop: () => { spies.closeShop++; },
    changeCar: () => { spies.changeCar++; },
    continueCareer: () => {},
    carPicked: () => {},
    startTimeTrial: () => {},
    openProfile: () => { spies.openProfile++; },
    openSettings: () => { spies.openSettings++; },
  };
  return new UIManager(new FakeSave() as never, new FakeAudio() as never, actions);
}

function button(action: string): FakeEl {
  return actionButtons.find((b) => b.dataset.action === action)!;
}

describe('11.01 navigation', () => {
  it('title → garage/tracks/help/profile/settings and back, selection kept', () => {
    const spies = { openCareer: 0, openProfile: 0, openSettings: 0, openShop: 0, closeShop: 0, changeCar: 0 };
    const ui = makeUI(spies);
    ui.init();
    ui.navigateTo('title');
    expect(ui.currentScreen).toBe('title');
    expect(ui.navigationStack).toEqual(['title']);

    button('go-garage').click();
    expect(ui.currentScreen).toBe('garage');
    expect(ui.backTarget).toBe('title');
    const carBefore = ui.selection.carId;
    const lapsBefore = ui.selection.laps;
    button('back-title').click();
    expect(ui.currentScreen).toBe('title');
    expect(ui.selection.carId).toBe(carBefore);
    expect(ui.selection.laps).toBe(lapsBefore);

    button('go-tracks').click();
    expect(ui.currentScreen).toBe('tracks');
    button('back-title').click();
    expect(ui.currentScreen).toBe('title');

    ui.navigateTo('help');
    expect(ui.currentScreen).toBe('help');
    ui.goBack();
    expect(ui.currentScreen).toBe('title');

    // Profile/settings are opened from Game (syncNavigation path).
    ui.navigateTo('profile');
    expect(ui.backTarget).toBe('title');
    ui.goBack();
    expect(ui.currentScreen).toBe('title');

    ui.navigateTo('settings');
    ui.goBack();
    expect(ui.currentScreen).toBe('title');
  });

  it('career → shop → garage (change car) → back to shop → back to career', () => {
    const spies = { openCareer: 0, openProfile: 0, openSettings: 0, openShop: 0, closeShop: 0, changeCar: 0 };
    const ui = makeUI(spies);
    ui.init();
    ui.navigateTo('title');
    button('go-career').click();
    expect(spies.openCareer).toBe(1);
    // Game.openCareer joins the stack.
    ui.navigateTo('career');
    expect(ui.currentScreen).toBe('career');
    expect(ui.backTarget).toBe('title');

    ui.navigateTo('shop');
    expect(ui.currentScreen).toBe('shop');
    expect(ui.backTarget).toBe('career');

    ui.navigateTo('garage');
    expect(ui.currentScreen).toBe('garage');
    ui.goBack();
    expect(ui.currentScreen).toBe('shop');
    ui.goBack();
    expect(ui.currentScreen).toBe('career');
  });

  it('back at the root stays on the title screen, no reset', () => {
    const spies = { openCareer: 0, openProfile: 0, openSettings: 0, openShop: 0, closeShop: 0, changeCar: 0 };
    const ui = makeUI(spies);
    ui.init();
    ui.navigateTo('title');
    const carBefore = ui.selection.carId;
    ui.goBack();
    expect(ui.currentScreen).toBe('title');
    expect(ui.selection.carId).toBe(carBefore);
    expect(ui.navigationStack).toEqual(['title']);
  });

  it('every menu screen has a default parent; race screens are never stacked', () => {
    for (const name of NAV_SCREENS) {
      expect(name in NAV_PARENT).toBe(true);
    }
    expect(NAV_PARENT.title).toBeNull();
    expect(NAV_PARENT.shop).toBe('career');

    const spies = { openCareer: 0, openProfile: 0, openSettings: 0, openShop: 0, closeShop: 0, changeCar: 0 };
    const ui = makeUI(spies);
    ui.init();
    ui.navigateTo('title');
    ui.navigateTo('pause');
    expect(ui.navigationStack).toEqual(['title']);
    expect(ui.currentScreen).toBe('pause');
  });

  it('reopening a screen already on the stack pops back to it (no dupes)', () => {
    const spies = { openCareer: 0, openProfile: 0, openSettings: 0, openShop: 0, closeShop: 0, changeCar: 0 };
    const ui = makeUI(spies);
    ui.init();
    ui.navigateTo('title');
    ui.navigateTo('career');
    ui.navigateTo('shop');
    ui.navigateTo('career');
    expect(ui.navigationStack).toEqual(['title', 'career']);
    expect(ui.currentScreen).toBe('career');
    ui.goBack();
    expect(ui.currentScreen).toBe('title');
  });
});
