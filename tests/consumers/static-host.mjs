// A static file host for the published standalone WebAssembly application, as GitHub Pages serves one: the files as they
// are on disk, no content negotiation, `Cache-Control: max-age=600` and an ETag, and index.html for an unknown path.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';

/** @type {Record<string, string>} */
const contentTypes = {
  '.css': 'text/css',
  '.dat': 'application/octet-stream',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
};

/**
 * Serves `root` under `basePath` on a free port of the loopback interface.
 * @param {string} root the directory to serve
 * @param {string} basePath the path the files are served under, with a leading and a trailing slash
 * @returns {Promise<{ url: string, close: () => void }>} the application's base address, and a function that stops the host
 */
export async function serveStatic(root, basePath) {
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://host').pathname);
    if (!path.startsWith(basePath)) {
      response.writeHead(404).end();
      return;
    }
    let file = join(root, normalize(path.slice(basePath.length)));
    const inRoot = file === root || file.startsWith(root.endsWith(sep) ? root : root + sep);
    if (!inRoot || !existsSync(file) || statSync(file).isDirectory()) {
      // A path with an extension is a missing file; any other is a route of the application.
      if (extname(path) !== '') {
        response.writeHead(404).end();
        return;
      }
      file = join(root, 'index.html');
    }
    const body = readFileSync(file);
    const etag = `"${createHash('sha256').update(body).digest('hex').slice(0, 16)}"`;
    const headers = { 'Cache-Control': 'max-age=600', ETag: etag, 'Content-Type': contentTypes[extname(file)] ?? 'application/octet-stream' };
    if (request.headers['if-none-match'] === etag) {
      response.writeHead(304, headers).end();
      return;
    }
    response.writeHead(200, headers).end(request.method === 'HEAD' ? undefined : body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const close = () => {
    server.close();
    server.closeAllConnections();
  };
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  return { url: `http://127.0.0.1:${port}${basePath}`, close };
}
