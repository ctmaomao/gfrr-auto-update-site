import test from 'node:test';
import assert from 'node:assert/strict';
import { ofrEditorialFixture } from '../fixtures/macro-editorial-ofr.mjs';
import { fixtureDeepSeekBudget } from '../helpers/deepseek-budget-fixture.mjs';
import { POLICY, prepareRequest } from '../../scripts/lib/deepseek-budget.mjs';
import { publicFailureReason, safeProviderDiagnostics } from '../../scripts/lib/editorial-safe-diagnostics.mjs';
import { validateEditorialOutput } from '../../scripts/macro-risk/editorial-contract.mjs';
import { isSupportedNumber, numberFormGuide, numberForms, ofrNumericEvidenceAtoms, refusedFigures, supportedNumbers } from '../../scripts/macro-risk/editorial-number-forms.mjs';
import { buildEditorialSystemPrompt, buildEditorialUserPrompt, requestEditorial, SAFE_HEADLINE } from '../../scripts/macro-risk/editorial-provider.mjs';
import { inspectOfrSemanticField } from '../../scripts/macro-risk/editorial-ofr-semantics.mjs';

// The figures of 2027-01-02, run 53238235501: ten refused, all of these four kinds.
const STORY = { provider: 'brave', topic: 'central_bank_inflation', title: 'Federal Reserve policy statement',
  url: 'https://federalreserve.gov/newsevents/pressreleases/monetary20261030a.htm', publishedAt: '2026-10-30T12:00:00Z',
  snippet: 'The 10-year Treasury yield rose 8 basis points to 4.25% on Oct. 29. Officials said about 900,000 positions were affected and prices rose 0.3 percent.' };
const forms = text => numberForms(text).map(row => row.form);
const reply = output => ({ ok: true, status: 200, json: async () => ({ model: 'deepseek-flash', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(output) } }] }) });

test('the offered forms keep the magnitude, unit and currency of the source', () => {
  for (const [text, expected] of [
    [STORY.snippet, ['十年期', '8基点', '4.25%', '900000', '10月']],
    ['Worth $1.5 trillion, $150 billion and US$5bn; A$3 million; €5.5bn; £200m', ['1.5万亿美元', '1500亿美元', '50亿美元', '300万澳元', '55亿欧元', '2亿英镑']],
    ['Brent settled at $61.20 per barrel. Gold hit $4,100 an ounce', ['每桶61.2美元', '4100美元']],
    ['a 12-month high, a 90-day pause, 1.2 million barrels per day, up 2.5 percentage points', ['12个月', '90天', '2.5个百分点', '120万']],
    ['The Dow rose to 43,210.55. The index stood at 48.2 in December', ['43210.55', '48.2', '12月']],
    ['first fall in 30 years; 10-year and 30-year yields; the yield on the 2-year fell', ['十年期', '三十年期', '两年期', '三十年']],
    ['target range 3.50%-3.75% since 2023; fell -0.4%; signed Dec. 29, 2026', ['3.50%', '3.75%', '-0.4%', '2026年12月29日', '2023年']],
    ['美联储降息25个基点，10年期美债收益率升至4.25%；油价每桶61.2美元，12月29日约90万人，2.5年', ['4.25%', '25个基点', '10年期', '每桶61.2美元', '12月29日', '90万', '2.5年']],
    ['Bitcoin fell to $88,450.20. Sales of $1.5275 trillion in May 2026', ['88450.2美元', '15275亿美元', '2026年5月', '5月']],
    ['the deal was worth $5 trillion, the company said on Monday, and the index fell 2.5% on the day, then $15…', ['5万亿美元']],
    ['融资3亿元，另有5万亿韩元', ['3亿元']],
    ['raised $5 billion, 900,000 jobs were cut and 1.2 million barrels were sold', ['50亿美元', '900000', '120万']]
  ]) assert.deepEqual(forms(text).sort(), expected.sort(), text);
  for (const [count, spoken] of [[1, '一'], [2, '两'], [7, '七'], [10, '十'], [15, '十五'], [20, '二十'], [30, '三十'], [99, '九十九']]) assert.deepEqual(forms(`${count}-year notes`), [`${spoken}年期`]);
});

test('a figure the program cannot read in full is left out, even where the contract would accept a wrong one', () => {
  for (const text of ['average remaining life of 2.5 years', '3.5-year maturity bonds', '10.25 years', 'a market value of $5T', 'the $1.5-trillion deficit', 'NT$1.2 trillion', 'R$5 billion', 'raised $500mn', 'raised $500 mln', '¥10,000', '10,000 yen',
    '10 billion euros', '5 trillion yen', '5 million Hong Kong dollars', '-$5 billion', 'minus 5%', '$4,100 per ounce', '$3.05 per gallon', '$300 billion per year', '$20-an-hour wages', 'Canadian stocks added $5 million', '73 years old', 'a 45-year-old trader', 'a 20-year low',
    '5-year, 5-year forward', '10-year anniversary', 'Russell 2000 fell', 'S&P 500 fell', 'fiscal 2027', 'in 2000 stores', '3-1/2 to 3-3/4 percent', '3 and 4 percent', '29 December', 'a 25-basis-point cut', 'up 0.3 percent', '5 million-barrel draw', 'Covid-19', '1,2345%', '1.2.3%', '',
    // Excerpts cut to length, and characters that normalization turns into digits.
    'worth $5…', 'worth $1.5…', 'worth $15…', 'up to 4.2…', 'about 5 million New Zealand d…', 'a 122.3 trillion yen budget for the fisca…', '180 billion euros in 2026, the finan…', '$5, $10 and $15 billion for …', '40-year bond bull market that began w…', '…5 million jobs', '4½% notes', '4 1⁄2% notes', 'fell \u20110.4%', 'between 10 billion and 12 billion euros', '30-year bond market veteran', '1½ percentage points', '$1½ trillion', 'the 3½-year note', '4½ months', '$5²',
    '40-year bond bull market', '8-year debt crisis', 'a 16-year yield high', 'a 10-year bond-buying program', '₹5 billion', '₩5 trillion', '$10 to 12 billion', '为负0.5%', 'growth of 2.1, 2.3 and 2.5 percent', '2.6 versus 2.7 percent'])
    assert.deepEqual(forms(text), [], text);
  // never "5美元"
  assert.deepEqual(forms('from $5 to $10 billion'), ['100亿美元']); assert.deepEqual(forms('$5, $10 and $15 billion'), ['150亿美元']); assert.deepEqual(forms('€10bn to 12 billion'), ['100亿欧元']);
});

test('a refused figure is found by its own unit, and a rewording keeps the quantity', () => {
  const find = (source, draft) => {
    const supported = supportedNumbers(source), rows = numberForms(source);
    return Object.fromEntries(ofrNumericEvidenceAtoms(draft).filter(atom => !isSupportedNumber(atom, supported)).flatMap(atom => refusedFigures(atom, draft, rows)).map(row => [row.written, row.forms]));
  };
  for (const [source, draft, expected] of [
    ['10-year Treasury yields rose on Oct. 29', '10月29日公布的数据显示，10年期美债收益率上升。', { '10月29日': ['10月'], '10年期': ['十年期'] }],
    ['30-year yields rose', '10月30日，30年期美债', { '10月30日': [], '30年期': ['三十年期'] }],
    ['2-year yields rose', '1月2日，2年期美债', { '1月2日': [], '2年期': ['两年期'] }],
    ['25% of banks expect a 25-basis-point cut', '25家银行预计降息25基点', { '25基点': [] }],
    ['the first rise in 10 years', '10年期美债，10年来首次', { '10年期': [], '10年': ['十年'] }],
    ['the 10-year Treasury yield', '10年美债收益率', { '10年': ['十年期'] }],
    ['the 10-year Treasury yield', '过去10年债务上升', { '10年': [] }],
    ['the 10-year Treasury yield', '过去的10年美债规模上升', { '10年': [] }],
    ['8 basis points and 900,000 clients', '8个基点，8次，8个月，约90万，八个基点', { '8个基点': ['8基点'], '8': [], '8个月': [], '90万': ['900000'], '八个基点': [] }],
    ['$5 billion and 4.25%', '50亿元，4.25个百分点', { '50亿元': [], '4.25个百分点': [] }],
    ['rates', '3.5至3.75%', { '3.5': [], '3.75%': [] }],
    ['on Dec. 29', '2026年12月29日', { '2026年12月29日': [] }]
  ]) assert.deepEqual(find(source, draft), expected, draft);
});

test('every offered form passes the whole contract when its source is cited', () => {
  const units = ['%', ' percent', ' basis points', ' percentage points', '-year', '-year Treasury', ' years', ' million', ' billion barrels', ' trillion dollars', ' days', ' months', ' per barrel', ' a barrel', ' per ounce', 'bn', 'T', '年', '月', '亿美元', '万', ''];
  const before = ['', '$', '€', 'US$', 'NT$', '-', 'rose ', 'in ', 'Dec. ', 'to ', 'S&P '];
  let seed = 5; const pick = list => list[(seed = (seed * 1103515245 + 12345) % 2147483648) % list.length];
  let offered = 0;
  for (let index = 0; index < 400; index++) {
    const text = Array.from({ length: 6 }, () => `${pick(before)}${pick(['1', '2', '8', '10', '25', '0.3', '4.25', '1,200', '900,000', '2026', '-1.5', '3-4'])}${pick(units)}`).join(', ');
    const { input, output } = ofrEditorialFixture({ ...STORY, snippet: `Officials said: ${text}.` });
    output.weeklyTimeline = [];
    const offeredForms = Object.values(numberFormGuide(input)[0].forms); offered += offeredForms.length;
    output.keyTensions = [{ titleZh: '读数', detailZh: offeredForms.join('；') || '无', sourceRefIds: [input.newsContext.stories[0].id] }];
    assert.deepEqual(validateEditorialOutput(output, input).errors, [], text);
  }
  assert.ok(offered > 400, String(offered));
});

test('the first prompt lists the forms by source, and what it says about them is what the contract does', () => {
  const { input } = ofrEditorialFixture(STORY);
  const prompt = buildEditorialUserPrompt(input), guide = numberFormGuide(input), story = input.newsContext.stories[0];
  assert.ok(prompt.includes(JSON.stringify(guide)));
  assert.deepEqual(guide[0], { id: story.id, reportDate: '2026-10-30',
    forms: { '10-year': '十年期', '8 basis points': '8基点', '4.25%': '4.25%', '900,000 positions': '900000', 'Oct. 29': '10月' } });
  assert.equal(guide.length, 1); // site facts are copied as written
  const passes = (source, text) => ofrNumericEvidenceAtoms(text).every(atom => isSupportedNumber(atom, supportedNumbers(source)));
  for (const [source, refused, accepted] of [['10-year', '10年期', '十年期'], ['8 basis points', '8个基点', '8基点'], ['900,000', '90万', '900000']]) {
    for (const part of [source, `“${refused}”`]) assert.ok(prompt.includes(part), part);
    assert.equal(passes(source, refused), false); assert.equal(passes(source, accepted), true);
  }
  // The note on dollar amounts: another cited source naming Canada makes "$" ambiguous.
  assert.equal(passes('worth $1.5 trillion', '1.5万亿美元'), true); assert.equal(passes('worth $1.5 trillion\nCanada', '1.5万亿美元'), false);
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
  fixed.keyTensions[0].detailZh = '10月收益率上升，约900000个岗位受影响。';
  fixed.contextAnalysis[0].assessmentZh = '物价小幅上升。'; delete fixed.contextAnalysis[0].detailZh;
  const bodies = [];
  const result = await requestEditorial({ budget: fixtureDeepSeekBudget, input, apiKey: secret, now: () => new Date(at),
    fetchImpl: async (_url, request) => { bodies.push(JSON.parse(request.body)); return reply(bodies.length === 1 ? bad : fixed); } });
  assert.equal(bodies.length, 2); assert.equal(result.output.leadZh, fixed.leadZh);
  const task = bodies[1].messages[1].content.slice(bodies[0].messages[1].content.length);
  for (const part of ['root.leadZh：unsupported_numeric：“10年期”（见“10年期美债收益率上升8个基点，官方声明与压”）改写成“十年期”\n', '“8个基点”', '改写成“8基点”\n',
    '“90万”', '改写成“900000”\n', '“10月29日”（见“10月29日收益率上升，约90万个岗位受影响。”）改写成“10月”', '“0.3%”（见“物价上涨0.3%。”）所引来源没有可用写法，删掉', `就原样写“${SAFE_HEADLINE}”`,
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

test('the ready-made headline passes for any snapshot and any sources', () => {
  const { input } = ofrEditorialFixture(STORY);
  assert.ok(buildEditorialUserPrompt(input).includes(`没有把握就写“${SAFE_HEADLINE}”。`));
  for (const value of [-2, 0, 2, null]) for (const sourceRefIds of [[], ['site:ofr:pressure', 'site:ofr:percentile']]) {
    assert.deepEqual(inspectOfrSemanticField(SAFE_HEADLINE, { snapshot: { index: { value }, percentile: { value } }, sourceRefIds, defaultPressure: true }), []);
  }
  const system = buildEditorialSystemPrompt(input);
  assert.ok(system.includes('weeklyTimeline 只有 date、titleZh、detailZh、sourceRefIds；contextAnalysis 只有 topic、labelZh、assessmentZh、sourceRefIds'));
});

test('an excerpt cut inside a figure never offers the part that is left', () => {
  const sentence = 'The fund raised $1.5 trillion and $150 billion, the yield rose to 4.25%, a 122.3 trillion yen budget passed and 2.5 million people moved.';
  const whole = new Set(forms(sentence));
  for (let end = 1; end < sentence.length; end++) for (const form of forms(`${sentence.slice(0, end)}…`)) assert.ok(whole.has(form), `${form} <= ${sentence.slice(0, end)}…`);
});

test('a refused timeline date and a refused denominator get advice that can be followed', () => {
  const { input, output } = ofrEditorialFixture({ ...STORY, snippet: 'Brent settled at $61.20 a barrel on Oct. 29.' });
  const refs = [input.newsContext.stories[0].id];
  output.weeklyTimeline = [{ date: '2026-10-29', titleZh: '油价', detailZh: '油价变动。', sourceRefIds: refs }];
  output.keyTensions = [{ titleZh: '油价', detailZh: '每桶61.2美元。', sourceRefIds: refs }];
  const rows = validateEditorialOutput(output, input).diagnostics;
  assert.ok(rows.filter(row => row.fieldPath === 'weeklyTimeline[0].date').every(row => row.excerpts[0].endsWith('改成所引新闻的 reportDate')));
  assert.match(rows.find(row => row.ruleCode === 'unsupported_compound_unit').excerpts[0], /去掉单位/u);
  output.weeklyTimeline[0].date = numberFormGuide(input)[0].reportDate;
  output.keyTensions[0].detailZh = '原油61.2美元。';
  assert.deepEqual(validateEditorialOutput(output, input).errors, []);
});

test('the same figure in two fields is reported in both', () => {
  const { input, output } = ofrEditorialFixture(STORY);
  output.weeklyTimeline = [];
  output.keyTensions = [{ titleZh: '10年期收益率', detailZh: '10年期收益率上升，10年期为准。', sourceRefIds: output.sourceRefIds }];
  const rows = validateEditorialOutput(output, input).diagnostics.filter(row => row.ruleCode === 'unsupported_numeric');
  assert.deepEqual(rows.map(row => row.fieldPath), ['keyTensions[0].titleZh', 'keyTensions[0].detailZh', 'keyTensions[0].detailZh']);
  assert.ok(rows.every(row => row.excerpts[0].endsWith('改写成“十年期”')));
});
