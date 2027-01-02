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

// The contract compares how a figure is written as well as its value: against
// "10-year", "10年期" is refused. On 2027-01-02 every unsupported figure fitted
// that pattern. So the prompt lists, per source, Chinese forms that do pass.
// A form is offered only after the contract's own comparison accepts it.
const CURRENCY = { USD: '美元', EUR: '欧元', GBP: '英镑', CNY: '元', HKD: '港元', AUD: '澳元', CAD: '加元', NZD: '新西兰元', SGD: '新加坡元', JPY: '日元' };
const SCALES = [[12, '万亿'], [8, '亿'], [4, '万']];
const DIGITS = '零一二三四五六七八九';
const size = key => key.slice(key.lastIndexOf(':') + 1);
// "425e-2" -> "4.25", "9e5" -> "900000"; `shift` moves the decimal point left.
function plain(value, shift = 0) {
  const [, sign, digits, power = '0'] = /^(-?)(\d+)(?:e(-?\d+))?$/u.exec(value);
  const exponent = Number(power) - shift;
  if (exponent >= 0) return `${sign}${digits}${'0'.repeat(exponent)}`;
  const padded = digits.padStart(1 - exponent, '0');
  return `${sign}${padded.slice(0, exponent)}.${padded.slice(exponent)}`;
}
function scaled(value, minimum) {
  const amount = Math.abs(Number(value));
  const [shift, label] = SCALES.find(([power]) => amount >= 10 ** power && power >= minimum) || [0, ''];
  return `${plain(value, shift)}${label}`;
}
const spokenYears = count => count === 2 ? '两' : `${count >= 20 ? DIGITS[Math.floor(count / 10)] : ''}${count >= 10 ? '十' : ''}${count % 10 ? DIGITS[count % 10] : ''}`;
function render(atom) {
  const value = size(atom.key);
  if (atom.alternateKey) return [`${atom.number}基点`];
  if (atom.kind.startsWith('money:')) return CURRENCY[atom.kind.slice(6)] ? [`${scaled(value, 4)}${CURRENCY[atom.kind.slice(6)]}`] : [];
  if (atom.kind === 'date') {
    const [year, month, day] = value.split('-').map(Number);
    return [`${year}年${month}月${day}日`, `${month}月${day}日`];
  }
  if (atom.kind === 'month-day') { const [month, day] = value.split('-').map(Number); return [`${month}月${day}日`]; }
  const suffix = { number: '', percent: '%', 'percentage-point': '个百分点', year: '年', month: '月', day: '天' }[atom.kind];
  if (suffix !== undefined) return [`${plain(value)}${suffix}`];
  return atom.kind === 'scaled-number' ? [scaled(value, 4)] : [];
}
// What a figure measures. Equal digits of another family (ten years, October)
// are a different statement and are never suggested as a rewording.
const familyOf = (atom, unit) => /基点$/u.test(unit) ? 'basis-point' : atom.kind === 'scaled-number' ? 'number' : atom.kind;
const MONTH_DAY = /\b(Jan|Feb|Mar|Apr|May|June?|July?|Aug|Sept?|Oct|Nov|Dec)([a-z]*\.?)\s+\d{1,2}(?:st|nd|rd|th)?\b(?!,?\s+\d{4})/gu;
export function numberForms(evidence) {
  const text = String(evidence).normalize('NFKC');
  const forms = [];
  // A bare figure is misleading without the word after it, and that word has no
  // accepted digit form: spell tenors, drop "0.3 percent" and a day without a year.
  const rest = text.replace(/\b(\d{1,2})(-|\s)years?\b(-old)?/giu, (_raw, count, joint, age) => {
    if (!age && Number(count) > 0) forms.push({ form: `${spokenYears(Number(count))}年${joint === '-' ? '期' : ''}`, family: 'year', value: size(numericEvidenceAtoms(count)[0].key) });
    return ' ';
  }).replace(/[+-]?\d[\d,.]*\s*per\s?cent\b/giu, ' ').replace(MONTH_DAY, '$1$2 ');
  for (const atom of ofrNumericEvidenceAtoms(rest)) {
    if (atom.kind.startsWith('invalid') || atom.kind === 'identifier' || atom.kind === 'unparsed-financial') continue;
    for (const form of render(atom)) forms.push({ form, family: familyOf(atom, atom.alternateKey ? '基点' : ''), value: atom.alternateKey ? size(numericEvidenceAtoms(atom.number)[0].key) : size(atom.key) });
  }
  const supported = supportedNumbers(text);
  return forms.filter(({ form }, index) => forms.findIndex(other => other.form === form) === index
    && ofrNumericEvidenceAtoms(form).every(atom => isSupportedNumber(atom, supported)));
}
// OFR readings are shown by the program, so their figures are not offered.
export function numberFormGuide(input) {
  return [
    ...(input?.structuredFacts || []).filter(fact => !fact.id?.startsWith('fact:ofr:'))
      .map(fact => ({ id: fact.sourceRefIds[0], forms: numberForms(fact.factZh).map(row => row.form) })),
    ...(input?.newsContext?.stories || []).filter(isUsableNews)
      .map(story => ({ id: story.id, reportDate: story.publishedAt?.slice(0, 10) || null, forms: numberForms(`${story.title} ${story.snippet || ''}`).map(row => row.form) }))
  ];
}
// For one refused figure, with the text it was written as: the same quantity the
// way the cited sources allow it.
export function sameQuantityForms(atom, written, evidence) {
  const value = atom.alternateKey ? size(numericEvidenceAtoms(atom.number)[0].key) : size(atom.key);
  const family = familyOf(atom, written);
  return numberForms(evidence).filter(row => row.value === value && row.family === family).map(row => row.form);
}
