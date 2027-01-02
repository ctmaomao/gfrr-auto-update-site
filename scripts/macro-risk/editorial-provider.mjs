import { gateRejectionFacts, safeProviderDiagnostics } from '../lib/editorial-safe-diagnostics.mjs';
import { isUsableNews } from '../bubble-watch/editorial-evidence-policy.mjs';
import { withDeepSeekBudget } from '../lib/deepseek-budget.mjs';
import { EDITORIAL_REPAIR_CALLS_PER_RUN, buildRepairUserPrompt } from '../lib/editorial-repair.mjs';
import { numberFormGuide } from './editorial-number-forms.mjs';
import {
  DEFAULT_DEEPSEEK_MODEL
} from '../external-ai/provider-adapters.mjs';
import {
  OUTPUT_SCHEMA,
  OFR_INPUT_SCHEMA,
  OFR_OUTPUT_SCHEMA,
  RISK_MODULES,
  assertValid,
  validateEditorialInput,
  validateEditorialOutput
} from './editorial-contract.mjs';

// Passes every OFR wording rule for any snapshot, without a source (unit-tested).
export const SAFE_HEADLINE = '金融压力读数与本期新闻观察';
const HEADLINE_FIX = `标题只能按 (a) 改：整句重写成事件本身，不提 OFR 和压力高低，不含任何受检词，也不换成另一个受检词；没有把握就原样写“${SAFE_HEADLINE}”。`;
export const EDITORIAL_PROVIDER_CONFIG = Object.freeze({
  provider: 'deepseek',
  model: DEFAULT_DEEPSEEK_MODEL,
  timeoutMs: 120_000,
  maxTokens: 8_000,
  temperature: 0.2,
  maxCallsPerRun: 1 + EDITORIAL_REPAIR_CALLS_PER_RUN,
  retryCount: 0,
  repairCallsPerRun: EDITORIAL_REPAIR_CALLS_PER_RUN
});

export function buildEditorialSystemPrompt(input = null) {
  if (input?.schemaVersion === OFR_INPUT_SCHEMA) return buildOfrEditorialSystemPrompt();
  return `你是 GFRR 的宏观风险主编。请把近 7 日可信新闻与站内结构化数据综合成中文宏观判读，输出严格 JSON，不要 Markdown。

目标：产出 4,000–5,600 个可见中文字符，信息密度接近专业周报；允许范围为 2,000–6,800 字，但不得为凑字数重复。结论必须是“当前压力判读”，不得伪装成危机预测、战争概率、投资建议或交易信号。

可见正文预算：只统计前端实际展示的标题、日期、正文、数据限制与置信度说明；不计 sourceRefIds、module 枚举、claimType、auditFlags 或其他机器元数据。
- leadZh 是 Hero 导语，目标 350–600 字，必须不超过 650 字；只概括总分、主风险链、关键张力和证据边界。
- weeklyTimeline 恰好 3 条，每条 detailZh 100–170 字；keyTensions 恰好 2 条，每条 detailZh 180–280 字。
- moduleAnalysis 恰好 6 条，每条 assessmentZh 180–250 字；不得把其他章节原句重复到六模块。
- crossMarketAnalysis 恰好 3 条，每条 observationZh 与 implicationZh 各 70–120 字。
- historicalComparison 的 similaritiesZh 与 differencesZh 各 140–200 字。
- watchNext 恰好 3 条；每条 conditionZh 不超过 50 字、whyItMattersZh 不超过 100 字、invalidationZh 不超过 80 字。
- dataGaps 恰好 2 条，每条不超过 80 字；confidence.reasonZh 不超过 140 字。
- 输出前按上述真实可见字段汇总自检，目标 4,000–5,600 字且必须不超过 6,200 字，为 6,800 字 hard cap 保留缓冲。超长时完整重写压缩，不得截断 JSON、不得把溢出内容搬到机器字段，也不得依赖 adapter/writer 修正。

硬性事实与边界：
- 标题、节目名称、视频介绍和发布时间不能代替正文结论或事件日期；不得把就业主题节目写成测得的劳动统计。同一新闻稿被不同网站转载不等于独立确认。只复述合格摘要确有支持的事实或具出处观点。
- GFRR 分数及六大模块是既有规则结果；你只能解释，不得重算、改写或建议调整。
- weeklyTimeline、scoreSynthesis、keyTensions、moduleAnalysis、crossMarketAnalysis、historicalComparison、watchNext 中的每一个对象都视为事实性断言。
- 若任一事实性断言引用 discovery_only 新闻，同一个 sourceRefIds 数组还必须至少包含一条站内结构化数据或 official/cross_checked/attributed_media 新闻；只在 sourceAttribution 补来源不算合格。
- 无法为 discovery_only 新闻找到独立支撑时，不得输出该新闻断言，应改用有依据的站内结构化事实。
- 整份输出的事实对象引用集合必须至少实际引用 1 条 official/cross_checked/attributed_media 新闻；weeklyTimeline 至少一个对象必须引用可信新闻。只在 sourceAttribution 列出可信新闻不算合格。
- 所有事实段落都必须提供 sourceRefIds，且只能使用输入 sourceRefs 中的 id。
- 每个事实对象的 sourceRefIds 必须是含 1–12 个字符串的 JSON 数组，不能是字符串、null 或空数组；建议仅选 2–6 条直接支撑该段的来源，不得复制整个来源目录。
- historicalComparison 同样遵守单段 1–12 条引用上限。若一段必须依赖超过 12 条来源，先收窄并重写论断，再核对每项事实均有支撑；不得机械截断引用或删除必要证据。
- 历史比较必须同时写相似点与差异点，并明确不代表危机概率或时间预测。
- 不得给出买卖、仓位、现金比例、目标价、止损、风险敞口或执行建议。
- 不得复述输入中不存在的具体数字、日期或事实。
- dataGaps 必须至少保留一项；confidence.score 必须是 0–100 整数，不是 0–1 概率。

严格输出字段：
{
  "headlineZh": "8–90 字",
  "leadZh": "80–900 字 hard contract；本次目标 350–600 字且必须不超过 650 字",
  "weeklyTimeline": [{"date":"YYYY-MM-DD","titleZh":"...","detailZh":"...","sourceRefIds":["..."]}],
  "scoreSynthesis": {"assessmentZh":"...","sourceRefIds":["..."]},
  "keyTensions": [{"titleZh":"...","detailZh":"...","sourceRefIds":["..."]}],
  "moduleAnalysis": [{"module":"energy|geopolitical|inflation|liquidity|debt|banking","labelZh":"...","score":0,"assessmentZh":"...","sourceRefIds":["..."]}],
  "crossMarketAnalysis": [{"assetZh":"...","observationZh":"...","implicationZh":"...","sourceRefIds":["..."]}],
  "historicalComparison": {"periodZh":"...","similaritiesZh":"...","differencesZh":"...","sourceRefIds":["..."]},
  "watchNext": [{"conditionZh":"...","whyItMattersZh":"...","invalidationZh":"...","sourceRefIds":["..."]}],
  "dataGaps": ["..."],
  "sourceAttribution": [{"sourceRefId":"...","claimType":"site_structured_data|official_news_context|cross_checked_news_context|attributed_media_news_context|discovery_only_news_context","noteZh":"..."}],
  "confidence": {"level":"low|medium|high","score":0,"reasonZh":"..."},
  "auditFlags": ["current_pressure_not_forecast","read_only_editorial","source_attributed"],
  "boundaries": {
    "displayOnly":true,"commentaryOnly":true,"externalAiGenerated":true,"usesExternalAiApi":true,"notInvestmentAdvice":true,
    "affectsGfrrScoring":false,"affectsRiskModules":false,"affectsTailRiskOverlay":false,"affectsDecisionModel":false,
    "affectsExecutionLock":false,"affectsPositionGuidance":false,"affectsWorldOrder":false,"affectsOdp":false,"affectsBubbleWatch":false
  }
}

合同允许范围：weeklyTimeline 3–5；keyTensions 2–4；moduleAnalysis 恰好 6 且顺序为 ${RISK_MODULES.join(', ')}；crossMarketAnalysis 3–5；watchNext 3–5；dataGaps 1–12。本次生成必须采用上方较窄预算，不得把合同兼容上限当作目标。`;
}

// One named publisher is a report with a source, not a confirmed fact.
function mediaAttributionRule(input) {
  const media = (input?.newsContext?.stories || []).filter(story => story.evidenceStatus === 'attributed_media' && isUsableNews(story));
  if (!media.length) return '';
  return `其中单家媒体报道：${JSON.stringify(media.map(story => ({ id: story.id, sourceName: story.sourceName })))}。引用它们的段落要在正文写明媒体名称，用“据……报道”或“……认为”这类说法，转述时不加引号；不得写成已核实的事实，也不得把报道里的预测或观点写成结论。\n`;
}

export function buildEditorialUserPrompt(input) {
  if (input?.schemaVersion === OFR_INPUT_SCHEMA) {
    const credibleNewsIds = (input.newsContext?.stories || [])
      .filter(isUsableNews)
      .map(story => story.id);
    const discoveryOnlyIds = (input.newsContext?.stories || [])
      .filter(story => story.evidenceStatus === 'discovery_only')
      .map(story => story.id);
    return `只返回 JSON。按实际证据写简版，不凑字数或栏目。每段 sourceRefIds 必须属于输入；discovery_only 不可独立支撑事实：任何一个对象的 sourceRefIds 只有 discovery_only 编号，整篇都不发稿。
本期可引用的可信新闻（official/cross_checked/attributed_media）IDs：${JSON.stringify(credibleNewsIds)}。
${mediaAttributionRule(input)}仅供发现的 discovery_only IDs：${JSON.stringify(discoveryOnlyIds)}。
至少一个实际事实对象的 sourceRefIds 必须引用上述可信新闻 ID，且该对象的事实确由该新闻摘要支持。只在 sourceAttribution 列出不算实际引用；不得为满足引用要求添加与正文无关的 ID。没有合格摘要支撑的事实就不写，不得用标题或发布时间补造内容。
正文数字、金额、币种、单位、日期必须与同段引用一致；明确引语必须逐字存在于被引证据。
数值引用池仅为同段sourceRefIds对应的structuredFacts.factZh和合格新闻摘要。pressureSnapshot、pressureFreshness、historicalContext的数值供程序展示或背景理解，不能单独充当正文数值依据；不从这些对象另取历史读数、期限或端点加入正文。
输入中的 dataGaps、窗口日期、搜索渠道数和新闻条数属于采集元数据，不是 sourceRefIds 所引用的事实正文。不要照抄其中的“近7日”“1条”等数字到正文或 dataGaps；可定性披露“新闻覆盖有限”“搜索渠道响应不完整”，不得把元数据数字移到别处或拼接无关来源来通过核验。
数字写法表：程序连写法一起核对，数值对、写法不对同样整篇不发稿。例如来源写 10-year，正文写“10年期”被拒，写“十年期”通过；来源写 8 basis points，写“8个基点”被拒，写“8基点”通过；来源写 900,000，写“90万”被拒，写“900000”通过。下表按新闻编号列出新闻里能写的数字和日期，冒号左边是原文，右边是正文写法：意思以原文为准，右边逐字照抄，不换算，也不加单位、币种或“每桶”；该编号必须在同一对象的 sourceRefIds 里。表里没有的新闻数字和日期一律不写，改成“小幅上升”“明显减少”这类定性说法。同一对象还引用了提到加拿大、澳大利亚、新西兰、新加坡或香港的来源时，美元金额会判为币种不明，也不写。structuredFacts 的数字照 factZh 原样写。weeklyTimeline 的 date 写成 YYYY-MM-DD，取 reportDate 或表里的完整日期；reportDate 是报道日期，不是事件日期。
${JSON.stringify(numberFormGuide(input))}
${ofrWordingRules(input)}
OFR 数字由程序展示。pressureSynthesis.assessmentZh 只写定性解释，不含数字、日期、期限、百分位值或编号列表；也不用中文数字规避。它仍须引用对应的站内来源。
紧凑证据包：\n${JSON.stringify(input)}
输出前逐项自检：仅用本版本字段；缺证据的可选栏目用[]或null；顶层sourceRefIds覆盖headlineZh/leadZh/dataGaps/confidence.reasonZh中的事实，其它对象单独引用；实际引用至少一条内容相关的可信新闻；pressureSynthesis纯定性；逐字段核对OFR受检词只出现在本期合格句里且对应来源已在同一对象的sourceRefIds；所有具体数值及日期有同段证据；字段长度和数组数量符合系统契约；完成整个JSON，不依赖程序删除不合格正文。`;
  }
  const credibleNewsIds = (input?.newsContext?.stories || [])
    .filter(isUsableNews)
    .map((story) => story.id);
  const credibleCount = credibleNewsIds.length;
  const discoveryOnlyIds = (input?.newsContext?.stories || [])
    .filter((story) => story?.evidenceStatus === 'discovery_only')
    .map((story) => story.id);
  const independentSourceRefIds = (input?.sourceRefs || [])
    .filter((source) => source?.kind === 'site_structured' || credibleNewsIds.includes(source?.id))
    .map((source) => source.id);
  return `请依据以下紧凑证据包生成本期宏观判读。可用可信新闻 ${credibleCount} 条。只返回 JSON 对象。

长度自检（输出前必须执行）：
1. 只汇总前端真实可见字段，不计 sourceRefIds 或其他机器元数据；总计目标 4,000–5,600 字，必须不超过 6,200 字。
2. 逐项核对系统提示中的分区数量和字符预算，尤其是 leadZh 必须不超过 650 字，weeklyTimeline/keyTensions/crossMarketAnalysis/watchNext 分别采用 3/2/3/3 条。
3. 若超出任一预算，先完整重写压缩；不得截断 JSON、不得将正文移入 sourceRefIds/sourceAttribution/auditFlags、不得依赖 adapter/writer 修正。

逐项引用自检（输出前必须执行）：
1. 逐一检查 weeklyTimeline、scoreSynthesis、keyTensions、moduleAnalysis、crossMarketAnalysis、historicalComparison、watchNext 内每个对象的 sourceRefIds。
2. 可信新闻 source IDs = ${JSON.stringify(credibleNewsIds)}；整份输出的事实对象 sourceRefIds 并集必须至少引用其中 1 条，且 weeklyTimeline 至少一个对象必须引用其中 1 条。仅在 sourceAttribution 列出不算合格。
${mediaAttributionRule(input)}3. discovery_only source IDs = ${JSON.stringify(discoveryOnlyIds)}。
4. 可提供独立支撑的 source IDs = ${JSON.stringify(independentSourceRefIds)}。
5. 若某个 sourceRefIds 含任一 discovery_only ID，同一个数组必须同时含至少一个可独立支撑 ID；仅在 sourceAttribution 中补 ID 无效。
6. 禁止示例：{"sourceRefIds":["discovery_only_id"]}。合格示例：{"sourceRefIds":["discovery_only_id","site_structured_or_credible_news_id"]}。
7. 无法满足时删除该 discovery_only 断言，改写为由站内结构化数据支撑的当前压力判断；不得编造支撑来源。
8. 对每个事实对象确认 sourceRefIds 是 1–12 项字符串数组；优先 2–6 条直接相关来源，historicalComparison 也不能汇集全部来源。超过上限须先收窄并重写论断，再重新检查事实支撑；禁止截断引用或依赖 adapter/writer 修正。

紧凑证据包：
${JSON.stringify(input)}`;
}

export function validateEditorialPrompt(input) {
  const system = buildEditorialSystemPrompt(input);
  if (input?.schemaVersion === OFR_INPUT_SCHEMA) {
    const required = ['pressureSynthesis', '不生成仓位', '校准历史均值', '严格过去十年', '本站当前快照', 'OFR 官方提供'];
    const missingMarkers = required.filter(marker => !system.includes(marker));
    return { ok: missingMarkers.length === 0, missingMarkers };
  }
  const user = buildEditorialUserPrompt(input);
  const required = ['4,000–5,600', '2,000–6,800', '不计 sourceRefIds', 'weeklyTimeline 恰好 3', 'keyTensions 恰好 2', 'crossMarketAnalysis 恰好 3', 'watchNext 恰好 3', '不超过 6,200', '长度自检', '不得截断 JSON', '不得依赖 adapter/writer 修正', 'discovery_only', '逐项引用自检', '可信新闻 source IDs', '必须至少引用其中 1 条', 'weeklyTimeline 至少一个对象', '同一个 sourceRefIds', '不得重算', '不得伪装成危机预测', 'sourceRefIds', '恰好 6', 'confidence.score', '只返回 JSON'];
  const missingMarkers = required.filter((marker) => !`${system}\n${user}`.includes(marker));
  return { ok: missingMarkers.length === 0, missingMarkers };
}

function responseDiagnostics(responseJson, status = null) {
  const choice = Array.isArray(responseJson?.choices) ? responseJson.choices[0] : null;
  const message = choice?.message && typeof choice.message === 'object' ? choice.message : null;
  const content = message?.content;
  const usage = responseJson?.usage && typeof responseJson.usage === 'object' ? responseJson.usage : null;
  const trimmed = typeof content === 'string' ? content.trim() : '';
  return {
    httpStatus: status,
    errorType: typeof responseJson?.error?.type === 'string' ? responseJson.error.type.slice(0, 80) : null,
    errorCode: typeof responseJson?.error?.code === 'string' ? responseJson.error.code.slice(0, 80) : null,
    responseModel: typeof responseJson?.model === 'string' ? responseJson.model.slice(0, 80) : null,
    choicesCount: Array.isArray(responseJson?.choices) ? responseJson.choices.length : 0,
    finishReason: typeof choice?.finish_reason === 'string' ? choice.finish_reason.slice(0, 80) : null,
    hasContent: trimmed.length > 0,
    contentLength: typeof content === 'string' ? content.length : null,
    contentStartsWithObject: trimmed.startsWith('{'),
    contentEndsWithObject: trimmed.endsWith('}'),
    usage: usage ? Object.fromEntries(Object.entries(usage).filter(([, value]) => Number.isFinite(value))) : null
  };
}

function collectSourceRefIds(value, output = new Set()) {
  if (Array.isArray(value)) value.forEach((item) => collectSourceRefIds(item, output));
  else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (key === 'sourceRefIds' && Array.isArray(item)) item.forEach((entry) => typeof entry === 'string' && output.add(entry));
      else collectSourceRefIds(item, output);
    }
  }
  return output;
}

function deterministicAttribution(source) {
  const claimType = source?.kind === 'site_structured'
    ? 'site_structured_data'
    : source?.sourceClass === 'official'
      ? 'official_news_context'
      : source?.sourceClass === 'cross_checked'
        ? 'cross_checked_news_context'
        : source?.sourceClass === 'attributed_media'
          ? 'attributed_media_news_context'
          : 'discovery_only_news_context';
  return {
    sourceRefId: source.id,
    claimType,
    noteZh: `${source.sourceName || source.domain || source.id}（${claimType === 'site_structured_data' ? '站内结构化数据' : '近 7 日新闻上下文'}）`.slice(0, 90)
  };
}

export function normalizeOutput(output, input, generatedAt, model) {
  const normalized = {
    ...output,
    schemaVersion: input.schemaVersion === OFR_INPUT_SCHEMA ? OFR_OUTPUT_SCHEMA : OUTPUT_SCHEMA,
    generatedAt,
    sourceDataUpdatedAt: input.sourceDataUpdatedAt,
    provider: 'deepseek',
    model,
    mode: 'external_ai_macro_risk_editorial'
  };
  if (input.schemaVersion === OFR_INPUT_SCHEMA) {
    for (const key of ['weeklyTimeline', 'keyTensions', 'contextAnalysis', 'crossMarketAnalysis']) {
      if (!Object.hasOwn(normalized, key)) normalized[key] = [];
    }
    if (!Object.hasOwn(normalized, 'historicalComparison')) normalized.historicalComparison = null;
  }
  if (normalized.confidence && Number.isFinite(normalized.confidence.score) && normalized.confidence.score > 0 && normalized.confidence.score <= 1) {
    normalized.confidence = { ...normalized.confidence, score: Math.round(normalized.confidence.score * 100) };
  }
  const sourceMap = new Map((input.sourceRefs || []).map((source) => [source.id, source]));
  const referencedIds = collectSourceRefIds(normalized);
  const existing = new Map((Array.isArray(normalized.sourceAttribution) ? normalized.sourceAttribution : [])
    .filter((item) => referencedIds.has(item?.sourceRefId) && sourceMap.has(item.sourceRefId))
    .map((item) => [item.sourceRefId, item]));
  normalized.sourceAttribution = [...referencedIds].map((id) => existing.get(id) || deterministicAttribution(sourceMap.get(id) || { id }));
  return normalized;
}

export function parseEditorialProviderContent(content) {
  if (typeof content !== 'string' || !content.trim()) throw new SyntaxError('provider content is empty');
  const trimmed = content.trim();
  try {
    return JSON.parse(trimmed);
  } catch (directError) {
    const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/iu);
    if (!fenced) throw directError;
    return JSON.parse(fenced[1]);
  }
}

export function classifyProviderFailure(error) {
  if (/^deepseek_(?:budget|count)_[a-z_]+$/u.test(error?.budgetCode || '')) return { category: error.budgetCode, retryAllowedInSameRun: false, recommendedAction: 'Inspect the workflow admission status before another run; do not retry automatically.' };
  if (error?.name === 'AbortError' || error?.category === 'provider_timeout') return { category: 'provider_timeout', retryAllowedInSameRun: false };
  if ([429, 500, 502, 503, 504].includes(error?.httpStatus)) return { category: 'provider_unavailable', retryAllowedInSameRun: false };
  if (error?.category === 'provider_output_contract_invalid' && error?.responseDiagnostics?.finishReason === 'length') return { category: 'provider_output_truncated', retryAllowedInSameRun: false };
  return { category: error?.category || 'provider_unknown_error', retryAllowedInSameRun: false };
}

export async function requestEditorial({ input, apiKey, fetchImpl = fetch, now = () => new Date(), config = EDITORIAL_PROVIDER_CONFIG, budget = withDeepSeekBudget }) {
  assertValid(validateEditorialInput(input), 'macro risk editorial provider input');
  const prompt = validateEditorialPrompt(input);
  if (!prompt.ok) throw new Error(`macro risk editorial prompt contract missing: ${prompt.missingMarkers.join(', ')}`);
  if (typeof apiKey !== 'string' || !apiKey.trim()) throw new Error('DEEPSEEK_API_KEY is required');
  const systemPrompt = buildEditorialSystemPrompt(input);
  const userPrompt = buildEditorialUserPrompt(input);
  // One counted request. Each call claims its own weekly slot inside budget(),
  // so the rewrite below is never free of the weekly limit. `dispatched` counts
  // requests the gate admitted and handed to the provider transport.
  let dispatched = 0;
  async function send(userContent) {
    const controller = new AbortController();
    let timeout;
    let response;
    let responseJson;
    const payload = {
      model: config.model,
      stream: false,
      temperature: config.temperature,
      max_tokens: config.maxTokens,
      thinking: { type: 'disabled' },
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent }
      ]
    };
    try {
      responseJson = await budget({ key: apiKey, payload, consumer: 'macro-editorial' }, async ({ url, headers, body }) => {
        timeout = setTimeout(() => controller.abort(), config.timeoutMs);
        dispatched += 1;
        response = await fetchImpl(url, { method: 'POST', headers, body, redirect: 'error', signal: controller.signal });
        try {
          responseJson = await response.json();
        } catch (cause) {
          if (cause?.name === 'AbortError' || controller.signal.aborted) { const timeoutError = new Error('DeepSeek response body timed out'); timeoutError.name = 'AbortError'; throw timeoutError; }
          const error = new Error('DeepSeek response envelope was not valid JSON');
          error.category = 'provider_response_envelope_invalid';
          error.httpStatus = response?.status || null;
          error.responseDiagnostics = responseDiagnostics(null, response?.status || null);
          throw error;
        }
        if (!response.ok) {
          const error = new Error(`DeepSeek HTTP ${response.status}`);
          error.httpStatus = response.status;
          error.responseDiagnostics = responseDiagnostics(responseJson, response.status);
          throw error;
        }
        return responseJson;
      });
    } catch (error) {
      if (error?.name === 'AbortError') error.category = 'provider_timeout';
      else if (!error?.category && !response) error.category = 'provider_transport_error';
      else if (error?.budgetCode && response) {
        error.responseDiagnostics = { ...responseDiagnostics(responseJson, response.status), ...gateRejectionFacts(error, responseJson) };
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
    return { responseJson, status: response?.status || null };
  }

  // The same contract judges the first draft and the rewrite.
  function judge({ responseJson, status }) {
    const finishReason = responseJson?.choices?.[0]?.finish_reason;
    if (input.schemaVersion === OFR_INPUT_SCHEMA && finishReason !== 'stop') {
      const error = new Error('DeepSeek response did not complete normally');
      error.category = finishReason === 'length' ? 'provider_output_truncated' : 'provider_completion_invalid';
      error.responseDiagnostics = responseDiagnostics(responseJson, status);
      throw error;
    }
    const content = responseJson?.choices?.[0]?.message?.content;
    let parsed;
    try {
      parsed = parseEditorialProviderContent(content);
    } catch {
      const error = new Error('DeepSeek message content was not valid JSON');
      error.category = 'invalid_provider_json';
      error.responseDiagnostics = responseDiagnostics(responseJson, status);
      throw error;
    }
    const output = normalizeOutput(parsed, input, now().toISOString(), config.model);
    const validation = validateEditorialOutput(output, input);
    if (!validation.ok) {
      const error = new Error('DeepSeek macro risk editorial output failed contract validation');
      error.category = 'provider_output_contract_invalid';
      error.responseDiagnostics = {
        ...responseDiagnostics(responseJson, status),
        contract: {
          errorCount: validation.errors.length,
          visibleTextLength: validation.visibleTextLength,
          visibleTextSectionLengths: validation.visibleTextSectionLengths,
          errors: validation.errors.slice(0, 24),
          claims: validation.diagnostics || [],
          diagnosticsTruncated: (validation.diagnostics?.length || 0) > 24
        }
      };
      error.responseDiagnostics = safeProviderDiagnostics(error.responseDiagnostics, input, apiKey);
      if (finishReason === 'stop') error.rejected = { content, validation };
      throw error;
    }
    return { output, responseJson, status };
  }

  // A draft the contract rejected gets one rewrite with the validator's
  // findings; judge() applies the unchanged contract to the rewrite. Transport,
  // budget, truncation and JSON failures are never rewritten.
  let accepted;
  let apiCallCount = 1;
  try {
    accepted = judge(await send(userPrompt));
  } catch (error) {
    const rejected = error?.rejected;
    if (error && typeof error === 'object') delete error.rejected;
    if (!rejected || !(config.repairCallsPerRun >= 1)) throw error;
    let rewrite;
    try {
      rewrite = await send(buildRepairUserPrompt(userPrompt, rejected.content, {
        errors: rejected.validation.errors,
        fields: (rejected.validation.diagnostics || []).map(row => `${row.fieldPath}：${row.subRule || row.ruleCode}${row.excerpts?.length ? `：${row.excerpts.join('、')}` : row.atom?.key ? `（${row.atom.key}）` : ''}`),
        notes: (rejected.validation.diagnostics || []).some(row => row.fieldPath === 'root.headlineZh' && row.subRule) ? [HEADLINE_FIX] : []
      }));
    } catch {
      // The original rejection is reported. `attempted` is true only when the
      // rewrite request was actually sent: a gate refusal sends nothing.
      error.repair = { attempted: dispatched === 2, completed: false };
      throw error;
    }
    apiCallCount = 2;
    try {
      accepted = judge(rewrite);
    } catch (repairError) {
      if (repairError && typeof repairError === 'object') { delete repairError.rejected; repairError.repair = { attempted: true, completed: true }; repairError.firstDraftDiagnostics = error.responseDiagnostics; }
      throw repairError;
    }
  }

  return {
    output: accepted.output,
    diagnostics: {
      provider: 'deepseek',
      model: config.model,
      apiCallCount,
      retryCount: 0,
      repairCount: apiCallCount - 1,
      timeoutMs: config.timeoutMs,
      maxTokens: config.maxTokens,
      response: responseDiagnostics(accepted.responseJson, accepted.status)
    }
  };
}


export function buildOfrEditorialSystemPrompt() {
  return `你是 GFRR 的宏观压力解释编辑。只根据输入证据输出中文严格 JSON。
标题、节目名称、视频介绍和发布时间不能代替正文结论或事件日期；不得把就业主题节目写成测得的劳动统计。同一新闻稿被不同网站转载不等于独立确认。只复述合格摘要确有支持的事实或具出处观点。
主读数是 OFR 官方发表的金融压力指数原值，可负可零；不是0–100风险评分、危机概率或仓位模型。当前/缓存/过期/缺失状态和实际观察日必须尊重。独立结构指标不是 OFR 的分解或加分。旧总分、模块分及旧分历史已退役，不能重新引入。不生成仓位、买卖、配置、执行、危机概率或确定性崩盘指令。
以下字样由程序逐字检查，出现在任何可见字段整篇都不发稿，写在否定句或免责句里也一样：“买入、卖出、加仓、减仓、建仓、清仓、做多、做空”与“建议、应当、可以、机会、信号、点位”连用；“目标价”“止损位”；“仓位、配置、现金、敞口”接“比例、建议、上限”；“现金仓位”；“必然、一定、确定”接“危机、崩盘、衰退、战争、暴跌”；危机、战争、衰退或崩盘的概率、几率接数字；“总分、综合分、风险评分、模块分”接数字。所以不写“不构成仓位建议”“不一定衰退”这类句子，页面已固定展示免责说明。
原值相对 OFR 校准历史均值的正负，与严格过去十年样本中的排序，是两个不同基准；同一分句必须明确比较基准和方向，负值不能当作样本排序靠前或靠后的依据，也不能当作任何压力状态的依据，具体受检词与合格句见用户消息。任何标题、导语、压力解释、张力、数据限制或置信度说明都遵守该规则。contributionsPublished=false 仅是本站当前快照未纳入类别/地区贡献的限制；OFR 官方提供这些贡献，不得写“OFR未公布贡献分解”。
数字标签（OFR原值、实际观察日、周变化端点及百分位）由程序从已验证快照展示，不要在 pressureSynthesis 复述数字。正文解释关系和限制。其它具体数字、日期、币种和单位只能来自同段引用证据；不能根据同一个数字猜测含义。明确引语须逐字存在，不能将一般术语包装成别人原话。
可以写有依据的简版。目标为800–2400字，只是建议；不为满足栏目/来源数量凑字。保留6800字/64KiB上限、有效JSON和所有安全边界。只有真正有依据的栏目才写，空栏目用[]、无历史比较用null。每个事实对象都要1–12条合法sourceRefIds；headline/lead/dataGaps/confidence的事实引用用顶层sourceRefIds。全文必须实际引用至少一条 official/cross_checked/attributed_media 新闻，discovery_only 不能单独支撑事实。attributed_media 是一家具名媒体的单独报道，引用时在正文写明媒体名称，不写成已核实的事实。dataGaps至少一条，watchNext至少一条可观察条件和反证。
字段上限不是写作目标：headlineZh为1–90字，leadZh为1–900字；pressureSynthesis.assessmentZh及各栏目单个正文字段为1–1000字；每条dataGaps和confidence.reasonZh为1–800字。weeklyTimeline最多5条，keyTensions最多4条，contextAnalysis最多6条，crossMarketAnalysis最多5条，watchNext为1–5条，dataGaps为1–12条。空白字符串不合格，不能用未声明字段承接超长正文。
可选栏目若有依据才填充，严格使用以下对象字段，不猜测同义字段名：
keyTensions: [{"titleZh":"张力标题","detailZh":"两侧证据与限制","sourceRefIds":["..."]}]
crossMarketAnalysis: [{"assetZh":"市场名称","observationZh":"已知观察","implicationZh":"解释与限制","sourceRefIds":["..."]}]
historicalComparison: {"periodZh":"有证据的历史时期","similaritiesZh":"有依据的相似点","differencesZh":"有依据的差异点","sourceRefIds":["..."]}，无依据时为null。
栏目对象多一个字段也会整篇不发稿：weeklyTimeline 只有 date、titleZh、detailZh、sourceRefIds；contextAnalysis 只有 topic、labelZh、assessmentZh、sourceRefIds；keyTensions、crossMarketAnalysis、pressureSynthesis、confidence 只有示例里的字段。
只返回这些字段，不输出scoreSynthesis/moduleAnalysis或风险score数值标签；confidence.score是唯一编辑信心字段，使用0–100整数，不是风险读数或概率：
{"headlineZh":"标题","leadZh":"导语","sourceRefIds":["..."],"pressureSynthesis":{"assessmentZh":"只解释，不复述数字","sourceRefIds":["..."]},"weeklyTimeline":[{"date":"YYYY-MM-DD","titleZh":"...","detailZh":"...","sourceRefIds":["..."]}],"keyTensions":[],"contextAnalysis":[{"topic":"independent_context","labelZh":"独立结构观察","assessmentZh":"...","sourceRefIds":["..."]}],"crossMarketAnalysis":[],"historicalComparison":null,"watchNext":[{"conditionZh":"...","whyItMattersZh":"...","invalidationZh":"...","sourceRefIds":["..."]}],"dataGaps":["..."],"confidence":{"level":"low|medium|high","score":50,"reasonZh":"编辑信心，不是风险读数或概率"},"auditFlags":["read_only_editorial","source_attributed"],"boundaries":{"displayOnly":true,"commentaryOnly":true,"externalAiGenerated":true,"usesExternalAiApi":true,"notInvestmentAdvice":true,"affectsGfrrScoring":false,"affectsRiskModules":false,"affectsTailRiskOverlay":false,"affectsDecisionModel":false,"affectsExecutionLock":false,"affectsPositionGuidance":false,"affectsWorldOrder":false,"affectsOdp":false,"affectsBubbleWatch":false}}
sourceAttribution由程序从实际引用的既有来源生成；不编造来源，不把未知改为零。`;
}

// ADR-0107 wording rules as the validator already enforces them. The validator
// is unchanged; the model previously received only the principle, and its
// near-miss paraphrases were rejected. Directions come from the validated
// snapshot so the ready-made sentences are the ones the validator accepts.
export function ofrSafeSentences(snapshot) {
  const value = snapshot?.index?.value, rank = snapshot?.percentile?.value;
  const finite = x => typeof x === 'number' && Number.isFinite(x);
  return {
    baseline: finite(value) ? `OFR原值${value < 0 ? '低于' : value > 0 ? '高于' : '等于'}OFR校准历史均值` : null,
    rank: finite(rank) ? `OFR在严格过去十年样本中的排序${rank < 50 ? '低于' : rank > 50 ? '高于' : '位于'}中位位置` : null,
    coverage: '本站当前快照未包含OFR类别及地区贡献分解',
    boundary: '原值正负不能替代样本排序，也不代表任何压力状态'
  };
}

function ofrWordingRules(input) {
  const safe = ofrSafeSentences(input?.pressureSnapshot);
  return `OFR 表述由程序逐字段、逐分句检查，任何一处不合格整篇都不发稿；其它字段的限定语不能替本字段补救。分句以逗号、分号、句号及“但、却、且、然而、同时、因此、所以”切分。
受检词：低于、高于、等于、位于中位、低位、高位、偏低、偏高、较低、较高、上半、下半、宽松、紧张。
受检范围：headlineZh 与 pressureSynthesis.assessmentZh 的每个分句都按 OFR 压力处理，除非该分句点名以下独立指标之一且不提 OFR 或压力（仅限这些原词，VIX、美债等其它名称不算）：NFCI、SOFR、OAS、信用利差、联邦基金利率、政策利率、国债收益率、通胀、失业率、油价、股价、美联储、央行；其它字段中提到 OFR、金融压力或压力原值/指数/读数/水平的分句，以及同一句内其后的所有分句，同样受检，直到某个分句点名上述独立指标为止，换成地缘、就业等别的主语不算。此外，凡 sourceRefIds 含 site:ofr:pressure、site:ofr:percentile 或 site:ofr:weekly-change 的对象（含顶层，即导语、每条数据限制和置信度说明），其中出现“压力”“原值”“百分位”“历史相对”字样的分句也受检，例如“地缘局势紧张加剧市场压力”“银行融资压力偏高”都会被拒。
标题最常被拒：headlineZh 里一个受检词都不写，下面的合格句也不放进标题，直接写证据里的事件本身，不评高低；没有把握就写“${SAFE_HEADLINE}”。
最稳妥的写法：全文除下面的合格句外不用受检词；描述其它市场或事件改用上升、下降、回落、收窄、走阔、升温、降温等词，例如写“地缘局势升温”而不是“地缘局势紧张”。
受检分句里出现受检词时，只有下面的本期合格句能通过，方向已按快照算好，原样使用，不改方向、不合并：
- ${safe.baseline ? `“${safe.baseline}”，所在对象的 sourceRefIds 必须含 site:ofr:pressure。` : '本期原值缺失，不写任何与校准历史均值的高低比较。'}
- ${safe.rank ? `“${safe.rank}”，所在对象的 sourceRefIds 必须含 site:ofr:percentile。` : '本期样本排序不可用，不写任何与严格过去十年样本的高低比较。'}
一个分句只能有一个受检词，且不能同时出现“校准历史均值”和“严格过去十年”；两个比较要用逗号或分号分成两个分句。“宽松”“紧张”“低位”“高位”“偏低”“偏高”“较低”“较高”不作为对 OFR 或压力的正面判断。否定这类推断可以写，否定词后直接跟被否定的状态，可用顿号或“或”并列多个被否定的状态，并列词后面只能直接跟下一个状态，例如“OFR原值为负不代表金融条件宽松”“这不是宽松、紧张或风险等级”“不能据此推出压力处于低位”；否定之后同一分句不再接新的判断，“并非紧张而处于低位”“不是宽松、是紧张”仍被拒；“不得不判断”这类双重否定等于肯定，同样被拒。“不低于”“并非高于”“不等于校准历史均值”这类否定式比较仍被拒，方向只用合格句表达。不含受检词的说法同样可用，例如“${safe.boundary}”。
观察条件或反证需要写假设方向时，分句以“若”“如果”或“一旦”开头，例如“若OFR原值转为高于OFR校准历史均值”；假设词只管它所在的分句，逗号之后的分句照常受检。不以假设词开头的方向句一律按当期快照核对，与合格句方向不同就被拒，所以不写“需观察OFR原值是否升至……”这类句式。两个合格句不能用顿号、“与”或“和”连成一个分句。
贡献分解：contributionsPublished=false 仅表示本站当前快照未包含贡献分解，不代表 OFR 官方未公布。缺项写“${safe.coverage}”，主语必须是本站当前快照或输入，所在对象的 sourceRefIds 必须含 site:ofr:coverage；不写“OFR未公布/未提供/缺少贡献分解”，不把语序倒成“贡献分解未包含在本站快照中”。该句之后同一句内不要再接以“不可用、缺失、缺少、缺乏、没有、未提供、未公布、未发布、未披露、未纳入、未包含”等表示缺项的词结尾的分句，需要补充时写“无法分解当期变化的驱动”或另起一句并重新以本站当前快照作主语。
顶层 sourceRefIds 同时支撑 headlineZh、leadZh、每条 dataGaps 和 confidence.reasonZh：这些字段里只要写了与校准历史均值的比较就要含 site:ofr:pressure，写了样本排序比较就要含 site:ofr:percentile，写了贡献分解缺项就要含 site:ofr:coverage。`;
}
