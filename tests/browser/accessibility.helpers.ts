import AxeBuilder from '@axe-core/playwright';
import { expect, type CDPSession, type Locator, type Page } from '@playwright/test';
import { Fixture, fixtureUrl, type RenderMode } from './helpers';

// The accessibility specs' helpers (accessibility.spec.ts, accessibility.tree.spec.ts, accessibility.behavior.spec.ts).
// axe-core is run by Deque's own Playwright binding; what it cannot judge (does the name make sense, is the focus where the
// user expects it) is in the other two specs.

/** WCAG 2.0 to 2.2 at levels A and AA, and Deque's best practices. */
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

/** A finding the specs accept, on the narrowest rule and elements that produce it, in the states that produce it. */
export interface AcceptedFinding {
  /** The axe rule. */
  readonly rule: string;
  /** The engines that show it, where the library renders something else on one of them; every engine when omitted. */
  readonly on?: readonly ('chromium' | 'firefox' | 'webkit')[];
  /** What axe said: a failure, the default, or that a person must decide (`incomplete`). An entry accepts one, never both. */
  readonly outcome?: 'violation' | 'incomplete';
  /** Every element the finding is on matches this selector. */
  readonly selector: string;
  /**
   * The states (`page: state`) that show it. A state listed here that stops showing it fails, so no entry goes stale. `any` is
   * for what depends on the layout, and so on the machine's fonts: what a popup happens to cover. It may occur nowhere.
   */
  readonly states: readonly string[] | 'any';
  /** Why it is not a defect of the library or the fixture. */
  readonly reason: string;
}

/**
 * Navigates to an accessibility fixture and waits until the parts the specs press have attached.
 * @param page The page.
 * @param mode The render mode.
 * @param fixture The fixture's name.
 * @param query The address's query, such as `animations=1`.
 * @returns The fixture's container.
 */
export async function gotoAccessibility(page: Page, mode: RenderMode, fixture: string, query?: string): Promise<Locator> {
  await page.goto(fixtureUrl(mode, fixture) + (query ? `?${query}` : ''), { waitUntil: 'commit' });
  await page.locator(Fixture.started).waitFor({ state: 'attached' });
  const container = page.locator(Fixture.container(fixture));
  await expect(container).toHaveAttribute('data-attached', 'true');
  return container;
}

/**
 * Runs axe over the whole page and fails on every finding that is not in the table, naming the rule and the elements. What
 * axe cannot decide by itself (its `incomplete` results) is a finding as well: a person decides it, and the table has why.
 * @param page The page.
 * @param state The state the page is in, as the table and a failure name it.
 * @param accepted The table of accepted findings.
 */
export async function expectNoFindings(page: Page, state: string, accepted: readonly AcceptedFinding[]): Promise<void> {
  const { violations, incomplete, passes } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  // A run that checked nothing would pass as well: axe always passes `document-title` and `html-has-lang` on a real page.
  expect(passes.map((rule) => rule.id), `${state}: axe ran`).toEqual(expect.arrayContaining(['document-title', 'html-has-lang']));

  const engine = page.context().browser()!.browserType().name() as 'chromium' | 'firefox' | 'webkit';
  const entries = accepted.filter((entry) => (entry.on?.includes(engine) ?? true) && (entry.states === 'any' || entry.states.includes(state)));
  const unused = new Set(entries.filter((entry) => entry.states !== 'any'));
  const findings: string[] = [];
  for (const [outcome, rules] of [['violation', violations], ['incomplete', incomplete]] as const) {
    for (const rule of rules) {
      for (const node of rule.nodes) {
        // `target` is the path through shadow roots and frames; the fixtures have neither.
        const element = page.locator(String(node.target[0]));
        const entry = await firstMatch(entries, outcome, rule.id, element);
        if (entry) {
          unused.delete(entry);
          continue;
        }
        const messages = [...node.any, ...node.all, ...node.none].map((check) => check.message).join('; ');
        const label = outcome === 'incomplete' ? `needs review, ${rule.impact}` : rule.impact;
        findings.push(`${rule.id} (${label}) on ${node.target.join(' ')}: ${messages}\n  ${node.html.slice(0, 200)}`);
      }
    }
  }

  expect(findings, `${state}: findings`).toEqual([]);
  expect([...unused].map((entry) => `${entry.rule} on ${entry.selector}`), `${state}: accepted findings that no longer occur`).toEqual([]);
}

async function firstMatch(entries: readonly AcceptedFinding[], outcome: 'violation' | 'incomplete', rule: string, element: Locator): Promise<AcceptedFinding | undefined> {
  for (const entry of entries) {
    if (entry.rule === rule && (entry.outcome ?? 'violation') === outcome && (await element.evaluate((node, selector) => node.matches(selector), entry.selector))) {
      return entry;
    }
  }
  return undefined;
}

/** One exposed node of the browser's accessibility tree. */
export interface AccessibleNode {
  readonly role: string;
  readonly name: string;
  readonly description: string;
  /** The states and properties Chromium computed, such as `checked`, `expanded`, `invalid`, `required`, `valuetext`. */
  readonly states: Readonly<Record<string, unknown>>;
}

interface AxNode {
  readonly nodeId: string;
  readonly ignored: boolean;
  readonly role?: { readonly value: string };
  readonly name?: { readonly value: string };
  readonly description?: { readonly value: string };
  readonly properties?: readonly { readonly name: string; readonly value: { readonly value?: unknown } }[];
  readonly childIds?: readonly string[];
}

const sessions = new WeakMap<Page, Promise<CDPSession>>();

/**
 * The page's one DevTools session, with the accessibility tree on until the page closes, as it is for a screen reader. A
 * session per read, detached after it, switches the tree on and off: on a page that kept changing, Chromium's renderer
 * crashed in 8 of 10 runs that way, and in none of 10 this way.
 */
function accessibilitySession(page: Page): Promise<CDPSession> {
  let session = sessions.get(page);
  if (!session) {
    session = page.context().newCDPSession(page).then(async (created) => {
      await created.send('Accessibility.enable');
      return created;
    });
    sessions.set(page, session);
  }
  return session;
}

/**
 * The accessibility tree Chromium hands to assistive technology (the DevTools protocol's `Accessibility` domain): names and
 * descriptions as the browser computes them, which the attributes alone do not show. Ignored nodes are left out.
 * @param page The page.
 * @param roles The roles to keep, every role when omitted.
 * @returns The nodes in tree order.
 */
export async function accessibilityTree(page: Page, ...roles: readonly string[]): Promise<AccessibleNode[]> {
  const session = await accessibilitySession(page);
  const { nodes } = (await session.send('Accessibility.getFullAXTree')) as unknown as { nodes: AxNode[] };
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const found: AccessibleNode[] = [];
  const visit = (node: AxNode | undefined): void => {
    if (!node) {
      return;
    }
    const role = node.role?.value ?? '';
    if (!node.ignored && (roles.length === 0 || roles.includes(role))) {
      found.push({
        role,
        name: node.name?.value ?? '',
        description: node.description?.value ?? '',
        states: Object.fromEntries((node.properties ?? []).map((property) => [property.name, property.value.value])),
      });
    }
    for (const child of node.childIds ?? []) {
      visit(byId.get(child));
    }
  };
  visit(nodes[0]);
  return found;
}

/** The states a line of `describeNodes` shows, in this order; Chromium leaves the rest out of some roles' nodes. */
const SHOWN_STATES = ['checked', 'pressed', 'selected', 'expanded', 'disabled', 'invalid', 'hasPopup', 'roledescription'];

/**
 * The tree as lines a person can review: `role "name" (description) state=value`, the names' outer white space dropped, a
 * state that is off left out except for the toggles, whose `false` a screen reader says.
 */
export function describeNodes(nodes: readonly AccessibleNode[]): string[] {
  return nodes.map(({ role, name, description, states }) => {
    const shown = SHOWN_STATES.filter((state) => states[state] !== undefined && (states[state] !== false && states[state] !== 'false' || ['checked', 'pressed', 'expanded'].includes(state)));
    return [`${role} "${name.trim()}"`, description && `(${description.trim()})`, ...shown.map((state) => `${state}=${String(states[state])}`)].filter(Boolean).join(' ');
  });
}

/** The order the Tab key visits: presses it until the focus leaves the page, and returns each stop's role and name. */
export async function tabOrder(page: Page, max = 100): Promise<string[]> {
  const stops: string[] = [];
  for (let press = 0; press < max; press++) {
    await page.keyboard.press('Tab');
    const focused = await accessibleFocus(page);
    if (!focused) {
      return stops;
    }
    stops.push(focused);
  }
  return stops;
}

/** The focused node's role and name as the browser exposes them (`role "name"`), or nothing while the page itself has it. */
export async function accessibleFocus(page: Page): Promise<string | undefined> {
  const focused = (await accessibilityTree(page)).filter((node) => node.states.focused === true && node.role !== 'RootWebArea');
  const node = focused.at(-1);
  return node && `${node.role} "${node.name.trim()}"`;
}
