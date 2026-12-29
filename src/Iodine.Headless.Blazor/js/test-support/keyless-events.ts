/**
 * Fires what the browser's autofill fires at the element it fills: a `keydown` and a `keyup` that are plain events, without a `key`.
 * @param target The element.
 * @returns The errors the page would show in its console.
 */
export function errorsOfKeylessEvents(target: Element): string[] {
  const errors: string[] = [];
  const onError = (event: ErrorEvent): void => {
    errors.push(event.message);
    event.preventDefault();
  };
  window.addEventListener('error', onError);
  for (const type of ['keydown', 'keyup']) {
    target.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));
  }
  window.removeEventListener('error', onError);
  return errors;
}
