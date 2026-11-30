import { deriveLedger } from '../domain/ledger.js';

export function dashboardState(ledger, today) {
  return deriveLedger(ledger, today);
}

export function searchRecords(records, query) {
  const search = query.trim().toLocaleLowerCase();
  return search ? records.filter(record => [
    record.description, record.category, record.kind, record.settledOn, record.date, record.anchor
  ].some(value => value?.toLocaleLowerCase().includes(search))) : records;
}
