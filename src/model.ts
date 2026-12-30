export const origin = 'https://my.smartthings.com';
export const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
export const deviceAction = 'com.hamidk.smartthingie.device';
export const lightAction = 'com.hamidk.smartthingie.light';
export const sceneAction = 'com.hamidk.smartthingie.scene';

export type BrowserMode = 'plugin' | 'brave';
export type Address = { location: string; room: string; name: string };
export type Device = Address & { kind: 'device'; id: string; dimmer: boolean; temperature: boolean };
export type Scene = { kind: 'scene'; location: string; id: string; name: string };
export type Card = Address & { power: 'on' | 'off' | 'offline' | 'duplicate' };
export type LightMode = 'brightness' | 'warmth';
export type Reading = { id: string; brightness?: number; warmth?: number };
export type Catalog = { location: string; devices: Card[]; scenes: Scene[]; reading?: Reading };
export type Operation = 'toggle' | 'on' | 'off' | 'level' | 'run' | LightMode;
export type Settings = {
  version?: 1;
  target?: Device | Scene;
  operation?: Operation;
  level?: number;
  label?: string;
};
export type Binding = Settings & { version: 1; target: Device | Scene; operation: Operation; ticks?: number };

export function validText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 160 &&
    !/[\p{Cc}\p{Cf}\p{Cs}\p{Noncharacter_Code_Point}]/u.test(value);
}

export function validAddress(device: Address): boolean {
  return !!device && uuid.test(device.location) && validText(device.room) && validText(device.name);
}

export function sameCard(a: Address, b: Address): boolean {
  return a.location === b.location && a.room === b.room && a.name === b.name;
}

export function validBinding(s: Settings, actionId: string): s is Binding {
  const t = s.target;
  if (s.version !== 1 || !t || !uuid.test(t.id) || !uuid.test(t.location) || !validText(t.name)) return false;
  if (t.kind === 'scene') return actionId === sceneAction && s.operation === 'run';
  if (t.kind !== 'device' || !validAddress(t)) return false;
  if (actionId === lightAction) {
    if (s.operation === 'toggle') return true;
    const ticks = (s as Binding).ticks;
    return Number.isSafeInteger(ticks) && !!ticks &&
      ((s.operation === 'brightness' && t.dimmer) || (s.operation === 'warmth' && t.temperature));
  }
  if (actionId !== deviceAction) return false;
  if (s.operation === 'level') return t.dimmer === true && Number.isInteger(s.level) && s.level! >= 1 && s.level! <= 100;
  return s.operation === 'toggle' || s.operation === 'on' || s.operation === 'off';
}

export const issues = {
  disconnected: 'Choose a browser and sign in to SmartThings.',
  login: 'Finish signing in in the SmartThings window, then refresh.',
  loading: 'Waiting for the SmartThings dashboard…',
  permission: 'Brave blocked JavaScript from Apple Events. Use Plugin login, or enable it in Brave under View → Developer.',
  automation: 'Allow Stream Deck to control Brave in macOS Privacy & Security → Automation, or use Plugin login.',
  closed: 'The Brave tab is closed. Open SmartThings again.',
  dashboard: 'Open Dashboard in the SmartThings window, then refresh.',
  offline: 'This device or the dashboard is offline.',
  duplicate: 'Duplicate name in this room. Give the devices unique names in SmartThings.',
  missing: 'Target missing or changed. Check the location and select it again.',
  unsupported: 'The selected power, brightness, or color temperature control is unavailable.',
  busy: 'Another control is in progress. Try again when it finishes.',
  unconfirmed: 'No confirmation from the dashboard. Check the device before pressing again.',
  setup: 'Choose a target and action first.',
  browser: 'Cannot reach the SmartThings window. Reopen it and refresh.'
} as const;
export type Issue = keyof typeof issues;
export type Failure = { type: 'error'; issue: Issue };
export function fail(issue: Issue): Failure { return { type: 'error', issue }; }
export type Report = { type: 'catalog'; catalog: Catalog } | Failure;
export type Intent =
  | { type: 'scan' }
  | { type: 'pin'; device: Address; reopen?: boolean }
  | { type: 'run'; binding: Binding; reopen?: boolean }
  | { type: 'verify'; device: Device; expected: Expected };
export type Expected = boolean | { mode: LightMode; value: number };
export type Result = Report | { type: 'wait' } | { type: 'pinned'; target: Device }
  | { type: 'issued'; device: Device; expected: Expected }
  | { type: 'done' } | { type: 'sceneSent' };

export type InspectorRequest =
  | { type: 'refresh' | 'disconnect' }
  | { type: 'readLight'; device: Device }
  | { type: 'open'; mode: BrowserMode }
  | { type: 'pin'; device: Address; request: string };
export type InspectorUpdate =
  | { type: 'state'; mode?: BrowserMode; report: Report; notice?: Issue }
  | { type: 'selection'; request: string; result: { type: 'pinned'; target: Device } | Failure };
