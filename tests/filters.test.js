import assert from 'node:assert/strict';
import test from 'node:test';
import {
  filterDetails, filterKeys, filterLabels, isFiltering, isSimple, matchesFilter, renameInFilter, requiredKeys, settledKeys, UNTAGGED
} from '../src/js/domain/filters.js';
import { normalizeTags, tagKey } from '../src/js/domain/records.js';
import { filterSummary, tagChoices, tagRows, transactionListing } from '../src/js/state/view-state.js';

const records = [
  { id: 'home', tags: ['Food'] },
  { id: 'trip', tags: ['Food', 'Vacation'] },
  { id: 'hotel', tags: ['vacation', 'Hotel'] },
  { id: 'cash', tags: [] },
  { id: 'old' }
];
const ids = filter => records.filter(matchesFilter(filterDetails(filter))).map(record => record.id);

test('an empty filter, or none at all, keeps every record', () => {
  assert.deepEqual(ids({}), ['home', 'trip', 'hotel', 'cash', 'old']);
  assert.deepEqual(ids(null), ['home', 'trip', 'hotel', 'cash', 'old']);
  assert.deepEqual(records.filter(matchesFilter(undefined)).length, 5);
  assert.equal(isFiltering(filterDetails({})), false);
});

test('include-only keeps records with any included tag, or all of them', () => {
  assert.deepEqual(ids({ include: ['Food', 'Vacation'] }), ['home', 'trip', 'hotel']);
  assert.deepEqual(ids({ include: ['Food', 'Vacation'], match: 'all' }), ['trip']);
  assert.deepEqual(ids({ include: ['food'] }), ['home', 'trip']);
});

test('exclude-only drops any record carrying an excluded tag and keeps everything else', () => {
  assert.deepEqual(ids({ exclude: ['Vacation'] }), ['home', 'cash', 'old']);
  assert.deepEqual(ids({ exclude: ['Hotel', 'Food'] }), ['cash', 'old']);
});

test('include and exclude together: exclusion always vetoes, whatever the match', () => {
  // Food on a trip, and food at home.
  assert.deepEqual(ids({ include: ['Food'], exclude: ['Vacation'] }), ['home']);
  assert.deepEqual(ids({ include: ['Food', 'Vacation'], match: 'all', exclude: ['Hotel'] }), ['trip']);
  assert.deepEqual(ids({ include: ['Food', 'Hotel'], exclude: ['Vacation'] }), ['home']);
  // A tag in both lists can only ever veto, so it leaves include: the filter reads as what it does.
  assert.deepEqual(filterDetails({ include: ['Food', 'Vacation'], exclude: ['vacation'] }), { include: ['Food'], exclude: ['vacation'], match: 'any' });
  assert.deepEqual(ids({ include: ['Vacation'], exclude: ['vacation'] }), ['home', 'cash', 'old']);
});

test('untagged matches records with no tags, included or excluded', () => {
  assert.deepEqual(ids({ include: [UNTAGGED] }), ['cash', 'old']);
  assert.deepEqual(ids({ include: [UNTAGGED, 'Hotel'] }), ['hotel', 'cash', 'old']);
  assert.deepEqual(ids({ exclude: [UNTAGGED] }), ['home', 'trip', 'hotel']);
  // No record has no tags and a tag at once.
  assert.deepEqual(ids({ include: [UNTAGGED, 'Food'], match: 'all' }), []);
  assert.deepEqual(filterLabels(filterDetails({ include: [UNTAGGED], exclude: ['Work'] })), ['Untagged', 'Not #Work']);
});

test('tags match case-insensitively on both sides and are stored once, without the hash', () => {
  assert.deepEqual(filterDetails({ include: ['#Food', 'food', 'FOOD'], exclude: ['#work', UNTAGGED, UNTAGGED] }), { include: ['Food'], exclude: ['work', UNTAGGED], match: 'any' });
  assert.deepEqual([{ tags: ['CAR', 'Fuel'] }, { tags: ['car'] }].filter(matchesFilter(filterDetails({ include: ['Car', 'fuel'], match: 'all' }))), [{ tags: ['CAR', 'Fuel'] }]);
});

test('match is All only while it can differ from Any, and bad input is refused', () => {
  assert.equal(filterDetails({ include: ['Food'], match: 'all' }).match, 'any');
  assert.equal(filterDetails({ include: ['Food', 'Trip'], match: 'all' }).match, 'all');
  assert.throws(() => filterDetails({ include: ['Food'], match: 'some' }), /Invalid filters/);
  assert.throws(() => filterDetails([{ op: 'any', tags: ['Food'] }]), /Invalid filters/);
  assert.throws(() => filterDetails({ include: 'Food' }), /Invalid filters/);
  assert.throws(() => filterDetails('Food'), /Invalid filters/);
});

test('the simple list shows only filters it can: tags to include, any of them, nothing excluded', () => {
  assert.equal(isSimple(filterDetails({ include: ['Food', 'Trip'] })), true);
  assert.equal(isSimple(filterDetails({ include: ['Food'], match: 'all' })), true);
  assert.equal(isSimple(filterDetails({ include: ['Food', 'Trip'], match: 'all' })), false);
  assert.equal(isSimple(filterDetails({ exclude: ['Trip'] })), false);
});

test('a filter settles the tags it requires and excludes; an any-of list requires none of them', () => {
  assert.deepEqual([...requiredKeys(filterDetails({ include: ['Trip'] }))], ['trip']);
  assert.deepEqual([...requiredKeys(filterDetails({ include: ['Trip', 'Food'] }))], []);
  assert.deepEqual([...requiredKeys(filterDetails({ include: ['Trip', 'Food'], match: 'all' }))], ['trip', 'food']);
  assert.deepEqual([...settledKeys(filterDetails({ include: ['Trip', 'Food'], exclude: ['Work'] }))], ['work']);
  assert.deepEqual([...filterKeys(filterDetails({ include: ['Trip'], exclude: ['Work'] }))], ['trip', 'work']);
});

test('renaming a tag follows it into both lists; a merge never spells a tag twice or keeps it on both sides', () => {
  const swap = (from, to) => tags => normalizeTags(tags.map(tag => tagKey(tag) === tagKey(from) ? to : tag), { limit: Infinity });
  const filter = filterDetails({ include: ['Vacation', 'Trip', UNTAGGED], exclude: ['Work'], match: 'all' });

  assert.deepEqual(renameInFilter(filter, swap('Vacation', 'Holiday')), { include: ['Holiday', 'Trip', UNTAGGED], exclude: ['Work'], match: 'all' });
  assert.deepEqual(renameInFilter(filter, swap('Vacation', 'Trip')), { include: ['Trip', UNTAGGED], exclude: ['Work'], match: 'all' });
  // Merging an included tag into an excluded one: exclusion wins.
  assert.deepEqual(renameInFilter(filter, swap('Trip', 'Work')), { include: ['Vacation', UNTAGGED], exclude: ['Work'], match: 'all' });
});

test('labels name up to two tags, then the first and how many more, and each side counts once in the summary', () => {
  assert.deepEqual(filterLabels(filterDetails({ include: ['Car', 'EMI'] })), ['#Car or #EMI']);
  assert.deepEqual(filterLabels(filterDetails({ include: ['Car', 'EMI', 'Fuel'], match: 'all' })), ['#Car and 2 more']);
  assert.deepEqual(filterLabels(filterDetails({ exclude: ['Travel', 'Work'] })), ['Not #Travel, #Work']);
  assert.deepEqual(filterSummary({ filter: 'activity', kind: 'expense', periodLabel: '2026', filterLabels: filterLabels(filterDetails({ include: ['Dining'], exclude: ['Travel'] })) }),
    { count: 4, summary: 'Expenses · 2026 · #Dining · Not #Travel' });
});

test('chips and the Add tag menu read tags the same way, and the menu offers only free tags matching the search', () => {
  assert.deepEqual(tagRows(['Food', UNTAGGED]), [{ key: 'food', tag: 'Food', label: '#Food' }, { key: UNTAGGED, tag: UNTAGGED, label: 'Untagged' }]);
  assert.deepEqual(tagChoices(['Food', 'Fuel', 'Trip', UNTAGGED], new Set(['trip']), '').map(row => row.tag), ['Food', 'Fuel', UNTAGGED]);
  assert.deepEqual(tagChoices(['Food', 'Fuel', 'Trip', UNTAGGED], new Set(), '#F').map(row => row.tag), ['Food', 'Fuel']);
  assert.deepEqual(tagChoices(['Food', UNTAGGED], new Set(), 'untag').map(row => row.tag), [UNTAGGED]);
});

test('every view of Transactions applies the same filter', () => {
  const posted = (id, tags) => ({ id, kind: 'expense', amount: 10, settledOn: '2026-12-08', description: id, tags });
  const trip = posted('trip', ['Food', 'Vacation']);
  const home = posted('home', ['Food']);
  const book = { schedules: [{ id: 's', kind: 'expense', description: 'Hotel', tags: ['Vacation'], paused: false, endsOn: null, frequency: 'monthly', amount: 1 }] };
  const base = { today: '2026-12-08', search: '', kind: 'all', tagFilter: filterDetails({ include: ['food'], exclude: ['vacation'] }) };
  const listed = listing => listing.groups.flatMap(group => group.days.flatMap(day => day.rows.map(row => row.record.id)));

  assert.deepEqual(listed(transactionListing(book, { history: [trip, home], pending: [] }, { ...base, filter: 'activity' })), ['home']);
  assert.deepEqual(listed(transactionListing(book, { history: [], pending: [{ ...trip, status: 'pending', date: '2026-12-09' }] }, { ...base, filter: 'upcoming' })), []);
  assert.deepEqual(listed(transactionListing(book, { history: [], pending: [] }, { ...base, tagFilter: filterDetails({ exclude: ['vacation'] }), filter: 'recurring' })), []);
  assert.deepEqual(listed(transactionListing(book, { history: [trip, home], pending: [] }, { ...base, tagFilter: filterDetails({ include: ['food', 'vacation'], match: 'all' }), filter: 'activity' })), ['trip']);

  const none = transactionListing(book, { history: [trip], pending: [] }, { ...base, filter: 'activity' });

  assert.equal(none.empty.title, 'No matching transactions');
  assert.equal(none.empty.text, 'Try a different search or filter.');
  // An empty filter filters nothing, so the empty list reads as an empty book, not a miss.
  assert.equal(transactionListing(book, { history: [], pending: [] }, { ...base, tagFilter: filterDetails({}), filter: 'activity' }).empty.title !== 'No matching transactions', true);
});
