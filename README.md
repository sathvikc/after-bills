# After Bills

See what you can spend before payday, after your bills are covered. After Bills is a small, installable expense tracker: log income and expenses, set up repeating bills and pay, and Home tells you how much is free to spend until your next paycheck.

There's no account, server or tracking. Your ledger stays on your device. Back it up as a file, or sync it between your devices through a secret GitHub Gist of your own.

## Screenshots

| Home | Ledger | Charts |
| :---: | :---: | :---: |
| <img src="docs/screenshots/home-light.png" alt="Home: available to spend through payday, recent activity and upcoming bills" width="240"> | <img src="docs/screenshots/ledger-light.png" alt="Ledger: search, filter button and activity by month with tag icons" width="240"> | <img src="docs/screenshots/charts-light.png" alt="Charts: the month's spending by tag as a donut and a list, with period pickers, chart chips and view switches" width="240"> |

| Add an entry | Upcoming (dark theme) | Filters (dark theme) |
| :---: | :---: | :---: |
| <img src="docs/screenshots/add-sheet-light.png" alt="Add entry sheet with an amount typed bank-style and tag suggestions" width="240"> | <img src="docs/screenshots/upcoming-dark.png" alt="Upcoming bills and pay: overdue first, then everything scheduled in date order" width="240"> | <img src="docs/screenshots/filters-dark.png" alt="Filter sheet narrowing Activity to 2026 expenses tagged Car or EMI" width="240"> |

| Settings | Gist sync (dark theme) | App lock |
| :---: | :---: | :---: |
| <img src="docs/screenshots/settings-light.png" alt="Settings: app lock and backups, with the last backup time" width="240"> | <img src="docs/screenshots/gist-dark.png" alt="Backups synced to a GitHub Gist, with Back up and Restore buttons" width="240"> | <img src="docs/screenshots/lock-light.png" alt="Lock screen asking the device to confirm it's you" width="240"> |

Screenshots use the demo ledger from `npm run demo`.

## Features

- **Available to spend**: your cash balance minus every unpaid bill due by your next payday (that day included), overdue ones too. When it goes negative, Home says how much you're short and which bills cause it.
- **Payday from your pay**: the next date you still expect repeating income sets the window; a pay date you skipped or already received doesn't count. On payday the window moves on to the following one. Without repeating income it rolls 30 days ahead.
- **Repeating bills and income**: weekly, every 2 weeks or monthly, with an optional end date (good for EMIs). The Recurring view lists bills and income with what each group costs a month; open a schedule to edit, pause or delete it, or to set it as paid automatically so it moves to Activity on its date without a tap (for autopay bills and fixed pay). Changes apply from today and keep past history. Editing a one-time entry uses the same sheet as Add, so picking a repeat turns it into a schedule.
- **One-tap Mark paid / Mark received**: tap the icon (it carries a small check) on an Upcoming row, with Undo and Change amount in the confirmation. Upcoming lists Overdue first, then everything scheduled in date order, with totals. Open a bill to skip a single date of a schedule without touching the rest.
- **Tags instead of categories**: up to 10 per entry, for the kind of spending (Groceries, EMI), the place (Costco, Amazon) or anything you want to total. Case and a leading # don't matter, and known tags get an icon.
- **Ledger** with search (descriptions and tags) and a filter sheet: Activity, Upcoming or Recurring, expenses or income, a year or month, and any number of tags from a dropdown (an entry shows when it has any of them, and Untagged finds entries to tag later). Activity groups by month with spent and received totals that follow the filters.
- **Charts** by month or year: a donut, a running total against the previous period, or bars per day or month, with a row per tag, from the default All tags chart or your own. An expense counts once, toward its tag highest in the chart's order. Tap a row to see its expenses in the Ledger. Rules and limits: [docs/charts.md](docs/charts.md).
- **First-run setup** on Home: your cash now, your income, and the bills you already owe.
- **Backups and sync**: save a JSON file, or connect a GitHub Gist to back up after every change and keep several devices in step. Home reminds you when you haven't backed up for two weeks.
- **App lock** with Face ID, Touch ID, Windows Hello, a fingerprint or the device passcode.
- **Amounts like a banking app**: type the digits and the decimal point places itself (1, 2, 3, 4 reads 12.34).
- **Light, dark or system theme.**
- **Works offline** and installs like an app on your phone or computer.

## Install

Open [After Bills](https://sathvikc.github.io/after-bills/) in any modern browser. To install it like an app:

- **iPhone or iPad**: in Safari (or Chrome or Edge on iOS 16.4 and later), tap Share, then **Add to Home Screen**.
- **Android**: in Chrome, open the ⋮ menu, then **Add to Home screen** or **Install app**.
- **Computer**: in Chrome or Edge, click the install icon in the address bar. In Safari on a Mac, choose **File → Add to Dock**. Firefox on a computer can't install web apps, but After Bills works in a tab.

On iPhone and iPad the installed app keeps its own storage, separate from browser tabs, so import your backup from inside the installed app. When a new version has downloaded, the app shows a **Reload** prompt.

### Your data

- Your ledger lives in the browser's storage (IndexedDB) on each device. The app asks the browser not to clear it; browsers decide, often only for installed apps.
- Amounts are US dollars, stored as whole cents, with local calendar dates.
- A backup holds the whole ledger (entries, schedules, charts and settings) and when it was made. Its format is version 8; app versions before 0.35.1 can't read it, and older backups still import, with categories turned into tags.

### Backups

- **Settings → Backups → This device**: **Export JSON** saves `after-bills-backup-YYYY-MM-DD-HHMM.json`, through the share sheet where the browser has one (Save to Files, AirDrop, Mail). **Import JSON** checks the whole file, then replaces everything on this device with it. Importing the same file again changes nothing.
- For now Export JSON also saves `after-bills-launch-log-YYYY-MM-DD-HHMM.json`: timings of recent launches, to trace a slow start on iPhone. It holds no ledger data.
- An import or restore keeps the ledger it replaced: its message has **Undo**, and Settings shows **Restore previous ledger** until the next one.
- To move to another browser or device, export here and import there, or use a gist.

### Sync with a GitHub Gist

1. On GitHub, create a **secret** gist (any placeholder file) and a token with only the `gist` scope.
2. In **Settings → Backups → GitHub Gist**, paste the gist URL and token and tap **Save**. Do the same on each device.

After that:

- Every change is sent to `after-bills-backup.json` in the gist a couple of seconds later, and anything unsent goes at the next launch. **Back up to gist** sends now; **Restore from gist** replaces this device's ledger with the gist's, with **Undo**.
- When the app opens or comes back to the foreground, it takes a newer backup made on another device, as long as this device has nothing unsent. A device with an empty ledger takes the gist's backup as soon as you save.
- If both devices changed, nothing is overwritten: syncing pauses, and Home and Settings ask you to **Restore from gist** or **Back up to gist**. Failed syncs show there too and retry on their own.
- Every earlier backup stays in the gist's revisions on GitHub (Settings links to them). To go back to one, download it there and use Import JSON.
- A secret gist is unlisted, not private: anyone with its link can read your ledger. The URL and token stay on each device, outside the ledger and backups. Clear both fields and save to disconnect.

### App lock

- **Settings → Security → Turn on app lock** asks for Face ID, Touch ID, Windows Hello, a fingerprint or the passcode, whatever the device offers, when the app opens and when you come back: immediately, or after 1, 5 or 15 minutes away. The app covers itself as soon as you leave, so the app switcher shows no figures.
- It keeps out someone holding your unlocked device. It does not encrypt the ledger.
- It uses a passkey, so it works on the published site and `localhost`, not on an IP address such as `127.0.0.1`.
- If the device can no longer confirm it's you, **Can't unlock?** erases this device's ledger, backup settings and lock. Restore from a file or your gist afterwards.

## Development

The app needs no build step. Node 22+ is used for tooling only.

```sh
npm start           # http://localhost:4173/after-bills/
npm test            # unit tests (node:test)
npm run check       # syntax, tests and offline assets
npm run demo        # print an 18-month demo ledger as a backup
npm run screenshots # retake docs/screenshots from the demo ledger (needs Google Chrome)
```

```
index.html          markup, import map and dialogs
sw.js               offline cache
src/js/domain/      money, dates, ledger, schedules, tags, backups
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

[MIT](LICENSE). Lume.js is MIT too. Its license is in `vendor/lume-js/2.4.0/LICENSE`.
