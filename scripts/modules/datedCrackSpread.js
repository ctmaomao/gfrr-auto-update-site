// ADR-0130. Only the Daily producer pairs rows. Consumers verify the published endpoints.
const DAY = 86_400_000;
const BASIS = Object.freeze({
  productSource: 'FRED:DHOILNYH', productUnit: '$/gal',
  brentSource: 'FRED:DCOILBRENTEU', brentUnit: '$/bbl',
  gallonsPerBarrel: 42, unit: '$/bbl',
});

function validDay(date) {
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
    && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date);
}

function spreadValue(product, brent) {
  if (![product, brent].every(n => Number.isFinite(n) && n > 0)) return null;
  const value = Number((product * BASIS.gallonsPerBarrel - brent).toFixed(2));
  return value >= -30 && value <= 120 ? value : null;
}

function quotesByDay(rows, nowMs) {
  const quotes = new Map();
  for (const {date, value} of rows) {
    if (!validDay(date) || Date.parse(date) > nowMs) continue;
    // A conflicting duplicate invalidates the whole day, irrespective of row order.
    quotes.set(date, quotes.has(date) && quotes.get(date) !== value ? null : value);
  }
  return quotes;
}

function distanceFromFourWeeks(current, prior) {
  return Math.abs((Date.parse(current.date) - Date.parse(prior.date)) / DAY - 28);
}

export function buildDatedCrackSpread(productRows, brentRows, nowMs) {
  const products = quotesByDay(productRows, nowMs);
  const spots = quotesByDay(brentRows, nowMs);
  const pairs = [];
  for (const [date, product] of products) {
    const brent = spots.get(date);
    const value = spreadValue(product, brent);
    if (value !== null) pairs.push({date, product: {date, value: product}, brent: {date, value: brent}, value});
  }
  pairs.sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  const current = pairs.pop() ?? null;
  const prior = pairs.filter(p => distanceFromFourWeeks(current, p) <= 10)
    .sort((a, b) => distanceFromFourWeeks(current, a) - distanceFromFourWeeks(current, b))[0] ?? null;
  const change4w = prior ? Number((current.value - prior.value).toFixed(2)) : null;
  return {...BASIS, current, prior, change4w};
}

function validPair(pair, nowMs) {
  return validDay(pair?.date) && Date.parse(pair.date) <= nowMs
    && pair.product?.date === pair.date && pair.brent?.date === pair.date
    && Number.isFinite(pair.value) && pair.value === spreadValue(pair.product.value, pair.brent.value);
}

export function datedCrackSpreadError(record, nowMs) {
  if (!record || Object.entries(BASIS).some(([key, value]) => record[key] !== value)) {
    return 'missing or invalid sources, units or conversion factor';
  }
  const {current, prior, change4w} = record;
  if (current !== null && !validPair(current, nowMs)) return 'invalid current same-day spot pair';
  if (prior === null) return change4w === null ? null : 'change requires a prior pair';
  if (!current || !validPair(prior, nowMs) || distanceFromFourWeeks(current, prior) > 10) {
    return 'invalid prior same-day spot pair or window';
  }
  return change4w === Number((current.value - prior.value).toFixed(2)) ? null : 'incorrect four-week spread change';
}
