// scripts/app.js — M-94 V0 路径 C · Stage 4b-1A 主 JS 入口
// 职责:主数据优先加载(7 个 JSON)+ issue-meta 填充 + 调用 renderMacroOverview
// 创建于 Stage 4a (2026-05-27),Stage 4b-1A 扩展

import {
  dataUrl,
  worldOrderStressUrl,
} from './modules/config.js';
import { worldOrderSourceClock, worldOrderSourceDisclosure } from './modules/worldOrderSourceDisplay.js?v=narrative-retired-20261207';
import { snapshotDisplayHealth } from './modules/snapshotFreshness.js?v=narrative-retired-20261207';
import { renderOfrPrimary } from './modules/renderOfrPrimary.js?v=narrative-retired-20261207';

const APP_VERSION = 'narrative-retired-20261207';
const RELEASE_VERSION_FALLBACK = 'v28.0.10';
const MARKET_PRICING_METRICS_URL = './data/market-pricing-metrics.json';
const RADAR_HISTORY_URL = './data/radar-history.json';
const OIL_DIRECTIONAL_URL = `./data/oil-directional-pressure.json?v=${APP_VERSION}`;
const OIL_THERMAL_WATCH_URL = `./data/oil-thermal-watch.json?v=${APP_VERSION}`;
const OIL_NEWS_EVENT_WATCH_URL = `./data/oil-news-event-watch.json?v=${APP_VERSION}`;
const DATA_LOADING_CLASS = 'gfrr-data-loading';
const DATA_READY_CLASS = 'gfrr-data-ready';
const DATA_FAILED_CLASS = 'gfrr-data-failed';
let snapshotLabelTimer = null;

const ISSUE_META_FALLBACK = {
  issue: '—',
  asOf: '—',
  cache: '—',
  dataHealth: '—',
  dataHealthMax: '—',
};

// ---------------- 数据加载 ----------------

async function fetchJson(url, label, timeoutMs = 8000) {
  const controller = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('JSON request deadline exceeded'));
    }, timeoutMs);
  });
  try {
    return await Promise.race([deadline, (async () => {
      const response = await fetch(url, { cache: 'no-cache', signal: controller.signal });
      if (!response.ok) {
        console.error(`[app] Failed to fetch ${label}: HTTP ${response.status} ${response.statusText}`);
        return null;
      }
      return await response.json();
    })()]);
  } catch (error) {
    console.error(`[app] Error loading ${label}:`, error);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function normalizeReleaseDisplayText(value, releaseVersion) {
  if (typeof value !== 'string') return value;
  return value
    .replace(/^当前已进入 v27\.0 /u, `当前已进入 ${releaseVersion} `)
    .replace(/^v27\.0 /u, `${releaseVersion} `);
}

function normalizeRadarReleaseVersion(radarData) {
  if (!radarData || typeof radarData !== 'object') return radarData;
  const releaseVersion = typeof radarData.releaseVersion === 'string' ? radarData.releaseVersion : RELEASE_VERSION_FALLBACK;
  return {
    ...radarData,
    releaseVersion,
    versionSemantics: radarData.versionSemantics && typeof radarData.versionSemantics === 'object'
      ? radarData.versionSemantics
      : {
          releaseVersion,
          dataContractVersion: typeof radarData.version === 'string' ? radarData.version : null,
          decisionModelContractVersion: typeof radarData.decisionModel?.contractVersion === 'string' ? radarData.decisionModel.contractVersion : null,
        },
    decisionLine: normalizeReleaseDisplayText(radarData.decisionLine, releaseVersion),
    summary: normalizeReleaseDisplayText(radarData.summary, releaseVersion),
  };
}

async function loadAllData(onPrimaryReady) {
  // 并行 fetch 7 个 JSON 文件
  const primary = fetchJson(dataUrl, 'radar-data.json');
  const auxiliary = Promise.all([
    fetchJson(worldOrderStressUrl, 'world-order-stress.json'),
    fetchJson(MARKET_PRICING_METRICS_URL, 'market-pricing-metrics.json'),
    fetchJson(RADAR_HISTORY_URL, 'radar-history.json'),
    fetchJson(OIL_DIRECTIONAL_URL, 'oil-directional-pressure.json'),
    fetchJson(OIL_THERMAL_WATCH_URL, 'oil-thermal-watch.json'),
    fetchJson(OIL_NEWS_EVENT_WATCH_URL, 'oil-news-event-watch.json'),
  ]);
  const radarData = await primary;
  if (onPrimaryReady) await onPrimaryReady({ radarData: normalizeRadarReleaseVersion(radarData) });
  const [worldOrderStressData, marketPricingMetricsData, radarHistoryData, oilDirectionalData, oilThermalWatchData, oilNewsEventWatchData] = await auxiliary;

  if (!radarData) {
    console.error('[app] CRITICAL: radar-data.json failed to load. Issue meta + macro-overview will use fallback.');
  }
  if (!worldOrderStressData) {
    console.error('[app] WARN: world-order-stress.json failed to load. World Order overlay will use fallback.');
  }
  if (!marketPricingMetricsData) {
    console.error('[app] WARN: market-pricing-metrics.json failed to load. Market Temperature will use fallback.');
  }
  if (!radarHistoryData) {
    console.error('[app] WARN: radar-history.json failed to load. Trend SVG will use fallback.');
  }
  if (!oilDirectionalData) {
    console.error('[app] WARN: oil-directional-pressure.json failed to load. Oil Directional theme will use fallback.');
  }
  if (!oilThermalWatchData) {
    console.error('[app] WARN: oil-thermal-watch.json failed to load. Satellite thermal watch will use fallback.');
  }
  if (!oilNewsEventWatchData) {
    console.error('[app] WARN: oil-news-event-watch.json failed to load. Oil news event watch will use fallback.');
  }

  return {
    radarData: normalizeRadarReleaseVersion(radarData),
    worldOrderStressData,
    marketPricingMetricsData,
    radarHistoryData,
    oilDirectionalData,
    oilThermalWatchData,
    oilNewsEventWatchData,
  };
}

// ---------------- issue-meta 填充(Stage 4a 不动)----------------

function formatAsOfTimestamp(updatedAtIso) {
  if (!updatedAtIso || typeof updatedAtIso !== 'string') return ISSUE_META_FALLBACK.asOf;
  try {
    const d = new Date(updatedAtIso);
    if (Number.isNaN(d.getTime())) return ISSUE_META_FALLBACK.asOf;
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const min = String(d.getUTCMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${min} UTC`;
  } catch (error) {
    return ISSUE_META_FALLBACK.asOf;
  }
}

function deriveIssueMeta(radarData) {
  if (!radarData) return ISSUE_META_FALLBACK;

  // releaseVersion is the product/release display version; radarData.version remains the legacy data contract marker.
  const version = typeof radarData.releaseVersion === 'string' ? radarData.releaseVersion : RELEASE_VERSION_FALLBACK;
  const updatedAt = typeof radarData.updatedAt === 'string' ? radarData.updatedAt : null;
  const sourceMode = radarData.dailyRealtimeInput && typeof radarData.dailyRealtimeInput.sourceMode === 'string'
    ? radarData.dailyRealtimeInput.sourceMode
    : ISSUE_META_FALLBACK.cache;
  const healthScore = radarData.dailyRealtimeInput && Number.isFinite(radarData.dailyRealtimeInput.healthScore)
    ? radarData.dailyRealtimeInput.healthScore
    : null;

  return {
    issue: version,
    asOf: formatAsOfTimestamp(updatedAt),
    snapshotLabel: snapshotDisplayHealth(radarData).mastheadLabel,
    cache: sourceMode,
    dataHealth: healthScore !== null ? String(healthScore) : ISSUE_META_FALLBACK.dataHealth,
    dataHealthMax: healthScore !== null ? '100' : ISSUE_META_FALLBACK.dataHealthMax,
  };
}

function applyIssueMetaToDom(meta) {
  const issueEl = document.getElementById('issue-meta-issue');
  const asOfEl = document.getElementById('issue-meta-asof');
  const cacheEl = document.getElementById('issue-meta-cache');

  if (issueEl) {
    issueEl.textContent = '';
    const strong = document.createElement('strong');
    strong.textContent = `ISSUE ${meta.issue}`;
    issueEl.append(strong);
  }
  if (asOfEl) {
    asOfEl.textContent = `AS OF ${meta.asOf}`;
  }
  if (cacheEl) {
    cacheEl.textContent = meta.snapshotLabel || '数据尚未载入 · 时效待确认';
  }
}

function markDataReady() {
  document.body?.classList.remove(DATA_LOADING_CLASS, DATA_FAILED_CLASS);
  document.body?.classList.add(DATA_READY_CLASS);
}

function watchSnapshotLabels(radarData, worldOrderStressData = null) {
  if (snapshotLabelTimer !== null) clearInterval(snapshotLabelTimer);
  snapshotLabelTimer = null;
  if (!radarData) return;
  const refresh = () => {
    applyIssueMetaToDom(deriveIssueMeta(radarData));
    const hero = document.getElementById('hero-data-health');
    if (hero) hero.textContent = snapshotDisplayHealth(radarData).heroLabel;
    renderOfrPrimary({ radarData, worldOrderStressData });
    const sourceClock = document.getElementById('wo-detail-source-clock');
    if (sourceClock) sourceClock.textContent = worldOrderSourceClock(worldOrderStressData);
    const sourceFreshness = document.getElementById('wo-detail-source-freshness');
    if (sourceFreshness) sourceFreshness.textContent = worldOrderSourceDisclosure(worldOrderStressData);
  };
  refresh();
  snapshotLabelTimer = setInterval(refresh, 60_000);
}

function markDataUnavailable() {
  document.body?.classList.remove(DATA_LOADING_CLASS, DATA_READY_CLASS);
  document.body?.classList.add(DATA_FAILED_CLASS);
  const cacheEl = document.getElementById('issue-meta-cache');
  if (cacheEl) {
    cacheEl.textContent = 'DATA LOAD INCOMPLETE · 暂不显示数据';
  }
}

function allRenderableDataPresent({ radarData }) {
  return Boolean(radarData);
}

// ---------------- 主入口 ----------------

async function renderLoadedData({ radarData, worldOrderStressData = null, marketPricingMetricsData = null, radarHistoryData = null, oilDirectionalData = null, oilThermalWatchData = null, oilNewsEventWatchData = null }) {
  const dataReady = allRenderableDataPresent({ radarData });

  // Stage 4a: 填充 issue-meta
  const issueMeta = deriveIssueMeta(radarData);
  applyIssueMetaToDom(issueMeta);

  // Stage 4b-1A: 调用 renderMacroOverview (Hero + threshold + pressure-sources)
  let macroOverviewRendered = false;
  try {
    const { renderMacroOverview } = await import('./modules/renderMacroOverview.js?v=narrative-retired-20261207');
    renderMacroOverview({ radarData, worldOrderStressData, marketPricingMetricsData, radarHistoryData, oilDirectionalData });
    macroOverviewRendered = true;
  } catch (error) {
    console.error('[app] Failed to import / run renderMacroOverview:', error);
  }

  // Independent display panels use the already loaded radar and oil observations.
  void import(`./modules/researchPanels.js?v=${APP_VERSION}`)
    .then(({ renderResearchPanels }) => renderResearchPanels(radarData, oilDirectionalData))
    .catch(error => console.warn('[app] Research panels unavailable:', error.message));

  // PR4: Oil Directional Pressure (ODP) 独立能源专题 — display-only, 独立数据文件。
  try {
    const { renderOilDirectional } = await import(`./modules/renderOilDirectional.js?v=${APP_VERSION}`);
    renderOilDirectional({ oilData: oilDirectionalData, radarData, worldOrderStressData, oilThermalWatchData, oilNewsEventWatchData });
  } catch (error) {
    console.error('[app] Failed to import / run renderOilDirectional:', error);
    const oilDirectionalSection = document.getElementById('oil-directional-pressure');
    if (oilDirectionalSection) oilDirectionalSection.hidden = true;
  }

  if (dataReady && macroOverviewRendered) {
    markDataReady();
    watchSnapshotLabels(radarData, worldOrderStressData);
  } else {
    watchSnapshotLabels(null);
    markDataUnavailable();
  }

  console.log(`[app] Stage 5d-2 init complete. APP_VERSION=${APP_VERSION}`);
  console.log('[app] Data loaded:', {
    radarDataPresent: radarData !== null,
    worldOrderStressDataPresent: worldOrderStressData !== null,
    marketPricingMetricsDataPresent: marketPricingMetricsData !== null,
    radarHistoryDataPresent: radarHistoryData !== null,
    oilDirectionalDataPresent: oilDirectionalData !== null,
    oilThermalWatchDataPresent: oilThermalWatchData !== null,
    oilNewsEventWatchDataPresent: oilNewsEventWatchData !== null,
  });
}

async function main() {
  const data = await loadAllData(renderLoadedData);
  await renderLoadedData(data);
}

// 启动
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', main);
} else {
  main();
}
