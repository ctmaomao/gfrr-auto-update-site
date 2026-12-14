import test from 'node:test';
import assert from 'node:assert/strict';
import { ofrEditorialFixture } from '../fixtures/macro-editorial-ofr.mjs';
import { fixtureDeepSeekBudget } from '../helpers/deepseek-budget-fixture.mjs';
import { buildEditorialSystemPrompt, buildEditorialUserPrompt, ofrSafeSentences, requestEditorial } from '../../scripts/macro-risk/editorial-provider.mjs';
import { inspectOfrSemanticField, ofrBaselineMeaning, ofrPercentileMeaning, OFR_SITE_COVERAGE_FACT } from '../../scripts/macro-risk/editorial-ofr-semantics.mjs';
import { validateEditorialOutput } from '../../scripts/macro-risk/editorial-contract.mjs';
import { buildWeeklyEditorialSystemPrompt, buildWeeklyEditorialUserPrompt } from '../../scripts/bubble-watch/weekly-editorial-prompt.mjs';

test('OFR user prompt distinguishes actual credible citations, discovery and ungrounded metadata', () => {
  const { input } = ofrEditorialFixture();
  input.newsContext.stories.push({ id: 'news:discovery-example', evidenceStatus: 'discovery_only' });
  const prompt = buildEditorialUserPrompt(input);
  const credible = prompt.split('\n').find(line => line.startsWith('本期可引用的'));
  const discovery = prompt.split('\n').find(line => line.startsWith('仅供发现的'));
  assert.ok(credible.includes(input.newsContext.stories[0].id));
  assert.ok(!credible.includes('news:discovery-example'));
  assert.ok(discovery.includes('news:discovery-example'));
  for (const marker of ['只在 sourceAttribution 列出不算实际引用', '与正文无关的 ID',
    'structuredFacts.factZh和合格新闻摘要', 'pressureSnapshot、pressureFreshness、historicalContext',
    '采集元数据', '不要照抄', '不含数字、日期、期限、百分位值或编号列表', '也不用中文数字规避']) {
    assert.ok(prompt.includes(marker), marker);
  }
  assert.ok(prompt.includes(JSON.stringify(input)), 'evidence pack must remain unchanged, not rewritten to fit a claim');
});

test('OFR prompt declares optional object shapes accepted by the unchanged validator', () => {
  const { input, output } = ofrEditorialFixture();
  const system = buildEditorialSystemPrompt(input);
  const refs = output.sourceRefIds;
  for (const section of ['keyTensions', 'crossMarketAnalysis', 'historicalComparison']) {
    const line = system.split('\n').find(row => row.startsWith(`${section}: `));
    const json = line.slice(section.length + 2).replace(/，无依据时为null。$/u, '');
    const examples = JSON.parse(json);
    for (const row of Array.isArray(examples) ? examples : [examples]) row.sourceRefIds = [...refs];
    output[section] = examples;
  }
  const result = validateEditorialOutput(output, input);
  assert.equal(result.ok, true, result.errors.join('; '));
  assert.match(system, /confidence\.score是唯一编辑信心字段/);
});

test('OFR prompt exposes the existing local bounds without introducing minimum optional quotas', () => {
  const { input } = ofrEditorialFixture();
  const system = buildEditorialSystemPrompt(input);
  for (const marker of ['headlineZh为1–90字', 'leadZh为1–900字', '1–1000字', '1–800字',
    'weeklyTimeline最多5条', 'keyTensions最多4条', 'contextAnalysis最多6条',
    'crossMarketAnalysis最多5条', 'watchNext为1–5条', 'dataGaps为1–12条',
    '空栏目用[]', '无历史比较用null', '不为满足栏目/来源数量凑字']) assert.ok(system.includes(marker), marker);
});

test('mocked request carries revised prompts and still accepts a supported brief with one call', async () => {
  const { input, output, at } = ofrEditorialFixture();
  let calls = 0;
  const result = await requestEditorial({ input, apiKey: 'offline-fixture', budget: fixtureDeepSeekBudget,
    now: () => new Date(at), fetchImpl: async (_url, options) => {
      calls += 1;
      const payload = JSON.parse(options.body);
      assert.equal(payload.messages[0].content, buildEditorialSystemPrompt(input));
      assert.equal(payload.messages[1].content, buildEditorialUserPrompt(input));
      assert.equal(payload.max_tokens, 8000);
      return { ok: true, status: 200, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(output) } }] }) };
    } });
  assert.equal(calls, 1);
  assert.equal(result.diagnostics.retryCount, 0);
  assert.equal(result.output.leadZh, output.leadZh);
});

test('adapter never edits or accepts unsupported text and malformed optional sections; the one bounded rewrite still fails closed', async () => {
  const mutations = [
    output => { output.dataGaps = ['近7天只有1条新闻。']; },
    output => { output.pressureSynthesis.assessmentZh = '未来7天观察压力变化。'; },
    output => { output.pressureSynthesis.assessmentZh = 'OFR原值为七。'; },
    output => { output.sourceRefIds = ['site:ofr:pressure']; output.weeklyTimeline = []; output.watchNext[0].sourceRefIds = ['site:ofr:pressure']; },
    output => { output.keyTensions = [{ titleZh: '张力', assessmentZh: '错误字段', sourceRefIds: output.sourceRefIds }]; },
    output => { output.leadZh = '长'.repeat(901); },
    output => { output.watchNext = Array.from({ length: 6 }, () => structuredClone(output.watchNext[0])); }
  ];
  for (const mutate of mutations) {
    const { input, output, at } = ofrEditorialFixture();
    mutate(output);
    assert.equal(validateEditorialOutput(output, input).ok, false);
    let calls = 0;
    await assert.rejects(requestEditorial({ input, apiKey: 'offline-fixture', budget: fixtureDeepSeekBudget,
      now: () => new Date(at), fetchImpl: async () => {
        calls += 1;
        return { ok: true, status: 200, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(output) } }] }) };
      } }), error => error.category === 'provider_output_contract_invalid' && error.repair.completed === true && error.rejected === undefined);
    assert.equal(calls, 2); // first draft plus the one bounded rewrite, never a third
  }
});

test('Bubble sparse-evidence prompt requires dated support without filling slots and exempts fixed disclosure', () => {
  const input = { newsContext: { stories: [] } };
  const user = buildWeeklyEditorialUserPrompt(input);
  const system = buildWeeklyEditorialSystemPrompt(input);
  assert.match(user, /There is no timeline item quota/);
  // The validator's array maxima are disclosed as maxima, not quotas, and repeated in the final preflight.
  assert.match(system, /weeklyTimeline at most 8 rows, keyTensions at most 6, categoryAnalysis at most 6, watchNextWeek 1-6, dataGaps 1-12/);
  assert.match(user, /Count weeklyTimeline rows: more than 8 is rejected/);
  assert.match(user, /delete the figure and describe the report without it/);
  assert.match(user, /only when those inputs establish a dated observation or change/);
  assert.match(user, /never create a company event or event date from a static indicator or publication date/);
  assert.match(user, /Copy the required v3 scorecardDisclosureZh verbatim into scorecardSynthesisZh/);
  assert.match(user, /Outside that fixed disclosure/);
  assert.match(system, /for v3, copy input\.scoringSnapshot\.scorecardDisclosureZh EXACTLY/);
});

// 2026-12-06/07 runs: DeepSeek returned a complete brief and the unchanged OFR
// wording checker rejected it in the headline, pressure synthesis, data gaps
// and confidence note. The prompt only stated the principle, and the site's
// own evidence sentences failed the checker when echoed.
test('OFR evidence sentences and prompt-supplied wording pass the unchanged wording checker in every field', () => {
  const refs = ['site:ofr:pressure', 'site:ofr:percentile', 'site:ofr:coverage'];
  for (const value of [-1.783, 0, 2.1, null]) for (const rank of [0, 20, 50, 57.9, 100, null]) {
    const snapshot = { index: { value }, percentile: { value: rank } };
    const safe = ofrSafeSentences(snapshot);
    assert.equal(safe.baseline === null, value === null);
    assert.equal(safe.rank === null, rank === null);
    const both = [safe.baseline, safe.rank].filter(Boolean);
    for (const text of [ofrBaselineMeaning(value), ofrPercentileMeaning(rank), OFR_SITE_COVERAGE_FACT,
      ...both, safe.coverage, safe.boundary, `${both.join('，但')}；${safe.boundary}。`]) {
      for (const defaultPressure of [true, false]) {
        assert.deepEqual(inspectOfrSemanticField(text, { snapshot, sourceRefIds: refs, defaultPressure }), [], `${value}/${rank}/${defaultPressure}: ${text}`);
      }
    }
    // The stated source requirement is real: the same sentence fails without it.
    if (safe.baseline) assert.ok(inspectOfrSemanticField(safe.baseline, { snapshot, sourceRefIds: ['site:ofr:percentile'] }).includes('ofr_comparison_source_required'));
    if (safe.rank) assert.ok(inspectOfrSemanticField(safe.rank, { snapshot, sourceRefIds: ['site:ofr:pressure'] }).includes('ofr_comparison_source_required'));
    assert.ok(inspectOfrSemanticField(safe.coverage, { snapshot, sourceRefIds: ['site:ofr:pressure'] }).includes('ofr_contribution_scope_source_required'));
  }
});

test('OFR prompt statements about the wording checker match what it rejects and accepts', () => {
  const snapshot = { index: { value: -1.783 }, percentile: { value: 57.9 } };
  const refs = ['site:ofr:pressure', 'site:ofr:percentile', 'site:ofr:coverage'];
  const inspect = (text, sourceRefIds = refs, defaultPressure = false) => inspectOfrSemanticField(text, { snapshot, sourceRefIds, defaultPressure });
  const safe = ofrSafeSentences(snapshot);
  const system = buildEditorialSystemPrompt({ schemaVersion: 'macro-risk-editorial-ofr-input-v2' });
  const basisSentence = system.split('\n').find(line => line.includes('两个不同基准')).split('。')[0];
  assert.match(basisSentence, /见用户消息$/u);
  for (const defaultPressure of [true, false]) assert.deepEqual(inspect(basisSentence, refs, defaultPressure), []);
  // Each example the prompt calls rejected is rejected; each alternative it offers passes.
  for (const text of ['地缘局势紧张加剧市场压力', '银行融资压力偏高', `${safe.baseline}，地缘局势紧张`,
    `${safe.baseline}、${safe.rank}`, `${safe.baseline}与${safe.rank}`, `${safe.coverage}，驱动因素不可用`,
    `${safe.coverage}，相关数据缺失`, 'OFR类别及地区贡献分解未包含在本站当前快照中']) assert.ok(inspect(text).length, text);
  for (const text of ['VIX偏高', '美债收益率偏高']) assert.ok(inspect(text, refs, true).length, text);
  for (const text of ['地缘局势升温', '信用利差收窄', '国债收益率偏高', '股价处于高位',
    `${safe.coverage}，无法分解当期变化的驱动`, `${safe.baseline}，但${safe.rank}`]) assert.deepEqual(inspect(text, refs, true), [], text);
  const user = buildEditorialUserPrompt(ofrEditorialFixture().input);
  for (const marker of ['仅限这些原词', '股价、美联储、央行', '同一句内其后的所有分句', 'site:ofr:weekly-change', '地缘局势升温', '无法分解当期变化的驱动']) assert.ok(user.includes(marker), marker);
});

test('OFR user prompt hands the model the checked words and this run\'s accepted sentences, and a brief built from them passes', () => {
  const { input, output } = ofrEditorialFixture();
  const prompt = buildEditorialUserPrompt(input);
  const safe = ofrSafeSentences(input.pressureSnapshot);
  for (const marker of ['受检词：低于、高于、等于、位于中位、低位、高位、偏低、偏高、较低、较高、上半、下半、宽松、紧张', 'headlineZh 与 pressureSynthesis.assessmentZh 的每个分句',
    safe.baseline, safe.coverage, safe.boundary, 'site:ofr:pressure', 'site:ofr:percentile', 'site:ofr:coverage', '顶层 sourceRefIds 同时支撑']) assert.ok(prompt.includes(marker), marker);
  for (const fact of input.structuredFacts.filter(f => f.id.startsWith('fact:ofr:'))) {
    assert.deepEqual(inspectOfrSemanticField(fact.factZh, { snapshot: input.pressureSnapshot, sourceRefIds: fact.sourceRefIds.concat('site:ofr:pressure', 'site:ofr:percentile', 'site:ofr:coverage'), defaultPressure: true }), [], fact.id);
  }
  output.headlineZh = safe.baseline;
  output.leadZh = `${safe.baseline}；${safe.boundary}。`;
  output.pressureSynthesis.assessmentZh = `${safe.baseline}，${safe.boundary}。`;
  output.pressureSynthesis.sourceRefIds = ['site:ofr:pressure'];
  output.dataGaps = [`${safe.coverage}。`];
  output.confidence.reasonZh = `${safe.coverage}，编辑信心有限。`;
  for (const id of ['site:ofr:pressure', 'site:ofr:coverage']) if (!output.sourceRefIds.includes(id)) { output.sourceRefIds.push(id); output.sourceAttribution.push({ sourceRefId: id }); }
  const result = validateEditorialOutput(output, input);
  assert.equal(result.ok, true, result.errors.join('; '));
});

// Owner decision 2026-12-08: denials of an inference are boundaries, not
// assertions. Everything that asserts a state or a negated comparison stays out.
test('OFR wording checker accepts denied inferences and conditional watch clauses the prompt offers, and nothing wider', () => {
  const snapshot = { index: { value: -1.783 }, percentile: { value: 57.9 } };
  const refs = ['site:ofr:pressure', 'site:ofr:percentile', 'site:ofr:coverage'];
  const inspect = text => inspectOfrSemanticField(text, { snapshot, sourceRefIds: refs, defaultPressure: true });
  for (const text of ['OFR原值为负不代表金融条件宽松', '这不是宽松、紧张或风险等级', '不能据此推出压力处于低位',
    '原值正负不能推出该样本中的高低位置或宽松状态', 'OFR原值为负不意味着金融条件宽松', 'OFR原值为负不代表宽松或紧张状态',
    'OFR原值为负不等于宽松', 'OFR原值为负不等于金融条件宽松', '无法判断压力处于高位',
    '若OFR原值转为高于OFR校准历史均值，需复核原观察日', '一旦OFR原值回到高于OFR校准历史均值，需复核原观察日']) assert.deepEqual(inspect(text), [], text);
  for (const text of ['OFR并非紧张而处于历史低位', 'OFR不是风险评分仍处于历史低位', 'OFR并非宽松而是紧张', 'OFR原值为负不代表宽松，整体偏低',
    '不代表宽松、压力仍处于低位', 'OFR不代表风险评分与压力低位', '不是宽松和紧张并存而是压力处于低位', '压力处于高低位置的低位',
    'OFR原值不低于OFR校准历史均值', 'OFR并非低于OFR校准历史均值', 'OFR原值不等于OFR校准历史均值', 'OFR原值不等于严格过去十年样本中位数',
    'OFR不等于风险评分压力处于低位', '金融条件宽松', 'OFR压力处于低位', '需观察OFR原值是否升至高于OFR校准历史均值',
    '若OFR原值转为高于OFR校准历史均值，则压力偏高',
    // A list connector keeps a denial open only for the next denied state.
    'OFR不是宽松、是紧张', 'OFR不是宽松、为紧张', '压力并非高位、处于低位', '并非偏高、整体偏低', '不代表宽松、压力处于低位',
    'OFR不是紧张、金融条件宽松', '不代表任何压力状态或等级、金融条件宽松', 'OFR不是紧张或处于低位', '不是偏高或已偏低',
    'OFR不代表宽松、OFR原值高于OFR校准历史均值', '这不是流动性数据压力处于低位',
    // “不等于” is a denial only when it directly governs a state.
    'OFR原值不等于OFR校准历史均值、高于OFR校准历史均值', '不等于宽松、OFR原值高于OFR校准历史均值', 'OFR原值不等于OFR校准历史均值的高位',
    'OFR原值不等于宽松状态下的OFR校准历史均值', 'OFR原值不等于历史均值', 'OFR原值不等于零', 'OFR读数不等于百分位',
    // Double negatives affirm.
    'OFR不得不判断压力处于低位', 'OFR不能不判断压力处于低位', '不得不得出压力处于低位', '不得不认定压力处于低位',
    '并非不能推出压力处于低位', '不是不能判断压力处于低位', '并非无法判断压力处于高位', '未必不能判断压力处于低位', '不可能不判断压力处于低位',
    '不会不得出压力处于低位', '难道不能判断压力处于低位', 'OFR不得 不判断压力处于低位', '并非不能说明压力处于低位',
    '压力不等于原值处于低位', 'OFR原值不等于近10年窗口的高位', 'OFR原值为负不等于严格过去十年样本中的低位']) assert.ok(inspect(text).length, text);
  // The publisher-scope rule for contribution gaps is not relaxed by a preceding denial.
  for (const text of ['本站数据不是官方数据、OFR未公布贡献分解', '不代表宽松、OFR官方未公布贡献分解', '这不是任何等级、OFR官方未公布贡献分解',
    '这不是流动性状态OFR官方未披露贡献分解', 'OFR不是任何状态等级OFR未提供贡献分解', '不得不判断OFR官方未公布贡献分解',
    '并非不能判断OFR官方未公布贡献分解', '不可能不判断OFR官方未公布贡献分解']) assert.ok(inspect(text).includes('ofr_contribution_gap_requires_site_scope'), text);
  for (const text of ['不能判断OFR官方未公布贡献分解', '本站当前快照未包含贡献分解，不表示OFR官方未公布贡献分解']) assert.deepEqual(inspect(text), [], text);
  const user = buildEditorialUserPrompt(ofrEditorialFixture().input);
  for (const marker of ['OFR原值为负不代表金融条件宽松', '这不是宽松、紧张或风险等级', '不能据此推出压力处于低位', '并非紧张而处于低位',
    '若OFR原值转为高于OFR校准历史均值', '未披露、未纳入、未包含”等表示缺项的词']) assert.ok(user.includes(marker), marker);
});
