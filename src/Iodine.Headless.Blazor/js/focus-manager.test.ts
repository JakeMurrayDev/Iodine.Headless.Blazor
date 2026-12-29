// L3 (ADR 06 §1): the `focus-manager` module in jsdom against a fake twin. Titles are Base UI's where a Base UI test
// covers the behaviour (utils/tabbable.test.ts, utils/markOthers.test.ts, components/FloatingFocusManager.test.tsx);
// the port's own titles cover the rows Base UI leaves untested (floating-and-positioning.md FLT-FOC-16, FLT-FOC-20,
// FLT-FOC-22) and the port's inputs (the open state read from the applied batch, the resolved targets, the relay).
// The six `it.skipIf(isJSDOM)` titles of tabbable.test.ts run at L4 in tests/browser/focus-manager.spec.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FOCUS_OUT_CLOSE_REPORT,
  INTERACTION_TYPE_REPORT,
  attach,
  disableFocusInside,
  enableFocusInside,
  enqueueFocus,
  getTabbableNearElement,
  hearTriggerGuard,
  isTabbable,
  markOthers,
  dropReferenceFocusOut,
  noteGuardFocus,
  noteReferenceFocusOut,
  returnReferenceFocus,
  resetFocusManagerState,
  returnFocus,
  tabbable,
  updateByElement,
  type FocusManagerOptions,
  type FocusOutCloseRequest,
  type InteractionTypeChange,
  type OpenChangeRelay,
} from './focus-manager';
import { attach as attachComposite, LIST_OPEN_REQUEST_REPORT, type CompositeOptions } from './composite';
import { attach as attachPortal, getPortalState } from './portal';
import { awaitSessionAnswer, claimSessionClose, COLLAPSED_REOPEN_KEY, getSession, LIST_KEPT_KEYS_KEY, moveByTab, noteCloseRequest, resetInteractionsForTest, type CloseBehindKeptKeys } from './interactions';
import { createPopupHarness, type PopupHarness } from './test-support/interactions-harness';
import { resetFrameScheduler } from './transitions';
import { createTwinChannel, type TwinHandle } from './twin';
import { createFakeTwin, type FakeTwin } from './test-support/fake-twin';

// utils/visuallyHidden.ts, as React writes it onto `element.style` (unitless numbers become px).
const visuallyHiddenBase = {
  clipPath: 'inset(50%)',
  overflow: 'hidden',
  whiteSpace: 'nowrap',
  border: '0',
  padding: '0',
  width: '1px',
  height: '1px',
  margin: '-1px',
};
const visuallyHidden = { ...visuallyHiddenBase, position: 'fixed', margin: '0', top: '0', left: '0' };
const visuallyHiddenInput = { ...visuallyHiddenBase, position: 'absolute' };

// FloatingFocusManager.test.tsx:62-73 stubs the frame: callbacks run on the next macrotask.
beforeEach(() => {
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback: FrameRequestCallback) => {
    return window.setTimeout(() => callback(performance.now()), 0) as unknown as number;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id: number) => {
    window.clearTimeout(id);
  });
});

afterEach(() => {
  resetFocusManagerState();
  resetFrameScheduler();
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Resolves after pending microtasks and one stubbed frame. */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0)).then(() => new Promise((resolve) => setTimeout(resolve, 0)));
}

describe('tabbable', () => {
  it('includes basic tabbable controls and excludes hidden inputs', () => {
    const button = document.createElement('button');
    const input = document.createElement('input');
    const hiddenInput = document.createElement('input');

    hiddenInput.type = 'hidden';
    document.body.append(button, input, hiddenInput);

    expect(tabbable(document.body)).toEqual([button, input]);
  });

  it('includes embedded focusable elements in the tab order', () => {
    const iframe = document.createElement('iframe');

    document.body.append(iframe);

    expect(tabbable(document.body)).toContain(iframe);
  });

  it('excludes disabled controls from the tab order', () => {
    const enabledButton = document.createElement('button');
    const disabledButton = document.createElement('button');

    disabledButton.disabled = true;
    document.body.append(enabledButton, disabledButton);

    expect(tabbable(document.body)).toEqual([enabledButton]);
  });

  it('includes slotted light DOM elements in the tab order', () => {
    const host = document.createElement('div');
    const shadowRoot = host.attachShadow({ mode: 'open' });
    const slot = document.createElement('slot');
    const button = document.createElement('button');

    shadowRoot.appendChild(slot);
    host.appendChild(button);
    document.body.appendChild(host);

    expect(tabbable(document.body)).toContain(button);
  });

  it('excludes unslotted light DOM elements from a shadow host tab order', () => {
    const host = document.createElement('div');
    const shadowRoot = host.attachShadow({ mode: 'open' });
    const shadowButton = document.createElement('button');
    const hiddenLightButton = document.createElement('button');

    shadowRoot.appendChild(shadowButton);
    host.appendChild(hiddenLightButton);
    document.body.appendChild(host);

    const tabbableElements = tabbable(document.body);

    expect(tabbableElements).toContain(shadowButton);
    expect(tabbableElements).not.toContain(hiddenLightButton);
  });

  it('keeps the summary tabbable but excludes closed details content', () => {
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    const button = document.createElement('button');

    summary.textContent = 'Summary';
    button.textContent = 'Hidden';
    details.append(summary, button);
    document.body.append(details);

    expect(tabbable(document.body)).toContain(summary);
    expect(tabbable(document.body)).not.toContain(button);
  });

  it('keeps only the first summary tabbable and includes details without a summary', () => {
    const closedDetails = document.createElement('details');
    const closedSummary = document.createElement('summary');
    const hiddenButton = document.createElement('button');
    const openDetails = document.createElement('details');
    const openSummary = document.createElement('summary');
    const ignoredSummary = document.createElement('summary');
    const visibleButton = document.createElement('button');
    const summarylessDetails = document.createElement('details');

    openDetails.open = true;

    closedSummary.textContent = 'closed';
    openSummary.textContent = 'open';
    ignoredSummary.textContent = 'ignored';

    closedDetails.append(closedSummary, hiddenButton);
    openDetails.append(openSummary, ignoredSummary, visibleButton);
    summarylessDetails.textContent = 'summaryless';

    document.body.append(closedDetails, openDetails, summarylessDetails);

    expect(tabbable(document.body)).toEqual([closedSummary, openSummary, visibleButton, summarylessDetails]);
  });

  it('keeps aria-disabled elements in the tab order', () => {
    const element = document.createElement('div');

    element.tabIndex = 0;
    element.setAttribute('aria-disabled', 'true');
    document.body.append(element);

    expect(isTabbable(element)).toBe(true);
    expect(tabbable(document.body)).toContain(element);
  });

  it('excludes elements hidden with CSS visibility from the tab order', () => {
    const button = document.createElement('button');

    button.style.visibility = 'hidden';
    document.body.append(button);

    expect(isTabbable(button)).toBe(false);
    expect(tabbable(document.body)).not.toContain(button);
  });

  it('keeps descendants of display: contents ancestors in the tab order', () => {
    const wrapper = document.createElement('div');
    const dialog = document.createElement('div');
    const button = document.createElement('button');

    wrapper.style.display = 'contents';
    Object.defineProperty(wrapper, 'checkVisibility', {
      configurable: true,
      value: () => false,
    });
    dialog.setAttribute('role', 'dialog');
    dialog.append(button);
    wrapper.append(dialog);
    document.body.append(wrapper);

    expect(isTabbable(button)).toBe(true);
    expect(tabbable(document.body)).toContain(button);
  });

  it('excludes descendants of hidden display: contents ancestors from the tab order', () => {
    const wrapper = document.createElement('div');
    const button = document.createElement('button');

    wrapper.style.display = 'contents';
    wrapper.style.visibility = 'hidden';
    wrapper.append(button);
    document.body.append(wrapper);

    expect(isTabbable(button)).toBe(false);
    expect(tabbable(document.body)).not.toContain(button);
  });

  it('keeps descendants that override ancestor visibility in the tab order', () => {
    const wrapper = document.createElement('div');
    const button = document.createElement('button');

    wrapper.style.visibility = 'hidden';
    button.style.visibility = 'visible';
    wrapper.append(button);
    document.body.append(wrapper);

    expect(isTabbable(button)).toBe(true);
    expect(tabbable(document.body)).toContain(button);
  });

  it('excludes display: contents candidates when checkVisibility reports them hidden', () => {
    const button = document.createElement('button');

    button.style.display = 'contents';
    Object.defineProperty(button, 'checkVisibility', {
      configurable: true,
      value: () => false,
    });
    document.body.append(button);

    expect(isTabbable(button)).toBe(false);
    expect(tabbable(document.body)).not.toContain(button);
  });

  it('excludes display: contents candidates when checkVisibility is unavailable', () => {
    const button = document.createElement('button');

    button.style.display = 'contents';
    Object.defineProperty(button, 'checkVisibility', {
      configurable: true,
      value: undefined,
    });
    document.body.append(button);

    expect(isTabbable(button)).toBe(false);
    expect(tabbable(document.body)).not.toContain(button);
  });

  it('excludes descendants of display: none ancestors from the tab order', () => {
    const wrapper = document.createElement('div');
    const button = document.createElement('button');

    wrapper.style.display = 'none';
    wrapper.append(button);
    document.body.append(wrapper);

    expect(isTabbable(button)).toBe(false);
    expect(tabbable(document.body)).not.toContain(button);
  });

  it('keeps visuallyHidden elements in the tab order', () => {
    const button = document.createElement('button');

    Object.assign(button.style, visuallyHidden);
    document.body.append(button);

    expect(isTabbable(button)).toBe(true);
    expect(tabbable(document.body)).toContain(button);
  });

  it('keeps visuallyHiddenInput elements in the tab order', () => {
    const input = document.createElement('input');

    input.type = 'checkbox';
    Object.assign(input.style, visuallyHiddenInput);
    document.body.append(input);

    expect(isTabbable(input)).toBe(true);
    expect(tabbable(document.body)).toContain(input);
  });

  it('keeps only the checked radio in a named group', () => {
    const firstRadio = document.createElement('input');
    const checkedRadio = document.createElement('input');
    const button = document.createElement('button');

    firstRadio.type = 'radio';
    firstRadio.name = 'group';
    checkedRadio.type = 'radio';
    checkedRadio.name = 'group';
    checkedRadio.checked = true;

    document.body.append(firstRadio, checkedRadio, button);

    const tabbableElements = tabbable(document.body);

    expect(tabbableElements).not.toContain(firstRadio);
    expect(tabbableElements).toContain(checkedRadio);
    expect(tabbableElements).toContain(button);
  });

  it('keeps only the first radio when a named group has no checked item', () => {
    const firstRadio = document.createElement('input');
    const secondRadio = document.createElement('input');

    firstRadio.type = 'radio';
    firstRadio.name = 'group';
    secondRadio.type = 'radio';
    secondRadio.name = 'group';

    document.body.append(firstRadio, secondRadio);

    const tabbableElements = tabbable(document.body);

    expect(tabbableElements).toContain(firstRadio);
    expect(tabbableElements).not.toContain(secondRadio);
  });

  it('treats slotted elements inside inert shadow content as untabbable', () => {
    const host = document.createElement('div');
    const shadowRoot = host.attachShadow({ mode: 'open' });
    const wrapper = document.createElement('div');
    const slot = document.createElement('slot');
    const button = document.createElement('button');

    wrapper.setAttribute('inert', '');
    wrapper.appendChild(slot);
    shadowRoot.appendChild(wrapper);
    host.appendChild(button);
    document.body.appendChild(host);

    // The positive half first (the red check rejects absence-only titles): the same button is tabbable once the
    // wrapper is no longer inert.
    wrapper.removeAttribute('inert');
    expect(tabbable(document.body)).toContain(button);
    wrapper.setAttribute('inert', '');

    expect(tabbable(document.body)).not.toContain(button);
  });

  it.each(['shadow', 'slot'] as const)('finds adjacent controls around a non-tabbable anchor in a %s tree', (type) => {
    const before = document.createElement('button');
    const after = document.createElement('button');
    const host = document.createElement('div');
    const shadowRoot = host.attachShadow({ mode: 'open' });
    const anchor = document.createElement('button');
    anchor.tabIndex = -1;
    if (type === 'slot') {
      shadowRoot.appendChild(document.createElement('slot'));
      host.appendChild(anchor);
    } else {
      shadowRoot.appendChild(anchor);
    }
    document.body.append(before, host, after);

    expect(getTabbableNearElement(anchor, -1)).toBe(before);
    expect(getTabbableNearElement(anchor, 1)).toBe(after);
    expect(tabbable(document.body)).toEqual([before, after]);
    expect(anchor.tabIndex).toBe(-1);
  });

  it('finds adjacent controls around a disabled anchor', () => {
    const before = document.createElement('button');
    const anchor = document.createElement('button');
    const after = document.createElement('button');
    anchor.disabled = true;
    document.body.append(before, anchor, after);

    expect(getTabbableNearElement(anchor, -1)).toBe(before);
    expect(getTabbableNearElement(anchor, 1)).toBe(after);
  });

  it('does not choose a destination when the anchor is absent from the composed tree', () => {
    document.body.appendChild(document.createElement('button'));
    const detachedAnchor = document.createElement('button');

    // The positive half first: once connected, the same anchor finds the button before it.
    document.body.appendChild(detachedAnchor);
    expect(getTabbableNearElement(detachedAnchor, -1)).toBe(document.body.firstElementChild);
    detachedAnchor.remove();

    expect(getTabbableNearElement(detachedAnchor, -1)).toBe(null);
    expect(getTabbableNearElement(detachedAnchor, 1)).toBe(null);
  });

  it.each([
    [false, 1],
    [false, -1],
    [true, 1],
    [true, -1],
  ] as const)('does not let a disabled radio anchor suppress its peer when checked=%s and direction=%s', (checked, direction) => {
    const anchor = document.createElement('input');
    const peer = document.createElement('input');
    const other = document.createElement('button');
    anchor.type = 'radio';
    peer.type = 'radio';
    anchor.name = 'group';
    peer.name = 'group';
    anchor.disabled = true;
    anchor.checked = checked;
    document.body.append(...(direction === 1 ? [anchor, peer, other] : [other, peer, anchor]));

    expect(tabbable(document.body)).toEqual(direction === 1 ? [peer, other] : [other, peer]);
    expect(getTabbableNearElement(anchor, direction)).toBe(peer);
    expect(getTabbableNearElement(anchor, direction === 1 ? -1 : 1)).toBe(other);
  });
});

// ADR 04 Amendments 2026-12-29, "a Tab that waited moves in the browser's order": measured in Chromium, and the positive `tabindex` in WebKit too.
describe('the move of a Tab that waited', () => {
  const page = (html: string): void => {
    document.body.innerHTML = html;
  };
  const moved = (from: string, backwards = false): string => {
    byTestId(from).focus();
    moveByTab(byTestId(from), backwards);
    return document.activeElement!.getAttribute('data-testid')!;
  };
  const button = (id: string, tabIndex = 0): string => `<button data-testid="${id}" tabindex="${tabIndex}"></button>`;
  const radio = (id: string, attributes = ''): string => `<input type="radio" name="size" data-testid="${id}" ${attributes}>`;

  it('port: positive tabindexes come first, in ascending order', () => {
    page(button('a') + button('two', 2) + button('b') + button('one', 1) + button('second two', 2));

    expect(['one', 'two', 'second two', 'a'].map((from) => moved(from))).toEqual(['two', 'second two', 'a', 'b']);
    expect(['b', 'a', 'second two', 'two'].map((from) => moved(from, true))).toEqual(['a', 'second two', 'two', 'one']);
  });

  it('port: from an element outside the order the move goes on from its place in the page', { tags: ['coverage'] }, () => {
    page(button('a') + button('one', 1) + button('item', -1) + button('b'));

    expect([moved('item'), moved('item', true)]).toEqual(['b', 'one']);
  });

  it('port: a radio group with none chosen is entered at its first radio, and backwards at its last', () => {
    page(button('before') + radio('small') + radio('medium') + radio('large') + radio('huge', 'disabled') + button('after'));

    expect([moved('before'), moved('after', true)]).toEqual(['small', 'large']);
    expect(['small', 'medium', 'large'].map((from) => [moved(from), moved(from, true)])).toEqual(Array(3).fill(['after', 'before']));
  });

  it('port: a radio group is entered at its chosen radio from both sides', { tags: ['coverage'] }, () => {
    page(button('before') + radio('small') + radio('medium', 'checked') + radio('large') + button('after'));

    expect([moved('before'), moved('after', true)]).toEqual(['medium', 'medium']);
  });
});

describe('markOthers', () => {
  it('single call', () => {
    const other = document.createElement('div');
    document.body.appendChild(other);
    const target = document.createElement('div');
    document.body.appendChild(target);

    const cleanup = markOthers([target], { ariaHidden: true });

    expect(other.getAttribute('aria-hidden')).toBe('true');

    cleanup();

    expect(other.getAttribute('aria-hidden')).toBe(null);
  });

  it('multiple calls', () => {
    const other = document.createElement('div');
    document.body.appendChild(other);
    const target = document.createElement('div');
    document.body.appendChild(target);

    const cleanup = markOthers([target], { ariaHidden: true });

    expect(other.getAttribute('aria-hidden')).toBe('true');

    const nextTarget = document.createElement('div');
    document.body.appendChild(nextTarget);

    const nextCleanup = markOthers([nextTarget], { ariaHidden: true });

    expect(target.getAttribute('aria-hidden')).toBe('true');
    expect(nextTarget.getAttribute('aria-hidden')).toBe(null);

    document.body.removeChild(nextTarget);

    nextCleanup();

    expect(target.getAttribute('aria-hidden')).toBe(null);
    expect(other.getAttribute('aria-hidden')).toBe('true');

    cleanup();

    expect(other.getAttribute('aria-hidden')).toBe(null);

    document.body.appendChild(nextTarget);
  });

  it('out of order cleanup', () => {
    const other = document.createElement('div');
    document.body.appendChild(other);
    const target = document.createElement('div');
    target.setAttribute('data-testid', '');
    document.body.appendChild(target);

    const cleanup = markOthers([target], { ariaHidden: true });

    expect(other.getAttribute('aria-hidden')).toBe('true');

    const nextTarget = document.createElement('div');
    document.body.appendChild(nextTarget);

    const nextCleanup = markOthers([nextTarget], { ariaHidden: true });

    expect(target.getAttribute('aria-hidden')).toBe('true');
    expect(nextTarget.getAttribute('aria-hidden')).toBe(null);

    cleanup();

    expect(nextTarget.getAttribute('aria-hidden')).toBe(null);
    expect(target.getAttribute('aria-hidden')).toBe('true');
    expect(other.getAttribute('aria-hidden')).toBe('true');

    nextCleanup();

    expect(nextTarget.getAttribute('aria-hidden')).toBe(null);
    expect(other.getAttribute('aria-hidden')).toBe(null);
    expect(target.getAttribute('aria-hidden')).toBe(null);
  });

  it('multiple cleanups with differing controlAttribute', () => {
    const other = document.createElement('div');
    document.body.appendChild(other);
    const target = document.createElement('div');
    target.setAttribute('data-testid', '1');
    document.body.appendChild(target);

    const cleanup = markOthers([target], { ariaHidden: true });

    expect(other.getAttribute('aria-hidden')).toBe('true');

    const target2 = document.createElement('div');
    target2.setAttribute('data-testid', '2');
    document.body.appendChild(target2);

    const cleanup2 = markOthers([target2]);

    expect(target.getAttribute('aria-hidden')).not.toBe('true');
    expect(target.getAttribute('data-base-ui-inert')).toBe('');

    cleanup();

    expect(other.getAttribute('aria-hidden')).toBe(null);

    cleanup2();

    expect(target.getAttribute('data-base-ui-inert')).toBe(null);
  });

  it('keeps aria-hidden until the last aria-hidden lock releases, alongside marker-only locks', () => {
    const other = document.createElement('div');
    document.body.appendChild(other);

    const A = document.createElement('div');
    document.body.appendChild(A);

    const B = document.createElement('div');
    document.body.appendChild(B);

    const C = document.createElement('div');
    document.body.appendChild(C);

    const cleanupA = markOthers([A], { ariaHidden: true });
    const cleanupB = markOthers([B], { ariaHidden: true });
    const cleanupC = markOthers([C]);

    expect(other.getAttribute('aria-hidden')).toBe('true');
    expect(other.getAttribute('data-base-ui-inert')).toBe('');

    cleanupC();

    expect(other.getAttribute('aria-hidden')).toBe('true');
    expect(other.getAttribute('data-base-ui-inert')).toBe('');

    cleanupB();

    expect(other.getAttribute('aria-hidden')).toBe('true');
    expect(other.getAttribute('data-base-ui-inert')).toBe('');

    cleanupA();

    expect(other.hasAttribute('aria-hidden')).toBe(false);
    expect(other.hasAttribute('data-base-ui-inert')).toBe(false);
  });

  it('preserves externally owned aria-hidden during overlapping aria-hidden locks', () => {
    const keep = document.createElement('div');
    const outside = document.createElement('div');
    outside.setAttribute('aria-hidden', 'true');
    // The positive half first: a sibling without its own aria-hidden is hidden by the same locks.
    const sibling = document.createElement('div');
    document.body.append(keep, outside, sibling);

    let cleanupFirst: (() => void) | undefined;
    let cleanupSecond: (() => void) | undefined;

    try {
      cleanupFirst = markOthers([keep], { ariaHidden: true, mark: false });
      cleanupSecond = markOthers([keep], { ariaHidden: true, mark: false });

      expect(sibling.getAttribute('aria-hidden')).toBe('true');
      expect(outside.getAttribute('aria-hidden')).toBe('true');

      cleanupFirst();
      cleanupFirst = undefined;

      expect(outside.getAttribute('aria-hidden')).toBe('true');

      cleanupSecond();
      cleanupSecond = undefined;

      expect(sibling.hasAttribute('aria-hidden')).toBe(false);
      expect(outside.getAttribute('aria-hidden')).toBe('true');
    } finally {
      cleanupSecond?.();
      cleanupFirst?.();
    }
  });

  it('does not let mark-only overlap disturb control cleanup bookkeeping', () => {
    const keep = document.createElement('div');
    const outside = document.createElement('div');
    document.body.append(keep, outside);

    let cleanupMarkOnly: (() => void) | undefined;
    let cleanupControlOnly: (() => void) | undefined;

    try {
      cleanupMarkOnly = markOthers([keep], { mark: true });
      cleanupControlOnly = markOthers([keep], { ariaHidden: true, mark: false });

      expect(outside.hasAttribute('data-base-ui-inert')).toBe(true);
      expect(outside.getAttribute('aria-hidden')).toBe('true');

      cleanupMarkOnly();
      cleanupMarkOnly = undefined;

      expect(outside.hasAttribute('data-base-ui-inert')).toBe(false);
      expect(outside.getAttribute('aria-hidden')).toBe('true');

      cleanupControlOnly();
      cleanupControlOnly = undefined;

      expect(outside.hasAttribute('data-base-ui-inert')).toBe(false);
      expect(outside.hasAttribute('aria-hidden')).toBe(false);
    } finally {
      cleanupControlOnly?.();
      cleanupMarkOnly?.();
    }
  });

  it('re-reads externally owned aria-hidden once every lock has released', () => {
    const keep = document.createElement('div');
    const outside = document.createElement('div');
    document.body.append(keep, outside);

    const cleanupFirst = markOthers([keep], { ariaHidden: true });
    expect(outside.getAttribute('aria-hidden')).toBe('true');
    cleanupFirst();
    expect(outside.hasAttribute('aria-hidden')).toBe(false);

    outside.setAttribute('aria-hidden', 'true');
    const cleanupSecond = markOthers([keep], { ariaHidden: true });
    cleanupSecond();
    expect(outside.getAttribute('aria-hidden')).toBe('true');

    outside.removeAttribute('aria-hidden');
    const cleanupThird = markOthers([keep], { ariaHidden: true });
    expect(outside.getAttribute('aria-hidden')).toBe('true');
    cleanupThird();
    expect(outside.hasAttribute('aria-hidden')).toBe(false);
  });

  it('re-reads externally owned aria-hidden while an unrelated lock stays held', () => {
    const keep = document.createElement('div');
    const outside = document.createElement('div');
    outside.setAttribute('aria-hidden', 'true');
    document.body.append(keep, outside);

    // Keeps the lock count above zero so the bookkeeping is never reset wholesale.
    const cleanupHeld = markOthers([keep, outside], { ariaHidden: true });

    try {
      const cleanupFirst = markOthers([keep], { ariaHidden: true });
      cleanupFirst();
      expect(outside.getAttribute('aria-hidden')).toBe('true');

      outside.removeAttribute('aria-hidden');
      const cleanupSecond = markOthers([keep], { ariaHidden: true });
      expect(outside.getAttribute('aria-hidden')).toBe('true');
      cleanupSecond();
      expect(outside.hasAttribute('aria-hidden')).toBe(false);
    } finally {
      cleanupHeld();
    }
  });

  it('leaves live regions, their ancestors, and scripts exposed', () => {
    const keep = document.createElement('div');
    const liveRegion = document.createElement('div');
    liveRegion.setAttribute('aria-live', 'polite');
    const liveWrapper = document.createElement('div');
    const nestedLiveRegion = document.createElement('div');
    nestedLiveRegion.setAttribute('aria-live', 'assertive');
    const liveSibling = document.createElement('div');
    liveWrapper.append(nestedLiveRegion, liveSibling);
    const script = document.createElement('script');
    document.body.append(keep, liveRegion, liveWrapper, script);

    const cleanup = markOthers([keep], { ariaHidden: true, mark: false });

    expect(liveRegion.hasAttribute('aria-hidden')).toBe(false);
    expect(liveWrapper.hasAttribute('aria-hidden')).toBe(false);
    expect(nestedLiveRegion.hasAttribute('aria-hidden')).toBe(false);
    expect(liveSibling.getAttribute('aria-hidden')).toBe('true');
    expect(script.hasAttribute('aria-hidden')).toBe(false);

    cleanup();

    expect(liveSibling.hasAttribute('aria-hidden')).toBe(false);
  });

  it('does not recurse infinitely with target inside anchor in shadow root', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    // The positive half first: an element beside the host is hidden.
    const outside = document.createElement('div');
    document.body.appendChild(outside);

    const shadowRoot = host.attachShadow({ mode: 'open' });
    const anchor = document.createElement('a');
    anchor.href = 'https://floating-ui.com';

    const target = document.createElement('button');
    anchor.appendChild(target);
    shadowRoot.appendChild(anchor);

    // Infinite recursion would throw a RangeError here instead of returning.
    const cleanup = markOthers([target], { ariaHidden: true });

    expect(outside.getAttribute('aria-hidden')).toBe('true');
    // The host contains the target, so it must not have been hidden.
    expect(host.hasAttribute('aria-hidden')).toBe(false);

    cleanup();
  });

  it('uses shadow root host as avoid element when parent chain includes anchor', () => {
    const outside = document.createElement('div');
    document.body.appendChild(outside);

    const host = document.createElement('div');
    document.body.appendChild(host);

    const shadowRoot = host.attachShadow({ mode: 'open' });
    const anchor = document.createElement('a');
    anchor.href = 'https://floating-ui.com';

    const target = document.createElement('button');
    anchor.appendChild(target);
    shadowRoot.appendChild(anchor);

    const cleanup = markOthers([target], { ariaHidden: true });

    expect(outside.getAttribute('aria-hidden')).toBe('true');
    expect(host.getAttribute('aria-hidden')).toBe(null);

    cleanup();

    expect(outside.getAttribute('aria-hidden')).toBe(null);
  });

  // FLT-EDGE-05's page-global counters (ADR 04 Amendments 2026-10-27): the test reset drops every lock's bookkeeping,
  // so a lock a failed test left behind cannot keep a later test's elements hidden.
  it('resetFocusManagerState forgets the outstanding locks', () => {
    const keep = document.createElement('div');
    const outside = document.createElement('div');
    document.body.append(keep, outside);

    markOthers([keep], { ariaHidden: true });
    expect(outside.getAttribute('aria-hidden')).toBe('true');
    outside.removeAttribute('aria-hidden');
    outside.removeAttribute('data-base-ui-inert');

    resetFocusManagerState();
    const cleanup = markOthers([keep], { ariaHidden: true });
    expect(outside.getAttribute('aria-hidden')).toBe('true');
    cleanup();

    expect(outside.hasAttribute('aria-hidden')).toBe(false);
    expect(outside.hasAttribute('data-base-ui-inert')).toBe(false);
  });
});

// FLT-DOM-18 on a composite item (design point 4, settled by the orchestrator 2026-10-27): the composite writes its
// roving value into the stash while the item carries it, so enabling focus inside restores one tab stop.
describe('the focus stash on composite items', () => {
  it('enableFocusInside restores a composite group with one tab stop after the stop moved while stashed', async () => {
    const container = element('div');
    const root = element('div', undefined, { id: 'stash-root' });
    const items = ['1', '2', '3'].map((id) => element('div', `item-${id}`, { id: `stash-item-${id}`, tabindex: '-1' }));
    root.append(...items);
    container.append(root, element('button', 'plain'));
    document.body.append(container);
    const options: CompositeOptions = {
      orientation: 'both',
      loopFocus: true,
      enableHomeAndEndKeys: false,
      stopEventPropagation: true,
      highlightItemOnHover: false,
      modifierKeys: [],
      disabledIndices: null,
      direction: 'ltr',
      selectOnNavigation: false,
      reportFocusLeave: false,
      reportHighlight: false,
      items: items.map((item) => ({ id: item.id, tabIndex: null })),
    };
    handles.push(attachComposite(root, JSON.stringify(options), createFakeTwin().twin));
    expect(items[0]!.getAttribute('tabindex')).toBe('0');

    disableFocusInside(container);
    expect(tabbable(container)).toEqual([]);
    items[0]!.focus();
    items[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    await Promise.resolve();
    enableFocusInside(container);

    expect(items.map((item) => item.getAttribute('tabindex'))).toEqual(['-1', '0', '-1']);
    expect(tabbable(container)).toEqual([items[1], byTestId('plain')]);
  });
});

// FLT-FOC-22 has no Base UI title; these are the port's.
describe('enqueueFocus', () => {
  it('focuses on the next frame, and a second call cancels the first', async () => {
    const first = document.createElement('button');
    const second = document.createElement('button');
    document.body.append(first, second);

    enqueueFocus(first);
    enqueueFocus(second);
    expect(document.activeElement).toBe(document.body);

    await nextFrame();

    expect(document.activeElement).toBe(second);
  });

  it('reads shouldFocus when the frame runs and skips the focus when it returns false', async () => {
    const first = document.createElement('button');
    const second = document.createElement('button');
    document.body.append(first, second);
    let allowed = true;

    enqueueFocus(first, { shouldFocus: () => allowed });
    await nextFrame();
    expect(document.activeElement).toBe(first);

    enqueueFocus(second, { shouldFocus: () => allowed });
    allowed = false;
    await nextFrame();

    expect(document.activeElement).toBe(first);
  });

  it('focuses at once with sync and cancels the pending frame', async () => {
    const first = document.createElement('button');
    const second = document.createElement('button');
    document.body.append(first, second);

    enqueueFocus(first);
    enqueueFocus(second, { sync: true });
    expect(document.activeElement).toBe(second);

    await nextFrame();

    expect(document.activeElement).toBe(second);
  });

  it('passes preventScroll to focus', async () => {
    const button = document.createElement('button');
    document.body.append(button);
    const focus = vi.spyOn(button, 'focus');

    enqueueFocus(button, { preventScroll: true });
    await nextFrame();

    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('returns a cancel that drops only its own pending frame', async () => {
    const first = document.createElement('button');
    const second = document.createElement('button');
    document.body.append(first, second);

    const cancelFirst = enqueueFocus(first);
    enqueueFocus(second);
    cancelFirst();
    await nextFrame();
    expect(document.activeElement).toBe(second);

    const cancelThird = enqueueFocus(first);
    cancelThird();
    await nextFrame();

    expect(document.activeElement).toBe(second);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// The manager. The test plays C#: it renders the popup and the inside guards, renders `data-open` (the applied batch),
// sends `update` with the resolved targets, the close type and the relay before the batch that applies them (design
// point 1 (d), chosen by the user 2026-10-27), and disposes the handle when it unmounts the popup. A Base UI popup rendered under
// `{open && …}` is attached with `data-open` already rendered (the handover at attach) and disposed on close. A
// popup Base UI's tests focus carries `tabindex="-1"`, which every port popup renders (PSH-DOM-15).
// ---------------------------------------------------------------------------------------------------------------

interface Manager {
  popup: HTMLElement;
  handle: TwinHandle & { update(optionsJson: string, references?: ReadonlyArray<Element | null> | null): void };
  fake: FakeTwin;
  options: FocusManagerOptions;
  update(next: Partial<FocusManagerOptions>, references?: ReadonlyArray<Element | null>): void;
}

const handles: TwinHandle[] = [];
let revision = 0;

afterEach(() => {
  for (const handle of handles.splice(0)) {
    handle.dispose();
  }
  revision = 0;
});

function attachManager(
  popup: HTMLElement,
  options: FocusManagerOptions = {},
  { synchronous = false, references }: { synchronous?: boolean; references?: ReadonlyArray<Element | null> } = {},
): Manager {
  const fake = createFakeTwin({ synchronous });
  let current: FocusManagerOptions = { treatPopupAsFloatingElement: true, domReferenceId: 'reference', ...options };
  let currentReferences = references ?? [];
  const handle = attach(popup, JSON.stringify(current), fake.twin, references) as Manager['handle'];
  handles.push(handle);
  return {
    popup,
    handle,
    fake,
    get options() {
      return current;
    },
    // C# sends the whole references array with every update.
    update(next, nextReferences = currentReferences) {
      current = { ...current, ...next };
      currentReferences = nextReferences;
      handle.update(JSON.stringify(current), nextReferences);
    },
  };
}

function relay(reason: string, eventKind: string | null = null, eventType: string | null = null, pointerType: string | null = null): OpenChangeRelay {
  revision += 1;
  return { revision, reason, eventKind, eventType, pointerType, triggerId: null };
}

/** Lets the batch's observer, the module's microtasks and one stubbed frame run. */
async function settle(): Promise<void> {
  await nextFrame();
  await nextFrame();
}

function byTestId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.querySelector<T>(`[data-testid="${id}"]`);
  if (!element) {
    throw new Error(`no element ${id}`);
  }
  return element;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, testId?: string, attributes: Record<string, string> = {}): HTMLElementTagNameMap[K] {
  const created = document.createElement(tag);
  if (testId) {
    created.setAttribute('data-testid', testId);
  }
  for (const [name, value] of Object.entries(attributes)) {
    created.setAttribute(name, value);
  }
  return created;
}

/** An inside focus guard as C# renders it (FLT-DOM-13). */
function insideGuard(): HTMLSpanElement {
  const guard = element('span', undefined, { tabindex: '0', 'data-base-ui-focus-guard': '', 'data-type': 'inside', 'aria-hidden': 'true' });
  Object.assign(guard.style, visuallyHidden);
  return guard;
}

/** Base UI's `App`: a reference, the dialog with three buttons, and an outside tabbable. */
function renderApp({
  guards = true,
  children = [] as HTMLElement[],
  modal,
  beforePopup = [] as HTMLElement[],
  afterPopup = [] as HTMLElement[],
}: { guards?: boolean; children?: HTMLElement[]; modal?: boolean; beforePopup?: HTMLElement[]; afterPopup?: HTMLElement[] } = {}) {
  const reference = element('button', 'reference', { id: 'reference' });
  const floating = element('div', 'floating', { role: 'dialog' });
  const one = element('button', 'one');
  const two = element('button', 'two', { id: 'two' });
  const three = element('button', 'three');
  floating.append(one, two, three, ...children);
  const last = element('div', 'last', { tabindex: '0' });
  const before = guards && modal !== false ? insideGuard() : null;
  const after = guards && modal !== false ? insideGuard() : null;
  document.body.append(reference, last);
  return {
    reference,
    floating,
    one,
    two,
    three,
    last,
    /** Renders the popup with `data-open` before `last` (the opening batch) and attaches the manager (`OnAfterRender`). */
    open(options: FocusManagerOptions = {}, attachOptions?: Parameters<typeof attachManager>[2]): Manager {
      floating.setAttribute('data-open', '');
      last.before(...[before, ...beforePopup, floating, ...afterPopup, after].filter((x): x is HTMLElement => x != null));
      return attachManager(floating, { modal, ...options }, attachOptions);
    },
  };
}

/** C# closes a popup rendered under `{open && …}`: the close's options, the batch that removes it, then dispose. */
async function unmount(manager: Manager, next: Partial<FocusManagerOptions> = {}): Promise<void> {
  manager.update(next);
  const popup = manager.popup;
  popup.removeAttribute('data-open');
  for (const guard of [popup.previousElementSibling, popup.nextElementSibling]) {
    if (guard?.matches('[data-base-ui-focus-guard][data-type="inside"]')) {
      guard.remove();
    }
  }
  popup.remove();
  manager.handle.dispose();
  await settle();
}

/** Plays C#'s answer to a report inside the call, as WebAssembly runs it. */
function answerInside(manager: Manager, method: string, answer: () => void): void {
  const twin = manager.fake.twin;
  const send = twin.invokeMethodAsync.bind(twin);
  twin.invokeMethodAsync = <T>(methodName: string, ...args: unknown[]): Promise<T> => {
    const sent = send<T>(methodName, ...args);
    if (methodName === method) {
      answer();
    }
    return sent;
  };
}

/**
 * A focus move the browser makes for a press or Tab: `focusout` while the body is the active element, the microtask
 * checkpoint, then focus on the new element unless a handler moved focus meanwhile. jsdom's `focus()` keeps the old
 * element active through `focusout`, so the order is played by hand; `blur()`'s own `focusout` has no related target.
 */
async function browserFocusMove(from: HTMLElement, to: HTMLElement): Promise<void> {
  from.blur();
  from.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true, relatedTarget: to }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  if (document.activeElement === document.body) {
    to.focus();
  }
}

/** userEvent.tab(): a cancelable Tab keydown on the focused element, then the browser's sequential focus move. */
async function tab({ shift = false, doc = document } = {}): Promise<void> {
  const active = (doc.activeElement ?? doc.body) as HTMLElement;
  const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: shift, bubbles: true, cancelable: true });
  active.dispatchEvent(event);
  if (!event.defaultPrevented) {
    const list = tabbable(doc.body);
    const index = list.indexOf(active);
    const next = shift ? (index <= 0 ? list[list.length - 1] : list[index - 1]) : index === -1 || index === list.length - 1 ? list[0] : list[index + 1];
    next?.focus();
  }
  active.dispatchEvent(new KeyboardEvent('keyup', { key: 'Tab', shiftKey: shift, bubbles: true }));
  await settle();
}

function keyDown(target: Element, key: string): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

function pointerMove(target: Element, pointerType = 'mouse'): void {
  const event = new MouseEvent('pointermove', { bubbles: true, cancelable: true, composed: true });
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  target.dispatchEvent(event);
}

function pointerDown(target: Element, pointerType = 'mouse'): void {
  const event = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, composed: true });
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  target.dispatchEvent(event);
}

/** An outside focus guard as C# renders it beside the portal's wrapper (FLT-DOM-13, DOM-14). */
function outsideGuard(): HTMLSpanElement {
  const guard = element('span', undefined, { tabindex: '0', 'data-base-ui-focus-guard': '', 'data-type': 'outside', 'aria-hidden': 'true' });
  Object.assign(guard.style, visuallyHidden);
  return guard;
}

interface RenderedPortal {
  wrapper: HTMLElement;
  node: HTMLElement;
  /** Renders the popup and its inside guards in the node with `data-open`, and attaches the manager. */
  open(floating: HTMLElement, options?: FocusManagerOptions): Manager;
  /** The Portal's render after the manager's publication changed: the outside guards and the owner (FLT-DOM-14). */
  syncOutsideGuards(): void;
  /** C# closes the popup rendered under `{open && …}` inside the portal, then the Portal renders again. */
  close(manager: Manager, next?: Partial<FocusManagerOptions>): Promise<void>;
}

/**
 * Base UI's `<FloatingPortal>` as C# renders it (FLT-DOM-11, DOM-14): the in-place wrapper (`display: contents`) holding
 * the hidden portal node, which the `portal` module moves into its container (the end of the body by default). The
 * popup and its inside guards render inside the node; the outside guards and the owner render beside the wrapper while
 * the manager's publication is non-modal and open.
 */
let portalIds = 0;

function renderPortal(place: (wrapper: HTMLElement) => void, { container }: { container?: Node } = {}): RenderedPortal {
  // C# renders in the top document, whatever the container.
  const doc = document;
  const wrapper = doc.createElement('div');
  wrapper.setAttribute('style', 'display: contents');
  const node = doc.createElement('div');
  portalIds += 1;
  node.id = `base-ui-portal-${portalIds}`;
  node.setAttribute('data-base-ui-portal', '');
  node.setAttribute('style', 'display: none');
  wrapper.append(node);
  place(wrapper);
  const portal = attachPortal(node, JSON.stringify(container ? { containerRef: 0 } : {}), createFakeTwin().twin, container ? [container] : undefined);
  handles.push(portal);
  let rendered: HTMLElement[] = [];
  const syncOutsideGuards = () => {
    const publication = getPortalState(node)?.focusManager;
    const renders = publication != null && !publication.modal && publication.open;
    if (renders && rendered.length === 0) {
      const before = outsideGuard();
      const owner = element('span', undefined, { 'aria-owns': node.id });
      const after = outsideGuard();
      wrapper.before(before, owner);
      wrapper.after(after);
      rendered = [before, owner, after];
    } else if (!renders && rendered.length > 0) {
      for (const each of rendered) {
        each.remove();
      }
      rendered = [];
    }
  };
  return {
    wrapper,
    node,
    open(floating, options = {}) {
      floating.setAttribute('data-open', '');
      node.append(insideGuard(), floating, insideGuard());
      const manager = attachManager(floating, { modal: false, ...options });
      syncOutsideGuards();
      return manager;
    },
    syncOutsideGuards,
    async close(manager, next = {}) {
      await unmount(manager, next);
      syncOutsideGuards();
    },
  };
}

describe('FloatingFocusManager', () => {
  describe('prop: initialFocus', () => {
    it('default behavior focuses first tabbable element', async () => {
      const app = renderApp();
      app.reference.focus();

      app.open();
      await settle();

      expect(document.activeElement).toBe(app.one);
    });

    // Combobox renders its end dismiss element between the popup and the after guard, as Base UI renders
    // ComboboxInternalDismissButton among FloatingFocusManager's children (ComboboxPopup.tsx:139-142; CMB-FOC-03, FOC-09):
    // the guards are the first focus guards before and after the popup among its siblings, not only its neighbours.
    it('port: a modal popup with other siblings before its guards still wraps focus from either guard', async () => {
      const start = element('span', 'start', { role: 'button', 'aria-label': 'Dismiss' });
      const end = element('span', 'end', { role: 'button', 'aria-label': 'Dismiss' });
      const app = renderApp({ beforePopup: [start], afterPopup: [end] });
      app.reference.focus();
      app.open();
      await settle();

      (end.nextElementSibling as HTMLElement).focus();
      await settle();
      expect(document.activeElement).toBe(app.one);

      (start.previousElementSibling as HTMLElement).focus();
      await settle();
      expect(document.activeElement).toBe(app.three);
    });

    it('default behavior focuses the checked radio in a named group', async () => {
      const reference = element('button', 'reference', { id: 'reference' });
      const floating = element('div', undefined, { role: 'dialog', 'data-open': '' });
      const radioOne = element('input', 'radio-one', { type: 'radio', name: 'group' });
      const radioTwo = element('input', 'radio-two', { type: 'radio', name: 'group' });
      radioTwo.checked = true;
      floating.append(radioOne, radioTwo, element('button', 'after-radio'));
      document.body.append(reference, floating);

      attachManager(floating);
      await settle();

      expect(document.activeElement).toBe(radioTwo);
    });

    // FLT-API-05's element case: the target crosses as the index of a reference passed with the options (ADR 04
    // Amendments 2026-10-27); its C# half is open until the popup core's references array is on `main`.
    it('ref', async () => {
      const app = renderApp();

      app.open({ initialFocusElement: 0 }, { references: [app.two] });
      await settle();

      expect(document.activeElement).toBe(app.two);
    });

    it('respects autoFocus', async () => {
      const input = element('input', 'input');
      const app = renderApp({ children: [input] });

      app.floating.setAttribute('data-open', '');
      app.last.before(app.floating);
      // The browser runs autofocus when the batch inserts the element, before the manager attaches.
      input.focus();
      attachManager(app.floating);
      await settle();

      expect(document.activeElement).toBe(input);
    });

    it('keeps the frame delay for a real mouse press', async () => {
      const app = renderApp();

      app.open();
      await Promise.resolve();
      await Promise.resolve();
      expect(document.activeElement).not.toBe(app.one);

      await settle();
      expect(document.activeElement).toBe(app.one);
    });

    // Port titles: the open's resolved target as C# sends it (FLT-API-05; ADR 04 Amendments 2026-10-27).
    it('false moves no focus', async () => {
      const app = renderApp();
      app.reference.focus();

      app.open({ initialFocus: false });
      await settle();
      expect(document.activeElement).toBe(app.reference);

      app.floating.removeAttribute('data-open');
      await settle();
      app.floating.setAttribute('data-open', '');
      handles[0]!.update(JSON.stringify({ treatPopupAsFloatingElement: true, domReferenceId: 'reference', initialFocus: true }));
      app.floating.removeAttribute('data-open');
      await settle();
      app.floating.setAttribute('data-open', '');
      await settle();
      expect(document.activeElement).toBe(app.one);
    });

    it('takes an element id as the target, and the default when the id names no element', async () => {
      const app = renderApp();

      const manager = app.open({ initialFocusId: 'two' });
      await settle();
      expect(document.activeElement).toBe(app.two);

      app.reference.focus();
      manager.update({ initialFocusId: 'missing' });
      app.floating.removeAttribute('data-open');
      await settle();
      app.floating.setAttribute('data-open', '');
      await settle();

      expect(document.activeElement).toBe(app.one);
    });

    it('falls back to the default when the reference index names no element', async () => {
      const app = renderApp();

      app.open({ initialFocusElement: 3 }, { references: [app.two] });
      await settle();

      expect(document.activeElement).toBe(app.one);
    });
  });

  describe('prop: returnFocus', () => {
    it('when true', async () => {
      const app = renderApp();
      app.reference.focus();

      const manager = app.open();
      await settle();
      expect(document.activeElement).toBe(app.one);

      app.two.focus();
      manager.update({ returnFocus: false });
      expect(document.activeElement).toBe(app.two);

      await unmount(manager);
      expect(document.activeElement).not.toBe(app.reference);
    });

    it('when false', async () => {
      const app = renderApp();
      app.reference.focus();

      const manager = app.open({ returnFocus: false });
      await settle();
      expect(document.activeElement).toBe(app.one);

      // The positive half first: with return focus on, the same close returns focus to the reference.
      await unmount(manager, { returnFocus: true });
      expect(document.activeElement).toBe(app.reference);

      app.reference.focus();
      const second = app.open({ returnFocus: false });
      await settle();
      await unmount(second);

      expect(document.activeElement).not.toBe(app.reference);
    });

    it('ref', async () => {
      const wrapper = element('div');
      const target = element('input', 'focus-target');
      wrapper.append(element('input'), target, element('input'));
      document.body.append(wrapper);
      const app = renderApp();
      app.reference.focus();

      const manager = app.open({}, { references: [] });
      await settle();

      manager.update({ returnFocusElement: 0 }, [target]);
      await unmount(manager);

      expect(document.activeElement).toBe(target);
    });

    // Issue 189 (design point 10-189a (a), chosen by the user 2026-11-30): options C# changes while its attach is in flight
    // (a close's resolved return target) arrive by element, before the batch that removes the popup.
    it('port: updateByElement applies late options to the handle attached to the element, so the close returns focus to their target', async () => {
      const target = element('input', 'focus-target');
      document.body.append(target);
      const app = renderApp();
      app.reference.focus();
      const manager = app.open({});
      await settle();

      updateByElement(app.floating, JSON.stringify({ ...manager.options, returnFocusElement: 0 }), [target], [null, null]);
      app.floating.removeAttribute('data-open');
      app.floating.remove();
      manager.handle.dispose();
      await settle();

      expect(document.activeElement).toBe(target);
    });

    it('port: updateByElement before the element is attached is kept, and the attach applies it', async () => {
      const target = element('input', 'focus-target');
      document.body.append(target);
      const app = renderApp();
      app.reference.focus();

      updateByElement(app.floating, JSON.stringify({ treatPopupAsFloatingElement: true, domReferenceId: 'reference', returnFocusElement: 0 }), [target], [null, null]);
      const manager = app.open({});
      await settle();
      app.floating.removeAttribute('data-open');
      app.floating.remove();
      manager.handle.dispose();
      await settle();

      expect(document.activeElement).toBe(target);
    });

    it('return to the first focusable descendent of the reference, if the reference is not focusable', async () => {
      const reference = element('div', 'non-focusable-reference', { id: 'reference' });
      const openDialog = element('button', 'open-dialog');
      reference.append(openDialog);
      const floating = element('div', undefined, { 'data-open': '' });
      floating.append(element('button', 'close-dialog'));
      document.body.append(reference, floating);
      openDialog.focus();

      const manager = attachManager(floating);
      await settle();
      keyDown(document.activeElement!, 'Escape');

      await unmount(manager, { closeInteractionType: 'keyboard', relay: relay('escape-key', 'KeyboardEvent', 'keydown') });

      expect(document.activeElement).toBe(openDialog);
    });

    it('returns focus to reference on outside press when preventScroll is supported', async () => {
      const reference = element('button', undefined, { id: 'reference' });
      reference.textContent = 'reference';
      const floating = element('div', 'floating', { tabindex: '-1', 'data-open': '' });
      document.body.append(reference, floating);
      reference.focus();

      const manager = attachManager(floating);
      await settle();
      expect(document.activeElement).toBe(floating);

      // An engine that supports the option reads it (FloatingFocusManager.test.tsx:550-558).
      const original = HTMLElement.prototype.focus;
      HTMLElement.prototype.focus = function focus(this: HTMLElement, focusOptions?: FocusOptions) {
        void focusOptions?.preventScroll;
        original.call(this, focusOptions);
      };
      try {
        pointerDown(document.body);
        await unmount(manager, { closeInteractionType: 'mouse', relay: relay('outside-press', 'PointerEvent', 'pointerdown', 'mouse') });
      } finally {
        HTMLElement.prototype.focus = original;
      }

      expect(document.activeElement).toBe(reference);
    });

    it('does not return focus to reference on outside press when preventScroll is not supported', async () => {
      const reference = element('button', undefined, { id: 'reference' });
      const floating = element('div', 'floating', { tabindex: '-1', 'data-open': '' });
      document.body.append(reference, floating);
      reference.focus();

      const manager = attachManager(floating);
      await settle();
      expect(document.activeElement).toBe(floating);

      // jsdom's focus() never reads `preventScroll`, which is what an engine without the option looks like.
      await unmount(manager, { closeInteractionType: 'mouse', relay: relay('outside-press', 'PointerEvent', 'pointerdown', 'mouse') });

      expect(document.activeElement).not.toBe(reference);
    });

    it('passes focusVisible when returning focus after keyboard close', async () => {
      const reference = element('button', undefined, { id: 'reference' });
      const floating = element('div', 'floating', { tabindex: '-1', 'data-open': '' });
      document.body.append(reference, floating);
      reference.focus();

      const manager = attachManager(floating);
      await settle();
      expect(document.activeElement).toBe(floating);

      const focusSpy = vi.spyOn(reference, 'focus');
      keyDown(floating, 'Escape');
      await unmount(manager, { closeInteractionType: 'keyboard', relay: relay('escape-key', 'KeyboardEvent', 'keydown') });

      expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true, focusVisible: true });
    });

    it('omits focusVisible when returning focus after pointer close', async () => {
      const reference = element('button', undefined, { id: 'reference' });
      const floating = element('div', 'floating', { tabindex: '-1', 'data-open': '' });
      document.body.append(reference, floating);
      reference.focus();

      const manager = attachManager(floating);
      await settle();
      expect(document.activeElement).toBe(floating);

      const focusSpy = vi.spyOn(reference, 'focus');
      pointerDown(reference);
      await unmount(manager, { closeInteractionType: 'mouse', relay: relay('trigger-press', 'MouseEvent', 'click', 'mouse') });

      expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });
      expect(focusSpy).not.toHaveBeenCalledWith(expect.objectContaining({ focusVisible: true }));
    });

    it('port: an element inside the popup is no return target when the manager stops before the popup leaves the document', async () => {
      // C# disposes the handle before the `portal` module takes the moved popup out of the document; Base UI's cleanup runs
      // once its portal node left it, so an element focused inside the popup when the effect armed is disconnected there.
      const reference = element('button', 'reference', { id: 'reference' });
      const floating = element('div', undefined, { 'data-open': '' });
      const inside = element('button', 'inside');
      floating.append(inside);
      document.body.append(reference, floating);
      inside.focus();

      const manager = attachManager(floating, { domReferenceId: 'reference', openInteractionType: null });
      await settle();
      floating.removeAttribute('data-open');
      manager.handle.dispose();
      await settle();

      expect(document.activeElement).toBe(reference);
    });

    it('port: focus lost inside the leaving popup is no return target when what opened it is gone', async () => {
      // A menu item opened the dialog and went away with its menu; the `portal` module puts the popup back hidden before the
      // manager stops, so the field inside loses focus to the body while it is still connected.
      const trigger = element('button', 'trigger', { id: 'trigger' });
      const menu = element('div', undefined, { id: 'menu', 'data-open': '' });
      const item = element('button', 'item');
      menu.append(item);
      const floating = element('div', undefined, { 'data-open': '' });
      const field = element('input');
      floating.append(field);
      document.body.append(trigger, menu);
      trigger.focus();

      const opener = attachManager(menu);
      await settle();
      expect(document.activeElement).toBe(item);

      document.body.append(floating);
      const manager = attachManager(floating, { openInteractionType: null });
      await settle();
      expect(document.activeElement).toBe(field);
      opener.handle.dispose();
      menu.remove();
      await settle();

      field.blur();
      floating.removeAttribute('data-open');
      manager.handle.dispose();
      await settle();

      expect(document.activeElement).toBe(trigger);
    });

    // Base UI stops the manager in the commit that hides the popup (`disabled={!mounted}`); C# says so a round trip later.
    it.each([
      ['the popup', true],
      ['its positioner', false],
    ])('port: the batch that hides %s returns the focus, before C# stops the manager', async (_, treatPopupAsFloatingElement) => {
      const trigger = element('button', 'trigger', { id: 'trigger' });
      const positioner = element('div');
      const popup = element('div', undefined, { 'data-open': '' });
      const field = element('button', 'field');
      popup.append(field);
      positioner.append(popup);
      document.body.append(trigger, positioner);
      trigger.focus();
      const manager = attachManager(popup, { domReferenceId: 'trigger', treatPopupAsFloatingElement });
      await settle();
      expect(document.activeElement).toBe(field);

      popup.removeAttribute('data-open');
      await settle();
      expect(document.activeElement).toBe(field);
      (treatPopupAsFloatingElement ? popup : positioner).setAttribute('hidden', '');
      await settle();
      expect(document.activeElement).toBe(trigger);

      // The popup stays mounted and opens again: the manager works as on the first open.
      manager.update({ disabled: true });
      await settle();
      (treatPopupAsFloatingElement ? popup : positioner).removeAttribute('hidden');
      popup.setAttribute('data-open', '');
      manager.update({ disabled: false });
      await settle();
      expect(document.activeElement).toBe(field);
    });

    // The scenario suite, 2026-12-15: a confirmation dialog closed while the menu behind it still animated out, and C# stopped
    // both managers in one task, so the menu's took the focus out of the dialog that was on top.
    it('port: a popup that was left long before it goes takes no focus from the one that just returned it', async () => {
      const trigger = element('button', 'trigger', { id: 'trigger' });
      const menu = element('div', undefined, { 'data-open': '' });
      menu.append(element('button', 'item'));
      const opener = element('button', 'opener', { id: 'opener' });
      const dialog = element('div', undefined, { 'data-open': '' });
      const field = element('button', 'field');
      dialog.append(field);
      document.body.append(trigger, menu, opener);
      trigger.focus();
      const leavingMenu = attachManager(menu, { domReferenceId: 'trigger' });
      await settle();
      menu.removeAttribute('data-open');
      await settle();
      opener.focus();
      document.body.append(dialog);
      const leavingDialog = attachManager(dialog, { domReferenceId: 'opener' });
      await settle();
      expect(document.activeElement).toBe(field);

      dialog.removeAttribute('data-open');
      await settle();
      // A browser takes the focus from an element it hides; jsdom does not.
      field.blur();
      dialog.setAttribute('hidden', '');
      await settle();
      menu.setAttribute('hidden', '');
      await settle();
      leavingDialog.handle.dispose();
      leavingMenu.handle.dispose();
      await settle();
      expect(document.activeElement).toBe(opener);
    });

    // The scenario suite, 2026-12-16: Base UI's item has left the document with its menu by the time the dialog returns focus.
    it('port: a dialog a menu item opened returns focus past the item when one batch hides both', async () => {
      const trigger = element('button', 'trigger', { id: 'trigger' });
      const menu = element('div', undefined, { 'data-open': '' });
      const item = element('button', 'item');
      menu.append(item);
      const dialog = element('div', undefined, { 'data-open': '' });
      const field = element('button', 'field');
      dialog.append(field);
      document.body.append(trigger, menu);
      trigger.focus();
      attachManager(menu, { domReferenceId: 'trigger' });
      await settle();
      expect(document.activeElement).toBe(item);
      menu.removeAttribute('data-open');
      document.body.append(dialog);
      attachManager(dialog, { domReferenceId: undefined });
      await settle();
      expect(document.activeElement).toBe(field);

      dialog.removeAttribute('data-open');
      await settle();
      menu.setAttribute('hidden', '');
      dialog.setAttribute('hidden', '');
      await settle();
      expect(document.activeElement).toBe(trigger);
    });

    // Closed before the attach arrived: what C# sends next, such as the element its resolver answered, names the target.
    it('port: a popup hidden before the manager attached returns the focus when C# stops the manager', { tags: ['coverage'] }, async () => {
      const trigger = element('button', 'trigger', { id: 'trigger' });
      const target = element('input', 'target', { id: 'target' });
      const popup = element('div', undefined, { hidden: '' });
      popup.append(element('button', 'close'));
      document.body.append(trigger, target, popup);
      const manager = attachManager(popup, { domReferenceId: 'trigger' });
      await settle();
      expect(document.activeElement).toBe(document.body);

      manager.update({ returnFocusId: 'target', explicitReturnFocus: true });
      manager.handle.dispose();
      await settle();
      expect(document.activeElement).toBe(target);
    });

    it('port: a popup closed before the manager attached and hidden after it waits for the target C# sends', { tags: ['coverage'] }, async () => {
      const trigger = element('button', 'trigger', { id: 'trigger' });
      const target = element('input', 'target', { id: 'target' });
      const popup = element('div');
      const close = element('button', 'close');
      popup.append(close);
      document.body.append(trigger, target, popup);
      close.focus();
      const manager = attachManager(popup, { domReferenceId: 'trigger' });
      await settle();

      close.blur();
      popup.setAttribute('hidden', '');
      await settle();
      expect(document.activeElement).toBe(document.body);

      manager.update({ returnFocusId: 'target', explicitReturnFocus: true });
      manager.handle.dispose();
      await settle();
      expect(document.activeElement).toBe(target);
    });

    it('does not return focus while open when the reference changes', async () => {
      const first = element('button', 'first', { id: 'first' });
      const second = element('button', 'second', { id: 'second' });
      const floating = element('div', undefined, { 'data-open': '' });
      const child = element('button', 'child');
      floating.append(child, element('button', 'close'));
      document.body.append(first, second, floating);
      first.focus();

      const manager = attachManager(floating, { domReferenceId: 'first' });
      await settle();
      child.focus();

      // The return-focus arming re-arms for the new reference while the popup stays open, so the cleanup's queued
      // return focus is cancelled rather than yanking focus mid-open.
      manager.update({ domReferenceId: 'second' });
      await settle();
      expect(document.activeElement).toBe(child);

      await unmount(manager);

      // The cancelled job must not have left return focus suppressed for the real close.
      expect(document.activeElement).toBe(second);
    });

    it('returns focus to last connected element', async () => {
      const parentReference = element('button', 'parent-reference', { id: 'parent-reference' });
      const parentFloating = element('div', undefined, { 'data-open': '' });
      const parentFloatingReference = element('button', 'parent-floating-reference');
      parentFloating.append(parentFloatingReference);
      document.body.append(parentReference, parentFloating);
      parentReference.focus();

      const parent = attachManager(parentFloating, { domReferenceId: 'parent-reference' });
      await settle();
      expect(document.activeElement).toBe(parentFloatingReference);

      // The click opens the drawer and closes the parent in one commit.
      const drawer = element('div', undefined, { 'data-open': '' });
      const childReference = element('button', 'child-reference');
      drawer.append(childReference);
      document.body.append(drawer);
      const child = attachManager(drawer, { domReferenceId: null });
      await unmount(parent);
      expect(document.activeElement).toBe(childReference);

      keyDown(childReference, 'Escape');
      child.update({ closeInteractionType: 'keyboard' });
      drawer.removeAttribute('data-open');
      drawer.remove();
      child.handle.dispose();
      await settle();

      expect(document.activeElement).toBe(parentReference);
    });

    // D10 of PR 183 (MNU-DIS-04): a default-open submenu's portal content, guards included, sits inside the parent's popup until
    // the `portal` module moves it; in Base UI those guards are in the body. A guard is never the initial focus target.
    it('port: the default initial focus skips a nested portal\'s focus guard inside the popup', async () => {
      const app = renderApp({ modal: false });
      const nested = insideGuard();
      app.floating.prepend(nested);
      for (const button of [app.one, app.two, app.three]) {
        button.remove();
      }
      app.reference.focus();

      app.open({ modal: false, openInteractionType: 'mouse' });
      await settle();

      expect(document.activeElement).toBe(app.floating);
    });

    // The interim review of PR 183 (F4): any tabbable of a nested portal node not yet moved is in the body in Base UI, not
    // only its guards, so the default initial focus skips the node's content as well.
    it('port: the default initial focus skips the content of a nested portal not yet moved', async () => {
      const app = renderApp({ modal: false });
      const portal = element('div');
      portal.setAttribute('data-base-ui-portal', '');
      portal.append(element('button', 'nested-button'));
      app.floating.prepend(portal);
      app.reference.focus();

      app.open({ modal: false, openInteractionType: 'mouse' });
      await settle();

      expect(document.activeElement).toBe(app.one);
    });

    // FLT-FOC-20 has no Base UI title: a programmatic open (`null`) prefers the element focused before the open.
    it('prefers the previously focused element over the reference after a programmatic open', async () => {
      const app = renderApp();
      const elsewhere = element('button', 'elsewhere');
      document.body.append(elsewhere);
      elsewhere.focus();

      const programmatic = app.open({ openInteractionType: null });
      await settle();
      await unmount(programmatic);
      expect(document.activeElement).toBe(elsewhere);

      const byKeyboard = app.open({ openInteractionType: 'keyboard' });
      await settle();
      await unmount(byKeyboard);

      expect(document.activeElement).toBe(app.reference);
    });

    // Issue 552 (ADR 04 Amendments 2026-12-20): the popup was shown and closed again before its handle attached.
    describe('a close before the handle attached', () => {
      it('port: returns the focus to the anchor from the page itself, and to an explicit target from anywhere', async () => {
        const app = renderApp();
        returnFocus(JSON.stringify({ domReferenceId: 'reference' } satisfies FocusManagerOptions));
        await settle();
        expect(document.activeElement).toBe(app.reference);

        app.last.focus();
        returnFocus(JSON.stringify({ domReferenceId: 'reference' } satisfies FocusManagerOptions));
        await settle();
        expect(document.activeElement).toBe(app.last);

        app.floating.setAttribute('data-open', '');
        app.last.before(app.floating);
        returnFocus(JSON.stringify({ domReferenceId: 'reference', returnFocusId: 'two' } satisfies FocusManagerOptions));
        await settle();
        expect(document.activeElement).toBe(app.two);

        app.one.focus();
        returnFocus(JSON.stringify({ domReferenceId: 'reference', returnFocus: false } satisfies FocusManagerOptions));
        await settle();
        expect(document.activeElement).toBe(app.one);
      });

      it('port: a handle that never saw the popup open returns the focus once when C# says it closed', async () => {
        const app = renderApp();
        app.last.before(app.floating);
        const manager = attachManager(app.floating);
        await settle();
        expect(document.activeElement).toBe(document.body);

        manager.update({ closedBeforeAttach: true });
        await settle();
        expect(document.activeElement).toBe(app.reference);

        app.last.focus();
        manager.update({ closedBeforeAttach: true, answered: 1 });
        await settle();
        expect(document.activeElement).toBe(app.last);
        expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(0);
      });

      it('port: a handle that saw the popup open leaves the return to its close', { tags: ['coverage'] }, async () => {
        const app = renderApp();
        app.reference.focus();
        const manager = app.open({}, {});
        await settle();
        expect(document.activeElement).toBe(app.one);

        app.last.focus();
        manager.update({ closedBeforeAttach: true });
        await settle();
        expect(document.activeElement).toBe(app.last);
      });

      // The `popup` module's trigger guard moves a Tab from the trigger onto the popup's first guard.
      it('port: an inside guard focused from outside before the handle attached runs as a focus from there', async () => {
        const run = async (noted: boolean): Promise<Element | null> => {
          document.body.replaceChildren();
          const app = renderApp({ modal: false });
          const before = insideGuard();
          const portal = element('div', 'portal', { 'data-base-ui-portal': '' });
          app.floating.setAttribute('data-open', '');
          portal.append(before, app.floating);
          document.body.append(portal);
          app.reference.focus();
          if (noted) {
            noteGuardFocus(app.floating, before, app.reference);
            before.focus();
            attachManager(app.floating, { modal: false, initialFocus: false });
          } else {
            attachManager(app.floating, { modal: false, initialFocus: false });
            before.focus();
          }
          await settle();
          return document.activeElement;
        };
        const heard = await run(false);
        const testId = heard?.getAttribute('data-testid');
        expect(testId).not.toBe('reference');
        expect((await run(true))?.getAttribute('data-testid')).toBe(testId);
      });

      // ADR 04 Amendments 2026-12-23: the trigger's guard waits for the trigger's own handle, which the page may load later.
      it.each(['after', 'before'] as const)('port: the initial focus leaves a Tab that stands on the guard %s the trigger', async (side) => {
        const app = renderApp({ modal: false });
        const guard = insideGuard();
        app.reference[side](guard);
        app.reference.focus();
        guard.focus();

        app.open();
        await settle();

        expect(document.activeElement).toBe(guard);
      });

      // The second review of 2026-12-23: the focus stayed on such a guard for good, as nobody was going to run it. A Select has no
      // trigger guards, so the one beside its trigger is the portal's; and a Popover's own had run while the portal hid the popup.
      for (const [on, prepare, tags] of [
        ['the portal\'s own guard beside the trigger', (guard) => guard.setAttribute('data-type', 'outside'), ['coverage']],
        ['a trigger\'s guard that its handle has run', hearTriggerGuard, []],
      ] as [string, (guard: HTMLElement) => void, string[]][]) {
        it(`port: the initial focus takes a Tab that stands on ${on}`, { tags }, async () => {
          const app = renderApp({ modal: false });
          const guard = insideGuard();
          guard.removeAttribute('data-type');
          prepare(guard);
          app.reference.after(guard);
          app.reference.focus();
          guard.focus();

          app.open();
          await settle();

          expect(app.floating.contains(document.activeElement)).toBe(true);
        });
      }
    });
  });

  describe('prop: modal', () => {
    it('when true', async () => {
      const app = renderApp({ modal: true });

      app.open();
      await settle();

      await tab();
      expect(document.activeElement).toBe(app.two);

      await tab();
      expect(document.activeElement).toBe(app.three);

      await tab();
      expect(document.activeElement).toBe(app.one);

      await tab({ shift: true });
      expect(document.activeElement).toBe(app.three);

      await tab({ shift: true });
      expect(document.activeElement).toBe(app.two);

      await tab({ shift: true });
      expect(document.activeElement).toBe(app.one);

      await tab({ shift: true });
      expect(document.activeElement).toBe(app.three);

      await tab();
      expect(document.activeElement).toBe(app.one);
    });

    it('when false', async () => {
      const app = renderApp({ modal: false });

      const manager = app.open();
      await settle();

      await tab();
      expect(document.activeElement).toBe(app.two);

      await tab();
      expect(document.activeElement).toBe(app.three);

      await tab();

      // Focus leaving the floating element asks C# to close it.
      expect(manager.fake.reported<FocusOutCloseRequest>(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);
      expect(manager.fake.reported<FocusOutCloseRequest>(FOCUS_OUT_CLOSE_REPORT)[0]!.event).toMatchObject({ kind: 'FocusEvent', type: 'focusout' });
      expect(document.activeElement).toBe(app.last);
    });

    // FLT-FOC-06's port note of 2026-12-03: Base UI's focus-out close commits in the microtask after the focusout, so the
    // initial focus's frame finds the popup closed (`shouldFocus` reads `openRef`). C# answers the request later (a round
    // trip on Server), so the frame holds the focus until the answer: the close's batch drops it.
    it('port: a focus move out before the initial focus frame holds that focus while the focus-out close awaits C#, and the committed close drops it', async () => {
      const app = renderApp({ modal: false });
      app.reference.focus();

      const manager = app.open();
      await browserFocusMove(app.reference, app.last);
      await settle();

      expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);
      expect(document.activeElement).toBe(app.last);

      // C# answers after the close's render: the batch, then the answered counter.
      manager.popup.removeAttribute('data-open');
      await settle();
      manager.update({ answered: 1 });
      await settle();
      expect(document.activeElement).toBe(app.last);
    });

    // A consumer's cancel keeps Base UI's popup open, so its initial focus runs at the frame; here it runs at the answer.
    it('port: a focus-out close the consumer cancels runs the held initial focus at the answer', async () => {
      const app = renderApp({ modal: false });
      app.reference.focus();

      const manager = app.open();
      await browserFocusMove(app.reference, app.last);
      await settle();

      expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);
      expect(document.activeElement).toBe(app.last);

      manager.update({ answered: 1 });
      await settle();
      expect(document.activeElement).toBe(app.one);
    });

    // The review of 2026-12-03, item 2: Base UI's frame, with the popup still open, moved the focus in, and a focus move the
    // user made after it is the last word. A held initial focus runs at C#'s answer only while the focus is where it was at
    // the frame.
    it('port: a canceled focus-out close does not run the held initial focus over a focus the user moved since the frame', { tags: ['coverage'] }, async () => {
      const app = renderApp({ modal: false });
      const other = element('input', 'other');
      document.body.append(other);
      app.reference.focus();

      const manager = app.open();
      await browserFocusMove(app.reference, app.last);
      await settle();
      expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);
      other.focus();
      await settle();
      expect(document.activeElement).toBe(other);

      manager.update({ answered: 1 });
      await settle();
      expect(document.activeElement).toBe(other);
    });

    // The review of 2026-12-03, item 4: under render back-pressure on Server the closing batch can come after C#'s answer,
    // so the answer says whether the close committed (`answeredClose`), and a committed close drops the held focus whatever
    // the document still shows.
    it('port: an answer that says the focus-out close committed drops the held initial focus before the closing batch', async () => {
      const app = renderApp({ modal: false });
      app.reference.focus();

      const manager = app.open();
      await browserFocusMove(app.reference, app.last);
      await settle();
      expect(document.activeElement).toBe(app.last);

      manager.update({ answered: 1, answeredClose: true } as Partial<FocusManagerOptions>);
      await settle();
      expect(document.activeElement).toBe(app.last);
      manager.popup.removeAttribute('data-open');
      await settle();
      expect(document.activeElement).toBe(app.last);
    });

    // Issue 247 (design point 10c-4 (b) of M6 track 10, chosen by the user 2026-11-24): a reopened popup's handle attaches
    // after its render on Server; a focus-out of the reference in between, noted by the combobox input's module, is
    // replayed once by the handle's first open sync while focus is still outside, and a focus-in of the reference drops it.
    it('port: a reference focus-out noted while no handle manages it is replayed once by the next open handle, and a focus-in drops it', async () => {
      const app = renderApp({ modal: false });
      noteReferenceFocusOut(app.reference, new FocusEvent('focusout', { relatedTarget: app.last }));
      app.last.focus();
      const manager = app.open();
      await settle();
      expect(manager.fake.reported<FocusOutCloseRequest>(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);
      expect(manager.fake.reported<FocusOutCloseRequest>(FOCUS_OUT_CLOSE_REPORT)[0]!.event).toMatchObject({ type: 'focusout' });
      manager.update({});
      await settle();
      expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);
      await unmount(manager);

      noteReferenceFocusOut(app.reference, new FocusEvent('focusout', { relatedTarget: app.last }));
      dropReferenceFocusOut(app.reference);
      const reopened = app.open();
      await settle();
      expect(reopened.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(0);
    });

    // ADR 04 Amendments 2026-12-24, "what comes behind a close of a Combobox": in Base UI the popup had closed by the time the focus came
    // back to the input. Here its handle attaches after that, and the list stayed open with the text's items for the next keys.
    it.each([
      ['closes a popup', {}, 1],
      ['whose target the press named closes a popup', { related: null, pressed: true }, 1],
      ['leaves a popup open that does not close on focus-out', { closeOnFocusOut: false }, 0],
    ] as const)('port: a noted focus-out that stands %s although the focus is back at the reference', async (_, { related = undefined, pressed = false, closeOnFocusOut = true }: { related?: null; pressed?: boolean; closeOnFocusOut?: boolean }, closes) => {
      const app = renderApp({ modal: false });
      app.last.focus();
      noteReferenceFocusOut(app.reference, new FocusEvent('focusout', { relatedTarget: related === null ? null : app.last }), { stands: true, pressed: pressed ? app.last : null });
      app.reference.focus();
      returnReferenceFocus(app.reference);
      const manager = app.open({ initialFocus: false, closeOnFocusOut });
      await settle();

      expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(closes);
    });

    // Issue 247: the first open sync consumes a noted focus-out whether or not it replays it, so a handle that does not close
    // on focus-out (closeOnFocusOut: false) leaves no note for the next one.
    it('port: an open handle that does not close on focus-out still consumes a noted focus-out, so the next open handle replays nothing', async () => {
      const app = renderApp({ modal: false });
      noteReferenceFocusOut(app.reference, new FocusEvent('focusout', { relatedTarget: app.last }));
      app.last.focus();
      const kept = app.open({ closeOnFocusOut: false, initialFocus: false });
      await settle();
      expect(document.activeElement).toBe(app.last);
      expect(kept.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(0);
      await unmount(kept);

      const reopened = app.open({ initialFocus: false });
      await settle();
      expect(reopened.popup.hasAttribute('data-open')).toBe(true);
      expect(reopened.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(0);
    });

    it('closeOnFocusOut: false keeps a non-modal element open when focus leaves', async () => {
      const app = renderApp({ modal: false });

      const manager = app.open({ closeOnFocusOut: false });
      await settle();

      await tab();
      expect(document.activeElement).toBe(app.two);

      await tab();
      expect(document.activeElement).toBe(app.three);

      // Move focus out of the floating element entirely.
      await tab();

      // The positive half first: the same tab sequence with the option on asks for the close.
      expect(document.activeElement).toBe(app.last);
      expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(0);
      manager.update({ closeOnFocusOut: true });
      app.three.focus();
      await tab();
      expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);
    });

    it('clicking a nested click trigger does not suppress the next focus-out close', async () => {
      const reference = element('button', 'reference', { id: 'reference' });
      const floating = element('div', 'floating', { role: 'dialog', 'data-open': '' });
      const nestedTrigger = element('button', 'nested-trigger', { 'data-base-ui-click-trigger': '' });
      floating.append(nestedTrigger);
      const last = element('button', 'last');
      document.body.append(reference, floating, last);
      reference.focus();

      const manager = attachManager(floating, { modal: false });
      await settle();

      pointerDown(nestedTrigger);
      nestedTrigger.focus();
      await settle();

      await tab();

      expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);
      expect(document.activeElement).toBe(last);
    });

    it('false - comboboxes do not hide all other nodes', async () => {
      const reference = element('input', 'reference', { role: 'combobox', id: 'reference' });
      const btn1 = element('button', 'btn-1');
      const btn2 = element('button', 'btn-2');
      const floating = element('div', 'floating', { role: 'listbox', 'data-open': '' });
      document.body.append(reference, btn1, btn2, floating);

      attachManager(floating, { modal: false });
      await settle();

      // The marker is the only write in non-modal mode; `inert` and `aria-hidden` are never written.
      expect(btn1.hasAttribute('data-base-ui-inert')).toBe(true);
      expect(reference.hasAttribute('inert')).toBe(false);
      expect(floating.hasAttribute('inert')).toBe(false);
      expect(btn1.hasAttribute('inert')).toBe(false);
      expect(btn2.hasAttribute('inert')).toBe(false);
      expect(btn1.hasAttribute('aria-hidden')).toBe(false);
    });

    it('fallback to floating element when it has no tabbable content', async () => {
      const reference = element('button', 'reference', { id: 'reference' });
      const floating = element('div', 'floating', { tabindex: '-1', 'data-open': '' });
      document.body.append(reference, insideGuard(), floating, insideGuard());

      attachManager(floating, { modal: true });
      await settle();

      expect(document.activeElement).toBe(floating);
      await tab();
      expect(document.activeElement).toBe(floating);
      await tab({ shift: true });
      expect(document.activeElement).toBe(floating);
    });

    it('true - applies aria-hidden to outside nodes', async () => {
      const reference = element('input', 'reference', { id: 'reference' });
      const wrapper = element('div', 'outside-wrapper');
      const live = element('div', 'aria-live', { 'aria-live': 'polite' });
      const btn1 = element('button', 'btn-1');
      const btn2 = element('button', 'btn-2');
      wrapper.append(live, btn1, btn2);
      const floating = element('div', 'floating', { tabindex: '-1', 'data-open': '' });
      document.body.append(reference, wrapper, floating);

      const manager = attachManager(floating);
      await settle();

      expect(reference.getAttribute('aria-hidden')).toBe('true');
      expect(floating.hasAttribute('aria-hidden')).toBe(false);
      expect(live.hasAttribute('aria-hidden')).toBe(false);
      expect(btn1.getAttribute('aria-hidden')).toBe('true');
      expect(btn2.getAttribute('aria-hidden')).toBe('true');

      await unmount(manager);

      expect(reference.hasAttribute('aria-hidden')).toBe(false);
      expect(live.hasAttribute('aria-hidden')).toBe(false);
      expect(btn1.hasAttribute('aria-hidden')).toBe(false);
      expect(btn2.hasAttribute('aria-hidden')).toBe(false);
    });

    // Issue 139 (design point 10-139b (a'), "Portal order", chosen by the user 2026-11-28): Base UI marks at the open's
    // commit, before a later modal exists. The port marks at the handle's attach, so two modals opened before the module's
    // first load are both rendered and open when they attach; the one whose portal comes later stays exposed to the
    // older's marking, and the older is marked by the newer's.
    it('port: a modal that attaches after another stays outside the older modal\'s marking (issue 139)', async () => {
      const referenceA = element('button', 'reference-a', { id: 'reference-a' });
      const referenceB = element('button', 'reference-b', { id: 'reference-b' });
      const outside = element('button', 'outside');
      const floatingA = element('div', 'floating-a', { tabindex: '-1', 'data-open': '' });
      const floatingB = element('div', 'floating-b', { tabindex: '-1', 'data-open': '' });
      document.body.append(referenceA, referenceB, outside, floatingA, floatingB);

      const older = attachManager(floatingA, { domReferenceId: 'reference-a' });
      const newer = attachManager(floatingB, { domReferenceId: 'reference-b' });
      await settle();

      expect(floatingB.hasAttribute('aria-hidden')).toBe(false);
      expect(floatingB.hasAttribute('data-base-ui-inert')).toBe(false);
      expect(floatingA.getAttribute('aria-hidden')).toBe('true');
      expect(outside.getAttribute('aria-hidden')).toBe('true');

      await unmount(newer);

      expect(floatingB.hasAttribute('aria-hidden')).toBe(false);
      expect(floatingA.hasAttribute('aria-hidden')).toBe(false);
      expect(outside.getAttribute('aria-hidden')).toBe('true');

      await unmount(older);

      expect(outside.hasAttribute('aria-hidden')).toBe(false);
    });

    // Issue 139 (design point 10-139b (a'), "Portal order", chosen by the user 2026-11-28): the newer modal is the one
    // whose portal comes later in the document, as a modal mounts its portal at its open. On Server the handles of two
    // modals opened before the module's first load attach in any order once it arrives.
    it('port: a modal whose portal comes later stays outside an earlier one\'s marking whichever attaches first (issue 139)', async () => {
      const referenceA = element('button', 'reference-a', { id: 'reference-a' });
      const referenceB = element('button', 'reference-b', { id: 'reference-b' });
      const outside = element('button', 'outside');
      const floatingA = element('div', 'floating-a', { tabindex: '-1', 'data-open': '' });
      const floatingB = element('div', 'floating-b', { tabindex: '-1', 'data-open': '' });
      document.body.append(referenceA, referenceB, outside, floatingA, floatingB);

      const newer = attachManager(floatingB, { domReferenceId: 'reference-b' });
      const older = attachManager(floatingA, { domReferenceId: 'reference-a' });
      await settle();

      expect(floatingB.hasAttribute('aria-hidden')).toBe(false);
      expect(floatingB.hasAttribute('data-base-ui-inert')).toBe(false);
      expect(floatingA.getAttribute('aria-hidden')).toBe('true');
      expect(outside.getAttribute('aria-hidden')).toBe('true');

      await unmount(newer);
      await unmount(older);

      expect(outside.hasAttribute('aria-hidden')).toBe(false);
      expect(floatingA.hasAttribute('aria-hidden')).toBe(false);
    });

    // PR 420's verifier: with the module loaded, a kept-mounted modal whose element comes earlier in the document and
    // opens from inside an open modal is the newer one; it marks the open modal, as on main and in Base UI. Coverage: it
    // passes on main and guards against ordering by document position alone (10-139c), which fails it.
    it('port: a kept-mounted modal earlier in the document that opens after another marks it (issue 139)', { tags: ['coverage'] }, async () => {
      const referenceA = element('button', 'reference-a', { id: 'reference-a' });
      const referenceB = element('button', 'reference-b', { id: 'reference-b' });
      const floatingB = element('div', 'floating-b', { tabindex: '-1' });
      const floatingA = element('div', 'floating-a', { tabindex: '-1', 'data-open': '' });
      document.body.append(referenceA, referenceB, floatingB, floatingA);

      const older = attachManager(floatingA, { domReferenceId: 'reference-a' });
      await settle();
      floatingB.setAttribute('data-open', '');
      const newer = attachManager(floatingB, { domReferenceId: 'reference-b' });
      await settle();

      expect(floatingA.getAttribute('aria-hidden')).toBe('true');
      expect(floatingA.hasAttribute('data-base-ui-inert')).toBe(true);

      await unmount(newer);
      await unmount(older);
    });

    // `getInsideElements` crosses as references (or ids) the options name.
    it('true - keeps supplied inside elements outside the floating node exposed to assistive tech', async () => {
      const reference = element('input', 'reference', { id: 'reference' });
      const wrapper = element('div', 'outside-wrapper');
      wrapper.append(element('button', 'outside-button'));
      const floating = element('div', 'floating', { tabindex: '-1', 'data-open': '' });
      const dismiss = element('button', 'dismiss');
      document.body.append(reference, wrapper, floating, dismiss);

      attachManager(floating, { insideElements: [0] }, { references: [dismiss] });
      await settle();

      expect(floating.hasAttribute('aria-hidden')).toBe(false);
      expect(dismiss.hasAttribute('aria-hidden')).toBe(false);
      expect(wrapper.getAttribute('aria-hidden')).toBe('true');
    });

    it('false - does not apply inert to outside nodes', async () => {
      const reference = element('input', 'reference', { id: 'reference' });
      const wrapper = element('div', 'outside-wrapper');
      const live = element('div', 'aria-live', { 'aria-live': 'polite' });
      const btn1 = element('button', 'btn-1');
      const btn2 = element('button', 'btn-2');
      wrapper.append(live, btn1, btn2);
      const floating = element('div', 'floating', { role: 'listbox', 'data-open': '' });
      document.body.append(reference, wrapper, floating);

      const manager = attachManager(floating, { modal: false });
      await settle();

      expect(floating.hasAttribute('inert')).toBe(false);
      expect(live.hasAttribute('inert')).toBe(false);
      expect(btn1.hasAttribute('inert')).toBe(false);
      expect(btn2.hasAttribute('inert')).toBe(false);
      expect(reference.hasAttribute('data-base-ui-inert')).toBe(true);
      expect(wrapper.hasAttribute('data-base-ui-inert')).toBe(true);
      expect(btn1.hasAttribute('data-base-ui-inert')).toBe(false);
      expect(btn2.hasAttribute('data-base-ui-inert')).toBe(false);

      await unmount(manager);

      expect(reference.hasAttribute('data-base-ui-inert')).toBe(false);
      expect(wrapper.hasAttribute('data-base-ui-inert')).toBe(false);
      expect(btn1.hasAttribute('data-base-ui-inert')).toBe(false);
      expect(btn2.hasAttribute('data-base-ui-inert')).toBe(false);
    });

    it('false - keeps marker on top-level outside ancestor when reference has siblings', async () => {
      const wrapper = element('div', 'outside-wrapper');
      const reference = element('input', 'reference', { id: 'reference' });
      const btn1 = element('button', 'btn-1');
      const btn2 = element('button', 'btn-2');
      const nested = element('div', 'nested-wrapper');
      const nestedBtn = element('button', 'nested-btn');
      nested.append(nestedBtn);
      wrapper.append(reference, btn1, btn2, nested);
      const sibling = element('div', 'outside-sibling');
      const floating = element('div', 'floating', { role: 'listbox', 'data-open': '' });
      document.body.append(wrapper, sibling, floating);

      const manager = attachManager(floating, { modal: false });
      await settle();

      expect(floating.hasAttribute('inert')).toBe(false);
      expect(wrapper.hasAttribute('data-base-ui-inert')).toBe(true);
      expect(sibling.hasAttribute('data-base-ui-inert')).toBe(true);
      expect(reference.hasAttribute('data-base-ui-inert')).toBe(false);
      expect(btn1.hasAttribute('data-base-ui-inert')).toBe(false);
      expect(btn2.hasAttribute('data-base-ui-inert')).toBe(false);
      expect(nested.hasAttribute('data-base-ui-inert')).toBe(false);
      expect(nestedBtn.hasAttribute('data-base-ui-inert')).toBe(false);

      await unmount(manager);

      expect(wrapper.hasAttribute('data-base-ui-inert')).toBe(false);
      expect(sibling.hasAttribute('data-base-ui-inert')).toBe(false);
    });

    it('trapped combobox prevents focus moving outside floating element', async () => {
      const reference = element('input', 'input', { role: 'combobox', id: 'reference' });
      const floating = element('div', 'floating', { role: 'listbox', 'data-open': '' });
      const inside = element('button', 'inside');
      floating.append(inside);
      const outside = element('button', 'outside');
      document.body.append(reference, insideGuard(), floating, insideGuard(), outside);
      reference.focus();

      attachManager(floating, { modal: true });
      await settle();
      expect(document.activeElement).toBe(inside);

      await tab();
      expect(document.activeElement).not.toBe(outside);
      expect(document.activeElement).toBe(inside);
    });
  });

  // The untrapped typeable combobox (FloatingFocusManager.tsx:295, 340-363, 545-566, 620-660, 1003; M5 track 2): a typeable
  // `role="combobox"` reference with `initialFocus` false keeps focus on the input; no inside guards render (FLT-DOM-15),
  // a focus-out closes in the microtask whatever was focused before (FLT-FOC-11), Tab is never prevented (FLT-KEY-04), and
  // the outside is hidden from assistive technology with the anchor kept in the control set (FLT-ARIA-01, ARIA-03).
  describe('the untrapped typeable combobox', () => {
    function renderCombobox() {
      const input = element('input', 'input', { role: 'combobox', id: 'reference' });
      const floating = element('div', 'floating', { role: 'listbox', 'data-open': '' });
      const one = element('button', 'one', { tabindex: '-1' });
      floating.append(one);
      const after = element('button', 'after');
      document.body.append(input, floating, after);
      return { input, floating, after };
    }

    it('floating element closes upon tabbing out of modal combobox', async () => {
      const { input, floating, after } = renderCombobox();
      input.focus();
      const manager = attachManager(floating, { modal: true, initialFocus: false });
      await settle();
      expect(document.activeElement).toBe(input);

      await tab();

      expect(document.activeElement).toBe(after);
      expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);
    });

    it('untrapped typeable combobox closes on second tab sequence (click -> tab -> click -> tab)', async () => {
      const { input, floating, after } = renderCombobox();
      input.focus();
      const first = attachManager(floating, { modal: true, initialFocus: false });
      await settle();
      await tab();
      expect(document.activeElement).toBe(after);
      expect(first.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);
      await unmount(first);

      const reopened = element('div', 'floating', { role: 'listbox', 'data-open': '' });
      reopened.append(element('button', 'one', { tabindex: '-1' }));
      after.before(reopened);
      input.focus();
      const second = attachManager(reopened, { modal: true, initialFocus: false });
      await settle();
      expect(document.activeElement).toBe(input);

      await tab();

      expect(document.activeElement).toBe(after);
      expect(second.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);
    });

    it('untrapped combobox creates non-modal focus management', async () => {
      const input = element('input', 'input', { role: 'combobox', id: 'reference' });
      const floating = element('div', 'floating', { role: 'listbox', 'data-open': '' });
      const one = element('button', 'one');
      const two = element('button', 'two');
      floating.append(one, two);
      const outside = element('button', 'outside');
      document.body.append(input, floating, outside);
      input.focus();
      attachManager(floating, { modal: false, initialFocus: false });
      await settle();
      expect(document.activeElement).toBe(input);

      // The outside is hidden from assistive technology as in the modal case, the anchor kept in the control set.
      expect([outside.getAttribute('aria-hidden'), input.hasAttribute('aria-hidden')]).toEqual(['true', false]);

      await tab();
      expect(document.activeElement).toBe(one);
      await tab({ shift: true });
      expect(document.activeElement).toBe(input);
    });
  });

  describe('prop: disabled', () => {
    it('true -> false', async () => {
      const reference = element('button', 'reference', { id: 'reference' });
      const floating = element('div', 'floating', { role: 'dialog', 'data-open': '' });
      document.body.append(reference, floating);

      const manager = attachManager(floating, { disabled: true });
      await settle();
      expect(document.activeElement).not.toBe(floating);

      manager.update({ disabled: false });
      await settle();

      expect(document.activeElement).toBe(floating);
    });

    it('when false', async () => {
      const reference = element('button', 'reference', { id: 'reference' });
      const floating = element('div', 'floating', { tabindex: '-1', 'data-open': '' });
      document.body.append(reference, floating);

      attachManager(floating, { disabled: false });
      await settle();

      expect(document.activeElement).toBe(floating);
    });

    it('supports keepMounted behavior', async () => {
      const reference = element('button', 'reference', { id: 'reference' });
      const floating = element('div', 'floating');
      const child = element('button', 'child');
      floating.append(child);
      const after = element('button', 'after');
      document.body.append(reference, floating, after);

      const manager = attachManager(floating, { disabled: true, modal: false });
      await settle();
      expect(document.activeElement).not.toBe(floating);

      reference.focus();
      manager.update({ disabled: false });
      floating.setAttribute('data-open', '');
      await settle();
      expect(document.activeElement).toBe(child);

      await tab();
      expect(document.activeElement).toBe(after);

      // Tabbing out closed it (a request C# commits): the close's options, then the batch.
      expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);
      manager.update({ disabled: true });
      floating.removeAttribute('data-open');
      await settle();

      await tab({ shift: true });
      reference.focus();
      manager.update({ disabled: false, openInteractionType: 'mouse' });
      floating.setAttribute('data-open', '');
      await settle();
      expect(document.activeElement).toBe(child);

      keyDown(child, 'Escape');
      manager.update({ disabled: true, closeInteractionType: 'keyboard', relay: relay('escape-key', 'KeyboardEvent', 'keydown') });
      floating.removeAttribute('data-open');
      await settle();

      expect(document.activeElement).toBe(reference);
    });

    it('treats a returnFocus resolver returning true as explicit', async () => {
      const reference = element('button', 'reference', { id: 'reference' });
      const close = element('button', 'close');
      const floating = element('div', undefined, { 'data-open': '' });
      const child = element('button', 'child');
      floating.append(child);
      document.body.append(reference, close, floating);
      reference.focus();

      // C# resolved the function to `true` and marks it explicit, as Base UI counts a function.
      const manager = attachManager(floating, { returnFocus: true, explicitReturnFocus: true });
      await settle();
      expect(document.activeElement).toBe(child);

      close.focus();
      await unmount(manager);

      expect(document.activeElement).toBe(reference);
    });

    it('uses the latest explicitReturnFocus value without moving focus while open', async () => {
      const reference = element('button', 'reference', { id: 'reference' });
      const close = element('button', 'close');
      const floating = element('div', undefined, { 'data-open': '' });
      const child = element('button', 'child');
      floating.append(child);
      document.body.append(reference, close, floating);
      reference.focus();

      const manager = attachManager(floating, { explicitReturnFocus: true, modal: false, closeOnFocusOut: false });
      await settle();
      expect(document.activeElement).toBe(child);

      manager.update({ explicitReturnFocus: false });
      expect(document.activeElement).toBe(child);

      close.focus();
      await unmount(manager);
      expect(document.activeElement).toBe(close);
    });
  });

  // FLT-FOC-10's two titles are restated (dated note on FLT-FOC-10): the close type is classified in C# from the
  // request's snapshot and the type this module records; here, the recording and its reset per open session.
  describe('the recorded interaction type', () => {
    it('resets close modality between keep-mounted open sessions', async () => {
      const reference = element('button', 'reference', { id: 'reference' });
      const floating = element('div');
      const child = element('button', 'child');
      floating.append(child);
      document.body.append(reference, floating);

      const manager = attachManager(floating, { disabled: true });
      manager.update({ disabled: false });
      floating.setAttribute('data-open', '');
      await settle();
      expect(document.activeElement).toBe(child);

      keyDown(child, 'Escape');
      expect(manager.fake.reported<InteractionTypeChange>(INTERACTION_TYPE_REPORT).map((r) => r.type)).toEqual(['keyboard']);
      manager.update({ disabled: true, closeInteractionType: 'keyboard' });
      floating.removeAttribute('data-open');
      await settle();

      manager.update({ disabled: false });
      floating.setAttribute('data-open', '');
      await settle();

      // The new session starts empty, so a programmatic close classifies as `''`, not as the last session's keyboard.
      expect(manager.fake.reported<InteractionTypeChange>(INTERACTION_TYPE_REPORT).map((r) => r.type)).toEqual(['keyboard', '']);

      pointerDown(reference, 'mouse');
      expect(manager.fake.reported<InteractionTypeChange>(INTERACTION_TYPE_REPORT).map((r) => r.type)).toEqual(['keyboard', '', 'mouse']);
    });

    // Base UI reopens from a layout effect, a second commit that its act() flushes after the return job's microtask.
    // In the port the reopen is a later message (Server) or a later render (WebAssembly), so the job has already
    // captured the close's type when the reopen's options reset the recording (dated note on FLT-FOC-10).
    it('preserves keyboard close modality when reopening before focus restoration', async () => {
      const reference = element('button', 'reference', { id: 'reference' });
      const floating = element('div');
      const child = element('button', 'child');
      floating.append(child);
      document.body.append(reference, floating);
      reference.focus();

      const manager = attachManager(floating, { disabled: true });
      manager.update({ disabled: false });
      floating.setAttribute('data-open', '');
      await settle();
      expect(document.activeElement).toBe(child);

      const focusSpy = vi.spyOn(reference, 'focus');
      keyDown(child, 'Escape');
      manager.update({ disabled: true, closeInteractionType: 'keyboard' });
      floating.removeAttribute('data-open');
      // The reopen's render clears the close type before the job runs; the job keeps the type it captured.
      manager.update({ closeInteractionType: null });
      await Promise.resolve();
      manager.update({ disabled: false, openInteractionType: 'mouse' });
      floating.setAttribute('data-open', '');
      await settle();

      expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true, focusVisible: true });
      expect(floating.hasAttribute('data-open')).toBe(true);
      expect(document.activeElement).toBe(child);
    });

    it('reports a recorded type once per change', async () => {
      const app = renderApp();

      const manager = app.open();
      await settle();

      pointerDown(app.one, 'touch');
      pointerDown(app.two, 'touch');
      keyDown(app.two, 'a');
      keyDown(app.two, 'b');
      pointerDown(app.two, '');

      // An empty pointer type is a keyboard or assistive press (FloatingFocusManager.tsx:386-387).
      expect(manager.fake.reported<InteractionTypeChange>(INTERACTION_TYPE_REPORT).map((r) => r.type)).toEqual(['touch', 'keyboard']);
    });
  });

  describe('Navigation', () => {
    // The `useHover` shim becomes a hover open and close carried by the relay (dated note on FLT-FOC-08).
    it('does not focus reference when hovering it', async () => {
      const app = renderApp({ modal: false });

      const manager = app.open({ initialFocus: false, openInteractionType: 'mouse' });
      await settle();
      await unmount(manager, { closeInteractionType: 'mouse', relay: relay('trigger-hover', 'MouseEvent', 'mouseleave', 'mouse') });

      // The positive half: a press close of the same popup returns focus.
      const pressed = app.open({ initialFocus: false });
      app.one.focus();
      await settle();
      await unmount(pressed, { relay: relay('trigger-press', 'MouseEvent', 'click', 'mouse') });
      expect(document.activeElement).toBe(app.reference);

      app.reference.blur();
      const hovered = app.open({ initialFocus: false, openInteractionType: 'mouse' });
      await settle();
      await unmount(hovered, { relay: relay('trigger-hover', 'MouseEvent', 'mouseleave', 'mouse') });

      expect(document.activeElement).not.toBe(app.reference);
    });

    it('returns focus to reference when floating element was opened by hover but is closed by esc key', async () => {
      const app = renderApp({ modal: false });

      const manager = app.open({ openInteractionType: 'mouse' });
      await settle();
      keyDown(document.activeElement!, 'Escape');
      await unmount(manager, { closeInteractionType: 'keyboard', relay: relay('escape-key', 'KeyboardEvent', 'keydown') });

      expect(document.activeElement).toBe(app.reference);
    });

    it('returns focus to reference when floating element was opened by hover but is closed by an explicit close button', async () => {
      const app = renderApp({ modal: false });

      const manager = app.open({ openInteractionType: 'mouse' });
      await settle();
      app.three.focus();
      keyDown(app.three, 'Enter');
      await unmount(manager, { closeInteractionType: 'keyboard', relay: relay('none', 'MouseEvent', 'click') });

      expect(document.activeElement).toBe(app.reference);
    });

    it('focus does not return to reference when floating element is triggered by hover', async () => {
      const app = renderApp({ modal: false });
      app.reference.focus();

      const manager = app.open({ openInteractionType: 'mouse' });
      await settle();
      expect(document.activeElement).toBe(app.one);

      await unmount(manager, { closeInteractionType: 'mouse', relay: relay('trigger-hover', 'MouseEvent', 'mouseleave', 'mouse') });

      expect(document.activeElement).not.toBe(app.reference);
    });
  });

  describe('prop: restoreFocus', () => {
    it('restores focus to the nearest tabbable element when the focused element becomes hidden', async () => {
      const reference = element('button', 'reference', { id: 'reference' });
      const floating = element('div', 'floating', { tabindex: '-1', 'data-open': '' });
      const one = element('button');
      const two = element('button', undefined, { id: 'two' });
      const three = element('button');
      floating.append(one, two, three);
      document.body.append(reference, floating);

      attachManager(floating, { restoreFocus: 'tabbable', initialFocusId: 'two' });
      await settle();
      expect(document.activeElement).toBe(two);

      document.body.tabIndex = -1;
      two.style.visibility = 'hidden';
      document.body.focus();
      await settle();

      expect(document.activeElement).toBe(three);
    });

    // Port title: `'popup'` restores to the floating element itself, again on the next frame (FLT-FOC-12).
    it('popup: restores focus to the popup when the focused element becomes hidden', async () => {
      const reference = element('button', 'reference', { id: 'reference' });
      const floating = element('div', 'floating', { 'data-open': '', tabindex: '-1' });
      const two = element('button', undefined, { id: 'two' });
      floating.append(element('button'), two, element('button'));
      document.body.append(reference, floating);

      attachManager(floating, { restoreFocus: 'popup', initialFocusId: 'two' });
      await settle();
      expect(document.activeElement).toBe(two);

      document.body.tabIndex = -1;
      two.style.visibility = 'hidden';
      document.body.focus();
      await settle();

      expect(document.activeElement).toBe(floating);
    });
  });

  describe('the managed tabindex', () => {
    it('floating element with no focusable elements and no listbox role gets tabIndex=0 when initialFocus is -1', async () => {
      const reference = element('button', 'reference', { id: 'reference' });
      const floating = element('div', 'floating', { role: 'dialog', 'data-open': '' });
      document.body.append(reference, floating);

      attachManager(floating, { initialFocus: false });
      await settle();

      expect(floating.getAttribute('tabindex')).toBe('0');
    });

    it('floating element with managed tabIndex is downgraded once content becomes tabbable', async () => {
      const reference = element('button', 'reference', { id: 'reference' });
      const floating = element('div', 'floating', { role: 'dialog', 'data-open': '' });
      document.body.append(reference, floating);

      attachManager(floating, { initialFocus: false });
      await settle();
      expect(floating.getAttribute('tabindex')).toBe('0');

      // C# renders tabbable content; a focus-out of the anchor re-runs the management (FLT-DOM-17).
      floating.append(element('button', 'inside'));
      reference.focus();
      reference.blur();
      await settle();

      expect(floating.getAttribute('tabindex')).toBe('-1');
    });

    it('floating element with listbox role ignores tabIndex setting', async () => {
      const reference = element('button', 'reference', { id: 'reference' });
      const floating = element('div', 'floating', { role: 'listbox', 'data-open': '' });
      document.body.append(reference, floating);

      // The positive half first: the same element with a dialog role is managed.
      floating.setAttribute('role', 'dialog');
      const managed = attachManager(floating, { initialFocus: false });
      await settle();
      expect(floating.getAttribute('tabindex')).toBe('0');
      managed.handle.dispose();
      floating.removeAttribute('tabindex');
      floating.removeAttribute('data-tabindex');
      floating.setAttribute('role', 'listbox');

      attachManager(floating, { initialFocus: false });
      await settle();

      expect(floating.hasAttribute('tabindex')).toBe(false);
    });

    it('handles manual tabindex on dialog floating element', async () => {
      const reference = element('button', 'reference', { id: 'reference' });
      const floating = element('div', 'floating', { role: 'dialog', tabindex: '-1', 'data-open': '' });
      document.body.append(reference, floating);

      attachManager(floating, { initialFocus: false });
      await settle();

      expect(floating.getAttribute('tabindex')).toBe('-1');
      expect(floating.hasAttribute('data-tabindex')).toBe(false);
    });
  });

  it('focus is placed on element with floating props when floating element is a wrapper', async () => {
    const reference = element('button', undefined, { id: 'reference' });
    const outer = element('div', 'outer');
    const inner = element('div', 'inner', { role: 'dialog', 'data-base-ui-focusable': '', 'data-open': '' });
    outer.append(inner);
    document.body.append(reference, outer);

    // The handle is on the popup (inner); its parent is the floating element.
    attachManager(inner, { treatPopupAsFloatingElement: false });
    await settle();

    expect(document.activeElement).toBe(inner);
  });

  // Port titles: the open state is read from the applied batch (ADR 04 Amendments 2026-10-27).
  describe('the open input', () => {
    it('releases the marking in the batch that removes data-open, with no update', async () => {
      const app = renderApp();
      const outside = element('div', 'outside');
      document.body.append(outside);

      app.open();
      await settle();
      expect(outside.getAttribute('aria-hidden')).toBe('true');
      expect(outside.hasAttribute('data-base-ui-inert')).toBe(true);

      app.floating.removeAttribute('data-open');
      await Promise.resolve();

      expect(outside.hasAttribute('aria-hidden')).toBe(false);
      expect(outside.hasAttribute('data-base-ui-inert')).toBe(false);
    });

    it('marks in the batch that renders data-open on an attached popup, before any update', async () => {
      const reference = element('button', 'reference', { id: 'reference' });
      const floating = element('div', 'floating');
      floating.append(element('button'));
      const outside = element('div', 'outside');
      document.body.append(reference, floating, outside);
      attachManager(floating);
      await settle();
      expect(outside.hasAttribute('aria-hidden')).toBe(false);

      floating.setAttribute('data-open', '');
      await Promise.resolve();

      expect(outside.getAttribute('aria-hidden')).toBe('true');
    });

    // ADR 01 and ADR 04 Amendments 2026-10-27 (design point 1, chosen by the user): return focus also runs when the batch
    // removes the popup, before C# disposes the handle a round trip later on Server.
    it('returns focus in the batch that removes the popup, before the handle is disposed', async () => {
      const app = renderApp();
      app.reference.focus();

      const manager = app.open();
      await settle();
      expect(document.activeElement).toBe(app.one);

      manager.update({ closeInteractionType: 'keyboard' });
      const focusSpy = vi.spyOn(app.reference, 'focus');
      for (const guard of Array.from(document.querySelectorAll('[data-base-ui-focus-guard]'))) {
        guard.remove();
      }
      app.floating.removeAttribute('data-open');
      app.floating.remove();
      await settle();

      expect(document.activeElement).toBe(app.reference);
      expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true, focusVisible: true });
      manager.handle.dispose();
      await settle();
      expect(focusSpy).toHaveBeenCalledTimes(1);
    });

    it('a late update cannot reopen what a newer batch closed', async () => {
      const app = renderApp();
      const outside = element('div', 'outside');
      document.body.append(outside);
      app.reference.focus();

      const manager = app.open();
      await settle();
      app.floating.removeAttribute('data-open');
      await settle();
      app.reference.focus();

      // The update that carried the open arrives after the batch that closed it.
      manager.update({ initialFocusId: 'two', openInteractionType: 'keyboard' });
      await settle();

      expect(outside.hasAttribute('aria-hidden')).toBe(false);
      expect(document.activeElement).toBe(app.reference);
    });

    it('a disabled open takes no focus and marks nothing when its options precede the batch', async () => {
      const reference = element('button', 'reference', { id: 'reference' });
      const floating = element('div', 'floating');
      floating.append(element('button', 'inside'));
      const outside = element('div', 'outside');
      document.body.append(reference, floating, outside);
      reference.focus();
      const manager = attachManager(floating, { disabled: true });

      // A hover-opened Popover passes `disabled` (PopoverPopup.tsx:112).
      manager.update({ disabled: true, openInteractionType: 'mouse' });
      floating.setAttribute('data-open', '');
      await settle();
      expect(document.activeElement).toBe(reference);
      expect(outside.hasAttribute('aria-hidden')).toBe(false);

      manager.update({ disabled: false });
      await settle();

      expect(document.activeElement).toBe(byTestId('inside'));
      expect(outside.getAttribute('aria-hidden')).toBe('true');
    });
  });

  // The attach-order rule (design point 1's composite clause): composite items render `tabindex="-1"` until the
  // `composite` module attaches, so a group whose module attaches after initial focus chose its default is re-picked
  // once, while focus is still where initial focus put it.
  describe('a composite tab stop written after initial focus', () => {
    function renderGroupPopup() {
      const reference = element('button', 'reference', { id: 'reference' });
      const floating = element('div', 'floating', { tabindex: '-1', 'data-open': '' });
      const root = element('div', undefined, { id: 'group-root' });
      const items = ['1', '2'].map((id) => element('div', `item-${id}`, { id: `group-item-${id}`, tabindex: '-1' }));
      root.append(...items);
      const after = element('button', 'after-group');
      floating.append(root, after);
      document.body.append(reference, floating);
      const attachGroup = () =>
        handles.push(
          attachComposite(
            root,
            JSON.stringify({
              orientation: 'both',
              loopFocus: true,
              enableHomeAndEndKeys: false,
              stopEventPropagation: true,
              highlightItemOnHover: false,
              modifierKeys: [],
              direction: 'ltr',
              selectOnNavigation: false,
              reportFocusLeave: false,
              reportHighlight: false,
              items: items.map((item) => ({ id: item.id, tabIndex: null })),
            } satisfies CompositeOptions),
            createFakeTwin().twin,
          ),
        );
      return { reference, floating, items, after, attachGroup };
    }

    it('moves initial focus onto the group tab stop the composite writes after the frame', async () => {
      const popup = renderGroupPopup();
      popup.reference.focus();

      attachManager(popup.floating);
      await settle();
      expect(document.activeElement).toBe(popup.after);

      popup.attachGroup();
      await settle();

      expect(popup.items[0]!.getAttribute('tabindex')).toBe('0');
      expect(document.activeElement).toBe(popup.items[0]);
    });

    it('re-picks at most once, and not after the user has interacted', async () => {
      const first = renderGroupPopup();
      first.reference.focus();
      const firstManager = attachManager(first.floating);
      await settle();
      first.attachGroup();
      await settle();
      expect(document.activeElement).toBe(first.items[0]);

      // A later tabindex write inside the popup (the composite moving its tab stop) is not a second re-pick.
      first.items[0]!.setAttribute('tabindex', '-1');
      first.items[1]!.setAttribute('tabindex', '0');
      await settle();
      expect(document.activeElement).toBe(first.items[0]);
      firstManager.handle.dispose();
      document.body.replaceChildren();

      const second = renderGroupPopup();
      second.reference.focus();
      attachManager(second.floating);
      await settle();
      expect(document.activeElement).toBe(second.after);

      keyDown(second.after, 'a');
      second.attachGroup();
      await settle();
      expect(second.items[0]!.getAttribute('tabindex')).toBe('0');
      expect(document.activeElement).toBe(second.after);
    });

    // Issue 221 (MNU-PTR-12's submenu-trigger title on WebAssembly; option (a), settled by the orchestrator 2026-11-11): a
    // hover inside the popup is an interaction. A submenu that opened on that hover renders its trigger `tabindex="0"`
    // long after initial focus, and the re-pick moved focus there, which highlighted it.
    it('port: a pointer move inside the popup counts as an interaction, and one outside it does not', async () => {
      const outside = renderGroupPopup();
      outside.reference.focus();
      attachManager(outside.floating);
      await settle();
      expect(document.activeElement).toBe(outside.after);

      pointerMove(outside.reference);
      outside.attachGroup();
      await settle();
      expect(document.activeElement).toBe(outside.items[0]);
      document.body.replaceChildren();

      const inside = renderGroupPopup();
      inside.reference.focus();
      attachManager(inside.floating);
      await settle();
      expect(document.activeElement).toBe(inside.after);

      pointerMove(inside.items[1]!);
      inside.attachGroup();
      await settle();
      expect(inside.items[0]!.getAttribute('tabindex')).toBe('0');
      expect(document.activeElement).toBe(inside.after);
    });
  });

  // FLT-ARIA-01's hover title: the `useHover` shim becomes a hover open carried by the relay (dated note on FLT-ARIA-01).
  it('uses aria-hidden instead of inert on outside nodes if opened with hover and modal=true', async () => {
    const reference = element('button', 'reference', { id: 'reference' });
    const floating = element('div', 'floating', { tabindex: '-1', 'data-open': '' });
    const outside = element('button');
    outside.textContent = 'outside';
    document.body.append(reference, floating, outside);

    attachManager(floating, { openInteractionType: 'mouse', relay: relay('trigger-hover', 'MouseEvent', 'mouseenter', 'mouse') });
    await settle();

    expect(outside.hasAttribute('inert')).toBe(false);
    expect(outside.getAttribute('aria-hidden')).toBe('true');
  });

  // The options the families pass, each at the lowest layer that observes it.
  describe('the element and selector options', () => {
    it('keeps the trigger focus guards and the anchor exposed, and a focus that moves to the after-guard closes nothing', async () => {
      const triggerBefore = insideGuard();
      triggerBefore.setAttribute('data-type', 'trigger');
      const reference = element('button', 'reference', { id: 'reference' });
      const triggerAfter = insideGuard();
      triggerAfter.setAttribute('data-type', 'trigger');
      const outside = element('button', 'outside');
      const floating = element('div', 'floating', { tabindex: '-1', 'data-open': '' });
      const inside = element('button', 'inside');
      floating.append(inside);
      document.body.append(triggerBefore, reference, triggerAfter, outside, floating);

      const manager = attachManager(floating, { triggerFocusGuards: true, modal: false });
      await settle();
      expect(document.activeElement).toBe(inside);

      triggerAfter.focus();
      await settle();
      expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(0);
      inside.focus();
      outside.focus();
      await settle();
      expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);
      manager.handle.dispose();

      // Modal: the guard before the anchor is inside; the anchor and the guard after it are the focusable neighbours.
      // The guards' own `aria-hidden` is dropped so the marking is what the assertions read.
      triggerBefore.removeAttribute('aria-hidden');
      triggerAfter.removeAttribute('aria-hidden');
      floating.setAttribute('data-open', '');
      attachManager(floating, { triggerFocusGuards: true });
      await settle();
      expect(outside.getAttribute('aria-hidden')).toBe('true');
      expect(triggerBefore.hasAttribute('aria-hidden')).toBe(false);
      expect(reference.hasAttribute('aria-hidden')).toBe(false);
      expect(triggerAfter.hasAttribute('aria-hidden')).toBe(false);
    });

    it('takes the return focus target by element id', async () => {
      const app = renderApp();
      const target = element('button', 'target', { id: 'return-target' });
      document.body.append(target);
      app.reference.focus();

      const manager = app.open({ returnFocusId: 'return-target' });
      await settle();
      await unmount(manager);

      expect(document.activeElement).toBe(target);
    });

    it('keeps the inside elements named by id exposed', async () => {
      const reference = element('input', 'reference', { id: 'reference' });
      const wrapper = element('div', 'outside-wrapper');
      wrapper.append(element('button'));
      const floating = element('div', 'floating', { tabindex: '-1', 'data-open': '' });
      const dismiss = element('button', 'dismiss', { id: 'dismiss' });
      document.body.append(reference, wrapper, floating, dismiss);

      attachManager(floating, { insideElementIds: ['dismiss'] });
      await settle();

      expect(wrapper.getAttribute('aria-hidden')).toBe('true');
      expect(dismiss.hasAttribute('aria-hidden')).toBe(false);
    });

    it('reads the open state from the selector the options name', async () => {
      const reference = element('button', 'reference', { id: 'reference' });
      const floating = element('div', 'floating', { tabindex: '-1', 'data-open': '' });
      const outside = element('div', 'outside');
      document.body.append(reference, floating, outside);

      attachManager(floating, { openSelector: '[data-state="open"]' });
      await settle();
      expect(outside.hasAttribute('aria-hidden')).toBe(false);

      floating.setAttribute('data-state', 'open');
      await Promise.resolve();
      expect(outside.getAttribute('aria-hidden')).toBe('true');

      floating.setAttribute('data-state', 'closed');
      await Promise.resolve();
      expect(outside.hasAttribute('aria-hidden')).toBe(false);
    });

    // Menu's previousFocusableElement and nextFocusableElement (M5), by reference index (ADR 04 Amendments 2026-10-27).
    it('keeps the previous focusable element named by reference exposed while modal', async () => {
      const app = renderApp();
      const previous = element('button', 'previous');
      const outside = element('button', 'outside');
      document.body.append(previous, outside);

      app.open({ previousFocusableElement: 0 }, { references: [previous] });
      await settle();

      expect(outside.getAttribute('aria-hidden')).toBe('true');
      expect(previous.hasAttribute('aria-hidden')).toBe(false);
    });

    it('keeps the next focusable element named by reference exposed while modal', async () => {
      const app = renderApp();
      const next = element('button', 'next');
      const outside = element('button', 'outside');
      document.body.append(next, outside);

      app.open({ nextFocusableElement: 0 }, { references: [next] });
      await settle();

      expect(outside.getAttribute('aria-hidden')).toBe('true');
      expect(next.hasAttribute('aria-hidden')).toBe(false);
    });
  });

  // ADR 04 Amendments 2026-10-27 (the answered-requests counter): a focus-out close is a request, so after a consumer's
  // cancel C# moves `answered` and the module asks again.
  it('asks again for a focus-out close once the answered count moves', async () => {
    const app = renderApp({ modal: false });
    const elsewhere = element('button', 'elsewhere');
    document.body.append(elsewhere);

    const manager = app.open();
    await settle();
    elsewhere.focus();
    await settle();
    expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);

    // The consumer cancelled: nothing rendered, and the module is still waiting.
    app.one.focus();
    elsewhere.focus();
    await settle();
    expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);

    manager.update({ answered: 1 });
    app.one.focus();
    elsewhere.focus();
    await settle();

    expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(2);
  });

  it('returns focus in the batch that removes an ancestor of the popup', async () => {
    const reference = element('button', 'reference', { id: 'reference' });
    const ancestor = element('div');
    const parent = element('div');
    const floating = element('div', 'floating', { tabindex: '-1', 'data-open': '' });
    const inside = element('button');
    floating.append(inside);
    parent.append(floating);
    ancestor.append(parent);
    document.body.append(reference, ancestor);
    reference.focus();

    const manager = attachManager(floating);
    await settle();
    expect(document.activeElement).toBe(inside);

    ancestor.remove();
    await settle();

    expect(document.activeElement).toBe(reference);
    manager.handle.dispose();
  });

  // FLT-DOM-13, FLT-A11Y-07: the guards' VoiceOver role is a JavaScript write after attach, on the guards this module
  // listens on.
  it('gives the inside guards role="button" and no aria-hidden under VoiceOver on WebKit', async () => {
    vi.resetModules();
    vi.doMock('./platform', async (importOriginal) => {
      const actual = await importOriginal<typeof import('./platform')>();
      return {
        ...actual,
        platform: { ...actual.platform, engine: { ...actual.platform.engine, webkit: true }, screenReader: { voiceOver: true } },
      };
    });
    try {
      const isolated = await import('./focus-manager');
      const reference = element('button', undefined, { id: 'reference' });
      const before = insideGuard();
      const floating = element('div', undefined, { 'data-open': '' });
      const after = insideGuard();
      document.body.append(reference, before, floating, after);

      const handle = isolated.attach(floating, JSON.stringify({ treatPopupAsFloatingElement: true }), createFakeTwin().twin);
      handles.push(handle);

      expect(before.getAttribute('role')).toBe('button');
      expect(before.hasAttribute('aria-hidden')).toBe(false);
      expect(after.getAttribute('role')).toBe('button');
      expect(after.hasAttribute('aria-hidden')).toBe(false);
    } finally {
      vi.doUnmock('./platform');
      vi.resetModules();
    }
  });

  // FLT-FOC-16 has no Base UI title: on WebKit a typeable element focused inside is blurred in the closing batch.
  it('blurs a focused input inside the popup in the batch that closes it on WebKit', async () => {
    vi.resetModules();
    vi.doMock('./platform', async (importOriginal) => {
      const actual = await importOriginal<typeof import('./platform')>();
      return { ...actual, platform: { ...actual.platform, engine: { ...actual.platform.engine, webkit: true } } };
    });
    try {
      const isolated = await import('./focus-manager');
      const reference = element('button', undefined, { id: 'reference' });
      const floating = element('div', undefined, { 'data-open': '' });
      const input = element('input');
      floating.append(input);
      document.body.append(reference, floating);

      const handle = isolated.attach(floating, JSON.stringify({ treatPopupAsFloatingElement: true, returnFocus: false }), createFakeTwin().twin);
      handles.push(handle);
      await settle();
      expect(document.activeElement).toBe(input);

      floating.removeAttribute('data-open');
      await Promise.resolve();

      expect(document.activeElement).toBe(document.body);
    } finally {
      vi.doUnmock('./platform');
      vi.resetModules();
    }
  });

  describe('the handle', () => {
    it('returns the live handle for a repeated attach and disposes idempotently', async () => {
      const app = renderApp();
      const outside = element('div');
      document.body.append(outside);

      const manager = app.open();
      const again = attach(app.floating, JSON.stringify({}), createFakeTwin().twin);
      expect(again).toBe(manager.handle);
      await settle();
      expect(outside.getAttribute('aria-hidden')).toBe('true');

      manager.handle.dispose();
      manager.handle.dispose();

      expect(outside.hasAttribute('aria-hidden')).toBe(false);
    });

    it('sends one focus-out close request per open session', async () => {
      const app = renderApp({ modal: false });
      const elsewhere = element('button', 'elsewhere');
      document.body.append(elsewhere);

      const manager = app.open();
      await settle();
      app.three.focus();
      await tab();
      app.one.focus();
      elsewhere.focus();
      await settle();
      expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);

      // The next open arms it again.
      app.floating.removeAttribute('data-open');
      await settle();
      app.floating.setAttribute('data-open', '');
      await settle();
      app.one.focus();
      elsewhere.focus();
      await settle();

      expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(2);
    });

    it.each([false, true])('reports the focus-out close through the channel when synchronous=%s', async (synchronous) => {
      const app = renderApp({ modal: false });

      const manager = app.open({}, { synchronous });
      await settle();
      app.three.focus();
      await tab();

      expect(manager.fake.reported<FocusOutCloseRequest>(FOCUS_OUT_CLOSE_REPORT)).toEqual([
        expect.objectContaining({ interactionType: 'keyboard', event: expect.objectContaining({ type: 'focusout' }) }),
      ]);
      expect(manager.fake.decisions).toEqual([]);
    });

    // M4 track 5's Gap 12 (settled by the orchestrator 2026-10-28): WebAssembly answers the focus-out close inside the
    // request. A consumer that clears the anchor as it closes (Popover's controlled `TriggerId`) then sends the
    // commit-path update and the batch that removes the popup while the browser is still moving focus, with the body as
    // the active element: the re-arm's cancelled job cleared the suppression, and return focus took focus back.
    it('port: a focus-out close answered inside the request leaves focus where the browser moved it', async () => {
      const opener = element('button', 'opener');
      const reference = element('button', 'reference', { id: 'reference' });
      const outside = element('button', 'outside');
      const floating = element('div', 'floating', { tabindex: '-1', 'data-open': '' });
      const inside = element('button', 'inside');
      floating.append(inside);
      document.body.append(opener, reference, outside, floating);
      opener.focus();
      const manager = attachManager(floating, { modal: false, openInteractionType: null }, { synchronous: true });
      await settle();
      expect(document.activeElement).toBe(inside);

      answerInside(manager, FOCUS_OUT_CLOSE_REPORT, () => {
        manager.update({ domReferenceId: null });
        floating.removeAttribute('data-open');
        floating.remove();
      });
      await browserFocusMove(inside, outside);
      await settle();

      expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);
      expect(document.activeElement).toBe(outside);
    });
  });

  // FloatingFocusManager.test.tsx's titles that render `FloatingPortal`: the `portal` module moves the node and routes
  // its outside guards (FLT-KEY-07, FOC-17), the test renders what C# renders around both handles, and the manager
  // publishes its state on the portal node (FLT-FOC-18, design point 3 of the focus-manager track, settled by the
  // orchestrator 2026-10-27).
  describe('FloatingPortal', () => {
    describe('the publication', () => {
      it('port: publishes modal, closeOnFocusOut, open, the anchor and the inside guards on the enclosing portal node while enabled, and withdraws them when disabled or disposed', async () => {
        const reference = element('button', 'reference', { id: 'reference' });
        document.body.append(reference);
        const portal = renderPortal((wrapper) => reference.after(wrapper));
        const floating = element('div', 'floating');
        floating.append(element('button', 'inside'));

        const manager = portal.open(floating);
        await settle();

        const [before, after] = Array.from(portal.node.querySelectorAll<HTMLElement>('[data-type="inside"]'));
        expect(getPortalState(portal.node)?.focusManager).toMatchObject({
          modal: false,
          closeOnFocusOut: true,
          open: true,
          domReference: reference,
          insideGuards: { before, after },
        });

        manager.update({ disabled: true });
        expect(getPortalState(portal.node)?.focusManager).toBeNull();

        manager.update({ disabled: false, modal: true, closeOnFocusOut: false });
        expect(getPortalState(portal.node)?.focusManager).toMatchObject({ modal: true, closeOnFocusOut: false, open: true });

        floating.removeAttribute('data-open');
        await settle();
        expect(getPortalState(portal.node)?.focusManager).toMatchObject({ open: false });

        manager.handle.dispose();
        expect(getPortalState(portal.node)?.focusManager).toBeNull();
      });

      it("port: the publication's close asks C# for a focus-out close", async () => {
        const reference = element('button', 'reference', { id: 'reference' });
        document.body.append(reference);
        const portal = renderPortal((wrapper) => reference.after(wrapper));
        const floating = element('div', 'floating');
        floating.append(element('button', 'inside'));

        const manager = portal.open(floating);
        await settle();
        getPortalState(portal.node)?.focusManager?.close?.(new FocusEvent('focusin'));

        expect(manager.fake.reported<FocusOutCloseRequest>(FOCUS_OUT_CLOSE_REPORT)).toEqual([
          expect.objectContaining({ event: expect.objectContaining({ kind: 'FocusEvent', type: 'focusin' }) }),
        ]);
      });
    });

    describe('prop: returnFocus', () => {
      // `{isOpen && <FloatingPortal>…}`: the reference and the whole portal leave in the batch that closes it.
      it.each([true, false])('preserves tabbable context next to reference element if removed (modal=%s)', async (modal) => {
        const reference = element('button', 'reference', { id: 'reference' });
        const fallback = element('button', 'fallback');
        document.body.append(reference, fallback);
        const portal = renderPortal((wrapper) => fallback.before(wrapper));
        const floating = element('div', 'floating');
        const remove = element('button', 'remove');
        floating.append(remove);

        reference.focus();
        const manager = portal.open(floating, { modal });
        await settle();
        expect(document.activeElement).toBe(remove);

        remove.click();
        reference.remove();
        await portal.close(manager);
        portal.wrapper.remove();
        await settle();

        await tab();

        expect(document.activeElement).toBe(fallback);
      });

      it('does not insert fallback element when return element is falsy', async () => {
        const reference = element('button', 'reference', { id: 'reference' });
        document.body.append(reference);
        // `<FloatingPortal>{isOpen && …}</FloatingPortal>`: the port's in-place wrapper (FLT-DOM-11's note) is the
        // reference's sibling; the focus manager inserts nothing beside it.
        const portal = renderPortal((wrapper) => reference.after(wrapper));
        const floating = element('div', 'floating');
        const close = element('button', 'close');
        floating.append(close);

        reference.focus();
        reference.click();
        const manager = portal.open(floating, { modal: true, returnFocus: false });
        await settle();

        expect(reference.nextElementSibling).toBe(portal.wrapper);

        close.click();
        await portal.close(manager, { returnFocus: false });

        expect(document.querySelector('[data-testid="close"]')).toBeNull();
        expect(reference.nextElementSibling).toBe(portal.wrapper);
      });
    });

    describe('prop: disabled', () => {
      it('clears outside pointer state between keep-mounted open sessions', async () => {
        const before = element('button', 'before');
        const reference = element('button', 'reference', { id: 'reference' });
        const after = element('button', 'after');
        document.body.append(before, reference, after);
        const portal = renderPortal((wrapper) => after.before(wrapper));
        const floating = element('div', 'floating');
        const child = element('button', 'child');
        floating.append(child);

        // Kept mounted: `disabled={!isOpen}`, the open state from the batch.
        reference.click();
        const manager = portal.open(floating);
        await settle();
        expect(document.activeElement).toBe(child);

        // The outside press: the dismiss closes it (C#'s commit: the close's options, then the batch).
        pointerDown(after);
        manager.update({ disabled: true });
        floating.removeAttribute('data-open');
        await settle();

        reference.click();
        manager.update({ disabled: false });
        floating.setAttribute('data-open', '');
        await settle();
        expect(document.activeElement).toBe(child);

        // Base UI reads `dataRef.current.insideReactTree`; the marker is observed through the focus-out close it
        // suppresses: a press state leaked from the previous session would leave it unset and the close requested.
        child.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: after }));
        await settle();

        expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(0);
      });
    });

    describe('non-modal + FloatingPortal', () => {
      function renderTabbingApp() {
        const first = element('span', 'first', { tabindex: '0' });
        const reference = element('button', 'reference', { id: 'reference' });
        const last = element('span', 'last', { tabindex: '0' });
        document.body.append(first, reference, last);
        const portal = renderPortal((wrapper) => last.before(wrapper));
        const floating = element('div', 'floating');
        floating.append(element('span', 'inside', { tabindex: '0' }));
        return { first, reference, last, portal, floating };
      }

      it('focuses inside element, tabbing out focuses last document element', async () => {
        const app = renderTabbingApp();

        app.reference.click();
        const manager = app.portal.open(app.floating);
        await settle();

        expect(document.activeElement).toBe(byTestId('inside'));

        await tab();
        // The after-outside guard asked C# to close it (reason focus-out); C# closes.
        expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);
        await app.portal.close(manager);

        expect(document.querySelector('[data-testid="floating"]')).toBeNull();
        expect(document.activeElement).toBe(app.last);
      });

      // Firefox runs no microtask between the `focusout` and the `focusin` of one Tab, so the judgment of both `focusout`s of
      // the chain (popup to inside guard, inside guard to outside guard; the Positioner holds both) runs after the guard's
      // close, which WebAssembly commits inside the report: the guards are gone by then.
      it('port: tabbing out asks for one close where C# removes the popup and its guards inside the report', async () => {
        const app = renderTabbingApp();
        app.reference.click();
        const positioner = element('div', 'positioner');
        app.floating.setAttribute('data-open', '');
        positioner.append(insideGuard(), app.floating, insideGuard());
        app.portal.node.append(positioner);
        const manager = attachManager(app.floating, { modal: false, treatPopupAsFloatingElement: false });
        app.portal.syncOutsideGuards();
        await settle();
        expect(document.activeElement).toBe(byTestId('inside'));
        answerInside(manager, FOCUS_OUT_CLOSE_REPORT, () => {
          manager.update({ answered: (manager.options.answered ?? 0) + 1, answeredClose: true });
          app.floating.removeAttribute('data-open');
          positioner.remove();
          for (const guard of document.querySelectorAll('[data-type="outside"]')) {
            guard.remove();
          }
        });

        await tab();

        expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);
        expect(document.activeElement).toBe(app.last);
      });

      // The popup opens with the focus before this handle attaches on Server, so a Tab can reach a guard nobody listens to yet.
      it('port: a focus that waits on a guard for the handle goes on from there', async () => {
        const app = renderTabbingApp();
        app.reference.click();
        const manage = () => attachManager(app.floating, { modal: false });
        // C# renders the outside guards with the popup; here they come with a first handle.
        app.floating.setAttribute('data-open', '');
        const after = insideGuard();
        app.portal.node.append(insideGuard(), app.floating, after);
        const first = manage();
        app.portal.syncOutsideGuards();
        await settle();
        first.handle.dispose();
        await settle();
        byTestId('inside').focus();
        after.focus();
        const manager = manage();
        await settle();
        expect([document.activeElement, manager.fake.reported(FOCUS_OUT_CLOSE_REPORT).length]).toEqual([app.last, 1]);
      });

      it('shift+tab', async () => {
        const app = renderTabbingApp();

        app.reference.click();
        const manager = app.portal.open(app.floating);
        await settle();

        await tab({ shift: true });

        expect(document.querySelector('[data-testid="floating"]')).not.toBeNull();
        expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(0);

        await tab({ shift: true });
        expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);
        await app.portal.close(manager);

        expect(document.querySelector('[data-testid="floating"]')).toBeNull();
      });

      it('standard tabbing back and forth of a non-modal floating element', async () => {
        const reference = element('button', 'reference', { id: 'reference' });
        document.body.append(reference);
        const portal = renderPortal((wrapper) => reference.after(wrapper));
        const floating = element('div', 'floating', { role: 'dialog', tabindex: '-1' });
        const inner = element('button', 'inner');
        floating.append(inner);

        reference.click();
        portal.open(floating);
        await settle();

        expect(floating.getAttribute('tabindex')).toBe('-1');
        expect(document.activeElement).toBe(inner);
        await tab({ shift: true });
        expect(document.activeElement).toBe(reference);
        await tab();
        expect(document.activeElement).toBe(inner);
      });
    });

    describe('iframe focus navigation', () => {
      // The port renders in the top document and the portal moves its node into a container inside the iframe; here
      // the whole app is moved there, as Base UI renders it, so every tabbable query runs in the iframe's document.
      function renderIframeApp() {
        const iframe = element('iframe', 'iframe');
        document.body.append(element('a', undefined, { href: '#' }), iframe, element('a', undefined, { href: '#' }));
        const iframeDoc = iframe.contentDocument!;
        iframeDoc.open();
        iframeDoc.write('<div id="rootIframe"></div>');
        iframeDoc.close();
        const root = iframeDoc.getElementById('rootIframe')!;
        const app = element('div');
        const prev = element('a', 'prev', { href: '#' });
        const reference = element('button', 'reference', { id: 'reference' });
        const next = element('a', 'next', { href: '#' });
        app.append(prev, reference, next);
        root.append(app);
        const portal = renderPortal((wrapper) => next.before(wrapper), { container: root });
        const floating = element('div', 'floating');
        const popover = element('div', 'popover');
        popover.append(element('a', 'link-1', { href: '#' }), element('a', 'link-2', { href: '#' }));
        floating.append(popover);
        return { iframeDoc, prev, reference, next, portal, floating };
      }

      it('tabs from the popover to the next element in the iframe', async () => {
        const app = renderIframeApp();

        app.reference.focus();
        app.reference.click();
        app.portal.open(app.floating);
        await settle();
        expect(app.floating.ownerDocument).toBe(app.iframeDoc);

        await tab({ doc: app.iframeDoc });
        await tab({ doc: app.iframeDoc });

        expect(app.iframeDoc.activeElement).toBe(app.next);
      });

      it('shift+tab from the popover to the previous element in the iframe', async () => {
        const app = renderIframeApp();

        app.reference.focus();
        app.reference.click();
        app.portal.open(app.floating);
        await settle();

        await tab({ shift: true, doc: app.iframeDoc });

        expect(app.iframeDoc.activeElement).toBe(app.reference);
      });
    });
  });

  // The titles that compose the manager with the interactions session (M4 track 3): the session harness plays the popup
  // store and relays each commit in the session's `update`, the test renders the popup as C# would after the commit, and
  // the manager joins the same session by its token. The manager then reads the session's `openchange` (with `nested`,
  // the real event and the trigger), its `dataRef`, its tree and its registered triggers.
  describe('with the interactions session', () => {
    const popups: PopupHarness[] = [];

    afterEach(() => {
      for (const popup of popups.splice(0)) {
        popup.dispose();
      }
      resetInteractionsForTest();
    });

    function sessionPopup(options: Parameters<typeof createPopupHarness>[0] = {}): PopupHarness {
      const popup = createPopupHarness(options);
      popups.push(popup);
      return popup;
    }

    // The review of 2026-12-03, item 1: a close the session's other modules asked for (the dismiss's outside press, an
    // Escape) commits in Base UI before the initial focus's frame, which then skips the closed popup, and an outside press
    // returns no focus while the pressed control has it. The frame holds the focus while any close the session claimed is
    // in flight; the session's answer decides.
    function sessionApp() {
      const reference = element('button', 'reference', { id: 'reference' });
      const outside = element('input', 'outside');
      document.body.append(reference, outside);
      const popup = sessionPopup({ open: true });
      popup.attachSession();
      popup.attachTrigger(reference);
      popup.setReference(reference);
      const floating = element('div', undefined, { 'data-open': '' });
      const one = element('button', 'one');
      floating.append(one);
      document.body.append(floating);
      return { reference, outside, popup, floating, one };
    }

    // ADR 04 Amendments 2026-12-26, "the keys behind a press outside a popup": where the close gives the focus to nothing, as beside a menu, the
    // browser's Tab goes on from what was pressed. A backdrop is gone with the popup: there the Tab begins at the page's first or last control.
    it.each([
      ['the text pressed, forward', 'text', false, 'second'],
      ['the text pressed, backward', 'text', true, 'first'],
      ['the page, where a backdrop was pressed, forward', 'backdrop', false, 'first'],
      ['the page, where a backdrop was pressed, backward', 'backdrop', true, 'second'],
    ] as const)('port: on Server a Tab behind a press outside a popup goes on from %s', async (_, pressed, shiftKey, expected) => {
      const guard = element('span', undefined, { 'data-base-ui-focus-guard': '' });
      const targets = {
        first: element('button', 'first'),
        text: element('span', 'text'),
        second: element('button', 'second'),
        backdrop: element('div', 'backdrop'),
      };
      const portal = element('div', undefined, { 'data-base-ui-portal': '' });
      const floating = element('div', undefined, { 'data-open': '' });
      portal.append(targets.backdrop, floating);
      document.body.append(targets.first, targets.text, targets.second, guard, portal);
      const popup = sessionPopup({ open: true, deferred: true });
      popup.attachSession({ session: { dismiss: { outsidePressEvent: { mouse: 'sloppy', touch: 'sloppy' } } } });
      popup.attachFloating(floating);
      await settle();
      targets[pressed].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerType: 'mouse' }));
      const tab = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
      document.body.dispatchEvent(tab);
      expect(tab.defaultPrevented).toBe(true);

      popup.runRequests();
      await settle();
      floating.remove();
      await vi.waitFor(() => expect(document.activeElement).not.toBe(document.body));
      expect(document.activeElement?.getAttribute('data-testid')).toBe(expected);
    });

    // ADR 04 Amendments 2026-12-25, "the focus a popup lost before its focus manager came": a page's first popup loads the manager's script
    // after it shows. The person has clicked a field in it and the backdrop by then, and a dialog has opened over it.
    describe('a manager that comes after the popup has lost the focus', () => {
      async function lateManagers({ modal = true, lose = true, before }: { modal?: boolean; lose?: boolean; before?: () => Promise<void> } = {}) {
        const { floating, one, popup } = sessionApp();
        popup.attachFloating(floating);
        const field = element('textarea', 'field');
        floating.append(field);
        if (lose) {
          field.focus();
          field.blur();
        }
        await before?.();
        const outer = attachManager(floating, { modal, domReferenceId: 'reference', sessionToken: popup.token });
        await settle();
        return { floating, one, field, popup, outer };
      }

      it('port: leaves its own initial focus out, and a dialog over it returns the focus to the element that had it', async () => {
        const { field } = await lateManagers();
        expect(document.activeElement).toBe(document.body);

        const confirmation = element('div', undefined, { 'data-open': '' });
        const goBack = element('button', 'go back');
        confirmation.append(goBack);
        document.body.append(confirmation);
        attachManager(confirmation, { modal: true, domReferenceId: null });
        await settle();
        expect(document.activeElement).toBe(goBack);

        confirmation.remove();
        await settle();
        expect(document.activeElement).toBe(field);
      });

      it('port: leaves the focus in the dialog over it whose manager came first', async () => {
        const goBack = element('button', 'go back');
        await lateManagers({
          before: async () => {
            const confirmation = element('div', undefined, { 'data-open': '' });
            confirmation.append(goBack);
            document.body.append(confirmation);
            attachManager(confirmation, { modal: true, domReferenceId: null });
            await settle();
          },
        });
        expect(document.activeElement).toBe(goBack);
      });

      it('port: leaves an element of a non-modal popup out of the dialogs\' memory, as Base UI does', async () => {
        await lateManagers({ modal: false });
        const confirmation = element('div', undefined, { 'data-open': '' });
        const goBack = element('button', 'go back');
        confirmation.append(goBack);
        document.body.append(confirmation);
        attachManager(confirmation, { modal: true, domReferenceId: null });
        await settle();
        confirmation.remove();
        await settle();
        expect(document.activeElement).toBe(document.body);
      });

      it('port: takes its initial focus where the popup never had the focus', { tags: ['coverage'] }, async () => {
        const { one } = await lateManagers({ lose: false });
        expect(document.activeElement).toBe(one);
      });

      // ADR 04 Amendments 2026-12-25, "a press in a popup before its focus manager came".
      for (const [opener, target] of [[null, 'the element that had it before the press'], ['mouse', 'the trigger']] as const) {
        it(`port: a press in the popup has moved the focus: a popup opened by ${opener === null ? 'the application' : 'its trigger'} returns it to ${target}`, { tags: opener === null ? [] : ['coverage'] }, async () => {
          const { floating, popup, reference } = sessionApp();
          popup.attachFloating(floating);
          const own = element('button', 'own');
          const close = element('button', 'close');
          document.body.append(own);
          floating.append(close);
          own.focus();
          popup.setOpen(true);
          close.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
          close.focus();
          const manager = attachManager(floating, { modal: true, domReferenceId: 'reference', sessionToken: popup.token, openInteractionType: opener });
          await settle();

          popup.setOpen(false);
          floating.removeAttribute('data-open');
          manager.update({ disabled: true });
          await settle();

          expect(document.activeElement).toBe(opener === null ? own : reference);
        });
      }

      // On Server the popup can be seen a round trip before its session knows its element.
      it('port: a press in the popup before its session has its element: the focus returns to the element that had it before the press', async () => {
        const { floating, popup } = sessionApp();
        const portal = element('div', 'portal-node');
        portal.setAttribute('data-base-ui-portal', '');
        document.body.append(portal);
        portal.append(floating);
        const own = element('button', 'own');
        const close = element('button', 'close');
        document.body.append(own);
        floating.append(close);
        own.focus();
        for (const pressed of [close, floating]) {
          pressed.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
          close.focus();
        }
        popup.setOpen(true);
        popup.attachFloating(floating);
        const manager = attachManager(floating, { modal: true, domReferenceId: 'reference', sessionToken: popup.token, openInteractionType: null });
        await settle();

        popup.setOpen(false);
        floating.removeAttribute('data-open');
        manager.update({ disabled: true });
        await settle();

        expect(document.activeElement).toBe(own);
      });

      for (const left of [false, true]) {
        it(`port: a press closed the popup, ${left ? 'and it left the page' : 'still in the page'}, before the manager came: the focus returns to the element that had it before the press`, async () => {
          const { floating, popup } = sessionApp();
          const { dispose } = popup.attachFloating(floating);
          const own = element('button', 'own');
          const close = element('button', 'close');
          document.body.append(own);
          floating.append(close);
          own.focus();
          popup.setOpen(false);
          popup.setOpen(true);
          close.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
          close.focus();
          popup.setOpen(false);
          floating.removeAttribute('data-open');
          const options = { domReferenceId: 'reference', sessionToken: popup.token, openInteractionType: null };

          if (left) {
            dispose();
            floating.remove();
            returnFocus(JSON.stringify(options satisfies FocusManagerOptions));
            // A handle that attached for the popup's last moment is released right behind it, and asks once more.
            returnFocus(JSON.stringify(options satisfies FocusManagerOptions));
          } else {
            attachManager(floating, { ...options, closedBeforeAttach: true });
          }
          await settle();

          expect(document.activeElement).toBe(own);
        });
      }

      // ADR 04 Amendments 2026-12-30, "a Close pressed before the popup's focus manager came": C# asks as it takes the popup away, and on Server the
      // request is ahead of the render that does.
      describe('the request that is ahead of the popup\'s removal', () => {
        function leaving() {
          const app = sessionApp();
          const portal = element('div', undefined, { 'data-base-ui-portal': '' });
          const guard = element('span', undefined, { 'tabindex': '0', 'data-base-ui-focus-guard': '' });
          const own = element('button', 'own');
          const close = element('button', 'close');
          app.floating.setAttribute('_bl_7', '');
          app.floating.append(close);
          portal.append(app.floating, guard);
          document.body.append(own, portal);
          const press = (from: HTMLElement): void => {
            from.focus();
            close.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
            close.focus();
          };
          const ask = (options: FocusManagerOptions): Promise<void> => {
            returnFocus(JSON.stringify(options), undefined, ['7']);
            return settle();
          };
          return { ...app, portal, guard, own, close, press, ask };
        }

        it.each(['close', 'guard'] as const)('port: returns the focus from the popup\'s %s to the trigger', async (from) => {
          const app = leaving();
          app.press(app.reference);
          app[from].focus();
          await app.ask({ domReferenceId: 'reference', openInteractionType: 'mouse' });
          expect(document.activeElement).toBe(app.reference);
        });

        it.each([['there', false], ['gone', true]])('port: returns the focus to the element that had it before the press, with no trigger and its session released, the popup %s', async (_, gone) => {
          const app = leaving();
          app.press(app.own);
          app.popup.dispose();
          if (gone) {
            app.portal.remove();
          }
          await app.ask({ openInteractionType: 'mouse' });
          expect(document.activeElement).toBe(app.own);
        });

        it('port: does not take the press in a popup that went before for one in this popup', { tags: ['coverage'] }, async () => {
          const app = leaving();
          const before = element('div', undefined, { 'data-base-ui-portal': '' });
          document.body.append(before);
          app.own.focus();
          before.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
          before.remove();
          app.portal.remove();
          (document.activeElement as HTMLElement).blur();
          await app.ask({ openInteractionType: 'keyboard' });
          expect(document.activeElement).toBe(document.body);
        });

        it('port: leaves a focus that is elsewhere, and one that is to stay', { tags: ['coverage'] }, async () => {
          const app = leaving();
          app.press(app.reference);
          await app.ask({ domReferenceId: 'reference', openInteractionType: 'mouse', returnFocus: false });
          expect(document.activeElement).toBe(app.close);

          app.outside.focus();
          await app.ask({ domReferenceId: 'reference', openInteractionType: 'mouse' });
          expect(document.activeElement).toBe(app.outside);
        });

        it('port: returns the focus at once where the manager has attached and C# does not know it yet, and only once', async () => {
          const app = leaving();
          app.popup.attachFloating(app.floating);
          const options = { domReferenceId: 'reference', sessionToken: app.popup.token, returnFocusId: 'reference', explicitReturnFocus: true } satisfies FocusManagerOptions;
          const manager = attachManager(app.floating, options);
          await settle();
          expect(document.activeElement).toBe(app.one);
          await app.ask(options);
          expect(document.activeElement).toBe(app.reference);

          app.portal.remove();
          app.outside.focus();
          manager.handle.dispose();
          await settle();
          expect(document.activeElement).toBe(app.outside);
        });
      });

      it('port: takes its initial focus in the next open', { tags: ['coverage'] }, async () => {
        const { floating, one, popup, outer } = await lateManagers();
        popup.setOpen(false);
        floating.removeAttribute('data-open');
        outer.update({ disabled: true });
        await settle();
        (document.activeElement as HTMLElement).blur();
        popup.setOpen(true);
        floating.setAttribute('data-open', '');
        outer.update({ disabled: false });
        await settle();
        expect(document.activeElement).toBe(one);
      });
    });

    // ADR 04 Amendments 2026-12-24, "a Tab through the portal's guard behind an Enter the list keeps".
    it("port: the close a portal's guard asks for waits behind the keys the popup's list keeps", async () => {
      const { reference, outside, popup, floating } = sessionApp();
      const portal = renderPortal((wrapper) => reference.after(wrapper));
      const manager = portal.open(floating, { domReferenceId: 'reference', sessionToken: popup.token });
      await settle();
      let keysRan: (() => void) | undefined;
      const goneTo: (Element | null)[] = [];
      getSession(popup.token)!.dataRef.current[LIST_KEPT_KEYS_KEY] = ((to, close) => {
        goneTo.push(to);
        keysRan = close;
        return true;
      }) satisfies CloseBehindKeptKeys;

      getPortalState(portal.node)!.focusManager!.insideGuards!.after!.focus();
      outside.focus();
      getPortalState(portal.node)!.focusManager!.close!(new FocusEvent('focusin'));
      expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toEqual([]);
      // The focus that left the guard asks as well.
      expect(new Set(goneTo)).toEqual(new Set([outside]));

      getSession(popup.token)!.dataRef.current[LIST_KEPT_KEYS_KEY] = undefined;
      keysRan!();
      expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);
    });

    it('port: a press outside while the session\'s close is in flight keeps the focus on the pressed control through the close', async () => {
      const app = sessionApp();
      app.reference.focus();
      const manager = attachManager(app.floating, { modal: false, domReferenceId: 'reference', sessionToken: app.popup.token });
      // The dismiss's outside-press request, sent and unanswered.
      expect(claimSessionClose(getSession(app.popup.token)!)).not.toBeNull();
      await browserFocusMove(app.reference, app.outside);
      await settle();

      // The handle's own focus-out request is dropped for the dismiss's.
      expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(0);
      expect(document.activeElement).toBe(app.outside);

      // C# commits the outside press: the session's relay, then the batch.
      app.popup.setOpen(false, 'outside-press');
      await settle();
      app.floating.removeAttribute('data-open');
      await settle();
      expect(document.activeElement).toBe(app.outside);
    });

    // ADR 04 Amendments 2026-12-23: C#'s answer can come before that frame and before the batch that hides the popup. No close is
    // in flight any more then, and the popup still shows.
    it('port: a close C# has committed before the initial focus\'s frame keeps the focus out of the popup that still shows', async () => {
      const app = sessionApp();
      // A guard moved the Tab past the trigger as the handle attached, and claimed the close.
      app.outside.focus();
      attachManager(app.floating, { modal: false, domReferenceId: 'reference', sessionToken: app.popup.token });
      expect(claimSessionClose(getSession(app.popup.token)!)).not.toBeNull();
      // The microtask that asks for the frame.
      await Promise.resolve();
      app.popup.setOpen(false, 'focus-out');
      await settle();

      expect(document.activeElement).toBe(app.outside);
    });

    it('port: a popup C# opened again before the initial focus\'s frame takes that focus', { tags: ['coverage'] }, async () => {
      const app = sessionApp();
      app.reference.focus();
      attachManager(app.floating, { modal: false, domReferenceId: 'reference', sessionToken: app.popup.token });
      await Promise.resolve();
      app.popup.setOpen(false, 'none');
      app.popup.setOpen(true, 'none');
      await settle();

      expect(document.activeElement).toBe(app.one);
    });

    // ADR 04 Amendments 2026-12-24, "the keys behind the press that opens a dialog". Base UI's dialog is open from the press's commit and takes
    // the focus a frame later, so the next key meets it. On Server it met the trigger: a Tab and an Enter pressed the page's next button.
    describe('the keys behind the press that opens it', () => {
      function opening(options: Parameters<typeof createPopupHarness>[0] = {}) {
        const trigger = element('button', 'trigger', { id: 'reference', 'data-base-ui-click-trigger': '' });
        const next = element('button', 'next');
        document.body.append(trigger, next);
        // C# renders the portal with its answer, and the content once the script has moved the portal.
        const portal = element('div', undefined, { 'data-base-ui-portal': '' });
        const popup = sessionPopup({
          ...options,
          onOpenChange: (open, details) => {
            options.onOpenChange?.(open, details);
            if (open && !details.isCanceled) {
              document.body.append(portal);
            }
          },
        });
        popup.attachSession({ session: { dismiss: {} } });
        popup.attachTrigger(trigger, { trigger: { click: {} } });
        const floating = element('div', undefined, { 'data-open': '' });
        const one = element('button', 'one');
        const two = element('input', 'two');
        floating.append(one, two);
        const heard: string[] = [];
        document.body.addEventListener('keydown', (event) => heard.push(`${(event.target as HTMLElement).dataset.testid ?? 'page'} ${event.key}`));
        for (const button of [next, one]) {
          button.addEventListener('click', () => heard.push(`${button.dataset.testid} click`));
        }
        trigger.focus();
        const type = (key: string, init: KeyboardEventInit = {}): KeyboardEvent => {
          const event = new KeyboardEvent('keydown', { key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, bubbles: true, cancelable: true, ...init });
          document.activeElement!.dispatchEvent(event);
          document.activeElement!.dispatchEvent(new KeyboardEvent('keyup', { key, code: event.code, bubbles: true, cancelable: true }));
          return event;
        };
        // C#'s render of the open popup, and its focus manager.
        const show = (focusOptions: FocusManagerOptions = {}): void => {
          portal.remove();
          document.body.append(floating);
          popup.attachFloating(floating);
          attachManager(floating, { modal: false, sessionToken: popup.token, ...focusOptions });
        };
        return { trigger, next, popup, portal, floating, one, two, heard, type, show };
      }

      // An application renders the popup only once its data is there. Base UI's Tab goes on from the trigger at once.
      it.each([['Server', false], ['WebAssembly', true]])('port: on %s they act on the trigger, soon, where the application has not rendered the popup yet', async (_, synchronous) => {
        const app = opening({ synchronous });
        app.trigger.click();
        await settle();
        app.portal.remove();
        const tab = app.type('Tab');
        app.type('x');
        expect([app.popup.open, tab.defaultPrevented, app.heard]).toEqual([true, true, []]);

        await vi.waitFor(() => expect(app.heard).toEqual(['trigger Tab', 'next x']), 500);
        expect([document.activeElement, app.type('y').defaultPrevented]).toEqual([app.next, false]);
      });

      // The same with `@if` around the Popup, inside its Positioner.
      it.each([['Server', false], ['WebAssembly', true]])('port: on %s they act on the trigger, soon, where the Positioner shows no popup yet', async (_, synchronous) => {
        const app = opening({ synchronous });
        app.trigger.click();
        await settle();
        app.portal.remove();
        app.floating.replaceChildren();
        app.floating.setAttribute('role', 'presentation');
        document.body.append(app.floating);
        app.popup.attachFloating(app.floating);
        const tab = app.type('Tab');
        app.type('x');
        expect([app.popup.open, tab.defaultPrevented, app.heard]).toEqual([true, true, []]);

        await vi.waitFor(() => expect(app.heard).toEqual(['trigger Tab', 'next x']), 500);
        expect([document.activeElement, app.type('y').defaultPrevented]).toEqual([app.next, false]);
      });

      it.each([['Server', false], ['WebAssembly', true]])('port: on %s they wait for the focus of a dialog with nothing in it', async (_, synchronous) => {
        const app = opening({ synchronous });
        app.trigger.click();
        await settle();
        app.portal.remove();
        app.floating.replaceChildren();
        app.floating.tabIndex = -1;
        app.floating.setAttribute('role', 'dialog');
        app.floating.setAttribute('data-base-ui-focusable', '');
        document.body.append(app.floating);
        app.popup.attachFloating(app.floating);
        app.type('x');
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect([app.popup.open, app.heard]).toEqual([true, []]);

        attachManager(app.floating, { modal: false, sessionToken: app.popup.token });
        await vi.waitFor(() => expect([document.activeElement, app.heard]).toEqual([app.floating, ['page x']]));
      });

      it.each([['Server', false], ['WebAssembly', true]])('port: on %s they wait on while the popup\'s portal is there without its script, and then its content', { tags: ['coverage'] }, async (_, synchronous) => {
        const app = opening({ synchronous });
        app.trigger.click();
        app.type('Tab');
        app.type('x');
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect([app.popup.open, app.heard]).toEqual([true, []]);

        app.show();
        await vi.waitFor(() => expect([app.heard, app.two.value]).toEqual([['one Tab', 'two x'], 'x']));
      });

      it.each([['Server', false], ['WebAssembly', true]])('port: on %s they wait until the popup has taken the focus, then act there', async (_, synchronous) => {
        const app = opening({ synchronous });
        app.popup.line.set('slow');
        app.trigger.click();
        const keys = [app.type('Tab'), app.type('x'), app.type('y')];
        await settle();
        expect([keys.map((event) => event.defaultPrevented), app.heard]).toEqual([[true, true, true], []]);

        app.popup.line.set('up');
        await settle();
        expect([app.popup.open, app.heard]).toEqual([true, []]);

        app.show();
        await settle();
        await settle();
        expect([app.heard, app.two.value]).toEqual([['one Tab', 'two x', 'two y'], 'xy']);
      });

      // ADR 04 Amendments 2026-12-26, "the keys behind an Escape the application refuses": in Base UI the popup stays, and the Tab meets it. On
      // Server the Tab left the trigger ahead of the popup, which then took the focus, and the key behind the Tab ran there.
      describe('a Tab behind an Escape, both ahead of the popup', () => {
        async function escapeAndTab(refused: readonly string[], keepOpen = false) {
          const app = opening({ keepOpen, channelAnswers: true, onOpenChange: (_, details) => refused.includes(details.reason) && details.cancel() });
          app.popup.line.set('slow');
          app.trigger.click();
          app.type('Escape');
          const tab = app.type('Tab');
          app.type('x');
          expect([tab.defaultPrevented, app.heard, document.activeElement]).toEqual([true, [], app.trigger]);
          app.popup.line.set('up');
          await settle();
          return app;
        }

        it.each([
          ['cancels the close', ['escape-key'], false],
          ['keeps its controlled Open', [], true],
        ])('port: on Server they act in the popup that stays, once it has the focus, where the application %s', async (_, refused, keepOpen) => {
          const app = await escapeAndTab(refused, keepOpen);
          expect([app.popup.open, app.heard, document.activeElement]).toEqual([true, [], app.trigger]);
          app.show();
          await settle();
          await settle();
          expect([app.heard, app.two.value, document.activeElement]).toEqual([['one Tab', 'two x'], 'x', app.two]);
        });

        it.each([
          ['the Escape closes the popup', []],
          ['the application has not opened the popup', ['trigger-press']],
        ])('port: on Server the Tab goes on from the trigger when %s', async (_, refused) => {
          const app = await escapeAndTab(refused);
          await settle();
          expect([app.popup.open, app.heard, document.activeElement]).toEqual([false, ['trigger Tab', 'next x'], app.next]);
        });

        it('port: on Server a Tab from the page\'s last control goes on at once, as the browser\'s own alone leaves the page', async () => {
          const app = opening();
          app.next.remove();
          app.popup.line.set('slow');
          app.trigger.click();
          app.type('Escape');
          expect(app.type('Tab').defaultPrevented).toBe(false);
        });
      });

      // ADR 04 Amendments 2026-12-25, "a focus that is in the popup already": the arrow waited, and the arrow that moves the caret dropped it.
      it('port: on Server a key in the popup acts at once where the focus came there ahead of the popup\'s own', { tags: ['coverage'] }, async () => {
        const app = opening();
        app.trigger.click();
        await settle();
        document.body.append(app.floating);
        app.popup.attachFloating(app.floating);
        app.two.focus();

        const keys = [app.type('ArrowDown'), app.type('ArrowRight')];
        expect([keys.map((event) => event.defaultPrevented), app.heard]).toEqual([[false, false], ['two ArrowDown', 'two ArrowRight']]);
      });

      it('port: on Server the first Enter behind the press acts in the popup, not on the trigger', async () => {
        const app = opening();
        app.popup.line.set('slow');
        app.trigger.click();
        app.type('Enter');
        app.popup.line.set('up');
        app.show();
        await settle();
        await settle();
        expect(app.heard).toEqual(['one Enter', 'one click']);
      });

      it('port: on Server they act on the trigger where the application refuses the open', { tags: ['coverage'] }, async () => {
        const app = opening({ onOpenChange: (_, details) => details.cancel() });
        app.popup.line.set('slow');
        app.trigger.click();
        app.type('x');
        app.popup.line.set('up');
        await settle();
        await settle();
        expect([app.popup.open, app.heard]).toEqual([false, ['trigger x']]);
      });

      it('port: on Server they act where the focus is when the popup takes none', { tags: ['coverage'] }, async () => {
        const app = opening();
        app.popup.line.set('slow');
        app.trigger.click();
        app.type('x');
        app.popup.line.set('up');
        app.show({ initialFocus: false });
        await settle();
        await settle();
        expect(app.heard).toEqual(['trigger x']);
      });

      it('port: on Server a key held down behind the press repeats only once the popup has the focus', async () => {
        const app = opening();
        app.popup.line.set('slow');
        app.trigger.click();
        const repeated = app.type('Enter', { repeat: true });
        app.popup.line.set('up');
        app.show();
        await settle();
        await settle();
        expect([repeated.defaultPrevented, app.heard]).toEqual([true, []]);
      });

      it('port: on Server an Escape right behind the press closes the popup, and the keys behind it act on the trigger', async () => {
        const app = opening();
        app.popup.line.set('slow');
        app.trigger.click();
        app.type('Escape');
        app.type('x');
        expect(app.heard).toEqual([]);
        app.popup.line.set('up');
        await settle();
        await settle();
        expect([app.popup.open, app.heard]).toEqual([false, ['trigger x']]);
      });

      it('port: on Server a press the connection lost drops them', async () => {
        vi.useFakeTimers();
        try {
          const app = opening();
          app.popup.line.set('down');
          app.trigger.click();
          app.type('Tab');
          app.type('Enter');
          app.popup.line.set('up');
          await vi.advanceTimersByTimeAsync(30_000);
          expect([app.popup.open, app.heard, document.activeElement]).toEqual([false, [], app.trigger]);
          app.type('x');
          expect(app.heard).toEqual(['trigger x']);
        } finally {
          vi.useRealTimers();
        }
      });

      it.each(['menu', 'listbox'])('port: on Server the trigger of a %s leaves them to its list', { tags: ['coverage'] }, async (popup) => {
        const app = opening();
        app.trigger.setAttribute('aria-haspopup', popup);
        app.popup.line.set('slow');
        app.trigger.click();
        expect([app.type('x').defaultPrevented, app.heard]).toEqual([false, ['trigger x']]);
      });

      it('port: on WebAssembly they wait for nothing where the application refuses the open', { tags: ['coverage'] }, async () => {
        const app = opening({ synchronous: true, onOpenChange: (_, details) => details.cancel() });
        app.trigger.click();
        expect([app.popup.open, app.type('x').defaultPrevented, app.heard]).toEqual([false, false, ['trigger x']]);
      });
    });

    // A close another module asked for, which the connection loses; the next question is answered.
    const loseClose = (token: string): void => {
      const session = getSession(token)!;
      const fake = createFakeTwin();
      const channel = createTwinChannel(fake.twin);
      expect(claimSessionClose(session)).not.toBeNull();
      fake.line.set('down');
      awaitSessionAnswer(session, channel, channel.report('OnClose', {}));
      fake.line.set('up');
    };

    // The review of the lost answers, 2026-12-17: the close counts as lost once that is known, and the initial focus held for it
    // took the focus out of the field the person had pressed meanwhile.
    it('port: an initial focus held for a close that was lost leaves the focus on the control pressed outside', async () => {
      vi.useFakeTimers();
      try {
        const app = sessionApp();
        app.reference.focus();
        attachManager(app.floating, { modal: false, domReferenceId: 'reference', sessionToken: app.popup.token });
        loseClose(app.popup.token);
        await Promise.all([browserFocusMove(app.reference, app.outside), vi.advanceTimersByTimeAsync(50)]);
        await vi.advanceTimersByTimeAsync(50);

        await vi.advanceTimersByTimeAsync(5_100);
        await vi.advanceTimersByTimeAsync(50);

        expect(document.activeElement).toBe(app.outside);
      } finally {
        vi.useRealTimers();
      }
    });

    it('port: an initial focus held for a close that was lost moves into the popup when the focus has stayed on the trigger', async () => {
      vi.useFakeTimers();
      try {
        const app = sessionApp();
        app.reference.focus();
        attachManager(app.floating, { modal: false, domReferenceId: 'reference', sessionToken: app.popup.token });
        loseClose(app.popup.token);
        await vi.advanceTimersByTimeAsync(50);
        expect(document.activeElement).toBe(app.reference);

        await vi.advanceTimersByTimeAsync(5_100);
        await vi.advanceTimersByTimeAsync(50);

        expect(document.activeElement).toBe(app.one);
      } finally {
        vi.useRealTimers();
      }
    });

    it('port: an initial focus held for a close that was lost moves into the popup when the focus is on the page itself', async () => {
      vi.useFakeTimers();
      try {
        const app = sessionApp();
        app.reference.focus();
        attachManager(app.floating, { modal: false, domReferenceId: 'reference', sessionToken: app.popup.token });
        loseClose(app.popup.token);
        app.reference.blur();
        await vi.advanceTimersByTimeAsync(50);
        expect(document.activeElement).toBe(document.body);

        await vi.advanceTimersByTimeAsync(5_100);
        await vi.advanceTimersByTimeAsync(50);

        expect(document.activeElement).toBe(app.one);
      } finally {
        vi.useRealTimers();
      }
    });

    it('port: a focus-out close that was lost with the connection is asked for again by the next focus-out', async () => {
      vi.useFakeTimers();
      try {
        const app = sessionApp();
        app.reference.focus();
        const manager = attachManager(app.floating, { modal: false, domReferenceId: 'reference', sessionToken: app.popup.token });
        await vi.advanceTimersByTimeAsync(50);
        expect(document.activeElement).toBe(app.one);
        manager.fake.line.set('down');
        await Promise.all([browserFocusMove(app.one, app.outside), vi.advanceTimersByTimeAsync(50)]);
        await vi.advanceTimersByTimeAsync(50);
        expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);

        manager.fake.line.set('up');
        await vi.advanceTimersByTimeAsync(5_100);
        app.one.focus();
        await Promise.all([browserFocusMove(app.one, app.outside), vi.advanceTimersByTimeAsync(50)]);
        await vi.advanceTimersByTimeAsync(50);

        expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(2);
      } finally {
        vi.useRealTimers();
      }
    });

    // The second review of the lost answers, 2026-12-17: a Tab out of the popup behind a lost Escape left it open, and its field
    // counted as focused. Seconds have passed by then, so a focus that came back keeps the popup.
    it.each([
      ['is sent once the loss is known', false, 1],
      ['is not sent when the focus is back in the popup', true, 0],
    ])('port: a focus-out close dropped behind a close that was lost %s', async (_, back, sent) => {
      vi.useFakeTimers();
      try {
        const app = sessionApp();
        app.reference.focus();
        const manager = attachManager(app.floating, { modal: false, domReferenceId: 'reference', sessionToken: app.popup.token });
        await vi.advanceTimersByTimeAsync(50);
        expect(document.activeElement).toBe(app.one);
        loseClose(app.popup.token);
        await Promise.all([browserFocusMove(app.one, app.outside), vi.advanceTimersByTimeAsync(50)]);
        if (back) {
          app.one.focus();
        }
        await vi.advanceTimersByTimeAsync(4_000);
        expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(0);

        await vi.advanceTimersByTimeAsync(2_000);

        expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(sent);
      } finally {
        vi.useRealTimers();
      }
    });

    // The final review: the focus manager's own focus-out close, dropped for another close's claim (a trigger guard's), came
    // before the frame in Base UI (the microtask after the focusout); a canceled guard close leaves it to close the popup,
    // and the frame then skips the closed popup. It is sent at the canceled answer, and the frame stays held for it.
    it('port: a focus-out close dropped for another close in flight is sent once that close is canceled, ahead of the held initial focus', async () => {
      const app = sessionApp();
      app.reference.focus();
      const manager = attachManager(app.floating, { modal: false, domReferenceId: 'reference', sessionToken: app.popup.token });
      const release = claimSessionClose(getSession(app.popup.token)!)!;
      await browserFocusMove(app.reference, app.outside);
      await settle();
      expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(0);

      // The other close's answer says it was canceled (a trigger guard's, as the popup module releases it).
      release(false);
      await settle();

      expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);
      expect(document.activeElement).toBe(app.outside);
    });

    it('port: a session close the consumer cancels runs the held initial focus at the session\'s answer', async () => {
      const app = sessionApp();
      app.reference.focus();
      attachManager(app.floating, { modal: false, domReferenceId: 'reference', sessionToken: app.popup.token });
      expect(claimSessionClose(getSession(app.popup.token)!)).not.toBeNull();
      await browserFocusMove(app.reference, app.outside);
      await settle();
      expect(document.activeElement).toBe(app.outside);

      // C# answers the request without a commit: the answered counter moves, the popup stays open.
      app.popup.updateSession({ session: { open: true, activeTriggerId: app.reference.id, answered: 1 } });
      await settle();
      expect(document.activeElement).toBe(app.one);
    });

    // ADR 04 Amendments 2026-12-26, "the next menu of a bar has the focus": an arrow in a bar's open menu gives the focus to that menu's
    // trigger and at once to the next one. Both ask for their menu, and C# answers the first before the second.
    describe('a bar menu whose trigger the focus only passed', () => {
      function barMenus(onOpenChange?: NonNullable<Parameters<typeof createPopupHarness>[0]>['onOpenChange']) {
        const app = sessionApp();
        const bar = sessionPopup();
        bar.attachSession();
        app.popup.updateSession({ session: { open: true, activeTriggerId: app.reference.id, parentToken: bar.token } });
        const next = sessionPopup({ deferred: true, onOpenChange });
        next.attachSession({ session: { parentToken: bar.token } });
        const nextTrigger = element('button', 'next', { id: 'next' });
        document.body.append(nextTrigger);
        next.attachTrigger(nextTrigger, { trigger: { menu: { rootId: 'root', release: true, keepArmedWhenClosed: true }, focus: {} } });
        nextTrigger.focus();
        const manager = attachManager(app.floating, { modal: false, domReferenceId: 'reference', sessionToken: app.popup.token });
        return { ...app, bar, next, nextTrigger, manager };
      }

      it('port: leaves the focus on the next trigger while that one\'s menu has yet to open', async () => {
        const { nextTrigger, next } = barMenus();
        await settle();
        expect(document.activeElement).toBe(nextTrigger);

        next.runRequests();
        await settle();
        expect(next.open).toBe(true);
        expect(document.activeElement).toBe(nextTrigger);
      });

      // C#'s answer reaches the next menu's session before the batch that hides this one.
      it('port: leaves the focus on the next trigger when that one\'s menu opened before the frame of the focus', async () => {
        const { nextTrigger, next } = barMenus();
        next.runRequests();
        expect(next.open).toBe(true);
        await settle();
        expect(document.activeElement).toBe(nextTrigger);
      });

      // Seen in the browser too: the page hears of both menus' ends before the batch that shows this one again.
      it('port: leaves the focus on the next trigger when C# had closed this menu before its popup showed again', async () => {
        const { nextTrigger, next, popup, floating, manager } = barMenus();
        next.runRequests();
        popup.setOpen(false, 'focus-out');
        floating.removeAttribute('data-open');
        await settle();
        floating.setAttribute('data-open', '');
        await settle();
        expect(document.activeElement).toBe(nextTrigger);
        manager.handle.dispose();
      });

      it('port: takes its initial focus once the next menu has closed and left this one open', async () => {
        const { nextTrigger, next, one } = barMenus();
        next.runRequests();
        await settle();
        expect(document.activeElement).toBe(nextTrigger);

        next.setOpen(false, 'none');
        await settle();
        expect(document.activeElement).toBe(one);
      });

      it('port: takes its initial focus once the application has refused the next menu', async () => {
        const { nextTrigger, next, one } = barMenus((_, details) => details.cancel());
        await settle();
        expect(document.activeElement).toBe(nextTrigger);

        next.runRequests();
        await settle();
        expect(next.open).toBe(false);
        expect(document.activeElement).toBe(one);
      });
    });

    // The review of 2026-12-03, item 3 (issue 247 generalized): on Server a popup's focus manager attaches after the open's
    // render, and a focus-out of its trigger anchor in between met no listener, so the attach's initial focus pulled the
    // focus back into a popup that stayed open. Base UI's listeners are attached in the open's commit. The session notes
    // the focus-out of its anchor while it is open and no handle manages the anchor; the handle replays it at its attach.
    it('port: a focus-out of the trigger anchor before the handle attaches closes the popup at the attach and leaves the focus where it moved', async () => {
      const app = sessionApp();
      app.reference.focus();
      await browserFocusMove(app.reference, app.outside);
      expect(document.activeElement).toBe(app.outside);

      const manager = attachManager(app.floating, { modal: false, domReferenceId: 'reference', sessionToken: app.popup.token });
      await settle();

      expect(manager.fake.reported<FocusOutCloseRequest>(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(1);
      expect(document.activeElement).toBe(app.outside);
    });

    // FLT-ALG-22: a focus move to another registered trigger of the popup is no focus-out close in Base UI (the detached
    // triggers of a non-modal dialog inside a popover, `dialog.spec.ts` "closes a nonmodal dialog on Escape from an
    // inactive trigger inside a popover on every open"), so the replay judges the related target as the listener does.
    it('port: a focus-out of the anchor to another registered trigger of the popup is not replayed at the attach', { tags: ['coverage'] }, async () => {
      const app = sessionApp();
      const second = element('button', 'second', { id: 'second' });
      document.body.append(second);
      app.popup.attachTrigger(second);
      app.reference.focus();
      await browserFocusMove(app.reference, second);

      const manager = attachManager(app.floating, { modal: false, domReferenceId: 'reference', sessionToken: app.popup.token });
      await settle();

      expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(0);
    });

    it('port: a modal popup does not replay a focus-out of its anchor made before its handle attached', { tags: ['coverage'] }, async () => {
      const app = sessionApp();
      app.reference.focus();
      await browserFocusMove(app.reference, app.outside);

      const manager = attachManager(app.floating, { modal: true, domReferenceId: 'reference', sessionToken: app.popup.token });
      await settle();

      expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(0);
      expect(document.activeElement).toBe(app.one);
    });

    // ADR 04 Amendments 2026-12-05 (CTX-KEY-05, MNU-KEY-11, CMP-KEY-24): Base UI's list navigation handles the popup's keys
    // through its React props from the open's commit, so the focus its initial focus's frame moves in always meets the list,
    // and a Shift+Tab then closes the menu with `focus-out`. Here the list's floating handle and the focus manager attach in
    // no fixed order; on WebAssembly the focus manager's often came first, and a modal manager's Tab trap swallowed the
    // Shift+Tab of a context menu that held the focus (`context-menu.spec.ts`, 2 of 240 under load). A manager whose popup's
    // list attaches a floating handle holds its initial focus until one of the session's is attached.
    function listPopup() {
      const surface = element('button', 'surface', { id: 'reference' });
      document.body.append(surface);
      const popup = sessionPopup({ open: true });
      popup.attachSession();
      const floating = element('div', 'menu', { role: 'menu', tabindex: '-1', 'data-open': '' });
      const items = ['one', 'two'].map((id) => element('div', id, { id: `item-${id}`, role: 'menuitem', tabindex: '-1' }));
      floating.append(...items);
      document.body.append(floating);
      const attachList = (): { fake: FakeTwin; handle: TwinHandle } => {
        const fake = createFakeTwin();
        const options = {
          orientation: 'vertical',
          loopFocus: false,
          enableHomeAndEndKeys: false,
          stopEventPropagation: true,
          highlightItemOnHover: false,
          modifierKeys: [],
          direction: 'ltr',
          selectOnNavigation: false,
          reportFocusLeave: false,
          reportHighlight: false,
          sessionToken: popup.token,
          list: {},
          floating: {},
          items: items.map((item) => ({ id: item.id, tabIndex: null })),
        } as CompositeOptions;
        const handle = attachComposite(floating, JSON.stringify(options), fake.twin);
        handles.push(handle);
        return { fake, handle };
      };
      return { surface, popup, floating, items, attachList };
    }

    it('port: an initial focus that awaits the popup\'s list keeps the focus out until the list\'s floating handle attaches, and a Shift+Tab then closes the popup', async () => {
      const app = listPopup();
      app.surface.focus();
      attachManager(app.floating, { modal: true, initialFocusAwaitsList: true, sessionToken: app.popup.token });
      await settle();
      expect(document.activeElement).toBe(app.surface);

      const list = app.attachList().fake;
      await settle();
      expect(document.activeElement).toBe(app.floating);

      const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true, composed: true });
      app.floating.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      expect(list.reported(LIST_OPEN_REQUEST_REPORT)).toMatchObject([{ open: false, reason: 'focus-out' }]);
    });

    it('port: an initial focus that awaits the popup\'s list runs at once when the list\'s floating handle is already attached', { tags: ['coverage'] }, async () => {
      const app = listPopup();
      app.surface.focus();
      app.attachList();
      attachManager(app.floating, { modal: true, initialFocusAwaitsList: true, sessionToken: app.popup.token });
      await settle();

      expect(document.activeElement).toBe(app.floating);
    });

    it('port: an initial focus that awaits the popup\'s list leaves a focus the user moved meanwhile', { tags: ['coverage'] }, async () => {
      const app = listPopup();
      const other = element('input', 'other');
      document.body.append(other);
      app.surface.focus();
      attachManager(app.floating, { modal: false, initialFocusAwaitsList: true, sessionToken: app.popup.token });
      await settle();
      other.focus();

      app.attachList();
      await settle();
      expect(document.activeElement).toBe(other);
    });

    it('port: a list floating handle that detached no longer counts: a focus manager attached after it waits for the list again', async () => {
      const app = listPopup();
      app.surface.focus();
      app.attachList().handle.dispose();
      attachManager(app.floating, { modal: true, initialFocusAwaitsList: true, sessionToken: app.popup.token });
      await settle();
      expect(document.activeElement).toBe(app.surface);

      app.attachList();
      await settle();
      expect(document.activeElement).toBe(app.floating);
    });

    it('port: a focus held for a close in flight and for the list runs only once the close is answered and the list attached', async () => {
      const app = listPopup();
      app.surface.focus();
      attachManager(app.floating, { modal: true, initialFocusAwaitsList: true, sessionToken: app.popup.token });
      expect(claimSessionClose(getSession(app.popup.token)!)).not.toBeNull();
      await settle();

      // C# answers the request without a commit: the focus still waits for the list.
      app.popup.updateSession({ session: { open: true, answered: 1 } });
      await settle();
      expect(document.activeElement).toBe(app.surface);

      app.attachList();
      await settle();
      expect(document.activeElement).toBe(app.floating);
    });

    it('port: a close committed while the focus waits for the list moves no focus into the popup', async () => {
      const app = listPopup();
      app.surface.focus();
      const focused: EventTarget[] = [];
      app.floating.addEventListener('focusin', (event) => focused.push(event.target!));
      attachManager(app.floating, { modal: true, initialFocusAwaitsList: true, sessionToken: app.popup.token });
      await settle();

      app.popup.setOpen(false, 'escape-key');
      app.floating.removeAttribute('data-open');
      await settle();
      app.attachList();
      await settle();

      expect(focused).toEqual([]);
      expect(document.activeElement).toBe(app.surface);
    });

    // Base UI's frame picks the default target with the list's props applied; a focus held for the list picks it once the
    // list has attached, from the popup as it is then.
    it('port: a focus held for the list picks its default target once the list has attached', async () => {
      const app = listPopup();
      app.surface.focus();
      attachManager(app.floating, { modal: true, initialFocusAwaitsList: true, sessionToken: app.popup.token });
      await settle();

      const first = element('button', 'first');
      app.floating.prepend(first);
      app.attachList();
      await settle();

      expect(document.activeElement).toBe(first);
    });

    it('port: a tab stop written inside the popup while the focus waits for the list moves no focus in before the list attaches', async () => {
      const app = listPopup();
      app.surface.focus();
      attachManager(app.floating, { modal: true, initialFocusAwaitsList: true, sessionToken: app.popup.token });
      await settle();

      app.items[1]!.setAttribute('tabindex', '0');
      await settle();
      expect(document.activeElement).toBe(app.surface);

      app.attachList();
      await settle();
      expect(app.floating.contains(document.activeElement)).toBe(true);
    });

    it('port: an initial focus whose list never attaches runs once the wait\'s bound passes', async () => {
      vi.useFakeTimers();
      try {
        const app = listPopup();
        app.surface.focus();
        attachManager(app.floating, { modal: true, initialFocusAwaitsList: true, sessionToken: app.popup.token });
        await vi.advanceTimersByTimeAsync(100);
        expect(document.activeElement).toBe(app.surface);

        // The bound counts from the held frame, after the attach's microtask and frame.
        await vi.advanceTimersByTimeAsync(4_890);
        expect(document.activeElement).toBe(app.surface);

        await vi.advanceTimersByTimeAsync(210);
        expect(document.activeElement).toBe(app.floating);
      } finally {
        vi.useRealTimers();
      }
    });

    // Issue 372 (design point 10l-1 (a), chosen by the user 2026-11-26): the `interactions` module marks an open requested
    // in the task of its session's close request; React's batching never commits that close and reopen, so Base UI's
    // initial focus does not run again and the focus stays where it is. The mark is spent by the open it names: the one
    // whose recorded open event it holds (the `interactions` module settles a Server stand-in onto the mark at the commit).
    it('port: an open marked a collapsed reopen takes no initial focus; the next open does', async () => {
      const reference = element('button', 'reference', { id: 'reference' });
      document.body.append(reference);
      const popup = sessionPopup({ open: true });
      popup.attachSession();
      const floating = element('div', undefined, { 'data-open': '' });
      const one = element('button', 'one');
      floating.append(one);
      document.body.append(floating);
      const data = getSession(popup.token)!.dataRef.current;
      const reopen = new FocusEvent('focusin');
      data['iodine.interactions.collapsedReopen'] = { event: reopen, reason: 'trigger-focus' };
      data.openEvent = reopen;
      reference.focus();

      const options: FocusManagerOptions = { modal: false, domReferenceId: 'reference', sessionToken: popup.token };
      const manager = attachManager(floating, options);
      await settle();
      expect(document.activeElement).toBe(reference);
      expect(data['iodine.interactions.collapsedReopen']).toBeUndefined();
      manager.handle.dispose();

      const next = attachManager(floating, options);
      await settle();
      expect(document.activeElement).toBe(one);
      next.handle.dispose();
    });

    // PR 400's verifier nits (issue 372): a mark that holds another event than the open's recorded one names another open,
    // even of the same type, so this open takes its initial focus, and the mark is spent all the same.
    it('port: an open whose recorded event the collapsed-reopen mark does not hold takes its initial focus', async () => {
      const reference = element('button', 'reference', { id: 'reference' });
      document.body.append(reference);
      const popup = sessionPopup({ open: true });
      popup.attachSession();
      const floating = element('div', undefined, { 'data-open': '' });
      const one = element('button', 'one');
      floating.append(one);
      document.body.append(floating);
      const data = getSession(popup.token)!.dataRef.current;
      data['iodine.interactions.collapsedReopen'] = { event: new FocusEvent('focusin'), reason: 'trigger-focus' };
      data.openEvent = { type: 'focusin' } as unknown as Event;
      reference.focus();

      const manager = attachManager(floating, { modal: false, domReferenceId: 'reference', sessionToken: popup.token });
      await settle();
      expect(document.activeElement).toBe(one);
      expect(data['iodine.interactions.collapsedReopen']).toBeUndefined();
      manager.handle.dispose();
    });

    // ADR 04 Amendments 2026-12-25, "a collapsed reopen asked for before the first open's focus manager": on Server the focus manager
    // of an open can come behind the key that closes the popup and focuses its trigger again.
    it('port: a focus manager that comes behind the reopen\'s request leaves its mark to the reopen', async () => {
      const popup = sessionPopup({ deferred: true });
      popup.attachSession();
      const reference = element('button', 'reference', { id: 'reference' });
      const floating = element('div', undefined, { 'data-open': '' });
      floating.append(element('button', 'one'));
      document.body.append(reference, floating);
      popup.attachTrigger(reference, { trigger: { focus: {} } });
      popup.setReference(reference);
      popup.setOpen(true, 'list-navigation', reference.id, 'keydown');

      const session = getSession(popup.token)!;
      noteCloseRequest(session);
      claimSessionClose(session, 'list-navigation');
      reference.focus();
      expect(session.dataRef.current[COLLAPSED_REOPEN_KEY]).toBeDefined();
      const options: FocusManagerOptions = { modal: false, domReferenceId: 'reference', initialFocus: false, sessionToken: popup.token };
      const manager = attachManager(floating, options);
      await settle();

      popup.setOpen(false, 'list-navigation');
      floating.removeAttribute('data-open');
      manager.update({ ...options, disabled: true });
      popup.runRequests();
      floating.setAttribute('data-open', '');
      manager.update({ ...options, initialFocus: true, disabled: false });
      await settle();

      expect(document.activeElement).toBe(reference);
      manager.handle.dispose();
    });

    // Issue 367 (design point 10-367a (1), chosen by the user 2026-11-27): a bar trigger's blur close before its
    // press-opened menu's initial focus is held by the `interactions` module until this module's initial-focus arm, which
    // re-judges it from where the focus is before the initial focus moves: outside the popup and the bar, the held close
    // is sent with `trigger-focus`.
    it('port: the initial-focus arm sends a bar trigger\'s held blur close when focus is outside the popup and the bar', async () => {
      const bar = sessionPopup();
      bar.attachSession();
      const popup = sessionPopup();
      popup.attachSession({ session: { parentToken: bar.token } });
      const reference = element('button', 'reference', { id: 'reference' });
      const outside = element('button', 'outside');
      document.body.append(reference, outside);
      const menu = { rootId: 'root', release: true, keepArmedWhenClosed: true };
      const trigger = popup.attachTrigger(reference, { trigger: { menu } });
      reference.focus();
      popup.setOpen(true, 'trigger-press', reference.id, 'mousedown');
      trigger.update(JSON.stringify({ sessionToken: popup.token, trigger: { menu, focus: {} } }));

      outside.focus();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(popup.open).toBe(true);

      const floating = element('div', undefined, { 'data-open': '' });
      floating.append(element('button', 'one'));
      document.body.append(floating);
      const manager = attachManager(floating, { modal: false, domReferenceId: 'reference', sessionToken: popup.token });
      await settle();

      expect(popup.open).toBe(false);
      expect(popup.changes.filter((change) => !change.open).map((change) => change.details.reason)).toEqual(['trigger-focus']);
      manager.handle.dispose();
    });

    // Base UI's popup took its initial focus in the open's commit, before the move the held blur records; a menubar's hover
    // highlight then focused the sibling trigger, and the focus stays there.
    it('port: the initial-focus arm takes no initial focus when a held bar trigger blur moved the focus to a sibling trigger', async () => {
      const bar = sessionPopup();
      bar.attachSession();
      const popup = sessionPopup();
      popup.attachSession({ session: { parentToken: bar.token } });
      const sibling = sessionPopup();
      sibling.attachSession({ session: { parentToken: bar.token } });
      const reference = element('button', 'reference', { id: 'reference' });
      const siblingTrigger = element('button', 'sibling');
      document.body.append(reference, siblingTrigger);
      const menu = { rootId: 'root', release: true, keepArmedWhenClosed: true };
      const trigger = popup.attachTrigger(reference, { trigger: { menu } });
      sibling.attachTrigger(siblingTrigger, { trigger: { menu } });
      reference.focus();
      popup.setOpen(true, 'trigger-press', reference.id, 'mousedown');
      trigger.update(JSON.stringify({ sessionToken: popup.token, trigger: { menu, focus: {} } }));

      siblingTrigger.focus();
      await new Promise((resolve) => setTimeout(resolve, 0));

      const floating = element('div', undefined, { 'data-open': '' });
      floating.append(element('button', 'one'));
      document.body.append(floating);
      const manager = attachManager(floating, { modal: false, domReferenceId: 'reference', sessionToken: popup.token });
      await settle();

      expect(popup.open).toBe(true);
      expect(document.activeElement).toBe(siblingTrigger);
      manager.handle.dispose();
    });

    // F1 of PR 183 (settled by the orchestrator 2026-11-04 as (b)): Base UI records the element focused before the open in a
    // layout effect, before list navigation moves focus in. The port's handle can attach after the `composite` module's
    // open focus moved focus in, so the manager takes the element focus came from, which the module marked in the session.
    // Only that element is replaced, and only at the open's first arm: an element the author focused, or a re-arm while
    // open, keeps Base UI's record.
    it('port: at the first arm the list module’s open focus gives the element focus came from; the author’s focus and a re-arm keep Base UI’s record', async () => {
      const reference = element('button', 'reference', { id: 'reference' });
      const second = element('button', 'second', { id: 'second' });
      const elsewhere = element('input', 'elsewhere');
      document.body.append(elsewhere, reference, second);
      const options: FocusManagerOptions = { modal: false, initialFocus: false, openInteractionType: null, domReferenceId: 'reference' };
      const open = () => {
        const popup = sessionPopup({ open: true });
        popup.attachSession();
        const floating = element('div', undefined, { 'data-open': '' });
        const one = element('button', 'one');
        const two = element('button', 'two');
        floating.append(one, two);
        document.body.append(floating);
        return { popup, floating, one, two, data: getSession(popup.token)!.dataRef.current };
      };

      // The list's open focus moved focus from `elsewhere` (a programmatic open) to its first item before the attach.
      elsewhere.focus();
      const listed = open();
      listed.data['iodine.composite.openFocus'] = { element: listed.one, origin: elsewhere };
      listed.one.focus();
      const late = attachManager(listed.floating, { ...options, sessionToken: listed.popup.token });
      await settle();
      late.update({ ...options, sessionToken: listed.popup.token, disabled: true });
      await settle();
      expect(document.activeElement).toBe(elsewhere);
      late.handle.dispose();
      listed.floating.remove();

      // A re-arm while open (a detached trigger switch) records the item inside, as Base UI's effect does; a kept-mounted
      // popup's close returns focus to it.
      elsewhere.focus();
      const switched = open();
      const manager = attachManager(switched.floating, { ...options, sessionToken: switched.popup.token });
      await settle();
      switched.data['iodine.composite.openFocus'] = { element: switched.one, origin: elsewhere };
      switched.one.focus();
      manager.update({ ...options, sessionToken: switched.popup.token, domReferenceId: 'second' });
      await settle();
      // The close hides the kept-mounted popup, which drops focus to the body.
      switched.one.blur();
      manager.update({ ...options, sessionToken: switched.popup.token, domReferenceId: 'second', disabled: true });
      await settle();
      expect(document.activeElement).toBe(switched.one);
      manager.handle.dispose();
      switched.floating.remove();

      // The author focused another element inside before the attach, after the list's open focus marked its item: Base UI
      // records the author's element, and the return is lost when the popup leaves the document.
      elsewhere.focus();
      const authored = open();
      authored.data['iodine.composite.openFocus'] = { element: authored.one, origin: elsewhere };
      authored.two.focus();
      const author = attachManager(authored.floating, { ...options, sessionToken: authored.popup.token });
      await settle();
      author.update({ ...options, sessionToken: authored.popup.token, disabled: true });
      authored.floating.remove();
      await settle();
      expect(document.activeElement).toBe(document.body);
    });

    // DP 10-179d (a), chosen by the user 2026-11-29 (issue 179): Base UI's initial focus runs in the open's commit, with list
    // navigation's open focus, before any user move. A handle that attaches after the `composite` module's open focus moved
    // focus in finds the open's initial focus spent, and leaves the focus where it was moved since; an arm with no mark
    // still takes the initial focus.
    const markedList = () => {
      const reference = element('button', 'reference', { id: 'reference' });
      document.body.append(reference);
      const options: FocusManagerOptions = { modal: false, domReferenceId: 'reference' };
      const popup = sessionPopup({ open: true });
      popup.attachSession();
      const floating = element('div', undefined, { 'data-open': '' });
      const one = element('button', 'one');
      const two = element('button', 'two');
      floating.append(one, two);
      document.body.append(floating);
      const attachLate = (extra: FocusManagerOptions = {}) => attachManager(floating, { ...options, sessionToken: popup.token, ...extra });
      return { reference, floating, one, two, attachLate, data: getSession(popup.token)!.dataRef.current };
    };

    it('port: an arm after the list module’s open focus takes no initial focus', { tags: ['coverage'] }, async () => {
      // The list's open focus moved focus to its first item, then the focus moved to the trigger before the attach.
      const listed = markedList();
      listed.data['iodine.composite.openFocus'] = { element: listed.one, origin: listed.reference };
      listed.one.focus();
      listed.reference.focus();
      listed.attachLate();
      await settle();
      expect(document.activeElement).toBe(listed.reference);
    });

    // The release-readiness work, 2026-12-17: a handle that attached after the list had queued its open focus, and before that
    // focus's frame, queued its own in its place, so the first focusable element of the popup kept the focus from the item.
    for (const [lands, tags] of [[true, []], [false, ['coverage']]] as [boolean, string[]][]) {
      it(`port: an arm while the list module’s open focus waits for its frame leaves the focus to the list, unless that focus does not land (lands: ${lands})`, { tags }, async () => {
        const listed = markedList();
        listed.reference.focus();
        listed.data['iodine.composite.queuedFocus'] = true;
        enqueueFocus(listed.two, {
          shouldFocus: () => {
            delete listed.data['iodine.composite.queuedFocus'];
            if (lands) {
              listed.two.focus();
              listed.data['iodine.composite.openFocus'] = { element: listed.two, origin: listed.reference };
            }
            return false;
          },
        });
        listed.attachLate();
        await settle();
        await settle();
        expect(document.activeElement).toBe(lands ? listed.two : listed.one);
      });
    }

    // The review of the fix above: the list queued its focus a second time, for another item, and the arm took the first one's
    // frame for a place lost to another focus, so nothing inside the popup took the focus when the item did not.
    for (const [lands, tags] of [[true, ['coverage']], [false, []]] as [boolean, string[]][]) {
      it(`port: an arm while the list module queues its open focus again leaves the focus to the list, unless that focus does not land (lands: ${lands})`, { tags }, async () => {
        const listed = markedList();
        const queue = (item: HTMLElement): void => {
          listed.data['iodine.composite.queuedFocus'] = true;
          enqueueFocus(item, {
            shouldFocus: () => {
              delete listed.data['iodine.composite.queuedFocus'];
              if (lands) {
                item.focus();
                listed.data['iodine.composite.openFocus'] = { element: item, origin: listed.reference };
              }
              return false;
            },
          });
        };
        listed.reference.focus();
        queue(listed.one);
        listed.attachLate();
        await Promise.resolve();
        queue(listed.two);
        await settle();
        await settle();
        await settle();
        expect(document.activeElement).toBe(lands ? listed.two : listed.one);
      });
    }

    // The same review, round five: a focus of another popup that took the list's place in the queue, a focus the user moved inside
    // the popup meanwhile, and a mark whose focus is gone, which says nothing.
    it.each([
      ['another queued focus replaced the list’s', 'elsewhere'],
      ['the user moved the focus inside and the item takes none', 'three'],
      ['no focus is queued any more', 'one'],
    ])('port: an arm that finds the list module’s open focus waiting, where %s', { tags: ['coverage'] }, async (_, focused) => {
      const listed = markedList();
      const three = element('button', 'three');
      const elsewhere = element('button', 'elsewhere');
      listed.floating.append(three);
      document.body.append(elsewhere);
      listed.reference.focus();
      listed.data['iodine.composite.queuedFocus'] = true;
      if (focused !== 'one') {
        enqueueFocus(listed.two, {
          shouldFocus: () => {
            delete listed.data['iodine.composite.queuedFocus'];
            return false;
          },
        });
      }
      listed.attachLate({ closeOnFocusOut: false });
      await Promise.resolve();
      if (focused === 'elsewhere') {
        enqueueFocus(elsewhere);
      } else if (focused === 'three') {
        three.focus();
      }
      await settle();
      await settle();
      expect((document.activeElement as HTMLElement).textContent || (document.activeElement as HTMLElement).dataset.testid).toBe(focused);
      elsewhere.remove();
    });

    // The third review of the fixes, 2026-12-16: a Tab pressed while the open awaited C# took the focus to the next control, and
    // the popup took it from there as it opened, so the letters typed next were lost.
    it.each(['before the arm', 'before the focus it asked for runs'])('port: an open the user moved on from %s takes no initial focus, unless the focus moved again', async (when) => {
      for (const movedAgain of [false, true]) {
        const left = markedList();
        const next = element('button', 'next');
        const other = element('button', 'other');
        document.body.append(next, other);
        left.reference.focus();
        const move = () => {
          next.focus();
          left.data['iodine.composite.movedOn'] = { to: next, until: performance.now() + 5_000 };
          if (movedAgain) {
            other.focus();
          }
        };
        if (when === 'before the arm') {
          move();
          left.attachLate();
        } else {
          // A popup that closes when the focus leaves its trigger holds its focus for that close instead.
          left.attachLate({ closeOnFocusOut: false });
          await Promise.resolve();
          move();
        }
        await settle();
        expect([movedAgain, document.activeElement]).toEqual([movedAgain, movedAgain ? left.one : next]);
        [left.floating, left.reference, next, other].forEach((node) => node.remove());
      }
    });

    // The review of that fix, 2026-12-16: this handle attaches after the list's keys on Server and replays the focus-out of the
    // trigger, so its close came before the item the Enter chose.
    it('port: a close for the focus that left waits behind the keys the list keeps for an Enter', async () => {
      const left = markedList();
      const next = element('button', 'next');
      document.body.append(next);
      const kept: Array<[Element | null, () => void]> = [];
      let waits = true;
      left.data['iodine.composite.keptKeys'] = (to: Element | null, close: () => void) => {
        if (waits) {
          kept.push([to, close]);
        }
        return waits;
      };
      left.reference.focus();
      noteReferenceFocusOut(left.reference, new FocusEvent('focusout', { relatedTarget: next }));
      next.focus();
      const manager = left.attachLate();
      await settle();
      expect([kept.map(([to]) => to), manager.fake.reported(FOCUS_OUT_CLOSE_REPORT).length]).toEqual([[next], 0]);

      waits = false;
      kept[0]![1]();
      await settle();
      expect(manager.fake.reported<FocusOutCloseRequest>(FOCUS_OUT_CLOSE_REPORT).map(({ event }) => event.type)).toEqual(['focusout']);
      next.remove();
    });

    it('port: the mark of where the user took the focus ends with its open', async () => {
      const left = markedList();
      left.attachLate();
      await settle();
      left.data['iodine.composite.movedOn'] = { to: left.reference, until: performance.now() + 5_000 };
      left.floating.removeAttribute('data-open');
      await settle();
      expect(left.data['iodine.composite.movedOn']).toBeUndefined();
    });

    it('port: an arm with no open-focus mark takes the initial focus', { tags: ['coverage'] }, async () => {
      const plain = markedList();
      plain.reference.focus();
      plain.attachLate();
      await settle();
      expect(document.activeElement).toBe(plain.one);
    });

    // Issue 433 (the verifier of PR 436): C# sends a kept-mounted list no update on a close unless its options changed, so
    // the list may never hear a controlled close before the reopen's arm. The focus manager's own close always reaches it
    // (its `open` input changes), and a mark it saw then is the earlier open's: the reopen's arm takes the initial focus.
    it('port: a reopen’s arm with an earlier open’s mark takes the initial focus', { tags: ['coverage'] }, async () => {
      const kept = markedList();
      kept.attachLate();
      await settle();
      kept.data['iodine.composite.openFocus'] = { element: kept.one, origin: null };
      kept.floating.removeAttribute('data-open');
      await settle();
      kept.reference.focus();
      kept.floating.setAttribute('data-open', '');
      await settle();
      expect(document.activeElement).toBe(kept.one);
    });

    // DP 10-433 (a), chosen by the user 2026-11-30 (issue 433): Base UI's open gives the focus to whichever `enqueueFocus`
    // runs last, a custom target when the list is populated at the open's commit and the list's item when it populates
    // later. The port's late arm keeps the list's item, as Base UI's later case does; no family of v1.9.0 pairs a consumer
    // target with a list that moves real focus.
    it('port: a late arm after the list module’s open focus moves no focus to a custom initial target', { tags: ['coverage'] }, async () => {
      // The focus left the list's item before the arm (with it still inside, the effect's own focus-inside check keeps it).
      const listed = markedList();
      listed.two.id = 'custom-target';
      listed.data['iodine.composite.openFocus'] = { element: listed.one, origin: listed.reference };
      listed.one.focus();
      listed.reference.focus();
      listed.attachLate({ initialFocusId: 'custom-target' });
      await settle();
      expect(document.activeElement).toBe(listed.reference);
    });

    // Issue 433: the page keeps one pending focus, and another popup's or a return focus may hold it; it is not the list's,
    // whose open focus already moved in, so the open's initial focus stays spent and the pending focus runs.
    it('port: an arm after the list module’s open focus takes no initial focus while another focus is pending', async () => {
      const listed = markedList();
      const other = element('button', 'other');
      document.body.append(other);
      listed.data['iodine.composite.openFocus'] = { element: listed.one, origin: listed.reference };
      listed.one.focus();
      listed.reference.focus();
      enqueueFocus(other);
      listed.attachLate();
      await settle();
      expect(document.activeElement).toBe(other);
    });

    // `fireEvent`'s defaults: the events bubble (but mouseenter and mouseleave), are cancelable and composed.
    const mouse = (target: EventTarget, type: string, init: MouseEventInit = {}) => {
      const bubbles = type !== 'mouseenter' && type !== 'mouseleave';
      target.dispatchEvent(new MouseEvent(type, { bubbles, cancelable: bubbles, composed: true, ...init }));
    };
    const pointer = (target: EventTarget, type: string, init: PointerEventInit = {}) => {
      target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, ...init }));
    };
    // user-event's primary mouse click: the pointer, mouse and click events of one press.
    const userClick = (target: HTMLElement) => {
      pointer(target, 'pointerdown', { pointerType: 'mouse', button: 0, buttons: 1 });
      mouse(target, 'mousedown', { button: 0, buttons: 1, detail: 1 });
      target.focus();
      pointer(target, 'pointerup', { pointerType: 'mouse', button: 0 });
      mouse(target, 'mouseup', { button: 0, detail: 1 });
      pointer(target, 'click', { pointerType: 'mouse', button: 0, detail: 1 });
    };

    it('port: a press outside a non-modal popup requests one close of the session, the focus-out or the outside press', async () => {
      // ADR 04 Amendments 2026-10-29 (gap 14 of M4 track 5): on Server a real press on a focusable element outside a
      // non-modal popup raised the focus manager's focus-out and the dismiss handle's outside-press before the first
      // commit returned, so the consumer's callback ran twice. Whichever comes first claims the session's close in flight
      // (jsdom delivers the deferred focus-out after the click; a browser's focusin comes before it); `commit: false`
      // holds the first unanswered.
      const popup = sessionPopup({ open: true, commit: false });
      popup.attachSession({ session: { dismiss: { outsidePressEvent: { mouse: 'intentional' } } } });
      const reference = element('button', 'reference', { id: 'reference' });
      const floating = element('div', 'floating', { role: 'dialog', tabindex: '-1', 'data-open': '' });
      const inside = element('button', 'inside');
      floating.append(inside);
      const outside = element('button', 'outside');
      document.body.append(reference, floating, outside);
      popup.attachTrigger(reference);
      popup.setReference(reference);
      popup.attachFloating(floating);
      const manager = attachManager(floating, { modal: false, sessionToken: popup.token });
      await Promise.resolve();
      inside.focus();

      userClick(outside);
      await new Promise((resolve) => setTimeout(resolve, 0));

      const focusOut = manager.fake.reported(FOCUS_OUT_CLOSE_REPORT).length;
      const outsidePress = popup.requests.filter((request) => request.method === 'OnRequest' && request.payload.open === false).length;
      expect(focusOut + outsidePress).toBe(1);
    });

    it('port: focus returns on close to a trigger that became the session reference while the popup was open', async () => {
      // MenuRoot.triggerless.test.tsx's "preserves real trigger registration": a root opened without a trigger claims one
      // that mounts while it is open (useImplicitActiveTrigger), and the return-focus effect re-arms for that reference
      // with no update of the manager's own options. The popup then leaves the document with no update either.
      const popup = sessionPopup({ open: true });
      popup.attachSession();
      const floating = element('div', 'floating', { role: 'menu', tabindex: '-1', 'data-open': '' });
      const inside = element('button', 'inside');
      floating.append(inside);
      document.body.append(floating);
      popup.attachFloating(floating);
      const manager = attachManager(floating, { modal: false, sessionToken: popup.token });
      await settle();
      inside.focus();

      const trigger = element('button', 'trigger', { id: 'trigger' });
      document.body.append(trigger);
      popup.attachTrigger(trigger);
      popup.setReference(trigger);
      await settle();
      floating.removeAttribute('data-open');
      floating.remove();
      manager.handle.dispose();
      await settle();

      expect(document.activeElement).toBe(trigger);
    });

    it('focuses without a frame delay when a screen reader press opens it', async () => {
      const popup = sessionPopup();
      popup.attachSession();
      const reference = element('button', 'reference', { id: 'reference' });
      document.body.append(reference);
      popup.attachTrigger(reference, { trigger: { click: { event: 'mousedown' } } });

      // A screen reader press is a `mousedown` with `detail: 0`; with no `pointerdown` before it, the click region opens
      // on the next frame, as Base UI's does.
      mouse(reference, 'mousedown', { detail: 0 });
      await nextFrame();
      expect(popup.open).toBe(true);

      // C#'s opening batch, then the manager's attach.
      const floating = element('div', 'floating', { role: 'dialog', tabindex: '-1', 'data-open': '' });
      const one = element('button', 'one');
      floating.append(one);
      document.body.append(floating);
      popup.attachFloating(floating);
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 0);
      attachManager(floating, { sessionToken: popup.token });
      await Promise.resolve();
      await Promise.resolve();

      expect(document.activeElement).toBe(one);
    });

    // The scenario suite, 2026-12-16: a button in the innermost of three dialogs closes them all, pressed before the innermost's
    // manager attached. The outer two end their exits in one task; the innermost has no exit of its own and goes with them.
    it('port: two levels hidden in one task return the focus past the level above them, which goes with them', async () => {
      const opener = element('button', 'opener', { id: 'opener' });
      document.body.append(opener);
      const level = (name: string, parentToken?: string) => {
        const popup = sessionPopup();
        popup.attachSession({ session: { open: true, ...(parentToken === undefined ? {} : { parentToken }) } });
        const floating = element('div', name, { tabindex: '-1', 'data-open': '' });
        const button = element('button', `${name}-button`);
        floating.append(button);
        document.body.append(floating);
        popup.attachFloating(floating);
        return { popup, floating, button };
      };
      opener.focus();
      const outer = level('outer');
      attachManager(outer.floating, { sessionToken: outer.popup.token, domReferenceId: 'opener' });
      await settle();
      const middle = level('middle', outer.popup.token);
      attachManager(middle.floating, { sessionToken: middle.popup.token, domReferenceId: undefined, openInteractionType: null });
      await settle();
      const inner = level('inner', middle.popup.token);
      inner.button.focus();
      const innerManager = attachManager(inner.floating, { sessionToken: inner.popup.token, domReferenceId: undefined });
      await settle();
      expect(document.activeElement).toBe(inner.button);

      outer.floating.removeAttribute('data-open');
      middle.floating.removeAttribute('data-open');
      await settle();
      outer.floating.setAttribute('hidden', '');
      middle.floating.setAttribute('hidden', '');
      await settle();
      expect(document.activeElement).toBe(opener);

      innerManager.handle.dispose();
      for (const { floating } of [outer, middle, inner]) {
        floating.remove();
      }
      await settle();
      expect(document.activeElement).toBe(opener);
    });

    it('always returns to the reference for nested elements', async () => {
      const outer = sessionPopup();
      const inner = sessionPopup();
      outer.attachSession({ session: { dismiss: { bubblesOutsidePress: false } } });
      inner.attachSession({ session: { parentToken: outer.token, dismiss: { bubblesOutsidePress: false } } });
      const openDialog = element('button', 'open-dialog', { id: 'open-dialog' });
      document.body.append(openDialog);
      outer.attachTrigger(openDialog, { trigger: { click: {} } });

      userClick(openDialog);
      expect(outer.open).toBe(true);
      const outerPortal = renderPortal((wrapper) => document.body.append(wrapper));
      const outerFloating = element('div', 'outer-floating', { tabindex: '-1' });
      const openNested = element('button', 'open-nested-dialog', { id: 'open-nested-dialog' });
      outerFloating.append(openNested, element('button', 'close-dialog'));
      outerPortal.open(outerFloating, { modal: true, sessionToken: outer.token, domReferenceId: 'open-dialog' });
      outer.attachFloating(outerFloating);
      await settle();
      inner.attachTrigger(openNested, { trigger: { click: {} } });

      userClick(openNested);
      expect(inner.open).toBe(true);
      // The nested portal's container is the enclosing portal's node (FLT-API-13).
      const innerPortal = renderPortal((wrapper) => outerFloating.append(wrapper), { container: outerPortal.node });
      const innerFloating = element('div', 'inner-floating', { tabindex: '-1' });
      innerFloating.append(element('button', 'close-nested-dialog'));
      const innerManager = innerPortal.open(innerFloating, { modal: true, sessionToken: inner.token, domReferenceId: 'open-nested-dialog' });
      const innerHandle = inner.attachFloating(innerFloating);
      await settle();
      expect(document.querySelector('[data-testid="close-nested-dialog"]')).not.toBeNull();

      pointer(document.body, 'pointerdown');
      expect(inner.open).toBe(false);
      expect(outer.open).toBe(true);
      await innerPortal.close(innerManager);
      innerHandle.dispose();
      expect(document.activeElement).toBe(openNested);

      pointer(document.body, 'pointerdown');
      expect(outer.open).toBe(false);
    });

    it('mixed modality and nesting', async () => {
      const outer = sessionPopup();
      const side = sessionPopup();
      outer.attachSession({ session: { dismiss: { bubblesOutsidePress: false } } });
      side.attachSession({ session: { parentToken: outer.token, dismiss: { bubblesOutsidePress: false } } });
      const openDialog = element('button', 'open-dialog', { id: 'open-dialog' });
      document.body.append(openDialog);
      outer.attachTrigger(openDialog, { trigger: { click: {} } });

      userClick(openDialog);
      const outerPortal = renderPortal((wrapper) => document.body.append(wrapper));
      const outerFloating = element('div', 'outer-floating', { tabindex: '-1' });
      const openNested = element('button', 'open-nested-dialog');
      outerFloating.append(element('button', 'close-dialog'), openNested);
      const outerManager = outerPortal.open(outerFloating, { modal: false, sessionToken: outer.token, domReferenceId: 'open-dialog' });
      outer.attachFloating(outerFloating);
      await settle();

      // `onClick={() => setSideDialogOpen(true)}`: a controlled open of the side dialog, a tree child of the outer one
      // rendered beside it in its own portal.
      userClick(openNested);
      side.setOpen(true);
      const sidePortal = renderPortal((wrapper) => outerPortal.wrapper.after(wrapper));
      const sideFloating = element('div', 'side-floating', { tabindex: '-1' });
      sideFloating.append(element('button', 'close-nested-dialog'));
      sidePortal.open(sideFloating, { modal: true, sessionToken: side.token, domReferenceId: null });
      side.attachFloating(sideFloating);
      await settle();

      // Focus moved into the side dialog, a descendant node: the outer non-modal dialog asks for no close.
      expect(document.activeElement).toBe(byTestId('close-nested-dialog'));
      expect(outerManager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(0);
      expect(document.querySelector('[data-testid="close-dialog"]')).not.toBeNull();
      expect(document.querySelector('[data-testid="close-nested-dialog"]')).not.toBeNull();
    });

    it('focus does not return to reference when floating element is triggered by hover', async () => {
      const popup = sessionPopup();
      popup.attachSession();
      const reference = element('button', 'reference', { id: 'reference' });
      document.body.append(reference);
      popup.attachTrigger(reference, { trigger: { hover: {} } });
      reference.focus();

      mouse(reference, 'mouseenter');
      await settle();
      expect(popup.open).toBe(true);
      const floating = element('div', 'floating', { tabindex: '-1', 'data-open': '' });
      document.body.append(floating);
      popup.attachFloating(floating, { floating: { hover: { closeDelay: 0 } } });
      const manager = attachManager(floating, { sessionToken: popup.token });
      await settle();
      expect(document.activeElement).toBe(floating);

      mouse(floating, 'mouseleave');
      await settle();
      expect(popup.open).toBe(false);
      await unmount(manager);

      expect(document.activeElement).not.toBe(reference);
    });

    describe('Navigation', () => {
      // test/floating-ui-tests/Navigation.tsx's Product item: hover, focus and dismiss on the reference, a non-modal
      // manager without initial focus in a portal. The safe polygon is left out: its pointer geometry is the hover
      // region's own titles; the floating element's leave closes through its handle.
      function renderNavigation() {
        const popup = sessionPopup();
        popup.attachSession({ session: { dismiss: {} } });
        const product = element('a', 'product', { href: '#', id: 'product' });
        document.body.append(product);
        popup.attachTrigger(product, { trigger: { hover: {}, focus: {} } });
        const portal = renderPortal((wrapper) => document.body.append(wrapper));
        let floating: HTMLElement | null = null;
        let manager: Manager | null = null;
        return {
          popup,
          product,
          get floating() {
            return floating!;
          },
          /** C#'s batch after a commit: renders the subnavigation when open, removes it when closed. */
          async render() {
            if (popup.open && manager === null) {
              floating = element('div', 'subnavigation');
              floating.append(element('button', 'close'), element('a', 'link-1', { href: '#' }));
              manager = portal.open(floating, { modal: false, initialFocus: false, sessionToken: popup.token, domReferenceId: 'product' });
              popup.attachFloating(floating, { floating: { hover: { closeDelay: 0 } } });
            } else if (!popup.open && manager !== null) {
              await portal.close(manager);
              manager = null;
            }
            await settle();
          },
        };
      }

      it('does not re-open after closing via escape key', async () => {
        const nav = renderNavigation();
        mouse(nav.product, 'mouseenter');
        await settle();
        await nav.render();
        expect(nav.popup.open).toBe(true);

        keyDown(document.activeElement ?? document.body, 'Escape');
        expect(nav.popup.open).toBe(false);
        await nav.render();
        await nav.render();

        expect(document.activeElement).toBe(nav.product);
        expect(nav.popup.open).toBe(false);
        expect(document.querySelector('[data-testid="link-1"]')).toBeNull();
      });

      it('closes when unhovering floating element even when focus is inside it', async () => {
        const nav = renderNavigation();
        mouse(nav.product, 'mouseenter');
        await settle();
        await nav.render();
        expect(nav.popup.open).toBe(true);

        // userEvent.click(subnavigation): the pointer leaves the reference for the floating element; the press focuses inside.
        mouse(nav.product, 'mouseleave');
        mouse(nav.floating, 'mouseenter');
        byTestId('close').focus();
        mouse(nav.floating, 'mouseleave');
        await settle();
        expect(nav.popup.open).toBe(false);
        await nav.render();
        await nav.render();

        mouse(nav.product, 'mouseenter');
        await settle();
        await nav.render();
        mouse(nav.product, 'mouseleave');
        await settle();
        await nav.render();

        expect(nav.popup.open).toBe(false);
        expect(document.querySelector('[data-testid="subnavigation"]')).toBeNull();
      });
    });

    it('dismisses when clicking outside a shared shadow root while focus is managed', async () => {
      const popup = sessionPopup({ open: true });
      popup.attachSession({ session: { dismiss: {} } });
      const reference = element('button', 'reference', { id: 'reference' });
      document.body.append(reference);
      popup.attachTrigger(reference);
      popup.setReference(reference);
      const host = element('div');
      document.body.append(host);
      const shadowRoot = host.attachShadow({ mode: 'open' });
      // The port renders in the top document; the portal moves the node into the shadow root (a script-held container).
      const portal = renderPortal((wrapper) => document.body.append(wrapper), { container: shadowRoot });
      const floating = element('div', 'dialog', { role: 'dialog', tabindex: '-1' });
      portal.open(floating, { modal: true, sessionToken: popup.token });
      popup.attachFloating(floating);
      await settle();
      expect(floating.getRootNode()).toBe(shadowRoot);

      userClick(document.body);

      expect(popup.open).toBe(false);
      expect(popup.changes.at(-1)?.details.reason).toBe('outside-press');
    });

    // Port titles for the rows' session clauses (FLT-FOC-08's virtual branch, FLT-FOC-11's registered triggers).
    it('port: where preventScroll is unsupported, an outside press returns focus only when a screen reader made it', async () => {
      const popup = sessionPopup();
      popup.attachSession({ session: { dismiss: {} } });
      const reference = element('button', 'reference', { id: 'reference' });
      document.body.append(reference);
      popup.attachTrigger(reference, { trigger: { click: {} } });
      const open = async () => {
        userClick(reference);
        expect(popup.open).toBe(true);
        const floating = element('div', 'floating', { tabindex: '-1', 'data-open': '' });
        document.body.append(floating);
        const handle = popup.attachFloating(floating);
        const manager = attachManager(floating, { sessionToken: popup.token });
        await settle();
        expect(document.activeElement).toBe(floating);
        return { manager, handle };
      };

      // jsdom's focus() never reads `preventScroll`: a mouse press outside returns no focus.
      const first = await open();
      pointer(document.body, 'pointerdown', { pointerType: 'mouse' });
      expect(popup.open).toBe(false);
      await unmount(first.manager);
      first.handle.dispose();
      expect(document.activeElement).not.toBe(reference);

      // A virtual pointer press (no pointer type, detail 0) returns it.
      const second = await open();
      pointer(document.body, 'pointerdown', { pointerType: '' });
      expect(popup.open).toBe(false);
      await unmount(second.manager);

      expect(document.activeElement).toBe(reference);
    });

    // FLT-ALG-22's tree clause, without the portal whose focus-out marker would keep the popup open anyway.
    it('port: focus moving from a non-modal popup into a nested popup asks for no close', async () => {
      const outer = sessionPopup();
      const inner = sessionPopup();
      outer.attachSession();
      inner.attachSession({ session: { parentToken: outer.token } });
      const reference = element('button', 'reference', { id: 'reference' });
      document.body.append(reference);
      outer.attachTrigger(reference, { trigger: { click: {} } });
      userClick(reference);
      const outerFloating = element('div', 'outer-floating', { tabindex: '-1', 'data-open': '' });
      outerFloating.append(element('button', 'outer-inside'));
      document.body.append(outerFloating);
      outer.attachFloating(outerFloating);
      const outerManager = attachManager(outerFloating, { modal: false, sessionToken: outer.token });
      await settle();
      expect(document.activeElement).toBe(byTestId('outer-inside'));

      inner.setOpen(true);
      const innerFloating = element('div', 'inner-floating', { tabindex: '-1', 'data-open': '' });
      innerFloating.append(element('button', 'inner-inside'));
      document.body.append(innerFloating);
      inner.attachFloating(innerFloating);
      attachManager(innerFloating, { modal: false, sessionToken: inner.token, domReferenceId: null });
      await settle();

      expect(document.activeElement).toBe(byTestId('inner-inside'));
      expect(outerManager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(0);
    });

    // FLT-FOC-07's tree clause: focus inside a descendant node's floating element counts as inside the floating tree.
    it('port: closing a popup while focus is inside its nested popup returns focus to the reference', async () => {
      const outer = sessionPopup();
      const inner = sessionPopup();
      outer.attachSession();
      inner.attachSession({ session: { parentToken: outer.token } });
      const reference = element('button', 'reference', { id: 'reference' });
      document.body.append(reference);
      outer.attachTrigger(reference, { trigger: { click: {} } });
      userClick(reference);
      const outerFloating = element('div', 'outer-floating', { tabindex: '-1', 'data-open': '' });
      outerFloating.append(element('button', 'outer-inside'));
      document.body.append(outerFloating);
      outer.attachFloating(outerFloating);
      const outerManager = attachManager(outerFloating, { modal: false, sessionToken: outer.token });
      await settle();

      // The nested popup renders elsewhere in the document; focus moves into it.
      inner.setOpen(true);
      const innerFloating = element('div', 'inner-floating', { tabindex: '-1', 'data-open': '' });
      const innerInside = element('button', 'inner-inside');
      innerFloating.append(innerInside);
      document.body.append(innerFloating);
      inner.attachFloating(innerFloating);
      innerInside.focus();
      await settle();

      await unmount(outerManager);

      expect(document.activeElement).toBe(reference);
    });

    // FLT-ALG-22's ancestor clause: an ancestor node's floating element is related.
    it("port: focus moving from a nested non-modal popup to its parent's floating element asks for no close", async () => {
      const outer = sessionPopup();
      const inner = sessionPopup();
      outer.attachSession();
      inner.attachSession({ session: { parentToken: outer.token } });
      outer.setOpen(true);
      const outerFloating = element('div', 'outer-floating', { tabindex: '-1', 'data-open': '' });
      document.body.append(outerFloating);
      outer.attachFloating(outerFloating);
      const innerReference = element('button', 'inner-reference', { id: 'inner-reference' });
      outerFloating.append(innerReference);
      inner.attachTrigger(innerReference, { trigger: { click: {} } });
      userClick(innerReference);
      const innerFloating = element('div', 'inner-floating', { tabindex: '-1', 'data-open': '' });
      innerFloating.append(element('button', 'inner-inside'));
      document.body.append(innerFloating);
      inner.attachFloating(innerFloating);
      const innerManager = attachManager(innerFloating, { modal: false, sessionToken: inner.token, domReferenceId: 'inner-reference' });
      await settle();
      expect(document.activeElement).toBe(byTestId('inner-inside'));

      outerFloating.focus();
      await settle();

      expect(innerManager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(0);
    });

    it('port: focus moving from a non-modal popup to another of its registered triggers asks for no close', async () => {
      const popup = sessionPopup();
      popup.attachSession();
      const reference = element('button', 'reference', { id: 'reference' });
      const other = element('button', 'other', { id: 'other' });
      document.body.append(reference, other);
      popup.attachTrigger(reference, { trigger: { click: {} } });
      popup.attachTrigger(other, { trigger: { click: {} } });
      userClick(reference);
      const floating = element('div', 'floating', { tabindex: '-1', 'data-open': '' });
      floating.append(element('button', 'inside'));
      document.body.append(floating);
      popup.attachFloating(floating);
      const manager = attachManager(floating, { modal: false, sessionToken: popup.token });
      await settle();
      expect(document.activeElement).toBe(byTestId('inside'));

      other.focus();
      await settle();

      expect(manager.fake.reported(FOCUS_OUT_CLOSE_REPORT)).toHaveLength(0);
    });
  });
});
