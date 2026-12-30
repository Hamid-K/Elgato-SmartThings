import streamDeck, { Target, type DialAction, type KeyAction } from '@elgato/streamdeck';
import {
  deviceAction, fail, lightAction, validAddress, validBinding,
  type InspectorRequest, type InspectorUpdate, type Issue, type Report, type Settings
} from '../model';
import { Browser, type Session } from '../web/browser';
import { control } from '../web/control';
import { keyImage, type Feedback } from './key';
import { LightDial } from './light';

const browser = new Browser();
const ready = Promise.withResolvers<void>();
let report: Report = fail('disconnected');
let sample: Promise<void> | undefined;
let busy = false;
let poll: NodeJS.Timeout | undefined;
let notice: Issue | undefined;

class VisibleKey {
  feedback?: Feedback;
  timer?: NodeJS.Timeout;
  private painting = false;
  private desired?: string;
  private last?: string;

  constructor(readonly action: KeyAction<Settings>, readonly settings: Settings) {}

  async render() {
    this.desired = keyImage(this.action.manifestId, this.settings, report, this.feedback);
    if (this.painting) return;
    this.painting = true;
    try {
      while (this.desired !== this.last && keys.get(this.action.id) === this) {
        const image = this.desired;
        await this.action.setImage(image, { target: Target.HardwareAndSoftware });
        this.last = image;
      }
    } finally { this.painting = false; }
  }

  show(feedback?: Feedback) {
    clearTimeout(this.timer);
    this.feedback = feedback;
    void this.render();
    if (feedback && feedback !== 'working') {
      this.timer = setTimeout(() => this.show(), feedback === 'sent' ? 1400 : 3500);
    }
  }
}
const keys = new Map<string, VisibleKey>();
const dials = new Map<string, LightDial>();

function send(id: string, message: InspectorUpdate) {
  if (streamDeck.ui.action?.id === id) void streamDeck.ui.sendToPropertyInspector(message);
}

function update() {
  for (const key of keys.values()) void key.render();
  for (const dial of dials.values()) dial.update(report);
  const id = streamDeck.ui.action?.id;
  if (id) send(id, { type: 'state', mode: browser.session.mode, report, notice });
}

function schedule() {
  clearTimeout(poll);
  if (!browser.session.mode || (!keys.size && !dials.size && !streamDeck.ui.action)) return;
  if (report.type === 'error' && ['permission', 'automation', 'closed'].includes(report.issue)) return;
  const delay = report.type === 'catalog' ? 5000 : report.issue === 'loading' || report.issue === 'login' ? 2000 : 15000;
  poll = setTimeout(refresh, delay);
}

function refresh() {
  if (busy) return;
  sample ??= ready.promise.then(async () => {
    const result = await browser.step({ type: 'scan' });
    const previous = report;
    report = result.type === 'catalog' || result.type === 'error' ? result : fail('browser');
    if (report.type === 'catalog' && previous.type !== 'catalog') {
      streamDeck.logger.info('Dashboard connected');
    } else if (report.type === 'error' && (previous.type !== 'error' || previous.issue !== report.issue)) {
      streamDeck.logger.info(`Dashboard status: ${report.issue}`);
    }
    update();
  }).finally(() => { sample = undefined; schedule(); });
}

// A dashboard has one detail dialog. Don't queue stale physical presses behind it.
async function exclusive(work: () => Promise<void>) {
  busy = true;
  try {
    await ready.promise;
    await sample;
    await work();
  } finally {
    busy = false;
    refresh();
  }
}

function bind(action: KeyAction<Settings>, settings: Settings) {
  const old = keys.get(action.id);
  clearTimeout(old?.timer);
  const key = new VisibleKey(action, settings);
  keys.set(action.id, key);
  if (old && !settings.target) void action.setImage(undefined, { target: Target.HardwareAndSoftware });
  void key.render();
  refresh();
}

function bindDial(action: DialAction<Settings>, settings: Settings) {
  dials.get(action.id)?.dispose();
  const dial = new LightDial(action, settings, async (binding, current, reopen) => {
    if (busy) return 'busy';
    let failure: Issue | undefined;
    await exclusive(async () => {
      const result = await control(browser, { type: 'run', binding, reopen }, current);
      failure = result.type === 'error' ? result.issue : undefined;
      notice = failure;
    });
    return failure;
  });
  dials.set(action.id, dial);
  dial.update(report);
  refresh();
}

streamDeck.actions.onWillAppear<Settings>(ev => {
  if (ev.action.isKey()) bind(ev.action, ev.payload.settings);
  if (ev.action.isDial()) bindDial(ev.action, ev.payload.settings);
});
streamDeck.settings.onDidReceiveSettings<Settings>(ev => {
  if (ev.action.isKey() && keys.has(ev.action.id)) bind(ev.action, ev.payload.settings);
  if (ev.action.isDial() && dials.has(ev.action.id)) bindDial(ev.action, ev.payload.settings);
});
streamDeck.actions.onTouchTap(ev => dials.get(ev.action.id)?.tap(ev.payload.hold));
streamDeck.actions.onDialRotate(ev => dials.get(ev.action.id)?.rotate(ev.payload.ticks));
// The host, not the plugin, uses a physical press to cycle a Dial Stack.
streamDeck.actions.onDialDown(ev => dials.get(ev.action.id)?.cancel());
streamDeck.actions.onWillDisappear(ev => {
  dials.get(ev.action.id)?.dispose();
  dials.delete(ev.action.id);
  clearTimeout(keys.get(ev.action.id)?.timer);
  keys.delete(ev.action.id);
  schedule();
});
streamDeck.ui.onDidDisappear(() => { notice = undefined; schedule(); });

streamDeck.actions.onKeyDown<Settings>(ev => {
  const { action, payload: { settings } } = ev;
  const key = keys.get(action.id);
  if (busy || !validBinding(settings, action.manifestId)) {
    if (!busy || key?.feedback !== 'working') void action.showAlert();
    return;
  }
  key?.show('working');
  const current = () => keys.get(action.id) === key;
  void exclusive(async () => {
    const result = await control(browser, { type: 'run', binding: settings, reopen: settings.operation === 'level' }, current);
    if (!current()) return;
    if (result.type === 'error') {
      notice = result.issue;
      key?.show(result.issue);
      await action.showAlert();
    } else {
      notice = undefined;
      key?.show(result.type === 'sceneSent' ? 'sent' : undefined);
      if (result.type === 'done' && settings.operation !== 'toggle') await action.showOk();
    }
  });
});

streamDeck.ui.onSendToPlugin<InspectorRequest>(ev => {
  const { id, manifestId } = ev.action;
  const request = ev.payload;
  if (!request || streamDeck.ui.action?.id !== id) return;
  if (request.type === 'refresh') { notice = undefined; refresh(); return; }
  if (busy) {
    if (request.type === 'pin') send(id, { type: 'selection', request: request.request, result: fail('busy') });
    else send(id, { type: 'state', mode: browser.session.mode, report, notice: 'busy' });
    return;
  }
  if ((request.type === 'pin' || request.type === 'readLight') &&
      (manifestId === deviceAction || manifestId === lightAction) && validAddress(request.device)) {
    void exclusive(async () => {
      const result = await control(browser, { type: 'pin', device: request.device, reopen: request.type === 'readLight' },
        () => streamDeck.ui.action?.id === id);
      notice = result.type === 'error' ? result.issue : undefined;
      if (request.type === 'pin') send(id, { type: 'selection', request: request.request,
        result: result.type === 'pinned' || result.type === 'error' ? result : fail('browser') });
    });
  } else if (request.type === 'disconnect' || (request.type === 'open' && ['brave', 'plugin'].includes(request.mode))) {
    for (const dial of dials.values()) dial.cancel();
    void exclusive(async () => {
      notice = request.type === 'open' ? await browser.open(request.mode) : await browser.disconnect();
      if (!notice) await streamDeck.settings.setGlobalSettings(browser.session);
    });
  }
});

await streamDeck.connect();
const saved = await streamDeck.settings.getGlobalSettings<Session>();
if (saved.mode === 'plugin') browser.session = { mode: 'plugin' };
if (saved.mode === 'brave' && Number.isSafeInteger(saved.tab)) browser.session = { mode: 'brave', tab: saved.tab };
ready.resolve();
// Reattach even if the current profile has no visible SmartThingie actions.
if (browser.session.mode === 'plugin') refresh();
