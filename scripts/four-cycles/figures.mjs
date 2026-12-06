import { catalog } from './catalog.mjs';
import { formatPeriod, periodEnd, shiftPeriod, tail } from './periods.mjs';
import { num, pct } from './rules.mjs';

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
export function houseBars(report) {
  const ids=housingIds.filter(id=>points(report,id).length);
  const quarter=commonPeriods(report,ids).at(-1);
  const rows=housingIds.map(id=>[id,quarter?byPeriod(report,id).get(quarter):null]);
  const max=Math.max(1,...rows.map(([,v])=>Number.isFinite(v)?Math.abs(v):0));
  const bars=rows.map(([id,v])=>{
    const valid=Number.isFinite(v), size=valid?Math.abs(v)*94/max:0;
    return '<div class="diverging-row"><span>'+catalog[id].region.replace('全球报告经济体','全球').replace('新兴市场经济体','新兴经济体')+'</span><svg viewBox="0 0 200 14" preserveAspectRatio="none" aria-hidden="true"><path d="M100 0v14" class="midline"/>'+
      (valid?'<rect class="'+(v<0?'fall':'rise')+'" x="'+(v<0?100-size:100)+'" y="3" height="8" width="'+size+'"/>':'')+'</svg><b>'+pct(v)+'</b></div>';
  }).join('');
  const hk=rows.at(-1)[1], nz=rows.at(-2)[1];
  const read=Number.isFinite(hk)&&Number.isFinite(nz)?'中国香港 '+pct(hk)+'，新西兰 '+pct(nz)+'。'+(hk*nz<0?'两地房价方向相反。':'两地读数见同季零线。'):'同一季度有数据的地区才能比较。';
  return '<figure class="research-figure" id="house-prices"><figcaption>同一季度，哪些地方在涨跌？</figcaption><div class="figure-meta">'+formatPeriod(quarter)+' · 实际住宅价格同比（%）</div><div class="zero-head">← 下降　　0　　上涨 →</div>'+bars+
    '<p class="figure-note">'+read+'</p><div class="figure-source">'+link(report.series.worldPrice?.releaseUrl||catalog.worldPrice.url,'BIS 住宅价格统计')+' · '+(ids.length===7?'七组共同季度':'缺少的地区单列待确认')+'</div></figure>';
}

function regional(report) {
  const ids=['chinaSales','chinaResales','chinaStarts','chinaInvestment','usSales','usPermits','nzConsents','hkTransactions'];
  return '<details class="regional"><summary>各地成交、许可与住宅新开工</summary>'+ids.map(id=>{
    const [p,v]=tail(report.series[id]);
    return '<p><b>'+catalog[id].region+' · '+catalog[id].name+'</b>　'+(p?label(id,v):'待确认')+' '+(catalog[id].unit==='%'?'年初至当月累计同比':catalog[id].unit)+' · '+formatPeriod(p)+' · '+source(report,id)+'</p>';
  }).join('')+'</details>';
}

export function inventoryReading(report, end) {
  if (!end) return '需要实际销售、实际库存和名义存销比的共同月份。';
  const months = [-2,-1,0].map(lag => shiftPeriod(end, lag));
  const series = ['inventories', 'sales', 'ratio'].map(id => byPeriod(report, id));
  if (series.some(values => months.some(p => !Number.isFinite(values.get(p))))) {
    return '存销数据缺月，等待三个连续月份。';
  }
  const move = values => {
    const [a,b,c] = months.map(p => values.get(p));
    const dir = d => d > 0 ? '升' : d < 0 ? '降' : '持平';
    const first = dir(b-a), last = dir(c-b);
    return first === last ? (first === '持平' ? '连续持平' : '连续两个月' + (first === '升' ? '上升' : '下降')) : '先' + first + '后' + last;
  };
  return '实际库存' + move(series[0]) + '，销售' + move(series[1]) + '，存销比' + move(series[2]);
}

function industryReading(report) {
  const factory = 'factoryEquipment', builder = 'builderEquipment', software = 'builderSoftware';
  const ids = [factory,builder,software];
  const p = commonPeriods(report,ids).at(-1);
  if (!p) return '德国行业投资等待同年数据。';
  return '德国 ' + p + ' 年' + ids.map((id,i) => {
    const series = byPeriod(report,id);
    const before = series.get(shiftPeriod(p,-1)), now = series.get(p);
    return ['制造业设备','建筑业设备','建筑业软件'][i] + (before > 0 && Number.isFinite(now) ? '同比 ' + pct((now/before-1)*100) : '同比待确认');
  }).join('、') + '。';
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
  const rebased=trend(report,s.ids,'货在增加，还是卖得更快？',inventoryReading(report, layer.lead.period) + '。' + layer.phase + '。',{groups:s.groups,indexed:true,meta:'美国制造与贸易 · '+(s.base?s.base+' 两线同以 100 起算':'共同基期缺失')});
  const fed=trend(report,['manufacturingOutput'],'美国制造业实际产出','此指数衡量实际产量。其升降可与销售对照，不能直接说明企业下了新订单。',{limit:18});
  return '<div id="inventory-evidence" class="research-pair"><div>'+rebased+(table?'<table class="recent-months"><caption>最近三个日历月 · 销售、库存为百万链式 2017 年美元，均经季调</caption><thead><tr><th>月</th><th>实际销售</th><th>实际库存</th><th>存销比（月）</th></tr></thead><tbody>'+table+'</tbody></table>':'')+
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
  if(layer.id==='housing')return '<div class="research-pair">'+houseBars(report)+trend(report,['worldPrice'],'全球实际住宅价格走势','与上年同季比较，低于零表示实际住宅价格下跌。',{primary:true,limit:48})+'</div>'+regional(report);
  if(layer.id==='inventory')return stockFigures(report,layer);
  if(layer.id==='long-wave')return '<div class="research-pair">'+trend(report,['technologyAI','manufacturingAI','constructionAI'],'哪些行业已经用上 AI？','同一欧盟调查，用 AI 的企业占各行业受访企业的比例。采用率衡量普及，企业收益另见采用者研究。',{meta:'欧盟 · 年度 · 10 人及以上企业占比（%）'})+
    trend(report,['productivity'],'每小时产出是否持续提高？','美国非农商业部门的总生产率还会受用工与其他投资影响。',{primary:true,limit:32})+'</div>'+adopterResearch();
  return '<div id="investment-breadth" class="research-pair">'+cloud(report)+trend(report,['equipment'],'广义设备投资是否扩张？',layer.phase+'。观察连续季度的实际投资。',{primary:true,limit:16})+
    trend(report,['orders'],'核心资本品新订单','金额剔除飞机和国防订单，以当期美元计。价格变动也会影响读数。')+
    trend(report,['utilization'],'工业产能利用率','已投入生产的产能占可用产能比例。')+
    trend(report,['factoryEquipment','builderEquipment'],'德国设备投资','两业各自与上年比较。德国设备资产分类含武器系统。',{meta:'德国 · 年度 · 百万链式 2020 年欧元',limit:8})+
    trend(report,['factorySoftware','builderSoftware'],'德国软件和数据库投资','同一价格基期下分别观察制造业与建筑业，软件和设备分图比较。',{meta:'德国 · 年度 · 百万链式 2020 年欧元',limit:8})+
    '</div><p class="figure-note"><strong>行业覆盖</strong>　'+escape(layer.phase)+'。'+industryReading(report)+'机器人、新能源等细分行业仍缺可比的投资观测。</p>';
}
