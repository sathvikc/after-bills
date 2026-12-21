// Writes a demo book as an After Bills backup: about 18 months of income and spending with varied tag
// combinations, upcoming bills and a few charts. Import it from Settings to try the app with realistic data.
// Usage: npm run demo -- [out.json]   (prints the JSON when no path is given)
import { writeFile } from 'node:fs/promises';
import { exportBackup } from '../src/js/domain/backup.js';
import { saveChart } from '../src/js/domain/charts.js';
import { localToday } from '../src/js/domain/dates.js';
import { changeSettings, saveTransaction } from '../src/js/domain/book.js';
import { emptyBook } from '../src/js/domain/records.js';
import { changeSchedule } from '../src/js/domain/recurrence.js';

const MONTHS = 18;
const today = process.env.DEMO_TODAY ?? localToday();

// A fixed seed keeps the file the same for the same day, so importing it again changes nothing.
let seed = 20261204;

function random() {
  seed = (seed * 1664525 + 1013904223) % 2 ** 32;

  return seed / 2 ** 32;
}

const pick = items => items[Math.floor(random() * items.length)];
const between = (low, high) => Math.round(low + random() * (high - low));

let book = emptyBook();
let count = 0;

book = changeSettings(book, { ...book.settings, openingBalance: 284_015 }, book.settings);

/** Record one posted transaction; dates after today are skipped so history never runs into the future. */
function add(kind, amount, description, date, tags = []) {
  if (date > today) return;

  book = saveTransaction(book, { id: `demo-${++count}`, expectedVersion: null, currency: 'USD', kind, amount, description, date, tags }, today);
}

const day = (month, value) => `${month}-${String(value).padStart(2, '0')}`;
const [thisYear, thisMonth] = today.split('-').map(Number);
const months = Array.from({ length: MONTHS }, (_, index) => {
  const date = new Date(Date.UTC(thisYear, thisMonth - 1 - (MONTHS - 1 - index), 1));

  return date.toISOString().slice(0, 7);
});

for (const [index, month] of months.entries()) {
  const number = Number(month.slice(5));
  const winter = [12, 1, 2].includes(number);
  const summer = [6, 7, 8].includes(number);

  // Income: two paychecks, a yearly bonus, freelance now and then.
  add('income', 412_500, 'Paycheck', day(month, 1), ['Salary']);
  add('income', 412_500, 'Paycheck', day(month, 15), ['Salary']);
  if (number === 3) add('income', 250_000, 'Annual bonus', day(month, 20), ['Salary', 'Bonus']);
  if (random() < 0.35) add('income', between(30_000, 90_000), 'Design gig', day(month, between(5, 25)), ['Freelance']);

  // Fixed monthly bills.
  add('expense', 165_000, 'Rent', day(month, 1), ['Housing', 'Rent']);
  add('expense', winter ? between(14_000, 19_000) : summer ? between(11_000, 15_000) : between(7_000, 9_500), 'Electricity', day(month, 20), ['Utilities', 'Electricity']);
  add('expense', 6_999, 'Internet', day(month, 12), ['Utilities', 'Internet']);
  add('expense', 4_500, 'Phone plan', day(month, 18), ['Utilities', 'Phone']);
  add('expense', 38_900, 'Car EMI', day(month, 10), ['EMI', 'Car']);
  if (index < 12) add('expense', 6_250, 'Phone EMI', day(month, 18), ['EMI', 'Phone']);
  add('expense', 1_549, 'Netflix', day(month, 6), ['Subscriptions', 'Streaming']);
  add('expense', 1_199, 'Spotify', day(month, 9), ['Subscriptions', 'Music']);
  add('expense', 299, 'iCloud', day(month, 3), ['Subscriptions']);
  add('expense', 4_000, 'Gym', day(month, 2), ['Health', 'Gym']);
  add('expense', 14_200, 'Car insurance', day(month, 27), ['Car', 'Insurance']);
  add('expense', 50_000, 'Index fund SIP', day(month, 5), ['Investments', 'SIP']);
  add('expense', 20_000, 'Emergency fund', day(month, 16), ['Savings']);
  add('expense', between(15_000, 40_000), 'Sent home', day(month, between(2, 8)), ['India', 'Family']);

  // Groceries every week; the same stores are tagged in different orders on purpose.
  for (const week of [3, 10, 17, 24]) {
    const store = pick([
      ['Whole Foods run', ['Groceries', 'Whole Foods']],
      ['Whole Foods run', ['Whole Foods', 'Groceries']],
      ['Trader Joe\'s', ['Groceries', 'Trader Joes']],
      ['Costco', ['Costco', 'Groceries', 'Household']],
      ['Amazon Fresh', ['Groceries', 'Amazon']]
    ]);

    add('expense', between(4_500, 16_000), store[0], day(month, week + between(0, 2)), store[1]);
  }

  // Eating out and coffee.
  for (let meal = between(3, 7); meal > 0; meal--) {
    const [name, tags] = pick([['Dinner out', ['Dining']], ['Team lunch', ['Dining', 'Work']], ['Pizza night', ['Dining']], ['Coffee', ['Coffee', 'Dining']], ['Coffee', ['Coffee']]]);

    add('expense', tags.includes('Coffee') ? between(450, 900) : between(1_800, 7_500), name, day(month, between(1, 28)), tags);
  }

  // Getting around.
  for (let trip = between(2, 4); trip > 0; trip--) {
    const [name, tags, low, high] = pick([['Fuel', ['Transport', 'Car', 'Fuel'], 3_800, 6_200], ['Uber', ['Transport', 'Uber'], 1_200, 3_400], ['Car wash', ['Car', 'Transport'], 1_500, 2_200]]);

    add('expense', between(low, high), name, day(month, between(1, 28)), tags);
  }

  if (random() < 0.6) add('expense', between(500, 2_500), 'Parking cash', day(month, between(1, 28)));

  // Shopping, with Amazon tagged both ways.
  for (let order = between(1, 4); order > 0; order--) {
    const [name, tags] = pick([['Amazon order', ['Amazon', 'Shopping']], ['Amazon order', ['Shopping', 'Amazon']], ['Amazon India order', ['Amazon India', 'India', 'Shopping']], ['Clothes', ['Shopping', 'Clothes']], ['Target', ['Shopping', 'Household']]]);

    add('expense', between(1_500, 14_000), name, day(month, between(1, 28)), tags);
  }

  if (random() < 0.4) add('expense', between(1_200, 4_500), 'Pharmacy', day(month, between(1, 28)), ['Health', 'Pharmacy']);
  add('expense', between(4_000, 7_000), 'Pet food', day(month, 14), ['Pets']);

  // Seasonal spending.
  if (number === 12) {
    add('expense', between(15_000, 30_000), 'Holiday gifts', day(month, 15), ['Gifts', 'Shopping']);
    add('expense', between(4_000, 9_000), 'Christmas tree', day(month, 4), ['Household']);
  }

  if (number === 10 || number === 11) add('expense', between(8_000, 20_000), 'Diwali gifts', day(month, 25), ['Gifts', 'India']);

  if (number === 4 || number === 8) {
    add('expense', between(35_000, 70_000), 'Flights', day(month, 3), ['Travel', 'Flights']);
    add('expense', between(40_000, 90_000), 'Hotel', day(month, 12), ['Travel', 'Hotel']);
    add('expense', between(6_000, 15_000), 'Food on the trip', day(month, 13), ['Travel', 'Dining']);
  }
}

// Upcoming bills: schedules from the next occurrence after today.
const next = dayOfMonth => {
  const [year, month] = today.split('-').map(Number);
  const candidate = new Date(Date.UTC(year, month - 1, dayOfMonth));

  if (candidate.toISOString().slice(0, 10) <= today) candidate.setUTCMonth(candidate.getUTCMonth() + 1);

  return candidate.toISOString().slice(0, 10);
};

const schedules = [
  ['income', 412_500, 'Paycheck', next(15), 'monthly', ['Salary'], true],
  ['income', 412_500, 'Paycheck', next(1), 'monthly', ['Salary'], true],
  ['expense', 165_000, 'Rent', next(1), 'monthly', ['Housing', 'Rent']],
  ['expense', 38_900, 'Car EMI', next(10), 'monthly', ['EMI', 'Car']],
  ['expense', 1_549, 'Netflix', next(6), 'monthly', ['Subscriptions', 'Streaming']],
  ['expense', 1_199, 'Spotify', next(9), 'monthly', ['Subscriptions', 'Music']],
  ['expense', 9_800, 'Electricity', next(20), 'monthly', ['Utilities', 'Electricity']],
  ['expense', 14_200, 'Car insurance', next(27), 'monthly', ['Car', 'Insurance']]
];

for (const [index, [kind, amount, description, anchor, frequency, tags, paycheck = false]] of schedules.entries()) {
  book = changeSchedule(book, { id: `demo-s${index + 1}`, expectedVersion: null, currency: 'USD', kind, amount, description, anchor, frequency, endsOn: null, paycheck, tags }, today);
}

// Charts next to the default All tags, one of each kind, then two scoped to trips: what a trip cost, and
// everyday spending with trips left out, so dining on a trip never mixes with dining at home.
const charts = [
  ['Merchants', ['Whole Foods', 'Trader Joes', 'Costco', 'Amazon', 'Amazon India'], 'hide'],
  ['Subscriptions', ['Subscriptions'], 'hide'],
  ['Fixed vs flexible', ['Housing', 'EMI', 'Utilities', 'Insurance', 'Subscriptions'], 'other'],
  ['India', ['India'], 'hide'],
  ['Car costs', ['Car', 'Transport'], 'other'],
  ['Trips', [], 'tags', { filter: { include: ['Travel'], exclude: [], match: 'any' } }],
  ['Everyday', [], 'tags', { filter: { include: [], exclude: ['Travel'], match: 'any' } }]
];

for (const [index, [name, tags, rest, options]] of charts.entries()) book = saveChart(book, { id: `demo-c${index + 1}`, name, tags, rest, ...options });

const json = exportBackup(book);
const out = process.argv[2];

if (out) {
  await writeFile(out, json);
  console.log(`Wrote ${book.transactions.length} transactions, ${book.schedules.length} schedules and ${book.charts.length} charts (${months[0]} to ${months.at(-1)}) to ${out}.`);
} else {
  process.stdout.write(json);
}
