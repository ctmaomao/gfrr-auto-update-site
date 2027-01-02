// One bounded rewrite after a contract rejection (owner decision 2026-12-15).
// The rejected draft and the validator's findings go back to the same provider
// in a second counted request, and the same validators judge the result. No
// rule is relaxed here, and the rejected prose never leaves the process except
// to the provider that wrote it.
//
// The budget gate only admits a [system, user] pair, so the rewrite task is
// appended to the original user prompt instead of adding conversation turns.
export const EDITORIAL_REPAIR_CALLS_PER_RUN = 1;

// One fix per OFR wording sub-rule (ADR-0107). The first version sent a single
// generic hint about direction words, which says nothing useful for the
// contribution and source sub-rules. "本期合格句" are the ready-made sentences
// the original user prompt lists for this run. A ready-made comparison passes
// only when its object also cites the matching OFR source, and four comparison
// sub-rules are reported before the validator reaches that source check, so the
// shared remedy below states the source rule itself. Unit tests apply each fix
// to a sample, with and without the source, against the unchanged validator.
const OFR_PREFIX = 'OFR semantic boundary: ';
const TOP = '问题字段以 root. 开头时，所在对象是顶层，来源加在顶层 sourceRefIds';
const OFR_COMPARISON_REMEDY = `OFR 比较类问题的两种改法，下面各条里的 (a)(b) 指这里。(a) 最稳妥：删掉该分句，或换成不含受检词的中性说法（上升、下降、回落、升温、降温等）；标题和 pressureSynthesis.assessmentZh 的每个分句都按 OFR 压力受检，那里的受检词即使说的是别的市场也要换掉。(b) 要保留比较时：整个分句换成用户消息里的本期合格句，并确认所在对象的 sourceRefIds 含对应来源（均值合格句需 site:ofr:pressure，样本排序合格句需 site:ofr:percentile），缺了就补上；补上后，该对象里带“压力”“原值”“百分位”“历史相对”字样的其它分句也会受检，其中不能留受检词。${TOP}。`;
export const OFR_SEMANTIC_FIXES = Object.freeze({
  ofr_comparison_basis_required: '该分句里的受检词（低于、高于、低位、高位、偏低、偏高、较低、较高、宽松、紧张等）被当作对 OFR 或压力的判断，却没有写明比较基准；“宽松”“紧张”写了基准也不通过。按 (a) 或 (b) 改，不要自造比较。',
  ofr_comparison_basis_ambiguous: '同一分句里同时出现“校准历史均值”和“严格过去十年”。改法：只留一个比较并按 (b) 写；或用逗号、分号拆成两个分句，每个分句都必须是完整的本期合格句，两个来源都要有。',
  ofr_multiple_comparisons_require_separate_clauses: '同一分句里有两个或更多受检词。改法：每个分句只留一个受检词，多出来的删掉；拆出去的分句如果还带受检词，它自己必须是完整的本期合格句，按 (b) 处理。',
  ofr_rank_comparison_requires_midpoint: '与严格过去十年样本比较时写了“低于、高于或等于”，却没有写“中位位置”。按 (b) 原样使用本期样本排序合格句，或按 (a) 删掉。',
  ofr_baseline_direction_mismatch: '与 OFR 校准历史均值的比较方向和本期快照不一致，或本期原值缺失。按 (b) 原样使用本期均值合格句；写假设情形时该分句必须以“若”“如果”或“一旦”开头；否则按 (a) 删掉。',
  ofr_percentile_direction_mismatch: '与严格过去十年样本的排序方向和本期快照不一致，或本期排序不可用。按 (b) 原样使用本期样本排序合格句；写假设情形时该分句必须以“若”“如果”或“一旦”开头；否则按 (a) 删掉。',
  ofr_comparison_source_required: '比较句本身合格，但所在对象的 sourceRefIds 缺少对应来源。按 (b) 补上来源；问题字段以 root. 开头时优先按 (a) 删掉这句比较。',
  ofr_negated_comparison_requires_explicit_direction: '用了“不低于”“并非高于”“未高于”这类否定式比较。按 (b) 换成本期合格句直接写方向，或按 (a) 删掉。',
  ofr_contribution_gap_requires_site_scope: `写贡献分解缺项时主语不是本站当前快照，或同一句里其后又接了以“缺失、不可用、未提供、未公布”等结尾的分句。改法：整句只写“本站当前快照未包含OFR类别及地区贡献分解。”并以句号结束，需要补充时另起一句写“无法分解当期变化的驱动。”；所在对象的 sourceRefIds 还须含 site:ofr:coverage。${TOP}。`,
  ofr_contribution_scope_source_required: `贡献分解缺项这句话写对了，但所在对象的 sourceRefIds 缺少 site:ofr:coverage。改法：这句话不用改，把 site:ofr:coverage 加进所在对象的 sourceRefIds。${TOP}。`
});
const OFR_CONTRIBUTION_CODES = new Set(['ofr_contribution_gap_requires_site_scope', 'ofr_contribution_scope_source_required']);
const OFR_UNLISTED = 'OFR 措辞未通过，校验器给出的子规则不在改法表里：对 OFR 或压力做高低比较的分句按 (a) 处理；说明贡献分解缺项的分句整句换成“本站当前快照未包含OFR类别及地区贡献分解。”，所在对象的 sourceRefIds 须含 site:ofr:coverage。';
function ofrHints(errorLines) {
  const codes = errorLines.filter(line => line.startsWith(OFR_PREFIX)).map(line => line.slice(OFR_PREFIX.length));
  const specific = codes.map(code => Object.hasOwn(OFR_SEMANTIC_FIXES, code) ? `${code}：${OFR_SEMANTIC_FIXES[code]}` : OFR_UNLISTED);
  // The shared remedy is about comparisons; a draft rejected only for the
  // contribution sentence or its source does not get it.
  return codes.some(code => !OFR_CONTRIBUTION_CODES.has(code)) ? [OFR_COMPARISON_REMEDY, ...specific] : specific;
}

const HINTS = [
  [/^OFR pressure prose must leave numeric/u, 'pressureSynthesis.assessmentZh 不得出现任何数字、百分比或日期，改成纯定性表述。'],
  [/^OFR claim unsupported numeric\/unit\/date/u, '数字按写法核对：问题字段后给出“改写成”的，逐字换成那种写法，该字段里同样的写法每一处都换；写明没有可用写法的，删掉这个数字或整句，改成“小幅上升”“明显减少”这类定性说法。不要换成别的数字，也不要换一种单位再写一遍。'],
  [/^(?!OFR claim ).*unsupported numeric\/unit\/date|compound financial unit/u, '问题字段里的数字、金额、单位或日期，在该对象所引来源中找不到原样出处：删除它，或改成来源里原样出现的写法，不要换算、取整或换币种。'],
  // Macro messages only, anchored: Bubble words its own findings differently.
  [/^OFR claim relies only on discovery_only$/u, '该对象的 sourceRefIds 里只有 discovery_only 新闻：补一个内容确实支撑该段的站内来源或可信新闻编号；找不到就删掉整个对象（可选栏目可为空数组，watchNext 至少保留一条）。'],
  [/^claim sourceRefIds array bounds invalid$/u, '该对象的 sourceRefIds 须为 1–12 个输入 sourceRefs 里已有的编号：过多就只留直接支撑该段的，缺少就补上或删掉整个对象。'],
  [/^OFR timeline date invalid$/u, 'weeklyTimeline 的 date 须为真实日期，写成 YYYY-MM-DD；来源里没有明确日期就删掉该条。'],
  [/^OFR commentary must cite credible news$/u, '至少一个事实对象要引用内容相关的可信新闻编号，且该段事实由那条新闻摘要支持。'],
  [/^OFR output (?:unsafe wording|revives retired scoring or allocation advice)$/u, '问题字段里出现交易、仓位、配置、旧评分或确定性危机字样：整句删掉，或改写成不含这些字样的观察条件。“不构成仓位建议”这类免责句也会被拒，同样删掉。'],
  [/^(?:headline|lead|pressureSynthesis|confidence reason|data gap|watch \w+|(?:weeklyTimeline|keyTensions|contextAnalysis|crossMarketAnalysis|historicalComparison)\.\w+) must be nonempty text/u, '该字段缺失、为空或超过系统消息写明的字数上限：补写或压缩它。'],
  [/^(?:weeklyTimeline|keyTensions|contextAnalysis|crossMarketAnalysis|watchNext|dataGaps) array bounds invalid$/u, '该栏目的条数超出系统消息写明的范围，或不是数组：删到上限以内，必填栏目至少写一条。'],
  [/^(?:weeklyTimeline|keyTensions|contextAnalysis|crossMarketAnalysis|pressureSynthesis|confidence) (?:unexpected field|contains non-object claim)$/u, '该栏目的对象只能含系统消息列出的字段，且每一项必须是对象：删掉多余字段，不改字段名。'],
  [/quotation/u, '带引号的直接引述必须与所引来源摘要逐字一致；否则改成不带引号的转述，或删除。'],
  // Macro's size message. Bubble's length finding carries its measured length
  // in a note built by its provider instead.
  [/^OFR output exceeds size limit/u, '可见正文超过上限：压缩最长的段落，不要删除必填栏目。']
];

const lines = list => [...new Set((Array.isArray(list) ? list : [])
  .map(item => String(item).replace(/\s+/gu, ' ').trim().slice(0, 240)).filter(Boolean))].slice(0, 24);
const numbered = list => list.map((item, index) => `${index + 1}. ${item}`).join('\n');

export function buildRepairUserPrompt(originalUserPrompt, rejectedContent, { errors = [], fields = [], notes = [] } = {}) {
  if (typeof originalUserPrompt !== 'string' || !originalUserPrompt || typeof rejectedContent !== 'string' || !rejectedContent.trim()) {
    throw new Error('editorial repair needs the original prompt and the rejected draft');
  }
  const errorLines = lines(errors);
  const fieldLines = lines(fields);
  if (!errorLines.length) throw new Error('editorial repair needs at least one validator finding');
  const hints = [...new Set([...ofrHints(errorLines), ...HINTS.filter(([pattern]) => errorLines.some(line => pattern.test(line))).map(([, hint]) => hint)]), ...lines(notes)];
  return [
    originalUserPrompt,
    '',
    '=== 改稿任务（本次请求只做这一件事）===',
    '你此前按以上要求写出的稿件没有通过程序校验，未被采用。请在该稿基础上改稿：只修改下列问题涉及的内容，其余字段和结构保持不变；然后重新输出完整 JSON，不要 Markdown，不要解释。',
    'sourceRefIds 只在校验器信息或改法提示要求时增补或收窄，且只能用输入 sourceRefs 里已有的 id；与问题无关的 sourceRefIds 不动。',
    '仍须遵守系统消息和以上全部规则。无法在规则内保留的句子，直接删除或改写成不含受检内容的说法；不得新增没有出处的事实、数字或引述。',
    ...(fieldLines.length ? [`问题字段：\n${numbered(fieldLines)}`] : []),
    `校验器信息：\n${numbered(errorLines)}`,
    ...(hints.length ? [`改法提示：\n${numbered(hints)}`] : []),
    '未通过校验的原稿：',
    rejectedContent
  ].join('\n');
}
