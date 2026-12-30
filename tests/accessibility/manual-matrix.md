# Manual screen reader matrix

**State on 2026-12-16: not run.** No cell below has been checked with a screen reader. `../browser/accessibility*.spec.ts` checks the same pages' roles, names, states and focus in the browser, which is evidence about the markup and not about what a screen reader announces.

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
7. Press Escape. Move to **Clear selection** with the reading cursor (it is not a Tab stop) and press it. The input is empty and focused.

| VO-S | NV-F | NV-C | VO-i | TB |
|---|---|---|---|---|
| [ ] not run | [ ] not run | [ ] not run | [ ] not run | [ ] not run |

## 6. Combobox that searches as you type

Page `/components/combobox`, "Async search (single)" demo.

1. In **Assign reviewer**, type `mi`. Must convey: "Searching…", once. When the results arrive the message goes, and nothing has to be said.
2. Type more letters quickly. Announcements are not queued up behind one another.
3. Arrow to a result. The option is announced. Press Enter. The name is in the input.
4. Clear the input and type `zzz`. Must convey: "Searching…", then "No matches for "zzz"." and "Try a different search term."

| VO-S | NV-F | NV-C | VO-i | TB |
|---|---|---|---|---|
| [ ] not run | [ ] not run | [ ] not run | [ ] not run | [ ] not run |

## 7. Form errors

Page `/components/form`, "Validating with DataAnnotations" demo.

1. Press **Submit** with both fields empty. The focus stays on **Submit**, and nothing has to be said: the demo uses Blazor's `EditForm`, which does not move the focus.
2. Move to **Name**. Must convey: edit, "Name", invalid, "Name is required".
3. Move to **Age**. Must convey: invalid, "Age must be a number".
4. Type `-1` and submit again, then move back to **Age**. Its new message is announced.
5. Type a valid name and age. Neither field is announced as invalid any more.
6. In the page's first demo, empty **Homepage** and press **Submit**. The library's `Form` moves the focus to **Homepage**. Must convey: edit, "Homepage", invalid, and the browser's message for a required field.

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
5. Press Enter on **Components**, press Tab to move into its panel, then press Escape. The panel closes and the focus returns to **Components**.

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

## 13. Combobox with chips

Page `/components/combobox`, "Multiple select" demo.

1. Move to **Programming languages**, type `type` and press Enter on **TypeScript**. Must convey: the option, selected. The popup closes, and the input is empty and has the focus.
2. Add **Python** the same way. Read the input again. Must convey: edit, "Programming languages", and the description that 2 are selected and that Left Arrow reaches them.
3. Press Arrow Left from the start of the input. Focus moves to the last chip. Must convey: "Python", group, "Press Backspace or Delete to remove".
4. Press Arrow Left again. "TypeScript" is announced.
5. Press Delete. "TypeScript" is gone, and the focus is on the remaining chip. Record what is announced: nothing but the focus says that the chip went.
6. Press Arrow Right. Focus returns to the input.
7. With the reading cursor (or a swipe), reach **Remove Python** and press it. The chip goes and the input has the focus.

| VO-S | NV-F | NV-C | VO-i | TB |
|---|---|---|---|---|
| [ ] not run | [ ] not run | [ ] not run | [ ] not run | [ ] not run |

## 14. Form controls

Page `/handbook/forms`, first demo.

1. Move to **Number of instances**. Must convey: "Number of instances" and that it is a number field (a text box whose role description is "Number field"). Press Arrow Up twice. Each new value is announced once.
2. Move to **Storage type**. Must convey: radio group, "Storage type", radio button, "SSD", checked, 1 of 2. Press Arrow Down. "HDD", checked.
3. Move to **Restart on failure**. Must convey: switch, "Restart on failure", on. Press Space. "Off" is announced once.
4. Move to **Allowed network protocols**. Must convey: group, "Allowed network protocols", checkbox, "HTTP", not checked. Press Space. "Checked" is announced once.
5. Press the label **HTTPS** with the pointer (or a double tap). Its checkbox turns on once.

| VO-S | NV-F | NV-C | VO-i | TB |
|---|---|---|---|---|
| [ ] not run | [ ] not run | [ ] not run | [ ] not run | [ ] not run |
