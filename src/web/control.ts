import { setTimeout as delay } from 'node:timers/promises';
import { fail, type Intent, type Result } from '../model';

export type Dashboard = { step(intent: Intent): Promise<Result> };

/** Only navigation is repeatable. Once a control is pressed all subsequent steps are reads. */
export async function control(
  dashboard: Dashboard,
  start: Extract<Intent, { type: 'pin' | 'run' }>,
  current: () => boolean,
  wait = () => delay(160)
): Promise<Result> {
  let intent: Intent = start;
  const deadline = performance.now() + 8500;
  for (let attempt = 0; attempt < 36 && performance.now() < deadline; attempt++) {
    if (!current()) return fail('missing');
    const result = await dashboard.step(intent);
    if (result.type === 'issued') {
      intent = { type: 'verify', device: result.device, expected: result.expected };
    } else if (result.type === 'wait') {
      if (intent.type !== 'verify' && intent.reopen) intent = { ...intent, reopen: false };
    } else {
      if (intent.type === 'verify' && result.type !== 'done') return fail('unconfirmed');
      return result;
    }
    await wait();
  }
  return fail(intent.type === 'verify' ? 'unconfirmed' : 'dashboard');
}
