import {
  issues, lightAction, sameCard, sceneAction, validText,
  type BrowserMode, type Card, type Catalog, type InspectorRequest, type InspectorUpdate,
  type Operation, type Scene, type Settings
} from './model';

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const target = element<HTMLSelectElement>('target');
const operation = element<HTMLSelectElement>('operation');
const level = element<HTMLInputElement>('level');
const label = element<HTMLInputElement>('label');
const message = element('message');
const status = element('status');
const refresh = element<HTMLButtonElement>('refresh');
let socket: WebSocket;
let context: string;
let action: string;
let mode: BrowserMode | undefined;
let settings: Settings;
let catalog: Catalog | undefined;
let selection: string | undefined;
let options: (Card | Scene)[] = [];

function request(payload: InspectorRequest) {
  socket.send(JSON.stringify({ event: 'sendToPlugin', action, context, payload }));
}

function save(patch: Settings) {
  settings = { ...settings, ...patch, version: 1 };
  socket.send(JSON.stringify({ event: 'setSettings', action, context, payload: settings }));
}

function explain(text = '') {
  message.hidden = !text;
  message.textContent = text;
}

function render() {
  const scene = action === sceneAction;
  const t = settings.target;
  const supported = t?.kind === 'device' && t.dimmer;
  const devices = catalog?.devices ?? [];
  options = scene ? catalog?.scenes ?? [] : devices;
  element('controls').hidden = !catalog && !t;
  element('targetLabel').textContent = scene ? 'Scene' : 'Device';
  element('actions').hidden = scene || action === lightAction || !t;
  element('labelRow').hidden = !t;
  element('dimmer').hidden = !supported;
  element('brightness').hidden = !supported || settings.operation !== 'level';
  target.disabled = !catalog || !!selection;
  const choices = [new Option(selection ? 'Checking device…' : t ? 'Clear selection' : scene ? 'Choose a routine…' : 'Choose a device…', '')];
  choices[0]!.disabled = !t;
  let selected = '';
  options.forEach((item, index) => {
    const device = 'power' in item;
    const match = device ? t?.kind === 'device' && sameCard(t, item) : t?.kind === 'scene' && t.location === item.location && t.id === item.id;
    const disabled = device && (item.power === 'offline' || item.power === 'duplicate');
    const name = device ? `${item.room} · ${item.name}${disabled ? ` (${item.power})` : ''}` : item.name;
    const option = new Option(name, String(index));
    option.disabled = disabled;
    choices.push(option);
    if (match) selected = option.value;
  });
  if (t && !selected && !selection) choices[0]!.text = `${t.name} (unavailable)`;
  target.replaceChildren(...choices);
  target.value = selection ? '' : selected;
  target.title = target.selectedOptions[0]?.text ?? '';
  operation.disabled = label.disabled = level.disabled = !!selection;
  operation.value = settings.operation ?? 'toggle';
  if (document.activeElement !== level) level.value = String(settings.level ?? 50);
  element('percent').textContent = `${level.value}%`;
  if (document.activeElement !== label) label.value = settings.label ?? '';
  label.placeholder = t?.name ?? '';
  element('hint').textContent = action === lightAction
    ? 'Tap display: power. Double-tap: brightness / warmth. Turn right: brighter or warmer. Press the dial for the next stack item.'
      + (t?.kind === 'device' && !t.temperature ? ' This light has no color temperature control.' : '')
      + (t?.kind === 'device' && !t.dimmer ? ' This light has no dimmer.' : '')
    : scene ? 'Runs once on press. “Sent” means the dashboard received the click.'
    : 'Shows dashboard favorites with power controls. Add devices to Favorites in SmartThings, then refresh.';
}

function receive(update: InspectorUpdate) {
  if (update.type === 'selection') {
    if (!selection || update.request !== selection) return;
    selection = undefined;
    if (update.result.type === 'pinned') {
      save({ target: update.result.target, operation: 'toggle', level: 50, label: '' });
      explain();
    } else explain(issues[update.result.issue]);
    render();
    return;
  }
  if (update.type !== 'state') return;
  const { report, notice } = update;
  mode = update.mode;
  const next = report.type === 'catalog' ? report.catalog : undefined;
  const changed = JSON.stringify(catalog) !== JSON.stringify(next);
  catalog = next;
  const provider = mode === 'brave' ? 'Brave' : 'Plugin login';
  status.dataset.live = String(!!catalog);
  status.textContent = catalog ? `Connected · ${provider}` : mode ? provider : 'Not connected';
  element('signIn').hidden = !!mode;
  element('tools').hidden = element('account').hidden = !mode;
  element('disconnectInfo').textContent = mode === 'brave' ? 'Detaches all keys. Your Brave login stays intact.' : 'Clears the plugin’s Samsung sign-in for all keys. Key assignments stay saved.';
  refresh.disabled = false;
  if (!selection) explain(notice ? issues[notice] : report.type === 'error' && report.issue !== 'disconnected' ? issues[report.issue] : '');
  if (changed) render();
}

function open(mode: BrowserMode) {
  explain('Opening SmartThings…');
  request({ type: 'open', mode });
}

element('login').onclick = () => open('plugin');
element('brave').onclick = () => open('brave');
element('open').onclick = () => { if (mode) open(mode); };
element('disconnect').onclick = () => { selection = undefined; request({ type: 'disconnect' }); };
refresh.onclick = () => {
  refresh.disabled = true;
  if (action === lightAction && settings.target?.kind === 'device' && catalog) {
    request({ type: 'readLight', device: settings.target });
  } else request({ type: 'refresh' });
};
target.onchange = () => {
  if (target.value === '') {
    save({ target: undefined, operation: undefined, level: undefined, label: '' });
    render();
    return;
  }
  const item = options[Number(target.value)];
  if (!item) return;
  if ('power' in item) {
    selection = crypto.randomUUID();
    request({ type: 'pin', device: item, request: selection });
  } else save({ target: item, operation: 'run', label: '' });
  explain();
  render();
};
operation.onchange = () => { save({ operation: operation.value as Operation, level: Number(level.value) }); render(); };
level.oninput = () => { element('percent').textContent = `${level.value}%`; };
level.onchange = () => save({ level: Number(level.value) });
label.onchange = () => { label.value = validText(label.value) ? label.value.trim() : ''; save({ label: label.value }); };

function connect(port: string, uuid: string, registration: string, info: string, actionInfo: string) {
  socket?.close();
  const data = JSON.parse(actionInfo);
  action = data.action;
  settings = data.payload.settings ?? {};
  context = uuid;
  selection = catalog = mode = undefined;
  const version = JSON.parse(info).plugin?.version;
  element('version').textContent = /^\d{1,5}(\.\d{1,5}){3}$/.test(version) ? `v${version}` : '';
  render();
  const ws = socket = new WebSocket(`ws://127.0.0.1:${port}`);
  ws.onopen = () => {
    if (ws !== socket) return;
    ws.send(JSON.stringify({ event: registration, uuid }));
    request({ type: 'refresh' });
  };
  ws.onmessage = event => {
    if (ws !== socket) return;
    const data = JSON.parse(event.data);
    if (data.event === 'sendToPropertyInspector') receive(data.payload);
    if (data.event === 'didReceiveSettings') {
      settings = data.payload.settings;
      selection = undefined;
      render();
    }
  };
  ws.onclose = () => { if (ws === socket) explain('Stream Deck disconnected. Select the key again.'); };
}
Object.assign(window, { connectElgatoStreamDeckSocket: connect });
