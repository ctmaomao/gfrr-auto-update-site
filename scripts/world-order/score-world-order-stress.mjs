import { EVENTS_MODEL, validateEventsSource } from './gdelt-events-score.mjs';
import { classifyWorldOrderState } from './classify-world-order-state.mjs';
import { acledFreshnessWeight } from './acled-freshness.mjs';
import { CHANNEL_EVIDENCE_SOURCES, requireStructuralChannels } from './structural-channels.mjs';
import {
  DIMENSION_KEYS,
  DIMENSION_LABELS_ZH,
  SOURCE_KEYS,
  WORLD_ORDER_WARNING,
  clampConfidence,
  clampScore,
  sanitizeEvidence
} from './normalize-world-order-inputs.mjs';

function sourceScore(sourceKey, source) {
  const summary = source?.summary || {};
  if (sourceKey === 'ofac') {
    return clampScore(
      (summary.recentActionsCount || 0) * 1.8 +
      (summary.listUpdatesCount || 0) * 4 +
      (summary.enforcementActionsCount || 0) * 3 +
      (summary.highRiskPrograms?.length || 0) * 5
    );
  }
  if (sourceKey === 'sipri') {
    if (source?.status === 'error') return 0;
    if (source?.status !== 'ok') return 10;
    const fiveYearGrowth = Number(summary.globalFiveYearGrowthPct);
    const tenYearGrowth = Number(summary.globalTenYearGrowthPct);
    const risingMajorPowers = Number(summary.risingMajorPowers);
    const risingRegions = Number(summary.risingRegions);
    const shareTrendBoost = summary.militarySpendShareOfGDPTrend === 'rising' ? 12 : 0;
    return clampScore(
      (Number.isFinite(fiveYearGrowth) ? Math.max(0, fiveYearGrowth) * 1.8 : 0) +
      (Number.isFinite(tenYearGrowth) ? Math.max(0, tenYearGrowth) * 0.8 : 0) +
      (Number.isFinite(risingMajorPowers) ? risingMajorPowers * 8 : 0) +
      (Number.isFinite(risingRegions) ? risingRegions * 5 : 0) +
      shareTrendBoost
    );
  }
  if (sourceKey === 'acled') {
    if (summary.weeklyWindowAligned === false) return 0;
    if (source?.status === 'error') return 0;
    if (source?.status === 'manual_required') return 10;
    if (source?.status === 'partial' && !summary.latestWeek) return 30;
    // status === 'ok'
    const s = source.summary || {};
    const deltaScore = Number.isFinite(s.eventsDelta4Vs12)
      ? Math.max(0, Math.min(40, s.eventsDelta4Vs12 * 100))
      : 0;
    const fatalitiesScore = Number.isFinite(s.fatalitiesLast4Weeks)
      ? Math.min(20, Math.log10(Math.max(1, s.fatalitiesLast4Weeks)) * 4)
      : 0;
    const civilianTargetingScore = Number.isFinite(s.civilianTargetingShareLast4Weeks)
      ? s.civilianTargetingShareLast4Weeks * 30
      : 0;
    const freshnessWeight = summary.sourceFreshness ? acledFreshnessWeight(summary.sourceFreshness) : 1;
    return clampScore(clampScore(deltaScore + fatalitiesScore + civilianTargetingScore) * freshnessWeight);
  }
  return 0;
}

function trendFromScore(score) {
  if (score >= 60) return 'rising';
  if (score <= 20) return 'stable';
  return 'watching';
}

function buildEvidence(labelZh, source, summary, value, confidence) {
  return {
    labelZh,
    source,
    summary,
    value,
    direction: value >= 40 ? 'up' : 'neutral',
    confidence
  };
}

function buildSipriEvidence(source, sipriScore) {
  const summary = source?.summary || {};
  if (source?.status === 'ok') {
    const rising = summary.globalMilitarySpendTrend === 'rising' || summary.majorPowerMilitarySpendTrend === 'rising';
    return {
      labelZh: 'SIPRI 军费慢变量显示全球或主要大国军费趋势上升',
      source: 'sipri',
      summary: `SIPRI 手动标准化数据更新至 ${summary.updatedYear}，全球五年军费变化 ${summary.globalFiveYearGrowthPct ?? '--'}%，主要大国趋势 ${summary.majorPowerMilitarySpendTrend || 'unknown'}。`,
      value: sipriScore,
      direction: rising ? 'risk_up' : 'neutral',
      confidence: summary.confidence ?? source.confidence ?? 0.5
    };
  }
  if (source?.status === 'error') {
    return {
      labelZh: 'SIPRI 军费慢变量数据源异常',
      source: 'sipri',
      summary: 'SIPRI normalized 数据校验或解析异常，本轮不参与军费慢变量评分。',
      value: 0,
      direction: 'neutral',
      confidence: 0.05
    };
  }
  return {
    labelZh: '军费慢变量与地缘风险组合',
    source: 'SIPRI/gdeltEvents/modules',
    summary: 'SIPRI 慢变量尚未导入，当前仅以免费新闻编码记录与现有地缘模块低置信代理，不把 manual_required 当作真实军费上升证据。',
    value: sipriScore,
    direction: 'neutral',
    confidence: 0.25
  };
}

function buildAcledEvidence(source, acledScore) {
  const summary = source?.summary || {};
  if (source?.status === 'ok') {
    const delta = Number.isFinite(summary.eventsDelta4Vs12)
      ? `${Math.round(summary.eventsDelta4Vs12 * 100)}%`
      : '不可比';
    return {
      labelZh: 'ACLED 周度冲突事件显示和平红利退潮压力',
      source: 'acled',
      summary: `ACLED 手动周度聚合更新至 ${summary.latestWeek}，覆盖 ${summary.regionsTracked} 个区域，近 4 周事件相对 12 周均值变化 ${delta}。`,
      value: acledScore,
      direction: acledScore >= 30 ? 'risk_up' : 'neutral',
      confidence: source.confidence ?? 0.85
    };
  }
  if (source?.status === 'manual_required') {
    return {
      labelZh: 'ACLED 周度冲突事件待手动导入',
      source: 'acled',
      summary: 'ACLED Open-license xlsx 尚未由 operator 手动下载并 sanitize；当前只给低权重占位，不把缺失数据当作真实冲突上升证据。',
      value: acledScore,
      direction: 'neutral',
      confidence: 0.15
    };
  }
  if (source?.status === 'error') {
    return {
      labelZh: 'ACLED 周度冲突事件数据源异常',
      source: 'acled',
      summary: 'ACLED weekly normalized JSON 解析或校验异常，本轮不参与和平红利退潮评分。',
      value: 0,
      direction: 'neutral',
      confidence: 0.05
    };
  }
  if (source?.status === 'partial') {
    return {
      labelZh: 'ACLED 周度/月度数据部分可用',
      source: 'acled',
      summary: summary.noteZh || 'ACLED 周度或月度资料不完整或已过期，仅保留有时效限制的历史参考。',
      value: acledScore,
      direction: 'neutral',
      confidence: source.confidence ?? 0.3
    };
  }
  return {
    labelZh: 'ACLED 周度冲突事件未配置',
    source: 'acled',
    summary: 'ACLED manual-xlsx importer 尚未产生可用数据，当前不作为真实事件层证据。',
    value: acledScore,
    direction: 'neutral',
    confidence: 0.1
  };
}

function existingRiskModuleScore(dataPayload) {
  const modules = dataPayload?.modules || {};
  const keys = ['geopolitical', 'energy', 'inflation', 'liquidity', 'debt', 'banking'];
  const values = keys.map((key) => Number(modules[key])).filter(Number.isFinite);
  if (!values.length) return 0;
  const weighted = (
    (Number(modules.geopolitical) || 0) * 0.28 +
    (Number(modules.energy) || 0) * 0.2 +
    (Number(modules.inflation) || 0) * 0.14 +
    (Number(modules.liquidity) || 0) * 0.16 +
    (Number(modules.debt) || 0) * 0.12 +
    (Number(modules.banking) || 0) * 0.1
  );
  return clampScore(weighted);
}

function confidenceFromSources(externalSources, marketConfirmation) {
  const sources = SOURCE_KEYS.map((key) => externalSources[key] ?? {});
  const sourceConfidences = sources.map((source) => Number(source.confidence) || 0);
  const base = sourceConfidences.length
    ? sourceConfidences.reduce((sum, value) => sum + value, 0) / sourceConfidences.length
    : 0;
  const freshnessBonus = sources.filter((source) => source.status === 'ok').length * 0.06;
  const marketBonus = (marketConfirmation.confidence || 0) * 0.2;
  const missingPenalty = sources.filter((source) => ['manual_required', 'not_configured', 'error'].includes(source.status)).length * 0.08;
  const availableFraction = sourceConfidences.length ? sourceConfidences.filter(value => value > 0).length / sourceConfidences.length : 0;
  return Math.min(availableFraction, clampConfidence(base + freshnessBonus + marketBonus - missingPenalty));
}

// Plain-language record of what each daily channel read, over which dates, against its five-year median.
function buildStructuralEvidence(channels) {
  const line = (key, labelZh, describe) => {
    const item = channels[key];
    const late = item.status === 'stale' ? '来源本轮没有更新，沿用这一读数。' : '';
    return buildEvidence(labelZh, CHANNEL_EVIDENCE_SOURCES[key], `${item.windowStart} 至 ${item.windowEnd}：${describe(item)}${late}`, item.score, item.status === 'ok' ? 0.55 : 0.25);
  };
  return {
    blocFormation: line('blocFormation', '两大阵营之间的摩擦', item => `每千条跨国新闻事件记录里有 ${item.value.toFixed(1)} 条是两大阵营之间的指责、威胁、制裁、断交等非暴力摩擦，五年中位数为 ${item.reference.toFixed(1)} 条。新闻编码记录，不是人工核实的事件数。`),
    economicWeaponization: line('economicWeaponization', '贸易政策不确定性', item => `美国报纸贸易政策不确定性指数 30 日平均为 ${Math.round(item.value)}，五年中位数为 ${Math.round(item.reference)}。`),
    capitalControlRisk: line('capitalControlRisk', '英国新增冻结资产对象', item => `90 天内英国政府新增冻结资产 ${item.value} 个对象，五年中位数为 ${item.reference} 个。只反映跨境资金限制的一种，不含各国外汇管制。`)
  };
}

export function scoreWorldOrderStress({ externalSources, marketConfirmation, dataPayload, rules, gdeltEvents, structuralChannels, nowMs = Date.now() }) {
  const channels = requireStructuralChannels(structuralChannels, nowMs);
  const channelEvidence = buildStructuralEvidence(channels);
  const conflictScore = validateEventsSource(gdeltEvents, nowMs);
  const eventsEvidence = buildEvidence('免费新闻编码暴力记录', 'gdeltEvents',
    `完整七日窗口 ${gdeltEvents.summary.windowStartDay} 至 ${gdeltEvents.summary.windowEndDay}，暴力记录 ${gdeltEvents.summary.violenceLower} 至 ${gdeltEvents.summary.violenceUpper}；隔离未知行 ${gdeltEvents.summary.quarantinedRows}。不是人工核实的事件数。`, conflictScore, gdeltEvents.confidence);
  const ofacScore = sourceScore('ofac', externalSources.ofac);
  const ofacStale = externalSources.ofac?.status === 'stale';
  const ofacEvidence = buildEvidence('美国制裁活动', 'OFAC',
    `由 OFAC 近期行动与高风险项目估算。${ofacStale ? '来源本轮没有读到，沿用上次的读数。' : ''}`, ofacScore, ofacStale ? 0.25 : 0.6);
  const sipriScore = sourceScore('sipri', externalSources.sipri);
  const acledScore = sourceScore('acled', externalSources.acled);
  const moduleScore = existingRiskModuleScore(dataPayload);

  const dimensions = {
    peaceDividendRetreat: {
      score: clampScore((sipriScore * 0.35) + (conflictScore * 0.20) + (acledScore * 0.25) + (moduleScore * 0.20)),
      labelZh: DIMENSION_LABELS_ZH.peaceDividendRetreat,
      trend: 'watching',
      evidence: sanitizeEvidence([
        buildSipriEvidence(externalSources.sipri, sipriScore),
        buildAcledEvidence(externalSources.acled, acledScore),
        eventsEvidence
      ])
    },
    blocFormation: {
      score: clampScore((channels.blocFormation.score * 0.45) + (ofacScore * 0.35) + (moduleScore * 0.2)),
      labelZh: DIMENSION_LABELS_ZH.blocFormation,
      trend: 'watching',
      evidence: sanitizeEvidence([channelEvidence.blocFormation, ofacEvidence])
    },
    multiTheaterConflict: {
      score: clampScore((conflictScore * 0.7) + (moduleScore * 0.3)),
      labelZh: DIMENSION_LABELS_ZH.multiTheaterConflict,
      trend: 'watching',
      evidence: sanitizeEvidence([eventsEvidence])
    },
    economicWeaponization: {
      score: clampScore((ofacScore * 0.62) + (channels.economicWeaponization.score * 0.25) + (moduleScore * 0.13)),
      labelZh: DIMENSION_LABELS_ZH.economicWeaponization,
      trend: 'watching',
      evidence: sanitizeEvidence([ofacEvidence, channelEvidence.economicWeaponization])
    },
    capitalControlRisk: {
      score: clampScore((ofacScore * 0.35) + (channels.capitalControlRisk.score * 0.25) + (moduleScore * 0.4)),
      labelZh: DIMENSION_LABELS_ZH.capitalControlRisk,
      trend: 'watching',
      evidence: sanitizeEvidence([
        buildEvidence('金融限制与流动性压力组合', 'OFAC/modules', '用于识别资本管制、金融抑制或跨境限制风险的代理信号。', Math.max(ofacScore, moduleScore), 0.5),
        channelEvidence.capitalControlRisk
      ])
    }
  };

  for (const key of DIMENSION_KEYS) {
    dimensions[key].trend = trendFromScore(dimensions[key].score);
  }

  dimensions.marketConfirmation = {
    score: clampScore(marketConfirmation.score),
    labelZh: DIMENSION_LABELS_ZH.marketConfirmation,
    state: marketConfirmation.state,
    evidence: sanitizeEvidence(marketConfirmation.evidence, 'market')
  };

  const weights = rules.dimensionWeights || {};
  const externalStructuralScore = clampScore(DIMENSION_KEYS.reduce(
    (sum, key) => sum + dimensions[key].score * (Number(weights[key]) || 0.2),
    0
  ));
  const scoreWeights = rules.scoreWeights || {};
  const finalScore = clampScore(
    externalStructuralScore * (Number(scoreWeights.externalStructural) || 0.6) +
    dimensions.marketConfirmation.score * (Number(scoreWeights.marketConfirmation) || 0.3) +
    moduleScore * (Number(scoreWeights.existingRiskModules) || 0.1)
  );
  const classification = classifyWorldOrderState(finalScore);
  const confidence = Math.min(confidenceFromSources(externalSources, marketConfirmation), gdeltEvents.confidence);

  const dominantDrivers = DIMENSION_KEYS
    .map((key) => ({ key, labelZh: dimensions[key].labelZh, score: dimensions[key].score }))
    .sort((a, b) => b.score - a.score)
    .filter((item) => item.score >= 35)
    .slice(0, 3);

  const decisionModifier = {
    enabled: true,
    riskBias: 'neutral',
    maxStateBoost: 0,
    appliesWhen: '仅作为结构性解释层，未来只供状态研判参考，不直接修改现有评分或决策路径。'
  };
  if (finalScore >= 61 && finalScore <= 75 && ['partial_confirmed', 'high_confirmed'].includes(marketConfirmation.state)) {
    decisionModifier.riskBias = 'upward';
    decisionModifier.maxStateBoost = 1;
    decisionModifier.appliesWhen = '结构性压力进入多战区压力期，且市场至少部分确认时，未来可作为状态上修参考。';
  }
  if (finalScore > 75 && marketConfirmation.state === 'high_confirmed') {
    decisionModifier.riskBias = 'upward';
    decisionModifier.maxStateBoost = 1;
    decisionModifier.appliesWhen = '结构性压力进入战争经济压力期且市场高度确认时，未来可作为组合压力测试参考。';
  }

  return {
    scoringModel: { ...EVENTS_MODEL, structuralCalibrationId: channels.blocFormation.calibrationId },
    score: finalScore,
    state: classification.state,
    labelZh: classification.labelZh,
    confidence,
    dimensions,
    dominantDrivers,
    systemInterpretationZh: dominantDrivers.length
      ? `世界秩序压力主要来自：${dominantDrivers.map((item) => item.labelZh).join('、')}。该层仅用于结构性风险识别。`
      : '世界秩序压力处于低位或证据不足，当前仅作为观察层保留。',
    decisionModifier,
    warnings: [`${WORLD_ORDER_WARNING} 免费 Events 已进入和平红利退潮与多战区冲突统计；统计的是全球新闻编码记录，不等于真实冲突次数。新旧分数不可直接比较；阵营化、经济武器化、资本管制三个维度已改用每日核对的新来源，按更换前三个月重放，总分因此高 3 至 5 分，不代表现实风险上升。`, ...gdeltEvents.warnings]
  };
}
