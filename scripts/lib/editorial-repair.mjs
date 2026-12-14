// One bounded rewrite after a contract rejection (owner decision 2026-12-15).
// The rejected draft and the validator's findings go back to the same provider
// in a second counted request, and the same validators judge the result. No
// rule is relaxed here, and the rejected prose never leaves the process except
// to the provider that wrote it.
//
// The budget gate only admits a [system, user] pair, so the rewrite task is
// appended to the original user prompt instead of adding conversation turns.
export const EDITORIAL_REPAIR_CALLS_PER_RUN = 1;

const HINTS = [
  [/^OFR semantic boundary: /u, 'OFR 措辞：问题字段里，被当作 OFR 金融压力判断的分句用了受检词（低于、高于、等于、低位、高位、偏低、偏高、较低、较高、上半、下半、宽松、紧张等），却不是本期合格句。标题的每个分句都按 OFR 压力处理。最稳妥的改法是把这些受检词从问题字段里删掉，或换成不含受检词的中性说法；不要另造新的比较句。'],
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
  const hints = [...HINTS.filter(([pattern]) => errorLines.some(line => pattern.test(line))).map(([, hint]) => hint), ...lines(notes)];
  return [
    originalUserPrompt,
    '',
    '=== 改稿任务（本次请求只做这一件事）===',
    '你此前按以上要求写出的稿件没有通过程序校验，未被采用。请在该稿基础上改稿：只修改下列问题涉及的内容，其余字段、结构和 sourceRefIds 保持不变；然后重新输出完整 JSON，不要 Markdown，不要解释。',
    '仍须遵守系统消息和以上全部规则。无法在规则内保留的句子，直接删除或改写成不含受检内容的说法；不得新增没有出处的事实、数字、引述或来源。',
    ...(fieldLines.length ? [`问题字段：\n${numbered(fieldLines)}`] : []),
    `校验器信息：\n${numbered(errorLines)}`,
    ...(hints.length ? [`改法提示：\n${numbered(hints)}`] : []),
    '未通过校验的原稿：',
    rejectedContent
  ].join('\n');
}
