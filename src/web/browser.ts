import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { readFileSync } from 'node:fs';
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
  private process?: ChildProcessWithoutNullStreams;
  private complete?: (result: string) => void;

  private start() {
    const child = spawn(helper, [], { stdio: 'pipe' });
    this.process = child;
    child.stderr.resume();
    const finish = (result: string) => {
      if (this.process !== child) return;
      this.complete?.(result);
      this.complete = undefined;
    };
    const exit = () => {
      if (this.process !== child) return;
      finish('browser');
      this.process = undefined;
    };
    createInterface({ input: child.stdout }).on('line', finish);
    child.stdin.on('error', exit);
    child.on('error', exit).on('exit', exit);
    return child;
  }

  async request(command: 'open' | 'disconnect' | 'step', code?: string): Promise<string> {
    if (this.complete) return 'busy';
    const child = this.process ?? this.start();
    const { promise, resolve } = Promise.withResolvers<string>();
    const timer = setTimeout(() => this.stop(), command === 'step' ? 6000 : 15000);
    this.complete = result => { clearTimeout(timer); resolve(result); };
    child.stdin.write(JSON.stringify({ command, code }) + '\n');
    return promise;
  }

  stop() {
    this.complete?.('browser');
    this.complete = undefined;
    this.process?.stdin.end();
    this.process?.kill();
    this.process = undefined;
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
    const code = expression(intent);
    const result = this.session.mode === 'plugin' ? await this.web.request('step', code) : await brave(this.session.tab ?? 0, code);
    if (!result.startsWith('{')) return fail(issue(result));
    try {
      return JSON.parse(result) as Result;
    } catch (error) {
      if (error instanceof SyntaxError) return fail('browser');
      throw error;
    }
  }
}
