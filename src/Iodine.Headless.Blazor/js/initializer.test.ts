// L3 (ADR 06 §1): the library's JS initializer in jsdom. The form guard of the field and form audit's F6 (FRM-EVT-01,
// FRM-DOM-01): a Form's native submission is prevented until the form module attaches to it. The circuit handler
// (2026-12-15): a closed Server circuit's handles leave the page before a new circuit starts on it.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasEarlyInput, takeEarlyInput, takeEarlyPress } from './early-press';
import { attach } from './form';
import * as initializer from './initializer';
import { beforeServerStart, guardFormSubmissions } from './initializer';
import { attach as attachInteractions, getSession } from './interactions';
import { attach as attachPortal } from './portal';
import { attach as attachScrollLock, scrollLockCount } from './scroll-lock';
import { createFakeTwin } from './test-support/fake-twin';
import { disposeWithCircuit, type DotNetTwin, type TwinHandle } from './twin';

const handles: TwinHandle[] = [];
const recorderInstalled = Symbol.for('iodine.earlyPress.recorder');

afterEach(() => {
  for (const handle of handles.splice(0)) {
    handle.dispose();
  }
  document.body.innerHTML = '';
});

/** Submits the form and returns whether the submission reached the end of its dispatch with its default prevented. */
function submit(form: HTMLFormElement): boolean {
  let prevented = false;
  const record = (event: Event) => {
    prevented = event.defaultPrevented;
    event.preventDefault();
  };
  window.addEventListener('submit', record);
  form.requestSubmit();
  window.removeEventListener('submit', record);
  return prevented;
}

describe('form guard', () => {
  it('prevents the native submission of a Form the form module has not attached, and of no other form', () => {
    guardFormSubmissions();
    guardFormSubmissions();
    document.body.innerHTML = '<form id="iodine" data-iodine-form novalidate></form><form id="plain"></form>';

    expect(submit(document.querySelector<HTMLFormElement>('#iodine')!)).toBe(true);
    expect(submit(document.querySelector<HTMLFormElement>('#plain')!)).toBe(false);
  });

  it('lets the form module handle a Form once it attaches, and guards it again after the handle is disposed', () => {
    guardFormSubmissions();
    document.body.innerHTML = '<form id="iodine" data-iodine-form novalidate></form>';
    const form = document.querySelector<HTMLFormElement>('#iodine')!;
    const twin: DotNetTwin = {
      invokeMethod<T>(): T {
        throw new Error('The current dispatcher does not support synchronous calls from JS to .NET.');
      },
      invokeMethodAsync<T>(): Promise<T> {
        return Promise.resolve(JSON.stringify({ verdict: 'handled' }) as T);
      },
    };
    const handle = attach(form, JSON.stringify({ submit: { token: 'guard-token' } }), twin);
    handles.push(handle);
    const reported: Event[] = [];
    form.addEventListener('submit', (event) => reported.push(event));

    form.requestSubmit();
    handle.dispose();
    handles.splice(0);

    expect(reported).toHaveLength(1);
    expect(submit(form)).toBe(true);
  });
});

describe('the press recorder', () => {
  // A standalone Server host calls `beforeServerStart` and no other hook before its page shows.
  it.each(['beforeWebStart', 'beforeServerStart', 'beforeStart'] as const)('port: %s keeps the press made on a trigger before its module', async (hook) => {
    document.body.innerHTML = '<button data-base-ui-click-trigger></button>';
    const trigger = document.querySelector('button')!;
    vi.resetModules();
    const fresh = await import('./initializer');
    const add = vi.spyOn(document, 'addEventListener');
    // The recorder is installed once per document, and an earlier test of this file installed it.
    const marks = document as unknown as Record<symbol, boolean | undefined>;
    const installed = marks[recorderInstalled];
    marks[recorderInstalled] = undefined;
    try {
      fresh[hook]();
      expect(add.mock.calls.map(([type]) => type)).toContain('click');
      trigger.click();
      expect(takeEarlyPress(trigger)?.type).toBe('click');
    } finally {
      for (const [type, listener, options] of add.mock.calls) {
        document.removeEventListener(type, listener as EventListener, options);
      }
      add.mockRestore();
      marks[recorderInstalled] = installed;
    }
  });
});

describe('the input recorder', () => {
  // ADR 04 Amendments 2026-12-25, "a Combobox's keys before its script".
  it.each(['beforeWebStart', 'beforeServerStart', 'beforeStart'] as const)('port: %s keeps the last text typed into a field before its module', async (hook) => {
    document.body.innerHTML = '<input>';
    const field = document.querySelector('input')!;
    vi.resetModules();
    const fresh = await import('./initializer');
    const add = vi.spyOn(document, 'addEventListener');
    const host = globalThis as unknown as Record<symbol, unknown>;
    const recorder = Symbol.for('iodine.earlyInputs');
    const installed = host[recorder];
    host[recorder] = undefined;
    try {
      fresh[hook]();
      field.dispatchEvent(new InputEvent('input', { bubbles: true, data: 'a' }));
      field.dispatchEvent(new InputEvent('input', { bubbles: true, data: 'b' }));
      expect(hasEarlyInput(field)).toBe(true);
      expect((takeEarlyInput(field) as InputEvent).data).toBe('b');
      expect([hasEarlyInput(field), takeEarlyInput(field)]).toEqual([false, null]);
    } finally {
      for (const [type, listener, options] of add.mock.calls) {
        document.removeEventListener(type, listener as EventListener, options);
      }
      add.mockRestore();
      host[recorder] = installed;
    }
  });
});

describe('a closed circuit', () => {
  /** Runs the hook as Blazor does and returns what Blazor calls when the circuit closes. */
  function closeCircuitWith(options: { circuitHandlers?: { onCircuitClosed?(): void }[] }): () => void {
    beforeServerStart(options);
    return () => {
      for (const handler of options.circuitHandlers ?? []) {
        handler.onCircuitClosed?.();
      }
    };
  }

  function wrapper(id: string): HTMLElement {
    const created = document.createElement('div');
    created.innerHTML = `<div id="${id}" data-base-ui-portal></div>`;
    document.body.append(created);
    return created;
  }

  it("port: its portal, scroll lock and popup session leave the page, and a WebAssembly runtime's stay", () => {
    const server = createFakeTwin().twin;
    const webAssembly = createFakeTwin({ synchronous: true }).twin;
    const home = wrapper('server-portal');
    wrapper('wasm-portal');
    attachPortal('server-portal', '{}', server);
    handles.push(attachPortal('wasm-portal', '{}', webAssembly));
    attachScrollLock(document.body, JSON.stringify({ enabled: true }), server);
    attachInteractions(null, JSON.stringify({ sessionToken: 'base-ui-1', session: { open: true } }), server);
    handles.push(attachInteractions(null, JSON.stringify({ sessionToken: 'base-ui-w-1', session: { open: true } }), webAssembly));
    const close = closeCircuitWith({});
    expect(document.querySelector('#server-portal')!.parentElement).toBe(document.body);
    expect(scrollLockCount()).toBe(1);
    expect(getSession('base-ui-1')).toBeTruthy();

    close();

    expect(document.querySelector('#server-portal')!.parentElement).toBe(home);
    expect(document.querySelector('#wasm-portal')!.parentElement).toBe(document.body);
    expect(scrollLockCount()).toBe(0);
    expect(getSession('base-ui-1')).toBeFalsy();
    expect(getSession('base-ui-w-1')).toBeTruthy();
  });

  it("port: the app's own circuit handlers still run, and a disposal that throws stops no other", () => {
    const reported = vi.fn();
    vi.stubGlobal('reportError', reported);
    const server = createFakeTwin().twin;
    const order: string[] = [];
    disposeWithCircuit(server, {
      dispose() {
        throw new Error('the first handle');
      },
    });
    const second = disposeWithCircuit(server, { dispose: () => void order.push('second handle') });
    const close = closeCircuitWith({ circuitHandlers: [{ onCircuitClosed: () => void order.push('the app') }] });

    close();
    close();
    second.dispose();

    expect(order).toEqual(['the app', 'second handle', 'the app']);
    expect(reported).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});

describe('the Release bundle', () => {
  // The scenario suite, 2026-12-15: build.mjs trims an entry to a list of exports, and a hook the list misses is in every
  // Debug page and in no package, where Blazor then never calls it.
  it('port: keeps every hook Blazor looks for', { tags: ['coverage'] }, () => {
    const outdir = mkdtempSync(join(tmpdir(), 'iodine-initializer-'));
    try {
      const root = join(import.meta.dirname, '..');
      execFileSync(process.execPath, [join(root, 'js/build.mjs'), '--root', root, '--outdir', outdir, '--configuration', 'Release', '--entry', 'js/initializer.ts=initializer']);
      const bundle = readFileSync(join(outdir, 'initializer.js'), 'utf8');
      const exported = /export\s*\{([^}]*)\}/.exec(bundle)![1]!.split(',').map((name) => name.trim().split(' as ').at(-1));
      const hooks = Object.keys(initializer).filter((name) => /^(before|after)[A-Z]/.test(name));
      expect(exported.sort()).toEqual(hooks.sort());
    } finally {
      rmSync(outdir, { recursive: true, force: true });
    }
  });
});
