import assert from 'node:assert/strict';
import test from 'node:test';
import { currencies, formatMoney, isMoney, moneyInput, parseMoney, typedMoney } from '../src/js/domain/money.js';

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

test('typed amounts stop at twelve digits, the largest the ledger accepts', () => {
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
