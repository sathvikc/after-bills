# After Bills

See what you can spend before payday, after your bills are covered. After Bills is a small, installable expense tracker: log income and expenses, set up repeating bills and pay, and Home tells you how much is free to spend until your next paycheck.

There's no account, server or tracking. Everything is stored on your device, and JSON export/import is the backup.

## Screenshots

| Home | Ledger | Charts |
| :---: | :---: | :---: |
| <img src="docs/screenshots/home-light.png" alt="Home: available to spend through payday, recent activity and upcoming bills" width="240"> | <img src="docs/screenshots/ledger-light.png" alt="Ledger: search, filter button and activity by month with tag icons" width="240"> | <img src="docs/screenshots/charts-light.png" alt="Charts: December spending by tag as a donut and a list, with year and month pickers" width="240"> |

| Add an entry | Upcoming (dark theme) | Filters (dark theme) |
| :---: | :---: | :---: |
| <img src="docs/screenshots/add-sheet-light.png" alt="Add entry sheet with an amount typed bank-style and tag suggestions" width="240"> | <img src="docs/screenshots/upcoming-dark.png" alt="Upcoming bills and pay with Mark paid, Edit and Skip" width="240"> | <img src="docs/screenshots/filters-dark.png" alt="Filter sheet narrowing Activity to 2026 expenses tagged Car or EMI" width="240"> |

Screenshots use demo data.

## Features

- **Available to spend**: your cash balance minus every unpaid bill due before your next payday, overdue ones included. When it goes negative, Home says how much you're short and which bills cause it.
- **Payday from your pay**: the next date of any repeating income sets the window. On payday the window moves on to the following one. Without repeating income it rolls 30 days ahead.
- **Repeating bills and income**: weekly, every 2 weeks or monthly, with an optional end date (good for EMIs). Pause, resume, edit or delete a schedule from the Recurring view; changes apply from today and keep past history. Editing a one-time entry uses the same sheet as Add, so picking a repeat turns it into a schedule.
- **One-tap Mark paid / Mark received**, with Undo and Change amount in the confirmation. Skip a single date of a schedule without touching the rest.
- **Tags instead of categories**: up to 10 per entry, for the kind of spending (Groceries, EMI), the place (Costco, Patel) or anything you want to total. Case and a leading # don't matter, and known tags get an icon.
- **Ledger** with search (descriptions and tags) and a filter sheet: Activity, Upcoming or Recurring, expenses or income, a year or month, and any number of tags from a dropdown (an entry shows when it has any of them, and Untagged finds entries to tag later). Activity groups by month with spent and received totals that follow the filters.
- **Charts**: switch between Month and Year, step with the arrows or jump to any period from the list, and see what you received, spent and have left, with a donut and a row per tag. Every ledger starts with an All tags chart, where an expense with several tags counts toward the one highest in the chart's counting order: tags you move up first, then the rest in your usual order: of two tags, the one you type first more often on entries carrying both goes higher. The editor lists that whole order and saves it, so it never shifts on its own; ✕ hides a tag, so its expenses count toward their next tag, or Untagged. Untagged spending has its own row. Make your own charts from any number of tags in order: an expense counts once, toward the first of the chart's tags it carries, whatever order you tagged it in. A chart shows every tag, its picked tags plus one Other row, or only its picked tags, so a small chart like Subscriptions fills the donut with only its own tags. Edit any chart, All tags included, and delete any chart but All tags. Tap a row to open the Ledger with that tag ticked in its Tags filter, which lists every expense carrying the tag, including ones the chart counts under a higher tag. Ledger opens the whole chart: a chart of only picked tags ticks them all. The first eight tags use fixed colors; later ones get generated colors that stay clear of them.
- **First-run setup** on Home: your cash now, your income, and the bills you already owe.
- **Backup reminder** on Home when you haven't exported for two weeks.
- **Amounts like a banking app**: type the digits and the decimal point places itself (1, 2, 3, 4 reads 12.34).
- **Light, dark or system theme.**
- **Works offline** and installs to your Home Screen.

## Install on iPhone

1. Open [After Bills](https://sathvikc.github.io/after-bills/) in Safari.
2. Share → **Add to Home Screen**.
3. Use After Bills from the Home Screen.

The Home Screen app keeps its own storage, separate from browser tabs. Import any backup from inside the installed app. When a new version has downloaded, the app shows a **Reload** prompt.

### Your data

- It's stored in IndexedDB on this device only, and the app asks the browser to keep it persistent. Browsers decide whether to grant that, often only for installed apps.
- Amounts are US dollars, stored as whole cents, with local calendar dates.
- **Settings → Export JSON** saves `after-bills-backup-YYYY-MM-DD-HHMM.json`. Where the browser can share files, it opens the share sheet so you can pick Save to Files, AirDrop or Mail.
- **Import JSON** checks the whole file before saving anything, adds its records and keeps your local copy when IDs match. Importing an older backup brings back records deleted since. An empty ledger takes the backup's currency and opening balance.
- Backups are format 8 and include your charts. App versions before 0.35.1 can't read them. Older backups still import, with their categories turned into tags.
- Export before clearing site data or switching browsers or devices.

## Development

The app needs no build step. Node 22+ is used for tooling only.

```sh
npm start          # http://127.0.0.1:4173/after-bills/
npm test           # domain tests (node:test)
npm run check      # syntax, tests and offline assets
```

```
index.html          markup, import map and dialogs
sw.js               offline cache
src/js/domain/      money, dates, ledger, schedules, tags, backups
src/js/state/       stores, IndexedDB and derived screen values
src/js/ui/          views, controls and sheets
src/styles/         CSS
tests/              unit tests
vendor/lume-js/     Lume.js, vendored
```

State management uses [Lume.js](https://github.com/sathvikc/lume-js). See [AGENTS.md](AGENTS.md) for conventions.

## Deploy

`.github/workflows/pages.yml` runs `npm run check` and publishes the site to GitHub Pages on every push to `main`. To turn publishing on, open **Settings → Pages → Build and deployment → Source: GitHub Actions**.

## License

[MIT](LICENSE). Lume.js is MIT too. Its license is in `vendor/lume-js/2.4.0/LICENSE`.
