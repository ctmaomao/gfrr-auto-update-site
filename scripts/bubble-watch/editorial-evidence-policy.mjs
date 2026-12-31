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
// A publisher's own reporting sits on its main site or a listed edition. Other subdomains
// (sponsor studios, communities, data feeds) carry its name but not its reporting.
const PUBLISHER_EDITIONS = Object.freeze(['global.morningstar.com']);
const NOT_REPORTING_PATH = /\/(?:community|forum|comments|sponsored(?:-content)?|partner-?content|paid-?post|advertorials?|brand-?features|plus|press-releases?)(?:\/|$)/iu;
// The dateline of a distributed release, wherever it is hosted.
const RELEASE_DATELINE = /\((?:BUSINESS WIRE|GLOBE ?NEWSWIRE|ACCESS ?(?:NEWS)?WIRE)\)|\/ ?(?:PRNewswire(?:-[a-z]+)?|ACCESS ?(?:NEWS)?WIRE) ?\//iu;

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
function isReportingPage({ url, domain, snippet }) {
  try {
    return (Object.hasOwn(PUBLISHERS, domain) || PUBLISHER_EDITIONS.includes(domain))
      && !NOT_REPORTING_PATH.test(new URL(url).pathname) && !RELEASE_DATELINE.test(String(snippet || ''));
  } catch { return false; }
}
// A company release or sponsor page is not a report, whoever hosts it. Remove it before the
// story to show is chosen, by address: another excerpt of the same page may lack the dateline.
export function reportsOnly(rows) {
  const releases = new Set(rows.filter((row) => (publisherName(row.domain)
    ? !isReportingPage(row) : RELEASE_DATELINE.test(String(row.snippet || '')))).map((row) => row.url));
  return rows.filter((row) => !releases.has(row.url));
}
export function validMediaStory(story, { metadataOnly = false } = {}) {
  const name = publisherName(story?.domain);
  try {
    const url = new URL(story.url);
    return Boolean(name) && url.hostname.replace(/^www\./u, '') === story.domain
      && isReportingPage(story)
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
  if (!Object.values(PUBLISHERS).includes(sourceName)) return false;
  const alias = Object.hasOwn(PUBLISHER_ALIASES, sourceName) ? `|${PUBLISHER_ALIASES[sourceName].replace('社', '社?')}` : '';
  // Whole words only: "FT" must not match inside SWIFT or DRAFT.
  return new RegExp(`(?<![a-z])(?:${sourceName.replace('The Wall', 'Wall')}${alias})(?![a-z])`, 'iu').test(text);
}
