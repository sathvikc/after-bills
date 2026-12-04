import { normalizeTags, requireValid, tagKey, validId } from './records.js';

/** A chart shows at most this many tags; the categorical palette has one color per slot. */
export const MAX_CHART_TAGS = 8;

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
  const tags = normalizeTags(value.tags);

  requireValid(tags.length > 0 && tags.length <= MAX_CHART_TAGS, `Pick between 1 and ${MAX_CHART_TAGS} tags.`);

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
 * A month's posted money split by the chart's tags. Each expense counts once, toward the first chart
 * tag it carries (the chart's order, not the entry's); expenses with none of them are Other.
 * @param {{kind: string, amount: number, settledOn: string|null, tags?: string[]}[]} history Posted entries.
 * @param {string[]} tags The chart's tags in priority order.
 * @param {string} month "YYYY-MM".
 * @returns {{spent: number, received: number, slices: {tag: string, amount: number}[], other: number}}
 */
export function spendingBreakdown(history, tags, month) {
  const amounts = tags.map(() => 0);
  const slot = new Map(tags.map((tag, index) => [tagKey(tag), index]));
  let spent = 0;
  let received = 0;
  let other = 0;

  for (const entry of history) {
    if (!entry.settledOn?.startsWith(month)) continue;

    if (entry.kind === 'income') {
      received += entry.amount;
      continue;
    }

    spent += entry.amount;
    const index = Math.min(...(entry.tags ?? []).map(tag => slot.get(tagKey(tag)) ?? Infinity));

    if (Number.isFinite(index)) amounts[index] += entry.amount;
    else other += entry.amount;
  }

  return { spent, received, slices: tags.map((tag, index) => ({ tag, amount: amounts[index] })), other };
}
