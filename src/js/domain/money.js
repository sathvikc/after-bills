const MAX_AMOUNT = 999_999_999_999;
const formats = new Map();

export const currencies = Intl.supportedValuesOf('currency');

/**
 * Whether a value is a supported amount in minor units: positive, or any sign when `signed`.
 * @param {number} value
 * @param {boolean} [signed]
 * @returns {boolean}
 */
export function isMoney(value, signed = false) {
  return Number.isSafeInteger(value) && Math.abs(value) <= MAX_AMOUNT && (signed || value > 0);
}

function currencyFormat(currency) {
  if (!formats.has(currency)) {
    const formatter = new Intl.NumberFormat(undefined, { style: 'currency', currency });
    const digits = formatter.resolvedOptions().maximumFractionDigits;

    const fractionFormatter = new Intl.NumberFormat(undefined, {
      minimumIntegerDigits: digits || 1, useGrouping: false
    });

    formats.set(currency, { formatter, digits, fractionFormatter, scale: 10n ** BigInt(digits) });
  }

  return formats.get(currency);
}

function currencyDigits(currency) {
  return currencyFormat(currency).digits;
}

/** Parse a major-unit field without using floating point arithmetic. */
export function parseMoney(input, currency, { signed = false } = {}) {
  const digits = currencyDigits(currency);
  const text = input.trim();
  const match = /^(-?)(?:(\d+)(?:[.,](\d*))?|[.,](\d+))$/.exec(text);
  const fraction = match?.[3] ?? match?.[4] ?? '';

  if (!match || fraction.length > digits || (!signed && match[1])) {
    throw new Error(digits ? `Enter an amount with up to ${digits} decimal places.` : 'Enter a whole amount.');
  }

  const minor = Number((match[2] ?? '0') + fraction.padEnd(digits, '0')) * (match[1] ? -1 : 1);

  if (!isMoney(minor, signed)) throw new Error(signed ? 'Enter a smaller balance.' : 'Enter an amount greater than zero within the supported range.');

  return minor || 0;
}

/**
 * Amount text as banking apps take it: digits fill from the right, so typing 1, 2, 3, 4 reads 12.34
 * and no decimal point is needed. Anything but digits (and a minus sign when signed) is dropped.
 * @param {string} text What the field holds after the keystroke.
 * @param {string} currency
 * @param {{signed?: boolean}} [options]
 * @returns {string}
 */
export function typedMoney(text, currency, { signed = false } = {}) {
  const negative = signed && text.includes('-');
  const digits = text.replace(/\D/g, '').replace(/^0+/, '').slice(0, 12);

  if (!digits) return negative ? '-' : '';

  return moneyInput(Number(digits) * (negative ? -1 : 1), currency);
}

/**
 * Interpret a pasted decimal as a whole amount, not keystrokes. Plain digits still use the bank-style
 * entry convention. Accept unambiguous grouped decimals and reject malformed or ambiguous separators.
 * @param {string} text
 * @param {string} currency
 * @param {{signed?: boolean}} [options]
 * @returns {string}
 */
export function pastedMoney(text, currency, options = {}) {
  const trimmed = text.trim();
  const value = trimmed.replace(/^(-?)\p{Sc}\s*/u, '$1').replace(/\s*\p{Sc}$/u, '');

  // A currency mark identifies a whole amount, not bank-style keystrokes. Never interpret
  // a decorated whole amount like $12 as twelve cents. Currency marks are formatting, not conversion.
  if ((trimmed.match(/\p{Sc}/gu) ?? []).length > 1) throw new Error('Enter one amount.');

  if (value === trimmed && /^-?\d+$/.test(value)) {
    if (!options.signed && value.startsWith('-')) throw new Error('Enter a positive amount.');

    const digits = value.replace(/^-?0*/, '');

    if (digits.length > 12) throw new Error('Enter a smaller amount.');

    return typedMoney(value, currency, options);
  }

  // A single separator followed by three digits could be a thousands group, even in a
  // three-decimal currency. Refuse the ambiguous shape instead of choosing a 1000x difference.
  if (/^-?[1-9]\d{0,2}[.,]\d{3}$/.test(value)) throw new Error('Ambiguous amount. Type the amount with digits or paste an unambiguous decimal.');

  // A grouped value must have both separators and complete groups. A lone comma may be decimal.
  let decimal = value;

  if (/^-?\d{1,3}(?:,\d{3})+\.\d+$/.test(value)) decimal = value.replaceAll(',', '');
  else if (/^-?\d{1,3}(?:\.\d{3})+,\d+$/.test(value)) decimal = value.replaceAll('.', '');

  if (!options.signed && decimal.startsWith('-')) throw new Error('Enter a positive amount.');

  const minor = parseMoney(decimal, currency, { signed: true });

  return minor === 0 && !options.signed ? '' : moneyInput(minor, currency);
}

/**
 * Minor units as the plain decimal text an amount field accepts back.
 * @param {number} minor
 * @param {string} currency
 * @returns {string}
 */
export function moneyInput(minor, currency) {
  const digits = currencyDigits(currency);
  const absolute = String(Math.abs(minor)).padStart(digits + 1, '0');
  const decimal = digits ? `${absolute.slice(0, -digits)}.${absolute.slice(-digits)}` : absolute;

  return minor < 0 ? `-${decimal}` : decimal;
}

/** Format exact totals even when the sum exceeds Number.MAX_SAFE_INTEGER. */
export function formatMoney(minor, currency) {
  const value = BigInt(minor);
  const { formatter, fractionFormatter, scale } = currencyFormat(currency);
  const major = value / scale;
  const fraction = value < 0n ? -(value % scale) : value % scale;
  const fractionText = fractionFormatter.format(fraction);

  return formatter.formatToParts(value < 0n && major === 0n ? -0 : major)
    .map(part => part.type === 'fraction' ? fractionText : part.value).join('');
}
