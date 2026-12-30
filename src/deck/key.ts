import { sameCard, validBinding, validText, type Issue, type Report, type Settings } from '../model';

const shortIssues: Record<Issue, string> = {
  disconnected: 'Sign in', login: 'Sign in', loading: 'Loading', permission: 'Brave', automation: 'Allow',
  closed: 'Reopen', dashboard: 'Check', offline: 'Offline', duplicate: 'Check', missing: 'Missing',
  unsupported: 'Check', busy: 'Busy', unconfirmed: 'Check', setup: 'Set up', browser: 'Reopen'
};

function label(value: string) {
  const chars = Array.from(value.normalize('NFC'));
  const short = chars.length <= 9 ? value : chars.slice(0, 8).join('') + '…';
  return short.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export type Feedback = 'working' | 'sent' | Issue;
export function keyImage(action: string, settings: Settings, report: Report, feedback?: Feedback): string | undefined {
  if (!validBinding(settings, action)) return;
  const { target, operation } = settings;
  const title = label(validText(settings.label) ? settings.label : target.name);
  const intent = operation === 'level' ? `Set ${settings.level}%` : ({ toggle: 'Toggle', on: 'Turn on', off: 'Turn off', run: 'Scene', brightness: 'Dimmer', warmth: 'Warmth' })[operation];
  let error: Issue | undefined = report.type === 'error' ? report.issue : undefined;
  let value = 'Run';
  let color = '#ffda87';
  if (report.type === 'catalog') {
    if (target.kind === 'device') {
      const card = report.catalog.devices.find(d => sameCard(d, target));
      if (!card) error = 'missing';
      else if (card.power === 'duplicate' || card.power === 'offline') error = card.power;
      else {
        value = card.power === 'on' ? 'On' : 'Off';
        color = card.power === 'on' ? '#63ebce' : '#b0bfce';
      }
    } else if (!report.catalog.scenes.some(s => s.id === target.id && s.location === target.location && s.name === target.name)) {
      error = 'missing';
    }
  }
  if (feedback && feedback !== 'working' && feedback !== 'sent') error = feedback;
  if (error) { value = shortIssues[error]; color = '#ffac85'; }
  else if (feedback) value = feedback === 'sent' ? 'Sent' : '…';
  const size = value.length > 5 ? 16 : value.length > 3 ? 20 : 26;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 72 72">
    <rect width="72" height="72" rx="9" fill="#13242d"/>
    <path d="M22 4H50" stroke="${color}" stroke-width="3" stroke-linecap="round"/>
    <g text-anchor="middle" font-family="Arial,sans-serif" font-weight="bold">
      <text x="36" y="20" fill="white" font-size="11">${title}</text>
      <text x="36" y="46" fill="${color}" font-size="${size}">${value}</text>
      <text x="36" y="63" fill="#d5e0e7" font-size="11">${intent}</text>
    </g></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
