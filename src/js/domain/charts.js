import { normalizeTags, requireValid, tagKey, validId } from './records.js';

export const MAX_CHART_NAME = 40;

/** @typedef {{id: string, name: string, tags: string[]}} Chart */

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

  requireValid(tags.length > 0, 'Pick at least one tag.');

  return { id: value.id, name, tags };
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

/**
 * A period's posted money split by tag. Each expense counts once: with chart tags, toward the first of them
 * it carries (the chart's order, not the entry's); with none given, toward the entry's own first tag.
 * Expenses left over are Other, so the slices and Other add up to what was spent.
 * @param {{kind: string, amount: number, settledOn: string|null, tags?: string[]}[]} history Posted entries.
 * @param {string[]|null} tags The chart's tags in priority order, or null for every tag.
 * @param {{from: string, to: string}} range Inclusive calendar dates.
 * @returns {{spent: number, received: number, slices: {tag: string, amount: number}[], other: number}}
 */
export function spendingBreakdown(history, tags, range) {
  const slices = new Map((tags ?? []).map(tag => [tagKey(tag), { tag, amount: 0 }]));
  const order = tags && new Map(tags.map((tag, index) => [tagKey(tag), index]));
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
    const carried = entry.tags ?? [];
    const tag = order
      ? carried.filter(item => order.has(tagKey(item))).sort((a, b) => order.get(tagKey(a)) - order.get(tagKey(b)))[0]
      : carried[0];

    if (tag === undefined) {
      other += entry.amount;
      continue;
    }

    if (!slices.has(tagKey(tag))) slices.set(tagKey(tag), { tag, amount: 0 });

    slices.get(tagKey(tag)).amount += entry.amount;
  }

  return { spent, received, slices: [...slices.values()], other };
}
