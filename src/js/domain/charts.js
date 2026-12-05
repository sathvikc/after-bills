import { normalizeTags, requireValid, tagKey, validId } from './records.js';

export const MAX_CHART_NAME = 40;

/**
 * What a chart does with spending outside its tags: 'other' sums it into one Other row; 'tags' gives each
 * remaining expense to its first tag A to Z (chartOrder), so the chart covers every tag with the listed ones first;
 * 'hide' leaves that spending out of the donut and the percentages, which cover only the chart's tags.
 * @typedef {{id: string, name: string, tags: string[], rest: 'other'|'tags'|'hide'}} Chart
 */

/** The chart every new ledger starts with. Its fixed ID keeps backups from two devices from doubling it. */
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

  return { id: value.id, name, tags, rest };
}

/**
 * Charts as stored before 0.36, brought up to date. Ledgers without charts start with All tags; charts saved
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
 * @param {import('./records.js').Ledger} ledger
 * @param {any} input
 * @returns {import('./records.js').Ledger}
 */
export function saveChart(ledger, input) {
  const chart = chartDetails(input);
  const charts = ledger.charts ?? [];

  return {
    ...ledger,
    charts: charts.some(item => item.id === chart.id)
      ? charts.map(item => item.id === chart.id ? chart : item)
      : [...charts, chart]
  };
}

/**
 * @param {import('./records.js').Ledger} ledger
 * @param {string} id
 * @returns {import('./records.js').Ledger}
 */
export function deleteChart(ledger, id) {
  const charts = ledger.charts ?? [];

  requireValid(charts.some(chart => chart.id === id), 'This chart was already deleted.');

  return { ...ledger, charts: charts.filter(chart => chart.id !== id) };
}

/** Tags not listed on a chart that shows every tag follow the listed ones in this name order. */
const byName = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }) || a.localeCompare(b);

/**
 * The order a chart counts in: its listed tags, then, when it shows every tag, the rest of the ledger's tags A to Z.
 * The editor shows this order, so what you see is what decides each expense.
 * @param {{tags: string[], rest: string}} chart
 * @param {string[]} allTags Every tag in the ledger.
 * @returns {string[]}
 */
export function chartOrder({ tags, rest }, allTags) {
  if (rest !== 'tags') return [...tags];

  const listed = new Set(tags.map(tagKey));

  return [...tags, ...allTags.filter(tag => !listed.has(tagKey(tag))).sort(byName)];
}

/**
 * The tag an expense counts toward on a chart: whichever of its tags comes first in the chart's order
 * (chartOrder), never the order the entry was tagged in. Undefined means it falls outside the chart's tags.
 * @param {{tags?: string[]}} entry
 * @param {{tags: string[], rest: string}} chart
 * @returns {string|undefined}
 */
export function countedTag(entry, { tags, rest }) {
  const carried = entry.tags ?? [];
  const keys = tags.map(tagKey);
  const listed = carried.filter(item => keys.includes(tagKey(item))).sort((a, b) => keys.indexOf(tagKey(a)) - keys.indexOf(tagKey(b)))[0];

  return listed ?? (rest === 'tags' ? [...carried].sort(byName)[0] : undefined);
}

/**
 * A period's posted money split by tag. Each expense counts once, toward the first of the chart's tags it
 * carries (the chart's order, not the entry's). With rest 'tags', an expense carrying none of them counts
 * toward its first tag A to Z. What is left is Other, so the slices and Other add up to what was spent.
 * @param {{kind: string, amount: number, settledOn: string|null, tags?: string[]}[]} history Posted entries.
 * @param {{tags: string[], rest: string}} chart
 * @param {{from: string, to: string}} range Inclusive calendar dates.
 * @returns {{spent: number, received: number, slices: {tag: string, amount: number}[], other: number}}
 */
export function spendingBreakdown(history, chart, range) {
  const slices = new Map(chart.tags.map(tag => [tagKey(tag), { tag, amount: 0 }]));
  let spent = 0;
  let received = 0;
  let other = 0;

  for (const entry of history) {
    if (!entry.settledOn || entry.settledOn < range.from || entry.settledOn > range.to) continue;

    if (entry.kind === 'income') {
      received += entry.amount;
      continue;
    }

    spent += entry.amount;
    const tag = countedTag(entry, chart);

    if (tag === undefined) {
      other += entry.amount;
      continue;
    }

    if (!slices.has(tagKey(tag))) slices.set(tagKey(tag), { tag, amount: 0 });

    slices.get(tagKey(tag)).amount += entry.amount;
  }

  return { spent, received, slices: [...slices.values()], other };
}
