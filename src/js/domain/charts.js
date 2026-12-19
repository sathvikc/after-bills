import { bookTags, normalizeTags, requireValid, tagKey, validId } from './records.js';

export const MAX_CHART_NAME = 40;

/**
 * What a chart does with spending outside its tags: 'other' sums it into one Other row; 'tags' gives each
 * remaining expense to its highest tag in chartOrder (listed tags, then the rest in usualTagOrder);
 * 'hide' leaves that spending out of the donut and the percentages, which cover only the chart's tags.
 * @typedef {{id: string, name: string, tags: string[], rest: 'other'|'tags'|'hide'}} Chart
 */

/** The chart every new book starts with. Its fixed ID keeps backups from two devices from doubling it. */
export const ALL_TAGS_CHART = Object.freeze({ id: 'all-tags', name: 'All tags', tags: Object.freeze([]), rest: 'tags' });

/**
 * Validate a chart and keep only its supported fields. Tag order is the chart's priority order.
 * @param {any} value
 * @returns {Chart}
 */
export function chartDetails(value) {
  requireValid(value && validId(value.id), 'Invalid chart identifier.');
  const name = typeof value.name === 'string' ? value.name.trim().replace(/\s+/g, ' ') : '';

  requireValid(name && name.length <= MAX_CHART_NAME, `Name the chart in ${MAX_CHART_NAME} characters or fewer.`);
  const tags = normalizeTags(value.tags, { limit: Infinity });
  // Charts saved before the choice existed sum the rest into Other.
  const rest = value.rest === 'tags' || value.rest === 'hide' ? value.rest : 'other';

  requireValid(tags.length > 0 || rest === 'tags', 'Pick at least one tag, or show every tag.');
  // A chart showing every tag can hide some: they get no row, and their expenses count toward their next tag.
  const listed = new Set(tags.map(tagKey));
  const hidden = rest === 'tags' ? normalizeTags(value.hidden ?? [], { limit: Infinity }).filter(tag => !listed.has(tagKey(tag))) : [];

  return hidden.length ? { id: value.id, name, tags, rest, hidden } : { id: value.id, name, tags, rest };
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
  const chart = chartDetails(input);
  const charts = book.charts ?? [];

  return {
    ...book,
    charts: charts.some(item => item.id === chart.id)
      ? charts.map(item => item.id === chart.id ? chart : item)
      : [...charts, chart]
  };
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
 * The order a chart counts in: its listed tags, then, when it shows every tag, the rest of the book's tags in
 * the order given (usualTagOrder), leaving out hidden tags. The chart editor shows exactly this order.
 * @param {{tags: string[], rest: string, hidden?: string[]}} chart
 * @param {string[]} allTags Every tag in the book, in usualTagOrder.
 * @returns {string[]}
 */
export function chartOrder({ tags, rest, hidden = [] }, allTags) {
  if (rest !== 'tags') return [...tags];

  const skipped = new Set([...tags, ...hidden].map(tagKey));

  return [...tags, ...allTags.filter(tag => !skipped.has(tagKey(tag)))];
}

/**
 * A function giving the tag each expense counts toward on a chart: whichever of its tags comes first in the
 * chart's order (chartOrder), never the order the transaction was tagged in. Undefined means it falls outside the chart.
 * @param {{tags: string[], rest: string}} chart
 * @param {string[]} [allTags] Every tag in the book in usualTagOrder; needed when the chart shows every tag.
 * @returns {(transaction: {tags?: string[]}) => string|undefined}
 */
export function chartCounter(chart, allTags = []) {
  const rank = new Map(chartOrder(chart, allTags).map((tag, index) => [tagKey(tag), index]));
  const hidden = new Set((chart.hidden ?? []).map(tagKey));
  // A tag missing from allTags still gets a row on an every-tag chart, after all the known ones, unless it is hidden.
  const place = tag => rank.get(tagKey(tag)) ?? (chart.rest === 'tags' && !hidden.has(tagKey(tag)) ? rank.size : undefined);

  return transaction => (transaction.tags ?? []).filter(tag => place(tag) !== undefined).sort((a, b) => place(a) - place(b))[0];
}

/**
 * A function giving the chart row each expense counts toward: `t:` and the tag's key for a tag row, `untagged` on an
 * every-tag chart for an expense with no tags, and `other` for the rest. Each expense lands in exactly one row, so the
 * expenses of a row add up to the amount the chart shows for it.
 * @param {{tags: string[], rest: string, hidden?: string[]}} chart
 * @param {string[]} [allTags] Every tag in the book in usualTagOrder; needed when the chart shows every tag.
 * @returns {(transaction: {tags?: string[]}) => string}
 */
export function chartRowKey(chart, allTags = []) {
  const countedTag = chartCounter(chart, allTags);

  return transaction => {
    const tag = countedTag(transaction);

    if (tag !== undefined) return `t:${tagKey(tag)}`;

    return chart.rest === 'tags' && !transaction.tags?.length ? 'untagged' : 'other';
  };
}

/**
 * A period's posted money split by tag. Each expense counts once, toward the first of the chart's tags it
 * carries (the chart's order, not the transaction's). With rest 'tags', an expense carrying none of them counts
 * toward its highest tag in chartOrder. On such a chart an expense with no tags is Untagged; everything else left
 * over is Other (on an every-tag chart, expenses whose only tags are hidden). Slices, Untagged and Other add up to
 * what was spent. Charts of picked tags count untagged expenses in Other.
 * @param {{kind: string, amount: number, settledOn: string|null, tags?: string[]}[]} history Posted transactions.
 * @param {{tags: string[], rest: string}} chart
 * @param {{from: string, to: string}} range Inclusive calendar dates.
 * @param {string[]} [allTags] Every tag in the book in usualTagOrder; needed when the chart shows every tag.
 * @returns {{spent: number, received: number, slices: {tag: string, amount: number}[], untagged: number, other: number}}
 */
export function spendingBreakdown(history, chart, range, allTags = []) {
  const slices = new Map(chart.tags.map(tag => [tagKey(tag), { tag, amount: 0 }]));
  const countedTag = chartCounter(chart, allTags);
  const rowOf = chartRowKey(chart, allTags);
  let spent = 0;
  let received = 0;
  let untagged = 0;
  let other = 0;

  for (const transaction of history) {
    if (!transaction.settledOn || transaction.settledOn < range.from || transaction.settledOn > range.to) continue;

    if (transaction.kind === 'income') {
      received += transaction.amount;
      continue;
    }

    spent += transaction.amount;
    const row = rowOf(transaction);

    if (row === 'untagged') {
      untagged += transaction.amount;
      continue;
    }

    if (row === 'other') {
      other += transaction.amount;
      continue;
    }

    const tag = countedTag(transaction);

    if (!slices.has(tagKey(tag))) slices.set(tagKey(tag), { tag, amount: 0 });

    slices.get(tagKey(tag)).amount += transaction.amount;
  }

  return { spent, received, slices: [...slices.values()], untagged, other };
}
