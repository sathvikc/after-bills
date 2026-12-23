import { filterDetails, isFiltering, matchesFilter, requiredKeys, settledKeys } from './filters.js';
import { bookTags, MAX_TAG_LENGTH, normalizeTags, requireValid, tagKey, validId } from './records.js';

export const MAX_CHART_NAME = 40;

/**
 * What a chart does with spending outside its tags: 'other' sums it into one Other row; 'tags' gives each
 * remaining expense to its highest tag in chartOrder (listed tags, then the rest in usualTagOrder);
 * 'hide' leaves that spending out of the donut and the percentages, which cover only the chart's tags.
 * A chart's `filter` (the same tag filter Transactions uses) decides which expenses it looks at before any of
 * that; `tags`, `rest` and `hidden` only group what it keeps. Tags the filter requires or excludes keep their place
 * in `tags` but get no row while it does. An expense carrying several of the chart's tags always counts toward the
 * highest of them, so each expense lands in one row and the rows add up.
 * @typedef {{id: string, name: string, tags: string[], rest: 'other'|'tags'|'hide', hidden?: string[],
 *   filter?: import('./filters.js').TagFilter, displayOrder?: string[]}} Chart
 */

/** The chart every new book starts with. Its fixed ID keeps backups from two devices from doubling it. */
export const ALL_TAGS_CHART = Object.freeze({ id: 'all-tags', name: 'All tags', tags: Object.freeze([]), rest: 'tags' });

/** Normalize an optional list of display row keys. These keys never determine allocation. */
export function displayOrderDetails(value = []) {
  requireValid(Array.isArray(value) && value.every(key => typeof key === 'string'), 'Invalid chart display order.');

  return [...new Set(value.map(key => {
    if (key === 'other' || key === 'untagged') return key;

    requireValid(key.startsWith('t:'), 'Invalid chart display row.');
    const tag = key.slice(2);
    requireValid(tag && tag.length <= MAX_TAG_LENGTH * 3 && tag.trim() === tag, 'Invalid chart display row.');

    return `t:${tagKey(tag)}`;
  }))];
}

/** Reorder display rows only. Unlisted/new rows follow the original amount ordering. */
export function orderDisplayRows(rows, chart) {
  const rank = new Map((chart?.displayOrder ?? []).map((key, index) => [key, index]));

  return [...rows].sort((a, b) => (rank.get(a.key) ?? rank.size) - (rank.get(b.key) ?? rank.size));
}

/**
 * Validate a chart and keep only its supported fields. Tag order is the chart's priority order.
 * @param {any} value
 * @returns {Chart}
 */
export function chartDetails(value) {
  requireValid(value && validId(value.id), 'Invalid chart identifier.');
  const name = typeof value.name === 'string' ? value.name.trim().replace(/\s+/g, ' ') : '';

  requireValid(name && name.length <= MAX_CHART_NAME, `Name the chart in ${MAX_CHART_NAME} characters or fewer.`);
  const filter = filterDetails(value.filter);
  const tags = normalizeTags(value.tags, { limit: Infinity });
  // Charts saved before the choice existed sum the rest into Other.
  const rest = value.rest === 'tags' || value.rest === 'hide' ? value.rest : 'other';
  const settled = settledKeys(filter);

  requireValid(tags.length > 0 || rest === 'tags', 'Pick at least one tag, or show every tag.');
  // A tag the filter requires or excludes gets no row, so a chart of picked tags needs one the filter leaves open.
  requireValid(rest === 'tags' || tags.some(tag => !settled.has(tagKey(tag))), 'Pick at least one tag the advanced filters do not require or exclude.');
  // A chart showing every tag can hide some: they get no row, and their expenses count toward their next tag.
  const listed = new Set(tags.map(tagKey));
  const hidden = rest === 'tags' ? normalizeTags(value.hidden ?? [], { limit: Infinity }).filter(tag => !listed.has(tagKey(tag))) : [];
  const chart = { id: value.id, name, tags, rest };

  // Optional fields are stored only when set, so charts without them read and export as they always did.
  if (hidden.length) chart.hidden = hidden;
  if (isFiltering(filter)) chart.filter = filter;
  const displayOrder = displayOrderDetails(value.displayOrder);
  if (displayOrder.length) chart.displayOrder = displayOrder;

  return chart;
}

/**
 * Charts as stored before 0.36, brought up to date. Books without charts start with All tags; charts saved
 * without a rest choice sum the rest into Other and get All tags put first once. Current charts are returned as is.
 * @param {Chart[]|undefined} charts
 * @returns {Chart[]}
 */
export function upgradeCharts(charts) {
  if (!charts) return [{ ...ALL_TAGS_CHART, tags: [] }];

  if (charts.every(chart => chart.rest)) return charts;

  const upgraded = charts.map(chart => ({ ...chart, rest: chart.rest ?? 'other' }));

  return upgraded.some(chart => chart.id === ALL_TAGS_CHART.id) ? upgraded : [{ ...ALL_TAGS_CHART, tags: [] }, ...upgraded];
}

/**
 * Add a chart or replace the one with the same ID, keeping its place in the list.
 * @param {import('./records.js').Book} book
 * @param {any} input
 * @returns {import('./records.js').Book}
 */
export function saveChart(book, input) {
  const charts = book.charts ?? [];
  const existing = charts.find(item => item.id === input?.id);
  // An editor saving allocation settings must not overwrite a separately changed display preference.
  const chart = chartDetails({ ...input, displayOrder: input.displayOrder ?? existing?.displayOrder });

  return {
    ...book,
    charts: charts.some(item => item.id === chart.id)
      ? charts.map(item => item.id === chart.id ? chart : item)
      : [...charts, chart]
  };
}

/**
 * Reorder chart tabs without modifying their contents. Refuse stale or incomplete orders rather than
 * silently losing a concurrently added chart or undoing another device's order.
 * @param {import('./records.js').Book} book
 * @param {string[]} ids
 * @param {string[]} expected The chart IDs and order when the sheet opened.
 */
export function reorderCharts(book, ids, expected) {
  const charts = book.charts ?? [];
  const current = charts.map(chart => chart.id);

  requireValid(expected.length === current.length && expected.every((id, index) => id === current[index]),
    'The charts changed. Reopen the order sheet and try again.');

  const byId = new Map(charts.map(chart => [chart.id, chart]));

  requireValid(ids.length === current.length && new Set(ids).size === current.length && ids.every(id => byId.has(id)),
    'Keep every chart in the order.');

  return { ...book, charts: ids.map(id => byId.get(id)) };
}

/** Update a chart's visible ordering, retaining slots for rows absent from this period. */
export function reorderChartDisplay(book, { id, keys, expected, revision }) {
  requireValid(book.revision === revision, 'The chart changed. Try reordering again.');
  const chart = (book.charts ?? []).find(item => item.id === id);
  requireValid(chart, 'This chart was already deleted.');
  const visible = new Set(expected);

  requireValid(expected.length >= 2 && visible.size === expected.length && keys.length === expected.length &&
    new Set(keys).size === keys.length && keys.every(key => visible.has(key)), 'Keep every displayed row in the order.');
  requireValid(displayOrderDetails(expected).every((key, index) => key === expected[index]), 'Invalid chart display row.');
  const existing = [...new Set([...(chart.displayOrder ?? []), ...expected])];
  let at = 0;
  const displayOrder = existing.map(key => visible.has(key) ? keys[at++] : key);

  return { ...book, charts: book.charts.map(item => item.id === id ? chartDetails({ ...item, displayOrder }) : item) };
}

/**
 * @param {import('./records.js').Book} book
 * @param {string} id
 * @returns {import('./records.js').Book}
 */
export function deleteChart(book, id) {
  const charts = book.charts ?? [];

  requireValid(charts.some(chart => chart.id === id), 'This chart was already deleted.');

  return { ...book, charts: charts.filter(chart => chart.id !== id) };
}

/**
 * The tags used on expenses, most used first. Charts count only spending, so an income-only tag never gets a row.
 * @param {{transactions: {kind: string, tags?: string[]}[], schedules: {kind: string, tags?: string[]}[]}} book
 * @returns {string[]}
 */
export function spendingTags(book) {
  const spending = records => records.filter(record => record.kind === 'expense');

  return bookTags({ transactions: spending(book.transactions), schedules: spending(book.schedules) });
}

/**
 * The order tags count in when you have not set one: for each pair of tags, the one you usually type first on
 * transactions that carry both goes higher. Transactions with only one of the two say nothing about that pair. Pairs that
 * never meet, ties and loops fall back to how many transactions use each tag. Only expenses take part.
 * @param {{transactions: {kind: string, tags?: string[]}[], schedules: {kind: string, tags?: string[]}[]}} book
 * @returns {string[]}
 */
export function usualTagOrder(book) {
  const tags = spendingTags(book);
  const index = new Map(tags.map((tag, at) => [tagKey(tag), at]));
  // votes[a][b] > 0: a is typed before b more often than after it.
  const votes = tags.map(() => new Int32Array(tags.length));

  for (const record of [...book.transactions, ...book.schedules].filter(item => item.kind === 'expense')) {
    const order = [...new Set((record.tags ?? []).map(tag => index.get(tagKey(tag))))];

    for (let i = 0; i < order.length; i++) {
      for (let j = i + 1; j < order.length; j++) {
        votes[order[i]][order[j]]++;
        votes[order[j]][order[i]]--;
      }
    }
  }

  // Each pair keeps its usual order: take the most used tag that no remaining tag usually comes before. Only when
  // the pairs loop (A before B before C before A) is a pair broken, at the tag winning most pairs still left.
  const left = tags.map((_, at) => at);
  const result = [];

  while (left.length) {
    const free = left.find(at => left.every(other => votes[other][at] <= 0));
    const score = at => left.reduce((total, other) => total + Math.sign(votes[at][other]), 0);
    const next = free ?? left.reduce((top, at) => score(at) > score(top) ? at : top);

    result.push(tags[next]);
    left.splice(left.indexOf(next), 1);
  }

  return result;
}

/**
 * The tag keys a chart's filter settles (requires or excludes), which never get a row.
 * @param {{filter?: import('./filters.js').TagFilter}} chart
 * @returns {Set<string>}
 */
export function scopeKeys(chart) {
  return settledKeys(chart.filter);
}

/**
 * A function telling whether a chart looks at a transaction at all: it passes the chart's filter. A chart
 * without one looks at everything.
 * @param {{filter?: import('./filters.js').TagFilter}} chart
 * @returns {(transaction: {tags?: string[]}) => boolean}
 */
export function chartScope(chart) {
  return matchesFilter(chart.filter);
}

/**
 * The order a chart counts in: its listed tags, then, when it shows every tag, the rest of the book's tags in
 * the order given (usualTagOrder), leaving out hidden tags. Tags the chart's filter settles are never in it. The chart editor shows
 * exactly this order.
 * @param {{tags: string[], rest: string, hidden?: string[], filter?: import('./filters.js').TagFilter}} chart
 * @param {string[]} allTags Every tag in the book, in usualTagOrder.
 * @returns {string[]}
 */
export function chartOrder(chart, allTags) {
  const scoped = scopeKeys(chart);
  const tags = chart.tags.filter(tag => !scoped.has(tagKey(tag)));

  if (chart.rest !== 'tags') return tags;

  const skipped = new Set([...tags, ...(chart.hidden ?? [])].map(tagKey));

  return [...tags, ...allTags.filter(tag => !skipped.has(tagKey(tag)) && !scoped.has(tagKey(tag)))];
}

/**
 * A function giving the tags of an expense that a chart counts, highest in the chart's order (chartOrder) first,
 * never in the order the transaction was tagged in.
 * @param {{tags: string[], rest: string, hidden?: string[], filter?: import('./filters.js').TagFilter}} chart
 * @param {string[]} allTags
 * @returns {(transaction: {tags?: string[]}) => string[]}
 */
function chartTags(chart, allTags) {
  const rank = new Map(chartOrder(chart, allTags).map((tag, index) => [tagKey(tag), index]));
  const skipped = new Set([...(chart.hidden ?? []).map(tagKey), ...scopeKeys(chart)]);
  // A tag missing from allTags still gets a row on an every-tag chart, after all the known ones, unless it is hidden.
  const place = tag => rank.get(tagKey(tag)) ?? (chart.rest === 'tags' && !skipped.has(tagKey(tag)) ? rank.size : undefined);

  return transaction => (transaction.tags ?? []).filter(tag => place(tag) !== undefined).sort((a, b) => place(a) - place(b));
}

/**
 * A function giving the tag each expense counts toward on a chart: whichever of its tags comes first in the
 * chart's order (chartOrder), never the order the transaction was tagged in. Undefined means it falls outside the chart.
 * @param {{tags: string[], rest: string, hidden?: string[], filter?: import('./filters.js').TagFilter}} chart
 * @param {string[]} [allTags] Every tag in the book in usualTagOrder; needed when the chart shows every tag.
 * @returns {(transaction: {tags?: string[]}) => string|undefined}
 */
export function chartCounter(chart, allTags = []) {
  const tagsOf = chartTags(chart, allTags);

  return transaction => tagsOf(transaction)[0];
}

/**
 * A function giving the chart row each expense counts toward: `t:` and the tag's key for a tag row, `untagged` on an every-tag
 * chart for an expense with no tags besides the required ones, `other` for the rest, and `outside` for an
 * expense outside the chart's scope. Each expense lands in exactly one row, so the expenses of a row add up to
 * the amount the chart shows for it.
 * @param {{tags: string[], rest: string, hidden?: string[], filter?: import('./filters.js').TagFilter}} chart
 * @param {string[]} [allTags] Every tag in the book in usualTagOrder; needed when the chart shows every tag.
 * @returns {(transaction: {tags?: string[]}) => string}
 */
export function chartRowKey(chart, allTags = []) {
  const tagsOf = chartTags(chart, allTags);
  const fits = chartScope(chart);
  const required = requiredKeys(chart.filter);

  return transaction => {
    if (!fits(transaction)) return 'outside';

    const counted = tagsOf(transaction);

    if (counted.length) return `t:${tagKey(counted[0])}`;

    const bare = (transaction.tags ?? []).every(tag => required.has(tagKey(tag)));

    return chart.rest === 'tags' && bare ? 'untagged' : 'other';
  };
}

/**
 * A function telling whether a chart's total counts an expense: it is in the chart's scope and, when the chart
 * hides the rest, on one of its rows. Income never counts. This is what the chart's list of transactions shows.
 * @param {{tags: string[], rest: string, hidden?: string[], filter?: import('./filters.js').TagFilter}} chart
 * @param {string[]} [allTags]
 * @returns {(transaction: {kind: string, tags?: string[]}) => boolean}
 */
export function chartCounts(chart, allTags = []) {
  const rowOf = chartRowKey(chart, allTags);

  return transaction => {
    if (transaction.kind !== 'expense') return false;

    const row = rowOf(transaction);

    return row !== 'outside' && !(chart.rest === 'hide' && row === 'other');
  };
}

/**
 * A period's posted money split by tag. Expenses outside the chart's scope count only in `spent` and `outside`.
 * Each other expense counts once, toward the first of the chart's tags it carries (the chart's order, not the
 * transaction's). With rest 'tags', an
 * expense carrying none of the listed tags counts toward its highest tag in chartOrder. On such a chart an expense
 * with no tags besides the required ones is Untagged; everything else left over is Other (on an every-tag chart,
 * expenses whose only tags are hidden). Slices, Untagged, Other and outside add up to what was spent.
 * Charts of picked tags count untagged expenses in Other.
 * @param {{kind: string, amount: number, settledOn: string|null, tags?: string[]}[]} history Posted transactions.
 * @param {{tags: string[], rest: string, hidden?: string[], filter?: import('./filters.js').TagFilter}} chart
 * @param {{from: string, to: string}} range Inclusive calendar dates.
 * @param {string[]} [allTags] Every tag in the book in usualTagOrder; needed when the chart shows every tag.
 * @returns {{spent: number, received: number, slices: {tag: string, amount: number}[], untagged: number,
 *   other: number, outside: number}}
 */
export function spendingBreakdown(history, chart, range, allTags = []) {
  const scoped = scopeKeys(chart);
  const slices = new Map(chart.tags.filter(tag => !scoped.has(tagKey(tag))).map(tag => [tagKey(tag), { tag, amount: 0 }]));
  const countedTag = chartCounter(chart, allTags);
  const rowOf = chartRowKey(chart, allTags);
  const totals = { spent: 0, received: 0, untagged: 0, other: 0, outside: 0 };

  for (const transaction of history) {
    if (!transaction.settledOn || transaction.settledOn < range.from || transaction.settledOn > range.to) continue;

    if (transaction.kind === 'income') {
      totals.received += transaction.amount;
      continue;
    }

    totals.spent += transaction.amount;
    const row = rowOf(transaction);

    if (!row.startsWith('t:')) {
      totals[row] += transaction.amount;
      continue;
    }

    const tag = countedTag(transaction);

    if (!slices.has(tagKey(tag))) slices.set(tagKey(tag), { tag, amount: 0 });

    slices.get(tagKey(tag)).amount += transaction.amount;
  }

  const { spent, received, untagged, other, outside } = totals;

  return { spent, received, slices: [...slices.values()], untagged, other, outside };
}
