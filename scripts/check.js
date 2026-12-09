import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { APP_SHELL, APP_VERSION } from '../src/js/shell.js';

async function filesUnder(directory, optional = false) {
  const files = [];
  let transactions;

  try {
    transactions = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (optional && error.code === 'ENOENT') return files;

    throw error;
  }

  for (const transaction of transactions) {
    const path = `${directory}/${transaction.name}`;

    files.push(...(transaction.isDirectory() ? await filesUnder(path) : [path]));
  }

  return files;
}

const packageInfo = JSON.parse(await readFile('package.json', 'utf8'));

assert.equal(APP_VERSION, packageInfo.version, 'Bump the package and offline shell versions together.');
const assetFiles = await Promise.all(['src', 'assets', 'vendor'].map(path => filesUnder(path, path === 'vendor')));

const shipped = ['index.html', 'manifest.webmanifest', 'sw.js', ...assetFiles.flat()]
  .filter(path => !/\/LICENSE$/.test(path));

const shell = new Set(APP_SHELL);

assert.equal(shell.size, APP_SHELL.length, 'Remove duplicate cache transactions.');
assert(shell.has('./'), 'Precache the scope root.');
for (const file of shipped) assert(shell.has(`./${file}`), `Missing offline asset: ${file}`);

for (const asset of shell) {
  assert(/^\.\/(?:[\w./-]+)?$/.test(asset) && !asset.includes('..'), `Invalid local shell asset: ${asset}`);

  if (asset !== './') await readFile(asset);
}

// Preload hints name files directly, so a renamed module or a Lume update must not leave one pointing at nothing.
const preloads = [...(await readFile('index.html', 'utf8')).matchAll(/rel="modulepreload" href="([^"]+)"/g)].map(match => match[1]);

for (const href of preloads) assert(shell.has(href), `Preload is not in the offline shell: ${href}`);

const manifest = JSON.parse(await readFile('manifest.webmanifest', 'utf8'));

assert.equal(manifest.scope, './');
assert.equal(manifest.start_url, './');

for (const icon of manifest.icons) {
  assert(shell.has(icon.src), `Missing offline icon: ${icon.src}`);
  const data = await readFile(icon.src);

  assert.equal(data.subarray(1, 4).toString(), 'PNG');
  assert.equal(`${data.readUInt32BE(16)}x${data.readUInt32BE(20)}`, icon.sizes);
}

function runNode(...args) {
  const result = spawnSync(process.execPath, args, { stdio: 'inherit' });

  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const source = ['sw.js', ...assetFiles.flat(), ...await filesUnder('scripts'), ...await filesUnder('tests')];

for (const path of source.filter(path => /\.[cm]?js$/.test(path))) runNode('--check', path);
console.log(`Offline shell verified (${shell.size} URLs, v${APP_VERSION}).`);
runNode('--test');
