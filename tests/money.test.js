import assert from 'node:assert/strict';
import test from 'node:test';
import { currencies, formatMoney, isMoney, moneyInput, parseMoney, pastedMoney, typedMoney } from '../src/js/domain/money.js';

test('an amount is a safe whole number of minor units, positive unless a signed one is allowed', () => {
  assert.equal(isMoney(1), true);
  assert.equal(isMoney(999_999_999_999), true);
  assert.equal(isMoney(1_000_000_000_000), false);
  assert.equal(isMoney(0), false);
  assert.equal(isMoney(-1), false);
  assert.equal(isMoney(1.5), false);
  assert.equal(isMoney('5'), false);
  assert.equal(isMoney(NaN), false);
  assert.equal(isMoney(Infinity), false);
  assert.equal(isMoney(0, true), true);
  assert.equal(isMoney(-1, true), true);
  assert.equal(isMoney(-999_999_999_999, true), true);
  assert.equal(isMoney(-1_000_000_000_000, true), false);
  assert.equal(isMoney(NaN, true), false);
  assert.equal(isMoney(Number.MAX_SAFE_INTEGER + 1, true), false);
});

test('the supported currencies come from the platform', () => {
  assert.ok(currencies.includes('USD'));
  assert.ok(currencies.includes('JPY'));
  assert.ok(currencies.includes('BHD'));
});

test('amount text parses to exact minor units, with a point or a comma and either side of it optional', () => {
  assert.equal(parseMoney('12.5', 'USD'), 1250);
  assert.equal(parseMoney('12', 'USD'), 1200);
  assert.equal(parseMoney('.5', 'USD'), 50);
  assert.equal(parseMoney('5.', 'USD'), 500);
  assert.equal(parseMoney('5,25', 'USD'), 525);
  assert.equal(parseMoney('  7  ', 'USD'), 700);
  assert.equal(parseMoney('0.29', 'USD'), 29);
  assert.equal(parseMoney('9999999999.99', 'USD'), 999_999_999_999);
});

test('the number of decimals follows the currency', () => {
  assert.equal(parseMoney('100', 'JPY'), 100);
  assert.equal(parseMoney('100.', 'JPY'), 100);
  assert.equal(parseMoney('1.234', 'BHD'), 1234);
  assert.equal(parseMoney('0.001', 'BHD'), 1);
  assert.throws(() => parseMoney('100.5', 'JPY'), /Enter a whole amount\./);
  assert.throws(() => parseMoney('1.234', 'USD'), /up to 2 decimal places/);
  assert.throws(() => parseMoney('1.2345', 'BHD'), /up to 3 decimal places/);
});

test('text that is not an amount, zero and amounts out of range are refused with a reason', () => {
  for (const text of ['', ' ', 'abc', '1.2.3', '1e3', '1 000', '+5', '$5', '.', '-']) {
    assert.throws(() => parseMoney(text, 'USD'), /up to 2 decimal places/, JSON.stringify(text));
  }

  assert.throws(() => parseMoney('0', 'USD'), /greater than zero/);
  assert.throws(() => parseMoney('0.00', 'USD'), /greater than zero/);
  assert.throws(() => parseMoney('10000000000', 'USD'), /greater than zero within the supported range/);
  assert.throws(() => parseMoney('10000000000.00', 'USD'), /supported range/);
});

test('a negative amount is refused on an unsigned field', () => {
  assert.throws(() => parseMoney('-5', 'USD'), Error);
  assert.throws(() => parseMoney('-0.50', 'USD'), Error);
});

test('a signed field takes negative amounts, never returns negative zero and has its own range message', () => {
  assert.equal(parseMoney('-0.50', 'USD', { signed: true }), -50);
  assert.equal(parseMoney('-.5', 'USD', { signed: true }), -50);
  assert.equal(parseMoney('-12', 'JPY', { signed: true }), -12);
  assert.equal(parseMoney('250', 'USD', { signed: true }), 25000);
  assert.equal(parseMoney('-9999999999.99', 'USD', { signed: true }), -999_999_999_999);
  assert.ok(Object.is(parseMoney('-0', 'USD', { signed: true }), 0));
  assert.ok(Object.is(parseMoney('0', 'USD', { signed: true }), 0));
  assert.throws(() => parseMoney('-10000000000', 'USD', { signed: true }), /Enter a smaller balance\./);
  assert.throws(() => parseMoney('10000000000', 'USD', { signed: true }), /Enter a smaller balance\./);
  assert.throws(() => parseMoney('--5', 'USD', { signed: true }), /up to 2 decimal places/);
});

test('typed digits fill from the right and anything else is dropped', () => {
  assert.equal(typedMoney('1', 'USD'), '0.01');
  assert.equal(typedMoney('12', 'USD'), '0.12');
  assert.equal(typedMoney('1234', 'USD'), '12.34');
  assert.equal(typedMoney('0005', 'USD'), '0.05');
  assert.equal(typedMoney('12.34', 'USD'), '12.34');
  assert.equal(typedMoney('$1,2x3', 'USD'), '1.23');
  assert.equal(typedMoney('12', 'JPY'), '12');
  assert.equal(typedMoney('1234', 'BHD'), '1.234');
});

test('typing nothing or only zeros leaves the field empty', () => {
  assert.equal(typedMoney('', 'USD'), '');
  assert.equal(typedMoney('abc', 'USD'), '');
  assert.equal(typedMoney('0', 'USD'), '');
  assert.equal(typedMoney('000', 'USD'), '');
});

test('typed amounts stop at twelve digits, the largest the book accepts', () => {
  assert.equal(typedMoney('1234567890123456', 'USD'), '1234567890.12');
  assert.equal(parseMoney(typedMoney('9'.repeat(30), 'USD'), 'USD'), 999_999_999_999);
});

test('a minus sign is kept only on a signed field, wherever it was typed', () => {
  assert.equal(typedMoney('-12', 'USD', { signed: true }), '-0.12');
  assert.equal(typedMoney('1-2', 'USD', { signed: true }), '-0.12');
  assert.equal(typedMoney('-', 'USD', { signed: true }), '-');
  assert.equal(typedMoney('-0', 'USD', { signed: true }), '-');
  assert.equal(typedMoney('-', 'USD'), '');
  assert.equal(typedMoney('-5', 'USD'), '0.05');
});

test('minor units become plain decimal text that parses back to the same amount', () => {
  assert.equal(moneyInput(0, 'USD'), '0.00');
  assert.equal(moneyInput(5, 'USD'), '0.05');
  assert.equal(moneyInput(1234, 'USD'), '12.34');
  assert.equal(moneyInput(-5, 'USD'), '-0.05');
  assert.equal(moneyInput(-1234, 'USD'), '-12.34');
  assert.equal(moneyInput(500, 'JPY'), '500');
  assert.equal(moneyInput(-500, 'JPY'), '-500');
  assert.equal(moneyInput(1234, 'BHD'), '1.234');

  for (const [minor, currency] of [[1, 'USD'], [999_999_999_999, 'USD'], [7, 'JPY'], [1001, 'BHD']]) {
    assert.equal(parseMoney(moneyInput(minor, currency), currency), minor);
  }
});

test('money formats with exact cents, a sign on negatives and no minus zero', () => {
  assert.equal(formatMoney(1234, 'USD'), '$12.34');
  assert.equal(formatMoney(0, 'USD'), '$0.00');
  assert.equal(formatMoney(5, 'USD'), '$0.05');
  assert.equal(formatMoney(-50, 'USD'), '-$0.50');
  assert.equal(formatMoney(-100, 'USD'), '-$1.00');
  assert.equal(formatMoney(-123456, 'USD'), '-$1,234.56');
  assert.equal(formatMoney(999_999_999_999, 'USD'), '$9,999,999,999.99');
  assert.equal(formatMoney(500, 'JPY'), '¥500');
  assert.equal(formatMoney(-5, 'JPY'), '-¥5');
  assert.match(formatMoney(1234, 'BHD'), /1\.234$/);
  assert.match(formatMoney(-1, 'BHD'), /^-.*0\.001$/);
});

test('a total beyond the safe integer range formats exactly from a bigint', () => {
  assert.equal(formatMoney(9_007_199_254_740_993n, 'USD'), '$90,071,992,547,409.93');
  assert.equal(formatMoney(-9_007_199_254_740_993n, 'USD'), '-$90,071,992,547,409.93');
  assert.equal(formatMoney(999_999_999_999n * 1000n, 'USD'), '$9,999,999,999,990.00');
});

/** What the amount field holds after the user types or deletes one character at the end. */
function typeInto(field, key, currency, options) {
  return typedMoney(key === 'Backspace' ? field.slice(0, -1) : field + key, currency, options);
}

test('typing an amount key by key reads like a banking app, and Backspace steps back one digit', () => {
  let field = '';
  const seen = [];

  for (const key of '4820') {
    field = typeInto(field, key, 'USD');
    seen.push(field);
  }

  assert.deepEqual(seen, ['0.04', '0.48', '4.82', '48.20']);

  for (const key of ['Backspace', 'Backspace']) {
    field = typeInto(field, key, 'USD');
    seen.push(field);
  }

  assert.deepEqual(seen.slice(4), ['4.82', '0.48']);
  assert.equal(typeInto('0.48', 'Backspace', 'USD'), '0.04');
  assert.equal(typeInto('0.04', 'Backspace', 'USD'), '');
  assert.equal(typeInto('', 'Backspace', 'USD'), '');
});

test('typing a zero first changes nothing, and typing zeros after digits moves them left', () => {
  assert.equal(typeInto('', '0', 'USD'), '');
  assert.equal(typeInto('0.01', '0', 'USD'), '0.10');
  assert.equal(typeInto('0.10', '0', 'USD'), '1.00');
  assert.equal(typeInto('1.00', '0', 'USD'), '10.00');
});

test('pasting an amount with separators or a currency symbol keeps its digits', () => {
  assert.equal(typedMoney('48.20', 'USD'), '48.20');
  assert.equal(typedMoney('$1,234.56', 'USD'), '1234.56');
  assert.equal(typedMoney(' 12 ', 'USD'), '0.12');
  assert.equal(typedMoney('1,234.56', 'KWD'), '123.456');
  assert.equal(typedMoney('0048.20', 'USD'), '48.20');
});

test('the thirteenth digit is ignored instead of changing the amount already typed', () => {
  const full = typedMoney('999999999999', 'USD');

  assert.equal(full, '9999999999.99');
  assert.equal(typeInto(full, '9', 'USD'), full);
  assert.equal(typeInto(full, '0', 'USD'), full);
  assert.equal(parseMoney(full, 'USD'), 999_999_999_999);
});

test('typing follows the currency: whole units for yen, three decimals for dinar', () => {
  let field = '';

  for (const key of '1250') field = typeInto(field, key, 'JPY');

  assert.equal(field, '1250');
  assert.equal(parseMoney(field, 'JPY'), 1250);
  field = '';

  for (const key of '1250') field = typeInto(field, key, 'KWD');

  assert.equal(field, '1.250');
  assert.equal(parseMoney(field, 'KWD'), 1250);
  assert.equal(typeInto('1.250', 'Backspace', 'KWD'), '0.125');
});

test('every amount a field can hold parses back to the same minor units in every currency', () => {
  for (const currency of ['USD', 'JPY', 'KWD', 'BHD']) {
    for (const typed of ['1', '10', '100', '999', '1000', '123456789012', '999999999999']) {
      const text = typedMoney(typed, currency);

      assert.equal(moneyInput(parseMoney(text, currency), currency), text, `${currency} ${typed}`);
    }
  }
});

test('the largest amount parses in every currency and one more is refused', () => {
  assert.equal(parseMoney('999999999999', 'JPY'), 999_999_999_999);
  assert.throws(() => parseMoney('1000000000000', 'JPY'), /supported range/);
  assert.equal(parseMoney('999999999.999', 'KWD'), 999_999_999_999);
  assert.throws(() => parseMoney('1000000000.000', 'KWD'), /supported range/);
  assert.equal(parseMoney('9999999999.99', 'USD'), 999_999_999_999);
  assert.throws(() => parseMoney('10000000000.00', 'USD'), /supported range/);
  assert.throws(() => parseMoney('9999999999.999', 'USD'), /2 decimal places/);
  assert.equal(isMoney(999_999_999_999), true);
  assert.equal(isMoney(1_000_000_000_000), false);
  assert.equal(isMoney(-999_999_999_999, true), true);
  assert.equal(isMoney(-1_000_000_000_000, true), false);
});

test('the largest amount formats in yen and dinar', () => {
  assert.equal(formatMoney(999_999_999_999, 'JPY'), '¥999,999,999,999');
  assert.match(formatMoney(999_999_999_999, 'KWD'), /999,999,999\.999$/);
  assert.match(formatMoney(-999_999_999_999, 'KWD'), /^-.*999,999,999\.999$/);
});

test('spaces around an amount are ignored, and so is a lone zero before the point', () => {
  assert.equal(parseMoney(' 12 ', 'USD'), 1200);
  assert.equal(parseMoney('0.5', 'USD'), 50);
  assert.equal(parseMoney('007.50', 'USD'), 750);
  assert.equal(parseMoney('\t3.10\n', 'USD'), 310);
});

test('amounts with thousands separators are refused rather than guessed at', () => {
  // "1,234" could be 1.234 in a comma-decimal locale, so no reading is safe.
  assert.throws(() => parseMoney('1,234.56', 'USD'), /up to 2 decimal places/);
  assert.throws(() => parseMoney('1,234', 'USD'), /up to 2 decimal places/);
  assert.equal(parseMoney('1,23', 'USD'), 123);
});

test('negative zero never reaches the screen', () => {
  assert.equal(formatMoney(-0, 'USD'), '$0.00');
  assert.equal(moneyInput(-0, 'USD'), '0.00');
  assert.ok(Object.is(parseMoney('-0.00', 'USD', { signed: true }), 0));
});

test('pasted decimals are major-unit amounts, including shortened fractions and both decimal separators', () => {
  for (const [text, expected] of [['12.3', '12.30'], ['0.7', '0.70'], ['12,3', '12.30'], ['.5', '0.50'], ['5.', '5.00'],
    ['$1,234.56', '1234.56'], ['€1.234,5', '1234.50'], ['12', '0.12'], ['0.00', '']]) {
    assert.equal(pastedMoney(text, 'USD'), expected, text);
  }

  assert.equal(pastedMoney('1,234.56', 'KWD'), '1234.560');
  assert.equal(pastedMoney('1.2', 'KWD'), '1.200');
  assert.equal(pastedMoney('100', 'JPY'), '100');
  assert.equal(pastedMoney('-.5', 'USD', { signed: true }), '-0.50');
  assert.equal(pastedMoney('0.00', 'USD', { signed: true }), '0.00');
});

test('paste does not turn invalid or ambiguous decimals into different valid amounts', () => {
  for (const text of ['1,234', '1.234', '1e3', '1.2.3', '10000000000.00', '1000000000000', '-1.5', '$abc']) {
    assert.throws(() => pastedMoney(text, 'USD'), Error, text);
  }

  assert.throws(() => pastedMoney('100.5', 'JPY'), /Enter a whole amount/);
});


test('decorated whole pasted amounts stay major units and ambiguous three-digit groups are rejected', () => {
  assert.equal(pastedMoney('$12', 'USD'), '12.00');
  assert.equal(pastedMoney('12 €', 'USD'), '12.00');
  assert.equal(pastedMoney('-$12', 'USD', { signed: true }), '-12.00');
  assert.equal(pastedMoney('12', 'USD'), '0.12');
  assert.equal(pastedMoney('0.123', 'KWD'), '0.123');
  assert.equal(pastedMoney('1234.567', 'KWD'), '1234.567');
  assert.equal(pastedMoney('1,234.567', 'KWD'), '1234.567');
  for (const value of ['1,234', '1.234', '-12,345', '$12€']) {
    assert.throws(() => pastedMoney(value, 'KWD', { signed: true }), Error, value);
  }
});
