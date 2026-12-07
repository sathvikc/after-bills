# After Bills

See what you can spend before payday, after your bills are covered. After Bills is a small, installable expense tracker: log income and expenses, set up repeating bills and pay, and Home tells you how much is free to spend until your next paycheck.

There's no account, server or tracking. Everything is stored on your device; back it up as a JSON file or to a GitHub Gist of your own.

## Screenshots

| Home | Ledger | Charts |
| :---: | :---: | :---: |
| <img src="docs/screenshots/home-light.png" alt="Home: available to spend through payday, recent activity and upcoming bills" width="240"> | <img src="docs/screenshots/ledger-light.png" alt="Ledger: search, filter button and activity by month with tag icons" width="240"> | <img src="docs/screenshots/charts-light.png" alt="Charts: the month's spending by tag as a donut and a list, with period pickers, chart chips and view switches" width="240"> |

| Add an entry | Upcoming (dark theme) | Filters (dark theme) |
| :---: | :---: | :---: |
| <img src="docs/screenshots/add-sheet-light.png" alt="Add entry sheet with an amount typed bank-style and tag suggestions" width="240"> | <img src="docs/screenshots/upcoming-dark.png" alt="Upcoming bills and pay: overdue first, then everything scheduled in date order" width="240"> | <img src="docs/screenshots/filters-dark.png" alt="Filter sheet narrowing Activity to 2026 expenses tagged Car or EMI" width="240"> |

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
- **Backup reminder** on Home when you haven't exported for two weeks.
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

- Your ledger stays on your device, in the browser's own storage (IndexedDB). The app asks the browser not to clear it; browsers decide whether to agree, often only for installed apps.
- Amounts are US dollars, stored as whole cents, with local calendar dates.
- **Settings → Security → app lock** asks for Face ID, Touch ID, Windows Hello, a fingerprint or the device passcode (whatever the device offers) when the app opens and when you come back to it: immediately by default, or after 1, 5 or 15 minutes away. The app covers itself the moment you leave, so the app switcher shows no figures. It keeps out someone holding your unlocked device; it does not encrypt the ledger. It uses a passkey, which browsers refuse on bare IP addresses such as 127.0.0.1 (localhost and the published site work). If the device can no longer confirm it's you, **Can't unlock?** erases this device's ledger, backup settings and lock, so you can restore from a backup file or your gist.
- **Settings → Export JSON** saves `after-bills-backup-YYYY-MM-DD-HHMM.json`. Where the browser can share files, it opens the share sheet so you can pick Save to Files, AirDrop or Mail. For now a second file, `after-bills-launch-log-YYYY-MM-DD-HHMM.json`, comes with it: timings of recent app launches, to trace a slow start on iPhone. It holds no ledger data.
- **Import JSON** checks the whole file before saving anything, then replaces everything on this device with the backup: entries, schedules, charts and settings, exactly as they were exported. The ledger it replaced stays on the device: the import message has **Undo**, and Settings offers **Restore it** until the next import. Importing the same backup again changes nothing.
- **Settings → Backups** has two tabs. **This device** holds Export JSON and Import JSON. **GitHub Gist** connects a gist: create a secret gist on GitHub (any placeholder file will do) and a token with the `gist` scope, paste the gist URL and token, and tap **Save**. Saving reads the gist first: an empty gist gets this ledger, and a gist that already holds a different backup is left alone until you tap **Restore from gist** (replace this device's ledger with it, like Import JSON, with **Undo**) or **Back up to gist** (replace the gist's copy). While connected, the app writes `after-bills-backup.json` a couple of seconds after every change, and at launch if a change was not sent yet, and Home's backup button sends to the gist. It never sends an empty ledger on its own. Each time the app opens or comes back to the foreground, and before each automatic sync, it checks the gist for a backup another device wrote since this one last synced. If this device has no unsent changes, it takes that backup and says so; if both devices changed, it stops, and Home and Settings show when the gist's backup was made so you can restore it or replace it. Nothing is overwritten silently. Saving a gist on a device with an empty ledger restores the gist's backup at once. A failed sync shows its reason on Home and in Settings and retries on the next change, launch or return online. Clear both fields and save to disconnect. Every backup stays in the gist's revisions on GitHub (Settings links to them): to go back to an older one, download it there and use Import JSON. Secret gists are unlisted, not private: anyone with the link can read them, and the gist's history keeps every earlier backup. The URL and token stay in this device's IndexedDB, outside the ledger and backups, and any page on the same origin can read them, so give the token no scope beyond `gist`. File export and import keep working while a gist is connected.
- A backup holds your whole ledger: entries, schedules, charts and settings, and says when it was made (`exportedAt`). Its format is version 8, which app versions before 0.35.1 can't read. Older backups still import, with their categories turned into tags.
- To move to another browser or device, export here and import there; the new one then matches this one exactly. Export before clearing site data.

## Development

The app needs no build step. Node 22+ is used for tooling only.

```sh
npm start           # http://127.0.0.1:4173/after-bills/
npm test            # unit tests (node:test)
npm run check       # syntax, tests and offline assets
npm run demo        # print an 18-month demo ledger as a backup
npm run screenshots # retake docs/screenshots from the demo ledger (needs Google Chrome)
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
