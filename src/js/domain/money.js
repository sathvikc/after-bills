const MAX_AMOUNT = 999_999_999_999;
export const currencies = Intl.supportedValuesOf('currency');

export function isMoney(value, signed = false) {
  return Number.isSafeInteger(value) && Math.abs(value) <= MAX_AMOUNT && (signed || value > 0);
}

export function currencyDigits(currency) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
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

export function moneyInput(minor, currency) {
  const digits = currencyDigits(currency);
  const absolute = String(Math.abs(minor)).padStart(digits + 1, '0');
  const decimal = digits ? `${absolute.slice(0, -digits)}.${absolute.slice(-digits)}` : absolute;
  return minor < 0 ? `-${decimal}` : decimal;
}

/** Format exact totals even when the sum exceeds Number.MAX_SAFE_INTEGER. */
export function formatMoney(minor, currency) {
  const value = BigInt(minor);
  const digits = currencyDigits(currency);
  const scale = 10n ** BigInt(digits);
  const major = value / scale;
  const fraction = value < 0n ? -(value % scale) : value % scale;
  const options = { style: 'currency', currency };
  const formatter = new Intl.NumberFormat(undefined, options);
  const fractionText = new Intl.NumberFormat(undefined, {
    minimumIntegerDigits: digits || 1, useGrouping: false
  }).format(fraction);
  return formatter.formatToParts(value < 0n && major === 0n ? -0 : major)
    .map(part => part.type === 'fraction' ? fractionText : part.value).join('');
}
