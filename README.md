# After Bills

After Bills is an installable, mobile-first expense tracker. It shows how much you can spend before your next payday after covering your bills. Your ledger stays in the browser on this device.

## Screenshots

| Home | Ledger | Add an entry |
| :---: | :---: | :---: |
| <img src="docs/screenshots/home-light.png" alt="Home: available to spend through payday, recent activity and upcoming bills" width="240"> | <img src="docs/screenshots/ledger-light.png" alt="Ledger: search, filter button and activity by month with tag icons" width="240"> | <img src="docs/screenshots/add-sheet-light.png" alt="Add entry sheet with category and tag chips" width="240"> |

| Dark theme | Upcoming | Filters |
| :---: | :---: | :---: |
| <img src="docs/screenshots/home-dark.png" alt="Home in the dark theme" width="240"> | <img src="docs/screenshots/upcoming-dark.png" alt="Upcoming bills and pay with Mark paid, Edit and Skip" width="240"> | <img src="docs/screenshots/filters-dark.png" alt="Filter sheet narrowing Activity to expenses tagged Car" width="240"> |

Screenshots use demo data.

## Run locally

Use Node.js 22 or newer. The app ships with its only library already vendored.

```sh
npm start
npm test
npm run check
```

Open [the local app](http://127.0.0.1:4173/after-bills/) in a browser. The repository path matches GitHub Pages. After the first successful online load, the service worker caches the app. When a new version has downloaded, the app shows a **Reload** prompt; otherwise the update applies after every After Bills window closes. Use your browser’s install or Add to Home Screen option where supported.

## How the balance works

- **Cash balance** is the opening balance plus received income minus recorded expenses. It carries across paydays.
- **Reserved for bills** is the total of unpaid expenses due on or before your next payday, including overdue bills. Payday is the next date of any active repeating income, such as a monthly salary. On payday itself, the window extends to the following date, because that pay covers the bills until then. Income you add one payment at a time does not set a payday; without repeating income, the window rolls 30 days forward. With more than one repeating income, the earliest next date wins.
- **Available to spend** is cash minus reservations. A negative number is the shortfall, and Home then says how much is short before payday, how many bills cause it, and links to them.
- A new ledger shows **Set up After Bills** on Home with three steps: enter the cash you have now (saved as the opening balance), add your income (the Add sheet filled in as monthly income; you can also add pay each time you receive it), and add the bills you already owe. Each step ticks off when done. The card leaves when all three are done, or for good on this device when you choose **Hide**.
- Use **+ Add** for income, expenses, and repeating entries. Home shows what is available to spend and a short preview of bills and activity. Ledger has a search box and a filter button. The filter sheet chooses what to show (Activity, Upcoming, or Recurring), the type (all, expenses, or income, for Activity) and a tag. The button's badge counts the choices that differ from Activity with everything, and a line under search names them with a **Clear** button that goes back to Activity. Each row shows its tag icon, the name with its tags, and the signed amount over the date. Activity groups records by month with what was spent and received ("-$1,817.40  +$8,250.00"). Month totals follow the current filters and search. A future date sends the entry to Upcoming. Upcoming and the Home preview list every overdue and one-time entry but only the next date of each schedule; reservations still count every date before payday. It stays there until you mark it paid or received, even after the date passes. **Mark paid** and **Mark received** record the expected amount today in one tap. The confirmation offers **Undo** and **Change amount**, and you can also edit the recorded entry in Activity. To remove a one-time entry, open it and choose **Delete**. An unpaid recurring occurrence offers **Skip date** instead, and its sheet names the schedule it belongs to.
- To create a weekly, every-2-weeks, or monthly bill or income schedule, choose a repeat option when you add the entry. Use the **Recurring** filter to edit, pause, resume, or delete schedules. Deleting a schedule removes its unpaid occurrences and keeps recorded payments in Activity as one-time entries. Editing or pausing a schedule applies from today and preserves earlier dates, settled history, and explicit changes to individual occurrences. A new schedule adds occurrences from today onward, so a first date in the past sets the day it repeats on without creating overdue bills for earlier dates. When the first date is today or earlier, **Already paid on the first date** (or **Already received**) is on by default and records that first date in Activity; turn it off if it is still unpaid. Monthly dates use the original day or the last day of shorter months. Tag split payments EMI (with **Repeat through** set to the last payment) and ongoing charges Subscriptions. Set Repeat through to stop generating payments after the selected date. Upcoming previews recurring entries through 90 days or the reservation cutoff, whichever is later, plus the next outstanding occurrence for each active schedule.
- Entries and schedules are organized by tags, up to 10 each: the kind of spending (Groceries, Gas, EMI), the place (Patel, Costco, Amazon India), or anything else you want totals for. Type tags separated by commas or press Enter, or tap a suggestion; a new ledger suggests common ones. Tags ignore case and a leading #, and a new tag takes the spelling already in use. The row's title is the description, or the first tag without one; its icon comes from the first tag with a known name (Groceries, Rent, Gas, Dining, EMI, Salary, Savings, Investments and similar), a generic tag icon for other tags, or the income or expense arrow for an untagged entry. Schedule occurrences carry the schedule's tags. In Ledger, the filter sheet's tag picker narrows Activity, Upcoming and Recurring, and month totals follow it; **Untagged** finds entries to tag later. Search matches tags too. Categories from earlier versions became each entry's first tag (Installments (EMI) as EMI; Other was dropped).

Amounts are in US dollars. Set the cash you started with in Settings and save it with **Save ledger**. Theme changes apply as soon as you choose System, Light, or Dark. After Bills uses integer minor units and local calendar dates.

## Backups

Use **Settings → Export JSON** to save a copy of your ledger as `after-bills-backup-YYYY-MM-DD-HHMM.json`. Where the browser can share files (an iPhone Home Screen app included), Export opens the share sheet so you can choose Save to Files, AirDrop or Mail; otherwise the file downloads. Settings shows the last export date, and Home reminds you when a ledger with records has no export or none for 14 days; exporting resets the reminder. The import picker accepts JSON files saved as plain text, and the result says how many entries and schedules it added. **Import JSON** validates the whole file before saving. It adds records with new IDs and keeps the local record when IDs match. Importing an older backup brings back records deleted since it was made. An empty ledger can adopt the backup currency and opening balance. Imports into a ledger with amounts require the same currency and keep the local settings. Backups are format 6, which has tags and no categories; app versions before 0.26.0 cannot import them. Backups from earlier versions still import, with their categories as tags. Their payday settings are dropped; payday comes from repeating income. Backups still carry a `paycheck` flag on schedules from earlier versions, which the app ignores.

After the first save, After Bills asks the browser to keep its storage persistent. Browsers decide whether to grant this, often only for installed apps, so keep exporting backups. Backups contain your financial data as plain JSON. Export before clearing site data or switching browsers or devices. GitHub Pages and your local preview have separate browser storage.

## Deploy to GitHub Pages

In [the repository’s Pages settings](https://github.com/sathvikc/after-bills/settings/pages), set the source to **GitHub Actions**. Push to `main` or run **Check and deploy GitHub Pages** on `main` from the Actions tab. The workflow runs `npm run check` before uploading and deploying the static files to [the After Bills site](https://sathvikc.github.io/after-bills/).

## Update Lume JS

The import map in `index.html` pins [Lume JS 2.4.0](https://www.npmjs.com/package/lume-js/v/2.4.0). The app ships the split ES module build from the official npm package: `index.mjs` (core), `addons.mjs` (`repeat`, `persist`, `watch`), `handlers.mjs` (extra `data-*` handlers) and the `shared-*.mjs` chunks they import. Use the split files, not the `.min.mjs` bundles: each minified bundle carries its own copy of the reactive core, so a `computed` from `addons.min.mjs` never tracks a store made by `index.min.mjs`.

To update, run `npm pack lume-js@<exact-version>` in a scratch directory and unpack the tarball. Review its `AGENT_GUIDE.md` and package metadata. Copy `dist/index.mjs`, `dist/addons.mjs`, `dist/handlers.mjs`, every `dist/shared-*.mjs` they import (not the `.map` files) and `LICENSE` unchanged into `vendor/lume-js/<exact-version>/`, replace the import map entries for `lume-js`, `lume-js/addons` and `lume-js/handlers` and the shell paths, and remove the old vendored directory. Bump the same app version in `package.json` and `src/js/shell.js` for a new runtime release. Run `npm run check` and verify a reload and offline reopen in a browser.

After Bills is available under the [MIT License](LICENSE).
