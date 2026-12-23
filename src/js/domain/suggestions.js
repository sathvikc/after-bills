import { starterTags, tagKey } from './records.js';

/** A description compared without regard to case or surrounding space. */
const descriptionKey = text => (text ?? '').trim().toLocaleLowerCase();

/** The most counted key of a map of counts, ties to the one counted first. */
function mostCounted(counts) {
  let best = null;
  let most = 0;

  for (const [key, count] of counts) {
    if (count > most) [best, most] = [key, count];
  }

  return best;
}

const indexes = new WeakMap();

/**
 * Everything the suggestions need, read from the book in one pass and kept for as long as that book is the
 * current one: a book is replaced, never changed, on every write, so a new one gets a new index.
 * - `tags`: each tag's spelling and how many records of each type carry it, overall and on repeating records (schedules
 *   and the dates they recorded).
 * - `records` and `postings`: the tag keys of each tagged record, and for each tag the records that carry it, so
 *   pairing reads only the records holding a chosen tag.
 * - `descriptions`: for each type, every description used, most used first, with its usual spelling and the tags it
 *   carried, most used first. Choosing a description reads its tags from here instead of searching again.
 * @param {import('./records.js').Book} book
 */
function suggestionIndex(book) {
  let index = indexes.get(book);

  if (index) return index;

  const tags = new Map();
  const records = [];
  const postings = new Map();
  const found = { expense: new Map(), income: new Map() };

  const read = (record, repeating) => {
    const keys = [];
    const spelled = [];

    for (const tag of record.tags ?? []) {
      const key = tagKey(tag);

      // A record lists a tag once, so only its first spelling counts.
      if (keys.includes(key)) continue;

      keys.push(key);
      spelled.push(tag);

      const stat = tags.get(key);

      const item = stat ?? { tag, total: 0, expense: 0, income: 0, repeating: { expense: 0, income: 0 } };

      item.total += 1;
      item[record.kind] += 1;
      if (repeating) item.repeating[record.kind] += 1;
      if (!stat) tags.set(key, item);

      const posting = postings.get(key);

      if (posting) posting.push(records.length);
      else postings.set(key, [records.length]);
    }

    if (keys.length) records.push(keys);

    const described = descriptionKey(record.description);
    const byKind = found[record.kind];

    if (!described || !byKind) return;

    const spelling = record.description.trim();
    let item = byKind.get(described);

    if (!item) byKind.set(described, item = { key: described, count: 0, spellings: new Map(), tags: new Map() });

    item.count += 1;
    item.spellings.set(spelling, (item.spellings.get(spelling) ?? 0) + 1);

    for (const [at, key] of keys.entries()) {
      const tagCount = item.tags.get(key);

      if (tagCount) tagCount.count += 1;
      else item.tags.set(key, { tag: spelled[at], count: 1 });
    }
  };

  for (const transaction of book.transactions) read(transaction, Boolean(transaction.seriesId));
  for (const schedule of book.schedules) read(schedule, true);

  const descriptions = {};

  for (const [kind, items] of Object.entries(found)) {
    const list = [...items.values()].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key)).map(item => ({
      key: item.key,
      label: mostCounted(item.spellings),
      tags: [...item.tags.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)).map(({ tag }) => tag)
    }));

    descriptions[kind] = { list, byKey: new Map(list.map(item => [item.key, item])) };
  }

  index = { tags, records, postings, descriptions };
  indexes.set(book, index);

  return index;
}

/**
 * Every tag in use, best next pick first, for the tag suggestions. With tags already chosen, the tags most often
 * recorded together with all of them come first, then those most often recorded with the last one chosen, then with any
 * of them. After that, and with nothing chosen, tags used most on repeating records of the same type when the record
 * being typed repeats (EMI and subscriptions for a new bill schedule), then tags used most on records of the same type
 * (expense or income), then most used overall.
 * @param {import('./records.js').Book} book
 * @param {{chosen?: string[], kind?: string, repeating?: boolean}} [options]
 * @returns {Array<object>}
 */
function rankedTagStats(book, { chosen = [], kind = '', repeating = false } = {}) {
  const { tags, records, postings } = suggestionIndex(book);
  const picked = [...new Set(chosen.map(tagKey))];
  const last = picked.at(-1);
  const pairs = new Map();
  const touched = new Set();

  // Only records that carry a chosen tag can pair with it.
  for (const key of picked) {
    for (const at of postings.get(key) ?? []) touched.add(at);
  }

  for (const at of touched) {
    const keys = records[at];
    const withAll = picked.every(key => keys.includes(key));
    const withLast = keys.includes(last);

    for (const key of keys) {
      const pair = pairs.get(key) ?? { all: 0, last: 0, any: 0 };

      pair.all += withAll ? 1 : 0;
      pair.last += withLast ? 1 : 0;
      pair.any += 1;
      pairs.set(key, pair);
    }
  }

  const none = { all: 0, last: 0, any: 0 };

  return [...tags].map(([key, stat]) => ({ ...stat, ...(pairs.get(key) ?? none), kind: stat[kind] ?? 0, repeats: repeating ? stat.repeating[kind] ?? 0 : 0 }))
    .sort((a, b) => b.all - a.all || b.last - a.last || b.any - a.any || b.repeats - a.repeats || b.kind - a.kind || b.total - a.total || a.tag.localeCompare(b.tag));
}

/** Ranked tag names, preserving the ordering of historical associations. */
export function rankTags(book, options) {
  return rankedTagStats(book, options).map(({ tag }) => tag);
}

/** Historically supported suggestions for the strongest current context; starter tags and unrelated fallbacks are neutral. */
export function contextualTags(book, { chosen = [], kind = '', repeating = false } = {}) {
  return rankedTagStats(book, { chosen, kind, repeating })
    .filter(stat => chosen.length ? stat.any > 0 : repeating ? stat.repeats > 0 : stat.kind > stat.total - stat.kind)
    .map(({ tag }) => tag);
}

/**
 * The tags the add and edit sheets suggest: those in use, best next pick first (rankTags). A book with no tags yet gets
 * the starter tags instead; once it has tags of its own, they never come back, so a starter tag you renamed stays gone.
 * @param {import('./records.js').Book} book
 * @param {{chosen?: string[], kind?: string, repeating?: boolean}} [options]
 * @returns {string[]}
 */
export function suggestedTags(book, options) {
  const used = rankTags(book, options);

  return used.length ? used : [...starterTags];
}

/**
 * Descriptions used before on records of this type, for the description dropdown. With nothing typed, the most used;
 * otherwise those containing the text, the ones starting with it first, then the most used. Each is spelled the way it
 * is used most, and one that already matches the text exactly is left out.
 * @param {import('./records.js').Book} book
 * @param {string} text
 * @param {string} kind
 * @param {number} [limit]
 * @returns {string[]}
 */
export function descriptionSuggestions(book, text, kind, limit = 5) {
  const typed = descriptionKey(text);
  const list = suggestionIndex(book).descriptions[kind]?.list ?? [];
  const starting = [];
  const containing = [];

  // The list is already most used first, so one walk fills both kinds of match in order and stops once enough start with it.
  for (const item of list) {
    if (item.key === typed || !item.key.includes(typed)) continue;

    if (item.key.startsWith(typed)) starting.push(item.label);
    else if (containing.length < limit) containing.push(item.label);

    if (starting.length >= limit) break;
  }

  return [...starting, ...containing].slice(0, limit);
}

/**
 * The tags recorded before on records of this type with the same description, most used first, for highlighted
 * suggestions. Nothing for a description not used before.
 * @param {import('./records.js').Book} book
 * @param {string} description
 * @param {string} kind
 * @returns {string[]}
 */
export function descriptionTags(book, description, kind) {
  return suggestionIndex(book).descriptions[kind]?.byKey.get(descriptionKey(description))?.tags ?? [];
}
