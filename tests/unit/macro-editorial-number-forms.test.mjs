import test from 'node:test';
import assert from 'node:assert/strict';
import { ofrEditorialFixture } from '../fixtures/macro-editorial-ofr.mjs';
import { fixtureDeepSeekBudget } from '../helpers/deepseek-budget-fixture.mjs';
import { POLICY, prepareRequest } from '../../scripts/lib/deepseek-budget.mjs';
import { publicFailureReason, safeProviderDiagnostics } from '../../scripts/lib/editorial-safe-diagnostics.mjs';
import { validateEditorialOutput } from '../../scripts/macro-risk/editorial-contract.mjs';
import { isSupportedNumber, numberFormGuide, numberForms, ofrNumericEvidenceAtoms, sameQuantityForms, supportedNumbers } from '../../scripts/macro-risk/editorial-number-forms.mjs';
import { buildEditorialSystemPrompt, buildEditorialUserPrompt, requestEditorial, SAFE_HEADLINE } from '../../scripts/macro-risk/editorial-provider.mjs';
import { inspectOfrSemanticField } from '../../scripts/macro-risk/editorial-ofr-semantics.mjs';

// The figures of 2027-01-02, run 53238235501: ten refused, all of these four kinds.
const STORY = { provider: 'brave', topic: 'central_bank_inflation', title: 'Federal Reserve policy statement',
  url: 'https://federalreserve.gov/newsevents/pressreleases/monetary20261030a.htm', publishedAt: '2026-10-30T12:00:00Z',
  snippet: 'The 10-year Treasury yield rose 8 basis points to 4.25% on Oct. 29. Officials said about 900,000 positions were affected and prices rose 0.3 percent.' };
const forms = text => numberForms(text).map(row => row.form);
const reply = output => ({ ok: true, status: 200, json: async () => ({ model: 'deepseek-flash', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(output) } }] }) });

test('the offered forms are the ones the contract accepts, and the misleading bare figures are left out', () => {
  assert.deepEqual(forms(STORY.snippet), ['十年期', '8基点', '4.25%', '900000']);
  assert.deepEqual(forms('Worth $1.5 trillion, $150 billion, $61.20 a barrel, 1.2 million barrels'), ['1.5万亿美元', '1500亿美元', '61.2美元', '120万']);
  assert.deepEqual(forms('S&P 500 fell for the first time in 30 years; a 45-year-old trader; over 12 months'), ['三十年', '500', '12']);
  assert.deepEqual(forms('实际观察日 2026-12-30，为 0.96%，-0.458'), ['2026年12月30日', '12月30日', '2026年', '12月', '0.96%', '-0.458']);
  // No form rather than a guessed currency or a date whose year the source never gave.
  for (const text of ['Canadian stocks added $5 million', 'The May 5 vote', 'up 0.3 percent', '']) assert.deepEqual(forms(text), [], text);
  for (const [count, spoken] of [[1, '一'], [2, '两'], [7, '七'], [10, '十'], [15, '十五'], [20, '二十'], [30, '三十'], [99, '九十九']]) assert.deepEqual(forms(`${count}-year note`), [`${spoken}年期`]);
});

test('a rewording keeps the quantity: equal digits of another unit are never suggested', () => {
  const source = '10-year yields rose 8 basis points to 4.25% in October; 25 banks and 900,000 clients lost $25, 2.5 percentage points, 8 rate moves';
  const suggest = text => { const atom = ofrNumericEvidenceAtoms(text).at(-1); return sameQuantityForms(atom, text, source); };
  for (const [written, expected] of [['10年期', ['十年期']], ['8个基点', ['8基点']], ['90万', ['900000']], ['25美元', ['25美元']], ['25%', []], ['25个基点', []], ['4.25个百分点', []], ['2.5%', []], ['10天', []], ['25欧元', []], ['8年', []]])
    assert.deepEqual(suggest(written), expected, written);
});

test('every offered form passes the unchanged number check against its own source', () => {
  const units = ['%', ' percent', ' basis points', ' percentage points', '-year', ' years', ' million', ' billion barrels', ' trillion dollars', ' days', ' months', '年', '月', '亿美元', '万', ''];
  const before = ['', '$', '€', 'US$', 'rose ', 'Dec. ', 'to ', 'S&P '];
  let seed = 5; const pick = list => list[(seed = (seed * 1103515245 + 12345) % 2147483648) % list.length];
  let offered = 0;
  for (let index = 0; index < 4000; index++) {
    const text = Array.from({ length: 4 }, () => `${pick(before)}${pick(['1', '2', '8', '10', '25', '0.3', '4.25', '1,200', '900,000', '2026', '-1.5', '3-4'])}${pick(units)}`).join(', ');
    const supported = supportedNumbers(text);
    for (const form of forms(text)) { offered++; for (const atom of ofrNumericEvidenceAtoms(form)) assert.ok(isSupportedNumber(atom, supported), `${form} <= ${text}`); }
  }
  assert.ok(offered > 4000);
});

test('the first prompt lists the forms by source, and what it says about them is what the contract does', () => {
  const { input } = ofrEditorialFixture(STORY);
  const prompt = buildEditorialUserPrompt(input), guide = numberFormGuide(input), story = input.newsContext.stories[0];
  assert.ok(prompt.includes(JSON.stringify(guide)));
  assert.deepEqual(guide.find(row => row.id === story.id), { id: story.id, reportDate: '2026-10-30', forms: ['十年期', '8基点', '4.25%', '900000'] });
  assert.ok(guide.every(row => !row.id.startsWith('site:ofr:')));
  const passes = (source, text) => ofrNumericEvidenceAtoms(text).every(atom => isSupportedNumber(atom, supportedNumbers(source)));
  for (const [source, refused, accepted] of [['10-year', '10年期', '十年期'], ['8 basis points', '8个基点', '8基点'], ['900,000', '90万', '900000']]) {
    for (const part of [source, `“${refused}”`]) assert.ok(prompt.includes(part), part);
    assert.equal(passes(source, refused), false); assert.equal(passes(source, accepted), true);
  }
  for (const word of ['个月', '次', '点']) assert.ok(passes('12-month', `12${word}`), word);
});

test('the 2027-01-02 rejection: the rewrite is told each figure and its accepted form, and following that passes', async () => {
  const { input, output, at } = ofrEditorialFixture(STORY);
  const secret = 'fixture-not-secret', refs = output.sourceRefIds;
  output.weeklyTimeline = []; // the fixture's own 4% is not in this story
  const bad = structuredClone(output);
  bad.headlineZh = '美债收益率偏高与政策会议';
  bad.leadZh = '10年期美债收益率上升8个基点，官方声明与压力读数反映不同层面的情况。';
  bad.keyTensions = [{ titleZh: '利率与就业', detailZh: '10月29日收益率上升，约90万个岗位受影响。', sourceRefIds: refs }];
  bad.contextAnalysis = [{ topic: 'independent_context', labelZh: '利率', assessmentZh: '物价上涨0.3%。', detailZh: '多余', sourceRefIds: refs }];
  const fixed = structuredClone(bad);
  fixed.headlineZh = SAFE_HEADLINE;
  fixed.leadZh = bad.leadZh.replace('10年期', '十年期').replace('8个基点', '8基点');
  fixed.keyTensions[0].detailZh = '收益率上升，约900000个岗位受影响。';
  fixed.contextAnalysis[0].assessmentZh = '物价小幅上升。'; delete fixed.contextAnalysis[0].detailZh;
  const bodies = [];
  const result = await requestEditorial({ budget: fixtureDeepSeekBudget, input, apiKey: secret, now: () => new Date(at),
    fetchImpl: async (_url, request) => { bodies.push(JSON.parse(request.body)); return reply(bodies.length === 1 ? bad : fixed); } });
  assert.equal(bodies.length, 2); assert.equal(result.output.leadZh, fixed.leadZh);
  const task = bodies[1].messages[1].content.slice(bodies[0].messages[1].content.length);
  for (const part of ['root.leadZh：unsupported_numeric：“10年期”（见“10年期美债收益率上升8个基点，官方声明与压”）改写成“十年期”\n', '“8个基点”', '改写成“8基点”\n',
    '“90万”', '改写成“900000”\n', '“10月29日”', '“0.3%”（见“物价上涨0.3%。”）所引来源没有可用写法，删掉', `就原样写“${SAFE_HEADLINE}”`,
    'contextAnalysis[0]：object_shape：多余字段 “detailZh”，只保留 topic、labelZh、assessmentZh、sourceRefIds']) assert.ok(task.includes(part), part);
  assert.doesNotThrow(() => prepareRequest({ key: secret, payload: bodies[1], consumer: 'macro-editorial' }, POLICY.responseModel));
  // The log names the figure by its fixed key; field names and prose the model chose stay out of it.
  const validation = validateEditorialOutput(bad, input);
  const line = publicFailureReason('x', safeProviderDiagnostics({ contract: { errors: validation.errors, claims: validation.diagnostics } }, input, secret));
  for (const part of ['root.leadZh:unsupported_numeric(year:1e1)', 'root.leadZh:unsupported_numeric(number:8e0)', 'contextAnalysis[0]:object_shape']) assert.ok(line.includes(part), line);
  assert.ok(!/多余|detailZh：|收益率|基点/u.test(line));
});

test('an extra field is located in every section that has fixed fields, without reaching the receipt', () => {
  const { input, output } = ofrEditorialFixture(STORY);
  const marker = 'PRIVATE_KEY\n::error::x';
  for (const [path, change] of [['confidence', o => { o.confidence[marker] = 1; }], ['pressureSynthesis', o => { o.pressureSynthesis[marker] = 1; }],
    ['keyTensions[0]', o => { o.keyTensions = [{ titleZh: '张力', detailZh: '证据与限制。', sourceRefIds: o.sourceRefIds, [marker]: 1 }]; }]]) {
    const draft = structuredClone(output); change(draft);
    const validation = validateEditorialOutput(draft, input);
    assert.ok(validation.diagnostics.find(row => row.ruleCode === 'object_shape' && row.fieldPath === path).excerpts[0].includes('PRIVATE_KEY'));
    const safe = safeProviderDiagnostics({ contract: { errors: validation.errors, claims: validation.diagnostics } }, input);
    assert.ok(publicFailureReason('x', safe).includes(`${path}:object_shape`)); assert.ok(!JSON.stringify(safe).includes('PRIVATE'));
  }
});

test('the ready-made headline and the example in the prompt pass for any snapshot and any sources', () => {
  const { input } = ofrEditorialFixture(STORY);
  const example = /例如“([^”]+)”。\n最稳妥的写法/u.exec(buildEditorialUserPrompt(input))[1];
  for (const headline of [SAFE_HEADLINE, example]) for (const value of [-2, 0, 2, null]) for (const sourceRefIds of [[], ['site:ofr:pressure', 'site:ofr:percentile']]) {
    assert.deepEqual(inspectOfrSemanticField(headline, { snapshot: { index: { value }, percentile: { value } }, sourceRefIds, defaultPressure: true }), [], headline);
  }
  const system = buildEditorialSystemPrompt(input);
  assert.ok(system.includes('weeklyTimeline 只有 date、titleZh、detailZh、sourceRefIds；contextAnalysis 只有 topic、labelZh、assessmentZh、sourceRefIds'));
});
