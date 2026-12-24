// One bounded rewrite after a contract rejection (owner decision 2026-12-15).
// The rejected draft and the validator's findings go back to the same provider
// in a second counted request, and the same validators judge the result. No
// rule is relaxed here, and the rejected prose never leaves the process except
// to the provider that wrote it.
//
// The budget gate only admits a [system, user] pair, so the rewrite task is
// appended to the original user prompt instead of adding conversation turns.
export const EDITORIAL_REPAIR_CALLS_PER_RUN = 1;

// One concrete fix per OFR wording sub-rule (ADR-0107). The first version sent
// a single generic hint about direction words, which says nothing useful for
// the contribution and source sub-rules. Each fix below is something the
// unchanged validator accepts (unit-tested); "本期合格句" are the ready-made
// sentences the original user prompt already lists for this run.
const OFR_PREFIX = 'OFR semantic boundary: ';
const TOP = '问题字段以 root. 开头时，所在对象是顶层，来源加在顶层 sourceRefIds';
export const OFR_SEMANTIC_FIXES = Object.freeze({
  ofr_comparison_basis_required: '该分句把受检词（低于、高于、低位、高位、偏低、偏高、较低、较高、宽松、紧张等）用在 OFR 或压力上，却没有写明比较基准；“宽松”“紧张”写了基准也不通过。改法：删掉这个分句，或整句换成本期合格句，不要自造比较。',
  ofr_comparison_basis_ambiguous: '同一分句里同时出现“校准历史均值”和“严格过去十年”。改法：用逗号或分号拆成两个分句，各用一个本期合格句，或只留其中一个。',
  ofr_multiple_comparisons_require_separate_clauses: '同一分句里有两个或更多受检词。改法：每个分句至多保留一个受检词，其余删掉，或用逗号、分号拆到别的分句。',
  ofr_rank_comparison_requires_midpoint: '与严格过去十年样本比较时写了“低于、高于或等于”，却没有写“中位位置”。改法：原样使用本期样本排序合格句，或删掉这个比较。',
  ofr_baseline_direction_mismatch: '与 OFR 校准历史均值的比较方向和本期快照不一致，或本期原值缺失。改法：原样使用本期均值合格句；写假设情形时该分句必须以“若”“如果”或“一旦”开头；否则删掉这个比较。',
  ofr_percentile_direction_mismatch: '与严格过去十年样本的排序方向和本期快照不一致，或本期排序不可用。改法：原样使用本期样本排序合格句；写假设情形时该分句必须以“若”“如果”或“一旦”开头；否则删掉这个比较。',
  ofr_comparison_source_required: `比较句本身合格，但所在对象的 sourceRefIds 缺少对应来源。改法二选一：删掉这句比较；或把 site:ofr:pressure（均值比较）或 site:ofr:percentile（样本排序比较）加进所在对象的 sourceRefIds。${TOP}，此时优先删掉比较句。`,
  ofr_negated_comparison_requires_explicit_direction: '用了“不低于”“并非高于”“未高于”这类否定式比较。改法：换成本期合格句直接写方向，或删掉这个比较。',
  ofr_contribution_gap_requires_site_scope: `写贡献分解缺项时主语不是本站当前快照，或同一句里其后又接了以“缺失、不可用、未提供、未公布”等结尾的分句。改法：整句只写“本站当前快照未包含OFR类别及地区贡献分解。”并以句号结束，需要补充时另起一句写“无法分解当期变化的驱动。”；所在对象的 sourceRefIds 还须含 site:ofr:coverage。${TOP}。`,
  ofr_contribution_scope_source_required: `贡献分解缺项这句话写对了，但所在对象的 sourceRefIds 缺少 site:ofr:coverage。改法：这句话不用改，把 site:ofr:coverage 加进所在对象的 sourceRefIds。${TOP}。`
});
const OFR_UNLISTED = 'OFR 措辞未通过：删掉问题字段里对 OFR 或压力做高低比较的分句，以及说明贡献分解缺项的分句，或换成本期合格句。';
function ofrHints(errorLines) {
  return errorLines.filter(line => line.startsWith(OFR_PREFIX)).map(line => {
    const code = line.slice(OFR_PREFIX.length);
    return Object.hasOwn(OFR_SEMANTIC_FIXES, code) ? `${code}：${OFR_SEMANTIC_FIXES[code]}` : OFR_UNLISTED;
  });
}

const HINTS = [
  [/^OFR pressure prose must leave numeric/u, 'pressureSynthesis.assessmentZh 不得出现任何数字、百分比或日期，改成纯定性表述。'],
  [/unsupported numeric\/unit\/date|compound financial unit/u, '问题字段里的数字、金额、单位或日期，在该对象所引来源中找不到原样出处：删除它，或改成来源里原样出现的写法，不要换算、取整或换币种。'],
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
