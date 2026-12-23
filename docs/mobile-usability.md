# Mobile usability update (0.62.0)

This branch starts from the published app's 0.61.0 source at `256b2aec271a4faa37e72e1f82fa03195f1a447d`. It changes UI behavior and chart ordering, not the version 10 backup format, IndexedDB schema, device authorization, sync credentials or Lume.js version.

## Decisions and evidence

- **Paste:** a bank-style keystroke such as 1, 2, 3, 4 still fills cents from the right (12.34). A decimal paste now describes one whole amount and replaces the field: 12.3 and 12,3 both read 12.30; 0.7 reads 0.70. Grouped numbers with clearly different decimal and group separators are accepted; excessive precision, unsupported signs, malformed/ambiguous separators and out-of-range amounts are refused without silently truncating them. Plain digit pastes retain the existing bank convention; a currency-decorated whole amount such as $12 becomes 12.00 (formatting only, not currency conversion). A single separator with a plausible thousands group is refused even for three-decimal currencies. If a platform reports paste only through input events, use the inserted text or recover it from the previous selection; when that cannot be determined safely, restore the old value and ask to clear/paste again. A rejected paste remains invalid for both normal Save and the recurring date’s Mark paid/received shortcut. Tested the original checkout in a separate synthetic Chromium profile: the old input handler changed 12.3 to 1.23, and 0.7 to 0.07; the new form stores 1230 minor units for 12.3. No user records were accessed.
- **Chart tabs:** keep the horizontal chart strip for browsing. **Order** remains visible at its right when there is more than one chart. Up and down actions in a separate sheet match the existing chart tag-order interaction and support touch and keyboard without dragging conflicts with horizontal scrolling or a buried Settings option. Save explicitly commits; Cancel discards. The existing `book.charts` array carries the order into normal persistence, backup and sync; no new setting or format. The domain accepts only an exact permutation of the chart IDs and refuses a stale list; edits to existing charts remain intact.
- **Scroll:** native modal inertness does not ensure root scroll is frozen. Preserve background scroll before opening a sheet, then restore it after it closes. The sheet and nested lists remain normally scrollable; single-finger vertical gestures at an edge or outside the sheet are contained, without suppressing pinch zoom or horizontal controls. Closing or disposing the sheet cleans up transient listeners and scroll state. See [HTML dialog inertness](https://html.spec.whatwg.org/multipage/interaction.html) and [WebKit's keyboard/root scrolling report](https://bugs.webkit.org/show_bug.cgi?id=332417).
- **Keyboard and suggestions:** fit the sheet to the visual viewport when an unzoomed viewport contracts for the keyboard, and let the footer scroll with the fields in that space. On phones, description suggestions are inline rather than overlapping the next control; show up to three matching descriptions and four ranked tags in the editor. Tag pickers show choices without opening the keyboard on touch, with bounded scrolling and search through all choices. Selecting a suggestion no longer forces the keyboard back up; explicit typing, keyboard navigation and focus indicators remain. See [WebKit's Visual Viewport API introduction](https://webkit.org/blog/9674/new-webkit-features-in-safari-13/) and [CSSOM View](https://drafts.csswg.org/cssom-view/).
- **Tap feedback:** hover-only styling is restricted to an actual hover-capable, fine primary pointer (see [Media Queries](https://www.w3.org/TR/mediaqueries-5/)). Native checked/selected states and keyboard focus outlines are independent. A recurring payment check only fills during the actual in-flight action, never merely on hover or focus; the target occurrence is captured at activation so the next date cannot inherit the delayed action.

## Validation

- `npm run check`: 268 tests, syntax checks and 49 cached shell URLs.
- `CHROME=/path/to/chrome npm run check:mobile`: dependency-free browser scenarios using a fresh demo-only profile. Chromium 158.0.8127.0 at 375px touch emulation, decimal paste/validation and digit entry, suggestion bounds, touch choice behavior, explicitly simulated keyboard visual viewport geometry, chart order save/cancel/persistence and selected chart, touch-emulated scroll within sheet/at its edge and page restoration, artificially applied sticky hover and recurring check state, and service-worker offline reload. The independent review reproduced a rejected-paste settlement loophole in the first branch revision and fixed it before rerunning 41 labeled checks. The review also verified input-only partial-selection paste recovery, invalid-paste caret retention and refusal to mark a recurring date paid, keyboard chart-reorder focus, concurrent stale-order rejection, backup ordering, nested modal disposal, pinch-zoom distinction, touch versus keyboard Add tag activation and a concurrent recurring-row advance during the actual non-reduced-motion settlement delay. No uncaught browser errors. For sandboxed CI supply the appropriate `CHROME_FLAGS` for its browser installation.
- Regenerated and visually inspected the affected [charts](screenshots/charts-light.png), [order](screenshots/chart-order-light.png) and [add sheet](screenshots/add-sheet-light.png) screenshots from synthetic demo data.

A real iPhone Home Screen app, physical iOS keyboard, iOS overscroll behavior and actual WebKit were not available in this environment. The available Linux WebKitGTK MiniBrowser could not start without a display, and no runnable Playwright WebKit was installed. The keyboard test controls reported visual viewport geometry; Chromium's touch emulation is not proof of iOS-specific event timing. Before deploying, repeat these gestures on the installed app: open a long chart, swipe in and at the end of the sheet, tap Add tag without opening the keyboard, type and choose a suggestion with the keyboard open, dismiss it, and mark one recurring date paid to confirm that only the tapped date responds. The user should review against a separate synthetic ledger rather than testing money mutations in their actual book.

## Follow-up (0.62.1)

All four editing/filtering sheets now use a non-scrolling shell with the title/close
control and footer actions outside a dedicated scrolling body. The central body
shrinks when the visual viewport is reduced by the keyboard; the active input is
revealed in that region without asking the page to pan. Filter contents can scroll
together, so even the Show/Type/When controls remain reachable in a short viewport.
Nested tag choice lists retain their own scrolling and document scroll locking is unchanged.

A dashed accent now denotes historical evidence, rather than touch hover: exact
description matches, tags previously paired with a picked tag, recurring records of
the same type, or tags with more usage for the selected transaction type than other
types. Description matches always retain their accent; the strongest other context
(pairing, recurrence, type) determines the remaining accents. Removing a tag or
changing type/repeat recalculates the evidence without changing ranking or the
four-suggestion limit. The accessible label gives the reason, and an unmatched
fallback remains neutral. Selected chips remain distinct; no tag is automatically
added. No changes to data formats, security, or dependencies.

Validation: the full Node check, offline assets, and dependency-free Chromium
158 mobile smoke test (375 px, short viewport, simulated visual keyboard and pinch,
actual touch/keyboard input, all four sheet regions, context selection/deselection,
and offline reload). Regenerated the three affected documentation screenshots
using a synthetic demo ledger. This does not simulate physical iOS keyboard
animation or certify Safari/WebKit; verify on the installed iPhone app.

## Chart drag and drop (0.62.2)

Grab the small handle on a chart tab to move it directly; pressing the tab text still
selects the chart and swiping the strip still scrolls. The Order sheet offers the
same drag handles and its original arrows, with Save/Cancel. Grab the handle beside
a displayed chart row to rearrange its presentation. The Order rows sheet provides
arrows too. Display order never changes which tag counts an expense; its optional
per-chart row keys persist across periods and views and in backups. Rows absent
for one period retain their slots, new rows append in the usual amount order, and
renaming/merging a tag updates its key. Older version-10 backups remain readable;
old clients that ignore this optional metadata may discard the display preference,
but the transaction data and allocation priority are unchanged.

In Edit chart, drag the picked/counting-order rows or use their arrows. This is
the separate, existing priority used when an expense has several tags. Those
changes are drafts until Save. The direct tab and legend changes persist on drop.
All drag surfaces share one pointer controller: only grips take ownership, a
five-pixel threshold distinguishes a tap, pointer capture keeps the gesture alive,
edge scrolling follows the appropriate strip/body/page, and the insertion marker
previews the result. Cancel, lost capture, Escape, hiding the page or releasing
outside the list discard the preview. A changed list cannot be overwritten by an
old gesture; tab writes validate the expected list and legend writes validate the
latest book revision. The arrows remain the keyboard/screen-reader alternative.

Verified synthetic-ledger domain checks, browser touch and desktop mouse drag,
edge scrolling and cancellation, direct and modal ordering, chart selection
preservation, amounts/shares/colors/priority invariance for display order, explicit
priority Save/Cancel, period/view changes, backup and offline reload. The
Chromium test does not replace real iPhone Safari testing.

## Unified chart order, Mixed and hold-to-reorder (0.62.3)

Press and hold a chart tab for 380 ms, then drag. Ordinary taps select, and moving
before the hold threshold keeps normal horizontal scrolling. The Order sheet
retains keyboard-accessible arrows. Once a hold is active the insertion marker
and edge scroll use the shared reorder controller. Cancel leaves order untouched.

Chart rows now follow the same display order as Edit chart. There is no second
Order rows sheet. Dragging tag rows updates the saved display order, never the
allocation of expenses. Mixed, Other and Untagged are not movable. The relative
positions of tags absent from the period are retained. Every tag uses its default
order until an explicit reorder, which saves the same complete order as the editor.
Legacy displayOrder metadata remains readable and exportable, but is ignored for
rendering rather than silently replacing the order saved in Edit.

**Grouping decision:** the owner's clarified rule is that two or more distinct
eligible tag matches count once in Mixed, never under either individual tag.
Exactly one eligible tag counts toward that tag. Filter-required/excluded and
hidden tags do not qualify; no-match behavior (Other, Untagged, or excluded)
is unchanged. All 12 remote branches and 202 reachable commits were searched:
the original chart commit 0ece602 and later 0de1c27, d34f568, ef1e7d2 and 558ff70
used priority order; no earlier Mixed bucket implementation was found. This
change implements the clarified rule; distributions change on upgrade where
multiple tags match, but period totals, transaction data and backup format do not.
Mixed opens its exact transactions with a short explanation; tags can be reviewed
and edited normally. Share, Pace and Bars share the same classification.
Reordering preserves the per-row amount, share and color.

The local Lume.js modules and license are from the npm lume-js@2.7.0 published
tarball (matching GitHub v2.7.0, commit 7c25ae37a895cc199c3c706bbf8f6b71e7eb627e;
SHA-512 iouB72dc7ZmctL9GwwkR3tVNR/P3tbuaYdQwd0l/ljFEFMPhqyfujFdKosaujc/q493r5ATbYDJhvqgduGucow==).
All used modules, their shared chunks and source maps are in the offline shell.
No CDN or new runtime dependency is introduced.
