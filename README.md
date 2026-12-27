# After Bills

See what you can spend this month after your bills are covered. After Bills is a small, installable expense tracker: log income and expenses, set up repeating bills and pay, and Home tells you how much is free to spend after every bill still due this month.

There's no account, server or tracking. Your data stays on your device. Back it up as a file, or sync it between your devices through a secret GitHub Gist of your own.

## Screenshots

| Home | Transactions | Charts |
| :---: | :---: | :---: |
| <img src="docs/screenshots/home-light.png" alt="Home: available to spend after this month's bills, cash balance and reserved bills, with recent activity and upcoming bills" width="240"> | <img src="docs/screenshots/transactions-light.png" alt="Transactions: search, filter button and activity by month with tag icons" width="240"> | <img src="docs/screenshots/charts-light.png" alt="Charts: the month's spending by tag as a donut and a list, with period pickers, chart chips and view switches" width="240"> |

| Add a transaction | Upcoming (dark theme) | Filters (dark theme) |
| :---: | :---: | :---: |
| <img src="docs/screenshots/add-sheet-light.png" alt="Add transaction sheet with an amount typed bank-style and tag suggestions" width="240"> | <img src="docs/screenshots/upcoming-dark.png" alt="Upcoming bills and pay: grouped by month with each month's totals, each with a check to mark it paid" width="240"> | <img src="docs/screenshots/filters-dark.png" alt="Filter sheet narrowing Activity to 2026 expenses tagged Car or EMI" width="240"> |

| Settings | Gist sync (dark theme) | App lock |
| :---: | :---: | :---: |
| <img src="docs/screenshots/settings-light.png" alt="Settings: app lock and backups, with the last backup time" width="240"> | <img src="docs/screenshots/gist-dark.png" alt="Backups synced to a GitHub Gist, with Back up and Restore buttons" width="240"> | <img src="docs/screenshots/lock-light.png" alt="Lock screen asking the device to confirm it's you" width="240"> |

Screenshots use the demo data from `npm run demo`.

## Features

- **Available to spend**: your cash balance minus every bill not yet paid through the end of this month, overdue ones too. When it goes negative, the figure turns red.
- **Repeating bills and income**: weekly, every 2 weeks, monthly, every 3 or 6 months, yearly, or a custom count of days, weeks or months, with an optional end date (good for EMIs). The Recurring view lists active bills and income together in the order they're next due, each row showing its amount, next date and how often, and the heading sets what goes out a month beside what comes in (weekly and every-2-weeks amounts are spread over the year). Paused schedules, and ones past their end date, wait below under Paused. Open a schedule to edit, pause or delete it (deleting keeps every payment already made, autopay ones too), or to set it as paid automatically so it moves to Activity on its date without a tap (for autopay bills and fixed pay). Changes apply from today and keep past history. Add and edit use one sheet everywhere (see below). A Recurring row opens its next unpaid date; one with none left (paused or ended) opens the schedule. A recorded payment keeps what was paid and links to its schedule.
- **One sheet for adding and editing**: Add, a one-time transaction, an unpaid or paid date of a schedule, and a schedule on its own all open the same sheet with the same fields in the same order: amount, date and repeat, then the schedule's options (repeat through, autopay, paused), description and tags. Only what does not apply is left out. A date of a schedule has a card on top (when it is due, with Mark paid, or when it was paid) and **This date only** or **This and later dates**, like a calendar. The second opens the schedule's options in place: on an unpaid date of a running schedule it changes that date and every later one, and a new date moves them all; on a paid date, or a paused or ended schedule, the date changes and the schedule changes from today, which also turns a pause off. Delete follows the same choice. Cancel on a delete confirmation goes back to the sheet. A recorded payment from a schedule can be deleted on its own; its date does not come back as unpaid.
- **One-tap Mark paid / Mark received**: tap the round check on a bill on Home, in Upcoming or in Recurring, with Undo and Change amount in the confirmation. It records today, so paying a bill or getting paid before its date leaves the schedule as it is. For an amount that varies (a paycheck, a utility bill), open the date, type the real amount and tap Mark paid or Mark received. Upcoming lists Overdue first, then each month and each day with every date due in it, with totals. It shows this month and next until you pick a year or month in Filters. Every list lays a row out the same way: name and amount, then how it repeats across from the balance (Activity) or next date (Recurring), then the tags. A one-time transaction has no repeat, so its tags sit across from the balance. Activity and Upcoming put the date in day headers under month headers; both stay at the top of the screen while their section scrolls. The Home cards show the date in the row instead.
- **Tags instead of categories**: up to 10 per transaction, for the kind of spending (Groceries, EMI), the place (Costco, Amazon) or anything you want to total. Case and a leading # don't matter, and known tags get an icon.
- **Suggestions that learn from what you record**: the description box lists descriptions you've used before as you type, most used first, so a repeat is a tap and spelled the same every time. Tag suggestions start with your most used tags for expenses or income, and with the tags your schedules use when Repeat is on, such as EMI or Subscriptions (a new book with no tags gets a starter list, which goes away once you have tags of your own, so a renamed tag never comes back), then move the tags you usually pair with the ones you've picked to the front. Once a description matches one you've used, the tags it carried before are marked with an accent border. Nothing is added until you tap it.
- **Transactions** with search (descriptions and tags) and a filter sheet: Activity, Upcoming, Recurring or Changes, expenses or income, a year or month, and any number of tags from a dropdown (a transaction shows when it has any of them, Untagged finds transactions to tag later, and All tags clears the choice in one tap). Activity groups by month and day with spent and received totals that follow the filters, and each transaction shows the cash balance right after it. The filter sheet applies its choices only when you tap Done.
- **Work out an amount in place**: under every amount box, + − × ÷ keys turn it into a calculator, so a new total never needs another app. Tap − after the amount that is there and type what to take away, tap + and type what to add, or ÷ and a count to split it. The result shows beside the keys as you type, = puts it in the box, and Save saves the result (worked out left to right; a division rounds to the cent).
- **History of changes**: every add, edit, payment, undo, delete and tag rename of a transaction or schedule is kept with when it happened and what it changed. Each change reads the same way: its date and time, then a card with a row per field, the old value struck through beside the new one. It shows at the foot of a record's sheet (a date of a schedule shows its schedule's changes too), and Changes in Filters lists the whole book newest first, deleted records included. Each record keeps its latest 50 changes, and backups carry them; imports add none.
- **Charts** by month or year: a donut, a running total against the previous period, or bars per day or month, with a row per tag, from the default All tags chart or your own. An expense counts once: a sole matching tag gets its amount, multiple matching tags go to Mixed. Tap any row to see its expenses in Transactions. Drag tags to reorder, hold a chart tab to move it or use **Order**. Rules and limits: [docs/charts.md](docs/charts.md).
- **First-run setup** on Home: your cash now, your income, and the bills you already owe.
- **Backups and sync**: save a JSON file, or connect a GitHub Gist to back up after every change and keep several devices in step. Home reminds you when you haven't backed up for two weeks.
- **App lock** with Face ID, Touch ID, Windows Hello, a fingerprint or the device passcode.
- **Amounts like a banking app**: type the digits and the decimal point places itself (1, 2, 3, 4 reads 12.34). Pasting a decimal amount replaces the field, so 12.3 or 12,3 means 12.30. Plain digits still fill from the right; ambiguous or invalid decimals are refused.
- **Light, dark or system theme.**
- **Works offline** and installs like an app on your phone or computer.

### Why you type each transaction

After Bills doesn't import bank statements or scan receipts, by design. Typing an amount yourself makes you notice it, the way paying in cash does, while card statements and automatic imports turn spending into numbers you only skim. A few seconds per transaction is the point: it keeps you aware of where the money goes.

Behavioral economists call this the *pain of paying* (Prelec and Loewenstein, 1998): spending feels real when you see the money leave, and that small sting is what holds it back. Take the sting away and people spend more. In one study, bidders paying by credit card offered up to twice as much for the same basketball tickets as those paying in cash (Prelec and Simester, 2001). Writing the amount down brings some of it back: people who wrote out the amount they paid remembered their spending better, and spent less afterwards (Soman, 2001). Typing a transaction is that writing step.

## Install

Open [After Bills](https://sathvikc.github.io/after-bills/) in any modern browser. To install it like an app:

- **iPhone or iPad**: in Safari (or Chrome or Edge on iOS 16.4 and later), tap Share, then **Add to Home Screen**.
- **Android**: in Chrome, open the ⋮ menu, then **Add to Home screen** or **Install app**.
- **Computer**: in Chrome or Edge, click the install icon in the address bar. In Safari on a Mac, choose **File → Add to Dock**. Firefox on a computer can't install web apps, but After Bills works in a tab.

On iPhone and iPad the installed app keeps its own storage, separate from browser tabs, so import your backup from inside the installed app. When a new version has downloaded, the app shows a **Reload** prompt.

### Your data

- Your data lives in the browser's storage (IndexedDB) on each device. The app asks the browser not to clear it; browsers decide, often only for installed apps.
- Amounts are US dollars, stored as whole cents, with local calendar dates.
- A backup holds all your data (transactions, schedules, charts and settings) and when it was made. Its format is version 10; older backups still import, with categories turned into tags when needed. Update every device before syncing through a gist, so each device supports the same format.

### Backups

- **Settings → Backups → This device**: **Export JSON** saves `after-bills-backup-YYYY-MM-DD-HHMM.json`, through the share sheet where the browser has one (Save to Files, AirDrop, Mail). **Import JSON** checks the whole file, then replaces everything on this device with it. Importing the same file again changes nothing.
- An import or restore keeps the data it replaced: its message has **Undo**, and Settings shows **Restore previous data** until the next one.
- To move to another browser or device, export here and import there, or use a gist.

### Sync with a GitHub Gist

1. On GitHub, create a **secret** gist (any placeholder file) and a token with only the `gist` scope.
2. In **Settings → Backups → GitHub Gist**, paste the gist URL and token and tap **Save**. Do the same on each device.

After that:

- Every change is sent to `after-bills-backup.json` in the gist a couple of seconds later, and anything unsent goes at the next launch. **Back up to gist** sends now; **Restore from gist** replaces this device's data with the gist's, with **Undo**.
- When the app opens or comes back to the foreground, it takes a newer backup made on another device, as long as this device has nothing unsent. A device with no data takes the gist's backup as soon as you save.
- If both devices changed, nothing is overwritten: syncing pauses, and Home and Settings ask you to **Restore from gist** or **Back up to gist**. Failed syncs show there too and retry on their own.
- Every earlier backup stays in the gist's revisions on GitHub (Settings links to them). To go back to one, download it there and use Import JSON.
- A secret gist is unlisted, not private: anyone with its link can read your data. The URL and token stay on each device, outside your data and backups. Clear both fields and save to disconnect.

### App lock

- **Settings → Security → Turn on app lock** asks for Face ID, Touch ID, Windows Hello, a fingerprint or the passcode, whatever the device offers, when the app opens and when you come back: immediately, or after 1, 5 or 15 minutes away. The app covers itself as soon as you leave, so the app switcher shows no figures.
- It keeps out someone holding your unlocked device. It does not encrypt your data.
- It uses a passkey, so it works on the published site and `localhost`, not on an IP address such as `127.0.0.1`.
- If the device can no longer confirm it's you, **Can't unlock?** erases this device's data, backup settings and lock. Restore from a file or your gist afterwards.

## Development

The app needs no build step. Node 22+ is used for tooling only.

```sh
npm start           # http://localhost:4173/after-bills/
npm test            # unit tests (node:test)
npm run check       # syntax, tests and offline assets
npm run check:mobile # 375px touch, synthetic keyboard geometry and offline UI checks (needs Chrome)
npm run demo        # print 18 months of demo data as a backup
npm run screenshots # retake docs/screenshots from the demo data (needs Google Chrome)
```

```
index.html          markup, import map and dialogs
sw.js               offline cache
src/js/domain/      money, dates, the book (all records), schedules, tags, backups
src/js/state/       stores, IndexedDB, derived screen values, gist sync and app lock
src/js/ui/          views, controls and sheets
src/styles/         CSS
tests/              unit tests
vendor/lume-js/     Lume.js, vendored
```

State management uses [Lume.js](https://github.com/sathvikc/lume-js). See [AGENTS.md](AGENTS.md) for conventions.

## Deploy

`.github/workflows/pages.yml` runs `npm run check` and publishes the site to GitHub Pages on every push to `main`. To turn publishing on, open **Settings → Pages → Build and deployment → Source: GitHub Actions**.

## License

[MIT](LICENSE). Lume.js is MIT too. Its license is in `vendor/lume-js/2.7.0/LICENSE`.
