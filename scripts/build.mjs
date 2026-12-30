import { build } from 'esbuild';
import { readFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const plugin = 'com.hamidk.smartthingie.sdPlugin';
const json = async file => JSON.parse(await readFile(file, 'utf8'));
const version = (await json('package.json')).version.replace('-beta.', '.');
if ((await json(`${plugin}/manifest.json`)).Version !== version) throw new Error(`Expected manifest version ${version}`);

const bin = `${plugin}/bin`;
await mkdir(bin, { recursive: true });
const libraries = ['@elgato/streamdeck', '@elgato/utils', '@streamdeck/core', 'ws'];
const notices = await Promise.all(libraries.map(async name =>
  `${name}\n${await readFile(`node_modules/${name}/LICENSE`, 'utf8')}`
));
await writeFile(`${bin}/ThirdPartyNotices.txt`, notices.join('\n\n'));
const staging = await mkdtemp(join(tmpdir(), 'smartthingie-'));
try {
  const slices = ['arm64', 'x86_64'].map(arch => {
    const output = join(staging, arch);
    execFileSync('xcrun', ['swiftc', '-O', '-target', `${arch}-apple-macosx14.0`,
      'native/Browser.swift', '-o', output], { stdio: 'inherit' });
    return output;
  });
  const browser = `${bin}/SmartThingieBrowser`;
  execFileSync('/usr/bin/lipo', ['-create', ...slices, '-output', browser]);
  execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', '--options', 'runtime',
    '--identifier', 'com.hamidk.smartthingie.browser', browser], { stdio: 'inherit' });
} finally {
  await rm(staging, { recursive: true, force: true });
}

await Promise.all([
  build({
    entryPoints: ['src/deck/plugin.ts'], outfile: `${plugin}/bin/plugin.js`,
    platform: 'node', target: 'node24', bundle: true, format: 'esm',
    banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
    define: { 'process.env.WS_NO_BUFFER_UTIL': '"1"', 'process.env.WS_NO_UTF_8_VALIDATE': '"1"' }
  }),
  build({
    entryPoints: ['src/inspector.ts'], outfile: `${plugin}/ui/inspector.js`,
    target: 'chrome120', platform: 'browser', bundle: true, format: 'iife'
  }),
  build({
    entryPoints: ['src/web/dashboard.ts'], outfile: `${bin}/dashboard.js`,
    target: 'safari17', platform: 'browser', bundle: true, format: 'iife', globalName: 'SmartThingie'
  })
]);
