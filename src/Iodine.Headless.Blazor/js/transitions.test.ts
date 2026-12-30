// L3 (ADR 06 §1): the `transitions` module in jsdom against a fake twin. Titles are Base UI's where a Base UI test
// observes the module in isolation (useAnimationsFinished.test.tsx, useTransitionStatus.test.tsx); the port's own
// titles cover the synchronous animations-disabled path (TRN-ANI-15, TRN-EDGE-01/02), the rows Base UI tests only
// through components, the until-found write, the reveal and the handle's idempotent attach and dispose.
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ENDING_STYLE,
  REVEAL_POINT,
  STARTING_STYLE,
  attach,
  createAnimationsWatcher,
  createTransitionMachine,
  evaluateTransition,
  forceEnding,
  getFiniteAnimations,
  requestFrame,
  resetFrameScheduler,
  type TransitionStatusLiteral,
  type TransitionsOptions,
  type TransitionsTwinHandle,
  holdExit,
  retainExit,
} from './transitions';
import { styleWriter } from './dom';
import type { TwinHandle } from './twin';
import { createFakeTwin, type FakeTwin } from './test-support/fake-twin';

// --- harness -----------------------------------------------------------------------------------------------------

let frames: FrameRequestCallback[] = [];
const handles: TwinHandle[] = [];

beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.push(callback);
    return frames.length;
  });
  globalThis.BASE_UI_ANIMATIONS_DISABLED = true;
});

afterEach(() => {
  for (const handle of handles.splice(0)) {
    handle.dispose();
  }
  resetFrameScheduler();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  globalThis.BASE_UI_ANIMATIONS_DISABLED = true;
});

/** Runs the native frame requests made so far (the scheduler's tick), as the browser's next frame would. */
function runFrame(): void {
  const pending = frames;
  frames = [];
  for (const callback of pending) {
    callback(0);
  }
}

/** Lets every queued microtask and the 0 ms timers run. */
function flushTasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function createAnimation(iterations = 1, duration = 1) {
  let resolveFinished!: () => void;
  let rejectFinished!: () => void;
  const finished = new Promise<void>((resolve, reject) => {
    resolveFinished = resolve;
    rejectFinished = reject;
  });
  // A canceled animation's rejection is handled by the watcher; keep vitest from reporting it when a test drops it.
  finished.catch(() => {});

  return {
    animation: {
      finished,
      effect: { getTiming: () => ({ duration, iterations }) },
      pending: false,
      playState: 'running',
    } as unknown as Animation,
    finish: resolveFinished,
    cancel: rejectFinished,
  };
}

function createElement(getAnimations?: () => Animation[]): HTMLElement {
  const element = document.createElement('div');
  if (getAnimations) {
    element.getAnimations = getAnimations;
  }
  document.body.append(element);
  return element;
}

const defaults: TransitionsOptions = {
  open: false,
  mounted: false,
  status: null,
  enableIdleState: false,
  deferEndingState: false,
  keepMounted: false,
  hiddenUntilFound: false,
  hiddenWhenUnmounted: false,
  suppressEndingStyle: false,
  reportOpenComplete: false,
  revealOnBeforeMatch: false,
  unmountRequests: 0,
  externalExit: false,
  openSelector: null,
};

function attachTo(element: HTMLElement, fake: FakeTwin, options: Partial<TransitionsOptions> = {}): TwinHandle {
  const handle = attach(element, JSON.stringify({ ...defaults, ...options }), fake.twin);
  handles.push(handle);
  return handle;
}

function update(handle: TwinHandle, options: Partial<TransitionsOptions>): void {
  handle.update(JSON.stringify({ ...defaults, ...options }));
}

// --- the watcher -------------------------------------------------------------------------------------------------

describe('useAnimationsFinished', () => {
  beforeEach(() => {
    globalThis.BASE_UI_ANIMATIONS_DISABLED = false;
  });

  it.each(['finish', 'cancel'] as const)('ignores infinite animations when a finite animation completes via %s', async (completion) => {
    const finite = createAnimation();
    const infinite = createAnimation(Infinity);
    const onFinished = vi.fn();
    let animations = [finite.animation, infinite.animation];
    const getAnimations = vi.fn(() => animations);

    createAnimationsWatcher(createElement(getAnimations)).run(onFinished);
    runFrame();
    expect(getAnimations).toHaveBeenCalled();
    expect(onFinished).not.toHaveBeenCalled();

    animations = [infinite.animation];
    finite[completion]();
    await flushTasks();

    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['iteration count', Infinity, 1],
    ['duration', 1, Infinity],
  ] as const)('finishes when the element only has an animation with an infinite %s', async (_timing, iterations, duration) => {
    const infinite = createAnimation(iterations, duration);
    const onFinished = vi.fn();

    createAnimationsWatcher(createElement(() => [infinite.animation])).run(onFinished);
    runFrame();
    await flushTasks();

    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it('waits for a replacement animation after an animation is canceled', async () => {
    const initialAnimation = createAnimation();
    const replacementAnimation = createAnimation();
    const infiniteAnimation = createAnimation(Infinity);
    const onFinished = vi.fn();
    let animations: Animation[] = [initialAnimation.animation, infiniteAnimation.animation];
    let getAnimationsCallCount = 0;

    createAnimationsWatcher(
      createElement(() => {
        getAnimationsCallCount += 1;
        return animations;
      }),
    ).run(onFinished);
    runFrame();
    expect(getAnimationsCallCount).toBeGreaterThan(0);

    animations = [replacementAnimation.animation, infiniteAnimation.animation];
    initialAnimation.cancel();
    await flushTasks();
    expect(onFinished).not.toHaveBeenCalled();

    animations = [];
    replacementAnimation.finish();
    await flushTasks();
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it('finishes when a canceled animation has no replacement', async () => {
    const initialAnimation = createAnimation();
    const onFinished = vi.fn();
    let animations: Animation[] = [initialAnimation.animation];
    let getAnimationsCallCount = 0;

    createAnimationsWatcher(
      createElement(() => {
        getAnimationsCallCount += 1;
        return animations;
      }),
    ).run(onFinished);
    runFrame();
    expect(getAnimationsCallCount).toBeGreaterThan(0);

    animations = [];
    initialAnimation.cancel();
    await flushTasks();

    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it('batches opted-in callbacks that finish in the same microtask into a single commit', async () => {
    const first = createAnimation();
    const second = createAnimation();
    const queueMicrotask = globalThis.queueMicrotask;
    let flushing = false;
    const flushes = vi.spyOn(globalThis, 'queueMicrotask').mockImplementation((task) =>
      queueMicrotask(() => {
        flushing = true;
        try {
          task();
        } finally {
          flushing = false;
        }
      }),
    );
    const ranInFlush: boolean[] = [];

    createAnimationsWatcher(createElement(() => [first.animation]), false, true).run(() => ranInFlush.push(flushing));
    createAnimationsWatcher(createElement(() => [second.animation]), false, true).run(() => ranInFlush.push(flushing));
    runFrame();

    first.finish();
    second.finish();
    await flushTasks();

    expect(ranInFlush).toEqual([true, true]);
    expect(flushes).toHaveBeenCalledTimes(1);
  });

  it('skips a callback whose signal aborts while the batch is flushing', async () => {
    const first = createAnimation();
    const second = createAnimation();
    const secondController = new AbortController();
    const onFirstFinished = vi.fn(() => secondController.abort());
    const onSecondFinished = vi.fn();

    createAnimationsWatcher(createElement(() => [first.animation]), false, true).run(onFirstFinished);
    createAnimationsWatcher(createElement(() => [second.animation]), false, true).run(onSecondFinished, secondController.signal);
    runFrame();

    first.finish();
    second.finish();
    await flushTasks();

    expect(onFirstFinished).toHaveBeenCalledTimes(1);
    expect(onSecondFinished).not.toHaveBeenCalled();
  });

  it('commits each callback separately by default so later callbacks observe earlier updates', async () => {
    const first = createAnimation();
    const second = createAnimation();
    const onSecondUnmount = vi.fn();

    // Mirrors the completion watcher: each wait is aborted when its popup's open state flips, and the completion
    // re-reads the latest open state. The first popup's close completion reopens the second.
    function popup(animation: Animation, onCloseComplete: () => void) {
      const state = { open: false, controller: new AbortController() };
      const watcher = createAnimationsWatcher(createElement(() => [animation]));
      const arm = () => watcher.run(() => !state.open && onCloseComplete(), state.controller.signal);
      arm();
      return {
        reopen() {
          state.open = true;
          state.controller.abort();
          state.controller = new AbortController();
          arm();
        },
      };
    }

    let second$: { reopen(): void } | undefined;
    popup(first.animation, () => second$?.reopen());
    second$ = popup(second.animation, onSecondUnmount);
    runFrame();

    first.finish();
    second.finish();
    await flushTasks();

    expect(onSecondUnmount).not.toHaveBeenCalled();
  });

  it('inspects the animations on the next frame after the wait is armed', () => {
    const getAnimations = vi.fn((): Animation[] => []);

    createAnimationsWatcher(createElement(getAnimations)).run(() => {});
    expect(getAnimations).not.toHaveBeenCalled();

    runFrame();
    expect(getAnimations).toHaveBeenCalledTimes(1);
  });

  it('waits for data-starting-style to be removed before the first inspection, and its abort disconnects the observer', async () => {
    const getAnimations = vi.fn((): Animation[] => []);
    const element = createElement(getAnimations);
    element.setAttribute(STARTING_STYLE, '');
    const onFinished = vi.fn();

    createAnimationsWatcher(element, true).run(onFinished);
    runFrame();
    await flushTasks();
    expect(getAnimations).not.toHaveBeenCalled();

    element.removeAttribute(STARTING_STYLE);
    await flushTasks();
    expect(getAnimations).toHaveBeenCalledTimes(1);
    expect(onFinished).toHaveBeenCalledTimes(1);

    const aborted = createElement(getAnimations);
    aborted.setAttribute(STARTING_STYLE, '');
    const controller = new AbortController();
    const onAborted = vi.fn();
    createAnimationsWatcher(aborted, true).run(onAborted, controller.signal);
    controller.abort();
    aborted.removeAttribute(STARTING_STYLE);
    await flushTasks();
    expect(getAnimations).toHaveBeenCalledTimes(1);
    expect(onAborted).not.toHaveBeenCalled();
  });

  it('inspects on the next frame when waiting for a starting style that is not there', async () => {
    const getAnimations = vi.fn((): Animation[] => []);
    const onFinished = vi.fn();

    createAnimationsWatcher(createElement(getAnimations), true).run(onFinished);
    expect(getAnimations).not.toHaveBeenCalled();

    runFrame();
    await flushTasks();
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it('a new wait cancels a pending frame-deferred inspection', async () => {
    const watcher = createAnimationsWatcher(createElement(() => []));
    const first = vi.fn();
    const second = vi.fn();
    const third = vi.fn();
    const fourth = vi.fn();

    watcher.run(first);
    watcher.run(second);
    runFrame();
    await flushTasks();

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);

    // Also when the new wait completes at once and requests no frame.
    watcher.run(third);
    globalThis.BASE_UI_ANIMATIONS_DISABLED = true;
    watcher.run(fourth);
    runFrame();
    await flushTasks();

    expect(third).not.toHaveBeenCalled();
    expect(fourth).toHaveBeenCalledTimes(1);
  });

  // Issue 218 (MNU-ANI-13's indicator on WebAssembly; option (a), settled by the orchestrator 2026-11-11): in a real browser
  // the exit's first inspection can read no animation about a millisecond after the ending style was written, although
  // the computed style already declares it; completing then drops the animation before its first tick. Base UI's
  // useAnimationsFinished reads once; the port reads once more on the next frame, and only in that case.
  it('port: an exit whose first inspection finds no animation while its style declares one inspects again on the next frame', async () => {
    // No declared motion: the first inspection completes, as Base UI's.
    const plain = vi.fn();
    createAnimationsWatcher(createElement(() => [])).run(plain);
    runFrame();
    await flushTasks();
    expect(plain).toHaveBeenCalledTimes(1);

    for (const declare of [
      (element: HTMLElement) => {
        element.style.animationName = 'fade-out';
        element.style.animationDuration = '1ms';
      },
      (element: HTMLElement) => {
        element.style.transitionProperty = 'opacity';
        element.style.transitionDuration = '250ms';
      },
    ]) {
      const exit = createAnimation();
      const onFinished = vi.fn();
      let animations: Animation[] = [];
      const element = createElement(() => animations);
      declare(element);

      createAnimationsWatcher(element).run(onFinished);
      runFrame();
      await flushTasks();
      expect(onFinished).not.toHaveBeenCalled();

      animations = [exit.animation];
      runFrame();
      await flushTasks();
      expect(onFinished).not.toHaveBeenCalled();

      exit.finish();
      await flushTasks();
      expect(onFinished).toHaveBeenCalledTimes(1);
    }
  });

  it('never runs the callback when the element is missing', async () => {
    const onFinished = vi.fn();

    createAnimationsWatcher(null).run(onFinished);
    createAnimationsWatcher(() => null).run(onFinished);
    runFrame();
    await flushTasks();

    expect(onFinished).not.toHaveBeenCalled();
    expect(frames).toHaveLength(0);
  });

  it('an aborted wait does not run its callback or restart after a canceled animation', async () => {
    const initial = createAnimation();
    const replacement = createAnimation();
    let animations = [initial.animation];
    const getAnimations = vi.fn(() => animations);
    const controller = new AbortController();
    const onFinished = vi.fn();

    createAnimationsWatcher(createElement(getAnimations)).run(onFinished, controller.signal);
    runFrame();
    const inspections = getAnimations.mock.calls.length;

    controller.abort();
    animations = [replacement.animation];
    initial.cancel();
    replacement.finish();
    await flushTasks();

    expect(getAnimations).toHaveBeenCalledTimes(inspections);
    expect(onFinished).not.toHaveBeenCalled();
  });

  it('filters out infinite animations', () => {
    const finite = createAnimation();
    const loop = createAnimation(Infinity);
    const spinner = createAnimation(1, Infinity);
    const element = createElement(() => [finite.animation, loop.animation, spinner.animation]);

    expect(getFiniteAnimations(element)).toEqual([finite.animation]);
  });
});

describe('the synchronous path', () => {
  it('runs the callback synchronously, with no frame and no microtask, when animations are disabled', () => {
    globalThis.BASE_UI_ANIMATIONS_DISABLED = true;
    const getAnimations = vi.fn((): Animation[] => []);
    const onFinished = vi.fn();

    createAnimationsWatcher(createElement(getAnimations), true).run(onFinished);

    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(getAnimations).not.toHaveBeenCalled();
    expect(frames).toHaveLength(0);
  });

  it('runs the callback synchronously when the element has no getAnimations', () => {
    globalThis.BASE_UI_ANIMATIONS_DISABLED = false;
    const element = createElement();
    Object.defineProperty(element, 'getAnimations', { value: undefined });
    const onFinished = vi.fn();

    createAnimationsWatcher(element).run(onFinished);

    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(frames).toHaveLength(0);
  });

  it('reads the animations-disabled switch at each wait', () => {
    const element = createElement(() => []);
    const watcher = createAnimationsWatcher(element);
    const onFinished = vi.fn();

    globalThis.BASE_UI_ANIMATIONS_DISABLED = false;
    watcher.run(onFinished);
    expect(onFinished).not.toHaveBeenCalled();

    globalThis.BASE_UI_ANIMATIONS_DISABLED = true;
    watcher.run(onFinished);
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it('completes a close in the closing pass, so data-ending-style is present for one commit only', () => {
    const fake = createFakeTwin();
    const element = createElement();
    const handle = attachTo(element, fake, { open: true, mounted: true, keepMounted: true, hiddenWhenUnmounted: true, openRevision: 1 });
    const seen: boolean[] = [];
    new MutationObserver(() => seen.push(element.hasAttribute(ENDING_STYLE))).observe(element, { attributes: true });

    update(handle, { open: false, keepMounted: true, hiddenWhenUnmounted: true, openRevision: 2 });

    expect(element.hasAttribute(ENDING_STYLE)).toBe(false);
    expect(element.hasAttribute('hidden')).toBe(true);
    expect(fake.reports.map((r) => r.method)).toEqual(['OnStatusChange', 'OnTransitionComplete']);
    expect(fake.reported('OnStatusChange')).toEqual([{ status: 'ending', mounted: true }]);
    expect(fake.reported('OnTransitionComplete')).toEqual([{ open: false, revision: 2 }]);
  });
});

// --- the machine -------------------------------------------------------------------------------------------------

describe('useTransitionStatus', () => {
  const machine = (open: boolean, enableIdleState = false, deferEndingState = false) =>
    createTransitionMachine(
      { open, mounted: open, status: open && enableIdleState ? 'idle' : undefined },
      { enableIdleState, deferEndingState },
      () => {},
    );

  it('does not request a frame for an element that mounts already open', () => {
    const status = machine(true);

    expect(status.status).toBe(undefined);
    expect(frames).toHaveLength(0);
  });

  it('clears the starting status on the next frame after opening', () => {
    const status = machine(false);

    status.setOpen(true);
    expect(status.status).toBe('starting');
    expect(frames).toHaveLength(1);

    runFrame();
    expect(status.status).toBe(undefined);
  });

  it('clears a stale ending status when reopened before the exit settles', () => {
    const status = machine(true);
    status.setOpen(false);
    expect(status.status).toBe('ending');

    status.setOpen(true);
    expect(frames).toHaveLength(1);

    runFrame();
    expect(status.status).toBe(undefined);
  });

  it('two machines that open in the same task clear their starting status in the same frame', () => {
    const first = machine(false);
    const second = machine(false);

    first.setOpen(true);
    second.setOpen(true);
    expect(frames).toHaveLength(1);

    runFrame();
    expect([first.status, second.status]).toEqual([undefined, undefined]);
  });

  it('cancels the pending clearing frame when it closes during the starting phase', () => {
    const status = machine(false);
    status.setOpen(true);

    status.setOpen(false);
    expect(status.status).toBe('ending');

    runFrame();
    expect(status.status).toBe('ending');
  });

  it('clears the status when the mounted flag is cleared during the ending phase', () => {
    const status = machine(true);
    status.setOpen(false);

    status.setMounted(false);

    expect(status.status).toBe(undefined);
    expect(status.mounted).toBe(false);
  });

  it('with the idle state, settles from starting to idle on the next frame', () => {
    const status = machine(false, true);
    status.setOpen(true);
    expect(status.status).toBe('starting');

    runFrame();
    expect(status.status).toBe('idle');
  });

  it('with the idle state, a reopen during the exit passes through starting before it settles', () => {
    const status = machine(true, true);
    status.setOpen(false);
    expect(status.status).toBe('ending');

    status.setOpen(true);
    expect(status.status).toBe('starting');

    runFrame();
    expect(status.status).toBe('idle');
  });

  it('with a deferred ending, applies ending on the next frame and drops it when reopened first', () => {
    const status = machine(true, true, true);
    status.setOpen(false);
    expect(status.status).toBe('idle');

    runFrame();
    expect(status.status).toBe('ending');

    const reopened = machine(true, true, true);
    reopened.setOpen(false);
    reopened.setOpen(true);
    runFrame();
    expect(reopened.status).toBe('idle');
  });

  it('with the idle state, an element that mounts open requests one frame that only rewrites idle', () => {
    const changes: unknown[] = [];
    const status = createTransitionMachine({ open: true, mounted: true, status: 'idle' }, { enableIdleState: true, deferEndingState: false }, (state) =>
      changes.push(state.status),
    );

    expect(frames).toHaveLength(1);
    runFrame();

    expect(status.status).toBe('idle');
    expect(changes).toEqual([]);
  });
});

describe('the evaluation step', () => {
  interface EvaluationCase {
    name: string;
    open: boolean;
    mounted: boolean;
    status: TransitionStatusLiteral;
    deferEndingState: boolean;
    expected: { mounted: boolean; status: TransitionStatusLiteral };
  }

  // The table the L1 test of the C# rules reads too: the evaluation step exists in both languages. (jsdom's `URL`
  // does not resolve file URLs, so the path is joined from the module's own path.)
  const casesPath = join(dirname(fileURLToPath(import.meta.url)), 'test-support', 'transition-evaluation.cases.json');
  const { cases } = JSON.parse(readFileSync(casesPath, 'utf8')) as {
    cases: EvaluationCase[];
  };

  it.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const result = evaluateTransition({ open: c.open, mounted: c.mounted, status: c.status ?? undefined }, c.deferEndingState);

    expect({ mounted: result.mounted, status: result.status ?? null }).toEqual(c.expected);
  });
});

// --- the twin-facing entry ---------------------------------------------------------------------------------------

describe('attach', () => {
  it('writes data-starting-style when it opens and removes it on the next frame, reporting each change once', () => {
    const fake = createFakeTwin();
    const element = createElement();
    const handle = attachTo(element, fake, { keepMounted: true, hiddenWhenUnmounted: true });

    update(handle, { open: true, keepMounted: true, hiddenWhenUnmounted: true });
    expect(element.hasAttribute(STARTING_STYLE)).toBe(true);
    expect(frames).toHaveLength(1);

    update(handle, { open: true, keepMounted: true, hiddenWhenUnmounted: true });
    runFrame();

    expect(element.hasAttribute(STARTING_STYLE)).toBe(false);
    expect(fake.reported('OnStatusChange')).toEqual([
      { status: 'starting', mounted: true },
      { status: null, mounted: true },
    ]);
  });

  it('starts from the status C# rendered and clears it on the next frame', () => {
    const fake = createFakeTwin();
    const element = createElement();
    element.setAttribute(STARTING_STYLE, '');

    attachTo(element, fake, { open: true, mounted: true, status: 'starting' });
    expect(fake.reports).toEqual([]);

    runFrame();
    expect(element.hasAttribute(STARTING_STYLE)).toBe(false);
    expect(fake.reported('OnStatusChange')).toEqual([{ status: null, mounted: true }]);
  });

  // The C# render and the attach can land before the frame that first styles the element (Server on a fast circuit):
  // the element's style is computed with the starting style before the clearing frame, so a transition runs from it.
  it('computes the style of an element that shows data-starting-style before the frame that clears it', () => {
    const fake = createFakeTwin();
    const rendered = createElement();
    rendered.setAttribute(STARTING_STYLE, '');
    const opened = createElement();
    const computed = vi.spyOn(window, 'getComputedStyle');

    try {
      attachTo(rendered, fake, { open: true, mounted: true, status: 'starting' });
      const handle = attachTo(opened, fake, { keepMounted: true });
      update(handle, { open: true, keepMounted: true });

      expect(computed.mock.calls.map(([element]) => element)).toEqual([rendered, opened]);
      expect(frames).toHaveLength(1);
    } finally {
      computed.mockRestore();
    }
  });

  // A kept-mounted element the module hid at its exit end is shown again in the opening pass: the style computed with
  // the starting style must be the shown element's, or a transition from `display: none` never runs (found by track 6
  // at PR 137's re-merge, Popover's "starts each opening once when the popup is kept mounted" on Server).
  it('computes the starting style of a kept-mounted element after showing it again', () => {
    const fake = createFakeTwin();
    const element = createElement();
    const handle = attachTo(element, fake, { open: true, mounted: true, keepMounted: true, hiddenWhenUnmounted: true });
    update(handle, { open: false, keepMounted: true, hiddenWhenUnmounted: true });
    expect(element.hasAttribute('hidden')).toBe(true);
    const original = window.getComputedStyle.bind(window);
    const hiddenWhenComputed: boolean[] = [];
    const computed = vi.spyOn(window, 'getComputedStyle').mockImplementation((target, pseudo) => {
      hiddenWhenComputed.push((target as Element).hasAttribute('hidden'));
      return original(target, pseudo);
    });

    try {
      update(handle, { open: true, keepMounted: true, hiddenWhenUnmounted: true });

      expect(element.hasAttribute(STARTING_STYLE)).toBe(true);
      expect(hiddenWhenComputed).toEqual([false]);
    } finally {
      computed.mockRestore();
    }
  });

  it('does not request a frame or write a transition attribute for an element attached open', () => {
    const fake = createFakeTwin();
    const element = createElement();

    attachTo(element, fake, { open: true, mounted: true });

    expect(frames).toHaveLength(0);
    expect(element.hasAttribute(STARTING_STYLE)).toBe(false);
    expect(element.hasAttribute(ENDING_STYLE)).toBe(false);
    expect(fake.reports).toEqual([]);
  });

  it('writes data-ending-style in the closing pass, and one frame later with a deferred ending', () => {
    globalThis.BASE_UI_ANIMATIONS_DISABLED = false;
    const fake = createFakeTwin();
    const immediate = createElement(() => []);
    const handle = attachTo(immediate, fake, { open: true, mounted: true });
    update(handle, { open: false });
    expect(immediate.hasAttribute(ENDING_STYLE)).toBe(true);

    const deferredFake = createFakeTwin();
    const deferred = createElement(() => []);
    const deferredHandle = attachTo(deferred, deferredFake, { open: true, mounted: true, status: 'idle', enableIdleState: true, deferEndingState: true });
    update(deferredHandle, { open: false, enableIdleState: true, deferEndingState: true });
    expect(deferred.hasAttribute(ENDING_STYLE)).toBe(false);

    runFrame();
    expect(deferred.hasAttribute(ENDING_STYLE)).toBe(true);
    expect(deferredFake.reported('OnStatusChange')).toEqual([{ status: 'ending', mounted: true }]);
  });

  it('waits for the exit animations, then hides the element and reports the completion once', async () => {
    globalThis.BASE_UI_ANIMATIONS_DISABLED = false;
    const exit = createAnimation();
    const fake = createFakeTwin();
    const element = createElement(() => [exit.animation]);
    const handle = attachTo(element, fake, { open: true, mounted: true, keepMounted: true, hiddenWhenUnmounted: true, openRevision: 1 });

    update(handle, { open: false, keepMounted: true, hiddenWhenUnmounted: true, openRevision: 2 });
    runFrame();
    await flushTasks();
    expect(element.hasAttribute(ENDING_STYLE)).toBe(true);
    expect(fake.reported('OnTransitionComplete')).toEqual([]);

    exit.finish();
    await flushTasks();

    expect(element.hasAttribute(ENDING_STYLE)).toBe(false);
    expect(element.getAttribute('hidden')).toBe('');
    expect(fake.reported('OnTransitionComplete')).toEqual([{ open: false, revision: 2 }]);
    expect(fake.reported('OnStatusChange')).toEqual([{ status: 'ending', mounted: true }]);
  });

  it('a reopen before the exit finishes aborts the close completion', async () => {
    globalThis.BASE_UI_ANIMATIONS_DISABLED = false;
    const exit = createAnimation();
    const fake = createFakeTwin();
    const element = createElement(() => [exit.animation]);
    const handle = attachTo(element, fake, { open: true, mounted: true });

    update(handle, { open: false });
    runFrame();
    update(handle, { open: true });
    exit.finish();
    await flushTasks();
    runFrame();

    expect(fake.reported('OnTransitionComplete')).toEqual([]);
    expect(element.hasAttribute('hidden')).toBe(false);
    expect(element.hasAttribute(ENDING_STYLE)).toBe(false);
  });

  it('a reopen aborts the close wait, so an earlier exit that finishes later does not end the next close', async () => {
    globalThis.BASE_UI_ANIMATIONS_DISABLED = false;
    const firstExit = createAnimation();
    const secondExit = createAnimation();
    let animations = [firstExit.animation];
    const fake = createFakeTwin();
    const element = createElement(() => animations);
    const handle = attachTo(element, fake, { open: true, mounted: true, openRevision: 1 });

    update(handle, { open: false, openRevision: 2 });
    runFrame();
    update(handle, { open: true, openRevision: 3 });
    animations = [secondExit.animation];
    update(handle, { open: false, openRevision: 4 });
    runFrame();

    firstExit.finish();
    await flushTasks();
    expect(fake.reported('OnTransitionComplete')).toEqual([]);

    secondExit.finish();
    await flushTasks();
    expect(fake.reported('OnTransitionComplete')).toEqual([{ open: false, revision: 4 }]);
  });

  it('removes the hidden it wrote at exit end when the element opens again', () => {
    const fake = createFakeTwin();
    const element = createElement();
    const handle = attachTo(element, fake, { open: true, mounted: true });

    update(handle, { open: false });
    expect(element.getAttribute('hidden')).toBe('');

    update(handle, { open: true });
    expect(element.hasAttribute('hidden')).toBe(false);
    expect(element.hasAttribute(STARTING_STYLE)).toBe(true);
  });

  it('does not hide an indicator-style kept element and never writes data-ending-style when the ending style is suppressed', async () => {
    globalThis.BASE_UI_ANIMATIONS_DISABLED = false;
    const exit = createAnimation();
    const fake = createFakeTwin();
    const element = createElement(() => [exit.animation]);
    const handle = attachTo(element, fake, { open: true, mounted: true, keepMounted: true, suppressEndingStyle: true, openRevision: 1 });

    update(handle, { open: false, keepMounted: true, suppressEndingStyle: true, openRevision: 2 });
    runFrame();
    expect(element.hasAttribute(ENDING_STYLE)).toBe(false);

    exit.finish();
    await flushTasks();

    expect(element.hasAttribute('hidden')).toBe(false);
    expect(fake.reported('OnStatusChange')).toEqual([]);
    expect(fake.reported('OnTransitionComplete')).toEqual([{ open: false, revision: 2 }]);
  });

  it('never inspects the animations of an open element unless the open completion is asked for', async () => {
    globalThis.BASE_UI_ANIMATIONS_DISABLED = false;
    const getAnimations = vi.fn((): Animation[] => []);
    const fake = createFakeTwin();
    const handle = attachTo(createElement(getAnimations), fake);

    update(handle, { open: true });
    runFrame();
    await flushTasks();

    expect(getAnimations).not.toHaveBeenCalled();
    expect(fake.reported('OnTransitionComplete')).toEqual([]);
  });

  it('reports the open completion once the enter animations finish, when asked', async () => {
    globalThis.BASE_UI_ANIMATIONS_DISABLED = false;
    const enter = createAnimation();
    const fake = createFakeTwin();
    const element = createElement(() => [enter.animation]);
    const handle = attachTo(element, fake, { reportOpenComplete: true });

    update(handle, { open: true, reportOpenComplete: true });
    runFrame();
    await flushTasks();
    expect(element.hasAttribute(STARTING_STYLE)).toBe(false);
    expect(fake.reported('OnTransitionComplete')).toEqual([]);

    enter.finish();
    await flushTasks();
    expect(fake.reported('OnTransitionComplete')).toEqual([{ open: true, revision: 1 }]);
  });

  it('an unmount request from C# clears the status while closed and is dropped after a reopen', () => {
    globalThis.BASE_UI_ANIMATIONS_DISABLED = false;
    const fake = createFakeTwin();
    const element = createElement(() => []);
    const handle = attachTo(element, fake, { open: true, mounted: true, keepMounted: true });

    update(handle, { open: false, keepMounted: true });
    update(handle, { open: false, keepMounted: true, unmountRequests: 1 });
    expect(element.hasAttribute(ENDING_STYLE)).toBe(false);
    expect(fake.reported('OnStatusChange')).toEqual([
      { status: 'ending', mounted: true },
      { status: null, mounted: false },
    ]);

    update(handle, { open: true, keepMounted: true, unmountRequests: 1 });
    runFrame();
    const reports = fake.reports.length;
    update(handle, { open: true, keepMounted: true, unmountRequests: 2 });

    expect(fake.reports).toHaveLength(reports);
    expect(element.hasAttribute(STARTING_STYLE)).toBe(false);
  });

  it('an external exit waits for an unmount request instead of the element\'s own animations', async () => {
    // The Collapsible Root and Trigger: their 'ending' lasts until the panel's exit ends (COL-STA-05, COL-DOM-03/06).
    globalThis.BASE_UI_ANIMATIONS_DISABLED = false;
    const fake = createFakeTwin();
    const element = createElement(() => []);
    const options = { enableIdleState: true, deferEndingState: true, keepMounted: true, externalExit: true };
    const handle = attachTo(element, fake, { ...options, open: true, mounted: true, status: 'idle' });

    update(handle, { ...options, open: false });
    runFrame();
    expect(element.hasAttribute(ENDING_STYLE)).toBe(true);
    runFrame();
    runFrame();
    await flushTasks();
    runFrame();
    expect(element.hasAttribute(ENDING_STYLE)).toBe(true);

    update(handle, { ...options, open: false, unmountRequests: 1 });
    expect(element.hasAttribute(ENDING_STYLE)).toBe(false);
    expect(fake.reported('OnStatusChange')).toEqual([
      { status: 'ending', mounted: true },
      { status: null, mounted: false },
    ]);
  });

  // ADR 04 Amendments 2026-12-24, "a popup's exit waits for the text typed in it".
  it.each([true, false])('port: an exit does not end while a field in the element has a text C# has yet to answer (it opens the popup again: %s)', async (reopens) => {
    const fake = createFakeTwin();
    const element = createElement();
    const field = element.appendChild(document.createElement('input'));
    let waits = true;
    const release = holdExit(field, () => waits);
    // Another popup's field holds nothing here.
    const releaseOther = holdExit(document.createElement('input'), () => true);
    const kept = { keepMounted: true, hiddenWhenUnmounted: true };
    const handle = attachTo(element, fake, { open: true, mounted: true, ...kept });
    update(handle, { open: false, ...kept });
    for (let i = 0; i < 6; i += 1) {
      runFrame();
      await flushTasks();
    }
    expect([element.hasAttribute(ENDING_STYLE), element.hasAttribute('hidden'), fake.reported('OnTransitionComplete')]).toEqual([true, false, []]);

    if (reopens) {
      update(handle, { open: true, ...kept });
    }
    waits = false;
    for (let i = 0; i < 3; i += 1) {
      runFrame();
      await flushTasks();
    }
    expect([element.hasAttribute('hidden'), fake.reported('OnTransitionComplete').length]).toEqual(reopens ? [false, 0] : [true, 1]);
    release();
    releaseOther();
  });

  // Issue 147 (ADR 04 Amendments 2026-10-29, settled by the orchestrator 2026-10-29, option (B)): a popup part announces
  // a retained close before its batch; that close keeps its ending phase, not hidden, until C# requests the unmount
  // (TRN-ANI-23), and an ordinary close still completes at its exit end.
  it('port: a retained exit stays in its ending phase until the unmount is requested', async () => {
    const fake = createFakeTwin();
    const element = createElement();
    const handle = attachTo(element, fake, { open: true, mounted: true, keepMounted: true, hiddenWhenUnmounted: true });

    update(handle, { open: true, keepMounted: true, hiddenWhenUnmounted: true, retainExit: true });
    update(handle, { open: false, keepMounted: true, hiddenWhenUnmounted: true, retainExit: true });
    runFrame();
    runFrame();
    await flushTasks();
    runFrame();

    expect(element.hasAttribute(ENDING_STYLE)).toBe(true);
    expect(element.hasAttribute('hidden')).toBe(false);
    expect(fake.reported('OnTransitionComplete')).toEqual([]);

    update(handle, { open: false, keepMounted: true, hiddenWhenUnmounted: true, retainExit: true, unmountRequests: 1 });
    expect(element.hasAttribute(ENDING_STYLE)).toBe(false);
    expect(element.hasAttribute('hidden')).toBe(true);
    expect(fake.reported('OnStatusChange').at(-1)).toEqual({ status: null, mounted: false });
  });

  // Issue 147 as chosen by the user 2026-10-29 ((B1), ADR 04 Amendments 2026-10-29): the popup part announces a retained
  // close through the module export, addressed by the element, so it reaches the handle whatever its attach's state.
  it('port: retainExit(element, true) keeps an attached exit in its ending phase until the unmount is requested', async () => {
    const fake = createFakeTwin();
    const element = createElement();
    const handle = attachTo(element, fake, { open: true, mounted: true, keepMounted: true, hiddenWhenUnmounted: true });

    retainExit(element, true);
    update(handle, { open: false, keepMounted: true, hiddenWhenUnmounted: true });
    runFrame();
    runFrame();
    await flushTasks();
    runFrame();

    expect(element.hasAttribute(ENDING_STYLE)).toBe(true);
    expect(element.hasAttribute('hidden')).toBe(false);
    expect(fake.reported('OnTransitionComplete')).toEqual([]);

    update(handle, { open: false, keepMounted: true, hiddenWhenUnmounted: true, unmountRequests: 1 });
    expect(element.hasAttribute(ENDING_STYLE)).toBe(false);
    expect(element.hasAttribute('hidden')).toBe(true);
  });

  // DRW-PTR-12 (DrawerViewport.tsx:184-187,458): the swipe release sets `data-ending-style` before the close request,
  // and a canceled dismissal takes it off; the module stays its one writer (ADR 04 Amendments 2026-11-18, decision 21
  // (a)).
  // The exits below are held with `retainExit`, so each close stays in its ending phase while the titles look at it.
  const held = { keepMounted: true, hiddenWhenUnmounted: true };

  it('port: forceEnding sets data-ending-style on an attached open element at once, and the close that follows keeps it', async () => {
    const fake = createFakeTwin();
    const element = createElement();
    const handle = attachTo(element, fake, { open: true, mounted: true, ...held });
    runFrame();
    expect(element.hasAttribute(ENDING_STYLE)).toBe(false);

    forceEnding(element);
    expect(element.hasAttribute(ENDING_STYLE)).toBe(true);

    retainExit(element, true);
    update(handle, { open: false, ...held });
    runFrame();
    runFrame();
    await flushTasks();
    expect(element.hasAttribute(ENDING_STYLE)).toBe(true);
  });

  it('port: forceEnding(element, false) takes a forced data-ending-style off, and leaves a real ending one', () => {
    const fake = createFakeTwin();
    const element = createElement();
    const handle = attachTo(element, fake, { open: true, mounted: true, ...held });
    runFrame();

    forceEnding(element);
    forceEnding(element, false);
    expect(element.hasAttribute(ENDING_STYLE)).toBe(false);

    forceEnding(element);
    retainExit(element, true);
    update(handle, { open: false, ...held });
    forceEnding(element, false);
    expect(element.hasAttribute(ENDING_STYLE)).toBe(true);
  });

  it('port: an open status written after a forced ending takes data-ending-style off, and the next close writes it again', () => {
    const fake = createFakeTwin();
    const element = createElement();
    const handle = attachTo(element, fake, { open: true, mounted: true, ...held });
    runFrame();

    forceEnding(element);
    retainExit(element, true);
    update(handle, { open: false, ...held });
    // A reopen inside the exit shows its real ending status for that pass; the next frame moves it on.
    update(handle, { open: true, mounted: true, ...held });
    runFrame();
    expect(element.hasAttribute(ENDING_STYLE)).toBe(false);

    retainExit(element, true);
    update(handle, { open: false, mounted: true, ...held });
    expect(element.hasAttribute(ENDING_STYLE)).toBe(true);
  });

  it('port: forceEnding does nothing on an element the module has not attached', () => {
    const element = createElement();
    forceEnding(element);
    expect(element.hasAttribute(ENDING_STYLE)).toBe(false);
  });

  it('port: a retainExit announced before the attach reaches the handle that attaches', async () => {
    const fake = createFakeTwin();
    const element = createElement();
    retainExit(element, true);
    const handle = attachTo(element, fake, { open: true, mounted: true, keepMounted: true, hiddenWhenUnmounted: true });

    update(handle, { open: false, keepMounted: true, hiddenWhenUnmounted: true });
    runFrame();
    runFrame();
    await flushTasks();
    runFrame();

    expect(element.hasAttribute(ENDING_STYLE)).toBe(true);
    expect(fake.reported('OnTransitionComplete')).toEqual([]);
  });

  it('port: retainExit(element, false) lets the exit complete, and the next open clears an announcement', async () => {
    const fake = createFakeTwin();
    const element = createElement();
    const handle = attachTo(element, fake, { open: true, mounted: true, keepMounted: true, hiddenWhenUnmounted: true });

    // A canceled close's reset: the exit of the next close completes at its end.
    retainExit(element, true);
    retainExit(element, false);
    update(handle, { open: false, keepMounted: true, hiddenWhenUnmounted: true });
    runFrame();
    runFrame();
    await flushTasks();
    runFrame();
    expect(element.hasAttribute('hidden')).toBe(true);

    // An announcement of a close that never came is cleared by the next open (TRN-ANI-24).
    update(handle, { open: true, keepMounted: true, hiddenWhenUnmounted: true });
    retainExit(element, true);
    update(handle, { open: false, keepMounted: true, hiddenWhenUnmounted: true, unmountRequests: 0 });
    update(handle, { open: true, keepMounted: true, hiddenWhenUnmounted: true });
    runFrame();
    update(handle, { open: false, keepMounted: true, hiddenWhenUnmounted: true });
    runFrame();
    runFrame();
    await flushTasks();
    runFrame();
    expect(element.hasAttribute('hidden')).toBe(true);
  });

  // ADR 04 Amendments 2026-10-28 (gap 13 of M4 track 5, option (b)): the handed-over style is the dom writer's consumer
  // band, so another module's layer on the same element stays.
  it('applies the consumer style only when the part hands it over, as the writer\'s consumer band beside another module\'s layer', () => {
    const fake = createFakeTwin();
    const kept = createElement();
    kept.style.color = 'red';
    attachTo(kept, fake);
    expect(kept.style.color).toBe('red');

    const owned = createElement();
    styleWriter(owned).layer('auto-resize').set('--popup-width', '10px');
    const handle = attachTo(owned, fake, { style: 'margin: 1px' });
    expect(owned.style.margin).toBe('1px');
    expect(owned.style.getPropertyValue('--popup-width')).toBe('10px');

    update(handle, { style: 'margin: 2px' });
    expect(owned.style.margin).toBe('2px');
    expect(owned.style.getPropertyValue('--popup-width')).toBe('10px');
  });

  // TRN-DOM-05: the parts that ask for it carry `transition: none` while starting, under the consumer's style, and drop it
  // with data-starting-style on the next frame.
  it('writes transition: none while starting when the part asks, under the consumer\'s style, and removes it on the clearing frame', () => {
    // jsdom keeps the `transition` shorthand as one property, which a browser expands into its longhands.
    const fake = createFakeTwin();
    const element = createElement();
    const handle = attachTo(element, fake, { keepMounted: true, disableTransitionWhileStarting: true, style: 'color: red' });

    update(handle, { open: true, keepMounted: true, disableTransitionWhileStarting: true, style: 'color: red' });
    expect(element.hasAttribute(STARTING_STYLE)).toBe(true);
    expect(element.style.getPropertyValue('transition')).toBe('none');
    expect(element.style.color).toBe('red');

    runFrame();
    expect(element.hasAttribute(STARTING_STYLE)).toBe(false);
    expect(element.style.getPropertyValue('transition')).toBe('');

    const consumer = createElement();
    const consumerHandle = attachTo(consumer, fake, { keepMounted: true, disableTransitionWhileStarting: true, style: 'transition: opacity 1s' });
    update(consumerHandle, { open: true, keepMounted: true, disableTransitionWhileStarting: true, style: 'transition: opacity 1s' });
    expect(consumer.hasAttribute(STARTING_STYLE)).toBe(true);
    expect(consumer.style.getPropertyValue('transition')).toBe('opacity 1s');

    const unasked = createElement();
    const unaskedHandle = attachTo(unasked, fake, { keepMounted: true });
    update(unaskedHandle, { open: true, keepMounted: true });
    expect(unasked.hasAttribute(STARTING_STYLE)).toBe(true);
    expect(unasked.style.getPropertyValue('transition')).toBe('');
  });

  it('a repeated attach of the same element returns the live handle, and dispose is idempotent', () => {
    const fake = createFakeTwin();
    const element = createElement();
    const handle = attachTo(element, fake);

    const again = attach(element, JSON.stringify({ ...defaults, open: true }), createFakeTwin().twin);
    expect(again).toBe(handle);
    expect(element.hasAttribute(STARTING_STYLE)).toBe(false);

    handle.dispose();
    handle.dispose();
    update(handle, { open: true });
    expect(element.hasAttribute(STARTING_STYLE)).toBe(false);
    expect(fake.reports).toEqual([]);

    const fresh = attachTo(element, fake);
    expect(fresh).not.toBe(handle);
  });

  it('dispose cancels the pending frames and the close wait', async () => {
    globalThis.BASE_UI_ANIMATIONS_DISABLED = false;
    const exit = createAnimation();
    const fake = createFakeTwin();
    const element = createElement(() => [exit.animation]);
    const handle = attachTo(element, fake, { open: true, mounted: true });
    update(handle, { open: false });

    handle.dispose();
    runFrame();
    exit.finish();
    await flushTasks();

    expect(fake.reported('OnTransitionComplete')).toEqual([]);
  });
});

describe('the open input from the applied batch', () => {
  const panel: Partial<TransitionsOptions> = { keepMounted: true, hiddenWhenUnmounted: true, openSelector: '[data-open]' };

  // What Blazor's render batch does to the element: it applies the attributes C# renders, synchronously.
  function renderOpen(element: HTMLElement, open: boolean) {
    element.toggleAttribute('data-open', open);
    element.toggleAttribute('data-closed', !open);
    element.toggleAttribute('hidden', false);
  }

  it('writes data-starting-style in the microtask after the batch that opens the part, before any frame', async () => {
    const fake = createFakeTwin();
    const element = createElement();
    element.setAttribute('data-closed', '');
    element.setAttribute('hidden', '');
    attachTo(element, fake, panel);

    renderOpen(element, true);
    expect(element.hasAttribute(STARTING_STYLE)).toBe(false);
    await Promise.resolve();

    expect(element.hasAttribute(STARTING_STYLE)).toBe(true);
    expect(fake.reported('OnStatusChange')).toEqual([{ status: 'starting', mounted: true }]);
    expect(frames).toHaveLength(1);

    runFrame();
    expect(element.hasAttribute(STARTING_STYLE)).toBe(false);
  });

  it('writes data-ending-style in the microtask after the batch that closes the part', async () => {
    globalThis.BASE_UI_ANIMATIONS_DISABLED = false;
    const fake = createFakeTwin();
    const element = createElement(() => []);
    element.setAttribute('data-open', '');
    attachTo(element, fake, { ...panel, open: true, mounted: true });

    renderOpen(element, false);
    await Promise.resolve();

    expect(element.hasAttribute(ENDING_STYLE)).toBe(true);
  });

  it('takes the applied DOM over the open of a late update', async () => {
    const fake = createFakeTwin();
    const element = createElement();
    element.setAttribute('data-closed', '');
    const handle = attachTo(element, fake, panel);

    renderOpen(element, true);
    await Promise.resolve();
    update(handle, { ...panel, open: false });

    expect(element.hasAttribute(STARTING_STYLE)).toBe(true);
    expect(fake.reported('OnStatusChange')).toEqual([{ status: 'starting', mounted: true }]);
  });

  it('reads the selector on attach, when a batch opened the part before the attach arrived', () => {
    const fake = createFakeTwin();
    const element = createElement();
    element.setAttribute('data-open', '');

    attachTo(element, fake, { ...panel, open: false, mounted: false });

    expect(element.hasAttribute(STARTING_STYLE)).toBe(true);
    expect(fake.reported('OnStatusChange')).toEqual([{ status: 'starting', mounted: true }]);
  });

  it('accepts a selector that matches the absence of an attribute', async () => {
    const fake = createFakeTwin();
    const element = createElement();
    element.setAttribute('aria-hidden', 'true');
    attachTo(element, fake, { keepMounted: true, suppressEndingStyle: true, openSelector: ':not([aria-hidden])' });

    element.removeAttribute('aria-hidden');
    await Promise.resolve();

    expect(element.hasAttribute(STARTING_STYLE)).toBe(true);
  });

  it('without a selector the open input is the update', async () => {
    const fake = createFakeTwin();
    const element = createElement();
    const handle = attachTo(element, fake, { keepMounted: true });

    renderOpen(element, true);
    await Promise.resolve();
    expect(element.hasAttribute(STARTING_STYLE)).toBe(false);

    update(handle, { keepMounted: true, open: true });
    expect(element.hasAttribute(STARTING_STYLE)).toBe(true);
  });

  it('dispose stops reading the batch', async () => {
    const fake = createFakeTwin();
    const element = createElement();
    const handle = attachTo(element, fake, panel);

    handle.dispose();
    renderOpen(element, true);
    await Promise.resolve();

    expect(element.hasAttribute(STARTING_STYLE)).toBe(false);
  });
});

// The pre-release audit's popup F3 (ADR 04 Amendments 2026-12-03): on Server a completion can reach C# after C# committed
// open changes the page had not applied when it reported. Each completion carries the open revision of the state it
// finished: the count C# last sent plus the open changes the applied batches brought since; C# drops one that is not its
// count and answers with `resync`.
describe('the completion revision', () => {
  const popup: Partial<TransitionsOptions> = { openSelector: '[data-open]' };

  // What C#'s render batch writes on the popup element.
  function renderOpen(element: HTMLElement, open: boolean) {
    element.toggleAttribute('data-open', open);
    element.toggleAttribute('data-closed', !open);
  }

  it('port: stamps each completion with the open revision it last received plus the open changes it applied since', async () => {
    const fake = createFakeTwin();
    const element = createElement();
    renderOpen(element, true);
    const handle = attachTo(element, fake, { ...popup, open: true, mounted: true, reportOpenComplete: true, openRevision: 5 });

    // Three batches C# rendered before any options followed them: a close, a reopen, a close.
    renderOpen(element, false);
    await Promise.resolve();
    renderOpen(element, true);
    await Promise.resolve();
    update(handle, { ...popup, open: true, reportOpenComplete: true, openRevision: 7 });
    renderOpen(element, false);
    await Promise.resolve();

    expect(fake.reported('OnTransitionComplete')).toEqual([
      { open: true, revision: 5 },
      { open: false, revision: 6 },
      { open: true, revision: 7 },
      { open: false, revision: 8 },
    ]);
  });

  it('port: a resync reports a dropped exit completion again under the count C# sent, once, when nothing changed the open input since', async () => {
    const fake = createFakeTwin();
    const element = createElement();
    renderOpen(element, true);
    const handle = attachTo(element, fake, { ...popup, open: true, mounted: true, openRevision: 1 }) as TransitionsTwinHandle;
    renderOpen(element, false);
    await Promise.resolve();
    expect(fake.reported('OnTransitionComplete')).toEqual([{ open: false, revision: 2 }]);

    // C# counted a change the page never showed (two in one render), so it dropped the completion and sent its count.
    handle.resync(4);
    await Promise.resolve();
    handle.resync(4);
    await Promise.resolve();

    expect(fake.reported('OnTransitionComplete')).toEqual([
      { open: false, revision: 2 },
      { open: false, revision: 4 },
    ]);
  });

  it('port: a resync after the open input changed since the dropped completion reports nothing, and the next completion carries its count', async () => {
    const fake = createFakeTwin();
    const element = createElement();
    renderOpen(element, true);
    const handle = attachTo(element, fake, { ...popup, open: true, mounted: true, openRevision: 1 }) as TransitionsTwinHandle;
    renderOpen(element, false);
    await Promise.resolve();
    renderOpen(element, true);
    await Promise.resolve();

    handle.resync(5);
    await Promise.resolve();
    renderOpen(element, false);
    await Promise.resolve();

    expect(fake.reported('OnTransitionComplete')).toEqual([
      { open: false, revision: 2 },
      { open: false, revision: 6 },
    ]);
  });

  it('port: a resync reports a dropped enter completion again while the part stays open', async () => {
    const fake = createFakeTwin();
    const element = createElement();
    const handle = attachTo(element, fake, { ...popup, reportOpenComplete: true }) as TransitionsTwinHandle;
    renderOpen(element, true);
    await Promise.resolve();
    expect(fake.reported('OnTransitionComplete')).toEqual([{ open: true, revision: 1 }]);

    handle.resync(3);
    await Promise.resolve();

    expect(fake.reported('OnTransitionComplete')).toEqual([
      { open: true, revision: 1 },
      { open: true, revision: 3 },
    ]);
  });
});

// The review of 2026-12-03 (ADR 04 Amendments 2026-12-03). A part whose open input is the options (Avatar's preload image,
// Field.Error, the Toast root) learns of a reopen from the update that follows the reopen's render a round trip later, while
// C#'s `resync` for a dropped exit leaves at the drop: it can arrive first. The count is a count of flips, so its parity from
// the last count the module applied names C#'s open state; a dropped report stands only when the page shows that state.
describe('the completion revision of an options input', () => {
  it('port: a resync that names a reopen still on its way reports nothing, and the reopen then opens', async () => {
    const fake = createFakeTwin();
    const element = createElement();
    const handle = attachTo(element, fake, { open: true, mounted: true, openRevision: 1 }) as TransitionsTwinHandle;
    update(handle, { open: false, openRevision: 2 });
    await flushTasks();
    expect(fake.reported('OnTransitionComplete')).toEqual([{ open: false, revision: 2 }]);

    // C# committed the reopen (count 3) before the exit report arrived: it dropped the report and sent resync(3) at once;
    // the update that carries the reopen is still on its way.
    handle.resync(3);
    await flushTasks();
    expect(fake.reported('OnTransitionComplete')).toEqual([{ open: false, revision: 2 }]);

    update(handle, { open: true, openRevision: 3 });
    await flushTasks();
    expect(element.hasAttribute('hidden')).toBe(false);
    expect(fake.reported('OnTransitionComplete')).toEqual([{ open: false, revision: 2 }]);
  });

  it('port: a resync that names the state the options show reports the dropped exit again at once', async () => {
    const fake = createFakeTwin();
    const element = createElement();
    const handle = attachTo(element, fake, { open: true, mounted: true, openRevision: 1 }) as TransitionsTwinHandle;
    update(handle, { open: false, openRevision: 2 });
    await flushTasks();

    // C# counted a reopen and a close the options never carried (count 4, closed): no update follows.
    handle.resync(4);
    await flushTasks();

    expect(fake.reported('OnTransitionComplete')).toEqual([
      { open: false, revision: 2 },
      { open: false, revision: 4 },
    ]);
  });
});

// ADR 04 Amendments 2026-12-29, "a reopen and a close the page never saw apart": both reached the page in one task, behind an exit it had ended. C#
// dropped that exit's completion at the reopen, and its `resync` named the open state, which the page never showed. Nothing asked for the
// completion of the last close, and the closed popup stayed mounted.
describe('a reopen and a close in one task behind a dropped exit completion', () => {
  const popup: Partial<TransitionsOptions> = { openSelector: '[data-open]' };
  const render = (element: HTMLElement, open: boolean): void => {
    element.toggleAttribute('data-open', open);
    element.toggleAttribute('data-closed', !open);
  };
  type Page = { element: HTMLElement; handle: TransitionsTwinHandle; close(): void };
  const both = ({ element }: Page): void => [true, false].forEach((open) => render(element, open));

  it.each<[string, (page: Page) => Promise<void> | void]>([
    ['the update that follows brings the count', async (page) => { page.handle.resync(3); both(page); await flushTasks(); page.close(); }],
    ['the update is in the same task', (page) => { page.handle.resync(3); both(page); page.close(); }],
    ['no update follows, and the resync comes first', (page) => { page.handle.resync(3); both(page); }],
    ['no update follows, and the resync comes last', (page) => { both(page); page.handle.resync(3); }],
    ['no update follows, and the resync comes a task ahead', async (page) => { page.handle.resync(3); await flushTasks(); both(page); }],
  ])('port: the last close is reported completed, once: %s', async (_, act) => {
    const fake = createFakeTwin();
    const element = createElement();
    render(element, true);
    const handle = attachTo(element, fake, { ...popup, open: true, mounted: true, openRevision: 1 }) as TransitionsTwinHandle;
    render(element, false);
    await flushTasks();
    await act({ element, handle, close: () => update(handle, { ...popup, open: false, openRevision: 4 }) });
    await flushTasks();
    await flushTasks();

    expect(fake.reported('OnTransitionComplete')).toEqual([
      { open: false, revision: 2 },
      { open: false, revision: 4 },
    ]);
  });

  it('port: the last close of an options input is reported completed, once', async () => {
    const fake = createFakeTwin();
    const element = createElement();
    const handle = attachTo(element, fake, { open: true, mounted: true, openRevision: 1 }) as TransitionsTwinHandle;
    update(handle, { open: false, openRevision: 2 });
    await flushTasks();
    handle.resync(3);
    await flushTasks();
    update(handle, { open: false, openRevision: 4 });
    await flushTasks();
    update(handle, { open: false, openRevision: 4 });
    await flushTasks();

    expect(fake.reported('OnTransitionComplete')).toEqual([
      { open: false, revision: 2 },
      { open: false, revision: 4 },
    ]);
  });

  it('port: a change there and back says nothing of a resync that comes in a later task', { tags: ['coverage'] }, async () => {
    const fake = createFakeTwin();
    const element = createElement();
    render(element, true);
    const handle = attachTo(element, fake, { ...popup, open: true, mounted: true, reportOpenComplete: true, openRevision: 1 }) as TransitionsTwinHandle;
    await flushTasks();
    [false, true].forEach((open) => render(element, open));
    await flushTasks();
    // The resync of the next close, ahead of its batch.
    handle.resync(4);
    await flushTasks();

    expect(fake.reported('OnTransitionComplete')).toEqual([{ open: true, revision: 1 }]);
  });

  it('port: an attribute the open state does not read says nothing of a reopen', { tags: ['coverage'] }, async () => {
    const fake = createFakeTwin();
    const element = createElement();
    render(element, true);
    const handle = attachTo(element, fake, { ...popup, open: true, mounted: true, openRevision: 1 }) as TransitionsTwinHandle;
    render(element, false);
    await flushTasks();
    handle.resync(3);
    ['a', 'b'].forEach((value) => element.setAttribute('data-side', value));
    await flushTasks();

    expect(fake.reported('OnTransitionComplete')).toEqual([{ open: false, revision: 2 }]);
  });
});

// ADR 04 Amendments 2026-12-30: C# closed and reopened a part in two batches of one task, and holds the ending status of that close.
describe('a close and a reopen the page never saw apart', () => {
  const close = (element: HTMLElement): void => element.removeAttribute('data-open');
  const open = (element: HTMLElement): void => element.setAttribute('data-open', '');

  it.each([
    ['settled', false, { status: null, mounted: true }],
    ['settled, with the idle status', true, { status: 'idle', mounted: true }],
  ] as const)('port: an open part says its status again: %s', async (_, enableIdleState, status) => {
    const fake = createFakeTwin();
    const element = createElement();
    open(element);
    attachTo(element, fake, { open: true, mounted: true, openSelector: '[data-open]', enableIdleState, status: enableIdleState ? 'idle' : null });
    await flushTasks();
    const before = fake.reported('OnStatusChange').length;

    close(element);
    open(element);
    await flushTasks();

    expect(fake.reported('OnStatusChange').slice(before)).toEqual([status]);
    expect(element.hasAttribute('data-ending-style')).toBe(false);
  });

  it('port: a part closed and reopened in two tasks reports each status once', { tags: ['coverage'] }, async () => {
    globalThis.BASE_UI_ANIMATIONS_DISABLED = false;
    const fake = createFakeTwin();
    const element = createElement(() => [createAnimation().animation]);
    open(element);
    attachTo(element, fake, { open: true, mounted: true, openSelector: '[data-open]' });
    await flushTasks();

    close(element);
    await flushTasks();
    open(element);
    await flushTasks();
    runFrame();
    await flushTasks();

    expect(fake.reported('OnStatusChange')).toEqual([{ status: 'ending', mounted: true }, { status: null, mounted: true }]);
  });
});

// ADR 04 Amendments 2026-12-29, "an open and a close the page never showed" (the second review's L1): a kept popup whose last exit C# had accepted
// opened and closed in one handler, or in two batches of one task. C# waited for the exit of a popup the page had never opened.
describe('an open and a close the page never showed', () => {
  // C#: closed and not mounted at count 2, an earlier exit it accepted.
  const dialog: Partial<TransitionsOptions> = { openSelector: '[data-open]', keepMounted: true, hiddenWhenUnmounted: true, openRevision: 2 };
  const popover: Partial<TransitionsOptions> = { openSelector: '[data-open]', openRevision: 2 };
  const render = (element: HTMLElement, open: boolean): void => {
    element.toggleAttribute('data-open', open);
    element.toggleAttribute('data-closed', !open);
  };
  const setup = (options: Partial<TransitionsOptions>) => {
    const fake = createFakeTwin();
    const element = createElement();
    element.toggleAttribute('hidden', options.hiddenWhenUnmounted === true);
    render(element, options.open === true);
    return { fake, element, handle: attachTo(element, fake, options) as TransitionsTwinHandle };
  };
  const settle = async (): Promise<void> => {
    await flushTasks();
    await flushTasks();
  };

  it.each([
    ['one batch', 1, false],
    ['two batches in one task', 2, false],
    ['one batch, and an update', 1, true],
    ['two batches in one task, and an update', 2, true],
  ] as const)('port: a kept popup that carries hidden is hidden at once, and its close is reported completed, once: %s', async (_, batches, follows) => {
    const { fake, element, handle } = setup(dialog);
    await settle();
    element.removeAttribute('hidden');
    if (batches === 2) {
      render(element, true);
      render(element, false);
    }
    await Promise.resolve();
    expect(element.hasAttribute('hidden')).toBe(true);
    if (follows) {
      update(handle, { ...dialog, mounted: true, openRevision: 4 });
    }
    await settle();

    expect(element.hasAttribute('hidden')).toBe(true);
    expect(fake.reported('OnTransitionComplete')).toEqual([{ open: false, revision: 4 }]);

    // C#'s render of the end, and the next opening.
    element.setAttribute('hidden', '');
    await settle();
    element.removeAttribute('hidden');
    render(element, true);
    await settle();
    expect(element.hasAttribute('hidden')).toBe(false);
    expect(fake.reported('OnTransitionComplete')).toHaveLength(1);
  });

  it.each([
    ['one batch', 1],
    ['two batches in one task', 2],
  ] as const)('port: the close of a popup whose positioner is hidden is reported completed, once: %s', async (_, batches) => {
    const { fake, element, handle } = setup(popover);
    await settle();
    if (batches === 2) {
      render(element, true);
      render(element, false);
    }
    await settle();
    update(handle, { ...popover, mounted: true, openRevision: 4 });
    await settle();
    // What the application changes next sends the same count.
    update(handle, { ...popover, mounted: true, openRevision: 4 });
    await settle();

    expect(fake.reported('OnTransitionComplete')).toEqual([{ open: false, revision: 4 }]);
  });

  it('port: two openings and closings in one task end with the count C# answers', async () => {
    const { fake, element, handle } = setup(dialog);
    await settle();
    element.removeAttribute('hidden');
    [true, false, true, false].forEach((open) => render(element, open));
    await settle();
    handle.resync(6);
    await settle();

    expect(element.hasAttribute('hidden')).toBe(true);
    expect(fake.reported('OnTransitionComplete')).toEqual([
      { open: false, revision: 4 },
      { open: false, revision: 6 },
    ]);
  });

  it('port: a popup that was unmounted on request ends an unseen close later', async () => {
    const { fake, element, handle } = setup({ ...popover, open: true, mounted: true, openRevision: 1 });
    await settle();
    // `unmount()` ended the exit: no completion was reported.
    update(handle, { ...popover, retainExit: true, mounted: true, openRevision: 1 });
    render(element, false);
    await settle();
    update(handle, { ...popover, unmountRequests: 1, openRevision: 2 });
    await settle();
    expect(fake.reported('OnTransitionComplete')).toEqual([]);

    update(handle, { ...popover, unmountRequests: 1, mounted: true, openRevision: 4 });
    await settle();
    expect(fake.reported('OnTransitionComplete')).toEqual([{ open: false, revision: 4 }]);
  });

  it('port: a backdrop is hidden at once and reports nothing', async () => {
    const { fake, element } = setup({ ...dialog, externalExit: true });
    await settle();
    element.removeAttribute('hidden');
    await settle();

    expect(element.hasAttribute('hidden')).toBe(true);
    expect(fake.reports).toEqual([]);
  });

  it('port: a close the application keeps mounted is not ended', { tags: ['coverage'] }, async () => {
    const { fake, element, handle } = setup(dialog);
    await settle();
    retainExit(element, true);
    element.removeAttribute('hidden');
    render(element, true);
    render(element, false);
    update(handle, { ...dialog, mounted: true, retainExit: true, openRevision: 4 });
    await settle();

    expect(element.hasAttribute('hidden')).toBe(false);
    expect(fake.reported('OnTransitionComplete')).toEqual([]);
  });

  it('port: an update that crosses the exit report ends the close once', { tags: ['coverage'] }, async () => {
    const { fake, element, handle } = setup({ ...popover, open: true, mounted: true, openRevision: 1 });
    await settle();
    render(element, false);
    await settle();
    update(handle, { ...popover, mounted: true, openRevision: 2 });
    await settle();

    expect(fake.reported('OnTransitionComplete')).toEqual([{ open: false, revision: 2 }]);
  });
});

// Found by the L4 run of the review's fix (popup.spec.ts PSH-STA-23 on WebAssembly): a close another part commits in its
// after-render reaches the store's count before the popup renders it, so the popup's own after-render can send that count in
// an update ahead of the batch that closes its element. A count the page does not show yet is not taken.
describe('the completion revision of an update ahead of its batch', () => {
  it('port: an update whose count is ahead of the batch that applies it keeps the count the page shows', async () => {
    const fake = createFakeTwin();
    const element = createElement();
    element.toggleAttribute('data-open', true);
    const options: Partial<TransitionsOptions> = { openSelector: '[data-open]' };
    const handle = attachTo(element, fake, { ...options, open: true, mounted: true, openRevision: 1 });

    // C# closed (count 2); the popup's update carries the count before the batch that closes its element.
    update(handle, { ...options, open: false, openRevision: 2 });
    element.toggleAttribute('data-open', false);
    await flushTasks();

    expect(fake.reported('OnTransitionComplete')).toEqual([{ open: false, revision: 2 }]);
  });
});

// The review of 2026-12-03. On WebAssembly C# runs inside the exit report: a consumer that reopens from
// OnOpenChangeComplete(false) commits, renders and sends the reopen's update before the report returns, while the machine is
// still in the pass that reported. That open belongs to the update's count, and the enter completes once, as Base UI's does.
describe('a reopen inside the exit report', () => {
  it('port: a reopen C# commits inside the exit report counts within its update and completes the enter once', async () => {
    const fake = createFakeTwin();
    const element = createElement();
    element.toggleAttribute('data-open', true);
    const options: Partial<TransitionsOptions> = { openSelector: '[data-open]', reportOpenComplete: true };
    let handle: TwinHandle | null = null;
    const original = fake.twin.invokeMethodAsync.bind(fake.twin);
    let reopened = false;
    fake.twin.invokeMethodAsync = <T,>(method: string, ...args: unknown[]): Promise<T> => {
      const result = original<T>(method, ...args);
      const payload = JSON.parse(args[0] as string) as { open?: boolean };
      if (method === 'OnTransitionComplete' && payload.open === false && !reopened) {
        // C# accepts the exit (count 2), the consumer reopens (count 3), and the render and its update run inside the report.
        reopened = true;
        element.toggleAttribute('data-open', true);
        update(handle!, { ...options, open: true, mounted: false, openRevision: 3 });
      }
      return result;
    };
    handle = attachTo(element, fake, { ...options, open: true, mounted: true, openRevision: 1 });
    await flushTasks();
    element.toggleAttribute('data-open', false);
    await flushTasks();
    await flushTasks();

    expect(fake.reported('OnTransitionComplete')).toEqual([
      { open: true, revision: 1 },
      { open: false, revision: 2 },
      { open: true, revision: 3 },
    ]);

    (handle as TransitionsTwinHandle).resync(3);
    await flushTasks();
    expect(fake.reported('OnTransitionComplete')).toHaveLength(3);
  });
});

// The final review of 2026-12-03 (ADR 04 Amendments 2026-12-03): an attach whose count names an open state the page does
// not show took the page's state as C#'s state at that count, so every later count named the opposite state; each update
// and each resync was refused and each completion stamped one away from C#'s count, for the handle's life. C# answers each
// report it drops with `resync(count)`, as `answer` does here, so a stamp the attach got wrong is repaired by one resync.
describe('the completion revision of an attach the page does not show', () => {
  /** C#'s side at `current`: the last report, when its revision is not `current`, is dropped and answered with a resync. */
  const answer = async (fake: ReturnType<typeof createFakeTwin>, handle: TransitionsTwinHandle, current: number) => {
    for (let round = 0; round < 3; round++) {
      const last = fake.reported('OnTransitionComplete').at(-1) as { revision: number } | undefined;
      if (last === undefined || last.revision === current) {
        return;
      }
      handle.resync(current);
      await flushTasks();
    }
  };

  it("port: an attach whose count is ahead of the batch the page shows reports the exit under C#'s count", async () => {
    const fake = createFakeTwin();
    const element = createElement();
    element.toggleAttribute('data-open', true);
    // C# committed a close (count 2) in an after-render of the pass that attaches the part (WebAssembly); its batch follows.
    const handle = attachTo(element, fake, { openSelector: '[data-open]', open: true, mounted: true, openRevision: 2 }) as TransitionsTwinHandle;
    element.toggleAttribute('data-open', false);
    await flushTasks();
    await answer(fake, handle, 2);

    expect(fake.reported('OnTransitionComplete').at(-1)).toEqual({ open: false, revision: 2 });
  });

  it("port: an attach whose count is behind the batch the page applied reports each exit under C#'s count", async () => {
    const fake = createFakeTwin();
    const element = createElement();
    // C# built the options while the part was checked (count 1), before its module's import; the uncheck (count 2) reached
    // the page during the import (Server).
    const handle = attachTo(element, fake, { openSelector: '[data-checked]', open: true, mounted: true, openRevision: 1 }) as TransitionsTwinHandle;
    await flushTasks();
    await answer(fake, handle, 2);
    expect(fake.reported('OnTransitionComplete').at(-1)).toEqual({ open: false, revision: 2 });

    element.toggleAttribute('data-checked', true);
    await flushTasks();
    element.toggleAttribute('data-checked', false);
    await flushTasks();
    await answer(fake, handle, 4);

    expect(fake.reported('OnTransitionComplete').at(-1)).toEqual({ open: false, revision: 4 });
  });

  it('port: an update after a wrong attach is taken once the page shows the state its count names', async () => {
    const fake = createFakeTwin();
    const element = createElement();
    element.toggleAttribute('data-open', true);
    const handle = attachTo(element, fake, { openSelector: '[data-open]', open: true, mounted: true, openRevision: 2 }) as TransitionsTwinHandle;
    element.toggleAttribute('data-open', false);
    await flushTasks();
    // The close's after-render sends the count again; a reopen (3) and a close (4) follow, with their updates.
    update(handle, { openSelector: '[data-open]', open: false, mounted: true, openRevision: 2 });
    element.toggleAttribute('data-open', true);
    update(handle, { openSelector: '[data-open]', open: true, mounted: false, openRevision: 3 });
    element.toggleAttribute('data-open', false);
    update(handle, { openSelector: '[data-open]', open: false, mounted: true, openRevision: 4 });
    await flushTasks();

    expect(fake.reported('OnTransitionComplete').at(-1)).toEqual({ open: false, revision: 4 });
  });
});

describe('hidden until found', () => {
  const untilFound: Partial<TransitionsOptions> = { keepMounted: true, hiddenUntilFound: true, revealOnBeforeMatch: true };

  it('writes hidden="until-found" while hidden, and no hidden attribute while open', () => {
    const fake = createFakeTwin();
    const element = createElement();
    const handle = attachTo(element, fake, untilFound);
    expect(element.getAttribute('hidden')).toBe('until-found');

    update(handle, { ...untilFound, open: true });
    expect(element.hasAttribute('hidden')).toBe(false);

    update(handle, { ...untilFound, open: false });
    expect(element.getAttribute('hidden')).toBe('until-found');
  });

  it('rewrites a boolean hidden that C# renders to the literal before paint', async () => {
    const fake = createFakeTwin();
    const element = createElement();
    attachTo(element, fake, untilFound);

    element.setAttribute('hidden', '');
    await Promise.resolve();

    expect(element.getAttribute('hidden')).toBe('until-found');
  });

  it('keeps data-starting-style on a hidden panel and drops it while open', () => {
    const fake = createFakeTwin();
    const element = createElement();
    const handle = attachTo(element, fake, untilFound);
    expect(element.hasAttribute(STARTING_STYLE)).toBe(true);

    update(handle, { ...untilFound, open: true });
    expect(element.hasAttribute(STARTING_STYLE)).toBe(true);
    runFrame();
    expect(element.hasAttribute(STARTING_STYLE)).toBe(false);
  });

  it('does not restore hidden after the browser removed it, until the revert', () => {
    const fake = createFakeTwin();
    const element = createElement();
    const handle = attachTo(element, fake, untilFound);

    element.removeAttribute('hidden');
    update(handle, untilFound);

    expect(element.hasAttribute('hidden')).toBe(false);
  });

  it('reports the reveal request with the event and drops data-starting-style inside the dispatch', () => {
    const fake = createFakeTwin();
    const element = createElement();
    attachTo(element, fake, untilFound);
    let insideDispatch: boolean | undefined;
    element.addEventListener('beforematch', () => {
      insideDispatch = element.hasAttribute(STARTING_STYLE);
    });

    element.removeAttribute('hidden');
    element.dispatchEvent(new Event('beforematch'));

    expect(insideDispatch).toBe(false);
    expect(fake.reported<{ event: { type: string; kind: string } }>('OnRevealRequest')).toMatchObject([{ event: { type: 'beforematch', kind: 'Event' } }]);
  });

  /** A Server-like fake twin whose `OnRevealRequest` invocation resolves when the test answers it. */
  function serverTwin() {
    const fake = createFakeTwin();
    const answers: ((open: boolean) => void)[] = [];
    const invokeMethodAsync = fake.twin.invokeMethodAsync.bind(fake.twin);
    fake.twin.invokeMethodAsync = <T>(method: string, ...args: unknown[]): Promise<T> => {
      const recorded = invokeMethodAsync<T>(method, ...args);
      if (method !== 'OnRevealRequest') {
        return recorded;
      }
      return new Promise<T>((resolve) => answers.push((open) => resolve(open as T)));
    };
    return { fake, answer: (open: boolean) => answers.shift()?.(open) };
  }

  it('on Server, re-collapses the panel one frame after C# answers that the request did not open it', async () => {
    const { fake, answer } = serverTwin();
    const element = createElement();
    const handle = attachTo(element, fake, untilFound);

    element.removeAttribute('hidden');
    element.dispatchEvent(new Event('beforematch'));
    expect(fake.reported('OnRevealRequest')).toHaveLength(1);

    // A 0 ms task and a frame pass, as they would during the round trip: the panel stays revealed.
    await flushTasks();
    runFrame();
    expect(element.hasAttribute('hidden')).toBe(false);
    expect(element.hasAttribute(STARTING_STYLE)).toBe(false);

    answer(false);
    await flushTasks();
    expect(element.hasAttribute('hidden')).toBe(false);
    runFrame();

    expect(element.getAttribute('hidden')).toBe('until-found');
    expect(element.hasAttribute(STARTING_STYLE)).toBe(true);

    // The skip was disarmed: the next ordinary open shows its starting style.
    update(handle, { ...untilFound, open: true });
    expect(element.hasAttribute(STARTING_STYLE)).toBe(true);
  });

  it('on Server, keeps the panel revealed when C# answers that it is open, before its open update arrives', async () => {
    const { fake, answer } = serverTwin();
    const element = createElement();
    const handle = attachTo(element, fake, untilFound);

    element.removeAttribute('hidden');
    element.dispatchEvent(new Event('beforematch'));
    answer(true);
    await flushTasks();
    runFrame();
    expect(element.hasAttribute('hidden')).toBe(false);

    update(handle, { ...untilFound, open: true });
    expect(element.hasAttribute(STARTING_STYLE)).toBe(false);
    expect(fake.reported('OnStatusChange')).toEqual([{ status: 'idle', mounted: true }]);
  });

  it('on Server, an open that arrives before the answer keeps the panel revealed', async () => {
    const { fake, answer } = serverTwin();
    const element = createElement();
    const handle = attachTo(element, fake, untilFound);

    element.removeAttribute('hidden');
    element.dispatchEvent(new Event('beforematch'));
    update(handle, { ...untilFound, open: true });
    answer(false);
    await flushTasks();
    runFrame();

    expect(element.hasAttribute('hidden')).toBe(false);
  });

  it('on Server, teardown drops the revert of a pending answer', async () => {
    const { fake, answer } = serverTwin();
    const element = createElement();
    const handle = attachTo(element, fake, untilFound);

    element.removeAttribute('hidden');
    element.dispatchEvent(new Event('beforematch'));
    handle.dispose();
    answer(false);
    await flushTasks();
    runFrame();

    expect(element.hasAttribute('hidden')).toBe(false);
  });

  it('re-collapses the panel after a 0 ms task and a frame when the open never arrives', async () => {
    const fake = createFakeTwin({ synchronous: true, verdict: 'run' });
    const element = createElement();
    attachTo(element, fake, untilFound);

    element.removeAttribute('hidden');
    element.dispatchEvent(new Event('beforematch'));
    expect(fake.decisions.map((d) => d.point)).toEqual([REVEAL_POINT]);
    expect(fake.reported('OnRevealRequest')).toEqual([]);

    await flushTasks();
    expect(element.hasAttribute('hidden')).toBe(false);
    runFrame();

    expect(element.getAttribute('hidden')).toBe('until-found');
    expect(element.hasAttribute(STARTING_STYLE)).toBe(true);
  });

  it('a canceled reveal keeps data-starting-style and restores hidden="until-found"', async () => {
    const fake = createFakeTwin({ synchronous: true, verdict: 'stop' });
    const element = createElement();
    const handle = attachTo(element, fake, untilFound);
    let insideDispatch: boolean | undefined;
    element.addEventListener('beforematch', () => {
      insideDispatch = element.hasAttribute(STARTING_STYLE);
    });

    element.removeAttribute('hidden');
    element.dispatchEvent(new Event('beforematch'));
    expect(insideDispatch).toBe(true);

    await flushTasks();
    runFrame();
    expect(element.getAttribute('hidden')).toBe('until-found');

    // The skip was never armed: the next ordinary open shows its starting style.
    update(handle, { ...untilFound, open: true });
    expect(element.hasAttribute(STARTING_STYLE)).toBe(true);
  });

  it('an accepted reveal opens the panel without data-starting-style, and the skip is consumed by that one open', async () => {
    const fake = createFakeTwin({ synchronous: true, verdict: 'run' });
    const element = createElement();
    let handle: TwinHandle | undefined;
    // On WebAssembly the C# request commits the open and its render's update arrives inside the decision.
    const invokeMethod = fake.twin.invokeMethod.bind(fake.twin);
    fake.twin.invokeMethod = <T>(method: string, ...args: unknown[]): T => {
      const verdict = invokeMethod<T>(method, ...args);
      if (method === 'Decide') {
        update(handle!, { ...untilFound, open: true });
      }
      return verdict;
    };
    handle = attachTo(element, fake, untilFound);

    element.removeAttribute('hidden');
    element.dispatchEvent(new Event('beforematch'));

    expect(element.hasAttribute(STARTING_STYLE)).toBe(false);
    expect(element.hasAttribute('hidden')).toBe(false);
    expect(fake.reported('OnStatusChange')).toEqual([{ status: 'idle', mounted: true }]);

    await flushTasks();
    runFrame();
    expect(element.hasAttribute('hidden')).toBe(false);

    update(handle, { ...untilFound, open: false });
    update(handle, { ...untilFound, open: false, unmountRequests: 1 });
    update(handle, { ...untilFound, open: true, unmountRequests: 1 });
    expect(element.hasAttribute(STARTING_STYLE)).toBe(true);
  });

  it('teardown cancels a pending reveal check', async () => {
    const fake = createFakeTwin({ synchronous: true, verdict: 'run' });
    const element = createElement();
    const handle = attachTo(element, fake, untilFound);

    element.removeAttribute('hidden');
    element.dispatchEvent(new Event('beforematch'));
    handle.dispose();
    await flushTasks();
    runFrame();

    expect(element.hasAttribute('hidden')).toBe(false);
  });

  it('listens for beforematch only when asked', () => {
    const fake = createFakeTwin();
    const element = createElement();
    attachTo(element, fake, { keepMounted: true });

    element.dispatchEvent(new Event('beforematch'));

    expect(fake.reports).toEqual([]);
  });
});

describe('the frame scheduler', () => {
  it('shares one native frame between the requests of one task and skips a canceled request', () => {
    const ran: number[] = [];
    requestFrame(() => ran.push(1));
    requestFrame(() => ran.push(2));
    expect(frames).toHaveLength(1);

    runFrame();
    expect(ran).toEqual([1, 2]);
  });
});
