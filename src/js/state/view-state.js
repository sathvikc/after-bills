/**
 * Records whose text fields contain the query, ignoring case.
 * @template {{description?: string, category?: string, kind?: string, settledOn?: string|null, date?: string, anchor?: string}} T
 * @param {T[]} records
 * @param {string} query
 * @returns {T[]}
 */
export function searchRecords(records, query) {
  const search = query.trim().toLocaleLowerCase();

  return search ? records.filter(record => [
    record.description, record.category, record.kind, record.settledOn, record.date, record.anchor, ...(record.tags ?? [])
  ].some(value => value?.toLocaleLowerCase().includes(search))) : records;
}

/** Group recorded entries, already sorted newest first, by the month they were settled. */
export function groupByMonth(entries) {
  const groups = [];

  for (const entry of entries) {
    const month = entry.settledOn.slice(0, 7);
    let group = groups.at(-1);

    if (group?.month !== month) {
      group = { month, spent: 0n, received: 0n, entries: [] };
      groups.push(group);
    }

    group.entries.push(entry);

    if (entry.kind === 'income') group.received += BigInt(entry.amount);
    else group.spent += BigInt(entry.amount);
  }

  return groups;
}
