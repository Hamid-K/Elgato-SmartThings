import type { DialAction } from '@elgato/streamdeck';
import { fail, lightAction, sameCard, validBinding, validText, type Binding, type Issue, type LightMode, type Report, type Settings } from '../model';

type Surface = Pick<DialAction<Settings>, 'setTriggerDescription' | 'setFeedback' | 'showAlert'>;
type Command = (binding: Binding, current: () => boolean, reopen: boolean) => Promise<Issue | undefined>;

// The strip keeps font overrides between frames. Restore the full size after a status message.
function readout(value: string) {
  const size = value.length <= 6 ? 32 : value.length <= 8 ? 24 : value.length <= 11 ? 18 : 16;
  return { value, font: { size, weight: 700 } };
}

/** One recognizer per visible stack context. No press event is used to send power. */
export class LightDial {
  private mode: LightMode;
  private single?: NodeJS.Timeout;
  private turn?: NodeJS.Timeout;
  private ticks = 0;
  private lastTurn = -Infinity;
  private running = false;
  private removed = false;
  private report: Report = fail('loading');
  private error?: Issue;
  private drawing = false;
  private revision = 0;
  private lastFrame = '';
  private described?: LightMode;

  constructor(private surface: Surface, private settings: Settings, private command: Command) {
    const t = settings.target;
    this.mode = t?.kind === 'device' && !t.dimmer && t.temperature ? 'warmth' : 'brightness';
  }

  dispose() {
    this.removed = true;
    this.cancel();
  }

  cancel() {
    clearTimeout(this.single);
    clearTimeout(this.turn);
    this.single = this.turn = undefined;
    this.ticks = 0;
  }

  tap(hold: boolean) {
    if (this.removed) return;
    if (hold) { this.cancel(); return; }
    if (!this.single) {
      this.single = setTimeout(() => {
        this.single = undefined;
        void this.apply('toggle');
      }, 300);
      return;
    }
    this.cancel();
    const t = this.settings.target;
    if (t?.kind !== 'device' || !t.dimmer || !t.temperature) {
      this.error = 'unsupported';
      void this.surface.showAlert();
    } else {
      this.mode = this.mode === 'brightness' ? 'warmth' : 'brightness';
      this.error = undefined;
    }
    this.draw();
  }

  rotate(ticks: number) {
    if (this.removed || !Number.isSafeInteger(ticks) || !ticks) return;
    clearTimeout(this.single);
    this.single = undefined;
    this.ticks += ticks;
    if (!this.turn && !this.running) this.turn = setTimeout(() => this.flush(), 90);
  }

  private flush() {
    this.turn = undefined;
    if (this.removed || !this.ticks || this.running) return;
    const amount = this.ticks;
    this.ticks = 0;
    void this.apply(this.mode, amount);
  }

  private async apply(operation: LightMode | 'toggle', ticks?: number) {
    const binding = { ...this.settings, operation, ticks };
    if (this.running || !validBinding(binding, lightAction)) {
      this.error = this.running ? 'busy' : 'unsupported';
      this.draw();
      await this.surface.showAlert();
      return;
    }
    this.running = true;
    this.error = undefined;
    this.draw();
    const current = () => !this.removed && (operation === 'toggle' || operation === this.mode);
    // An open SmartThings slider can retain its previous position after another
    // controller changes the device. Refresh once per burst, never per detent.
    const reopen = operation !== 'toggle' && performance.now() - this.lastTurn >= 2000;
    const error = await this.command(binding, current, reopen);
    this.lastTurn = operation === 'toggle' || error ? -Infinity : performance.now();
    this.running = false;
    if (this.removed) return;
    if (current() && error) {
      this.ticks = 0;
      this.error = error;
      void this.surface.showAlert();
    }
    this.draw();
    this.flush();
  }

  update(report: Report) {
    this.report = report;
    if (!this.running) this.error = undefined;
    this.draw();
  }

  private frame() {
    const target = this.settings.target;
    const warm = this.mode === 'warmth';
    const mode = warm ? 'Warmth' : 'Brightness';
    if (target?.kind !== 'device') {
      return { name: 'SmartThingie', mode, power: '', lamp: 'icons/light.svg', value: readout('No light') };
    }
    const name = validText(this.settings.label) ? this.settings.label : validText(target.name) ? target.name : 'Light';
    const catalog = this.report.type === 'catalog' ? this.report.catalog : undefined;
    const card = catalog?.devices.find(d => sameCard(d, target));
    const power = card?.power === 'on' ? 'On' : card?.power === 'off' ? 'Off' : '';
    const lamp = card?.power === 'on' ? (warm ? 'icons/lamp-warm.svg' : 'icons/lamp-bright.svg')
      : card?.power === 'off' ? 'icons/lamp-off.svg' : 'icons/light.svg';
    const reading = catalog?.reading;
    const value = reading?.id === target.id ? reading[this.mode] : undefined;
    const issue = this.error ?? (this.report.type === 'error' ? this.report.issue : !card ? 'missing' : !power ? card.power : undefined);
    if (issue) {
      const status = issue === 'offline' ? 'Offline' : issue === 'unsupported' ? 'Unavailable' : issue === 'loading' ? 'Loading'
        : issue === 'login' || issue === 'disconnected' ? 'Sign in' : issue === 'busy' ? 'Busy' : 'Check device';
      return { name, power, mode, lamp, value: readout(status) };
    }
    const available = warm ? target.temperature : target.dimmer;
    const text = this.running ? 'Adjusting…' : !available ? 'Power only' : value === undefined ? '—' : `${value}${warm ? ' K' : '%'}`;
    return { name, power, mode, lamp, value: readout(text) };
  }

  private draw() {
    this.revision++;
    if (!this.drawing) void this.paint();
  }

  private async paint() {
    this.drawing = true;
    try {
      while (!this.removed) {
        const revision = this.revision;
        const mode = this.mode;
        const frame = this.frame();
        const serialized = JSON.stringify(frame);
        if (this.lastFrame !== serialized) {
          await this.surface.setFeedback(frame);
          this.lastFrame = serialized;
        }
        if (this.removed || revision !== this.revision) continue;
        if (this.described !== mode) {
          await this.surface.setTriggerDescription({ rotate: `Adjust ${mode}`, touch: 'Tap: power · Double-tap: brightness / warmth' });
          this.described = mode;
        }
        if (revision === this.revision) break;
      }
    } finally { this.drawing = false; }
  }
}
