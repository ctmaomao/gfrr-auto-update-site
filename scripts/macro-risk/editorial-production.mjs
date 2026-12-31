import { isUsableNews } from '../bubble-watch/editorial-evidence-policy.mjs';
import { isOfrEditorialVisible } from '../modules/macroRiskEditorialOfrContract.js';
import { projectOfrEditorialSnapshot } from './editorial-ofr-snapshot.mjs';
import { createHash } from 'node:crypto';

import {
  PRODUCTION_SCHEMA,
  OFR_INPUT_SCHEMA,
  OFR_OUTPUT_SCHEMA,
  OFR_PRODUCTION_SCHEMA,
  REVIEW_SCHEMA,
  assertValid,
  validateEditorialOutput,
  validateEditorialReview,
  visibleEditorialText
} from './editorial-contract.mjs';
import { timestampAgeMinutes, isFutureTimestampAge } from '../health/timestamp-policy.mjs';

const PRODUCTION_MAX_AGE_HOURS = 30;

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function digest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function collectReferenceValues(value, key = 'sourceRefIds', output = new Set()) {
  if (Array.isArray(value)) value.forEach((item) => collectReferenceValues(item, key, output));
  else if (isRecord(value)) {
    for (const [field, item] of Object.entries(value)) {
      if (field === key && Array.isArray(item)) item.forEach((entry) => typeof entry === 'string' && output.add(entry));
      else collectReferenceValues(item, key, output);
    }
  }
  return output;
}

function compactProductionSource(source) {
  const output = {
    id: source.id,
    kind: source.kind,
    sourceName: source.sourceName,
    sourceClass: source.sourceClass
  };
  for (const key of ['asOfDate', 'title', 'url', 'domain', 'publishedAt', 'topic']) if (typeof source[key] === 'string') output[key] = source[key];
  for (const key of ['providers', 'supportingDomains', 'factIds']) if (Array.isArray(source[key])) output[key] = source[key];
  return output;
}

export function reviewEditorial({ input, output, generatedAt = new Date().toISOString() }) {
  const validation = validateEditorialOutput(output, input);
  const blockers = [...validation.errors];
  const warnings = [...(validation.warnings || [])];
  const isOfr = input?.schemaVersion === OFR_INPUT_SCHEMA;
  const referenced = collectReferenceValues(output);
  const newsById = new Map((input?.newsContext?.stories || []).map((story) => [story.id, story]));
  const credibleNewsReferences = [...referenced].filter((id) => isUsableNews(newsById.get(id)));
  if (credibleNewsReferences.length < 1) blockers.push('至少需要引用 1 条可信新闻（官方、交叉印证或具名媒体）');
  else if (credibleNewsReferences.length === 1) warnings.push('本期只引用 1 条可信新闻，其余段落依赖站内结构化证据');
  if (credibleNewsReferences.length > 0 && credibleNewsReferences.every((id) => newsById.get(id).evidenceStatus === 'attributed_media')) warnings.push('本期引用的新闻都是单家媒体报道，没有官方或第二家来源印证');
  if (!isOfr && referenced.size < 12) blockers.push(`判读仅引用 ${referenced.size} 个来源，至少需要 12 个`);
  if (input?.newsContext?.status === 'partial') warnings.push('近 7 日新闻发现为 partial，页面必须保留数据限制');
  const visibleTextLength = visibleEditorialText(output).length;
  if (!isOfr && (visibleTextLength < 4000 || visibleTextLength > 5600)) warnings.push(`可见判读长度 ${visibleTextLength} 字，超出目标 4,000–5,600 字但仍在兼容范围`);
  const status = blockers.length > 0 ? 'fail' : warnings.length > 0 ? 'warn' : 'pass';
  return {
    schemaVersion: REVIEW_SCHEMA,
    generatedAt,
    inputSchemaVersion: input?.schemaVersion || null,
    outputSchemaVersion: output?.schemaVersion || null,
    status,
    recommendation: status === 'fail' ? 'reject_for_display' : 'approved_for_read_only_display',
    dimensions: {
      structuralContract: validation.ok ? 'pass' : 'fail',
      sourceReferenceIntegrity: validation.ok ? 'pass' : 'fail',
      newsEvidenceQuality: credibleNewsReferences.length < 1 ? 'fail' : credibleNewsReferences.length === 1 ? 'warn' : 'pass',
      scoringBoundaryIntegrity: validation.ok ? 'pass' : 'fail',
      unsafeWording: validation.ok ? 'pass' : 'fail',
      editorialDepth: isOfr ? (warnings.length ? 'warn' : 'pass') : referenced.size < 12 ? 'fail' : visibleTextLength < 4000 || visibleTextLength > 5600 ? 'warn' : 'pass',
      deterministicFallback: 'pass'
    },
    warnings,
    blockers,
    promotionEligible: false,
    frontendDisplayEligible: status !== 'fail',
    metrics: {
      visibleTextLength,
      referencedSourceCount: referenced.size,
      credibleNewsReferenceCount: credibleNewsReferences.length,
      moduleCount: Array.isArray(output?.moduleAnalysis) ? output.moduleAnalysis.length : 0,
      crossMarketCount: Array.isArray(output?.crossMarketAnalysis) ? output.crossMarketAnalysis.length : 0
    },
    productionImpact: {
      modifiesGfrrScoring: false,
      modifiesRiskModules: false,
      modifiesTailRiskOverlay: false,
      modifiesDecisionModel: false,
      modifiesExecutionLock: false,
      modifiesPositionGuidance: false,
      modifiesWorldOrder: false,
      modifiesOdp: false,
      modifiesBubbleWatch: false
    }
  };
}

export function projectEditorial({ input, output, review, generatedAt = new Date().toISOString(), sourceCommit = null, runId = null }) {
  assertValid(validateEditorialOutput(output, input), 'macro risk editorial projection output');
  assertValid(validateEditorialReview(review), 'macro risk editorial projection review');
  if (!['pass', 'warn'].includes(review.status) || review.frontendDisplayEligible !== true) throw new Error('macro risk editorial projection requires display-eligible pass/warn review');
  if (input.fixtureOnly === true) throw new Error('fixture input cannot be projected to production');
  const referenced = collectReferenceValues(output);
  for (const item of output.sourceAttribution || []) referenced.add(item.sourceRefId);
  const sourceLedger = (input.sourceRefs || []).filter((source) => referenced.has(source.id)).map(compactProductionSource);
  const artifactDigest = digest(output);
  return {
    schemaVersion: input.schemaVersion === OFR_INPUT_SCHEMA ? OFR_PRODUCTION_SCHEMA : PRODUCTION_SCHEMA,
    ...(input.schemaVersion === OFR_INPUT_SCHEMA ? { pressureSnapshot: structuredClone(input.pressureSnapshot), pressureFreshness: structuredClone(input.pressureFreshness) } : {}),
    status: 'valid',
    displayEnabled: true,
    generatedAt,
    updatedAt: generatedAt,
    sourceDataUpdatedAt: input.sourceDataUpdatedAt,
    provider: 'deepseek',
    model: output.model,
    mode: 'external_ai_macro_risk_editorial',
    sourceMode: input.schemaVersion === OFR_INPUT_SCHEMA ? 'ofr_observation_and_independent_context_v2' : 'near_7d_news_and_site_structured_compact_v1',
    output,
    sourceLedger,
    validation: {
      validator: 'check:macro-risk-editorial-contract',
      status: 'pass',
      validatedAt: generatedAt,
      artifactDigest
    },
    qualityReview: {
      status: review.status,
      recommendation: review.recommendation,
      promotionEligible: false,
      reviewedAt: review.generatedAt,
      dimensions: review.dimensions,
      warnings: review.warnings
    },
    provenance: {
      generatedBy: 'github_actions_workflow',
      humanApproved: false,
      inputDigest: digest(input),
      artifactDigest,
      sourceCommit,
      runId,
      newsDiscoveryStatus: input.newsContext?.status || null,
      liveNewsProviderCount: input.newsContext?.liveProviderCount ?? null
    },
    freshness: {
      artifactGeneratedAt: output.generatedAt,
      sourceDataUpdatedAt: input.sourceDataUpdatedAt,
      maxAgeHours: PRODUCTION_MAX_AGE_HOURS,
      isStale: false
    },
    fallback: {
      available: true,
      source: 'deterministic_macro_overview',
      target: '#macro-risk-overview'
    },
    boundaries: {
      displayOnly: true,
      commentaryOnly: true,
      externalAiGenerated: true,
      usesExternalAiApi: true,
      frontendDisplayApproved: true,
      affectsGfrrScoring: false,
      affectsRiskModules: false,
      affectsTailRiskOverlay: false,
      affectsDecisionModel: false,
      affectsExecutionLock: false,
      affectsPositionGuidance: false,
      affectsWorldOrder: false,
      affectsOdp: false,
      affectsBubbleWatch: false,
      notInvestmentAdvice: true
    }
  };
}

export function validateEditorialProduction(layer, radarData, now = new Date()) {
  const errors = [];
  if (!isRecord(layer)) return { ok: false, errors: ['macroRiskEditorialLayer must be an object'] };
  if (![PRODUCTION_SCHEMA, OFR_PRODUCTION_SCHEMA].includes(layer.schemaVersion)) errors.push(`schemaVersion must be ${PRODUCTION_SCHEMA}`);
  const migrated = radarData?.mainPressureReadout !== undefined || radarData?.advicePolicy !== undefined || radarData?.scoreRole === 'legacy_model_audit_only';
  if (migrated && layer.schemaVersion !== OFR_PRODUCTION_SCHEMA) errors.push('OFR publication rejects legacy editorial');
  if (layer.schemaVersion === OFR_PRODUCTION_SCHEMA) {
    if (!isOfrEditorialVisible(layer, radarData, now)) errors.push('OFR production static display contract invalid');
    if (!migrated || layer.output?.schemaVersion !== OFR_OUTPUT_SCHEMA) errors.push('OFR production model mismatch');
    try {
      const expected = projectOfrEditorialSnapshot(radarData.mainPressureReadout);
      if (JSON.stringify(layer.pressureSnapshot) !== JSON.stringify(expected)) errors.push('OFR production trusted snapshot mismatch');
    } catch { errors.push('OFR production snapshot invalid'); }
    for (const key of ['scoreSynthesis','moduleAnalysis','score','riskSnapshot','positionGuidance']) if (Object.hasOwn(layer.output || {}, key)) errors.push(`OFR production retired field ${key}`);
    if (!isRecord(layer.output?.pressureSynthesis) || typeof layer.output?.pressureSynthesis?.assessmentZh !== 'string' || !layer.output.pressureSynthesis.assessmentZh.trim()) errors.push('OFR production missing pressure commentary');
  }
  if (layer.status !== 'valid' || layer.displayEnabled !== true) errors.push('production layer must be valid and displayEnabled');
  if (layer.sourceDataUpdatedAt !== radarData?.updatedAt) errors.push('sourceDataUpdatedAt must match radar-data.updatedAt');
  if (layer.provider !== 'deepseek' || layer.mode !== 'external_ai_macro_risk_editorial') errors.push('provider/mode must identify DeepSeek macro editorial');
  if (layer.validation?.status !== 'pass') errors.push('validation.status must be pass');
  if (!['pass', 'warn'].includes(layer.qualityReview?.status)) errors.push('qualityReview.status must be pass or warn');
  if (layer.qualityReview?.promotionEligible !== false || layer.provenance?.humanApproved !== false) errors.push('promotion/human approval boundaries are invalid');
  if (!/^[a-f0-9]{64}$/u.test(layer.provenance?.inputDigest || '') || !/^[a-f0-9]{64}$/u.test(layer.provenance?.artifactDigest || '')) errors.push('provenance digests must be SHA-256');
  if (!isRecord(layer.output)) errors.push('production output must be an object');
  else {
    const actualDigest = digest(layer.output);
    if (layer.provenance?.artifactDigest !== actualDigest || layer.validation?.artifactDigest !== actualDigest) errors.push('production output digest mismatch');
    if (layer.output.model !== layer.model || layer.output.sourceDataUpdatedAt !== layer.sourceDataUpdatedAt) errors.push('production output metadata mismatch');
    if (layer.freshness?.artifactGeneratedAt !== layer.output.generatedAt) errors.push('production output timestamp mismatch');
  }
  if (layer.freshness?.maxAgeHours !== PRODUCTION_MAX_AGE_HOURS || layer.freshness?.isStale !== false) errors.push('freshness contract is invalid');
  for (const [label, timestamp] of [['layer', layer.generatedAt], ['output', layer.output?.generatedAt]]) {
    const age = timestampAgeMinutes(timestamp, now.getTime());
    if (age === null || isFutureTimestampAge(age) || age > PRODUCTION_MAX_AGE_HOURS * 60) errors.push(`production ${label} timestamp is invalid, future or stale`);
  }
  const falseBoundaries = ['affectsGfrrScoring', 'affectsRiskModules', 'affectsTailRiskOverlay', 'affectsDecisionModel', 'affectsExecutionLock', 'affectsPositionGuidance', 'affectsWorldOrder', 'affectsOdp', 'affectsBubbleWatch'];
  if (layer.boundaries?.displayOnly !== true || layer.boundaries?.frontendDisplayApproved !== true || layer.boundaries?.notInvestmentAdvice !== true) errors.push('visible display boundaries are invalid');
  for (const key of falseBoundaries) if (layer.boundaries?.[key] !== false) errors.push(`boundaries.${key} must be false`);
  const ledgerIds = new Set();
  for (const source of Array.isArray(layer.sourceLedger) ? layer.sourceLedger : []) {
    if (!source?.id || ledgerIds.has(source.id)) errors.push(`sourceLedger contains invalid/duplicate id ${source?.id}`);
    ledgerIds.add(source?.id);
    if (source?.kind === 'news' && (typeof source.url !== 'string' || !source.url.startsWith('https://'))) errors.push(`news source ${source.id} must use https`);
    if (Object.hasOwn(source || {}, 'snippet')) errors.push(`production source ${source.id} must not contain snippet`);
  }
  const referenced = collectReferenceValues(layer.output);
  if (!Array.isArray(layer.output?.sourceAttribution)) errors.push('production sourceAttribution must be an array');
  for (const item of Array.isArray(layer.output?.sourceAttribution) ? layer.output.sourceAttribution : []) referenced.add(item?.sourceRefId);
  for (const id of referenced) if (!ledgerIds.has(id)) errors.push(`production output source ${id} is absent from sourceLedger`);
  return { ok: errors.length === 0, errors };
}

export function applyEditorialProjection(radarData, layer, now = new Date(), input = null) {
  assertValid(validateEditorialProduction(layer, radarData, now), 'macro risk editorial production write');
  if (!isRecord(input) || input.fixtureOnly === true) throw new Error('production write requires original non-fixture compact input');
  if (layer.schemaVersion === OFR_PRODUCTION_SCHEMA && input.schemaVersion !== OFR_INPUT_SCHEMA) throw new Error('OFR production requires OFR input');
  if (digest(input) !== layer.provenance.inputDigest) throw new Error('production input digest mismatch');
  assertValid(validateEditorialOutput(layer.output, input), 'production final output revalidation');
  const review = reviewEditorial({ input, output: layer.output, generatedAt: layer.qualityReview.reviewedAt });
  const expected = projectEditorial({ input, output: layer.output, review, generatedAt: layer.generatedAt, sourceCommit: layer.provenance.sourceCommit, runId: layer.provenance.runId });
  if (layer.schemaVersion === OFR_PRODUCTION_SCHEMA && (JSON.stringify(expected.pressureSnapshot) !== JSON.stringify(layer.pressureSnapshot) || JSON.stringify(expected.pressureFreshness) !== JSON.stringify(layer.pressureFreshness))) throw new Error('production pressure snapshot/freshness mismatch');
  if (JSON.stringify(expected.sourceLedger) !== JSON.stringify(layer.sourceLedger)) throw new Error('production source ledger does not match original input');
  if (JSON.stringify(expected.qualityReview) !== JSON.stringify(layer.qualityReview)) throw new Error('production quality review does not match final revalidation');
  const next = structuredClone(radarData);
  next.macroRiskEditorialLayer = layer;
  const before = structuredClone(radarData);
  const after = structuredClone(next);
  delete before.macroRiskEditorialLayer;
  delete after.macroRiskEditorialLayer;
  if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('writer guard detected a change outside macroRiskEditorialLayer');
  return next;
}
