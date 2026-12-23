# UI and UX plan: the hosted (Global) edition

A section-by-section review of how Vault looks and feels, started 2026-12-23 from a screenshot
tour of every screen of the hosted edition at 1440×900 and 390×844, light and dark. The
functional review passes are in [ROADMAP.md](ROADMAP.md); this file is only about look, layout,
wording on screen and ease of use.

## How to use this file

- Every finding has an ID (`A1`, `C3`…), what was seen, and the direction of the fix.
- `[ ]` open, `[x]` done (with the PR number), `[-]` decided against (with the reason).
- **One section is one pull request.** It ships with a browser test for what changed, and is
  checked on a screenshot tour of every screen (desktop and phone width, light and dark) before
  and after.
- Order: **A** first, because its fixes change every other screen. Then B to K in order. A
  finding may move between sections if the fix turns out to belong elsewhere.
- Constraints that apply to every fix: no modal or popup dialogs (pages, inline forms or panels
  instead); a create or edit form gets its own page; nothing may weaken what the server cannot
  see.

| Section | Area | Findings | Status |
|---|---|---|---|
| A | Foundations: buttons, widths, cards, links, controls | 9 | Done (#160) |
| B | App shell and navigation | 4 | Done (#161) |
| C | Vault list and home | 5 | Done (#162) |
| D | Item page and editor | 4 | Done (#163) |
| E | Password health | 3 | Done (#164) |
| F | Settings | 4 | Done (#165) |
| G | Organizations and sharing | 3 | Done (#166) |
| H | Admin console | 5 | Next |
| I | Sign-in and sign-up | 3 | Open |
| J | Public website | 3 | Open |
| K | Accessibility and finish | 5 | Open |

## A. Foundations

Shared pieces every screen uses. Fixing them here fixes them everywhere.

- [x] **A1 Disabled buttons look enabled.** A disabled primary button (Continue on sign-in,
  Save in a new item, Export 0 items, Publish) is the same purple gradient, only paler, so it
  reads as "pressable but faint". *Fix:* a neutral, flat disabled style with no shadow, the same
  for every button kind.
- [x] **A2 Primary buttons glow.** Primary buttons carry a coloured shadow and a gradient, which
  makes several on one screen (New item, Copy password, Add your first item) compete. *Fix:* one
  flat fill and a small neutral shadow; keep the strongest emphasis for one action per screen.
- [x] **A3 Page widths and left edges differ.** Settings content is about 780px wide and centred
  in the space beside its sidebar; the admin console is left-aligned and up to about 1060px; My
  organizations, Import & export and Help & support are centred at about 780px at another left
  edge. Moving between them, the content jumps. *Fix:* two widths (reading pages and data pages),
  one rule for where content starts beside a sidebar and without one.
- [x] **A4 Card actions sit in different places.** On Account, *Master password* has its button
  beside the text, *Secret key* has it under the text on the right; Security cards put it below.
  *Fix:* one card layout: title and status on top, text, actions in a footer row on the right.
- [x] **A5 Short choices in full-width selects.** "15 minutes idle", "30 seconds", "Never"
  stretch across 730px. *Fix:* selects as wide as their longest option, up to a maximum.
- [x] **A6 Links in three styles in one list.** The console's *Finish setting up* mixes
  underlined links, bold plain links and grey text naming files; the home checklist mixes
  underlined *Turn it on* with bold *Hide this*. *Fix:* one inline-link style; references that
  are not links look like code, not like faded links.
- [x] **A7 Filters with nothing in them.** Password health shows 11 chips, 6 of them "0" and
  greyed; the service desk and the Users page show "0" chips too. *Fix:* hide empty filters
  except the one in use and "All"; a filter that becomes empty while selected stays.
- [x] **A8 Plain notes look like code.** A one-line note is shown in a monospace grey box.
  *Fix:* notes in the body font; monospace only for code blocks in Markdown.
- [x] **A9 Paging controls with one page.** Users shows "Rows 50 · Previous · Next" (disabled)
  for one account. *Fix:* paging appears only when there is more than one page.

## B. App shell and navigation

- [x] **B1 Phone top bar is six bare icons.** Brand, a two-icon switch (vault / console), New,
  bell, avatar, lock: the switch in particular cannot be read without labels. *Fix:* label the
  switch, or move "Admin console" into the account menu on phones. *Done:* the account menu
  already names both places, so on phones the switch is gone.
- [x] **B2 Section chips are cut off on phones.** Settings ("Em…") and the console ("Invitati…")
  end mid-word at the screen edge with nothing saying they scroll. *Fix:* a fade and enough
  padding that the cut falls between chips, and the active chip scrolled into view.
- [x] **B3 Console accent line.** A purple line runs under the header for the sidebar's width
  only, which looks like a rendering fault. *Fix:* across the whole header, or not at all.
- [x] **B4 Repeated footer notes.** Every sidebar ends with a paragraph about encryption. *Fix:*
  keep one short line, or show it only on the pages it explains.

## C. Vault list and home

- [x] **C1 Three ways to add the first item.** An empty vault shows *Add an item* in the list,
  *Add your first item* at the top right and *Add an item* in the checklist. *Fix:* one primary
  call in the list's empty state; the checklist links to it.
- [x] **C2 Crowded list header.** Title, count, a wide sort select, an unlabelled density icon
  and *Select* share one row; under Password health the sort control drops to a second line,
  out of line with the title. *Fix:* a compact sort control, a labelled density toggle, one row
  at every width the layout allows. *Done:* the list column is 400px from 1360px wide, which
  holds the row; narrower, it still wraps.
- [x] **C3 Home repeats itself.** *Opened lately* and *Favorites* can show the same item, one
  under the other. *Fix:* leave out of Favorites what is already in Opened lately, or merge them.
- [x] **C4 Stats card.** Three numbers float in a tall card and "Shared with you" wraps. *Fix:*
  a shorter card, labels that fit, the numbers as links to their lists.
- [x] **C5 Greeting pane during Password health.** The health score is shown in the list column
  and again in the home pane beside it. *Fix:* with health open, the right pane explains the
  selected issue instead of repeating the score.

## D. Item page and editor

- [x] **D1 Seven toolbar buttons, unlabelled on phones.** History, Share, Link, Archive, Edit,
  Delete and the star; on a phone they become bare icons, and *Share* and *Link* look alike.
  *Fix:* Edit as the main action; the rest grouped and labelled, with Share and Link told
  apart. No popup menus: an inline "More" row if needed. *Done:* Edit, Share and "Send link"
  first and named; History, Archive and Delete after them, and on a phone in a labelled row
  under ⋯.
- [x] **D2 Editor fields out of line.** *Password* has a *Generate* link in its label row, so
  its input sits lower than *Website* beside it. *Fix:* label rows of one height.
- [x] **D3 Editor grid.** Password and Website share a row, the one-time code is half-width and
  alone, reminders are full width. *Fix:* a regular grid: pairs only where both fields are short.
- [x] **D4 Website icons in dark mode.** Icons sit on a white square that glares on the dark
  background. *Fix:* a softer tile in dark mode. *Done:* a dimmed light-grey tile; a dark one would hide the
  many icons drawn for a light background.

## E. Password health

- [x] **E1 The score is shown twice** (list column and home pane). See C5.
- [x] **E2 The score circle is squeezed** into the list column with the filters wrapping under
  it. *Fix:* a compact score line at the top of the list. *Done:* a 56px ring beside its sentence,
  the filters on the full width below. The ring was always grey: its colours were written for
  other class names; it now takes its grade's colour, and has a name for screen readers.
- [-] **E3 Eleven filters.** See A7; group the rest by kind (password problems, site problems).
  *Decided against:* with empty filters hidden (A7) a vault shows a handful at most, and group
  headings over them would add more than they sort.

## F. Settings

- [x] **F1 Long card texts.** Security cards have three to four lines each before the button.
  *Fix:* one or two lines that say what it is and why; the rest after a "How it works" toggle.
  *Done:* rewritten to two lines at most (Account password, passkey unlock, authenticator app,
  security keys, travel mode); no toggle was needed once the text was short.
- [x] **F2 Empty states differ.** Emergency access says "Nobody yet." in plain text where other
  pages show an icon, a title and one action. *Fix:* the same empty state everywhere.
- [x] **F3 Fingerprint card.** My organizations shows *Your fingerprint* to someone with no
  organization. *Fix:* show it only once there is one, or under it with a line on why.
- [-] **F4 Selects and buttons in Preferences and Backups.** See A5; *Test restore…* ends in an
  ellipsis without opening anything new. *No change:* the selects were fixed by A5, and *Test
  restore…* does open a step that asks for more before it runs, which is what the ellipsis means.

## G. Organizations and sharing

Reviewed as the person receiving something, on desktop and phone (pass 22 of the functional
review covers the logic).

- [x] **G1 A share link opened by someone without an account.** Clear on a desktop: one card,
  what it is, one button. On a phone the card sat mid-screen under an empty band. *Done:* on a
  phone it starts near the top.
- [x] **G2 An organization invitation accepted, and waiting to be confirmed.** The one thing to
  do is read your fingerprint to an admin, but it was in a separate card below, and the card
  offered "Owners locked out? Recover…" as a bold link. *Done:* the fingerprint is in the
  organization's own card; recovery (which decisions/0026 allows a waiting member) is folded
  under "If every owner is locked out", as for a confirmed member; the separate fingerprint
  card shows for members only.
- [x] **G3 A shared collection in daily use:** where shared items show, what "Use only" looks
  like, and how a member tells shared items from their own. Shared items have a "Shared" heading
  in the sidebar and a collection badge, so they are easy to tell apart. A view-only item still
  showed Edit and Delete, greyed out. *Done:* they are left out; the "View only" badge says why.

## H. Admin console

- [ ] **H1 Setup checklist on the hosted edition** names host settings (`SMTP_HOST in .env`)
  next to links, in three styles. See A6; on the hosted edition, say what to do, not which file.
- [ ] **H2 Two sidebars on Website.** The console sidebar and the website's page list sit side
  by side. *Fix:* the page list as a select or tabs above the editor.
- [ ] **H3 Phone console.** *Refresh* sits alone under the title; stat cards are two narrow
  columns. *Fix:* actions in the title row; one column of compact stats.
- [ ] **H4 Roles.** *See who* exists on Owner only. *Fix:* on every role with people in it.
- [ ] **H5 Empty tables.** Users, Audit log and Invitations each draw their empty state
  differently. See F2.

## I. Sign-in and sign-up

- [ ] **I1 Sign-up boxes inside a box.** On a phone, the two password groups are bordered boxes
  inside the page; *I have an invitation code* floats above Email. *Fix:* plain sections with
  headings; the invitation link beside the field it fills.
- [ ] **I2 Disabled Continue.** See A1.
- [ ] **I3 Step labels.** "Step 1 of 2" appears on sign-in and sign-up for different steps.
  *Fix:* say what the steps are ("Account, then vault").

## J. Public website

- [ ] **J1 Long pages on phones.** Security is about 7,800px tall at 390px wide. *Fix:* a
  contents list at the top and shorter sections.
- [ ] **J2 Product screenshot** on the home page is an older build. *Fix:* regenerate with
  `npm run screenshots` after sections A to D.
- [ ] **J3 One look with the app.** Buttons and cards on the site follow section A.

## K. Accessibility and finish

- [ ] **K1** Automated accessibility check (axe) on every screen in the tour, light and dark.
- [ ] **K2** Keyboard only: every task in sections C to H without a mouse, focus always visible.
- [ ] **K3** 200% zoom and 320px width: nothing cut off or overlapping.
- [ ] **K4** Reduced motion respected for every animation.
- [ ] **K5** Contrast of muted text, placeholders and disabled controls in both themes.
