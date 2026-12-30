import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { FeedbackPayload } from '@elgato/streamdeck';
import { LightDial } from '../src/deck/light';
import type { Binding, Device, Issue } from '../src/model';

const lamp: Device = { kind: 'device', name: 'Ceiling Lamp', room: 'Office', dimmer: true, temperature: true,
  location: '10000000-0000-4000-8000-000000000001', id: '10000000-0000-4000-8000-000000000002' };

function setup(t: TestContext, target = lamp, wait?: Promise<Issue | undefined>) {
  const commands: Binding[] = [];
  const frames: FeedbackPayload[] = [];
  let alerts = 0;
  const dial = new LightDial({
    async setFeedback(data) { frames.push(data); },
    async setTriggerDescription() {},
    async showAlert() { alerts++; }
  }, { version: 1, target, operation: 'toggle' }, async binding => { commands.push(binding); return wait; });
  dial.update({ type: 'catalog', catalog: { location: lamp.location, devices: [{ ...lamp, power: 'on' }], scenes: [],
    reading: { id: lamp.id, brightness: 29, warmth: 2732 } } });
  t.after(() => dial.dispose());
  return { dial, commands, frames, alerts: () => alerts };
}

async function settle() {
  const { promise, resolve } = Promise.withResolvers<void>();
  setImmediate(resolve);
  await promise;
}

test('single display tap toggles once after the double-tap window, not on dial press or long touch', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dial, commands } = setup(t);
  dial.tap(false);
  t.mock.timers.tick(299);
  assert.equal(commands.length, 0);
  t.mock.timers.tick(1);
  await settle();
  dial.tap(true);
  dial.tap(false);
  dial.cancel();
  t.mock.timers.tick(500);
  assert.deepEqual(commands.map(c => c.operation), ['toggle']);
});

test('double-tap changes only the active dial mode and a second double-tap restores brightness', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const first = setup(t);
  const second = setup(t);
  first.dial.tap(false);
  t.mock.timers.tick(200);
  first.dial.tap(false);
  t.mock.timers.tick(400);
  await settle();
  assert.equal(first.commands.length, 0);
  assert.match(JSON.stringify(first.frames.at(-1)), /2732 K/);
  assert.match(JSON.stringify(second.frames.at(-1)), /29%/);
  assert.notEqual(first.frames.at(-1)?.lamp, second.frames.at(-1)?.lamp);
  first.dial.rotate(2);
  first.dial.rotate(1);
  second.dial.rotate(-1);
  t.mock.timers.tick(90);
  await settle();
  first.dial.tap(false);
  first.dial.tap(false);
  first.dial.rotate(-2);
  t.mock.timers.tick(400);
  assert.deepEqual(first.commands.map(c => [c.operation, c.ticks]), [['warmth', 3], ['brightness', -2]]);
  assert.deepEqual(second.commands.map(c => [c.operation, c.ticks]), [['brightness', -1]]);
});

test('external power loss and disconnection replace a lit bulb, then restore the live reading on reconnect', async t => {
  const { dial, frames } = setup(t);
  await settle();
  const lit = frames.at(-1)!;
  const catalog = { location: lamp.location, scenes: [], reading: { id: lamp.id, brightness: 29 } };
  dial.update({ type: 'catalog', catalog: { ...catalog, devices: [{ ...lamp, power: 'off' }] } });
  await settle();
  const off = frames.at(-1)!;
  assert.deepEqual(off.value, lit.value);
  assert.doesNotMatch(JSON.stringify([lit, off]), /"(On|Off)"/);
  assert.notEqual(off.lamp, lit.lamp);
  dial.update({ type: 'error', issue: 'offline' });
  await settle();
  const unavailable = frames.at(-1)!;
  assert.notEqual(unavailable.lamp, off.lamp);
  assert.notEqual(unavailable.lamp, lit.lamp);
  assert.match(JSON.stringify(unavailable.value), /Offline/);
  dial.update({ type: 'catalog', catalog: { ...catalog, devices: [{ ...lamp, power: 'on' }] } });
  await settle();
  assert.deepEqual(frames.at(-1), lit);
});

test('rotation cancels an ambiguous tap; changing stacks cancels pending turns and power', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dial, commands } = setup(t);
  dial.tap(false);
  dial.rotate(1);
  t.mock.timers.tick(350);
  dial.tap(false);
  dial.dispose();
  const next = setup(t);
  next.dial.rotate(2);
  next.dial.dispose();
  t.mock.timers.tick(400);
  assert.deepEqual(commands.map(c => c.operation), ['brightness']);
  assert.deepEqual(next.commands, []);
});

test('additional detents during a pending adjustment merge into one follow-up, not a second toggle', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const gate = Promise.withResolvers<Issue | undefined>();
  const { dial, commands } = setup(t, lamp, gate.promise);
  dial.rotate(1);
  t.mock.timers.tick(90);
  dial.rotate(4);
  dial.rotate(-1);
  assert.equal(commands.length, 1);
  gate.resolve(undefined);
  await settle();
  assert.deepEqual(commands.map(c => c.ticks), [1, 3]);
});

test('brightness-only lamps reject warmth without sending power or adjusting another channel', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dial, commands, alerts } = setup(t, { ...lamp, temperature: false });
  dial.tap(false);
  dial.tap(false);
  t.mock.timers.tick(400);
  assert.equal(alerts(), 1);
  assert.equal(commands.length, 0);
  dial.rotate(1);
  t.mock.timers.tick(90);
  await settle();
  assert.deepEqual(commands.map(c => c.operation), ['brightness']);
});
