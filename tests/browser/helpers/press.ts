import { expect, type Page } from '@playwright/test';

/**
 * Presses an element with a primary mouse button the moment a popup becomes visible: a `MutationObserver` waits for the
 * element `shown` names to be in the document and rendered (`checkVisibility()`, which counts a box at `opacity: 0`), then
 * dispatches the press's `pointerdown`, `mousedown`, `pointerup`, `mouseup` and `click` on the element `target` names (at
 * its centre), in the observer's callback. A popup's handles attach from C#'s `OnAfterRender` once its portal has moved,
 * so the press comes before any of them on both modes (FLT-DIS-01: Base UI's dismissal is armed in the open's commit).
 * Call it before the input that opens the popup; await the returned promise once that input is made.
 * @param page The page.
 * @param shown A selector for the popup (or the element whose visibility shows it).
 * @param target A selector for the element to press, resolved once `shown` is visible.
 * @returns Once the press is dispatched: the pressed element's test id (or its tag name), and the page's
 * `performance.now()` at the press.
 */
export function pressWhenShown(page: Page, shown: string, target: string): Promise<{ target: string; at: number }> {
  return page.evaluate(({ shown, target }) => new Promise<{ target: string; at: number }>((resolve) => {
    const tryPress = (): boolean => {
      const popup = document.querySelector(shown);
      if (popup === null || !popup.checkVisibility()) {
        return false;
      }
      const element = document.querySelector(target) as HTMLElement | null;
      if (element === null) {
        return false;
      }
      const at = performance.now();
      const box = element.getBoundingClientRect();
      const init = {
        bubbles: true,
        cancelable: true,
        composed: true,
        button: 0,
        detail: 1,
        clientX: box.left + box.width / 2,
        clientY: box.top + box.height / 2,
      };
      element.dispatchEvent(new PointerEvent('pointerdown', { ...init, buttons: 1, pointerType: 'mouse', isPrimary: true }));
      element.dispatchEvent(new MouseEvent('mousedown', { ...init, buttons: 1 }));
      element.dispatchEvent(new PointerEvent('pointerup', { ...init, pointerType: 'mouse', isPrimary: true }));
      element.dispatchEvent(new MouseEvent('mouseup', init));
      element.dispatchEvent(new MouseEvent('click', init));
      resolve({ target: element.dataset.testid ?? element.tagName.toLowerCase(), at });
      return true;
    };
    const observer = new MutationObserver(() => {
      if (tryPress()) {
        observer.disconnect();
      }
    });
    observer.observe(document, { childList: true, subtree: true, attributes: true });
  }), { shown, target });
}

/**
 * Moves the focus to an element without a press the moment a popup trigger's `aria-expanded` becomes `true` (the open's
 * batch), in the `MutationObserver`'s callback: a focus move a script or a keyboard shortcut makes, before the popup's
 * handles attach from C#'s `OnAfterRender`.
 * @param page The page.
 * @param trigger A selector for the trigger.
 * @param target A selector for the element to focus.
 * @returns Once the focus has moved.
 */
export function focusWhenExpanded(page: Page, trigger: string, target: string): Promise<void> {
  return page.evaluate(({ trigger, target }) => new Promise<void>((resolve) => {
    const element = document.querySelector(trigger) as HTMLElement;
    const observer = new MutationObserver(() => {
      if (element.getAttribute('aria-expanded') !== 'true') {
        return;
      }
      observer.disconnect();
      (document.querySelector(target) as HTMLElement).focus();
      resolve();
    });
    observer.observe(element, { attributes: true, attributeFilter: ['aria-expanded'] });
  }), { trigger, target });
}

/**
 * Presses a focusable element as a mouse does, the moment an attached popup's element gets `data-open` (the open's batch),
 * in the `MutationObserver`'s callback, which runs after the handles' own observers of that batch: `pointerdown`,
 * `mousedown`, the focus the press's default moves, `pointerup`, `mouseup` and `click`.
 * @param page The page.
 * @param popup A selector for the popup element, already in the document (kept mounted).
 * @param target A selector for the element to press.
 * @returns Once the press is dispatched.
 */
export function pressWhenOpened(page: Page, popup: string, target: string): Promise<void> {
  return page.evaluate(({ popup, target }) => new Promise<void>((resolve) => {
    const element = document.querySelector(popup) as HTMLElement;
    const observer = new MutationObserver(() => {
      if (!element.hasAttribute('data-open')) {
        return;
      }
      observer.disconnect();
      const pressed = document.querySelector(target) as HTMLElement;
      const box = pressed.getBoundingClientRect();
      const init = { bubbles: true, cancelable: true, composed: true, button: 0, detail: 1, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
      pressed.dispatchEvent(new PointerEvent('pointerdown', { ...init, buttons: 1, pointerType: 'mouse', isPrimary: true }));
      pressed.dispatchEvent(new MouseEvent('mousedown', { ...init, buttons: 1 }));
      pressed.focus();
      pressed.dispatchEvent(new PointerEvent('pointerup', { ...init, pointerType: 'mouse', isPrimary: true }));
      pressed.dispatchEvent(new MouseEvent('mouseup', init));
      pressed.dispatchEvent(new MouseEvent('click', init));
      resolve();
    });
    observer.observe(element, { attributes: true, attributeFilter: ['data-open'] });
  }), { popup, target });
}

/**
 * Waits until the page's swipe area (`swipe-area`) hears gestures. The marker of the `drawer-swipe-area` fixture waits for the root
 * alone, and a gesture made before the area's own script has come meets nothing. The area prevents every `pointerdown` of a
 * mouse, and the right button's starts no gesture.
 */
export async function waitForSwipeArea(page: Page): Promise<void> {
  await expect
    .poll(() => page.getByTestId('swipe-area').evaluate((area) => area.dispatchEvent(new PointerEvent('pointerdown', { cancelable: true, pointerType: 'mouse', button: 2, buttons: 2 }))))
    .toBe(false);
}
