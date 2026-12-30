/// <reference types="node" />
import type { PlaywrightTestProject } from '@playwright/test';
import type { RenderMode } from './helpers/test';

// The cross-browser suite: which L4 specs run on Playwright's Firefox and WebKit, and which of their titles do not, with the
// reason. This file is the one place both are decided (CONTEXT.md, "Cross-browser").
//
//   IODINE_CROSS_BROWSER=suite npx playwright test --project=firefox-server   the suite, as CI runs it
//   IODINE_CROSS_BROWSER=all   npx playwright test --project=webkit-server    every spec, nothing excluded: to measure again
//
// Without the variable the config has the two Chromium projects alone, so `npx playwright test`, CI's `--project server`
// and `--project wasm` and the red check's `--list` see nothing of this file.

type Engine = 'firefox' | 'webkit';

/** Titles that do not run on an engine. A title is its last words, or its describes and itself joined with ` › `. */
export interface Exclusion {
  on: readonly Engine[];
  /** The render mode it is about; both when absent. A title runs wherever it passes. */
  mode?: RenderMode;
  /**
   * - `devtools`: the title drives Chromium through its DevTools protocol, which the other engines do not have.
   * - `engine`: the engine itself behaves otherwise, and the library follows it as Base UI does. The reason says what a user sees.
   * - `harness`: Playwright's build of the engine, or the title's own instrument, cannot do what the title needs.
   */
  kind: 'devtools' | 'engine' | 'harness';
  reason: string;
  titles: Readonly<Record<string, readonly string[]>>;
}

/** The specs of the suite: the files whose behaviour the engine decides. `cross-browser.spec.ts` holds the titles of its own. */
export const SUITE: readonly string[] = [
  'cross-browser.spec.ts',
  'accessibility.spec.ts',
  'accordion.spec.ts',
  'autocomplete.spec.ts',
  'autocomplete.form.spec.ts',
  'checkbox.spec.ts',
  'collapsible.spec.ts',
  'combobox.spec.ts',
  'combobox.chips.spec.ts',
  'combobox.input.spec.ts',
  'combobox.parts.spec.ts',
  'combobox.root-a.spec.ts',
  'combobox.root-b.spec.ts',
  'combobox.trigger.spec.ts',
  'context-menu.spec.ts',
  'dialog.spec.ts',
  'drawer.spec.ts',
  'field.own-event.spec.ts',
  'focus-manager.spec.ts',
  'form.spec.ts',
  'held-presses.spec.ts',
  'interactions.spec.ts',
  'menu.filter.spec.ts',
  'menu.filter-webkit.spec.ts',
  'menu.root.spec.ts',
  'menubar.spec.ts',
  'navigation-menu.spec.ts',
  'number-field.spec.ts',
  'number-field.input.spec.ts',
  'number-field.input-b1.spec.ts',
  'number-field.input-b2.spec.ts',
  'number-field.scrub.spec.ts',
  'otp-field.spec.ts',
  'otp-field.form.spec.ts',
  'otp-field.input.spec.ts',
  'otp-field.root.spec.ts',
  'popover.spec.ts',
  'popup-attach-order.spec.ts',
  'popup.bound-open.spec.ts',
  'positioning.spec.ts',
  'scenarios.data.spec.ts',
  'scroll-area.dom.spec.ts',
  'scroll-area.root.spec.ts',
  'scroll-area.scrollbar.spec.ts',
  'scroll-area.thumb.spec.ts',
  'scroll-area.viewport.spec.ts',
  'scroll-lock.spec.ts',
  'select-aligned.spec.ts',
  'select-form.spec.ts',
  'select-lifecycle.spec.ts',
  'select-nav.spec.ts',
  'select-press.spec.ts',
  'slider.control.spec.ts',
  'slider.field.spec.ts',
  'slider.root.spec.ts',
  'switch.spec.ts',
  'toast.root.spec.ts',
  'toast.viewport.spec.ts',
  'tooltip.spec.ts',
];

/**
 * The specs that stay on Chromium, with the reason of each group. A new spec goes into `SUITE` or into a group here
 * (`.github/scripts/cross-browser.test.mjs`). `IODINE_CROSS_BROWSER=all` runs them too.
 */
export const OMITTED: readonly { reason: string; files: readonly string[] }[] = [
  {
    reason:
      "A family that runs on code the suite drives through another one: Dialog's, Popover's and Tooltip's popups, Menu's root and Menubar, Select's and Combobox's lists, NumberField's input, the composite keys of Menubar and Accordion, Checkbox's hidden input.",
    files: [
      'alert-dialog.spec.ts',
      'checkbox-group.spec.ts',
      'combobox.form.spec.ts',
      'combobox.live-regions.spec.ts',
      'combobox.root-c.spec.ts',
      'combobox.root-d.spec.ts',
      'combobox.suites.spec.ts',
      'combobox.virtualize.spec.ts',
      'menu.filter-items.spec.ts',
      'menu.filter-submenu.spec.ts',
      'menu.others.spec.ts',
      'menu.parts.spec.ts',
      'menu.popups.spec.ts',
      'menu.spec.ts',
      'number-field.form-c.spec.ts',
      'number-field.hold-c.spec.ts',
      'number-field.input-a.spec.ts',
      'number-field.veto.spec.ts',
      'preview-card.spec.ts',
      'radio-group.spec.ts',
      'radio.spec.ts',
      'scroll-area.parts.spec.ts',
      'select.spec.ts',
      'tabs.spec.ts',
      'toast.positioner.spec.ts',
      'toggle-group.spec.ts',
      'toolbar.spec.ts',
    ],
  },
  {
    reason: 'A part that renders attributes on a native element and has no focus, pointer or layout code of its own.',
    files: [
      'avatar.spec.ts',
      'button-behavior.spec.ts',
      'button.spec.ts',
      'field.spec.ts',
      'fieldset.spec.ts',
      'input.spec.ts',
      'meter.spec.ts',
      'progress.spec.ts',
      'separator.spec.ts',
      'toggle.spec.ts',
    ],
  },
  {
    reason: "A mechanism on a test-only host, which the suite's families run through their own parts.",
    files: [
      'composite-list-rows.spec.ts',
      'composite-list.spec.ts',
      'composite.spec.ts',
      'dom.spec.ts',
      'list-values.spec.ts',
      'popup.spec.ts',
      'portal.spec.ts',
      'scroll-area.probes.spec.ts',
    ],
  },
  {
    reason: "The port's own plumbing between C# and JavaScript, or the test harness itself: no browser decides it.",
    files: [
      'element-change.spec.ts',
      'harness.spec.ts',
      'lost-message.spec.ts',
      'part-id-scope.spec.ts',
      'rendering.spec.ts',
      'smoke.spec.ts',
      'twin-module-cache.spec.ts',
      'twin-reattach.spec.ts',
    ],
  },
  {
    reason: "Figures of time, messages or memory, which are recorded for Chromium; the Server's relaxed timings among them.",
    files: [
      'autocomplete.relaxations.spec.ts',
      'composite-list-figures.spec.ts',
      'context-menu.relaxations.spec.ts',
      'drawer.relaxations.spec.ts',
      'menu-figures.spec.ts',
      'menubar.relaxations.spec.ts',
      'otp-field.relaxations.spec.ts',
      'popover.relaxations.spec.ts',
      'scroll-area.relaxations.spec.ts',
      'slider.relaxations.spec.ts',
      'soak.spec.ts',
      'toast.relaxations.spec.ts',
    ],
  },
  {
    reason: "The names and states Chromium computes for assistive technology, read through its DevTools protocol.",
    files: ['accessibility.behavior.spec.ts', 'accessibility.tree.spec.ts'],
  },
  {
    reason: 'Titles of the published Release host, which the cross-browser jobs do not publish.',
    files: ['menu.production.spec.ts', 'select.production.spec.ts', 'tabs.production.spec.ts'],
  },
  {
    reason:
      'Typing against a slow circuit, each sequence at several delays: about ten worker minutes for each engine, eight of them on Server. They guard the order of C#\'s answers, which no engine changes, and passed on Firefox and WebKit on 2026-12-16.',
    files: ['number-field.latency.spec.ts', 'otp-field.latency.spec.ts'],
  },
  {
    reason:
      'Keys typed against a slow circuit in every form of a Combobox and an Autocomplete, each sequence at several speeds. They guard the order of the keys and of C#\'s answers, which no engine changes, and passed on Firefox and WebKit on 2026-12-23. The submissions behind them and behind the other fields, held by the code that the suite drives through NumberField and OtpField, passed there on 2026-12-24.',
    files: ['combobox.keys.spec.ts', 'combobox.submit.spec.ts', 'form.submit.spec.ts'],
  },
  {
    reason:
      'Presses on a trigger, and keys, right behind the key that closes its popup or that the application refuses, against a slow circuit and at several speeds. They guard the order of the requests and of C#\'s answers, which no engine changes.',
    files: ['popup.reopen.spec.ts', 'refused-escape.spec.ts'],
  },
  {
    reason:
      'Popups and panels that the application opens and closes in one step, before the page has shown the first of the two. It guards the order of C#\'s renders and of the page\'s reports, which no engine changes, and passed on Firefox and WebKit on 2026-12-30.',
    files: ['popup.unseen-open.spec.ts'],
  },
  {
    reason:
      'Whole pages of the families above. scenarios.data.spec.ts is the one of them that types, filters and moves the focus between popups; the others read the DevTools protocol or Chromium\'s console.',
    files: ['scenarios.keys.spec.ts', 'scenarios.lifecycle.spec.ts', 'scenarios.overlays.spec.ts', 'scenarios.pace.spec.ts', 'scenarios.settings.spec.ts'],
  },
];

export const EXCLUSIONS: readonly Exclusion[] = [
  {
    on: ['firefox', 'webkit'],
    kind: 'devtools',
    reason:
      "Chromium's DevTools protocol sends a pen, an input method's composition, a pinch zoom or a wheel event that Playwright has no call for. Firefox and WebKit have no such protocol. (Its touches have a stand-in there, helpers/engine.ts.)",
    titles: {
      'combobox.input.spec.ts': [
        'does not select an item for an IME keydown without a highlight',
        'propagates changes during Android composition',
      ],
      'combobox.root-a.spec.ts': [
        'does not move the highlight with arrow keys that pick an IME candidate',
        'does not select the highlighted item with an Enter that commits IME text',
      ],
      'combobox.root-b.spec.ts': ['highlights the first matching item after IME composition'],
      'context-menu.spec.ts': [
        'port: under a pinch zoom a submenu that would leave the visual viewport flips to the inline-start side',
        'port: under a pinch zoom the root popup is anchored at the pointer and shifted only within the layout viewport',
      ],
      'drawer.spec.ts': ['treats pen interactions on Drawer.Content as non-touch swipes'],
      'menu.root.spec.ts': [
        'navigate to next options that begin with diacritic characters',
        'navigate to options with diacritic characters',
      ],
      'number-field.input-b2.spec.ts': [
        'accepts Persian digit keyboard input',
        'allows composition key events (IME) without preventing default',
      ],
      'number-field.scrub.spec.ts': ['tracks visual viewport scale and removes scrub listeners after pointer lock exits'],
      'number-field.spec.ts': ['treats pen pointer as touch-like'],
      'otp-field.input.spec.ts': [
        'commits an IME composition once on compositionend instead of per intermediate change',
        'ignores keyboard commands while a composition is buffered',
        'reports characters rejected from a committed IME composition',
      ],
      'scroll-area.scrollbar.spec.ts': [
        'does not intercept browser zoom gestures',
        'ignores zero-delta wheel events',
      ],
      'scroll-area.thumb.spec.ts': ['ends a drag whose release was missed instead of scrolling on hover'],
      'scroll-area.viewport.spec.ts': ['releases a completed animation target while another animation is paused'],
      'slider.control.spec.ts': [
        'port: commits and ends a pen drag on a dispatched pointercancel',
        'port: does not change the value on a pen tap on the thumb without compatibility touch events',
      ],
      'slider.root.spec.ts': [
        'onValueCommitted is called with the same value as the latest onValueChange when pointerUp occurs at a different location than onValueChange',
        'port: commits a pen track tap without compatibility touch events',
        'port: handles a touch press normally after a cancelled pen gesture ended by a dispatched pointercancel',
      ],
      'toast.viewport.spec.ts': ['ignores a mouse pointerdown outside the viewport'],
    },
  },
  {
    on: ['firefox', 'webkit'],
    kind: 'harness',
    reason:
      "The title needs the browser's own scroll under a finger, or its `pointercancel`. The touches that stand in for the DevTools protocol's on Firefox and WebKit (helpers/engine.ts) are dispatched in the page and move no scroll container.",
    titles: {
      'drawer.spec.ts': [
        'allows touch gestures on a portaled combobox popup without starting drawer swipe',
        'allows touchmove when scrolling down from scroll top',
        'does not block horizontal scrolling in down drawers when only horizontal overflow exists',
        'does not block horizontal scrolling in up drawers when only horizontal overflow exists',
        'does not block touchmove on native range inputs',
        'does not block vertical scrolling in left drawers when only vertical overflow exists',
        'does not block vertical scrolling in right drawers when only vertical overflow exists',
        'does not hijack cross-axis gestures from mixed-axis scroll containers',
        'scrolls instead of swiping when a touch drag starts on an SVG inside scrolled content',
        'yields the gesture when the browser commits to a native cross-axis scroll',
      ],
      'slider.control.spec.ts': ['ignores touchEnd from another finger during a touch drag'],
      'slider.root.spec.ts': ['keeps tracking a touch drag with touch listeners after the browser cancels the pointer'],
    },
  },
  {
    on: ['webkit'],
    kind: 'engine',
    reason:
      'Safari does not focus a button that a mouse clicks (one with a `tabindex` it does), so the plain button the title presses never takes the focus the title then looks for. The popup closes all the same; the focus does not move to the button.',
    titles: {
      'autocomplete.form.spec.ts': ['keeps the latest pointer highlight on outside blur when behavior is "always"'],
      'combobox.input.spec.ts': ['removes the last chip after leaving a chip and tabbing back to the input'],
      'combobox.spec.ts': [
        'port: a press on an outside control whose outside-press closes the consumer cancels closes the list with focus-out',
      ],
      'dialog.spec.ts': [
        'allows controlling the open state and active trigger programmatically',
        'port: returns focus to the panel toggle when a detached dialog trigger in the closed panel unmounted',
        'port: returns the focus to the button that opened the popup, though it was pressed closed as soon as it showed, under a 60 ms one-way circuit delay on Server',
        "port: returns the focus to the button that opened the popup, though it was pressed closed before the focus manager's script had come",
      ],
      'focus-manager.spec.ts': [
        'port: a disabled manager has no inside guards and moves no focus',
        "port: a focus move out of a non-modal popup before its initial focus's frame keeps the focus, and the popup closes",
        'port: a focus-out close that clears the reference leaves focus on the pressed element',
        "port: a focus-out close the consumer cancels before the initial focus's frame leaves the popup open with the initial focus",
        'port: an open the options disable takes no focus and marks nothing',
      ],
      'menu.root.spec.ts': ['returns focus to the opener when a menu is opened programmatically'],
      'navigation-menu.spec.ts': ['respects focus outside when clicking menu'],
      'popover.spec.ts': [
        'allows controlling the open state and active trigger programmatically',
        'closes as soon as focus leaves the popup on pointer down outside',
        'port: a real press on a focusable outside element closes once, with focus-out',
        'port: returns the focus to the button that opened the popup, though it was pressed closed as soon as it showed, under a 60 ms one-way circuit delay on Server',
        "port: returns the focus to the button that opened the popup, though it was pressed closed before the focus manager's script had come",
        'returns focus to the previous element when the trigger unmounts while open',
      ],
    },
  },
  {
    on: ['webkit'],
    kind: 'engine',
    reason:
      "After a mouse click on a button with text, WebKit's Shift+Tab starts from the text inside the button and stays on the button; a plain page does the same. From a button focused with the keyboard Shift+Tab leaves it.",
    titles: {
      'navigation-menu.spec.ts': [
        'closes the menu when tabbing back out',
        "port: tabbing back out right after the open closes the menu, before the Popup's handle attaches",
      ],
    },
  },
  {
    on: ['firefox', 'webkit'],
    kind: 'engine',
    reason:
      "`input.labels` still lists the label of the input's old `id` after the `id` changes: always in Firefox, in WebKit until the old list is collected. The fallback name is read from it, as in Base UI.",
    titles: {
      'checkbox.spec.ts': ['updates fallback `aria-labelledby` when the hidden input id changes'],
      'switch.spec.ts': ['updates fallback `aria-labelledby` when the hidden input id changes'],
    },
  },
  {
    on: ['firefox', 'webkit'],
    kind: 'engine',
    reason:
      'Only Chromium sends `focusout` when the focused element leaves the page, and the focus manager restores the focus on that event, as in Base UI. In Firefox and Safari the focus falls to the document; Escape, Tab and an outside press still work.',
    titles: {
      'dialog.spec.ts': ['moves focus to the popup when a focused child is removed on pointerdown and outside press still dismisses'],
      'focus-manager.spec.ts': [
        "port: 'popup' restores focus to the popup itself when the focused element is removed",
        'true: restores focus to nearest tabbable element if currently focused element is removed',
      ],
    },
  },
  {
    on: ['firefox'],
    mode: 'server',
    kind: 'engine',
    reason:
      'As above, for an element a press removes. On Server it leaves the page a round trip after the press has focused it. On WebAssembly it is gone before, and the press focuses the popup under it.',
    titles: {
      'popover.spec.ts': ['moves focus to the popup when a focused child is removed on pointerdown and outside press still dismisses'],
    },
  },
  {
    on: ['webkit'],
    mode: 'wasm',
    kind: 'engine',
    reason:
      'As above, for an element a press removes. On WebAssembly it is gone within the `pointerdown`, and WebKit then focuses nothing. On Server it is still there for the `mousedown`, which focuses the popup instead of a button.',
    titles: {
      'popover.spec.ts': ['moves focus to the popup when a focused child is removed on pointerdown and outside press still dismisses'],
    },
  },
  {
    on: ['webkit'],
    kind: 'engine',
    reason:
      "On WebKit a closing popup blurs the text field focused inside it (Base UI's rule: Safari may scroll the page to its end otherwise), so no key reaches the field while the popup animates out.",
    titles: {
      'menu.filter.spec.ts': [
        'ignores ArrowDown in the input while the popup animates out',
        'ignores ArrowUp in the input while the popup animates out',
        'ignores text typed in the input while the popup animates out with a query',
        'ignores text typed in the input while the popup animates out with an empty query',
      ],
    },
  },
  {
    on: ['webkit'],
    kind: 'engine',
    reason:
      `On WebKit the focus guards have \`role="button"\` instead of \`aria-hidden\`, so that VoiceOver stops on them (Base UI's rule).`,
    titles: {
      'popover.spec.ts': ['port: every focus guard of an open popover is aria-hidden'],
    },
  },
  {
    on: ['webkit'],
    kind: 'engine',
    reason:
      "The library does not register the overflow variables on WebKit (Base UI's rule), so a descendant inherits them there.",
    titles: {
      'scroll-area.dom.spec.ts': [
        'port: the overflow variables are registered as non-inheriting, so a descendant reads 0px unless it opts in with inherit',
      ],
    },
  },
  {
    on: ['webkit'],
    kind: 'engine',
    reason:
      "The title is about the engines other than WebKit. On WebKit a pinch-zoomed page opens the list beside its trigger instead of over it (Base UI's rule).",
    titles: {
      'select-aligned.spec.ts': ['ignores a pinch-zoomed visual viewport outside WebKit'],
    },
  },
  {
    on: ['webkit'],
    kind: 'engine',
    reason:
      "WebKit's click forwarded by a label has no pointer type, so the list opens as from the keyboard: the first option has the focus instead of the list.",
    titles: {
      'select-form.spec.ts': [
        'Field.Label links to trigger and focuses it',
        'Field.Label links to trigger when trigger has an explicit id',
      ],
    },
  },
  {
    on: ['webkit'],
    kind: 'engine',
    reason:
      "On WebKit a scrub takes no pointer lock and shows no virtual cursor (Base UI's rule: Safari's message about the lock shifts the page). The titles that scrub without them run.",
    titles: {
      'number-field.scrub.spec.ts': [
        'calls onValueChange while scrubbing and onValueCommitted on pointerup',
        'handles pointer lock denial through requestPointerLock API',
        'only renders a cursor for the active scrub area',
        'port: a press on a child that the pointer lock overtakes before the release focuses the input and still clicks the child (issue 370)',
        'port: holds the circuit after a scrub step, scrubs again and releases, and ends at the last step (decision 6)',
        "port: the scrub's start timings at 0 ms one-way (ADR 01, NUM-STA-15, NUM-STR-06, NUM-DOM-13)",
        "port: the scrub's start timings at 150 ms one-way (ADR 01, NUM-STA-15, NUM-STR-06, NUM-DOM-13)",
        "port: the scrub's start timings at 50 ms one-way (ADR 01, NUM-STA-15, NUM-STR-06, NUM-DOM-13)",
        'renders when using mouse input',
        'should increment or decrement the value when scrubbing with the pointer',
        'wraps the virtual cursor around the allowed bounds',
      ],
    },
  },
  {
    on: ['firefox'],
    kind: 'engine',
    reason:
      "The title is about Chromium's `contextmenu` event, whose `detail` is 0; Firefox's is 1, so the open is a pointer's.",
    titles: {
      'context-menu.spec.ts': ['port: a right-click open, whose contextmenu event has detail 0 in Chromium, is an instant click open'],
    },
  },
  {
    on: ['firefox'],
    kind: 'engine',
    reason:
      'A drag that starts in a text input keeps sending its moves and its release to the input in Firefox, so it cannot end on an option. A click on the option selects it.',
    titles: {
      'combobox.root-b.spec.ts': ['keeps the filter text when a drag-select release commits the selection'],
    },
  },
  {
    on: ['webkit'],
    kind: 'harness',
    reason:
      "Playwright's WebKit goes back a page on Backspace outside an editable text, which Safari does not.",
    titles: {
      'combobox.chips.spec.ts': [
        'should handle multiple selection with chips when readOnly',
        'should prevent deletion when disabled',
        'should prevent deletion when readOnly',
      ],
      'otp-field.input.spec.ts': ['blocks Delete and Backspace from changing the value in readonly mode'],
    },
  },
  {
    on: ['webkit'],
    kind: 'harness',
    reason:
      "The click of Playwright's WebKit tap has the pointer type `mouse`, and there is none after a `pointerdown` whose default was prevented. Not checked on an iPhone or iPad.",
    titles: {
      'combobox.parts.spec.ts': ['keeps the input focused after selecting an item with touch'],
      'popover.spec.ts': [
        'does not apply scroll lock when a touch-opened popup is narrower than the viewport',
        'keeps ownership on the tapped trigger when a sibling trigger is hovered',
      ],
    },
  },
  {
    on: ['firefox'],
    kind: 'harness',
    reason:
      "Headless Firefox has no browser controls after the page, so Tab stays on the last control and the title's blur never comes.",
    titles: {
      'slider.field.spec.ts': [
        'focus and blur › multiple thumbs',
        'focus and blur › single thumb',
        'forwards focus and blur to the input so `currentTarget` is the input',
      ],
    },
  },
  {
    on: ['firefox', 'webkit'],
    kind: 'harness',
    reason:
      "Playwright's Firefox and WebKit on macOS do not move the caret on Home and End, which is what the title looks for.",
    titles: {
      'menu.filter.spec.ts': [
        'keeps Home and End as caret keys until an item is highlighted',
        'keeps the caret keys after navigating to an item while the query is not empty',
        'keeps the caret keys while a query is highlighted automatically',
      ],
    },
  },
  {
    on: ['firefox'],
    kind: 'harness',
    reason:
      "Firefox ignores the first `focus()` into a frame that has not had the focus, and the title dispatches F6 in such a frame; a user's F6 comes from a focused one.",
    titles: {
      'toast.viewport.spec.ts': ['rebinds owner-document listeners once across empty store cycles'],
    },
  },
  {
    on: ['webkit'],
    kind: 'harness',
    reason:
      "A dispatched touch is no press to WebKit, so a script's focus after it stays `:focus-visible`: the bar opens the tapped trigger's menu by focus, as after a key, and such a menu locks the page whatever its width. On Server the title passed only where it read the page before that lock came. With Playwright's own taps, whose focus is not `:focus-visible`, the menu opens by the press and the page is not locked, in both render modes (probed 2026-12-30).",
    titles: {
      'menubar.spec.ts': ['updates scroll lock when handing off between top-level touch-opened menus'],
    },
  },
  {
    on: ['webkit'],
    mode: 'wasm',
    kind: 'harness',
    reason:
      "With the wait for animations switched off, as only a test does, the old menu leaves within the trigger's `mouseenter` and gives its focus back. Base UI's rule for Safari opens a menu on a focus that no press came before, and the bar's triggers start to watch for presses only once a menu is open, so that focus opens the old menu again. The title with the wait runs.",
    titles: {
      'menubar.spec.ts': ['port: a hover switch between bar menus closes the outgoing menu with sibling-open, with no wait for animations'],
    },
  },
  {
    on: ['firefox'],
    kind: 'harness',
    reason:
      "Playwright's Firefox sends a tap's `mousedown`, `mouseup` and `click` from one script, so no microtask runs between them, as it does in a browser and in the other engines' taps. The press that moves the focus out of the dialog still counts as one inside it when the click comes. A mouse click outside closes the dialog (dialog.spec.ts).",
    titles: {
      'cross-browser.spec.ts': ['port: a tap opens a modal Dialog, which locks the page until a tap outside closes it'],
    },
  },
  {
    on: ['firefox'],
    kind: 'harness',
    reason:
      "Playwright's Firefox counts a locked mouse's movement from the middle of the window, so the first move is hundreds of pixels.",
    titles: {
      'number-field.scrub.spec.ts': ['should increment or decrement the value when scrubbing with the pointer'],
    },
  },
];

/**
 * Why a title does not run on an engine, or `undefined` when it does.
 * @param engine The project's browser.
 * @param mode The project's render mode.
 * @param file The spec's file name.
 * @param path The title's describes and the title itself.
 */
export function exclusionReason(engine: string, mode: RenderMode, file: string, path: readonly string[]): string | undefined {
  if (process.env.IODINE_CROSS_BROWSER === 'all') {
    return undefined;
  }
  const full = ` › ${path.join(' › ')}`;
  return EXCLUSIONS.find((exclusion) =>
    (exclusion.on as readonly string[]).includes(engine) &&
    (exclusion.mode ?? mode) === mode &&
    exclusion.titles[file]?.some((title) => full.endsWith(` › ${title}`)))?.reason;
}

const warmup = /wasm-warmup\.setup\.ts/;

/** The Firefox and WebKit projects, one per render mode with the modes' own timeouts, when IODINE_CROSS_BROWSER asks for them. */
export function crossBrowserProjects(): PlaywrightTestProject<{ mode: RenderMode }>[] {
  const request = process.env.IODINE_CROSS_BROWSER;
  if (!request) {
    return [];
  }
  if (request !== 'suite' && request !== 'all') {
    throw new Error(`IODINE_CROSS_BROWSER is 'suite' or 'all', not '${request}'`);
  }
  const specs = request === 'all' ? { testIgnore: warmup } : { testMatch: SUITE.map((file) => `**/${file}`) };
  return (['firefox', 'webkit'] as const).flatMap((browserName) => [
    {
      name: `${browserName}-server`,
      ...specs,
      use: { browserName, mode: 'server' as const },
      expect: { timeout: 5_000 },
      timeout: 30_000,
    },
    {
      // Its own warm-up, so a job installs one browser.
      name: `${browserName}-wasm-warmup`,
      testMatch: warmup,
      use: { browserName, mode: 'wasm' as const },
      expect: { timeout: 60_000 },
      timeout: 120_000,
    },
    {
      name: `${browserName}-wasm`,
      dependencies: [`${browserName}-wasm-warmup`],
      ...specs,
      use: { browserName, mode: 'wasm' as const },
      expect: { timeout: 15_000 },
      timeout: 60_000,
    },
  ]);
}
