# Tags and charts: rules and limitations

How After Bills turns tags into chart rows, and what it deliberately does not do. The code lives in `src/js/domain/charts.js` (counting), `src/js/state/screen.js` (rows and colors) and `src/js/ui/charts.js` (editor and links to Transactions).

## Tags

- A transaction has up to 10 tags of up to 24 characters each. Tags replace categories: use them for the kind of spending (Groceries), the place (Costco) or anything else you want to total.
- Matching ignores case and a leading `#`: `#groceries` and `Groceries` are the same tag.
- Settings > Tags renames a tag on every transaction, schedule and chart at once. Renaming onto a tag already in use merges the two under that tag's spelling. Importing a backup made before the rename brings back all of that backup's data, old tag names included.
- Neither the order you type a transaction's tags nor the chart's displayed tag order decides where an expense counts.
- Transaction rows show every tag. The one exception is a transaction with no description: it is named after its first tag, so that tag is not repeated under the name.

## What a chart counts

- Only posted expenses, by the date they were paid, inside the month or calendar year on screen. Upcoming bills and income are not charted; the summary above the donut shows received, spent and left for the same period.
- Every expense counts once, in full, toward exactly one row. Amounts are never split between tags, so the rows add up to what you spent.
- An expense matching exactly one eligible chart tag counts toward that tag. Two or more distinct eligible matches go to Mixed, once and in full. For example, a purchase with Groceries and Whole Foods appears under Mixed if both tags are in the chart, but under Groceries if only that tag is eligible. Filter-required and hidden tags are not eligible row matches.
- Tags used only on income (Salary, Bonus) are not offered in charts, since they can never hold an amount.

## The three kinds of chart

| Show | Rows | Shares are of |
|---|---|---|
| Every tag | One per tag, in the chart's order, plus Mixed (multiple matches), Untagged (no eligible tags beyond required ones) and Other (only hidden tags) | Everything spent |
| Picked tags + Other | One per picked tag, plus Mixed and Other for everything else | Everything spent |
| Only picked tags | One per picked tag, plus Mixed; everything else is left out | The picked tags and Mixed total. The centre says what share of all spending that is, e.g. "5% of $2,247.94 spent" |

## All tags

- Every new install starts with All tags (Every tag). It can be edited but not deleted.
- Until you first save it, its order is your usual order: of two tags, the one you type first more often on expenses carrying both goes higher. Expenses with only one of the two say nothing about that pair. Pairs that never meet, or tie, fall back to how many expenses use each tag. If your habits loop (A before B, B before C, C before A), one pair has to break.
- The editor lists the whole order as rows. Saving keeps that exact order, so it does not shift as you add transactions. Tags you create later join at the end, in your usual order.
- ✕ hides a tag: it gets no row, and only its remaining visible tags match (Mixed if several), or Other when every tag they carry is hidden. Untagged keeps only expenses with no tags, so it lists the same expenses as the Transactions Untagged filter. Hidden tags are listed under the order with a tap to show them again.

## Chart tabs

To change the order of chart tabs, hold and drag a pill, or choose **Order** beside the chart list when you have more than one chart. Use the up and down buttons and select **Save order**. Cancel leaves the old order. This changes the tabs, not the order of tags inside a chart. Drag a tag row to change its display order, or use arrows in Edit chart. These orders are synchronized and never affect allocation. Each order and is included in the existing book backup.

<img src="screenshots/chart-order-light.png" alt="Reorder charts with up and down controls, then Save order" width="240">

## Views

The icons left of List and Edit (Share, Pace, Bars) switch how the chosen chart is drawn. The rows below stay the same in every view, and the device remembers the last view.

- Share: the donut for the period on screen.
- Pace: the chart's running total through the period, day by day for a month or month by month for a year, over the whole previous period as a fainter line. The total is everything spent, or only the picked tags on an Only picked tags chart. Tap or drag across the lines to read a day; past the last day of the current period, this period's figure stays on its last day. Months line up by day of the month, on an axis as long as the longer month: day 31 against a 28-day February reads Feb 28. A bill paid on the last day of each month lands on day 31 in one month and day 28 in another, so the last few days can look ahead or behind.
- Bars: what the chart counted on each day of a month, or in each month of a year, stacked in the chart's order with the donut's colors. Today's bar is outlined. Bars are not links; a big bill such as rent can dwarf the other days.
- All three views use one fixed height, so switching never moves the rows.
- When the period on screen has no spending, every view shows the empty state, even if the previous period had spending.

## Charts and Transactions

- Tapping a row, Mixed, Untagged and Other included, opens Transactions on exactly the expenses the chart counted in that row for its period, so the list adds up to the row's amount. The row shows as its own choice in the Tags filter ("Other in All tags", "#Groceries in Food"); untick it or tap All tags to go back to filtering by tag, which lists every expense carrying a tag, including ones a chart counts in Mixed. Mixed's list lets you review multi-tag matches and edit an individual transaction, or return to Charts to edit the chart.
- The List button opens the whole chart in Transactions: an Only picked tags chart ticks all its tags; the other kinds show every expense of the period.

## Limitations

- Colors use book tag slots: the first eight positions use the fixed palette, later ones get generated colors kept far from those. Reordering chart tags does not change these colors. Mixed has a separate neutral blue-gray color.
- Periods are month or calendar year only. The period helpers (`PERIOD_MONTHS` in `src/js/domain/dates.js`) are built so quarter or half year can be added later.
- Backups are format 10. Chart order, hidden tags and filters are saved in the book; update every device before syncing.

## Ideas not built

- One Charts and Transactions page with a chart/table toggle, and saved one-tap filters.
