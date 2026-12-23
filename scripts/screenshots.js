// Retakes docs/screenshots/*.png from the `npm run demo` book in headless Chrome at 390 x 844, 2x.
// Talks to Chrome over the DevTools protocol with Node's own WebSocket, so it needs no packages.
// Usage: npm run screenshots   (CHROME=/path/to/chrome to use another browser)
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 4199;
const DEBUG_PORT = 9333;
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const APP = `http://127.0.0.1:${PORT}/after-bills/`;
const OUT = new URL('../docs/screenshots/', import.meta.url);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Each shot sets the app up through its own store (`ui`), then waits for the page to settle.
const STORE = `await import('/after-bills/src/js/state/store.js')`;
const shots = [
  { name: 'home-light', scheme: 'light', setup: `location.hash = '#home'` },
  { name: 'transactions-light', scheme: 'light', setup: `Object.assign(ui, { filter: 'activity', activityKind: 'all', tagFilter: { include: [], exclude: [], match: 'any' }, search: '', transactionsYear: '', transactionsMonth: '' }); location.hash = '#transactions'` },
  { name: 'charts-light', scheme: 'light', setup: `Object.assign(ui, { chartId: 'all-tags', chartView: 'share', chartUnit: 'month', chartStart: ui.today.slice(0, 8) + '01' }); location.hash = '#charts'` },
  { name: 'chart-legend-light', scheme: 'light', setup: `location.hash = '#charts'; await new Promise(r => setTimeout(r, 400)); document.querySelector('.chart-legend-actions').scrollIntoView({block:'start'})` },
  { name: 'chart-editor-light', scheme: 'light', setup: `location.hash = '#charts'; await new Promise(r => setTimeout(r, 400)); document.querySelector('[data-onclick=editChart]').click(); document.querySelector('dialog[open] .chart-picked').firstElementChild.scrollIntoView({block:'center'})` },
  { name: 'chart-order-light', scheme: 'light', setup: `location.hash = '#charts'; await new Promise(r => setTimeout(r, 400)); document.querySelector('.chart-order').click(); await new Promise(r => setTimeout(r, 100)); document.querySelector('.chart-order-list li:first-child button:last-child').click()` },
  { name: 'add-sheet-light', scheme: 'light', setup: `location.hash = '#home'; await new Promise(r => setTimeout(r, 400)); document.getElementById('add-transaction').click(); while (!document.getElementById('editor').open) await new Promise(r => setTimeout(r, 50))`, type: '4820' },
  { name: 'upcoming-dark', scheme: 'dark', setup: `Object.assign(ui, { tagFilter: { include: [], exclude: [], match: 'any' }, search: '' }); location.hash = '#upcoming'` },
  {
    name: 'filters-dark',
    scheme: 'dark',
    setup: `Object.assign(ui, { filter: 'activity', activityKind: 'expense', tagFilter: { include: ['Car', 'EMI'], exclude: [], match: 'any' }, tagsAdvanced: false, search: '', transactionsYear: ui.today.slice(0, 4), transactionsMonth: '' }); location.hash = '#transactions';
      await new Promise(r => setTimeout(r, 400)); document.querySelector('.filter-toggle').click(); document.querySelector('dialog[open] details.tag-dropdown').open = true`
  },
  // Settings reads its backup settings from storage when it opens, so these shots set the fields after that.
  {
    name: 'settings-light',
    scheme: 'light',
    setup: `location.hash = '#settings'; await new Promise(r => setTimeout(r, 600));
      Object.assign(ui, { backupTab: 'local', lastBackupAt: new Date().toISOString() });
      await new Promise(r => setTimeout(r, 100)); const security = [...document.querySelectorAll('.panel')].find(panel => panel.querySelector('h2').textContent === 'Security'); window.scrollTo(0, security.offsetTop - 70)`
  },
  {
    name: 'gist-dark',
    scheme: 'dark',
    setup: `location.hash = '#settings'; await new Promise(r => setTimeout(r, 600));
      Object.assign(ui, { backupTab: 'gist', gistUrl: 'https://gist.github.com/you/2089aa037cbe1bfad4e5', gistToken: 'example-token-example', connectedRemote: 'gist',
        remoteHistoryUrl: 'https://gist.github.com/2089aa037cbe1bfad4e5/revisions', lastBackupAt: new Date().toISOString() });
      await new Promise(r => setTimeout(r, 100)); const backups = [...document.querySelectorAll('.panel')].find(panel => panel.querySelector('h2').textContent === 'Backups'); window.scrollTo(0, backups.offsetTop - 70)`
  },
  { name: 'lock-light', scheme: 'light', setup: `location.hash = '#home'; await new Promise(r => setTimeout(r, 400)); ui.locked = true` }
];

const run = (command, args, options) => spawn(command, args, { stdio: 'ignore', ...options });
const server = run(process.execPath, [new URL('serve.js', import.meta.url).pathname], { env: { ...process.env, PORT: String(PORT) } });
const profile = await mkdtemp(join(tmpdir(), 'after-bills-shots-'));
const chrome = run(CHROME, ['--headless=new', `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${profile}`, '--hide-scrollbars', 'about:blank']);

try {
  const demo = await demoBackup();
  const page = await connect();

  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  // An iPhone's user agent, so text that names the platform (the app lock's unlock methods) matches the phone frame.
  await page.send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  await page.send('Network.enable');
  await page.send('Network.setBypassServiceWorker', { bypass: true });
  await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.send('Page.navigate', { url: `${APP}#home` });
  await page.evaluate(`(async () => { const { data } = ${STORE}; while (!data.book) await new Promise(r => setTimeout(r, 50)); })()`);
  console.log(await page.evaluate(`(async () => {
    const { actions, ui } = ${STORE};
    const counts = await actions.importBackup(${JSON.stringify(demo)});
    ui.setupHidden = true;
    ui.lastExportOn = ui.today;
    return 'Imported ' + counts.transactions + ' transactions';
  })()`));

  const only = process.env.SHOTS?.split(',');

  for (const shot of shots.filter(item => !only || only.includes(item.name))) {
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: shot.scheme }] });
    // A new address per shot forces a full load, so no sheet or scroll position carries over.
    await page.send('Page.navigate', { url: `${APP}?${shot.name}#home` });
    await page.evaluate(`(async () => { const { data, ui } = ${STORE}; while (!data.book) await new Promise(r => setTimeout(r, 50)); ${shot.setup}; })()`);

    if (shot.type) await page.send('Input.insertText', { text: shot.type });

    await wait(800);
    const { data } = await page.send('Page.captureScreenshot', { format: 'png' });

    await writeFile(new URL(`${shot.name}.png`, OUT), Buffer.from(data, 'base64'));
    console.log(`docs/screenshots/${shot.name}.png`);
  }

  if (page.errors.length) console.log(`Page errors:\n${page.errors.join('\n')}`);
} finally {
  chrome.kill();
  server.kill();
  await wait(300);
  await rm(profile, { recursive: true, force: true });
}

/** The demo book as backup text, made by scripts/demo.js for today. */
function demoBackup() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [new URL('demo.js', import.meta.url).pathname], { stdio: ['ignore', 'pipe', 'inherit'] });
    let text = '';

    child.stdout.on('data', chunk => { text += chunk; });
    child.on('close', code => code === 0 ? resolve(text) : reject(new Error(`demo.js exited with ${code}`)));
  });
}

/** Attach to Chrome's first page and return helpers to send commands and evaluate scripts in it. */
async function connect() {
  let socket;

  for (let attempt = 0; attempt < 100 && !socket; attempt++) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`)).json();
      const target = targets.find(item => item.type === 'page');

      if (target) socket = new WebSocket(target.webSocketDebuggerUrl);
    } catch {
      // Chrome is still starting.
    }

    if (!socket) await wait(100);
  }

  if (!socket) throw new Error(`Chrome did not start: ${CHROME}`);

  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });

  const pending = new Map();
  const errors = [];
  let id = 0;

  socket.onmessage = event => {
    const message = JSON.parse(event.data);

    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);

    if (pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
  };

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    pending.set(++id, message => message.error ? reject(new Error(`${method}: ${message.error.message}`)) : resolve(message.result));
    socket.send(JSON.stringify({ id, method, params }));
  });

  await send('Runtime.enable');

  return {
    send,
    errors,
    async evaluate(expression) {
      // A navigation can drop the first evaluation while the page is still loading, so retry briefly.
      for (let attempt = 0; ; attempt++) {
        const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });

        if (!result.exceptionDetails) return result.result.value;

        if (attempt >= 20) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);

        await wait(150);
      }
    }
  };
}
