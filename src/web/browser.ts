import { spawn } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { createConnection, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { fail, issues, origin, type BrowserMode, type Intent, type Issue, type Result } from '../model';

const adapter = readFileSync(new URL('./dashboard.js', import.meta.url), 'utf8');
const helper = fileURLToPath(new URL('./SmartThingieBrowser', import.meta.url));
const appleScript = fileURLToPath(new URL('../brave.applescript', import.meta.url));

export type Session = { mode?: BrowserMode; tab?: number };

// Only the packaged adapter is evaluated. Parameters are serialized as data;
// both transports check the origin again inside the target frame after navigation.
function expression(intent: Intent) {
  return `(() => { if (location.origin !== ${JSON.stringify(origin)}) return 'login';\n${adapter}\nreturn JSON.stringify(SmartThingie.step(${JSON.stringify(intent)})); })()`;
}

class WebKit {
  private socket?: Socket;
  private complete?: (result: string) => void;

  private connect(path: string, message: string, launch: boolean) {
    const socket = this.socket = createConnection(path);
    const finish = (result: string) => {
      if (this.socket !== socket) return;
      this.complete?.(result);
      this.complete = undefined;
    };
    socket.once('connect', () => {
      // Only a failed *connection* may launch a replacement. A write with
      // uncertain delivery must never be attempted a second time.
      launch = false;
      if (this.socket !== socket) return;
      createInterface({ input: socket }).on('line', finish).on('error', () => socket.destroy());
      socket.write(message);
    });
    socket.on('error', (error: NodeJS.ErrnoException) => {
      if (this.socket !== socket) return;
      if (!launch || (error.code !== 'ENOENT' && error.code !== 'ECONNREFUSED')) return;
      this.socket = undefined;
      const child = spawn(helper, [path], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
      child.unref();
      const pending = this.complete;
      child.once('error', () => child.stdout.destroy());
      child.stdout.once('data', () => {
        child.stdout.destroy();
        if (pending === this.complete) this.connect(path, message, false);
      });
      child.stdout.once('close', () => {
        if (!this.socket && pending === this.complete) this.stop();
      });
    });
    socket.once('close', () => {
      if (this.socket !== socket) return;
      finish('browser');
      this.socket = undefined;
    });
  }

  async request(command: 'open' | 'disconnect' | 'step', intent?: Intent): Promise<string> {
    if (this.complete) return 'busy';
    const dir = join(tmpdir(), 'com.hamidk.smartthingie');
    if (!this.socket) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const stat = lstatSync(dir);
      if (!stat.isDirectory() || stat.uid !== process.getuid!() || (stat.mode & 0o077)) return 'browser';
    }
    const { promise, resolve } = Promise.withResolvers<string>();
    const timer = setTimeout(() => this.stop(), command === 'step' ? 6000 : 15000);
    this.complete = result => { clearTimeout(timer); resolve(result); };
    const message = JSON.stringify({ command, intent }) + '\n';
    if (this.socket) this.socket.write(message);
    else this.connect(join(dir, 'browser-v1.sock'), message, true);
    return promise;
  }

  stop() {
    this.complete?.('browser');
    this.complete = undefined;
    this.socket?.destroy();
    this.socket = undefined;
  }
}

function brave(tab: number, code?: string): Promise<string> {
  const { promise, resolve } = Promise.withResolvers<string>();
  const child = spawn('/usr/bin/osascript', [appleScript, code ? 'step' : 'open', String(tab)], {
    timeout: code ? 6000 : 25000, killSignal: 'SIGKILL'
  });
  let output = '';
  child.stderr.resume();
  child.stdin.on('error', () => resolve('browser'));
  child.on('error', () => resolve('browser'));
  child.stdout.setEncoding('utf8').on('data', chunk => {
    output += chunk;
    if (output.length > 512_000) child.kill();
  });
  child.on('close', status => resolve(status === 0 ? output.trim() : 'browser'));
  child.stdin.end(code ?? '');
  return promise;
}

function issue(result: string): Issue {
  return Object.hasOwn(issues, result) ? result as Issue : 'browser';
}

export class Browser {
  private readonly web = new WebKit();
  session: Session = {};

  async open(mode: BrowserMode): Promise<Issue | undefined> {
    if (mode === 'brave') {
      const answer = await brave(this.session.tab ?? 0);
      if (!/^\d+$/.test(answer) || !Number.isSafeInteger(Number(answer))) return issue(answer);
      this.web.stop();
      this.session = { mode, tab: Number(answer) };
    } else {
      const answer = await this.web.request('open');
      if (answer !== 'ok') return issue(answer);
      this.session = { mode };
    }
  }

  async disconnect(): Promise<Issue | undefined> {
    if (this.session.mode === 'plugin') {
      const answer = await this.web.request('disconnect');
      if (answer !== 'ok') return issue(answer);
      this.web.stop();
    }
    // Detach from Brave without logging the person out of their browser.
    this.session = {};
  }

  async step(intent: Intent): Promise<Result> {
    if (!this.session.mode) return fail('disconnected');
    const result = this.session.mode === 'plugin'
      ? await this.web.request('step', intent)
      : await brave(this.session.tab ?? 0, expression(intent));
    if (!result.startsWith('{')) return fail(issue(result));
    try {
      return JSON.parse(result) as Result;
    } catch (error) {
      if (error instanceof SyntaxError) return fail('browser');
      throw error;
    }
  }
}
