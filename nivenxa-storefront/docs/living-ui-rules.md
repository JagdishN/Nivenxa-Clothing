# Nivenxa Living: UI rules

These rules apply to the look and feel of Nivenxa Living, served at `/living`. They cover the interface only. They include the owner's decisions of 21 December 2026, with the final look approved that evening.

## Scope

- Do not change API routes, server actions, database code, permissions, calculations, validation, form field names, submitted values, route paths or query parameters (including `tab`, `month` and `step`).
- Do not remove any link, action, confirmation or warning. It may move.
- Do not change how Chess, Studio or Technologies look. If a component is shared, add a Living version or a variant instead of editing the shared default.
- Keep all text in the existing translation system and update every language file.
- Do not add a UI library without asking.
- All Living screens get the new look, including the earlier ones, section by section.
- Terms and Privacy get the Living look. Their addresses stay the same and the legal text stays the same, word for word.
- Leave the mobile app and the package it takes its colours from (`packages/brand-tokens`) unchanged for now.

## Colours

Define each colour once as a token. Never hard-code a colour in a component. Give tokens platform-neutral names (what the colour is for, not a CSS name) and plain values, so that the mobile app can adopt them before its release.

| Use | Colour |
|---|---|
| **Peacock**: primary buttons, selected menu item, underline of the current tab, current step, the tick and tile of a selected list choice, focus ring, app icon, billing icons and charts | `#316977` |
| Light Peacock: the background tint of Peacock (a selected row of a list, the ring of the current step) | `#E3EDEF` |
| Primary button, hover | `#285763` |
| Primary button, pressed | `#204751` |
| **Deep Jamun**: headings, body text and all links | `#4E2A3F` |
| Secondary text | `#6B6560` |
| Input borders | `#8C857E` |
| Borders of the header, the menu and pill buttons | `#E4E0DA` |
| Thin lines between rows in a card | `#EFECE8` |
| Row and menu hover | `#F8F6F3` |
| Disabled | `#6B6560` on `#ECE9E5` |
| Text selection and the info icon | `#4E2A3F` on `#EDE4E9` |
| Circle of the account | white on `#804868` |
| Flat number, as a small label | `#70405C` on `#F3E8EE` |
| Tile of an open item | `#F7F5F2` |
| Page background | `#F4F2EF` |
| Left menu background | `#ECE9E5` |
| Header, cards and footer | white |

| Status | Text | Background |
|---|---|---|
| Done | `#3F6B3A` | `#EAF1E6` |
| Needs attention, including overdue | `#85560F` | `#FAF0DC` |
| Error or rejected (also dues, see Money) | `#A3362B` | `#F9E9E6` |
| Information | `#5F5A55` | `#ECE9E5` |

- No black, gold, dark teal or blue. The two darker Peacock values above are only for the hover and pressed primary button.
- Status always shows a word, not colour alone.
- Red is for dues, errors and rejected items. An error always has an icon and a message as well.

### Links

- Links are never Peacock. Links in the content are Deep Jamun and underlined.
- A link that opens another page from a card also has a small arrow after it.
- The links of the footer are not underlined.

### Money

| Amount | Tile | Label | Amount |
|---|---|---|---|
| Money the apartment has (bank balance, cash in hand) | `#E6F1E1` | `#3F6B3A` | `#2F5A2B` |
| Dues (vendors, residents to repay, dues from earlier months) | `#FAE6E3` | `#A3362B` | `#A3362B` |
| Resident advances | `#E6EAF6` | `#3E4C7A` | `#36446F` |
| Still to collect this month | `#EBF2F4` | `#4A5A5E` | `#4E2A3F` |
| Dues or advances of zero | `#F7F5F2` | `#6B6560` | `#4E2A3F` |

- Use the shared amount tile. Red always means that there is something to pay or collect.
- A bank or cash amount below zero has the colours of dues and keeps its minus sign.
- Every amount keeps its label. Colour alone never carries the meaning.
- Overview uses these colours now. Later pages get them when they are redesigned.

### Subject icons

- Subject icons may use colour: a line icon in a rounded square. Each subject keeps its colour on every page.
- In the heading of a main card: a 40px square with 12px corners, the light background and a 22px icon in the subject's colour.
- In a row inside a card: a 32px square with the light background, or a white one when the row is a tile.
- These colours are for icons only, never for card backgrounds or status. Amounts have their own colours (Money).

| Subject | Icon | Light background |
|---|---|---|
| Billing and collection | `#316977` | `#E3EDEF` |
| Setup and financial position | `#804868` | `#F3E8EE` |
| Approvals | `#6B4A32` | `#F2EAE2` |
| Water | `#3E4C7A` | `#E8EBF4` |
| Needs attention | `#85560F` | `#FAF0DC` |
| Payments | `#3F6B3A` | `#EAF1E6` |
| Any other subject | `#5F5A55` | `#ECE9E5` |

### Charts

- Use Deep Jamun, Peacock and `#8C857E`, with different line styles and labels. A single bar is Peacock.

## Type

- No serif. Use Inter for all English text, including page titles and numbers.
- Use Noto Sans Telugu for all text in Telugu and Noto Sans Devanagari for all text in Hindi. Load each one only when that language is selected.
- Amounts are right-aligned and use tabular figures.

## Buttons

- At most one primary and one secondary button per view.
- Overview has no primary button. Its next step is the first row of Needs attention, with a link like the other rows.
- Related extra actions go in a split button. The main part is the most common action.
- Delete and reverse are never the main part of a split button.
- Split buttons are for related actions, not for the two sides of a decision. Wherever a person decides on a request, both choices stand side by side: Approve as the primary button and Reject as the secondary. Reject, or any other side of a decision, is never behind an arrow.
- Dangerous actions have a Deep Jamun outline on the page and are solid Deep Jamun in the confirmation.
- Tabs, filters and links never look like buttons.
- The Peacock focus ring has a small gap around every item, also around Peacock ones (such as the active menu item and the primary button), so that the ring sits on the light background and can be seen.

## Cards

- White, 20px corners, 16px padding and no border. Shadow: `0 1px 2px rgba(78,42,63,0.05), 0 6px 20px rgba(78,42,63,0.06)`.
- Overview: amounts stand in tiles with 14px corners. An open item is a `#F7F5F2` tile with 12px corners and a white icon square.
- Pages with tables and forms: the same white card, with plain rows, thin `#EFECE8` lines and no tiles.

## Heading of a main card

- Every main card starts with the same heading: the subject icon in its 40px square, then the title. An info icon may stand beside the title and one short line under it; a link or a count is on the right.
- Overview: Financial position has the bank icon, Collection the wallet, Needs attention the bell and Recent payments the payment card.
- On phone the link on the right is shortened to one or two words (Overview: "Dashboard" and "View all"), with the full wording as its accessible label. The title takes a second line before the link does.
- Use this heading for the main cards of every page (the `icon` of the shared Card).
- On phone, a button of the card stands below the title, as wide as the card, so that its label stays on one line.

## Month of a page

- The month stands in the header, beside the page title, as a dropdown: "December 2026", and "Dec 2026" on phone. There are no previous and next arrows.
- The list is newest first, marks the chosen month and offers every month that can be opened, including future ones. Each month is a link to the same address as before.
- The page's info icon comes after the month. On phone it moves into the first card.

## Steps

- Work done in steps has one white card with numbered circles joined by a line: one row about 60px high, with the name and the status to the right of each circle. Every step is a link, and the current one is marked for screen readers.
- Current: solid Peacock with a light Peacock ring; on phone, its part of the bar is Peacock. To fix: amber, with the count. Not started: outlined. Waiting: grey. Done: green with a tick. The status always stands in words beside the circle.
- In the Check column of a list, a reason stands in a few words; the full sentence is in the To fix tile and shows when the pointer rests on it.
- On phone: "Step 1 of 5", the name of the step, a bar in as many parts as there are steps, any step that needs fixing, and "All steps", which opens the full list.
- **Step row.** Each step has a white card below the tabs, never in the tabs row, about 60px high: 16px of page background between the tabs and the card, the page's side margins, 20px corners and the card shadow, like the steps card, and 16px between the two cards. Left: "Step 2 of 5" in small grey text, then the name of the step and a short status, such as "Water readings · 19 of 25 entered, 6 to fix". Right: the step's buttons. The header, the tabs and this row stay in place while the content scrolls. Tablet uses the same row; there the amber reason, when there is one, takes its own line under the buttons. On the tablet step line the joining lines are left out, so the names have room and none is cut. There is no bar at the end of the page.
- On phone, the buttons of the step stand in a white bar fixed just above the bottom menu, 44px high. While the on-screen keyboard is open the bar steps aside, so the field being typed in stays visible.
- A step has at most one primary and one secondary button. When the primary cannot be used, it is greyed with a lock icon and the reason stands beside it in amber. A completed step shows only Reopen, as the secondary; if something changed afterwards, the warning and the button to confirm the step again.
- Every step of Prepare bills has its buttons in the row. Step 3: Save progress and Mark step complete; step 4: Calculate bills (Recalculate bills once done); step 5: a Download split button (Excel first, PDF behind the arrow) and Publish the month, which keeps its confirmation. A published month keeps only Download.
- A form that a step adds to (such as Add supply in step 3) opens from an outlined button in the heading of its card, never from the row.
- Points that need attention in every step, such as missing resident notices, stand in one slim amber line under the step line, with the action as text.
- "To check" (step 1) or "To fix" (step 2) beside a step lists the open points as short sentences. If there are none, it says so.
- A warning of a step that has no list of its own (step 3) stands as an amber line inside the step's card. Something that is simply empty, such as no water bought this month, is said plainly and is not a warning.
- When a step cannot be done yet because of earlier steps (step 4), a card "Before you can calculate" lists those steps with their status and a link to each one that blocks.
- A figure whose sign changes its meaning is named by what it means: Billed above cost, or Not yet billed in the colours of dues.

## Forms in a side panel

- A form that adds something opens in a side panel, full screen on phone, with Cancel and the main action at the bottom.
- It shows only the fields the choices made so far need. A field that is hidden is cleared, so an old value is never sent.
- A label says when a field is optional. An error stands beside its field, and what was typed stays when saving fails.

### Tabs only move between pages

Owner decision of 23 December 2026 (Documents, Community and Operations).

- A tab leads to another page. A tab that shows a form or a setting is removed.
- An "Add" or "Upload" tab becomes the page's primary button at the top right. It opens the same form in a side panel (full screen on phone), with Cancel and the main action.
- Setting tabs (such as Categories, Units and Service types) move behind that button's arrow. Each opens its own side panel, and its count stands in the menu item: "Categories (3)".
- A form that sat above a list moves into a side panel opened by the primary button.
- The old address of a removed tab (such as `tab=add` or `tab=categories`) opens the page with that panel open.
- A row that is removed has a Remove link in its row, or in its Edit panel, with the same confirmation as before.
- A list that can be edited as a whole is read first, with Edit per row in a side panel. "Edit as a table" in the card heading switches the card to the editable grid, with Save all changes and Cancel; Cancel leaves nothing typed behind.
- "Find" in a card heading only hides the rows that do not match. It sends nothing.

## Help

- The help of a page or a part of it is behind an info icon beside the title it explains, on every page. It is never a "How this works" link.
- It opens a small panel with the full text, by click, tap and keyboard, never by hover alone. Escape, a press outside or the icon itself closes it. The icon has an accessible label that names what it explains.
- Warnings about money, approvals or what cannot be undone stay beside their form or button.

## Tabs and choices

- Pages inside a section: text tabs with an underline.
- Two to four short choices on one page: a small switch (grey track `#ECE9E5`, white selected part, Deep Jamun text, 36px high, 44px on touch).
- Five or more choices on one page: a "View" dropdown.
- If two to four choices do not fit on one line, use the dropdown.

### Views of a page

- A page with views has one row above its content: the choices on the left, the view's main action on the right, with at most one primary and one secondary button. The views keep their addresses (`tab=…`, `show=…`).
- A page with two parts and views in each (Water: This month and Setup) shows the parts as the small switch and the views of the chosen part as a row of small separate buttons beside it: white with a thin line, the chosen one light Peacock with a Peacock edge, a count where something waits (Approvals 1). On a narrow screen they become the dropdown.
- Up to five short views may stand as one switch when they fit (Late charges and disputes); otherwise the dropdown.
- An old address of a view that was merged into another opens that view (Water: tab=billing, readings and supply open Overview; Maintenance: tab=readiness, calculation and preview open This month).
- A month that is entered in Prepare bills is shown on its tab as cards that lead there: a heading, a short label over the main figure, a status on the right and "Open step N" at the bottom. They hold no forms of the steps.
- Actions that are not everyday stand in "More actions", a button that only opens a list: everyday ones first, then a thin line, then those that publish or close. None of them is the main part of a button, and each keeps its confirmation and its key. While a month has no period yet, opening it is the main button of the row instead.
- Figures that are only sometimes needed stand in a card that is closed until it is opened ("Details for December"), with a one-line summary in its heading; an action that belongs to it (Enter one reading) stays in its heading, beside the button that opens it.
- Pages that are not about one month (Automatic adjustments, Late charges and disputes) have no month in the header.
- A button that only opens another tab or page of the same section, for the same month, is left out: the tab is there.

### Accordion card

For details that most readers do not need every time (first used for "Details for December" on Water and Maintenance). Use the shared DetailsCard; do not build another.

- A main card like every other: 16px from the card above, white, 20px corners.
- Closed by default. The heading row: a chevron on the left (pointing right when closed, down when open), the 40px icon square, the title, and a one-line summary under the title.
- The whole heading row opens and closes it by mouse; the keyboard uses its button (Enter and Space), which carries aria-expanded. Buttons in the heading, such as "Enter one reading", stay on the right and never toggle it.
- Inside, table rows are on one line, about 44px each (DetailsRows), such as "Flat 404 · M-404". A column that is empty in every row is left out.
- A row that opens to show more (DetailsItem) has its own small chevron, its name and its amount on one line.

### Tabs of a section

- The tabs row is white and full width at every size, like the header, also over the room kept for the scrollbar. Like the header it stays in place while the content scrolls.
- One row at the top of the content, 8px above and below. The tabs are links to the pages' own addresses.
- Soft card tabs: the tabs sit in one rounded track (Peacock soft #E3EDEF, 14px corners, 4px padding), as wide as the tabs need, starting on the content's left line.
- Each tab is 40px high (44px on touch screens), 12px corners, 14px at the sides: an icon in a 26px square, then the name. Unselected: no background, #6B6560 text, #8C857E icon. Hover: white at 60%. Focus: the usual Peacock ring.
- The current tab: a white card with a soft shadow, Deep Jamun text in 600 weight, and its icon in Peacock on a #E3EDEF square with 8px corners. It keeps aria-current.
- Icons are 16px line icons from the app's own set (Icon.tsx), the line weight of the left menu, and hidden from screen readers; the name is the label. Each page's icon is in nav.ts (TAB_ICON); a new page needs one.
- More has a three-dot icon and a down arrow.
- Choices inside a card (such as All, Still owed, Overdue, Settled) are underlined line tabs with counts, not card tabs. Small switches stay switches.
- At most five tabs; the other pages are under More at the end of the row. On a tablet or phone, tabs that do not fit move into More; the track never scrolls sideways and there is never a second row.
- When a page under More is open, its name stands in place of "More".
- A page the role cannot open is not shown.
- The title of a page is the name of its tab, in every language.

## Spacing

| Where | Space |
|---|---|
| Around the content | 24px on all four sides; 16px on phone |
| Between cards and sections | 16px |
| Inside every card | 16px on all four sides |
| Heading to content | 12px |
| Between form fields | 16px |
| Label to field | 8px |
| Between buttons | 8px |
| Table cells | 12px above and below, 16px at the sides |

- The page title, tabs, cards and footer text share the same left and right lines, including on wide screens.
- Spacing comes from tokens and is applied by the shared page, section and card components. No one-off margins or padding in individual pages.

## Frame

Use the same frame as the new Nivenxa Chess app, in Living's own colours. Do not edit Chess.

### Left menu

- Full height, on `#ECE9E5`.
- The app name, the apartment name and the collapse button are at the top.
- Only the sections, without nested links. A section stays active on all of its pages.
- The active item is solid Peacock with white text.
- All sections fit in a window 654px high without a scrollbar.

### Header

- Beside the menu, white. The page title is on the left; the language and the account are on the right.
- The page title is shown once, in the header. It is not repeated in the content.
- The language and the account are two white pill buttons, 44px high, with a `#E4E0DA` border and a small down arrow. The border is Peacock while its list is open.
- The account button shows a `#804868` circle with a white letter, then the role. The letter is the first letter of the role, such as A for Administrator. Never use the flat owner's name.
- The language list has one row per language: a tile with A, అ or अ, the language's own name, then its English name in small text.
- The account menu starts with the role, the email (only when the page already has it) and the apartment name in a light grey block. Then the account's own links, the links to NIVENXA Technologies and NIVENXA Chess, and Sign out last.
- Tablet shows the circle without the role. Phone shows only the circle, without a border or arrow.

### Lists that open from a button

- 16px corners and rows at least 48px high. The chosen row has a light Peacock background and a tick.
- They work by keyboard, close on Escape or a press outside, and return focus to the button.

### Laptop

- The frame is exactly the window height. The content is centred with the space given under Spacing, at most 1200px wide, or 1440px for wide tables, on the page background from edge to edge.
- The apartment name is shown once, in the menu.

### Tablet

- The menu is a strip of icons that expands over the content. Every icon has an accessible label.
- The step line of Prepare bills uses the short step names: Maintenance, Readings, Water costs, Calculate, Publish. A name breaks only between words, never inside a word.

### Phone

- Also used on any screen under 500px tall.
- Header: page title and the account circle, plus a back arrow below a main section. The circle opens a panel from the bottom with the account block, Language, NIVENXA Technologies and NIVENXA Chess, and Sign out.
- Bottom bar: the first four sections the role can open, in menu order, then More. The order is kept in one small setting, so that it can change per role. If a role has five or fewer, show them all.
- More is a drawer with the apartment name and all sections the role can open. The language is in the account panel, not here. It closes on selection, Escape and tapping outside, and returns focus to the button.
- Respect the notch and home bar areas. The on-screen keyboard must not cover the active field or its button.

### Footer

- Beside the menu, in the same white as the header.
- One slim line: "© 2026 NIVENXA · India" on the left; Contact, Privacy Policy and Terms of Use on the right.
- On phone, the footer sits at the end of the content, and the links to NIVENXA Technologies and NIVENXA Chess are also in More.
- On pages without an account button (such as the landing, sign-up, Terms and Privacy pages), the links to NIVENXA Technologies and NIVENXA Chess stay in the slim footer. There the footer comes after the content instead of staying on screen.

## Layout

- In the frame, the header and the menu stay fixed, and so does the footer except on phone. Only the content area scrolls.
- Measure what fits against the visible area of the browser, not the screen: a laptop of 1366x768 shows 1366x654.
- No page may have two vertical scrollbars, and no page may scroll sideways.
- Every screen must work on phone (under 768px), tablet (768 to 1199px) and laptop or larger (1200px and up).
- Overview with four open items and five payments, and steps 1 to 4 of Prepare bills, fit there. In step 5 only the list of bills scrolls, under fixed column headings. In step 2 only the list of readings scrolls, inside its card, under fixed column headings; in windows under 600px high, on tablet and on phone the page scrolls instead. Rows of open items are about 41px high and rows of payments about 38px.
- On a phone, two amounts stand side by side only if both fit on one line. What the apartment owes becomes full-width rows, with the label on the left and the amount on the right. An amount is never cut off or shrunk.
- Touch targets are at least 44px on phone and tablet, also rows and buttons that are lower with a mouse.
- Nothing may depend on hover alone.
- Side panels, dialogs, toasts and dropdowns appear above the header and footer.
- Pages open at the top. Browser Back and links to a section of a page work.
- Printing shows the full content without the frame.

## Testing during the UI/UX work

Owner decision, 23 December 2026. It holds until the UI/UX work is finished.

- After every change: lint, type check and unit tests only.
- For each section: only the browser suites for the pages that changed. The report names them.
- A change to sign-in, permissions or the test-mode lock: also the sign-in and permission suites (role-expiry, review-corrections).
- The full browser suites run only when the owner asks: once at the end, and always before anything is pushed.
