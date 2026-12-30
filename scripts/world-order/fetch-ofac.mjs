import {
  buildEmptySummary,
  buildSourceResult,
  clampConfidence,
  fetchTextWithTimeout,
  isoNow,
  normalizeErrorMessage,
  sanitizeStringArray,
  withPreviousSummaryOnFailure
} from './normalize-world-order-inputs.mjs';

// The list behind https://ofac.treasury.gov/recent-actions. Since the December 2026 redesign the page
// itself is an empty shell that loads this file in the browser.
const DEFAULT_OFAC_RECENT_ACTIONS_URL = 'https://ofac.treasury.gov/recent-actions/index.json';
const ALLOWED_OFAC_HOSTS = new Set(['ofac.treasury.gov']);

function normalizeOfacUrl(value) {
  const url = new URL(value || DEFAULT_OFAC_RECENT_ACTIONS_URL);
  if (url.protocol !== 'https:' || !ALLOWED_OFAC_HOSTS.has(url.hostname)) {
    throw new Error(`OFAC recentActionsUrl is not allowlisted: ${url.origin}`);
  }
  return url.toString();
}

// One page of the list, which is what the counts and the scoring thresholds have always been based on.
const PAGE_SIZE = 10;
// OFAC has not gone longer than 19 days without an action since 2018. A longer silence means the file
// is no longer being updated.
const MAX_NEWEST_ACTION_AGE_DAYS = 45;
// The old page parser also counted the page's own fixed titles: these five category links and three
// more that match no keyword. The scoring weights were set with them included, so they are still
// counted. Rebuilding the published readings of May to December 2026 this way gives the same numbers.
const PAGE_CATEGORY_TITLES = ['Enforcement Actions', 'General Licenses', 'Miscellaneous', 'Regulations and Guidance', 'Sanctions List Updates'];
const OTHER_PAGE_TITLES = 3;
export const FIXED_PAGE_TITLES = PAGE_CATEGORY_TITLES.length + OTHER_PAGE_TITLES;

const recentEnough = (ageDays) => ageDays >= -1 && ageDays <= MAX_NEWEST_ACTION_AGE_DAYS;

// Returns the newest page of actions, or throws: a layout change must never pass as a quiet day.
export function parseRecentActions(text, nowMs = Date.now()) {
  let rows;
  try { rows = JSON.parse(text); } catch { throw new Error('OFAC recent actions: response is not JSON'); }
  if (!Array.isArray(rows)) throw new Error('OFAC recent actions: response is not a list');
  const actions = rows.flatMap((row) => {
    const title = typeof row?.title === 'string' ? row.title.replace(/\s+/gu, ' ').trim() : '';
    const time = /^\d{4}-\d{2}-\d{2}$/u.test(row?.date || '') ? Date.parse(`${row.date}T00:00:00Z`) : NaN;
    return title && Number.isFinite(time) ? [{ title, date: row.date, time }] : [];
  }).sort((left, right) => right.time - left.time).slice(0, PAGE_SIZE);
  if (actions.length < PAGE_SIZE) throw new Error(`OFAC recent actions: only ${actions.length} usable entries`);
  const ageDays = (nowMs - actions[0].time) / 86_400_000;
  if (!recentEnough(ageDays)) throw new Error(`OFAC recent actions: newest entry ${actions[0].date} is out of range`);
  return actions;
}

function formatActionDate(time) {
  return new Date(time).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: '2-digit', timeZone: 'UTC' });
}

// A failed read may reuse the last good summary only while its newest action is recent enough to pass a live read.
function reusableSource(previousSource, nowMs = Date.now()) {
  const newest = Date.parse(`${previousSource?.summary?.lastUpdated} UTC`);
  return recentEnough((nowMs - newest) / 86_400_000) ? previousSource : null;
}

function countMatching(titles, pattern) {
  return titles.filter((title) => pattern.test(title)).length;
}

export async function fetchOfacSummary({ config = {}, previousSource = null } = {}) {
  if (config.enabled === false) {
    return buildSourceResult({
      enabled: false,
      status: 'disabled',
      summary: buildEmptySummary({
        recentActionsCount: 0,
        listUpdatesCount: 0,
        enforcementActionsCount: 0,
        guidanceCount: 0,
        highRiskPrograms: [],
        lastUpdated: null,
        sourceFreshness: 'not-applicable'
      })
    });
  }

  try {
    const url = normalizeOfacUrl(config.recentActionsUrl);
    const timeoutMs = Number.isFinite(config.timeoutMs) ? config.timeoutMs : 9000;
    const response = await fetchTextWithTimeout(url, timeoutMs);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const actions = parseRecentActions(response.text);
    const titles = [...new Set([...actions.map((action) => action.title), ...PAGE_CATEGORY_TITLES])];
    const recentActionsCount = titles.length + OTHER_PAGE_TITLES;
    const listUpdatesCount = countMatching(titles, /sanctions list|sdn|list update|designation|designat/iu);
    const enforcementActionsCount = countMatching(titles, /enforcement|settlement|penalt/iu);
    const guidanceCount = countMatching(titles, /general license|guidance|regulation|faq|directive/iu);
    const programs = ['Russia', 'Iran', 'North Korea', 'Syria', 'Cyber', 'Terrorism', 'Venezuela', 'Belarus', 'China'];
    const text = titles.join(' ');
    const highRiskPrograms = sanitizeStringArray(programs.filter((program) => text.toLowerCase().includes(program.toLowerCase())));
    const lastUpdated = formatActionDate(actions[0].time);

    const summary = {
      recentActionsCount,
      listUpdatesCount,
      enforcementActionsCount,
      guidanceCount,
      highRiskPrograms,
      lastUpdated,
      sourceFreshness: 'fresh',
      errors: []
    };

    return buildSourceResult({
      enabled: true,
      status: 'ok',
      lastFetchedAt: isoNow(),
      summary,
      evidence: [
        {
          labelZh: 'OFAC 近期制裁与执法活动',
          source: 'OFAC Recent Actions',
          summary: `取官网最近 ${actions.length} 条行动（最新 ${actions[0].date}）。沿用原页面计数口径，含 ${FIXED_PAGE_TITLES} 个固定栏目标题：近期行动 ${recentActionsCount}、清单更新 ${listUpdatesCount}、执法 ${enforcementActionsCount}。`,
          value: recentActionsCount,
          direction: 'up',
          confidence: 0.7
        }
      ],
      confidence: clampConfidence(0.7)
    });
  } catch (err) {
    const reused = reusableSource(previousSource);
    console.log(`::warning::World Order OFAC list not read (${normalizeErrorMessage(err)}); ${reused ? `keeping the reading of ${reused.lastFetchedAt}` : 'no earlier reading recent enough to keep'}.`);
    return withPreviousSummaryOnFailure({
      sourceKey: 'OFAC',
      status: 'error',
      error: err instanceof Error ? err.message : String(err),
      previousSource: reused,
      emptySummary: buildEmptySummary({
        recentActionsCount: 0,
        listUpdatesCount: 0,
        enforcementActionsCount: 0,
        guidanceCount: 0,
        highRiskPrograms: [],
        lastUpdated: null,
        sourceFreshness: 'error'
      })
    });
  }
}
