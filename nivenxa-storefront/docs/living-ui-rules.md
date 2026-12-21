# Nivenxa Living: UI rules

These rules apply to the look and feel of Nivenxa Living, served at `/living`. They cover the interface only. They include the owner's decisions of 21 December 2026.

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
| **Peacock**: primary button, focus ring, one key link per section. Nothing else, except the app icon and charts | `#316977` |
| Primary button, hover | `#285763` |
| Primary button, pressed | `#204751` |
| **Deep Jamun**: headings, body text, active tab, active menu item, other links | `#4E2A3F` |
| Secondary text | `#6B6560` |
| Input borders | `#8C857E` |
| Dividers and card borders | `#E4E0DA` |
| Row and menu hover | `#F8F6F3` |
| Disabled | `#6B6560` on `#ECE9E5` |
| Avatar and text selection | `#4E2A3F` on `#EDE4E9` |
| Page background | `#F4F2EF` |
| Left menu background | `#ECE9E5` |
| Header, cards and footer | white |

| Status | Text | Background |
|---|---|---|
| Done | `#3F6B3A` | `#EAF1E6` |
| Needs attention, including overdue | `#85560F` | `#FAF0DC` |
| Error or rejected only | `#A3362B` | `#F9E9E6` |
| Information | `#5F5A55` | `#ECE9E5` |

- No black, gold, dark teal or blue. The two darker Peacock values above are only for the hover and pressed primary button.
- Status always shows a word, not colour alone.

### Subject icons

- Subject icons may use colour: a line icon in a rounded square. Each subject keeps its colour on every page.
- In the heading of a main card: a 40px solid square in the subject's colour with a 24px white icon.
- In a row inside a card: a 32px square with the light background.
- These colours are for icons only, never for amounts, card backgrounds or status.

| Subject | Icon, and solid square | Light background |
|---|---|---|
| Billing and collection | `#316977` | `#E3EDEF` |
| Setup and financial position | `#804868` | `#F3E8EE` |
| Approvals | `#6B4A32` | `#F2EAE2` |
| Water | `#3E4C7A` | `#E8EBF4` |
| Needs attention | `#85560F` | `#FAF0DC` |
| Payments | `#3F6B3A` | `#EAF1E6` |
| Any other subject | `#5F5A55` | `#ECE9E5` |

### Charts

- Use Deep Jamun, Peacock and `#8C857E`, with different line styles and labels.
- Peacock is allowed here as an exception, for charts only.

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
- The Peacock focus ring has a small gap around every item, also around Deep Jamun and Peacock ones (such as the active menu item and the primary button), so that the ring sits on the light background and can be seen.

## Heading of a main card

- Every main card starts with the same heading: the solid subject icon, then the title. An info icon may stand beside the title and one short line under it; a link or a count is on the right.
- Overview: Financial position has the bank icon, Collection the wallet, Needs attention the bell and Recent payments the payment card.
- On phone the link on the right is shortened to one or two words, with the full wording as its accessible label. The title takes a second line before the link does.
- Use this heading for the main cards of every page (the `icon` of the shared Card).

## Help

- The help of a page or a part of it is behind an info icon beside the title it explains, on every page. It is never a "How this works" link.
- It opens a small panel with the full text, by click, tap and keyboard, never by hover alone. Escape, a press outside or the icon itself closes it. The icon has an accessible label that names what it explains.
- Warnings about money, approvals or what cannot be undone stay beside their form or button.

## Tabs and choices

- Pages inside a section: text tabs with an underline.
- Two to four short choices on one page: a small switch (grey track `#ECE9E5`, white selected part, Deep Jamun text, 36px high, 44px on touch).
- Five or more choices on one page: a "View" dropdown.
- If two to four choices do not fit on one line, use the dropdown.

### Tabs of a section

- One row at the top of the content, with a Deep Jamun underline on the current page. The tabs are links to the pages' own addresses.
- At most five tabs; the other pages are under More at the end of the row. On narrow screens, tabs that do not fit move into More. Never a second row.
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
- The active item is solid Deep Jamun with white text.
- All sections fit in a window 654px high without a scrollbar.

### Header

- Beside the menu, white. The page title is on the left; the language and the avatar are on the right.
- The page title is shown once, in the header. It is not repeated in the content.
- The avatar replaces the "Administrator" button. For now it shows a person icon, the role and a down arrow, for everyone. Do not show a name or initials, and never use the flat owner's name. Names are a separate, later change.
- The avatar's menu holds the current account actions, and the links to NIVENXA Technologies and NIVENXA Chess.
- Phone and tablet show only the circle.

### Laptop

- The frame is exactly the window height. The content is centred with the space given under Spacing, at most 1200px wide, or 1440px for wide tables, on the page background from edge to edge.
- The apartment name is shown once, in the menu.

### Tablet

- The menu is a strip of icons that expands over the content. Every icon has an accessible label.

### Phone

- Also used on any screen under 500px tall.
- Header: page title and avatar circle, plus a back arrow below a main section.
- Bottom bar: the first four sections the role can open, in menu order, then More. The order is kept in one small setting, so that it can change per role. If a role has five or fewer, show them all, and put the apartment name and language in the avatar menu.
- More is a drawer with the apartment name, all sections the role can open, and language. It closes on selection, Escape and tapping outside, and returns focus to the button.
- Respect the notch and home bar areas. The on-screen keyboard must not cover the active field or its button.

### Footer

- Beside the menu, in the same white as the header.
- One slim line: "© 2026 NIVENXA · India" on the left; Contact, Privacy Policy and Terms of Use on the right.
- On phone, the footer sits at the end of the content, and the links to NIVENXA Technologies and NIVENXA Chess are also in More.
- On pages without an avatar (such as the landing, sign-up, Terms and Privacy pages), the links to NIVENXA Technologies and NIVENXA Chess stay in the slim footer. There the footer comes after the content instead of staying on screen.

## Layout

- In the frame, the header and the menu stay fixed, and so does the footer except on phone. Only the content area scrolls.
- Measure what fits against the visible area of the browser, not the screen: a laptop of 1366x768 shows 1366x654. Overview with four open items and five payments does not scroll there.
- No page may have two vertical scrollbars, and no page may scroll sideways.
- Every screen must work on phone (under 768px), tablet (768 to 1199px) and laptop or larger (1200px and up).
- Rows of open items are about 48px high and rows of payments about 38px.
- Touch targets are at least 44px on phone and tablet, also rows and buttons that are lower with a mouse.
- Nothing may depend on hover alone.
- Side panels, dialogs, toasts and dropdowns appear above the header and footer.
- Pages open at the top. Browser Back and links to a section of a page work.
- Printing shows the full content without the frame.
