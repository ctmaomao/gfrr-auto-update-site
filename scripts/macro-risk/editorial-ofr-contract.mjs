import { inspectOfrSemanticFindings } from './editorial-ofr-semantics.mjs';
import { pressureContainsNumericContent } from '../modules/editorialNumericView.js';
import { validatePublishedOfrComponent } from '../daily/ofr-publication-contract.mjs';
import { isUsableNews, namesPublisher } from '../bubble-watch/editorial-evidence-policy.mjs';
import { numericEvidenceAtoms } from '../bubble-watch/weekly-editorial-numeric-grounding.mjs';
import { isSupportedNumber, ofrNumericEvidenceAtoms, sameQuantityForms, storyEvidence, supportedNumbers } from './editorial-number-forms.mjs';

export const OFR_INPUT_SCHEMA = 'macro-risk-editorial-ofr-input-v2';
export const OFR_OUTPUT_SCHEMA = 'macro-risk-editorial-ofr-output-v2';
export const OFR_PRODUCTION_SCHEMA = 'macro-risk-editorial-ofr-production-v2';
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const list = x => Array.isArray(x) ? x : [];
const strings = x => Array.isArray(x) ? x.filter(v => typeof v === 'string') : [];
const textFields = ['headlineZh','leadZh','titleZh','detailZh','assessmentZh','labelZh','assetZh','observationZh','implicationZh','periodZh','similaritiesZh','differencesZh','conditionZh','whyItMattersZh','invalidationZh','reasonZh'];
const rootKeys = new Set(['schemaVersion','generatedAt','sourceDataUpdatedAt','provider','model','mode','headlineZh','leadZh','sourceRefIds','weeklyTimeline','pressureSynthesis','keyTensions','contextAnalysis','crossMarketAnalysis','historicalComparison','watchNext','dataGaps','sourceAttribution','confidence','auditFlags','boundaries']);
const extraFields = (extra, allowed) => `多余字段 ${extra.slice(0, 4).map(key => `“${key.slice(0, 30).toWellFormed()}”`).join('、')}，只保留 ${allowed.join('、')}`;
const claimKeys = new Set([...textFields, 'date','topic','sourceRefIds']);
const RETIRED_ADVICE = /(?:总分|综合分|风险评分|模块分)(?:为|是|达到|升至|降至|[:：])\s*[\d零一二三四五六七八九十]|(?:仓位|配置|现金|敞口)(?:比例|建议|上限)|(?:建议|应当).{0,8}(?:买入|卖出|加仓|减仓|做多|做空)/u;
// Draft text for the rewrite request only; diagnostics leaving the process drop it.
const quote = (term, text, at) => `“${term}”（见“${text.slice(Math.max(0, at - 18), at + term.length + 18).replace(/\s+/gu, ' ').trim().toWellFormed()}”）`;
// A figure as the draft wrote it: atoms keep a canonical key the model cannot read.
function numberExcerpt(atom, value, evidence) {
  const [, month, day] = /(?:^|-)(\d{1,2})-(\d{1,2})$/u.exec(atom.number || '') || [];
  const pattern = month ? `(?:\\d{4}年\\s*)?0?${Number(month)}月\\s*0?${Number(day)}日|(?:\\d{4}-)?${month}-${day}`
    : `(?<![\\d.,])${RegExp.escape(atom.number || atom.key.replace(/^[^:]*:/u, ''))}(?![\\d])(?:年期?|月|日|天|季度|个?基点|个百分点|%|(?:万亿|亿|万|千)?(?:美元|欧元|元)?)`;
  const match = new RegExp(pattern, 'u').exec(value);
  if (!match) return [];
  const forms = sameQuantityForms(atom, match[0], evidence).map(form => `“${form}”`);
  return [`${quote(match[0], value, match.index)}${forms.length ? `改写成${forms.join('或')}` : '所引来源没有可用写法，删掉'}`];
}
const excerptList = quotes => {
  const all = [...new Set(quotes)];
  return all.length > 3 ? [...all.slice(0, 3), `另有 ${all.length - 3} 处同类`] : all;
};
export function ofrEditorialClaims(output) {
  return [{ headlineZh: output?.headlineZh, leadZh: output?.leadZh, detailZh: [...strings(output?.dataGaps), output?.confidence?.reasonZh].join('\n'), sourceRefIds: output?.sourceRefIds },
    output?.pressureSynthesis, ...list(output?.weeklyTimeline), ...list(output?.keyTensions), ...list(output?.contextAnalysis), ...list(output?.crossMarketAnalysis), ...(output?.historicalComparison ? [output.historicalComparison] : []), ...list(output?.watchNext)].filter(record);
}
export function visibleOfrEditorialSections(output) {
  const section = value => (Array.isArray(value) ? value : [value]).filter(record).map(item => [...textFields.map(k => item[k]), item.date].filter(x => typeof x === 'string').join('\n')).join('\n');
  return { headline: output?.headlineZh || '', lead: output?.leadZh || '', timeline: section(output?.weeklyTimeline), pressureSynthesis: section(output?.pressureSynthesis), keyTensions: section(output?.keyTensions), context: section(output?.contextAnalysis), crossMarket: section(output?.crossMarketAnalysis), historicalComparison: section(output?.historicalComparison), watchNext: section(output?.watchNext), dataGaps: strings(output?.dataGaps).join('\n'), confidence: output?.confidence?.reasonZh || '' };
}
export function validateOfrEditorialInput(input, validateNewsDiscovery) {
  const errors = [];
  if (!record(input)) return { ok: false, errors: ['OFR input must be an object'], sourceRefIds: new Set() };
  for (const key of ['riskSnapshot','moduleSnapshot','score','decisionModel','positionGuidance','tradingSystem']) if (Object.hasOwn(input,key)) errors.push(`OFR input forbids retired field ${key}`);
  try { validatePublishedOfrComponent(input.pressureSnapshot); } catch (e) { errors.push(e.message); }
  if (input.historicalContext?.recentScores !== undefined) errors.push('OFR input forbids legacy score history');
  for (const k of ['generatedAt','sourceDataUpdatedAt']) if (!Number.isFinite(Date.parse(input[k]))) errors.push(`OFR input ${k} invalid`);
  if (Date.parse(input.sourceDataUpdatedAt) > Date.parse(input.generatedAt)) errors.push('OFR input source timestamp is future');
  if (input.pressureSnapshot && Date.parse(input.pressureSnapshot.asOf) > Date.parse(input.generatedAt)) errors.push('OFR input pressure timestamp is future');
  const facts = Array.isArray(input.structuredFacts) ? input.structuredFacts : [];
  const refs = Array.isArray(input.sourceRefs) ? input.sourceRefs : [];
  if (facts.length < 1 || facts.length > 60 || refs.length < 2 || refs.length > 120) errors.push('OFR input evidence bounds invalid');
  const ids = new Set(refs.map(x=>x?.id));
  if (ids.size !== refs.length || refs.some(x=>typeof x?.id !== 'string' || !x.id)) errors.push('OFR input source ids invalid or duplicated');
  for (const fact of facts) {
    if (typeof fact?.factZh !== 'string' || !fact.factZh.trim() || fact.factZh.length > 800 || !Array.isArray(fact.sourceRefIds) || !fact.sourceRefIds.length || fact.sourceRefIds.some(id=>!ids.has(id))) errors.push('OFR input structured fact or reference invalid');
  }
  const news = validateNewsDiscovery(input.newsContext); errors.push(...news.errors);
  const stories = input.newsContext?.stories || [];
  if (!stories.some(isUsableNews)) errors.push('OFR input requires credible news');
  for (const story of stories) {
    if (!ids.has(story.id)) errors.push('OFR input news source missing');
    const time=Date.parse(story.publishedAt), now=Date.parse(input.generatedAt);
    if (!Number.isFinite(time) || time > now || now-time > 7*86400000) errors.push('OFR input news date missing/future/stale');
  }
  for (const k of ['siteStructuredDataOnly','newsDiscoveryContextOnly','noSecrets','noRawArticleBody','readOnlyContext','excludesExistingAiLayers','excludesDecisionExecutionPositionFields']) if (input.boundaries?.[k] !== true) errors.push(`OFR input boundary ${k}`);
  for (const k of ['affectsGfrrScoring','affectsRiskModules','affectsDecisionModel','affectsExecutionLock','affectsPositionGuidance']) if (input.boundaries?.[k] !== false) errors.push(`OFR input boundary ${k}`);
  if (Buffer.byteLength(JSON.stringify(input),'utf8')>65536) errors.push('OFR input exceeds 64 KiB');
  return { ok:!errors.length, errors, sourceRefIds:ids };
}
export function validateOfrEditorialOutput(output, input, inputResult, unsafePatterns) {
  const errors = [...inputResult.errors];
  const warnings = [];
  const diagnostics = [];
  const root = record(output) ? output : {};
  const str=(v,label,min=1,max=1000)=>{if(typeof v!=='string'||v.trim().length<min||v.length>max)errors.push(`${label} must be nonempty text within bounds`);};
  const arr=(v,label,min=0,max=5)=>{if(!Array.isArray(v)||v.length<min||v.length>max){errors.push(`${label} array bounds invalid`);return [];}return v;};
  for (const key of Object.keys(root)) if (!rootKeys.has(key)) errors.push(`OFR output unknown/retired field ${key}`);
  if(root.schemaVersion!==OFR_OUTPUT_SCHEMA||root.provider!=='deepseek'||root.mode!=='external_ai_macro_risk_editorial')errors.push('OFR output identity invalid');
  if(root.sourceDataUpdatedAt!==input?.sourceDataUpdatedAt)errors.push('OFR output snapshot mismatch');
  if(!Number.isFinite(Date.parse(root.generatedAt)))errors.push('OFR output generatedAt invalid');
  str(root.headlineZh,'headline',1,90);str(root.leadZh,'lead',1,900);
  if(!record(root.pressureSynthesis))errors.push('pressureSynthesis required'); else str(root.pressureSynthesis.assessmentZh,'pressureSynthesis',1,1000);
  arr(root.weeklyTimeline,'weeklyTimeline',0,5); arr(root.keyTensions,'keyTensions',0,4); arr(root.contextAnalysis,'contextAnalysis',0,6); arr(root.crossMarketAnalysis,'crossMarketAnalysis',0,5);
  if(root.historicalComparison!==null && !record(root.historicalComparison))errors.push('historicalComparison must be object or null');
  for (const [key, fields] of [['weeklyTimeline',['date','titleZh','detailZh']],['keyTensions',['titleZh','detailZh']],['contextAnalysis',['topic','labelZh','assessmentZh']],['crossMarketAnalysis',['assetZh','observationZh','implicationZh']]]) {
    for (const [index, row] of list(root[key]).entries()) {
      const shape = reason => diagnostics.push({ claimPath: `${key}[${index}]`, fieldPath: `${key}[${index}]`, ruleCode: 'object_shape', sourceRefIds: [], excerpts: [reason] });
      if (!record(row)) { errors.push(`${key} contains non-object claim`); shape('不是对象'); continue; }
      for (const field of fields) str(row[field],`${key}.${field}`,1,1000);
      const extra = Object.keys(row).filter(k=>![...fields,'sourceRefIds'].includes(k));
      if (extra.length) { errors.push(`${key} unexpected field`); shape(extraFields(extra, [...fields, 'sourceRefIds'])); }
    }
  }
  if (record(root.historicalComparison)) for (const field of ['periodZh','similaritiesZh','differencesZh']) str(root.historicalComparison[field],`historicalComparison.${field}`,1,1000);
  for (const [key, fields] of [['pressureSynthesis', ['assessmentZh', 'sourceRefIds']], ['confidence', ['level', 'score', 'reasonZh']]]) {
    const extra = record(root[key]) ? Object.keys(root[key]).filter(k => !fields.includes(k)) : [];
    if (extra.length) { errors.push(`${key} unexpected field`); diagnostics.push({ claimPath: key, fieldPath: key, ruleCode: 'object_shape', sourceRefIds: [], excerpts: [extraFields(extra, fields)] }); }
  }
  const watch=arr(root.watchNext,'watchNext',1,5); for(const row of watch){str(row?.conditionZh,'watch condition');str(row?.whyItMattersZh,'watch reason');str(row?.invalidationZh,'watch invalidation');}
  const gaps=arr(root.dataGaps,'dataGaps',1,12);for(const gap of gaps)str(gap,'data gap',1,800);
  const attributions=arr(root.sourceAttribution,'sourceAttribution',1,120);
  if(!['low','medium','high'].includes(root.confidence?.level)||!Number.isFinite(root.confidence?.score)||root.confidence.score<0||root.confidence.score>100)errors.push('confidence invalid');
  str(root.confidence?.reasonZh,'confidence reason',1,800);
  for(const key of ['displayOnly','commentaryOnly','externalAiGenerated','usesExternalAiApi','notInvestmentAdvice'])if(root.boundaries?.[key]!==true)errors.push(`output.boundaries.${key} must be true`);
  for(const key of ['affectsGfrrScoring','affectsRiskModules','affectsTailRiskOverlay','affectsDecisionModel','affectsExecutionLock','affectsPositionGuidance','affectsWorldOrder','affectsOdp','affectsBubbleWatch'])if(root.boundaries?.[key]!==false)errors.push(`output.boundaries.${key} must be false`);
  const stories=new Map((input?.newsContext?.stories||[]).map(x=>[x.id,x]));
  const referred=new Set();
  const claims = ofrEditorialClaims(root);
  const visibleFields = [];
  const claimPaths = ['root', ...(record(root.pressureSynthesis) ? ['pressureSynthesis'] : []),
    ...['weeklyTimeline','keyTensions','contextAnalysis','crossMarketAnalysis'].flatMap(key => list(root[key]).filter(record).map(row => `${key}[${root[key].indexOf(row)}]`)),
    ...(record(root.historicalComparison) ? ['historicalComparison'] : []),
    ...list(root.watchNext).filter(record).map(row => `watchNext[${root.watchNext.indexOf(row)}]`)];
  for(const [claimIndex, claim] of claims.entries()){
    const claimPath = claimPaths[claimIndex] || 'root';
    for(const key of Object.keys(claim))if(!claimKeys.has(key))errors.push(`OFR claim unknown/retired field ${key}`);
    const refs=arr(claim.sourceRefIds,'claim sourceRefIds',1,12);
    if(!refs.length) diagnostics.push({claimPath,fieldPath:claimPath,ruleCode:'source_ref_count',sourceRefIds:refs});
    if(refs.some(id=>typeof id!=='string'||!inputResult.sourceRefIds.has(id))) { errors.push('OFR claim unknown source'); diagnostics.push({claimPath,fieldPath:claimPath,ruleCode:'unknown_source',sourceRefIds:refs}); }
    refs.forEach(id=>referred.add(id));
    if(refs.length && refs.every(id=>stories.get(id)?.evidenceStatus==='discovery_only')) { errors.push('OFR claim relies only on discovery_only'); diagnostics.push({claimPath,fieldPath:claimPath,ruleCode:'discovery_only_support',sourceRefIds:refs}); }
    const evidence=[...(input?.structuredFacts||[]).filter(f=>(f.sourceRefIds||[]).some(id=>refs.includes(id))).map(f=>f.factZh), ...refs.map(id=>stories.get(id)).filter(isUsableNews).map(storyEvidence)].join('\n');
    const text=[...textFields.map(k=>claim[k]),claim.date].filter(x=>typeof x==='string').join('\n');
    const supported=supportedNumbers(evidence);
    const numericFields = claimPath === 'root'
      ? [['root.headlineZh', root.headlineZh], ['root.leadZh', root.leadZh],
        ...list(root.dataGaps).map((value, index) => [`root.dataGaps[${index}]`, value]),
        ['root.confidence.reasonZh', root.confidence?.reasonZh]]
      : [...textFields, 'date'].map(field => [`${claimPath}.${field}`, claim[field]]);
    for (const [fieldPath, value] of numericFields) {
      if (typeof value === 'string') visibleFields.push({ claimPath, fieldPath, value, refs });
      const findings = inspectOfrSemanticFindings(value, {
        snapshot: input?.pressureSnapshot, sourceRefIds: refs,
        defaultPressure: claimPath === 'pressureSynthesis' || fieldPath === 'root.headlineZh'
      });
      for (const ruleCode of new Set(findings.map(finding => finding.code))) {
        errors.push(`OFR semantic boundary: ${ruleCode}`);
        const excerpts = excerptList(findings.filter(finding => finding.code === ruleCode).map(finding => quote(finding.term, finding.clause, finding.at)));
        diagnostics.push({ claimPath, fieldPath, ruleCode: 'ofr_semantic_boundary', subRule: ruleCode, sourceRefIds: refs, excerpts });
      }
    }
    // Preserve whole-claim currency/range context; per-field parsing is only
    // used to locate diagnostics and must not change acceptance semantics.
    for (const atom of ofrNumericEvidenceAtoms(text)) {
      if (!isSupportedNumber(atom, supported)) {
        errors.push(`OFR claim unsupported numeric/unit/date: ${atom.key}`);
        const [fieldPath, value] = numericFields.find(([, value]) => typeof value === 'string'
          && ofrNumericEvidenceAtoms(value).some(candidate => candidate.key === atom.key)) || [claimPath, ''];
        diagnostics.push({ claimPath, fieldPath, ruleCode: 'unsupported_numeric', atom, sourceRefIds: refs, excerpts: numberExcerpt(atom, value, evidence) });
      }
    }
    const compoundEvidence = new Set(compoundUnitAtoms(evidence));
    for (const atom of compoundUnitAtoms(text)) if (!compoundEvidence.has(atom)) { errors.push(`OFR compound financial unit unsupported: ${atom}`); diagnostics.push({claimPath,fieldPath:claimPath,ruleCode:'unsupported_compound_unit',sourceRefIds:refs}); }
    for(const match of text.matchAll(/(?:称|表示|写道|原文|指出|宣布|强调|宣称|声称|警告|报告|透露|提到|认为|said|stated|announced|emphasized|claimed|warned|reported|noted)\s*[:：]?\s*[“「"]([^”」"]+)[”」"]/giu))if(!evidence.includes(match[1])) { errors.push('OFR explicit quotation not supported by cited evidence'); diagnostics.push({claimPath,fieldPath:claimPath,ruleCode:'unsupported_quote',sourceRefIds:refs}); }
    if(claim.date && (!/^\d{4}-\d{2}-\d{2}$/u.test(claim.date)||!Number.isFinite(Date.parse(`${claim.date}T00:00:00Z`))||new Date(`${claim.date}T00:00:00Z`).toISOString().slice(0,10)!==claim.date)) { errors.push('OFR timeline date invalid'); diagnostics.push({claimPath,fieldPath:`${claimPath}.date`,ruleCode:'timeline_date',sourceRefIds:refs}); }
  }
  // Membership in cited evidence cannot bind a number to the correct pressure field.
  if (pressureContainsNumericContent(root.pressureSynthesis?.assessmentZh)) {
    errors.push('OFR pressure prose must leave numeric readings to program projection');
    diagnostics.push({ claimPath: 'pressureSynthesis', fieldPath: 'pressureSynthesis.assessmentZh', ruleCode: 'pressure_numeric_prose', sourceRefIds: root.pressureSynthesis?.sourceRefIds });
  }
  const attrs=new Set(attributions.map(x=>x?.sourceRefId));if(attrs.size!==attributions.length)errors.push('duplicate attribution');
  for(const id of referred)if(!attrs.has(id))errors.push('OFR citation lacks attribution');
  for(const id of attrs)if(!inputResult.sourceRefIds.has(id))errors.push('unknown attribution source');
  if(![...referred].some(id=>isUsableNews(stories.get(id))))errors.push('OFR commentary must cite credible news');
  const sections=visibleOfrEditorialSections(root), visible=Object.values(sections).join('\n');
  if(visible.length>6800||Buffer.byteLength(JSON.stringify(root),'utf8')>65536)errors.push('OFR output exceeds size limit');
  if(visible.length<800)warnings.push('本期为有依据的简版，未达到建议篇幅。');
  if((root.contextAnalysis?.length||0)<3)warnings.push('本期独立结构观察覆盖有限，不补写无依据栏目。');
  const unnamed=claims.some(claim=>strings(claim.sourceRefIds).map(id=>stories.get(id)).some(s=>s?.evidenceStatus==='attributed_media'&&!namesPublisher(textFields.map(k=>claim[k]||'').join('\n'),s.sourceName)));
  if(unnamed)warnings.push('部分段落引用媒体报道时没有写明媒体名称，请结合该段来源阅读。');
  if(referred.size<12)warnings.push('本期实际引用来源少于建议数量，保留简版与覆盖限制。');
  for (const [pattern, error, ruleCode] of [...unsafePatterns.map(pattern => [pattern, 'OFR output unsafe wording', 'unsafe_wording']),
    [RETIRED_ADVICE, 'OFR output revives retired scoring or allocation advice', 'retired_score_or_allocation']]) {
    if (!pattern.test(visible)) continue;
    errors.push(error);
    for (const { claimPath, fieldPath, value, refs } of visibleFields) {
      const matches = [...value.matchAll(new RegExp(pattern, `${pattern.flags}g`))];
      if (matches.length) diagnostics.push({ claimPath, fieldPath, ruleCode, sourceRefIds: refs, excerpts: excerptList(matches.map(match => quote(match[0], value, match.index))) });
    }
  }
  return {ok:!errors.length,errors,warnings,diagnostics,visibleTextLength:visible.length,visibleTextSectionLengths:Object.fromEntries(Object.entries(sections).map(([k,v])=>[k,v.length])),referencedSourceCount:referred.size};
}

// A monetary amount and its explicit denominator are one token. This also
// rejects dropping a denominator entirely, not just changing barrel to tonne.
function compoundUnitAtoms(text) {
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
