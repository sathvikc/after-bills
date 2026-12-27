import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateAmount, isAmountMath, typedAmountMath } from '../src/js/domain/money.js';

test('an amount box works out a sum left to right, like a simple calculator', () => {
  assert.equal(evaluateAmount('142.00 − 35.00 + 18.50', 'USD'), 12550);
  assert.equal(evaluateAmount('240.00 ÷ 3', 'USD'), 8000);
  assert.equal(evaluateAmount('100.00 ÷ 3', 'USD'), 3333);
  assert.equal(evaluateAmount('12.50 × 4 − 10.00', 'USD'), 4000);
  assert.equal(evaluateAmount('54.20', 'USD'), 5420);
  // An operator with nothing after it yet is left out.
  assert.equal(evaluateAmount('142.00 −', 'USD'), 14200);
});

test('a sum must come to more than zero and divide by a whole count', () => {
  assert.throws(() => evaluateAmount('10.00 − 10.00', 'USD'), /more than zero/);
  assert.throws(() => evaluateAmount('10.00 ÷ 0', 'USD'), /whole number/);
  assert.throws(() => evaluateAmount('10.00 × 1.5', 'USD'), /whole number/);
});

test('typing a sum fills each added or taken-away amount bank-style and keeps counts as typed', () => {
  assert.equal(typedAmountMath('142.00 −3500', 'USD'), '142.00 − 35.00');
  assert.equal(typedAmountMath('142.00 − 35.001', 'USD'), '142.00 − 350.01');
  assert.equal(typedAmountMath('240.00 ÷3', 'USD'), '240.00 ÷ 3');
  // Deleting the last digit of an amount leaves the operator, and the next delete removes it.
  assert.equal(typedAmountMath('142.00 − 0.0', 'USD'), '142.00 −');
  assert.equal(typedAmountMath('142.00 − 0.0', 'JPY'), '142.00 −');
  assert.equal(isAmountMath('142.00 '), false);
  assert.equal(isAmountMath('142.00 ×'), true);
});
