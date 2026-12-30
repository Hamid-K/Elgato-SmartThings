import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keyImage } from '../src/deck/key';
import { deviceAction, fail, sceneAction, type Binding, type Device, type Report } from '../src/model';

const target: Device = {
  kind: 'device', name: 'Lamp', room: 'Office', dimmer: true, temperature: true,
  location: '12ab45cd-1111-2222-3333-0123456789ab', id: '98ba54dc-2222-3333-4444-ba9876543210'
};
const binding: Binding = { version: 1, target, operation: 'level', level: 29, label: '<Office>' };
const report: Report = { type: 'catalog', catalog: { location: target.location, devices: [{ ...target, power: 'on' }], scenes: [] } };

test('key shows live power separately from a requested brightness and escapes custom labels', () => {
  const url = keyImage(deviceAction, binding, report)!;
  assert.match(url, /^data:image\/svg\+xml,%3Csvg/);
  const svg = decodeURIComponent(url);
  assert.match(svg, />On</);
  assert.match(svg, />Set 29%</);
  assert.match(svg, /&lt;Office&gt;/);
  assert.equal(keyImage(sceneAction, binding, report), undefined);
});

test('sign-in, stale targets and offline devices override any optimistic feedback', () => {
  assert.match(decodeURIComponent(keyImage(deviceAction, binding, fail('login'), 'working')!), />Sign in</);
  assert.match(decodeURIComponent(keyImage(deviceAction, { ...binding, target: { ...target, room: 'Hall' } }, report)!), />Missing</);
  const unavailable = keyImage(deviceAction, { ...binding, label: 'test\u202esecret' }, fail('offline'))!;
  assert.match(decodeURIComponent(unavailable), />Offline</);
  assert.doesNotMatch(unavailable, /secret/);
});
