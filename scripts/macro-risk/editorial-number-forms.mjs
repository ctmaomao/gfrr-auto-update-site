import { numericEvidenceAtoms } from '../bubble-watch/weekly-editorial-numeric-grounding.mjs';
import { isUsableNews } from '../bubble-watch/editorial-evidence-policy.mjs';

// OFR requires numeric grounding beyond Bubble's intentionally narrower hard
// scope. Preserve unparsed Chinese rates as exact evidence tokens rather than
// treating their absence from the shared parser as absence of a numeric claim.
// Do not infer equivalence to Arabic figures without an exact numeral parser.
export function ofrNumericEvidenceAtoms(text) {
  const normalized = String(text).normalize('NFKC');
  const atoms = numericEvidenceAtoms(normalized);
  for (const match of normalized.matchAll(/(?:负|正|[+-])?[零〇一二三四五六七八九十百千万亿两点]+\s*(?:个\s*)?(?:基点|百分点|百分比|%|basis points?|percentage points?|bps|bp)(?![A-Za-z])/giu)) {
    atoms.push({ key: `unparsed-rate:${match[0].replace(/\s+/gu, '').toLowerCase()}`, kind: 'unparsed-financial' });
  }
  return atoms;
}
export const storyEvidence = story => `${story.title} ${story.snippet || ''} ${story.publishedAt?.slice(0, 10) || ''}`;
export const supportedNumbers = evidence => new Set(ofrNumericEvidenceAtoms(evidence).filter(atom => !atom.kind.startsWith('invalid'))
  .flatMap(atom => [atom.key, ...(atom.alternateKey ? [atom.alternateKey] : [])]));
export const isSupportedNumber = (atom, supported) => !atom.kind.startsWith('invalid') && (supported.has(atom.key) || supported.has(atom.alternateKey));
// A monetary amount and its explicit denominator are one token. This also
// rejects dropping a denominator entirely, not just changing barrel to tonne.
export function compoundUnitAtoms(text) {
  const value = String(text).normalize('NFKC');
  const aliases = { barrel: 'barrel', barrels: 'barrel', bbl: 'barrel', 桶: 'barrel', ton: 'ton', tons: 'ton', tonne: 'ton', tonnes: 'ton', 吨: 'ton', kWh: 'kWh', MWh: 'MWh', kg: 'kg', 千克: 'kg', hour: 'hour', hours: 'hour', 小时: 'hour' };
  const atoms = [];
  const currencies = '(?:US dollars?|U\\.S\\. dollars?|US\\$|U\\.S\\.\\$|USD|EUR|GBP|CNY|HKD|AUD|CAD|NZD|SGD|JPY|HK\\$|AU\\$|CA\\$|NZ\\$|A\\$|C\\$|S\\$|\\$|€|£|新西兰元|新加坡元|人民币|美元|欧元|英镑|港元|澳元|加元|日元|元)';
  const amount = '[+-]?(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?';
  const scale = '(?:trillion|billion|million|thousand|tn|bn|b|m|k|万亿|百万|亿|万|千)';
  const pattern = new RegExp(`(?:${currencies}\\s*)?${amount}\\s*(?:${scale}\\s*)?(?:${currencies})?`, 'giu');
  for (const match of value.matchAll(pattern)) {
    const money = numericEvidenceAtoms(match[0]).find(a => a.kind.startsWith('money:'));
    if (!money) continue;
    const before = value.slice(Math.max(0, match.index - 35), match.index);
    const after = value.slice(match.index + match[0].length);
    const following = /^\s*(?:[Pp][Ee][Rr]\s+|[／/]\s*|每\s*)([A-Za-z]+|桶|吨|千克|小时)/u.exec(after);
    const preceding = /(?:每|[Pp][Ee][Rr]\s+|[／/])\s*([A-Za-z]+|桶|吨|千克|小时)\s*$/u.exec(before);
    const unit = following?.[1] || preceding?.[1];
    // English words are case-insensitive; SI symbols remain case-sensitive.
    // Unknown symbols retain their spelling rather than gaining equivalence.
    const wordAliases = { barrel: 'barrel', barrels: 'barrel', bbl: 'barrel', ton: 'ton', tons: 'ton', tonne: 'ton', tonnes: 'ton', hour: 'hour', hours: 'hour' };
    atoms.push(unit ? `${money.key}/per:${aliases[unit] || wordAliases[unit.toLowerCase()] || unit}` : `${money.key}/plain`);
  }
  return atoms;
}

// The contract compares how a figure is written as well as its value: against
// "10-year", "10年期" is refused. On 2027-01-02 every unsupported figure fitted
// that pattern. So the prompt pairs figures of each article with a Chinese form
// that passes. Only complete, unambiguous English or Chinese figures are read;
// anything else is left out, because the shared parser misses some units and
// its comparison would then accept a wrong magnitude.
const N = '(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?';
// Not the tail of a longer figure, a code, a foreign-dollar sign or a minus.
const START = '(?<![\\w.\\p{Sc}/负]|\\d,|[^\\d%][-–—]|^[-–—]|\\b(?:[Mm]inus|[Nn]egative) )';
const SIGN = '(?:(?<![\\d%])[+-])?'; // between two figures it is a range
const MONTH = 'Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?';
const monthOf = name => 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(name.slice(0, 3).toLowerCase()) / 3 + 1;
// What may follow a figure that carries no unit of its own.
const ENDS = '(?=[,;:)]?(?:\\s+(?:on|in|at|from|by|after|before|for|as|while|this|last|since|versus|compared)\\b|\\n)|[.,;:)!?。、](?![\\w.]))';
// "$5, $10 and $15 billion", "2.6 versus 2.7 percent": the unit is at the end of the list.
const LIST = `(?:(?:\\s*(?:,|and|or|to|from|versus|vs\\.?|[-–—])){1,3}\\s*(?:[A-Z]{0,2}\\p{Sc})?${N}){1,4}`;
const SHARED = `(?!${LIST}\\s*-?(?:trillion|billion|million|thousand|[tb]n|[bmk]\\b|%|per\\s?cent|pct|percentage|basis|bps?\\b))`;
const AFTER_MONEY = `(?<!\\p{Sc}\\s?${N}(?:(?:\\s*(?:,|and|or|to|[-–—])){1,3}|\\s*[a-z]{1,8}\\s*(?:to|[-–—]))\\s*)`;
// "5 trillion yen", "between 10 billion and 12 billion euros"
const MONEY_WORD = `(?!(?:(?:\\s*(?:,|and|or|to|[-–—])){1,3}\\s*${N}(?:\\s*(?:thousand|[mbtr]{1,2}illion))?){0,3}\\s+(?:[A-Za-z.]+\\s+){0,2}(?:yen|yuan|renminbi|euros?|dollars?|pounds?|sterling|won|rupees?|rupiah|francs?|reais|real|pesos?|liras?|roubles?|rubles?|baht|dong|kron[aeo]r?|rand|riyals?|dirhams?|shekels?|ringgit|zlotys?|[A-Z]{3})\\b)`;
const NOUN = '(?:\\s+(?!(?:an?|and|as|at|but|by|for|from|in|of|on|or|per|the|to|while|with)\\b)[a-z]+)?';
const DEBT = '(?:\\s+(?:U\\.?S\\.?|UK|British|German|Japanese|French|Italian|Chinese|government|sovereign|corporate|benchmark|real|nominal|fixed|fixed-rate|inflation-(?:linked|protected)))*\\s+(?:Treasur(?:y|ies)|yields?|notes?|bonds?|gilts?|bunds?|JGBs?|TIPS|break-?evens?|mortgages?|swaps?|maturit(?:y|ies)|tenors?)\\b(?!-|\\s+(?:bull|bear|highs?|lows?|peaks?|records?|rally|slump|rout|crisis|buying|purchases?|programme?|program|ceiling|deal|streak|markets?)\\b)';
const TENOR = `(?<![\\w.,\\p{Sc}/–-])(\\d{1,2})[- ](?:year|yr)(?:(?=(?:(?:\\s*,)?\\s*(?:and|or|,)\\s*\\d{1,2}[- ](?:year|yr))*${DEBT})|(?<=\\byields? (?:on|for) (?:the )?(?:benchmark )?(?:U\\.?S\\.? )?\\d{1,2}[- ](?:year|yr))(?![\\w-]))`;
const CURRENCY = { USD: '美元', EUR: '欧元', GBP: '英镑', HKD: '港元', AUD: '澳元', CAD: '加元', NZD: '新西兰元', SGD: '新加坡元' };
const SCALES = [[12, '万亿'], [8, '亿'], [4, '万']];
const PER = { barrel: '桶', ton: '吨', tonne: '吨', hour: '小时' };
const DIGITS = '零一二三四五六七八九';
const size = key => key.slice(key.lastIndexOf(':') + 1);
const digits = text => text.replaceAll(',', '');
const atomOf = (text, kind) => numericEvidenceAtoms(text).find(atom => atom.kind.startsWith(kind));
// "15e11" -> "1.5万亿", "9e5" -> "90万"
function scaled(key) {
  const [, whole, power = '0'] = /^(\d+)(?:e(-?\d+))?$/u.exec(size(key));
  const [shift, label] = SCALES.find(([exponent]) => Number(`${whole}e${power}`) >= 10 ** exponent && Number(power) - exponent >= -2) || [0, ''];
  const exponent = Number(power) - shift;
  if (exponent >= 0) return `${whole}${'0'.repeat(exponent)}${label}`;
  const padded = whole.padStart(1 - exponent, '0');
  return `${padded.slice(0, exponent)}.${padded.slice(exponent)}${label}`;
}
const spoken = count => count === 2 ? '两' : `${count >= 20 ? DIGITS[Math.floor(count / 10)] : ''}${count >= 10 ? '十' : ''}${count % 10 ? DIGITS[count % 10] : ''}`;
// [pattern, match => [form, the everyday wording of the same quantity when it differs]]
const READERS = [
  [new RegExp(TENOR, 'giu'), ([, n]) => Number(n) > 0 && [`${spoken(Number(n))}年期`, `${Number(n)}年期`]],
  [/\b(?:in|for|over|last|past|next|within) (\d{1,2}) years\b(?!['’-]|\s+(?:old|older|younger|of age|ago|or)\b)/giu, ([, n]) => Number(n) > 0 && [`${spoken(Number(n))}年`, `${Number(n)}年`]],
  [/(?<![\w.,\p{Sc}/–-])(\d{1,2})[- ]months?\b(?!-old|\s+(?:old|ago)\b)/giu, ([, n]) => [`${Number(n)}个月`]],
  [/(?<![\w.,\p{Sc}/–-])(\d{1,3})[- ]days?\b(?!-old|\s+(?:old|ago)\b)/giu, ([, n]) => [`${Number(n)}天`]],
  [new RegExp(`${START}(${SIGN}${N})\\s*(?:[Bb]asis [Pp]oints?|bps?)\\b`, 'gu'), ([, n]) => [`${digits(n)}基点`]],
  [new RegExp(`${START}(${SIGN}${N})\\s*percentage points?\\b`, 'giu'), ([, n]) => [`${digits(n)}个百分点`]],
  [new RegExp(`${START}(${SIGN}${N})\\s*%`, 'gu'), ([, n]) => [`${digits(n)}%`]],
  [new RegExp(`${START}(?:US|HK|AU|CA|NZ|[ACS])?[$€£]${N}(?:\\s*(?:trillion|billion|million|thousand|tn|bn|[bmk])(?![\\w–-])|${SHARED}(?:${ENDS}|(?=\\s+(?:an?|per)\\s)))(?:\\s+(?:(per)|an?)\\s+([a-z]+))?`, 'giu'), ([text, per, unit]) => {
    const money = atomOf(text, 'money:'), label = CURRENCY[money?.kind.slice(6)];
    return label && [`${per && PER[unit.toLowerCase()] ? `每${PER[unit.toLowerCase()]}` : ''}${scaled(money.key)}${label}`];
  }],
  [new RegExp(`(?<!\\b(?:[A-Z]{2,3}|Rs\\.?)\\s?)${AFTER_MONEY}${START}${N}\\s+(?:thousand|million|billion|trillion)(?![\\w–-])${MONEY_WORD}${NOUN}`, 'gu'), ([text]) => { const count = atomOf(text, 'scaled-number'); return count && [scaled(count.key)]; }],
  [new RegExp(`(?<!\\b(?:[A-Z]{2,3}|Rs\\.?)\\s?)${AFTER_MONEY}${START}(\\d{1,3}(?:,\\d{3})+)(?![\\w.%–-]\\d?|,\\d|\\s*(?:%|(?:per\\s?cent|pct|basis|percentage|hundred|dozen|thousand|crore|lakh|[mbt]r?illion|[mbt]r?l?n|[A-Za-z])\\b))${MONEY_WORD}${NOUN}`, 'gu'), ([, n]) => [digits(n)]],
  [new RegExp(`(?:[A-Za-z]+ ){0,3}${AFTER_MONEY}${START}(${SIGN}(?:\\d{1,3}(?:,\\d{3})+|\\d+)\\.\\d+)${SHARED}${ENDS}`, 'gu'), ([, n]) => [digits(n)]],
  [new RegExp(`\\b(?:(?:${MONTH})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}|\\d{1,2}\\s+(?:${MONTH})\\.?\\s+\\d{4}|\\d{4}-\\d{2}-\\d{2})\\b`, 'gu'), ([text]) => {
    const date = atomOf(text, 'date'), [year, month, day] = date ? size(date.key).split('-').map(Number) : [];
    return date && [`${year}年${month}月${day}日`];
  }],
  // The contract knows no Chinese form for a day without a year; its month passes.
  [new RegExp(`\\b(${MONTH})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!,?\\s+\\d{4}|[.:,]\\d|%)`, 'gu'), ([, month, day]) => [`${monthOf(month)}月`, `${monthOf(month)}月${Number(day)}日`]],
  [new RegExp(`\\b(?:in|of|during|by|since|through|for|this|last)\\s+(${MONTH})\\b(?!\\.?\\s+\\d{1,2}\\b)`, 'gu'), ([, month]) => [`${monthOf(month)}月`]],
  [new RegExp(`(?<!\\d(?:st|nd|rd|th)?\\s)\\b(${MONTH})\\.?,?\\s((?:19|20)\\d{2})\\b(?![-–,.]\\d|\\s*%)`, 'gu'), ([, month, year]) => [`${year}年${monthOf(month)}月`]],
  [new RegExp(`\\b(?:in|since|until|during|early|late) ((?:19|20)\\d{2})\\b(?![-–,.]\\d|\\s*%|\\s+[a-z]+s\\b)`, 'gu'), ([, year]) => [`${year}年`]],
  // Chinese articles: the figure exactly as written.
  [new RegExp(`(?:\\d{4}年\\s*)?(?<!\\d)\\d{1,2}月\\s*\\d{1,2}日|(?:每(?:桶|吨|千克|小时)\\s*)?${START}${SIGN}${N}\\s*(?:年期|年|个月|月|天|个?基点|个百分点|(?:万亿|亿|百万|万|千)(?:美元|人民币|欧元|英镑|港元|澳元|加元|日元|元)?|美元|人民币|欧元|英镑|港元|澳元|加元|日元|元)(?!\\p{Script=Han}{0,3}(?:元|币|镑|盾|铢|卢比|卢布|法郎|里拉|比索|雷亚尔|兰特))`, 'gu'), ([text]) => [text.replace(/\s+/gu, '')]]
];
// Everything the contract asks of a figure: value, unit, date and, for money, the denominator.
function acceptedBy(evidence) {
  const supported = supportedNumbers(evidence), money = new Set(compoundUnitAtoms(evidence));
  return form => ofrNumericEvidenceAtoms(form).every(atom => isSupportedNumber(atom, supported)) && compoundUnitAtoms(form).every(atom => money.has(atom));
}
// A character that normalization would turn into digits ("4½%", "5²") becomes a
// slash, and no figure is read next to a slash.
const readable = source => String(source).replace(/⁄|[^\p{ASCII}０-９…]/gu, char => char === '⁄' || /\d/u.test(char.normalize('NFKC')) ? '/' : char)
  .normalize('NFKC').replace(/[−‐‒]/gu, '-').replace(/[^\S\n]+/gu, ' ');
// Excerpts are cut to length with "…": the cut may fall inside a figure ("$5…"
// for "$5 trillion") or take the word that says what it is ("5 trillion y…").
const besideCut = (text, start, end) => /\.{3}\s?$/u.test(text.slice(0, start)) || /^[^\n]{0,48}?\.{3}/u.test(text.slice(end, end + 52));
// `evidence` is what the contract compares with, when it is more than the text read.
export function numberForms(source, evidence = source) {
  const text = readable(source), accepted = acceptedBy(evidence), rows = [];
  for (const [pattern, read] of READERS) for (const match of text.matchAll(pattern)) {
    if (besideCut(text, match.index, match.index + match[0].length)) continue;
    const [form, usual = form] = read(match) || [];
    if (form && !rows.some(row => row.form === form && row.usual === usual) && accepted(form)) rows.push({ source: match[0].trim(), form, usual });
  }
  return rows;
}
// Site facts are Chinese and copied as they stand; only articles need the table.
export function numberFormGuide(input) {
  return (input?.newsContext?.stories || []).filter(isUsableNews).map(story => ({ id: story.id, reportDate: story.publishedAt?.slice(0, 10) || null,
    forms: Object.fromEntries(numberForms(`${story.title}\n${story.snippet || ''}`, storyEvidence(story)).map(row => [row.source, row.form])) }));
}

// A figure with its unit, as a Chinese draft writes it; the low end of a range
// takes the unit that follows the high end.
const UNIT = '年期|年|个月|月|日|天|个?季度|个?基点|个百分点|%|(?:万亿|亿|百万|万|千)?\\s*(?:美元|人民币|欧元|英镑|港元|澳元|加元|日元|新西兰元|新加坡元|元)?';
const WRITTEN = new RegExp(`(?:\\d{4}年\\s*)?(?<!\\d)\\d{1,2}月\\s*\\d{1,2}日|\\d{4}-\\d{2}-\\d{2}|(?<![\\d.,])(?:(?:US|HK|AU|CA|NZ|[ACS])?[$€£]\\s*)?${SIGN}${N}(?:\\s*(?=[-–—至到]\\s*${N}\\s*(${UNIT}))|\\s*(?:${UNIT}))`, 'gu');
// The same digits of another unit (ten years, October, ten per cent) are another quantity.
function quantity(text) {
  const written = text.replace(/\s+/gu, '');
  const value = size(numericEvidenceAtoms(/[+-]?[\d.,]+/u.exec(written)?.[0])[0]?.key || '');
  const unit = /(?:年期|年|个月|基点)$/u.exec(written)?.[0];
  if (unit) return `${unit}:${value}`;
  const atom = numericEvidenceAtoms(written)[0];
  return atom?.key.replace(/^(?:scaled-)?number:/u, 'count:');
}
// Each place a refused figure appears in the field, with the form of the same
// quantity among `rows`, the numberForms() of the cited sources.
export function refusedFigures(atom, value, rows) {
  const spelledOut = /^unparsed/u.test(atom.kind) && atom.key.replace(/^[^:]*:/u, '');
  if (spelledOut) return value.includes(spelledOut) ? [{ written: spelledOut, at: value.indexOf(spelledOut), forms: [], spelledOut: true }] : [];
  const found = new Map();
  for (const match of value.matchAll(WRITTEN)) {
    const written = match[0].trim();
    // "10年美债" is the tenor; "10年来" is not.
    const bond = /年$/u.test(written) && /^(?:美国国债|[国美英德日]债|债(?:券|息))/u.test(value.slice(match.index + match[0].length))
      && !/(?:过去|近|未来|前|后|最近|这|超过|长达|为期)的?\s*$/u.test(value.slice(0, match.index));
    const full = `${written}${match[1] || (bond ? '期' : '')}`;
    if (found.has(written) || !ofrNumericEvidenceAtoms(full).some(candidate => candidate.key === atom.key)) continue;
    found.set(written, { written, at: match.index, forms: [...new Set(rows.filter(row => quantity(row.usual) === quantity(full)).map(row => row.form))] });
  }
  return [...found.values()];
}
