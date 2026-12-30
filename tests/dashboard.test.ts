import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { JSDOM } from 'jsdom';
import { deviceAction, fail, validBinding, type Binding, type Device, type Intent } from '../src/model';
import { control } from '../src/web/control';
import { step } from '../src/web/dashboard';

const location = '00000000-0000-4000-8000-000000000001';
const id = '00000000-0000-4000-8000-000000000002';
const other = '00000000-0000-4000-8000-000000000003';
const target: Device = { location, room: 'Office', name: 'Ceiling Lamp', kind: 'device', id, dimmer: true, temperature: true };
const toggle: Binding = { version: 1, target, operation: 'toggle' };
const run = (binding: Binding) => control({ step: async intent => step(intent) }, { type: 'run', binding }, () => true, async () => {});

function dashboard(t: TestContext, actualId = id) {
  const dom = new JSDOM(`<main>
    <section class="room"><h2>Office</h2>
      <div data-testid="device"><div class="device-name-status"><div class="name">Ceiling Lamp</div><div class="status">On</div></div><button data-testid="power-icon-container"></button></div>
      <div data-testid="device"><div class="device-name-status"><div class="name">Front Door</div><div class="status">Locked</div></div><button data-testid="power-icon-container"></button></div>
    </section>
    <section class="room"><h2>Kitchen</h2>
      <div data-testid="device"><div class="device-name-status"><div class="name">Ceiling Lamp</div><div class="status">on  | 20 %</div></div><button data-testid="power-icon-container"></button></div>
    </section>
    <button data-testid="button-scene" data-id="${other}" data-locationid="${location}"><div class="name">Read</div></button>
  </main>`, { url: `https://my.smartthings.com/location/${location}` });
  for (const key of ['window', 'location', 'navigator', 'document', 'HTMLInputElement', 'Event', 'MouseEvent'] as const) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true });
    t.after(() => old ? void Object.defineProperty(globalThis, key, old) : void Reflect.deleteProperty(globalThis, key));
  }
  t.after(() => dom.window.close());
  const name = document.querySelector<HTMLElement>('.name')!;
  const state = document.querySelector('.status')!;
  const clicks = { power: 0, scene: 0, level: 0 };
  document.querySelector<HTMLButtonElement>('[data-testid=button-scene]')!.onclick = () => { clicks.scene++; };
  name.onclick = () => {
    dom.window.history.pushState(null, '', `/location/${location}/device/${actualId}`);
    const modal = document.createElement('div');
    modal.className = 'device-details';
    modal.setAttribute('role', 'dialog');
    modal.innerHTML = `<h1 class="modal-header"><div class="room-device-names">Ceiling Lamp<div class="room-name">Office</div></div></h1>
      <div class="swatch detail"><div class="label">Power</div><button role="switch" aria-checked="true"></button></div>
      <div class="swatch detail"><div class="label">Dimmer</div><span class="status-value">29%</span><input type="range" min="0" max="100" value="29"></div>
      <div class="swatch detail"><div class="label">Colour temperature</div><span class="status-value">2732 K</span><input type="range" min="1" max="30000" step="100" value="2732"></div>
      <button class="done"></button>`;
    document.body.append(modal);
    const button = modal.querySelector('button')!;
    button.onclick = () => {
      clicks.power++;
      const on = button.getAttribute('aria-checked') === 'false';
      button.setAttribute('aria-checked', String(on));
      state.textContent = on ? 'On' : 'Off';
    };
    const input = modal.querySelector('input')!;
    input.onmouseup = () => {
      clicks.level++;
      modal.querySelector('.status-value')!.textContent = `${input.value}%`;
    };
    const warmth = modal.querySelector<HTMLInputElement>('input[step="100"]')!;
    warmth.onmouseup = () => { warmth.previousElementSibling!.textContent = `${warmth.value} K`; };
    modal.querySelector<HTMLButtonElement>('.done')!.onclick = () => {
      modal.remove();
      dom.window.history.replaceState(null, '', `/location/${location}`);
    };
  };
  return { clicks, name, state, dom };
}

test('office pilot: resolve by room, pin the device ID, toggle, ensure off, restore and set a level', async t => {
  const { clicks, state } = dashboard(t);
  const scan = step({ type: 'scan' });
  assert.equal(scan.type, 'catalog');
  assert.deepEqual(scan.catalog.devices.map(d => [d.room, d.name, d.power]), [['Office', 'Ceiling Lamp', 'on'], ['Kitchen', 'Ceiling Lamp', 'on']]);
  const pin = await control({ step: async i => step(i) }, { type: 'pin', device: scan.catalog.devices[0]! }, () => true, async () => {});
  assert.deepEqual(pin, { type: 'pinned', target });
  assert.equal((await run(toggle)).type, 'done');
  assert.equal(state.textContent, 'Off');
  assert.equal((await run({ ...toggle, operation: 'off' })).type, 'done');
  assert.equal(clicks.power, 1);
  assert.equal((await run({ ...toggle, operation: 'on' })).type, 'done');
  assert.equal(state.textContent, 'On');
  for (const level of [1, 100, 29]) {
    assert.equal((await run({ ...toggle, operation: 'level', level })).type, 'done');
    assert.equal(document.querySelector('.status-value')?.textContent, `${level}%`);
  }
  assert.deepEqual(clicks, { power: 2, scene: 0, level: 3 });
});

test('turns use the current light value; clockwise means brighter or warmer and bounds are not exceeded', async t => {
  const { clicks } = dashboard(t);
  for (const [operation, ticks, value] of [
    ['brightness', 2, '39%'], ['brightness', -20, '1%'], ['brightness', 60, '100%'],
    ['warmth', 1, '2601 K'], ['warmth', -2, '2801 K'], ['warmth', 50, '2001 K'], ['warmth', -60, '6401 K']
  ] as const) {
    assert.equal((await run({ ...toggle, operation, ticks })).type, 'done');
    const current = document.querySelectorAll('.status-value')[operation === 'brightness' ? 0 : 1]!;
    assert.equal(current.textContent, value);
  }
  assert.equal(clicks.power, 0);
  document.querySelector('input[step="100"]')!.remove();
  assert.deepEqual(await run({ ...toggle, operation: 'warmth', ticks: 1 }), fail('unsupported'));
  assert.equal(clicks.level, 3);
});

test('a new dial burst reopens a stale slider before calculating the relative command', async t => {
  const { name, clicks } = dashboard(t);
  name.click();
  document.querySelector('.status-value')!.textContent = '80%';
  const binding: Binding = { ...toggle, operation: 'brightness', ticks: 1 };
  const result = await control({ step: async i => step(i) }, { type: 'run', binding, reopen: true }, () => true, async () => {});
  assert.equal(result.type, 'done');
  assert.equal(document.querySelector('.status-value')?.textContent, '34%');
  assert.equal(clicks.level, 1);
});

test('a replacement with the same room and name cannot inherit the binding', async t => {
  const { clicks } = dashboard(t, other);
  assert.deepEqual(await run(toggle), fail('missing'));
  assert.equal(clicks.power, 0);
});

test('duplicate, missing, offline, wrong-location and unsupported controls never dispatch', async t => {
  const { clicks, name, state } = dashboard(t);
  const card = name.closest('[data-testid=device]')!;
  const copy = card.cloneNode(true) as Element;
  card.after(copy);
  assert.deepEqual(await run(toggle), fail('duplicate'));
  copy.remove();
  state.textContent = 'Offline';
  assert.deepEqual(await run(toggle), fail('offline'));
  state.textContent = 'On';
  assert.deepEqual(await run({ ...toggle, target: { ...target, location: other } }), fail('missing'));
  name.click();
  document.querySelector('.label')!.textContent = 'Lock';
  assert.deepEqual(await run(toggle), fail('unsupported'));
  card.remove();
  assert.deepEqual(await run(toggle), fail('missing'));
  assert.equal(clicks.power, 0);
});

test('manual routine only dispatches the unique scene ID at the selected location', async t => {
  const { clicks } = dashboard(t);
  const scan = step({ type: 'scan' });
  assert.equal(scan.type, 'catalog');
  const scene = scan.catalog.scenes[0]!;
  assert.equal(scene.name, 'Read');
  const binding: Binding = { target: scene, version: 1, operation: 'run' };
  assert.deepEqual(await run(binding), { type: 'sceneSent' });
  assert.deepEqual(await run({ ...binding, target: { ...scene, location: other } }), fail('missing'));
  assert.deepEqual(await run({ ...binding, target: { ...scene, id } }), fail('missing'));
  const button = document.querySelector('[data-testid=button-scene]')!;
  button.after(button.cloneNode(true));
  assert.deepEqual(await run(binding), fail('missing'));
  assert.equal(clicks.scene, 1);
  assert.equal(clicks.power, 0);
});

test('expired login and navigation away from the dashboard reject all operations', async t => {
  const { dom, clicks } = dashboard(t);
  dom.reconfigure({ url: 'https://account.samsung.com/' });
  assert.deepEqual(await run(toggle), fail('login'));
  dom.reconfigure({ url: `https://my.smartthings.com/location/${location}/rooms` });
  assert.deepEqual(await run(toggle), fail('dashboard'));
  assert.equal(clicks.power, 0);
});

test('a timeout after dispatch does not replay a physical command', async t => {
  const { name, clicks } = dashboard(t);
  name.click();
  const button = document.querySelector<HTMLButtonElement>('[role=switch]')!;
  button.onclick = () => { clicks.power++; };
  assert.deepEqual(await run(toggle), fail('unconfirmed'));
  assert.equal(clicks.power, 1);
});

test('changing the selection during navigation cancels the press and invalid levels are rejected', async t => {
  const { clicks } = dashboard(t);
  let current = true;
  const intent: Intent = { type: 'run', binding: toggle };
  const result = await control({ step: async i => step(i) }, intent, () => current, async () => { current = false; });
  assert.deepEqual(result, fail('missing'));
  for (const level of [0, -1, 101, 2.5, NaN]) {
    const binding: Binding = { ...toggle, operation: 'level', level };
    assert.equal(validBinding(binding, deviceAction), false);
    assert.deepEqual(await run(binding), fail('setup'));
  }
  assert.equal(clicks.power + clicks.level, 0);
});
