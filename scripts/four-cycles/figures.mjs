import { catalog } from './catalog.mjs';
import { expires, formatPeriod, periodEnd, shiftPeriod, tail } from './periods.mjs';
import { inventoryPattern, num, pct, technologyEvidenceAt } from './rules.mjs';

export const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
export const link = (url, title) => '<a href="' + escape(url) + '">' + escape(title) + '</a>';
const points = (report,id) => report.series[id]?.points ?? [];
const byPeriod = (report,id) => new Map(points(report,id));
const shortNames = { manufacturingAI:'制造业', constructionAI:'建筑业', technologyAI:'信息通信业', sales:'实际销售', inventories:'实际库存', factoryEquipment:'制造业设备', factorySoftware:'制造业软件', builderEquipment:'建筑业设备', builderSoftware:'建筑业软件' };
const name = id => shortNames[id] || catalog[id].name;
const source = (report,id) => link(report.series[id]?.url || catalog[id].url, catalog[id].source);
function credits(report, ids) { return [...new Set(ids.map(id => source(report,id)))].join(' · '); }
const noHistory = '<p class="figure-note">连续历史不足，等待来源发布。</p>';
const label = (id, value) => Number.isFinite(value) ? num(value) + (catalog[id].unit === '%' ? '%' : '') : '待确认';
const xDate = p => Date.parse(periodEnd(p));

export function commonPeriods(report, ids) {
  if (!ids.length) return [];
  const other = ids.slice(1).map(id=>byPeriod(report,id));
  return points(report,ids[0]).map(([p])=>p).filter(p=>other.every(map=>map.has(p)));
}

export function indexedStocks(report, limit = 24) {
  const ids = ['sales','inventories'];
  const common = commonPeriods(report,[...ids,'ratio']);
  const end = common.at(-1);
  if (!end) return { ids, period:null, base:null, groups:[], common:[] };
  const start = shiftPeriod(end, 1-limit);
  const base = common.find(p => p >= start && ids.every(id=>byPeriod(report,id).get(p)>0));
  if (!base) return {ids, period:end, base:null, groups:[], common};
  const groups = ids.map(id=>{
    const values=byPeriod(report,id);
    return {id, values:points(report,id).filter(([p])=>p>=base && p<=end).map(([p,v])=>[p,100*v/values.get(base)])};
  });
  return {ids, period:end, base, groups, common};
}

function plot(groups, title) {
  const all = groups.flatMap(g=>g.values);
  if (!all.length) return noHistory;
  const times=all.map(([p])=>xDate(p)), values=all.map(([,v])=>v);
  const left=Math.min(...times), right=Math.max(...times), low=Math.min(...values), high=Math.max(...values);
  if (left===right) return '<p class="one-reading">仅有一期可比观测</p>';
  const pad=(high-low)*.09 || 1;
  const x = p => (59+348*(xDate(p)-left)/(right-left)).toFixed(2);
  const y = v => (107-92*(v-low+pad)/(high-low+2*pad)).toFixed(2);
  const axes=[...new Set([high,(low+high)/2,low])].map(v=>'<path class="grid" d="M58 '+y(v)+'h352"/><text x="54" y="'+(+y(v)+4)+'" text-anchor="end">'+num(v)+'</text>').join('');
  const paths=groups.map((g,i)=>{
    let path='', dots='';
    g.values.forEach(([p,v],j)=>{
      const prev=g.values[j-1]?.[0], next=g.values[j+1]?.[0];
      const from=prev && shiftPeriod(p,-1)===prev;
      path+=(from?'L':'M')+x(p)+' '+y(v)+' ';
      if ((!from && (!next || shiftPeriod(next,-1)!==p)) || j===g.values.length-1) dots+='<circle cx="'+x(p)+'" cy="'+y(v)+'" r="2.8"/>';
    });
    return '<g class="trace trace-'+i+'"><path d="'+path+'"/>'+dots+'</g>';
  }).join('');
  const dates=[...new Set(all.map(([p])=>p))].sort();
  return '<svg role="img" aria-label="'+escape(title+'，最近值见图例')+'" viewBox="0 0 420 133"><title>'+escape(title)+'</title>'+axes+paths+
    '<text x="59" y="127">'+dates[0]+'</text><text x="405" y="127" text-anchor="end">'+dates.at(-1)+'</text></svg>';
}

export function trend(report, ids, title, reading, options={}) {
  const groups=options.groups ?? ids.map(id=>({id,values:points(report,id).slice(-(options.limit||24))}));
  const meta=options.meta || catalog[ids[0]].region+' · '+catalog[ids[0]].unit;
  const keys=groups.map(({id,values},i)=>{
    const [p,v]=values.at(-1)||[];
    return '<span class="trace-key key-'+i+'">'+escape(name(id))+' <b>'+ (p ? (options.indexed?num(v):label(id,v)) : '待确认')+
      '</b> <small>'+escape(formatPeriod(p))+'</small></span>';
  }).join('');
  return '<figure class="'+(options.primary?'cycle-chart ':'')+'research-figure"><figcaption>'+escape(title)+'</figcaption><div class="figure-meta">'+escape(meta)+'</div>'+
    plot(groups,title)+'<div class="trace-keys">'+keys+'</div><p class="figure-note">'+escape(reading)+'</p><div class="figure-source">'+credits(report,ids)+'</div></figure>';
}

const housingIds=['worldPrice','advancedPrice','emergingPrice','chinaPrice','usPrice','nzPrice','hkPrice'];
function signedBars(rows) {
  const max=Math.max(1,...rows.map(([,v])=>Number.isFinite(v)?Math.abs(v):0));
  return rows.map(([label,v])=>{
    const valid=Number.isFinite(v), size=valid?Math.abs(v)*94/max:0;
    return '<div class="diverging-row"><span>'+escape(label)+'</span><svg viewBox="0 0 200 14" preserveAspectRatio="none" aria-hidden="true"><path d="M100 0v14" class="midline"/>'+
      (valid?'<rect class="'+(v<0?'fall':'rise')+'" x="'+(v<0?100-size:100)+'" y="3" height="8" width="'+size+'"/>':'')+'</svg><b>'+pct(v)+'</b></div>';
  }).join('');
}

function housingComparison(report) {
  const ids = housingIds.filter(id => points(report,id).length);
  const quarter = commonPeriods(report,ids).at(-1);
  const rows = housingIds.map(id => [catalog[id].region.replace('全球报告经济体','全球').replace('新兴市场经济体','新兴经济体'), quarter ? byPeriod(report,id).get(quarter) : null]);
  const local = rows.slice(3);
  const summary = [[-1,'回落'],[1,'上涨'],[0,'持平']].map(([sign,verb]) => {
    const places = local.filter(([,v]) => Number.isFinite(v) && Math.sign(v) === sign).map(([place]) => place);
    return places.length ? places.join('、') + verb : '';
  }).filter(Boolean).join('，');
  return { ids, quarter, rows, summary };
}

export function cardEvidence(report, layer) {
  if (layer.id === 'housing') {
    const { quarter, summary } = housingComparison(report);
    return quarter && expires('worldPrice',quarter) >= report.asOf.slice(0,10) && summary ? formatPeriod(quarter) + '：' + summary : '';
  }
  if (layer.id === 'capacity') {
    const [period, value] = tail(report.series.cloudCapex);
    if (period && expires('cloudCapex',period) >= report.asOf.slice(0,10)) {
      return '四家美国云厂商总资本开支同比 ' + pct(value) + '（截至 ' + period + ' 的近四季）';
    }
  }
  return '';
}

export function houseBars(report) {
  const { ids, quarter, rows, summary } = housingComparison(report);
  const hk=rows.at(-1)[1], nz=rows.at(-2)[1];
  const split = hk*nz<0 ? '香港与新西兰两地房价方向相反。' : '';
  const historical = quarter && report.asOf && expires('worldPrice', quarter) < report.asOf.slice(0,10);
  return '<figure class="research-figure" id="house-prices"><figcaption>扣除通胀后，哪些地方的房价在跌？</figcaption><div class="figure-meta">'+formatPeriod(quarter)+(historical?' · 历史对照':'')+' · 实际住宅价格同比（%）</div><div class="zero-head">← 比一年前低　　0　　比一年前高 →</div>'+signedBars(rows)+
    '<p class="figure-note">'+(summary?summary+'。'+split:'同一季度有数据的地区才能比较。')+'前三行是经济体汇总，后四行是当地市场。</p><div class="figure-source">'+link(report.series.worldPrice?.releaseUrl||catalog.worldPrice.url,'BIS 住宅价格统计')+' · '+(ids.length===7?'七组共同季度':'缺少的地区单列待确认')+'</div></figure>';
}

function chinaHousing(report) {
  const ids = ['chinaResales','chinaSales','chinaStarts'];
  const month = commonPeriods(report,ids).at(-1);
  if (!month) return '<p>中国大陆二手成交、新房销售和住宅新开工缺少同月对照。</p>';
  const rows = ids.map((id,i) => [['二手房网签','新房销售','住宅新开工'][i], byPeriod(report,id).get(month)]);
  const [resales,sales,starts] = rows.map(([,v]) => v);
  const reading = resales > 0 && sales < 0 && starts < 0 ? '二手房网签面积增加，新房销售与住宅新开工面积仍在下降。二手市场的回暖还没有传到开发商开工。' :
    '网签与销售记录房子有没有成交，新开工记录开发商有没有增加项目。要观察成交变化是否也出现在建设端。';
  return '<figure class="research-figure" id="housing-activity"><figcaption>中国大陆成交的变化，传到新开工了吗？</figcaption><div class="figure-meta">'+
    month.slice(0,4)+' 年 1 至 '+Number(month.slice(5))+' 月 · 面积累计同比（%）'+(expires(ids[0],month)<report.asOf.slice(0,10)?' · 历史对照':'')+'</div><div class="zero-head">← 比上年同期少　　0　　比上年同期多 →</div>'+
    signedBars(rows)+'<p>'+reading+'</p><div class="figure-source">'+credits(report,ids)+'</div></figure>';
}

function regional(report) {
  const ids=['chinaSales','chinaResales','chinaStarts','chinaInvestment','usSales','usPermits','nzConsents','hkTransactions'];
  return '<details class="regional"><summary>各地成交、许可与住宅新开工</summary>'+ids.map(id=>{
    const [p,v]=tail(report.series[id]);
    return '<p><b>'+catalog[id].region+' · '+catalog[id].name+'</b>　'+(p?label(id,v):'待确认')+' '+(catalog[id].unit==='%'?'年初至当月累计同比':catalog[id].unit)+' · '+formatPeriod(p)+' · '+source(report,id)+'</p>';
  }).join('')+'</details>';
}

function stockWindow(report, end) {
  if (!end) return null;
  const months = [-2, -1, 0].map(lag => shiftPeriod(end, lag));
  const values = ['inventories', 'sales', 'ratio'].map(id => {
    const series = byPeriod(report, id);
    return months.map(month => series.get(month));
  });
  return values.every(row => row.every(Number.isFinite)) ? { months, values } : null;
}

const monthLabels = {
  '主动补库迹象':'偏主动补库', '被动补库，有积压迹象':'偏被动积压',
  '主动去库迹象':'偏主动去库', '被动去库，销售吸收库存':'偏被动去库', '补库动机待确认':'单月信号不一致',
};
// What a repeat of the latest month's pattern would take, in inventoryPattern's own conditions.
const repeatConditions = {
  '主动补库迹象':['实际库存和实际销售继续上升，存销比持平或下降','主动补库'],
  '主动去库迹象':['实际库存和实际销售继续下降，存销比持平或下降','主动去库'],
  '被动补库，有积压迹象':['实际库存和存销比继续上升，实际销售继续下降','被动积压'],
  '被动去库，销售吸收库存':['实际库存和存销比继续下降，实际销售继续上升','被动去库'],
};
function nextMonth(window) {
  const latest = monthPattern(window,2);
  if (!repeatConditions[latest]) return '最近一个月的信号不一致，先看下月实际库存、实际销售和存销比能否对上同一种情形。';
  const [condition,name] = repeatConditions[latest];
  return '若下月'+condition+(monthPattern(window,1) === latest ? '，'+name+'的判断就会延续。' : '，就会连续两个月符合'+name+'的条件。');
}
function monthPatterns(window) {
  return [1,2].map(i => monthLabels[monthPattern(window,i)]);
}

function monthPattern(window,i) {
  const moves = window.values.map(row => [Math.sign(row[i]-row[i-1])]);
  return inventoryPattern(...moves).phase;
}

export function latestInventoryPattern(report,end) {
  const window = stockWindow(report,end);
  return window && monthPattern(window,2);
}

export function inventoryTransition(report, layer) {
  const window = stockWindow(report,layer.lead.period);
  if (!window || layer.dir !== 'pending') return '';
  const labels = monthPatterns(window);
  if (labels.includes('单月信号不一致') || labels[0] === labels[1]) return '';
  return labels.map((label,i) => Number(window.months[i+1].slice(-2))+' 月'+label).join('，');
}

export function investmentBreadth(investment) {
  if (!investment) return '德国两业设备和软件投资缺少同年连续观测';
  const names = investment.rising.map(id => shortNames[id]);
  return '德国四项投资中'+names.length+'项连续两年增长'+(names.length && names.length < 4 ? '（'+names.join('、')+'）' : '');
}

function technologyVerdict(report) {
  const {adoption,investment,p,recent,prior,accelerating} = technologyEvidenceAt(report);
  const broad = adoption?.rising.length === 2 && investment?.rising.length === 4 && accelerating;
  const summary = broad ? '欧美样本已出现较广泛的技术应用和投资扩散。' :
    adoption?.rising.length === 2 && investment && investment.rising.length < 4 ?
      'AI 已进入行业扩散阶段。欧盟制造业和建筑业扩大使用，德国企业的设备和软件投入尚未普遍跟上。' :
      '本期按采用、投资和生产率分别核对扩散进度。';
  const productivity = recent !== null && prior !== null ? '截至'+formatPeriod(p)+'，近三年年均 '+pct(recent)+'，此前三年 '+pct(prior) :
    '缺少可比的两个三年窗口';
  const rows = [
    ['欧盟企业是否扩大使用？',adoption ? '截至 '+adoption.year+' 年，制造业和建筑业有 '+adoption.rising.length+' 个行业连续两年提高采用率' : '缺少两业同年连续观测'],
    ['德国两业是否同时增加设备和软件投资？',(investment ? '截至 '+investment.year+' 年，' : '')+investmentBreadth(investment)],
    ['美国每小时实际产出是否加快？',productivity],
  ];
  return '<section class="research-figure" id="technology-verdict"><h3>技术扩散走到哪一步？</h3><p><strong>'+summary+'</strong></p><dl>'+
    rows.map(([label,value])=>'<dt><strong>'+label+'</strong></dt><dd>'+escape(value)+'。</dd>').join('')+
    '</dl><p>三个条件同时满足，才支持更广泛的应用和投资扩散。单靠采用率上升，还不足以判定全球已开始新一轮长波上行。美国总生产率还受其他因素影响，采用企业能否持续获利，要另看企业层面的多年经营数据。</p>'+
    '<p>'+link('#adoption-history','欧盟采用率与美国生产率')+' · '+link('#investment-breadth','德国投资分项')+'</p></section>';
}

export function inventoryReading(report, end) {
  if (!end) return '需要实际销售、实际库存和名义存销比的共同月份。';
  const window = stockWindow(report, end);
  if (!window) return '存销数据缺月，等待三个连续月份。';
  const move = ([a,b,c]) => {
    const dir = d => d > 0 ? '升' : d < 0 ? '降' : '持平';
    const first = dir(b-a), last = dir(c-b);
    return first === last ? (first === '持平' ? '连续持平' : '连续两个月' + (first === '升' ? '上升' : '下降')) : '先' + first + '后' + last;
  };
  const [stock, sales, ratio] = window.values;
  return '实际库存' + move(stock) + '，销售' + move(sales) + '，存销比' + move(ratio);
}

export function readerTitle(report, layer) {
  if (layer.id === 'long-wave' && ['云厂商扩张，应用向外扩散', '企业采用范围扩大'].includes(layer.phase)) {
    return 'AI 正在欧盟制造业和建筑业普及';
  }
  if (layer.id !== 'inventory' || layer.dir !== 'pending') return layer.phase;
  const window = stockWindow(report, layer.lead.period);
  if (!window) return '库存与销售还缺连续观测';
  const [stock, sales] = window.values;
  if (stock[0] > stock[1] && stock[1] > stock[2]) {
    return sales[1] > sales[0] && sales[2] < sales[1] ? '连续两个月去库存，销售先升后降' : '企业连续两个月去库存';
  }
  if (stock[0] < stock[1] && stock[1] < stock[2]) return '企业库存连续两个月增加';
  return '库存尚未连续两个月向同一方向变化';
}

function monthlyComparison(report, layer) {
  const window = stockWindow(report, layer.lead.period);
  if (!window) return '<p class="figure-note">' + inventoryReading(report, layer.lead.period) + '</p>';
  const { months, values } = window;
  const cell = (row, i, ratio) => {
    const before = row[i], after = row[i + 1];
    if (ratio) return num(before) + ' → ' + num(after);
    if (before <= 0) return '无可比基数';
    const change = (after / before - 1) * 100;
    if (!change) return '持平';
    return (change > 0 ? '↑ ' : '↓ ') + (Math.abs(change) < .005 ? '小于 0.01' : num(Math.abs(change))) + '%';
  };
  const patterns = monthPatterns(window);
  const table = '<table class="monthly-moves"><thead><tr><th scope="col">美国企业</th>' +
    months.slice(1).map(p => '<th scope="col">' + p + '<br>较上月</th>').join('') + '</tr></thead><tbody>' +
    values.map((row, i) => '<tr><th scope="row">' + ['实际库存', '实际销售', '存销比（月）'][i] + '</th><td>' +
      cell(row, 0, i === 2) + '</td><td>' + cell(row, 1, i === 2) + '</td></tr>').join('') +
    '<tr><th scope="row">当月更符合</th>'+patterns.map(label=>'<td>'+label+'</td>').join('')+'</tr></tbody></table>';
  const [stock, sales, ratio] = values;
  const reversal = stock[0] > stock[1] && stock[1] > stock[2] && sales[0] < sales[1] && sales[1] > sales[2];
  return '<figure class="research-figure" id="stock-months"><figcaption>库存变动时，销售跟着往哪走？</figcaption>' +
    table + '<p>实际库存和销售均已扣除价格影响。按当月销售速度，月末存货相当于 ' + num(ratio[2]) + ' 个月的销售额，按名义金额计算。</p>' +
    (reversal ? '<p>' + months[1] + ' 卖得更多、库存减少，符合客户买走现货的情形。' + months[2] + ' 销售回落、库存仍降，企业收紧备货也说得通。</p>' : '') +
    '<p>单月判断来自实际销售、实际库存和名义存销比的组合。连续两个月出现同一种组合，才确认持续的补库或去库动因。</p>'+
    (layer.lead.period === '2026-09' && report.asOf.slice(0,10) >= '2026-11-18' ?
      '<p>美国人口普查局 11 月 17 日发布的 9 月初值显示，按当时价格计算，销售额环比增长 1.8%，库存额增长 0.5%。销售额增长更快，名义存销比因此下降。上表用扣除价格影响的销售和库存判断需求。</p><p>'+
      link('https://www.census.gov/mtis/historic_releases.html','人口普查局制造与贸易存销月报 · 2026 年 9 月')+'</p>' : '')+
    '<p><strong>下月看什么？</strong> ' + nextMonth(window) + '</p></figure>';
}

function germanInvestment(report) {
  const ids = ['factoryEquipment','builderEquipment','factorySoftware','builderSoftware'];
  const year = commonPeriods(report,ids).at(-1);
  if (!year) return '<p>德国制造业和建筑业的投资缺少同年数据。</p>';
  const rows = ids.map(id => {
    const series = byPeriod(report,id);
    const prior = series.get(shiftPeriod(year,-1));
    return [name(id), prior > 0 ? (series.get(year) / prior - 1) * 100 : null];
  });
  const split = rows.slice(0,2).every(([,v])=>v < 0) && rows.slice(2).every(([,v])=>v > 0);
  return '<figure class="research-figure" id="sector-investment"><figcaption>德国制造业和建筑业把钱投到了哪里？</figcaption><div class="figure-meta">'+
    year+' 年 · 实际投资同比（%）'+(expires(ids[0],year)<report.asOf.slice(0,10)?' · 历史对照':'')+'</div><div class="zero-head">← 投入减少　　0　　投入增加 →</div>'+signedBars(rows)+
    '<p>'+(split?'两业的软件投入都增加了，设备投入都在下降。':'逐行比较各项投资与上年的变化。')+
    '设备包含武器系统，软件包含数据库。投入变化反映企业的选择，投产规模还要看产能数据。</p><div class="figure-source">'+credits(report,ids)+'</div></figure>';
}

function usCapacityBenchmark(asOf) {
  // Fixed annual revision, released at noon Eastern. Later editions keep the dated comparison.
  if (!(Date.parse(asOf) >= Date.parse('2026-11-24T17:00:00Z'))) return '';
  const rows = [['选定高技术行业',11.9],['公用事业',4.4],['其余制造业',0.6],['采矿业',0.4]];
  const url = 'https://www.federalreserve.gov/releases/g17/Revisions/20261124/table5_rev.htm';
  return '<figure class="research-figure" id="us-industry-capacity"><figcaption>美国哪些行业在扩大生产能力？</figcaption>'+
    '<div class="figure-meta">美联储 2026 年 11 月 24 日定版对照 · 2026 年第四季度较上年同期的估计</div>'+
    '<div class="zero-head">← 产能收缩　　0　　产能扩张 →</div>'+signedBars(rows)+
    '<p>这一版估计中，选定高技术行业和公用事业扩产较快。扣除选定高技术行业后，制造业产能仅增 0.6%。这是对可持续生产能力的估计，企业实际生产了多少还取决于需求。</p>'+
    '<div class="figure-source">'+link(url,'美联储 G.17 年度修订 · 表 5')+' · 本图保留该版估计</div></figure>';
}

function turningEvidence(report, layer) {
  const housing = layer.id === 'housing';
  const indicators = housing ? [
    ['worldPrice','全球实际房价','季度同比'], ['usSales','美国新房销售','月环比'], ['usPermits','美国住宅许可','月环比'],
  ] : [
    ['equipment','美国设备投资','季环比'], ['orders','美国核心资本品订单','月环比，剔除国防和飞机'], ['utilization','美国工业产能利用率','环比百分点'],
  ];
  const rows = indicators.map(([id,title,unit]) => {
    const [end] = tail(report.series[id]);
    const series = byPeriod(report,id);
    const changes = [-1,0].map(lag => {
      if (!end || expires(id,end) < report.asOf.slice(0,10)) return '<td>待确认</td>';
      const period = shiftPeriod(end,lag);
      const now = series.get(period), prior = series.get(shiftPeriod(period,-1));
      let value = null;
      if (Number.isFinite(now)) {
        if (id === 'worldPrice') value = now;
        else if (id === 'utilization' && Number.isFinite(prior)) value = now - prior;
        else if (prior > 0 && id !== 'utilization') value = 100 * (now / prior - 1);
      }
      const read = id === 'utilization' && value !== null ? (value > 0 ? '+' : '') + num(value) : pct(value);
      const date = period.replace(/^(\d{4})-Q([1-4])$/, '$1 年 $2 季');
      return '<td>'+read+'<small>'+date+'</small></td>';
    });
    return '<tr><th scope="row">'+title+'<small>'+unit+'</small></th>'+changes.join('')+'</tr>';
  });
  return '<figure class="research-figure turning-evidence"><figcaption>'+(housing?'什么会改变楼市判断？':'什么会改变产能判断？')+
    '</figcaption><table class="turning-table"><thead><tr><th>观察指标</th><th>前一期</th><th>最近一期</th></tr></thead><tbody>'+rows.join('')+'</tbody></table><p>'+
    escape(layer.revise)+'</p><div class="figure-source">'+credits(report,indicators.map(([id])=>id))+'</div></figure>';
}

function stockFigures(report, layer) {
  const s=indexedStocks(report);
  const table=s.period?[-2,-1,0].map(lag=>{
    const p = shiftPeriod(s.period, lag);
    const cells = [...s.ids, 'ratio'].map(id => {
      const value = byPeriod(report, id).get(p);
      return '<td>' + num(value) + '</td>';
    });
    return '<tr><th scope="row">' + p + '</th>' + cells.join('') + '</tr>';
  }).join(''):'';
  const rebased=trend(report,s.ids,'货在增加，还是卖得更快？',inventoryReading(report, layer.lead.period) + (layer.dir === 'pending' ? '。' : '。' + layer.phase + '。'),{groups:s.groups,indexed:true,meta:'美国制造与贸易 · '+(s.base?s.base+' 两线同以 100 起算':'共同基期缺失')});
  const fed=trend(report,['manufacturingOutput'],'美国制造业实际产出','此指数衡量实际产量。其升降可与销售对照，不能直接说明企业下了新订单。',{limit:18});
  return monthlyComparison(report, layer)+'<div id="inventory-evidence" class="research-pair"><div>'+rebased+(table?'<table class="recent-months"><caption>最近三个日历月 · 销售、库存为百万链式 2017 年美元，均经季调</caption><thead><tr><th>月</th><th>实际销售</th><th>实际库存</th><th>存销比（月）</th></tr></thead><tbody>'+table+'</tbody></table>':'')+
    '<p class="figure-note">怎样区分两种去库？连续两个月实际库存下降时，若实际销售也连降、存销比持平或下降，符合主动去库条件。若实际销售连升、存销比连降，则更像需求在消化库存。</p>'+
    trend(report,['ratio'],'存货相当于几个月的销售？','名义库存除以当月名义销售。比值下降表示销售相对库存更快。',{primary:true,limit:24})+'</div><div>'+pmi(report.surveyReferences)+fed+'</div></div>';
}

function pmi(references = {}) {
  const us=references.us, global=references.global;
  const reference=(record, fallback)=>record?.period ? record.period+' 月报'+(record.cached?'（沿用）':'') : record?.published ? '发布 '+record.published+'，观察月见原文' : fallback;
  const rows=[['美国制造业 PMI','美国供应管理协会（ISM）'],['美国新订单','ISM'],['美国企业库存','ISM'],['美国客户库存','ISM'],['全球制造业 PMI','J.P.Morgan／S&P Global']];
  return '<figure id="manufacturing-pmi" class="research-figure"><figcaption>制造业调查怎样读？</figcaption><div class="figure-meta">月度扩散指数 · 50 为分界 · 本站未获指数转载许可</div>'+
    '<div class="pmi-head"><span>低于 50</span><b>50</b><span>高于 50</span></div>'+rows.map(([n,p],i)=>'<div class="pmi-source-row"><b>'+n+'</b><span>'+p+' · '+escape(reference(i===4?global:us,'观察月见原报'))+'</span></div>').join('')+
    '<p class="figure-note">客户库存低于 50 表示受访者认为客户手中的货偏低。企业自己是否正在补货，要对照实际库存和销售的连续变化。</p><div class="figure-source">'+link(us?.url || 'https://www.ismworld.org/supply-management-news-and-reports/reports/ism-pmi-reports/','美国制造业月报')+' · '+link(global?.url || 'https://www.pmi.spglobal.com/Public/Release/PressReleases','J.P.Morgan 全球制造业月报')+'</div></figure>';
}

function cloud(report) {
  return '<figure class="research-figure" id="cloud-capital"><figcaption>云厂商投了多少，占用多少现金流？</figcaption><div class="figure-meta">美国上市公司 · 滚动四季度 · %</div>'+['cloudCapex','cloudCash'].map(id=>{
    const [p,v]=tail(report.series[id]);
    return '<div class="cloud-item"><b>'+label(id,v)+'</b><span>'+catalog[id].name+'<small>'+formatPeriod(p)+'</small></span></div>';
  }).join('')+'<p class="figure-note">同比覆盖亚马逊、微软、Alphabet、Meta。现金流口径另含甲骨文。公司总资本开支同时涵盖 AI 与其他业务。</p><div class="figure-source">'+link('bubble-watch.html#cloud-capex-evidence','AI 泡沫 · 云厂商财报证据')+'</div></figure>';
}

export function perez() {
  return '<figure id="perez-curves" class="research-figure perez"><figcaption>怎样读康波 · 佩雷斯双曲线</figcaption><div class="figure-meta">概念示意 · 横向表示扩散阶段</div><svg role="img" aria-label="示意：金融资本与估值可能先升后调，技术扩散与生产率可能随后提高" viewBox="0 0 340 100"><path class="concept-grid" d="M113 8V88M226 8V88M6 88H335"/><path class="finance" d="M7 82C49 79 80 24 112 16S159 76 194 63S254 33 333 38"/><path class="tech" d="M7 86C74 85 105 82 145 72S213 26 255 18S298 14 333 13"/></svg><div class="concept-stages"><span>导入</span><span>转折</span><span>普及</span></div><p>实线表示金融资本与估值，虚线表示技术扩散与生产率。导入期资金先涌入，转折期估值可能调整，普及期要看到多行业采用和效率改善。</p></figure>';
}

function adoptionChart(report) {
  const ids = ['technologyAI', 'manufacturingAI', 'constructionAI'];
  const year = commonPeriods(report, ids).at(-1);
  const timely = year && ids.every(id => expires(id, year) >= report.asOf.slice(0, 10));
  if (!timely) return '<p>欧盟三行业缺少同一年度的有效采用率，暂时无法比较普及程度。</p>';
  const factory = byPeriod(report, 'manufacturingAI');
  const earlier = shiftPeriod(year, -2);
  const history = factory.has(earlier) ? earlier + ' 年制造业每百家企业约有 ' + Math.round(factory.get(earlier)) +
    ' 家使用 AI，' + year + ' 年约有 ' + Math.round(factory.get(year)) + ' 家。' : '';
  const rows = ids.map(id => {
    const value = byPeriod(report, id).get(year);
    return '<div class="adoption-row"><span>' + name(id) + '</span><svg viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect class="bar-track" width="100" height="8"/><rect class="rise" width="' + value + '" height="8"/></svg><b>' + num(value) + '%</b></div>';
  }).join('');
  return '<figure class="research-figure" id="ai-adoption"><figcaption>每百家企业，有多少家用上了 AI？</figcaption><div class="figure-meta">' +
    year + ' 年 · 欧盟 · 各行业 10 人及以上企业</div>' + rows + '<p>满格为 100 家。' + history + '采用率衡量普及程度，使用后的收益要从企业经营数据另行核对。</p><div class="figure-source">' + credits(report, ids) + '</div></figure>';
}

function adopterResearch() {
  const europeanPaper = 'https://www.eib.org/en/publications/20250383-economics-working-paper-2026-02';
  const americanPaper = 'https://www2.census.gov/library/working-papers/2025/adrm/ces/CES-WP-25-27.pdf';
  return '<figure class="research-figure"><figcaption>采用 AI 后，企业得到什么收益？</figcaption>' +
    '<p><strong>欧洲企业。</strong>研究将 2019–2024 年企业调查与财务数据匹配，以类似美国企业的采用率作参照。对欧盟企业的估计为，人均营业收入提高约 4.1%，改用人均增加值衡量为 3.4%。两项都是生产率水平差异，收益主要集中在中大型企业。 ' +
    link(europeanPaper, '欧洲投资银行工作论文 2026/02，表 2 与附表 B.3') + '</p>' +
    '<p><strong>美国制造业。</strong>2017 和 2021 年的工厂调查显示，部署工业 AI 初期，生产率和盈利能力承压。在持续经营的工厂中，2017 年前已采用的工厂，随后四年的收入和劳动生产率增长更快。 ' +
    link(americanPaper, '美国人口普查局工作论文 25-27') + '</p>' +
    '<p class="figure-note">欧洲结果衡量平均生产率，美国结果区分采用早晚。要判断制造业和建筑业是否普遍获利，还需要按行业连续比较采用与未采用企业扣除实施成本后的利润。</p></figure>';
}

export function layerFigures(report, layer) {
  if(layer.id==='housing')return '<div class="research-pair">'+houseBars(report)+chinaHousing(report)+'</div><div class="research-pair">'+turningEvidence(report,layer)+
    trend(report,['worldPrice'],'全球实际住宅价格走势','与上年同季比较，低于零表示实际住宅价格下跌。',{primary:true,limit:48})+'</div>'+regional(report);
  if(layer.id==='inventory')return stockFigures(report,layer);
  if(layer.id==='long-wave')return technologyVerdict(report)+'<div class="research-pair">'+adoptionChart(report)+adopterResearch()+'</div><p><strong>怎样判断扩散能否持续？</strong> 看制造和建筑企业是否持续使用 AI、增加设备与软件投入，再看每小时产出能否连续多年改善。</p><div class="research-pair" id="adoption-history">'+trend(report,['technologyAI','manufacturingAI','constructionAI'],'哪些行业已经用上 AI？','比较同一调查中各行业历年的采用率。',{meta:'欧盟 · 年度 · 10 人及以上企业占比（%）'})+
    trend(report,['productivity'],'每小时产出是否持续提高？','美国非农商业部门的总生产率还会受用工与其他投资影响。',{primary:true,limit:32})+'</div>';
  return '<div id="investment-breadth" class="research-pair">'+usCapacityBenchmark(report.asOf)+germanInvestment(report)+'</div>'+
    '<div class="research-pair">'+turningEvidence(report,layer)+cloud(report)+'</div><div class="research-pair">'+trend(report,['equipment'],'广义设备投资是否扩张？',layer.phase+'。观察连续季度的实际投资。',{primary:true,limit:16})+
    trend(report,['orders'],'核心资本品新订单','金额剔除飞机和国防订单，以当期美元计。价格变动也会影响读数。')+
    trend(report,['utilization'],'工业产能利用率','已投入生产的产能占可用产能比例。')+
    trend(report,['factoryEquipment','builderEquipment'],'德国设备投资','两业各自与上年比较。德国设备资产分类含武器系统。',{meta:'德国 · 年度 · 百万链式 2020 年欧元',limit:8})+
    trend(report,['factorySoftware','builderSoftware'],'德国软件和数据库投资','同一价格基期下分别观察制造业与建筑业，软件和设备分图比较。',{meta:'德国 · 年度 · 百万链式 2020 年欧元',limit:8})+
    '</div>';
}
