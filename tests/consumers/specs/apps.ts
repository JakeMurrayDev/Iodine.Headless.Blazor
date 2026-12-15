/// <reference types="node" />

/** The running applications, by the name run.mjs gave them, each with its base address (ending in `/`). */
export const apps: Readonly<Record<string, string>> = JSON.parse(process.env.IODINE_CONSUMER_APPS ?? '{}');

/** @returns the address of `path` (no leading slash) in the application `name` */
export function appUrl(name: string, path: string): string {
  const base = apps[name];
  if (base === undefined) {
    throw new Error(`run.mjs did not start the application '${name}'`);
  }
  return new URL(path, base).href;
}

/** A page that renders the showcase's `Gallery`, and the renderer that must run it. */
export interface Surface {
  readonly name: string;
  readonly app: string;
  readonly path: string;
  readonly renderer: 'Server' | 'WebAssembly';
  /** The tag run.mjs's `--quick` run selects. */
  readonly tag?: '@quick';
}

/** Every hosting configuration the package is tested in. */
export const surfaces: readonly Surface[] = [
  { name: 'Server, prerendered', app: 'web', path: 'server', renderer: 'Server', tag: '@quick' },
  { name: 'Server, not prerendered', app: 'web', path: 'server-only', renderer: 'Server' },
  { name: 'WebAssembly, prerendered', app: 'web', path: 'wasm', renderer: 'WebAssembly', tag: '@quick' },
  { name: 'WebAssembly, not prerendered', app: 'web', path: 'wasm-only', renderer: 'WebAssembly' },
  { name: 'Server under a base path', app: 'web-base-path', path: 'server', renderer: 'Server' },
  { name: 'WebAssembly under a base path', app: 'web-base-path', path: 'wasm', renderer: 'WebAssembly' },
  { name: 'standalone WebAssembly', app: 'standalone', path: 'gallery', renderer: 'WebAssembly', tag: '@quick' },
  { name: 'standalone WebAssembly in a subfolder', app: 'standalone-subfolder', path: 'gallery', renderer: 'WebAssembly' },
];
