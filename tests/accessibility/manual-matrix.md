# Manual screen reader matrix

**State on 2026-12-15: not run.** No cell below has been checked with a screen reader. `../browser/accessibility*.spec.ts` checks the same pages' roles, names, states and focus in the browser, which is evidence about the markup and not about what a screen reader announces.

## Versions

Fill one row per combination before the first flow.

| Key | Screen reader | Browser | System | Versions (reader / browser / system) | Run by, date |
|---|---|---|---|---|---|
| VO-S | VoiceOver | Safari | macOS | not run | |
| NV-F | NVDA | Firefox | Windows | not run | |
| NV-C | NVDA | Chrome or Edge | Windows | not run | |
| VO-i | VoiceOver | Safari | iOS | not run | |
| TB | TalkBack | Chrome | Android | not run | |

Commit or version of the library: ______

## How to run

- Pages are on the documentation website under `/components/<family>`; each flow names the demo's heading. Either flavour (CSS or Tailwind) will do: the parts are the same.
- Start each flow from a fresh load, with the screen reader's cursor on the demo's first control.
- VoiceOver on macOS: `VO` is Control+Option. Turn Quick Nav off for the keyboard steps. NVDA: start in browse mode, and note where it changes to focus mode by itself.
- On a phone, "open" is a double tap and "next" a swipe right. Skip a step that needs a hardware keyboard.
- The wording in "Must convey" is the information, not the exact speech. Mark `fail` when a role, name or state is missing or wrong, when something is said twice in a row, or when the focus or the reading cursor is lost.

Write `pass`, `fail #issue` or `not run` in each box.

## 1. Dialog, with a dialog inside it

Page `/components/dialog`, "Nested dialogs" demo.

1. Press **View notifications**. Must convey: dialog, "Notifications", its description "You are all caught up. Good job!". Focus inside the dialog.
2. Read on with the reading cursor past the last control. It stays in the dialog: nothing from the page behind is read.
3. Press **Customize**. Must convey: dialog, "Customize notifications". The first dialog's content is no longer read.
4. Press Escape (or **Close**). Focus returns to **Customize**; the first dialog is readable again.
5. Close the first dialog. Focus returns to **View notifications**; the whole page is readable again.

| VO-S | NV-F | NV-C | VO-i | TB |
|---|---|---|---|---|
| [ ] not run | [ ] not run | [ ] not run | [ ] not run | [ ] not run |

## 2. Alert dialog

Page `/components/alert-dialog`, first demo.

1. Press **Discard draft**. Must convey: alert dialog (or dialog), "Discard draft?", "You can't undo this action." Focus on a button inside.
2. Click or double tap outside the popup. It stays open.
3. Press Escape. It closes, and focus returns to **Discard draft**.

| VO-S | NV-F | NV-C | VO-i | TB |
|---|---|---|---|---|
| [ ] not run | [ ] not run | [ ] not run | [ ] not run | [ ] not run |

## 3. Menu with a submenu

Page `/components/menu`, "Nested menu" demo.

1. Move to **Song**. Must convey: button, menu popup, collapsed.
2. Open it with Enter. Must convey: menu, first item "Add to Library". NVDA is in focus mode.
3. Press Arrow Down. "Add to Playlist", has a submenu, collapsed.
4. Press Arrow Right. The submenu's first item is announced.
5. Press Arrow Left. Focus returns to "Add to Playlist".
6. Type `sh`. Focus moves to "Share".
7. Press Escape. The menu closes, focus returns to **Song**.

| VO-S | NV-F | NV-C | VO-i | TB |
|---|---|---|---|---|
| [ ] not run | [ ] not run | [ ] not run | [ ] not run | [ ] not run |

## 4. Select

Page `/components/select`, first demo.

1. Move to the control labelled **Apple**. Must convey: combobox (or pop-up button), "Apple", its value or placeholder "Select apple", collapsed.
2. Open it with Enter. Must convey: list box and the first option with its position.
3. Arrow through the options. Each is announced once, with selected or not selected.
4. Press Enter. The popup closes, focus returns to the trigger, and its new value is announced.
5. Type a letter on the closed trigger. The value changes to the matching option and is announced.

| VO-S | NV-F | NV-C | VO-i | TB |
|---|---|---|---|---|
| [ ] not run | [ ] not run | [ ] not run | [ ] not run | [ ] not run |

## 5. Combobox

Page `/components/combobox`, first demo.

1. Move to **Choose a fruit**. Must convey: combobox or edit with suggestions, "Choose a fruit", collapsed.
2. Type `ap`. Must convey: expanded. The text typed is echoed as usual.
3. Press Arrow Down. The highlighted option is announced while the caret stays in the input.
4. Press Enter. The input holds the option; the popup closes.
5. Press **Open popup** with the pointer (or a double tap). The input has the focus and, read again while the popup is open, is still a combobox named "Choose a fruit".
6. Type `zzz`. The message "No fruits found." is announced without moving the focus.
7. Press Escape, then move to **Clear selection** and press it. The input is empty and focused.

| VO-S | NV-F | NV-C | VO-i | TB |
|---|---|---|---|---|
| [ ] not run | [ ] not run | [ ] not run | [ ] not run | [ ] not run |

## 6. Combobox that searches as you type

Page `/components/combobox`, "Async search (single)" demo.

1. In **Assign reviewer**, type `mi`. Must convey: "Searching…", then the result or the count, each once.
2. Type more letters quickly. Announcements are not queued up behind one another.
3. Arrow to a result and press Enter. The name is in the input.

| VO-S | NV-F | NV-C | VO-i | TB |
|---|---|---|---|---|
| [ ] not run | [ ] not run | [ ] not run | [ ] not run | [ ] not run |

## 7. Form errors

Page `/components/form`, "Validating with DataAnnotations" demo.

1. Press **Submit** with both fields empty. Focus moves to **Name**. Must convey: edit, "Name", invalid, "Name is required".
2. Move to **Age**. Must convey: invalid, "Age must be a number".
3. Type `-1` and submit again. The age's new message is announced when its field gets the focus.
4. Type a valid name and age. Neither field is announced as invalid any more.

A message is tied to its control (`aria-describedby`) and is announced with it; it is not a live region. A field that turns invalid without moving the focus is silent until the user reaches it: record how each screen reader behaves.

| VO-S | NV-F | NV-C | VO-i | TB |
|---|---|---|---|---|
| [ ] not run | [ ] not run | [ ] not run | [ ] not run | [ ] not run |

## 8. Toast

Page `/components/toast`, first demo.

1. Press **Create toast**. Must convey, without moving the focus: "Toast 1 created", "This is a toast notification.", once.
2. Press it twice more. Each new toast is announced once; earlier ones are not repeated.
3. Press F6. Focus moves to the region "Notifications" and the toasts stop disappearing.
4. Tab to **Dismiss** and press it. The toast goes, and the focus lands on the next toast or returns to where it was.
5. On a phone, find the toast with the reading cursor before it disappears.

| VO-S | NV-F | NV-C | VO-i | TB |
|---|---|---|---|---|
| [ ] not run | [ ] not run | [ ] not run | [ ] not run | [ ] not run |

## 9. Slider

Page `/components/slider`, first demo, then "Range slider".

1. Move to **Volume**. Must convey: slider, "Volume", 25.
2. Press Arrow Right, Page Up, Home and End (on a phone, swipe up and down). Each new value is announced once.
3. In the range slider, move between **Minimum value** and **Maximum value**. Each has its own name and value.

| VO-S | NV-F | NV-C | VO-i | TB |
|---|---|---|---|---|
| [ ] not run | [ ] not run | [ ] not run | [ ] not run | [ ] not run |

## 10. One-time code

Page `/components/otp-field`, first demo.

1. Move to the first box. Must convey: group or field "Verification code", edit, and the description about the 6-character code.
2. Type `1`. Focus moves to the second box: "Character 2 of 6".
3. Press Backspace twice. Focus returns to the first box and it is empty.
4. Paste a 6-digit code (on a phone, accept the suggested code). Every box is filled; focus is on the last one.

| VO-S | NV-F | NV-C | VO-i | TB |
|---|---|---|---|---|
| [ ] not run | [ ] not run | [ ] not run | [ ] not run | [ ] not run |

## 11. Navigation menu

Page `/components/navigation-menu`, first demo.

1. Move to **Overview**. Must convey: navigation landmark, list, button "Overview", collapsed. It is not announced as a menu.
2. Press Enter. Must convey: expanded. Focus stays on the button.
3. Press Tab. Focus moves into the panel's first link, "Quick start", with its description.
4. Tab past the last link. Focus moves to **Components**.
5. Press Escape with the panel open. It closes and focus is on its button.

| VO-S | NV-F | NV-C | VO-i | TB |
|---|---|---|---|---|
| [ ] not run | [ ] not run | [ ] not run | [ ] not run | [ ] not run |

## 12. Drawer

Page `/components/drawer`, first demo.

1. Press **Open drawer**. Must convey: dialog, "Drawer". Focus inside the drawer.
2. Read past the last control. Nothing from the page behind is read.
3. Press **Close** (it is the alternative to swiping the drawer away). Focus returns to **Open drawer**.
4. On a phone with the screen reader on, the swipe gesture belongs to the screen reader: the drawer must be closable with **Close** alone.

| VO-S | NV-F | NV-C | VO-i | TB |
|---|---|---|---|---|
| [ ] not run | [ ] not run | [ ] not run | [ ] not run | [ ] not run |
