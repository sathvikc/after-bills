# After Bills

- Keep the app buildless. Lume JS is the only library, including for development and tests. Read the official [Lume agent guide](https://github.com/sathvikc/lume-js/blob/main/AGENT_GUIDE.md) before changing its integration and confirm API behavior against the pinned package.
- Keep financial rules in `src/js/domain/`. Use integer minor units and local calendar dates. Keep these modules independent of Lume, the DOM, and storage.
- Put Lume stores, view state, actions, and IndexedDB in `src/js/state/`. Keep transient UI state separate from the ledger and publish writes after IndexedDB commits.
- Put views, reusable controls, and dialogs in `src/js/ui/`, with styling in `src/styles/`. Send all writes through state actions and render user or imported strings as text.
- Sync the DOM through Lume only: derive displayed values into flat `ui` keys in `src/js/state/screen.js`, bind them with `bindDom` `data-*` attributes and handlers, render lists with `repeat` (build row structure in `create`, fill it in `update`), and dispose each page's bindings when it closes. Do not add hand-written caches, `replaceChildren` re-renders, or listeners that copy input values into stores.
- Run `npm start` to preview the repository subpath, `npm test` for the domain tests, and `npm run check` for syntax, tests, and offline assets. Run the full check before every commit. For UI or service worker changes, check the 375 px sheet and reload while offline.
- Write ES modules with named exports and a JSDoc comment on every exported function. Separate logical blocks with a blank line: after declarations, around multi-line statements and `if` statements, and before `return` and `throw`.
- Use Angular-style commits (`type(scope): imperative summary`). Keep the package and shell versions in sync and update `APP_SHELL` when shipping assets.
