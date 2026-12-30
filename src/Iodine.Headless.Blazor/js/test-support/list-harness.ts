// The list harness of the `composite` list-navigation L3 tests (ADR 06 §1; M5 track 1, issue 159): it plays C#'s part
// for one popup list over the interactions session harness. The reference (a button, or an input under virtual focus)
// carries an interactions trigger and a list reference handle; a list open request is committed through the session
// harness, and the commit renders the popup as C# would (the floating element and its items, `tabindex="-1"` under the
// handover) and attaches the floating list handle, as `OnAfterRender` does; a close removes the popup and disposes the
// handle. The highlight reports are mirrored as C#'s `Highlighted` mirror would be. In its WebAssembly form
// (`synchronous: true`) it answers `Ping` and `Decide`: `navigate` with the verdict a test chooses, `leave` by running the
// close inside the dispatch. Test-only: no module entry imports it, so esbuild never bundles it.
import {
  attach,
  LIST_HIGHLIGHT_REPORT,
  LIST_MATCH_REPORT,
  LIST_OPEN_REQUEST_REPORT,
  setListPlacement,
  type CompositeItemRegistration,
  type CompositeListHighlightReport,
  type CompositeListMatchReport,
  type CompositeListOpenRequestReport,
  type CompositeListOptions,
  type CompositeOptions,
} from '../composite';
import type { EventInfo } from '../event-info';
import { setOwnKeyHold } from '../interactions';
import type { DecisionPolicy, DotNetTwin, TwinHandle } from '../twin';
import { createPopupHarness, type HarnessOptions, type PopupHarness } from './interactions-harness';

/** One report a list handle sent, as C# received it. */
export interface ListReport {
  method: string;
  /** The report's payload; a list's highlight report of several moves is their array, in order. */
  payload: Record<string, unknown> | Array<Record<string, unknown>>;
}

/** The moves a highlight report carries: its one payload, or each of a report of several moves. */
function movesOf(payload: ListReport['payload']): CompositeListHighlightReport[] {
  return (Array.isArray(payload) ? payload : [payload]) as unknown as CompositeListHighlightReport[];
}

export interface ListHarnessOptions {
  /** The list options every handle carries. */
  list?: CompositeListOptions;
  /** The items' labels, rendered as each item's text; `['one', 'two', 'three']` by default. */
  items?: string[];
  /** Extra attributes of an item. */
  itemAttributes?: (index: number, label: string) => Record<string, string>;
  /** The items' element; `li` by default. */
  itemTag?: string;
  /** Whether the items sit directly in the floating element instead of a `ul` (a grid fixture's buttons). */
  flat?: boolean;
  /** Groups the items, directly in the floating element, into `role="row"` elements of this many items each. */
  rowSize?: number;
  /**
   * Whether each row of `rowSize` is a host element whose shadow root holds the `role="row"` element around a `slot`, so
   * the items stay the host's children and reach their row only through their assigned slot.
   */
  slottedRows?: boolean;
  /** The registration fields C# sends for an item beyond its id; `element` is the rendered item, at `index` in the DOM. */
  itemRegistration?: (index: number, label: string, element: HTMLElement) => Partial<CompositeItemRegistration>;
  /** The reference element: a button (the default), an input, or an element on the page, such as a menu's item that opens a submenu. */
  reference?: 'button' | 'input' | HTMLElement;
  /** The floating element's role; `menu` by default. */
  floatingRole?: string;
  /** Whether the popup stays mounted while closed, as Select's does. */
  keepMounted?: boolean;
  /** `true` behaves like WebAssembly (synchronous invoke and the deciders); `false`, the default, like Blazor Server. */
  synchronous?: boolean;
  /**
   * `true` makes `leave`'s close on WebAssembly unmount the popup as C# does, clearing the active trigger (PSH-STA-45;
   * issue 297, settled by the orchestrator 2026-11-25).
   */
  unmountClearsTrigger?: boolean;
  /** The verdict `navigate` returns on WebAssembly; `run` by default. */
  navigateVerdict?: DecisionPolicy | ((event: EventInfo) => DecisionPolicy);
  /** Whether C# reports the items' order. */
  reportItems?: boolean;
  /** List options only the floating handle gets, such as the bar it relays its keys to; their elements are `references`. */
  floatingList?: Partial<CompositeListOptions>;
  /** The elements the floating handle's options name by number. */
  references?: Element[];
  /** Handle-level options merged into the reference handle's, such as a role. */
  referenceExtra?: Record<string, unknown>;
  /** The session harness's options (the consumer's `OnOpenChange`, the initial open state). */
  session?: HarnessOptions;
  /** Where the elements go; the document's body by default. */
  container?: HTMLElement;
  /** `false` while no render of C# attaches the list's handle, as when its attach was lost. */
  attaches?: () => boolean;
  /** Runs while the reference is on the page and no handle has attached yet, as on Server before the first answer. */
  beforeAttach?: (reference: HTMLElement) => void;
  /** Whether the list's script comes after the trigger's: no list handle attaches before `loadScript`. */
  lateScript?: boolean;
  /** Whether C# registers the items behind the list's attach: the next update sends them. */
  lateItems?: boolean;
  /** Whether the own handle of a Combobox's input or trigger comes after the `interactions` one: the test names its key hold itself. */
  lateField?: boolean;
  /** Whether the list shows without a popup, as an `Inline` Combobox's: its session is open and has no floating element. */
  inline?: boolean;
  /** Whether the popup's `interactions` handle has still to attach: the session knows the popup by its id alone. */
  latePopup?: boolean;
  /** `false` for an input in the popup, whose keys no trigger's `interactions` handle hears first. */
  listTrigger?: boolean;
}

export interface ListHarness {
  readonly popup: PopupHarness;
  readonly reference: HTMLElement;
  /** The floating element while it is mounted. */
  readonly floating: HTMLElement | null;
  /** Every report a list handle sent, in order. */
  readonly reports: ListReport[];
  /** Every `Decide` call a list handle made. */
  readonly decisions: { point: string; event: EventInfo }[];
  /** C#'s mirror of the highlight, from the reports. */
  readonly activeIndex: number | null;
  /** The highlight reports. */
  readonly highlights: CompositeListHighlightReport[];
  /** The open and close requests. */
  readonly openRequests: CompositeListOpenRequestReport[];
  /** The typeahead matches on a closed list. */
  readonly matches: CompositeListMatchReport[];
  /** The item element at an index of the rendered items. */
  item(index: number): HTMLElement;
  /** Sends every handle an `update` whose list options merge `list` (a re-render of the Root), with the registrations when they changed. */
  update(list: Partial<CompositeListOptions>): void;
  /** As `update`, but for the registrations of changed items, which C# sends with a later render on Server. */
  updateBeforeItems(list: Partial<CompositeListOptions>): void;
  /** Commits an open change C# started. */
  setOpen(open: boolean, reason?: string): void;
  /** Mounts the popup while it is closed and keeps it mounted, as Select's force-mount on the trigger's focus does. */
  forceMount(): void;
  /** Tells the floating handle that the family applied its first order report, as C# does for a list that mounts while closed. */
  applyOrder(): void;
  /**
   * Renders the popup's list element as the open's render does, without attaching its handle: on Server the attach follows
   * a round trip later; `setOpen(true)` then attaches the handle to this element.
   */
  showList(): HTMLElement;
  /** Re-renders the items with new labels, sending the floating handle's registrations. */
  setItems(items: string[]): void;
  /** Attaches the list handles that a late script held back. */
  loadScript(): void;
  /** Disposes the handles and removes the elements. */
  dispose(): void;
}

/**
 * Creates the harness of one popup list.
 * @param options The list options, the items and the mode.
 * @returns The harness.
 */
export function createListHarness(options: ListHarnessOptions = {}): ListHarness {
  // A commit from any handle (the trigger's press included) renders the popup after the store's write.
  let renderAfterCommit: () => void = () => {};
  const popup = createPopupHarness({
    synchronous: options.synchronous ?? false,
    ...options.session,
    onOpenChange: (open, details) => {
      options.session?.onOpenChange?.(open, details);
      queueMicrotask(() => renderAfterCommit());
    },
  });
  const container = options.container ?? document.body;
  const reports: ListReport[] = [];
  const decisions: { point: string; event: EventInfo }[] = [];
  let list: CompositeListOptions = { ...options.list };
  let labels = options.items ?? ['one', 'two', 'three'];
  let activeIndex: number | null = null;
  let floating: HTMLElement | null = null;
  let floatingHandle: TwinHandle | null = null;
  let mounted = false;
  let forceMounted = false;
  let orderApplied = false;

  const given = typeof options.reference === 'object' ? options.reference : null;
  const reference = given ?? document.createElement(options.reference === 'input' ? 'input' : 'button');
  if (given === null) {
    reference.id = `${popup.token}-reference`;
  }
  if (options.reference === 'input') {
    reference.setAttribute('role', 'combobox');
  }
  if (given === null) {
    container.appendChild(reference);
  }
  options.beforeAttach?.(reference);

  const commonOptions = (): CompositeOptions =>
    ({
      orientation: 'both',
      loopFocus: true,
      enableHomeAndEndKeys: false,
      stopEventPropagation: true,
      highlightItemOnHover: false,
      modifierKeys: [],
      direction: 'ltr',
      items: [],
      selectOnNavigation: false,
      reportFocusLeave: false,
      reportHighlight: false,
      sessionToken: popup.token,
      list,
    }) as CompositeOptions;

  const registrations = (): CompositeItemRegistration[] =>
    floating === null
      ? []
      : Array.from(floating.querySelectorAll<HTMLElement>('[data-list-item]'), (element, index) => ({
          id: element.id,
          tabIndex: null,
          ...options.itemRegistration?.(index, labels[index]!, element),
        }));

  // C# sends the registrations with the attach and then only when they changed; an update that changes none sends the
  // options alone (the audit of 2026-12-01, Composite F3).
  let sentRegistrations: string | null = null;
  const floatingOptions = (attaching = false, withItems = true): string => {
    const items = registrations();
    const sent = JSON.stringify(items);
    const json: Record<string, unknown> = {
      ...commonOptions(),
      list: { ...list, ...options.floatingList },
      floating: {},
      ...(options.reportItems ? { reportItems: true } : {}),
      ...(orderApplied ? { orderApplied: true } : {}),
    };
    delete json['items'];
    if (attaching && options.lateItems) {
      json['items'] = [];
    } else if (withItems && (attaching || sent !== sentRegistrations)) {
      json['items'] = items;
      sentRegistrations = sent;
    }
    return JSON.stringify(json);
  };

  const referenceOptions = (): string => JSON.stringify({ ...commonOptions(), reference: {}, ...options.referenceExtra });

  const record = (method: string, payload: ListReport['payload']): void => {
    reports.push({ method, payload });
    if (method === LIST_HIGHLIGHT_REPORT) {
      activeIndex = movesOf(payload).at(-1)?.index ?? null;
    } else if (method === LIST_OPEN_REQUEST_REPORT) {
      const request = payload as unknown as CompositeListOpenRequestReport;
      popup.setOpen(request.open, request.reason, request.triggerId);
      render();
    }
  };

  const twin: DotNetTwin = {
    invokeMethod<T>(methodName: string, ...args: unknown[]): T {
      if (!options.synchronous) {
        throw new Error('The current dispatcher does not support synchronous calls from JS to .NET.');
      }
      if (methodName === 'Ping') {
        return true as T;
      }
      if (methodName === 'Decide') {
        const point = args[0] as string;
        const event = JSON.parse(args[1] as string) as EventInfo;
        decisions.push({ point, event });
        if (point === 'leave') {
          popup.setOpen(false, 'focus-out', null, undefined, { clearTrigger: options.unmountClearsTrigger === true });
          const change = popup.changes.at(-1);
          render();
          return (change?.details.isCanceled ? 'stop' : 'run') as T;
        }
        if (point === 'navigate') {
          const verdict = options.navigateVerdict;
          return (typeof verdict === 'function' ? verdict(event) : (verdict ?? 'run')) as T;
        }
        return 'run' as T;
      }
      throw new Error(`Unexpected synchronous call to ${methodName}`);
    },
    invokeMethodAsync<T>(methodName: string, ...args: unknown[]): Promise<T> {
      if (args.length === 0) {
        return popup.line.send(() => true as T);
      }
      const payload = JSON.parse(args[0] as string) as Record<string, unknown>;
      return popup.line.send(() => {
        record(methodName, payload);
        return undefined as T;
      });
    },
  };

  const renderItems = (target: HTMLElement): void => {
    const elements = labels.map((label, index) => {
      const li = document.createElement(options.itemTag ?? 'li');
      li.id = `${popup.token}-item-${index}`;
      li.setAttribute('data-testid', `item-${index}`);
      li.setAttribute('data-list-item', '');
      li.setAttribute('tabindex', '-1');
      li.textContent = label;
      for (const [name, value] of Object.entries(options.itemAttributes?.(index, label) ?? {})) {
        li.setAttribute(name, value);
      }
      return li;
    });
    const rowSize = options.rowSize;
    if (rowSize) {
      const rows: HTMLElement[] = [];
      for (let start = 0; start < elements.length; start += rowSize) {
        const row = document.createElement('div');
        row.setAttribute('role', 'row');
        if (options.slottedRows) {
          const host = document.createElement('div');
          row.appendChild(document.createElement('slot'));
          host.attachShadow({ mode: 'open' }).appendChild(row);
          host.append(...elements.slice(start, start + rowSize));
          rows.push(host);
        } else {
          row.append(...elements.slice(start, start + rowSize));
          rows.push(row);
        }
      }
      target.replaceChildren(...rows);
    } else if (options.flat) {
      target.replaceChildren(...elements);
    } else {
      const ul = document.createElement('ul');
      ul.append(...elements);
      target.replaceChildren(ul);
    }
  };

  // The list element of an open render whose handle has not attached yet (showList).
  let shown: HTMLElement | null = null;
  const createList = (): HTMLElement => {
    const element = document.createElement('div');
    element.id = `${popup.token}-floating`;
    element.setAttribute('role', options.floatingRole ?? 'menu');
    element.setAttribute('tabindex', '-1');
    renderItems(element);
    container.appendChild(element);
    // A Select's Positioner, whose handle attaches as the page loads.
    if (options.list?.mountsWhileClosed === true && options.container === undefined) {
      setListPlacement(element, { awaited: () => false, highlightsFirst: false });
    }
    return element;
  };

  let scriptLoaded = options.lateScript !== true;
  // C#'s render after a commit: the popup mounts with the open, unmounts with the close (unless kept mounted).
  let attaching = false;
  const render = (): void => {
    if (options.attaches?.() === false || attaching) {
      return;
    }
    const shouldMount = popup.open || options.keepMounted === true || forceMounted;
    if (shouldMount && !mounted) {
      mounted = true;
      floating = shown ?? createList();
      shown = null;
      if (options.inline !== true && options.latePopup !== true) {
        popup.attachFloating(floating);
      }
      if (scriptLoaded) {
        // The keys the list held run inside this call, and one can close it: C# renders that once the call is over.
        attaching = true;
        floatingHandle = attach(floating, floatingOptions(true), twin, options.references);
        attaching = false;
        render();
      }
    } else if (!shouldMount && mounted) {
      mounted = false;
      floatingHandle?.dispose();
      floatingHandle = null;
      floating?.remove();
      floating = null;
    }
  };

  renderAfterCommit = render;
  popup.attachSession(options.inline === true || options.latePopup === true ? { session: { inline: options.inline === true, floatingId: `${popup.token}-floating` } } : {});
  popup.attachTrigger(reference, { trigger: { click: {}, list: options.listTrigger !== false, ...(options.lateField === true ? { field: true } : {}) } });
  if (options.reference === 'input' && options.lateField !== true) {
    setOwnKeyHold(reference, () => false);
  }
  popup.setReference(reference);
  let referenceHandle = scriptLoaded ? attach(reference, referenceOptions(), twin) : null;
  render();

  return {
    popup,
    reference,
    get floating() {
      return floating;
    },
    reports,
    decisions,
    get activeIndex() {
      return activeIndex;
    },
    get highlights() {
      return reports.filter((report) => report.method === LIST_HIGHLIGHT_REPORT).flatMap((report) => movesOf(report.payload));
    },
    get openRequests() {
      return reports.filter((report) => report.method === LIST_OPEN_REQUEST_REPORT).map((report) => report.payload as unknown as CompositeListOpenRequestReport);
    },
    get matches() {
      return reports.filter((report) => report.method === LIST_MATCH_REPORT).map((report) => report.payload as unknown as CompositeListMatchReport);
    },
    item(index) {
      const found = floating?.querySelector<HTMLElement>(`[data-testid="item-${index}"]`);
      if (!found) {
        throw new Error(`no item ${index}`);
      }
      return found;
    },
    update(next) {
      list = { ...list, ...next };
      referenceHandle?.update(referenceOptions());
      floatingHandle?.update(floatingOptions());
    },
    updateBeforeItems(next) {
      list = { ...list, ...next };
      referenceHandle?.update(referenceOptions());
      floatingHandle?.update(floatingOptions(false, false));
    },
    setOpen(open, reason = 'none') {
      popup.setOpen(open, reason);
      render();
    },
    forceMount() {
      forceMounted = true;
      render();
    },
    applyOrder() {
      orderApplied = true;
      floatingHandle?.update(floatingOptions());
    },
    showList() {
      shown ??= createList();
      return shown;
    },
    setItems(items) {
      labels = items;
      if (floating) {
        renderItems(floating);
        floatingHandle?.update(floatingOptions());
      }
    },
    loadScript() {
      scriptLoaded = true;
      referenceHandle ??= attach(reference, referenceOptions(), twin);
      if (floating !== null) {
        floatingHandle ??= attach(floating, floatingOptions(true), twin, options.references);
      }
    },
    dispose() {
      shown?.remove();
      floatingHandle?.dispose();
      referenceHandle?.dispose();
      popup.dispose();
      floating?.remove();
      reference.remove();
    },
  };
}
