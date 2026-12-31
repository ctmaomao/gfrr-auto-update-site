import { compactNewsStory, evidenceEligibility, independentSupportDomains } from '../lib/editorial-news-hygiene.mjs';
import { canConfirmStory, contentScope, isOfficialDomain, isUsableNews, publisherName, validMediaStory } from './editorial-evidence-policy.mjs';
import { createHash } from 'node:crypto';

import { EDITORIAL_TOPICS, NEWS_DISCOVERY_SCHEMA } from './weekly-editorial-contract.mjs';

export const WEEKLY_EDITORIAL_QUERIES = Object.freeze({
  ai_capex_earnings: '(AI OR artificial intelligence) (capex OR "capital expenditure") earnings cloud data center',
  ai_financing_credit: '(AI OR artificial intelligence) financing debt credit facility data center startup',
  ai_demand_fundamentals: '(AI OR artificial intelligence) demand revenue backlog adoption enterprise earnings',
  market_structure_valuation: '(AI stocks OR semiconductor stocks) valuation breadth concentration market',
  macro_policy: '(AI stocks OR technology stocks) Federal Reserve rates inflation policy',
  accounting_regulatory: '(AI OR artificial intelligence) accounting SEC DOJ investigation disclosure regulation'
});

export const LIMITED_SEARCH_DISCLOSURE = '本期仅有一个完整健康的搜索渠道，新闻覆盖受限；搜索渠道不等于独立来源，现有摘要不代表充分核实。';

export function healthyWeeklySearchProviders(discovery) {
  return ['tavily', 'brave'].filter(provider => {
    const status = discovery?.sourceStatus?.[provider];
    return status?.status === 'ok' && status.successCount === EDITORIAL_TOPICS.length && status.failureCount === 0;
  });
}

function qualifiedLimitedSearchExcerpt(story, discovery) {
  if (contentScope(story) !== 'excerpt' || String(story?.snippet || '').trim().length < 80) return false;
  if (!Number.isFinite(Date.parse(story?.publishedAt))) return false;
  const date = story.publishedAt.slice(0, 10);
  return date >= discovery.windowStart && date <= discovery.windowEnd;
}

export function usableLimitedSearchStory(story, discovery) {
  if (!isUsableNews(story) || !qualifiedLimitedSearchExcerpt(story, discovery)) return false;
  // Every contributing row must come from a fully healthy channel; membership
  // alone cannot prove which row supplied a merged excerpt or corroborating domain.
  if (!Array.isArray(story.providers) || story.providers.length === 0
    || !story.providers.every(provider => healthyWeeklySearchProviders(discovery).includes(provider))) return false;
  if (story.evidenceStatus === 'official' && !isOfficialDomain(story.domain)) return false;
  if (story.evidenceStatus === 'cross_checked' && (!Array.isArray(story.supportingDomains)
    || new Set(story.supportingDomains).size < 2 || !story.supportingDomains.includes(story.domain))) return false;
  try { if (new URL(story.url).hostname.replace(/^www\./u, '') !== story.domain) return false; } catch { return false; }
  return story.evidenceStatus !== 'attributed_media' || validMediaStory(story);
}

export function assessWeeklyEditorialNewsReadiness(discovery) {
  const providers = ['tavily', 'brave'].map(provider => discovery?.sourceStatus?.[provider] || {});
  const providerStatuses = providers.map(status => status.status || 'missing');
  const healthyProviders = healthyWeeklySearchProviders(discovery);
  const searchProvidersHealthy = healthyProviders.length === 2;
  const stories = Array.isArray(discovery?.stories) ? discovery.stories : [];
  const credibleCount = stories.filter(isUsableNews).length;
  const limitedCredibleCount = stories.filter(story => usableLimitedSearchStory(story, discovery)).length;
  const actualLiveCount = providers.filter(status => ['ok', 'partial'].includes(status.status)).length;
  const countConsistent = discovery?.liveProviderCount === actualLiveCount;
  const degraded = healthyProviders.length === 1 && countConsistent && limitedCredibleCount >= 1;
  const editorialReady = ['ok', 'partial'].includes(discovery?.status) && countConsistent
    && ((searchProvidersHealthy && credibleCount >= 1) || (degraded && discovery.status === 'partial'));
  let reason = null;
  if (credibleCount === 0 && searchProvidersHealthy && countConsistent) reason = 'no_credible_news';
  else if (!searchProvidersHealthy && !degraded) reason = 'search_provider_unhealthy';
  else if (!countConsistent) reason = 'provider_count_inconsistent';
  else if (credibleCount === 0) reason = 'credible_news_required';
  else if (!editorialReady) reason = 'discovery_status_not_ready';
  return {
    editorialReady,
    expectedSkip: credibleCount === 0 && searchProvidersHealthy && countConsistent && discovery?.status === 'insufficient',
    reason, storyCount: stories.length, credibleCount, limitedCredibleCount, providerStatuses,
    searchProvidersHealthy, healthyProviders, coverageMode: degraded ? 'limited_single_search' : 'dual_search',
    ...(degraded ? { disclosure: LIMITED_SEARCH_DISCLOSURE } : {})
  };
}

const TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'mc_cid',
  'mc_eid',
  'ref',
  'ref_src',
  'source'
]);

function compactText(value, maxLength) {
  const text = String(value || '').replace(/\s+/gu, ' ').trim();
  if (!text) return null;
  return text.length <= maxLength ? text : `${text.slice(0, maxLength - 1)}…`;
}

export function canonicalizeNewsUrl(value) {
  try {
    const parsed = new URL(String(value || '').trim());
    if (parsed.protocol !== 'https:') return null;
    parsed.hash = '';
    parsed.hostname = parsed.hostname.toLowerCase().replace(/^www\./u, '');
    for (const key of [...parsed.searchParams.keys()]) {
      if (key.toLowerCase().startsWith('utm_') || TRACKING_PARAMS.has(key.toLowerCase())) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.searchParams.sort();
    parsed.pathname = parsed.pathname.replace(/\/{2,}/gu, '/').replace(/\/$/u, '') || '/';
    return parsed.toString();
  } catch {
    return null;
  }
}

export function newsDomain(value) {
  try {
    return new URL(value).hostname.toLowerCase().replace(/^www\./u, '');
  } catch {
    return null;
  }
}

function titleTokens(value) {
  return new Set(String(value || '')
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/u)
    .filter((token) => token.length >= 2));
}

export function titleFingerprint(value) {
  const normalized = [...titleTokens(value)].sort().join(' ');
  return createHash('sha256').update(normalized).digest('hex').slice(0, 16);
}

function titleSimilarity(left, right) {
  const leftTokens = titleTokens(left);
  const rightTokens = titleTokens(right);
  if (leftTokens.size === 0 || rightTokens.size === 0) return 0;
  const intersection = [...leftTokens].filter((token) => rightTokens.has(token)).length;
  const union = new Set([...leftTokens, ...rightTokens]).size;
  return intersection / union;
}

function parsePublishedAt(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Date.parse(value.trim());
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

export function normalizeProviderStory(raw) {
  if (!raw || !EDITORIAL_TOPICS.includes(raw.topic) || !['tavily', 'brave'].includes(raw.provider)) return null;
  const url = canonicalizeNewsUrl(raw.url);
  const title = compactText(raw.title, 220);
  const domain = newsDomain(url);
  if (!url || !title || !domain) return null;
  return {
    provider: raw.provider,
    topic: raw.topic,
    title,
    titleFingerprint: titleFingerprint(title),
    url,
    domain,
    publishedAt: parsePublishedAt(raw.publishedAt),
    snippet: compactNewsStory(raw, 360).snippet,
    searchScore: Number.isFinite(raw.searchScore) ? raw.searchScore : null
  };
}

function sameStory(left, right) {
  return left.url === right.url
    || left.titleFingerprint === right.titleFingerprint
    || titleSimilarity(left.title, right.title) >= 0.72;
}

function clusterStories(rows) {
  const clusters = [];
  for (const row of rows) {
    const match = clusters.find((cluster) => cluster.topic === row.topic && cluster.rows.some((item) => sameStory(item, row)));
    if (match) match.rows.push(row);
    else clusters.push({ topic: row.topic, rows: [row] });
  }
  return clusters;
}

function preferredClusterRow(rows) {
  return [...rows].sort((left, right) => {
    const officialDelta = Number(isOfficialDomain(right.domain)) - Number(isOfficialDomain(left.domain));
    if (officialDelta !== 0) return officialDelta;
    const dateDelta = String(right.publishedAt || '').localeCompare(String(left.publishedAt || ''));
    if (dateDelta !== 0) return dateDelta;
    return Number(right.searchScore || 0) - Number(left.searchScore || 0);
  })[0];
}

function stableStoryId(topic, title, url) {
  const digest = createHash('sha256').update(`${topic}\n${title}\n${url}`).digest('hex').slice(0, 14);
  return `news:${topic}:${digest}`;
}

function storyFromCluster(cluster) {
  const preferred = preferredClusterRow(cluster.rows);
  const providers = [...new Set(cluster.rows.map((row) => row.provider))].sort();
  const official = cluster.rows.some((row) => isOfficialDomain(row.domain));
  const supportingDomains = independentSupportDomains([preferred, ...cluster.rows.filter(row => row !== preferred)]
    .filter(row => official || canConfirmStory(row)));
  const confirmed = supportingDomains.length >= 2 && supportingDomains.includes(preferred.domain);
  const scope = contentScope(preferred);
  const sourceName = publisherName(preferred.domain) || preferred.domain;
  const media = validMediaStory({ ...preferred, contentScope: scope, sourceName });
  const evidenceStatus = scope !== 'excerpt' ? 'discovery_only' : official ? 'official' : confirmed ? 'cross_checked' : media ? 'attributed_media' : 'discovery_only';
  return {
    id: stableStoryId(cluster.topic, preferred.title, preferred.url),
    topic: cluster.topic,
    title: preferred.title,
    url: preferred.url,
    domain: preferred.domain,
    publishedAt: preferred.publishedAt,
    snippet: preferred.snippet,
    providers,
    supportingDomains,
    evidenceStatus,
    contentScope: scope,
    sourceName
  };
}

export function buildNewsDiscovery({ rawStories, sourceStatus, generatedAt, windowStart, windowEnd }) {
  const healthyProviders = healthyWeeklySearchProviders({ sourceStatus });
  // Filter before clustering so a failed channel cannot donate the preferred
  // excerpt, official label or extra supporting domain to a healthy-channel hit.
  const admittedRows = healthyProviders.length === 1
    ? (Array.isArray(rawStories) ? rawStories : []).filter(row => healthyProviders.includes(row?.provider))
    : (Array.isArray(rawStories) ? rawStories : []);
  const normalized = admittedRows
    .map(normalizeProviderStory)
    .filter(Boolean);
  // A rejected hit remains discovery-only diagnostics, but cannot contribute a
  // domain, title bridge, preferred excerpt or official label to a trusted cluster.
  const limitedSearch = healthyProviders.length === 1;
  const qualifiedRows = normalized.filter(row => evidenceEligibility(row).eligible
    && (!limitedSearch || qualifiedLimitedSearchExcerpt(row, { windowStart, windowEnd })));
  const rejectedRows = normalized.filter(row => !qualifiedRows.includes(row));
  const candidates = [
    ...clusterStories(qualifiedRows).map(storyFromCluster),
    ...clusterStories(rejectedRows).map(cluster => ({ ...storyFromCluster(cluster), evidenceStatus: 'discovery_only' }))
  ];
  const stories = candidates
    .filter((story, index) => candidates.findIndex(candidate => candidate.id === story.id) === index)
    .map((story) => story.evidenceStatus === 'attributed_media' && (story.publishedAt.slice(0, 10) < windowStart || story.publishedAt.slice(0, 10) > windowEnd) ? { ...story, evidenceStatus: 'discovery_only' } : story)
    .sort((left, right) => {
      const statusRank = { official: 0, cross_checked: 1, attributed_media: 2, discovery_only: 3 };
      return statusRank[left.evidenceStatus] - statusRank[right.evidenceStatus]
        || String(right.publishedAt || '').localeCompare(String(left.publishedAt || ''));
    })
    .filter((story, index, all) => all.slice(0, index).filter((item) => item.topic === story.topic).length < 5)
    .slice(0, 30);

  const statuses = sourceStatus || {};
  const liveProviderCount = ['tavily', 'brave'].filter((provider) => ['ok', 'partial'].includes(statuses[provider]?.status)).length;
  const fullProviderCount = ['tavily', 'brave'].filter((provider) => statuses[provider]?.status === 'ok').length;
  const usableCount = stories.filter(isUsableNews).length;
  const status = fullProviderCount === 2 && usableCount >= 2
    ? 'ok'
    : liveProviderCount > 0 && usableCount > 0
      ? 'partial'
      : 'insufficient';
  const dataGaps = [];
  if (liveProviderCount < 2) dataGaps.push('新闻发现未获得 Tavily 与 Brave 两个索引的完整成功响应。');
  if (usableCount === 0) dataGaps.push('本周期未形成可用的官方、跨来源确认或专业媒体摘要证据。');
  if (usableCount === 1) dataGaps.push('本周期仅形成 1 条可用新闻证据；采用简版判读并披露新闻覆盖限制。');
  if (stories.some((story) => story.evidenceStatus === 'attributed_media')) dataGaps.push('专业媒体摘要仅支持注明出处的报道或机构观点，不代表独立核实；不得补写未提供的正文。');
  if (stories.some((story) => story.contentScope === 'title_only')) dataGaps.push('部分候选仅有标题或订阅提示，不用于正文事实推断。');
  if (stories.some((story) => story.evidenceStatus === 'discovery_only')) dataGaps.push('部分搜索结果仅为 discovery_only，不得单独支撑事实性判断。');

  return {
    schemaVersion: NEWS_DISCOVERY_SCHEMA,
    generatedAt,
    status,
    windowStart,
    windowEnd,
    topicsQueried: EDITORIAL_TOPICS.length,
    liveProviderCount,
    sourceStatus: statuses,
    topics: EDITORIAL_TOPICS.map((topic) => ({
      id: topic,
      query: WEEKLY_EDITORIAL_QUERIES[topic],
      storyCount: stories.filter((story) => story.topic === topic).length
    })),
    stories,
    dataGaps,
    boundaries: {
      transientArtifactOnly: true,
      containsRawProviderResponse: false,
      containsHeaders: false,
      containsApiKeys: false,
      containsFullArticleBody: false,
      affectsBubbleWatchScoring: false,
      affectsGfrrScoring: false
    }
  };
}

export function rawStoriesFromFixture(fixture) {
  const rows = [];
  for (const provider of ['tavily', 'brave']) {
    for (const result of Array.isArray(fixture?.providers?.[provider]) ? fixture.providers[provider] : []) {
      rows.push({ ...result, provider });
    }
  }
  return rows;
}
