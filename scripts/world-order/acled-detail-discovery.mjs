import { parseAcledMonthlyFilename } from './acled-monthly-filename.mjs';
import { selectWeeklyFiles } from './acled-weekly-coverage.mjs';

// Exact detail routes observed on the official aggregated directory, 2026-09-17.
// Never enumerate dates, routes, or files; this operation reads HTML only.
export const DETAIL_PAGES = Object.freeze([
  ['monthly','political_violence_events_by_country-year','number-political-violence-events-country-year'],
  ['monthly','political_violence_events_by_country-month-year','number-political-violence-events-country-month-year'],
  ['monthly','demonstration_events_by_country-year','number-demonstration-events-country-year'],
  ['monthly','reported_fatalities_by_country-year','number-reported-fatalities-country-year'],
  ['monthly','reported_civilian_fatalities_by_country-year','number-reported-civilian-fatalities-direct-targeting-country-year'],
  ['monthly','events_targeting_civilians_by_country-year','number-events-targeting-civilians-country-year'],
  ['weekly','Africa','aggregated-data-africa'],
  ['weekly','Asia-Pacific','aggregated-data-asia-pacific'],
  ['weekly','Europe-Central-Asia','aggregated-data-europe-and-central-asia'],
  ['weekly','Latin-America-the-Caribbean','aggregated-data-latin-america-caribbean'],
  ['weekly','Middle-East','aggregated-data-middle-east'],
  ['weekly','US-and-Canada','aggregated-data-united-states-canada'],
].map(([kind,identity,route])=>Object.freeze({kind,identity,url:`https://acleddata.com/aggregated/${route}`})));

export function extractDetailLink(html, page) {
  if (typeof html !== 'string' || Buffer.byteLength(html) > 1048576 || !DETAIL_PAGES.includes(page)) throw new Error('detail_invalid');
  const found = new Set();
  // Accept quoted static paths in attributes or JSON. No JS execution, HTML storage,
  // entity decoding, arbitrary host, query, encoded path or redirect traversal.
  for (const match of html.replace(/\\\//gu,'/').matchAll(/["']((?:https:\/\/acleddata\.com)?\/system\/files\/[^"'<>\s]{1,1024})["']/gu)) {
    const url = match[1].startsWith('/') ? `https://acleddata.com${match[1]}` : match[1];
    if (!/^https:\/\/acleddata\.com\/system\/files\/\d{4}-(?:0[1-9]|1[0-2])\/[A-Za-z0-9_.-]+\.xlsx$/u.test(url)) continue;
    const filename = url.slice(url.lastIndexOf('/')+1);
    if (page.kind === 'monthly') {
      if (parseAcledMonthlyFilename(filename)?.slug === page.identity) found.add(url);
    } else {
      try { if (selectWeeklyFiles([filename])[0]?.region === page.identity) found.add(url); } catch { /* Invalid source dates cannot qualify. */ }
    }
  }
  if (found.size !== 1) throw new Error('link_missing_or_ambiguous');
  return [...found][0];
}
