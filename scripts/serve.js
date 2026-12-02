import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';

const root = new URL('../', import.meta.url);
const port = Number(process.env.PORT ?? 4173);

const mime = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml'
};

const base = '/after-bills/';

createServer(async (request, response) => {
  const { pathname: requested } = new URL(request.url, 'http://localhost');

  // Serve the app only under the GitHub Pages path so the browser keeps one copy of its storage.
  if (!requested.startsWith(base)) {
    response.writeHead(302, { Location: base }).end();

    return;
  }

  const pathname = requested.slice(base.length - 1);
  const path = pathname === '/' ? 'index.html' : pathname.slice(1);
  const publicFile = /^(?:index\.html|sw\.js|manifest\.webmanifest|(?:src|assets|vendor)\/[\w./-]+)$/.test(path);

  if (!publicFile || path.split('/').some(part => part === '..' || part.startsWith('.'))) {
    response.writeHead(404).end('Not found');

    return;
  }

  try {
    const body = await readFile(new URL(path, root));

    response.writeHead(200, { 'Content-Type': mime[extname(path)] ?? 'text/plain', 'Cache-Control': 'no-cache' }).end(body);
  } catch (error) {
    response.writeHead(error.code === 'ENOENT' ? 404 : 500).end('Could not read the requested file');
  }
}).listen(port, '127.0.0.1', () => console.log(`After Bills is running at http://127.0.0.1:${port}${base}`));
