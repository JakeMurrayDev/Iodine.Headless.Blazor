// L4 (issue 553): parts that stay on the page while `Render` gives them another element, or `Enabled` takes it and gives a
// new one back. The behaviors on the old element (list navigation, typed input, hover) follow the part to the new one. The
// component tests pin the mechanism over every part (RemovedTreeTests); these titles show what a user notices.
import { type Locator } from '@playwright/test';
import { expect, gotoFixture, readDiagnostics, test, type Page, type RenderMode } from './helpers';

async function ready(page: Page, mode: RenderMode): Promise<Locator> {
  const container = await gotoFixture(page, mode, 'element-change');
  await expect(container).toHaveAttribute('data-ready', '1');
  return container;
}

// A press that C# answers with a render: what the change's after-render sent the page is in it by then.
async function sync(page: Page, container: Locator) {
  const next = Number(await container.getAttribute('data-sync')) + 1;
  await page.getByTestId('sync').click();
  await expect(container).toHaveAttribute('data-sync', String(next));
}

async function swap(page: Page, container: Locator, times: number) {
  for (let time = 0; time < times; time++) {
    const next = Number(await container.getAttribute('data-generation')) + 1;
    await page.getByTestId('swap').click();
    await expect(container).toHaveAttribute('data-generation', String(next));
  }
  await sync(page, container);
}

async function noErrors(page: Page, mode: RenderMode, container: Locator) {
  expect((await readDiagnostics(page, mode, container)).filter((entry) => entry.level === 'Error' || entry.level === 'Critical')).toEqual([]);
}

// Twice: the first swap replaces the default element by the substitute, the second one substitute by another.
for (const times of [1, 2]) {
  test(`port: a Tabs list given another element by Render moves the focus with the arrow keys (${times} swap${times > 1 ? 's' : ''})`, async ({ page, mode }) => {
    const container = await ready(page, mode);
    await swap(page, container, times);
    await expect(page.locator('section[data-testid="tabs"]')).toHaveCount(1);

    await page.getByTestId('tab-a').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('tab-b')).toBeFocused();
    await noErrors(page, mode, container);
  });

  test(`port: a Combobox input given another element by Render opens its list and moves the highlight with the arrow keys (${times} swap${times > 1 ? 's' : ''})`, async ({ page, mode }) => {
    const container = await ready(page, mode);
    const input = page.getByTestId('combobox-input');
    const before = await input.evaluate((element) => {
      (element as HTMLElement & { __old?: boolean }).__old = true;
      return element.isConnected;
    });
    expect(before).toBe(true);
    await swap(page, container, times);
    expect(await input.evaluate((element) => (element as HTMLElement & { __old?: boolean }).__old === true)).toBe(false);

    await input.focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByTestId('combobox-popup')).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('[data-testid^="combobox-"][data-highlighted]')).toHaveCount(1);
    await noErrors(page, mode, container);
  });

  test(`port: a Tooltip trigger given another element by Render opens its tooltip on hover (${times} swap${times > 1 ? 's' : ''})`, async ({ page, mode }) => {
    const container = await ready(page, mode);
    await swap(page, container, times);

    await page.getByTestId('tooltip').hover();
    await expect(page.getByTestId('tooltip-popup')).toBeVisible();
    await noErrors(page, mode, container);
  });

  test(`port: a kept-mounted Menu popup given another element by Render moves the highlight with the arrow keys (${times} swap${times > 1 ? 's' : ''})`, async ({ page, mode }) => {
    const container = await ready(page, mode);
    await swap(page, container, times);

    await page.getByTestId('menu').click();
    await expect(page.getByTestId('menu-popup')).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByTestId('menu-a')).toHaveAttribute('data-highlighted', '');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByTestId('menu-b')).toHaveAttribute('data-highlighted', '');
    await noErrors(page, mode, container);
  });
}

// `take` turns `Enabled` off on the Combobox input and the kept-mounted Menu popup, and on again.
async function takeAndGiveBack(page: Page, container: Locator) {
  await page.getByTestId('take').click();
  await expect(page.getByTestId('combobox-input')).toHaveCount(0);
  await page.getByTestId('take').click();
  await expect(page.getByTestId('combobox-input')).toHaveCount(1);
  await sync(page, container);
}

test('port: a Combobox input whose Enabled was turned off and on again opens its list and moves the highlight with the arrow keys', async ({ page, mode }) => {
  const container = await ready(page, mode);
  await takeAndGiveBack(page, container);

  await page.getByTestId('combobox-input').focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('combobox-popup')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('[data-testid^="combobox-"][data-highlighted]')).toHaveCount(1);
  await noErrors(page, mode, container);
});

test('port: a kept-mounted Menu popup whose Enabled was turned off and on again moves the highlight with the arrow keys', async ({ page, mode }) => {
  const container = await ready(page, mode);
  await takeAndGiveBack(page, container);

  await page.getByTestId('menu').click();
  await expect(page.getByTestId('menu-popup')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('menu-a')).toHaveAttribute('data-highlighted', '');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('menu-b')).toHaveAttribute('data-highlighted', '');
  await noErrors(page, mode, container);
});
