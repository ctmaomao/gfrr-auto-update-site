import { catalog } from './catalog.mjs';
import { expires, formatPeriod, qualifies, shiftPeriod, tail } from './periods.mjs';

export const ruleVersion = '2026-12-04.1';
export const directions = { up: '向上', down: '向下', mixed: '分化', flat: '持平', pending: '待确认' };
export const num = n => Number.isFinite(n) ? new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(n) : '待确认';
export const pct = n => Number.isFinite(n) ? (n > 0 ? '+' : '') + num(n) + '%' : '待确认';
const direction = n => n === null ? 'pending' : n > 0 ? 'up' : n < 0 ? 'down' : 'flat';

function reader(series, asOf) {
  const active = id => qualifies(id, series[id], asOf);
  const period = id => active(id) ? tail(series[id])[0] : null;
  const at = (id, p) => active(id) ? series[id].points.find(([k]) => k === p)?.[1] ?? null : null;
  const last = id => at(id, period(id));
  const delta = (id, lag = 1, p = period(id)) => {
    if (!p) return null;
    const a = at(id, p), b = at(id, shiftPeriod(p, -lag));
    return a === null || b === null || b === 0 ? null : (a / b - 1) * 100;
  };
  const sequence = (id, p = period(id)) => {
    if (!p) return null;
    const vals = [-2, -1, 0].map(n => at(id, shiftPeriod(p, n)));
    if (vals.includes(null)) return null;
    return [Math.sign(vals[1] - vals[0]), Math.sign(vals[2] - vals[1])];
  };
  const text = (id, p = period(id)) => {
    const value = at(id, p);
    return catalog[id].region + ' ' + catalog[id].name + (value === null ? '待确认' :
      ' ' + num(value) + ' ' + catalog[id].unit + '（' + (catalog[id].provider === 'nbs' ? p.slice(0, 4) + ' 年 1–' + Number(p.slice(5)) + ' 月累计同比' : formatPeriod(p)) + '）');
  };
  const change = (id, lag = 1) => {
    const d = delta(id, lag);
    const interval = lag === 12 || catalog[id].frequency === 'A' ? '同比' : '环比';
    return catalog[id].region + ' ' + catalog[id].name + interval + ' ' + pct(d) + (d === null ? '' : '（' + formatPeriod(period(id)) + '）');
  };
  return { series, asOf, active, period, at, last, delta, sequence, text, change };
}
const same = (s, sign) => s?.every(n => n === sign) === true;
const notes = list => list.filter(Boolean).map(t => t.replace(/。$/, '')).join('。') + '。';
const spot = (r, id, label, value, period = r.period(id)) => ({
  id, label, value: period && value !== null ? value : '待确认', period,
});

const uptake = ['manufacturingAI', 'constructionAI'];
const sectorIds = ['factoryEquipment', 'builderEquipment', 'factorySoftware', 'builderSoftware'];
function annualBreadth(r, ids) {
  const year = r.period(ids[0]);
  if (!year || !ids.every(id => r.period(id) === year && r.sequence(id))) return null;
  return {year, rising:ids.filter(id => same(r.sequence(id), 1))};
}

function technologyEvidence(r) {
  const adoption = annualBreadth(r, uptake);
  const investment = annualBreadth(r, sectorIds);
  const p = r.period('productivity');
  function annualized(end) {
    const growth = r.delta('productivity', 12, end);
    return growth === null ? null : (Math.pow(1 + growth / 100, 1 / 3) - 1) * 100;
  }
  const recent = p && annualized(p);
  const prior = p && annualized(shiftPeriod(p, -12));
  const accelerating = recent !== null && prior !== null && recent > 0 && recent > prior;
  return {adoption, investment, p, recent, prior, accelerating};
}

export function technologyEvidenceAt(report) {
  return technologyEvidence(reader(report.series,report.asOf));
}

function longWave(r) {
  const capex = r.last('cloudCapex');
  const {adoption,investment,p,recent,prior,accelerating} = technologyEvidence(r);
  const growing = adoption?.rising.length === uptake.length;
  const widening = investment?.rising.length === sectorIds.length;
  const invested = capex !== null && capex > 0;
  let phase = '技术扩散阶段待确认', dir = 'pending';
  if (growing && widening && accelerating) { phase = '多行业应用和投资扩散'; dir = 'up'; }
  else if (invested && growing) phase = '云厂商扩张，应用向外扩散';
  else if (invested) phase = '云厂商扩张，应用广度待确认';
  else if (growing) phase = '企业采用范围扩大';
  const lead = r.active('manufacturingAI') ? spot(r, 'manufacturingAI', '欧盟制造企业使用 AI 的比例', num(r.last('manufacturingAI')) + '%') :
    spot(r, 'cloudCapex', '四家云厂商总资本开支同比', pct(capex));
  return {
    id: 'long-wave', name: '康波周期', span: '约 50–60 年', scope: '美国生产率与云厂商、欧盟企业、德国行业', phase, dir, lead,
    chart: 'productivity', ids: ['productivity', ...uptake, 'technologyAI', 'cloudCapex', ...sectorIds],
    basis: notes([r.text('cloudCapex'), r.text('manufacturingAI'), r.text('constructionAI'),
      recent === null ? '美国三年实际劳动生产率趋势待确认' : '截至' + formatPeriod(p) + '，美国每小时实际产出近三年年均增长 ' + pct(recent) + '，此前三年为 ' + pct(prior)]),
    contrary: notes([r.text('technologyAI'), r.change('factoryEquipment'), r.change('builderSoftware'),
      '公司总资本开支覆盖多种业务，AI 基础设施的单独投入额待确认。调查记录企业是否使用 AI，同一批采用企业的成本节约、利润和每小时产出增益仍缺连续对照。总生产率也受用工结构和其他投资影响']),
    confidence: growing ? '欧盟两个非科技行业的采用率连续两年上升。对应用扩散有依据，对全球长波和技术带来的收益仍需保留不同解释。' :
      '跨行业采用缺少一致的连续变化，长期判断保留多种解释。',
    revise: '若德国制造和建筑两业的设备及软件投资均连续两年增加、欧盟两业采用率持续上升，且美国近三年生产率增速超过此前三年，将改判为更广泛的应用和投资扩散。确认使用企业获益仍需企业层面对照。',
  };
}

function housing(r) {
  const w = r.last('worldPrice');
  const cnSales = r.last('chinaSales'), cnStart = r.last('chinaStarts'), resale = r.last('chinaResales');
  const cnDivergence = cnStart !== null && cnStart < 0 &&
    ((resale !== null && resale > 0 && r.period('chinaResales') === r.period('chinaStarts')) ||
     (cnSales !== null && cnSales > 0 && r.period('chinaSales') === r.period('chinaStarts')));
  const regions = ['chinaPrice', 'usPrice', 'nzPrice', 'hkPrice'];
  const opposite = w !== null && regions.some(id => r.period(id) === r.period('worldPrice') && r.last(id) * w < 0);
  const rebounding = [r.delta('usSales', 12), r.delta('hkTransactions', 12)].some(v => v !== null && v > 0);
  const split = cnDivergence || opposite || (w !== null && w < 0 && rebounding);
  const wp = r.period('worldPrice');
  const priorPrice = wp ? r.at('worldPrice', shiftPeriod(wp, -1)) : null;
  const volumeMonth = r.period('usSales');
  const confirmed = volumeMonth && volumeMonth === r.period('usPermits') && w !== null && priorPrice !== null && w * priorPrice > 0 &&
    same(r.sequence('usSales', volumeMonth), Math.sign(w)) && same(r.sequence('usPermits', volumeMonth), Math.sign(w));
  const localPhase = confirmed ? (w > 0 ? '美国成交与许可同升' : '美国成交与许可同降') : '量与建设待核';
  const phase = w === null ? (split ? '地区指标分化，全球待确认' : '全球住房阶段待确认') :
    (w < 0 ? '全球实际房价回落' : w > 0 ? '全球实际房价上涨' : '全球实际房价同比持平') + (split ? '，地区分化' + (confirmed ? '，' + localPhase : '') : '，' + localPhase);
  return {
    id: 'housing', name: '房地产周期', span: '约 18–20 年', scope: 'BIS 全球样本及中、美、新西兰、香港', phase, dir: split ? 'mixed' : direction(w),
    lead: spot(r, 'worldPrice', '全球实际住宅价格同比', pct(w)), chart: 'worldPrice',
    ids: ['worldPrice', ...regions, 'chinaSales', 'chinaResales', 'chinaStarts', 'chinaInvestment', 'usSales', 'usPermits', 'nzConsents', 'hkTransactions'],
    basis: notes([r.text('worldPrice'), r.text('chinaSales'), r.text('chinaStarts'), r.text('chinaInvestment')]),
    contrary: notes([r.text('chinaResales'), r.text('hkPrice'), r.change('hkTransactions', 12), r.change('usSales', 12), r.change('usPermits', 12), r.change('nzConsents', 12)]),
    confidence: w === null ? '全球房价缺少本期合格观察，地区数字只能说明当地情况。' : '价格来自同一套季度实际同比。当地的销售、网签和许可覆盖不同环节与月份，全球成交和开工的同步转折仍待确认。',
    revise: '若 BIS 全球实际房价连续两个季度同比为正、美国新房成交和住宅许可在同一组月份连续两次上升，将确认美国成交与建设活动同向改善。中国大陆另看新房销售、二手成交和住宅新开工。',
  };
}

function capacity(r) {
  const equipment = r.sequence('equipment'), orders = r.sequence('orders');
  const accelerating = same(equipment, 1), declining = same(equipment, -1);
  const broadUp = accelerating && same(orders, 1) && same(r.sequence('utilization'), 1);
  const broadDown = declining && same(orders, -1) && same(r.sequence('utilization'), -1);
  const dir = accelerating ? 'up' : declining ? 'down' : 'pending';
  const phase = broadUp ? '美国设备投资、订单和利用率同升' : broadDown ? '美国设备投资、订单和利用率同降' :
    accelerating ? '美国设备投资扩张' : declining ? '美国设备投资收缩' : '设备投资趋势待确认';
  return {
    id: 'capacity', name: '朱格拉产能周期', span: '约 9–10 年', scope: '美国实体投资与云厂商；德国两业对照', phase, dir,
    lead: spot(r, 'equipment', '美国实际设备投资环比', pct(r.delta('equipment'))), chart: 'equipment',
    ids: ['equipment', 'orders', 'utilization', 'cloudCapex', 'cloudCash', 'factoryEquipment', 'builderEquipment', 'factorySoftware', 'builderSoftware'],
    basis: notes([r.change('equipment'), r.change('orders'), r.text('utilization'), r.text('cloudCapex')]),
    contrary: notes([r.change('factoryEquipment'), r.change('builderEquipment'), r.text('cloudCash'),
      '四家云厂商为亚马逊、微软、Alphabet、Meta，现金流比较另含甲骨文。指标覆盖公司整体现金资本开支，包括非 AI 业务；五家公司财季可能错月。']),
    confidence: broadUp || broadDown ? '美国三组指标都连续两期同向；行业广度还要由分行业投资验证。' :
      r.active('equipment') ? '实际投资可核。资本品订单为名义金额，工业利用率覆盖工业企业，德国两业的年度投资不能代表美国全部行业。' : '缺少当前实际设备投资，云厂商的投资不能单独定位广义产能周期。',
    revise: '若美国实际设备投资连续两季转向，并且核心资本品订单和工业利用率连续两月同向，将改变对实体投资强弱的判断；德国制造业、建筑业各自提供行业扩散对照。',
  };
}

// Applied to both consecutive movements for the archived phase, or a single
// movement when describing a month's pattern in the evidence table.
export function inventoryPattern(stock, demand, ratio) {
  if (same(stock, 1) && same(demand, -1) && same(ratio, 1)) return {phase:'被动补库，有积压迹象',dir:'down'};
  if (same(stock, 1) && same(demand, 1) && ratio?.every(n => n <= 0)) return {phase:'主动补库迹象',dir:'up'};
  if (same(stock, -1) && same(demand, -1) && ratio?.every(n => n <= 0)) return {phase:'主动去库迹象',dir:'down'};
  if (same(stock, -1) && same(demand, 1) && same(ratio, -1)) return {phase:'被动去库，销售吸收库存',dir:'up'};
  return {phase:'补库动机待确认',dir:'pending'};
}

function inventory(r) {
  const ids = ['inventories', 'sales', 'ratio'];
  const periods = ids.map(r.period);
  const newest = periods.includes(null) ? null : [...periods].sort().at(-1);
  const common = newest && [...periods].sort()[0];
  const p = common && common >= shiftPeriod(newest, -1) && ids.every(id => r.at(id, common) !== null && expires(id, common) >= r.asOf.slice(0, 10)) ? common : null;
  const [stock, demand, ratio] = ids.map(id => p ? r.sequence(id, p) : null);
  const {phase,dir} = inventoryPattern(stock,demand,ratio);
  const span = p ? formatPeriod(shiftPeriod(p, -2)) + ' 至 ' + formatPeriod(p) : '共同月份待确认';
  const movement = moves => moves ? moves.map(v => v > 0 ? '升' : v < 0 ? '降' : '平').join('、') : '缺少连续月份';
  return {
    id: 'inventory', name: '基钦库存周期', span: '约 3–3.5 年', scope: '美国制造与贸易企业', phase, dir,
    lead: spot(r, 'ratio', '美国企业库存销售比', p ? num(r.at('ratio', p)) + ' 个月' : null, p), chart: 'ratio', ids,
    basis: span + '，两次逐月变化中，实际库存' + movement(stock) + '，实际销售' + movement(demand) + '，库存销售比' + movement(ratio) + '。',
    contrary: dir === 'pending' ? '需求与存货尚未给出同一阶段所需的连续信号。客户库存偏低或制造业采购经理指数超过 50，各自都不足以判断企业备货动机。' :
      '这是根据总量推断的企业行为。实际存销序列和名义库存销售比会受不同价格和行业构成影响，仍需后续月份验证。',
    confidence: p && [stock, demand, ratio].every(Boolean) ? '三个口径都对齐同一组月份。方向只在连续两次变化满足同一条件时确认。' : '缺少三个月连续、及时且对齐的存销证据。',
    revise: '若连续两个月实际销售下降、实际库存和库存销售比同时上升，将判为被动积压。若销售与库存连续两月同升、库存销售比持平或下降，则转向主动补库。',
  };
}

export function assess(series, asOf) {
  const r = reader(series, asOf);
  const layers = [longWave(r), housing(r), capacity(r), inventory(r)];
  const [long, home, cap, stock] = layers;
  const price = direction(r.last('usPrice'));
  const opposite = price === 'down' && cap.dir === 'up' || price === 'up' && cap.dir === 'down';
  const comparable = [price, cap.dir, stock.dir].filter(d => d === 'up' || d === 'down');
  let alignment = '证据不足', alignmentText = '尚缺足够的同地区方向，四层保留各自的观察窗口。';
  if (opposite || new Set(comparable).size > 1) {
    alignment = '周期错位';
    alignmentText = '美国实际房价' + directions[price] + '、设备投资' + directions[cap.dir] + '、库存需求方向' + directions[stock.dir] + '。这些读数的时间尺度不同。';
  } else if (comparable.length >= 2) {
    alignment = '局部同向';
    alignmentText = '在美国，' + [['实际房价', price], ['设备投资', cap.dir], ['库存需求', stock.dir]].filter(([, d]) => d === comparable[0]).map(([name]) => name).join('与') + '同为' + directions[comparable[0]] + '。';
  }
  const headline = (r.last('worldPrice') === null ? '全球实际房价待确认' : '全球实际房价同比' + (r.last('worldPrice') === 0 ? '持平' : r.last('worldPrice') > 0 ? '上涨' : '下降')) +
    '，' + cap.phase + '，' + (long.phase === '云厂商扩张，应用向外扩散' ? '云厂商总投资增加，欧盟非科技企业使用 AI 的比例上升' : long.phase) + '，美国' + stock.phase + '。';
  return { ruleVersion, headline, alignment, alignmentText: alignmentText + ' ' + (home.dir === 'mixed' ? '住房还存在地区或量价分化。' : '') +
    (long.dir === 'pending' ? '全球长波方向待确认。' : '长波证据覆盖欧美样本。'), layers };
}
