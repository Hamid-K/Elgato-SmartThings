import {
  deviceAction, fail, lightAction, origin, sameCard, sceneAction, uuid, validAddress, validBinding, validText,
  type Address, type Card, type Catalog, type Device, type Intent, type Result, type Scene
} from '../model';

const text = (element: Element, selector: string) => element.querySelector(selector)?.textContent?.trim() ?? '';
const cardSelector = 'section.room [data-testid="device"]';
const sceneSelector = 'button[data-testid="button-scene"]';
const modalSelector = '.device-details[role="dialog"]';

function address(element: Element, location: string): Address {
  return { location, room: text(element.closest('section.room')!, 'h2'), name: text(element, '.device-name-status .name') };
}

// A lock can also have a power-icon button. Never treat a generic button as a power control.
function power(element: Element): Card['power'] | undefined {
  const label = text(element, '.device-name-status .status').toLowerCase();
  if (label === 'offline' || element.querySelector('.swatch.offline')) return 'offline';
  const button = element.querySelector<HTMLButtonElement>('button[data-testid="power-icon-container"]');
  if (!button || button.disabled) return;
  const state = /^(on|off)(?:\s*\|\s*\d{1,3}\s*%)?$/.exec(label)?.[1];
  if (state === 'on' || state === 'off') return state;
}

function scene(button: HTMLButtonElement, location: string): Scene | undefined {
  const id = button.dataset.id;
  const name = text(button, '.name');
  if (id && uuid.test(id) && button.dataset.locationid === location && validText(name) && !disabled(button)) {
    return { kind: 'scene', location, id, name };
  }
}

function disabled(element: HTMLElement) {
  return !!element.closest(':disabled, [aria-disabled="true"], .disabled, [hidden]');
}

function scan(location: string): Catalog {
  const devices: Card[] = [];
  const scenes: Scene[] = [];
  const byRoom = new Map<string, Card>();
  for (const card of document.querySelectorAll(cardSelector)) {
    const item = address(card, location);
    if (!validAddress(item)) continue;
    const key = `${item.room}\n${item.name}`;
    const previous = byRoom.get(key);
    if (previous) { previous.power = 'duplicate'; continue; }
    const state = power(card);
    const entry: Card = { ...item, power: state ?? 'offline' };
    byRoom.set(key, entry);
    if (state) devices.push(entry);
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>(sceneSelector)) {
    const item = scene(button, location);
    if (item) scenes.push(item);
  }
  const modal = document.querySelector(modalSelector);
  const id = window.location.pathname.split('/')[4];
  if (modal && id && uuid.test(id)) {
    const { brightness, warmth } = controls(modal);
    return { location, devices, scenes, reading: { id, brightness: brightness?.value, warmth: warmth?.value } };
  }
  return { location, devices, scenes };
}

function closeDetails(modal: Element): Result {
  const done = modal.querySelector<HTMLButtonElement>('button.done');
  if (!done || disabled(done)) return fail('dashboard');
  done.click();
  return { type: 'wait' };
}

function controls(modal: Element) {
  const rows = [...modal.querySelectorAll('.swatch.detail')];
  const switches = rows.filter(row => /^(power|switch)$/i.test(text(row, '.label')));
  const button = switches.length === 1 && switches[0]?.querySelector<HTMLButtonElement>('button[role="switch"]');
  function slider(label: RegExp, unit: RegExp) {
    const matches = rows.filter(row => label.test(text(row, '.label')));
    if (matches.length !== 1) return;
    const row = matches[0]!;
    const range = row.querySelector<HTMLInputElement>('input[type="range"]');
    const status = text(row, '.status-value');
    if (!range || !unit.test(status) || !range.min || !range.max) return;
    const value = Number.parseInt(status, 10);
    const min = Number(range.min), max = Number(range.max), step = Number(range.step || '1');
    if (min >= max || !(step > 0) || !(value >= min && value <= max)) return;
    return { range, min, max, step, value };
  }
  return {
    button,
    brightness: slider(/^(dimmer|brightness)$/i, /^\d+\s*%$/),
    warmth: slider(/^colou?r temperature$/i, /^\d+\s*K$/i)
  };
}

function setRange(range: HTMLInputElement, level: number) {
  // Use the browser's range control; the site listens to both movement and release.
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  range.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  setter.call(range, String(level));
  range.dispatchEvent(new Event('input', { bubbles: true }));
  range.dispatchEvent(new Event('change', { bubbles: true }));
  range.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
}

/** A single synchronous UI transition. Only `run` may issue a command; `verify` never clicks. */
export function step(intent: Intent): Result {
  if (location.origin !== origin) return fail('login');
  if (!navigator.onLine) return fail('offline');
  const parts = /^\/location\/([^/]+)(?:\/device\/([^/]+))?\/?$/.exec(location.pathname);
  const place = parts?.[1];
  const currentId = parts?.[2];
  if (!place || !uuid.test(place)) return fail(location.pathname === '/' || location.pathname === '/location' ? 'loading' : 'dashboard');
  if (!document.querySelector(`${cardSelector}, ${sceneSelector}, main .masonry-grid`)) return fail('loading');
  if (intent.type === 'scan') return { type: 'catalog', catalog: scan(place) };
  const dialogs = document.querySelectorAll('[role="dialog"]');
  const modal = document.querySelector(modalSelector);
  if (dialogs.length > (modal ? 1 : 0)) return fail('dashboard');
  if (intent.type === 'run') {
    const { target } = intent.binding;
    const relative = intent.binding.operation === 'brightness' || intent.binding.operation === 'warmth';
    if (!validBinding(intent.binding, target.kind === 'scene' ? sceneAction : relative ? lightAction : deviceAction)) return fail('setup');
    if (target.location !== place) return fail('missing');
    if (target.kind === 'scene') {
      if (modal) return closeDetails(modal);
      if (currentId) return { type: 'wait' };
      const buttons = [...document.querySelectorAll<HTMLButtonElement>(sceneSelector)].filter(b => scene(b, place)?.id === target.id);
      if (buttons.length !== 1 || text(buttons[0]!, '.name') !== target.name) return fail('missing');
      buttons[0]!.click();
      return { type: 'sceneSent' };
    }
  }

  const requested = intent.type === 'run' ? intent.binding.target : intent.device;
  if (!('room' in requested) || !validAddress(requested) || requested.location !== place) return fail('missing');
  const cards = [...document.querySelectorAll(cardSelector)].filter(c => sameCard(address(c, place), requested));
  if (cards.length > 1) return fail('duplicate');
  const card = cards[0];
  if (!card) return fail('missing');
  const state = power(card);
  if (state === 'offline') return fail('offline');
  if (!state) return intent.type === 'verify' ? { type: 'wait' } : fail('unsupported');
  if (!modal) {
    if (intent.type === 'verify') return fail('unconfirmed');
    if (!currentId) {
      const name = card.querySelector<HTMLElement>('.device-name-status .name');
      if (!name || disabled(name)) return fail('unsupported');
      name.click();
    }
    return { type: 'wait' };
  }
  if (!currentId || !uuid.test(currentId) || modal.classList.contains('ReactModal__Content--before-close')) return { type: 'wait' };
  const header = modal.querySelector('.room-device-names');
  if (!header || !modal.querySelector('.swatch.detail')) return { type: 'wait' };
  if (header.firstChild?.textContent?.trim() !== requested.name || text(header, '.room-name') !== requested.room) {
    return intent.type === 'verify' ? fail('unconfirmed') : closeDetails(modal);
  }
  const editPath = modal.querySelector<HTMLAnchorElement>('.modal-header a[href$="/edit-device"]')?.pathname;
  if (editPath && editPath !== `/location/${place}/device/${currentId}/edit-device`) return fail('missing');
  if ('id' in requested && currentId !== requested.id) return fail('missing');
  if (intent.type !== 'verify' && intent.reopen) return closeDetails(modal);
  const sliders = controls(modal);
  const { button } = sliders;
  if (!button || disabled(button)) return fail('unsupported');
  const checked = button.getAttribute('aria-checked');
  if (checked !== 'true' && checked !== 'false') return fail('unsupported');
  const isOn = checked === 'true';
  const device: Device = { ...address(card, place), kind: 'device', id: currentId, dimmer: !!sliders.brightness, temperature: !!sliders.warmth };
  if (intent.type === 'pin') return { type: 'pinned', target: device };
  if (intent.type === 'verify') {
    const confirmed = typeof intent.expected === 'boolean'
      ? isOn === intent.expected && (state === 'on') === isOn
      : sliders[intent.expected.mode]?.value === intent.expected.value;
    return confirmed ? { type: 'done' } : { type: 'wait' };
  }
  if ((state === 'on') !== isOn) return { type: 'wait' };
  const { operation } = intent.binding;
  if (operation === 'level' || operation === 'brightness' || operation === 'warmth') {
    const mode = operation === 'warmth' ? 'warmth' : 'brightness';
    const slider = sliders[mode];
    if (!slider || disabled(slider.range)) return fail('unsupported');
    const { range, min, max, step, value } = slider;
    // SmartThings can report a generic 1..30000 K scale. Stay within ordinary
    // lighting temperatures and quantize relative to the slider's *actual* min.
    const low = Math.max(min, mode === 'warmth' ? 2000 : 1);
    const high = Math.min(max, mode === 'warmth' ? 6500 : 100);
    const first = Math.ceil((low - min) / step), last = Math.floor((high - min) / step);
    if (first > last) return fail('unsupported');
    const delta = (intent.binding.ticks ?? 0) * (mode === 'warmth' ? -100 : 5);
    const desired = operation === 'level' ? intent.binding.level! : value + delta;
    const index = Math.max(first, Math.min(last, Math.round((desired - min) / step)));
    const next = min + index * step;
    if (next === value || (operation !== 'level' && (next - value) * delta <= 0)) return { type: 'done' };
    setRange(range, next);
    return { type: 'issued', device, expected: { mode, value: next } };
  }
  const expected = operation === 'toggle' ? !isOn : operation === 'on';
  if (isOn === expected) return { type: 'done' };
  button.click();
  return { type: 'issued', device, expected };
}
