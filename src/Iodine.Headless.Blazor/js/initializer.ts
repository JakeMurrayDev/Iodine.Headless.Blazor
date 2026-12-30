// The JS initializer, built to wwwroot/Iodine.Headless.Blazor.lib.module.js. Importing `platform` computes the
// flags once per page; the modules share the same chunk, so no module recomputes them. Custom event
// types are registered here as they appear (none yet). It also guards the forms the form module has not attached yet, keeps
// the press made on a popup trigger and the text typed into a field before its module attached, and disposes a closed Server circuit's handles.
import { recordEarlyInputs, recordEarlyPresses } from './early-press';
import { platform } from './platform';
import { disposeCircuitHandles } from './twin';

// FRM-EVT-01, FRM-DOM-01 (the field and form audit's F6): a Form renders `novalidate` from its prerendered and first-render
// markup, and its submissions run through the form module only once that module attaches. Until then the browser would
// submit it natively with no validation (a reload to `?name=…`, or a POST no endpoint expects), so a capture listener on
// the document prevents the submission of a `form[data-iodine-form]` (a Form that runs interactively) that the form module
// has not marked as attached. The user submits again once the page is interactive. Installed once per page.
const guardInstalled = Symbol.for('iodine.form.guard');
const formAttached = Symbol.for('iodine.form.attached');

/** Installs the document's guard against native submissions of Forms the form module has not attached; idempotent. */
export function guardFormSubmissions(doc: Document = document): void {
  const host = doc as Document & { [guardInstalled]?: boolean };
  if (host[guardInstalled]) {
    return;
  }
  host[guardInstalled] = true;
  doc.addEventListener(
    'submit',
    (event) => {
      const form = event.target as (HTMLFormElement & { [formAttached]?: boolean }) | null;
      if (form && form.tagName === 'FORM' && form.hasAttribute('data-iodine-form') && form[formAttached] !== true) {
        event.preventDefault();
      }
    },
    { capture: true },
  );
}

/** The part of Blazor's circuit start options the initializer uses. */
interface CircuitOptionsLike {
  circuitHandlers?: { onCircuitClosed?(): void }[];
}

/**
 * Adds a circuit handler that disposes the library's handles when the page's circuit closes. Blazor calls it when the page
 * leaves the circuit for good: before a resume continues the page in a new circuit, and when Blazor is disposed.
 */
function disposeHandlesWithCircuit(options: CircuitOptionsLike | undefined): void {
  if (options) {
    options.circuitHandlers = [...(options.circuitHandlers ?? []), { onCircuitClosed: disposeCircuitHandles }];
  }
}

interface BlazorLike {
  registerCustomEventType(eventName: string, options: object): void;
}

function registerCustomEventTypes(_blazor: BlazorLike): void {
  // None yet.
}

// What the document listens for before any module attaches.
function watchDocument(): void {
  guardFormSubmissions();
  recordEarlyPresses();
  recordEarlyInputs();
}

/** Blazor Web App hook, called before blazor.web.js starts: the document is watched before any runtime starts. */
export function beforeWebStart(): void {
  watchDocument();
}

/**
 * Hook of the Server runtime, called before it starts its circuit, in a Web App and in a standalone Server host (which
 * then does not call `beforeStart`).
 * @param options The circuit's start options.
 */
export function beforeServerStart(options?: CircuitOptionsLike): void {
  watchDocument();
  disposeHandlesWithCircuit(options);
}

/** Hook for a standalone WebAssembly host that is not a Web App, called before Blazor starts. */
export function beforeStart(): void {
  watchDocument();
}

/**
 * Blazor Web App hook, called after blazor.web.js has started.
 * @param blazor The Blazor object, used to register custom event types.
 */
export function afterWebStarted(blazor: BlazorLike): void {
  watchDocument();
  void platform;
  registerCustomEventTypes(blazor);
}

/**
 * Hook for a standalone Server or WebAssembly host that is not a Web App.
 * @param blazor The Blazor object, used to register custom event types.
 */
export function afterStarted(blazor: BlazorLike): void {
  watchDocument();
  void platform;
  registerCustomEventTypes(blazor);
}
