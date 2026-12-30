import { excerptEligibility, evidenceEligibility } from '../lib/editorial-news-hygiene.mjs';
export { excerptEligibility } from '../lib/editorial-news-hygiene.mjs';
// Exact reviewed publishers; reputation is distinct from independent corroboration.
const PUBLISHERS = Object.freeze({
  'morningstar.com': 'Morningstar', 'ft.com': 'Financial Times',
  'bloomberg.com': 'Bloomberg', 'cnbc.com': 'CNBC',
  'reuters.com': 'Reuters', 'wsj.com': 'The Wall Street Journal',
  'theinformation.com': 'The Information'
});
const OFFICIAL = Object.freeze([
  'sec.gov', 'justice.gov', 'oag.ca.gov', 'federalreserve.gov',
  'nvidia.com', 'microsoft.com', 'aboutamazon.com', 'amazon.com', 'abc.xyz',
  'investor.fb.com', 'meta.com', 'openai.com', 'anthropic.com', 'oracle.com', 'amd.com', 'broadcom.com'
]);
// Retrieval targeting only; returned stories still need every evidence gate below.
export const EDITORIAL_SEARCH_DOMAINS = Object.freeze([...Object.keys(PUBLISHERS), ...OFFICIAL]);

// Chinese or short names a draft may use for a registered publisher.
export const PUBLISHER_ALIASES = Object.freeze({
  'The Wall Street Journal': '(?:WSJ|华尔街日报)',
  'Financial Times': '(?:FT|金融时报)',
  Morningstar: '晨星',
  Reuters: '路透社',
  Bloomberg: '彭博社'
});
export const PUBLISHER_DOMAINS = Object.freeze(Object.keys(PUBLISHERS));

const domainMatches = (domain, suffix) => domain === suffix || domain.endsWith(`.${suffix}`);
export function publisherName(domain = '') {
  return Object.entries(PUBLISHERS).find(([suffix]) => domainMatches(domain, suffix))?.[1] || null;
}
export function isOfficialDomain(domain = '') {
  return OFFICIAL.some((suffix) => domainMatches(domain, suffix));
}
export function contentScope(story) {
  return excerptEligibility(story).eligible ? 'excerpt' : 'title_only';
}
export function isUsableNews(story) {
  return ['official', 'cross_checked', 'attributed_media'].includes(story?.evidenceStatus)
    && story?.contentScope !== 'title_only' && evidenceEligibility(story).eligible;
}
export function isLimitedEvidence(input) {
  return input?.newsContext?.coverageMode === 'limited_single_search'
    || (input?.newsContext?.stories || []).filter(isUsableNews).length < 2;
}
export function validMediaStory(story, { metadataOnly = false } = {}) {
  const name = publisherName(story?.domain);
  try {
    const url = new URL(story.url);
    return Boolean(name) && url.hostname.replace(/^www\./u, '') === story.domain
      && !/\/(?:community|forum|comments|sponsored)(?:\/|$)/iu.test(url.pathname)
      && story.contentScope === 'excerpt'
      && (metadataOnly || (String(story.snippet || '').length >= 80 && evidenceEligibility(story).eligible))
      && story.sourceName === name && Number.isFinite(Date.parse(story.publishedAt));
  } catch { return false; }
}
// Macro stories carry no contentScope field; the rule for a named publisher's excerpt is the same.
export function isNamedMediaExcerpt(story) {
  return validMediaStory({ ...story, contentScope: contentScope(story) });
}
export function namesPublisher(text, sourceName) {
  return text.includes(sourceName) || (Object.hasOwn(PUBLISHER_ALIASES, sourceName) && new RegExp(PUBLISHER_ALIASES[sourceName].replace('社', '社?'), 'u').test(text));
}
