/**
 * Turn a parsed backup into one an older app wrote: set its `version`, and before version 9 use the old names, with
 * `entries` under `ledger`. Returns the records object, so a test can keep editing it.
 * @param {object} json A parsed backup, changed in place.
 * @param {number} version
 */
export function asVersion(json, version) {
  json.version = version;

  if (version < 9 && json.book) {
    const { transactions, ...rest } = json.book;

    json.ledger = { ...rest, entries: transactions };
    delete json.book;
  }

  return json.ledger ?? json.book;
}
