import { deriveLedger } from '../domain/ledger.js';

export function dashboardState(ledger, today, query) {
  const view = deriveLedger(ledger, today);
  const search = query.trim().toLocaleLowerCase();
  const history = search
    ? view.history.filter(entry => [entry.description, entry.category, entry.kind, entry.settledOn]
      .some(value => value.toLocaleLowerCase().includes(search)))
    : view.history;
  return {
    ...view,
    history,
    searching: search !== '',
    outstanding: view.pending.filter(entry => entry.kind === 'expense' && entry.date <= view.through)
  };
}
