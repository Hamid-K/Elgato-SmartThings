import { execFileSync } from 'node:child_process';
import { chmod, mkdtemp, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const name = 'com.hamidk.smartthingie';
const root = `${name}.sdPlugin`;
const file = resolve(`dist/${name}.streamDeckPlugin`);
const stage = await mkdtemp(resolve('dist/.stage-'));
try {
  // The Elgato CLI strips Unix execute bits. Repack only what the CLI validated.
  execFileSync('/usr/bin/unzip', ['-q', file, '-d', stage]);
  const helper = join(stage, root, 'bin/SmartThingieBrowser');
  await chmod(helper, 0o755);
  execFileSync('/usr/bin/codesign', ['--verify', '--strict', helper]);
  const packed = join(stage, 'plugin.zip');
  execFileSync('/usr/bin/zip', ['-q', '-X', '-D', '-r', packed, root], { cwd: stage });
  await rename(packed, file);
} finally {
  await rm(stage, { recursive: true, force: true });
}
