import { normalizeTags, requireValid, tagKey } from './records.js';

/**
 * A tag filter: a record passes when it carries none of the `exclude` tags and, when `include` lists any,
 * at least one of them ('any') or every one of them ('all'). Exclusions always win, and an empty filter keeps
 * everything. Charts and Transactions share this one model and this one evaluator.
 * @typedef {{include: string[], exclude: string[], match: 'any'|'all'}} TagFilter
 */

/** The tag value standing for "has no tags". Tags never start with "#", so it cannot clash with one. */
export const UNTAGGED = '#untagged';

/** The filter that keeps everything. */
export const NO_FILTER = Object.freeze({ include: Object.freeze([]), exclude: Object.freeze([]), match: 'any' });

/** Tags spelled once each, case-insensitively, with UNTAGGED kept last when present. */
function cleanTags(value) {
  requireValid(Array.isArray(value), 'Invalid filters.');

  const tags = normalizeTags(value.filter(tag => tag !== UNTAGGED), { limit: Infinity });

  return value.includes(UNTAGGED) ? [...tags, UNTAGGED] : tags;
}

/**
 * Validate a filter. Nothing (a chart or a book saved before filters existed) is the empty filter. A tag both
 * included and excluded could only ever be vetoed, so it leaves `include`; the app never offers a tag twice, so this
 * happens only when a rename merges two tags. `match` is 'all' only when it can differ from 'any'.
 * @param {any} value
 * @returns {TagFilter}
 */
export function filterDetails(value) {
  if (value === undefined || value === null) return { include: [], exclude: [], match: 'any' };

  requireValid(typeof value === 'object' && !Array.isArray(value), 'Invalid filters.');
  requireValid(value.match === undefined || value.match === 'any' || value.match === 'all', 'Invalid filters.');

  const exclude = cleanTags(value.exclude ?? []);
  const vetoed = new Set(exclude.map(tagKey));
  const include = cleanTags(value.include ?? []).filter(tag => !vetoed.has(tagKey(tag)));

  return { include, exclude, match: value.match === 'all' && include.length > 1 ? 'all' : 'any' };
}

/**
 * Whether a filter leaves anything out.
 * @param {TagFilter|undefined} filter
 * @returns {boolean}
 */
export function isFiltering(filter) {
  return Boolean(filter && (filter.include.length || filter.exclude.length));
}

/**
 * Whether the simple tag list can show a filter: tags to include, any of them, and nothing excluded.
 * @param {TagFilter} filter
 * @returns {boolean}
 */
export function isSimple(filter) {
  return !filter.exclude.length && (filter.match === 'any' || filter.include.length < 2);
}

/**
 * A function telling whether a record passes a filter, matching tags by their case-insensitive keys. UNTAGGED
 * stands for a record without tags. Exclusions veto first; an empty `include` then keeps everything.
 * @param {TagFilter|undefined} filter
 * @returns {(record: {tags?: string[]}) => boolean}
 */
export function matchesFilter(filter) {
  if (!isFiltering(filter)) return () => true;

  const include = filter.include.map(tagKey);
  const exclude = filter.exclude.map(tagKey);
  const all = filter.match === 'all';

  return record => {
    const keys = new Set((record.tags ?? []).map(tagKey));
    const carries = key => key === UNTAGGED ? !keys.size : keys.has(key);

    if (exclude.some(carries)) return false;

    if (!include.length) return true;

    return all ? include.every(carries) : include.some(carries);
  };
}

/**
 * The tag keys every record a filter keeps must carry: all included tags with 'all', or the only one.
 * @param {TagFilter|undefined} filter
 * @returns {Set<string>}
 */
export function requiredKeys(filter) {
  if (!filter || !(filter.match === 'all' || filter.include.length === 1)) return new Set();

  return new Set(filter.include.map(tagKey));
}

/**
 * The tag keys a filter settles for every record it keeps: the required ones and the excluded ones. A chart
 * gives these no row, since they would hold everything or nothing.
 * @param {TagFilter|undefined} filter
 * @returns {Set<string>}
 */
export function settledKeys(filter) {
  return new Set([...requiredKeys(filter), ...(filter?.exclude ?? []).map(tagKey)]);
}

/**
 * Every tag key a filter names, so a tag is never offered twice.
 * @param {TagFilter} filter
 * @returns {Set<string>}
 */
export function filterKeys(filter) {
  return new Set([...filter.include, ...filter.exclude].map(tagKey));
}

/**
 * A filter with tags renamed in both lists, validated again: a merge can spell a tag twice or put it in both.
 * @param {TagFilter} filter
 * @param {(tags: string[]) => string[]} swap Renames tags in a list, as renameTag does.
 * @returns {TagFilter}
 */
export function renameInFilter(filter, swap) {
  const renamed = tags => {
    const swapped = swap(tags.filter(tag => tag !== UNTAGGED));

    return tags.includes(UNTAGGED) ? [...swapped, UNTAGGED] : swapped;
  };

  return filterDetails({ include: renamed(filter.include), exclude: renamed(filter.exclude), match: filter.match });
}

/**
 * A tag as a person reads it: "#Food", or "Untagged".
 * @param {string} tag
 * @returns {string}
 */
export function tagLabel(tag) {
  return tag === UNTAGGED ? 'Untagged' : `#${tag}`;
}

/** Up to two names joined, or the first and how many more. */
function nameList(tags, joiner) {
  const names = tags.map(tagLabel);

  return names.length > 2 ? `${names[0]}${joiner}${names.length - 1} more` : names.join(joiner);
}

/**
 * Short text for each side of a filter, e.g. ["#Food or #Dining", "Not #Travel"]: the included tags, then the
 * excluded ones. Each is one choice in a filter summary.
 * @param {TagFilter} filter
 * @returns {string[]}
 */
export function filterLabels(filter) {
  return [
    filter.include.length ? nameList(filter.include, filter.match === 'all' ? ' and ' : ' or ') : '',
    filter.exclude.length ? `Not ${nameList(filter.exclude, ', ')}` : ''
  ].filter(Boolean);
}
