const fmt = (v, digits=2) => Number.isFinite(v) ? v.toLocaleString('zh-CN',{maximumFractionDigits:digits}) : '待确认';
const percent = v => Number.isFinite(v) ? fmt(v,1)+'%' : '待确认';
const day = value => typeof value==='string' ? value.slice(0,10) : '';

function el(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}
function svg(tag, attributes, text) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  if (text !== undefined) element.textContent = text;
  return element;
}
function source(href, label) {
  const a = el('a', label);
  a.href = href;
  return a;
}
const imfDataset = 'https://data.imf.org/en/datasets/IMF.RES:WEO';
const imfUrl = value => typeof value === 'string' && value.startsWith('https://www.imf.org/') ? value : imfDataset;

function yearType(year, cut) {
  if (cut.projectionsFrom) return year >= cut.projectionsFrom ? '预测' : '历史／估计';
  return year < Number(cut.edition.slice(0,4)) ? '历史／估计' : '估计／预测待核';
}

function weoPair(cut) {
  const {growth, inflation} = cut.series;
  const first = Number(cut.edition.slice(0,4)) - 2;
  const years = Array.from({length:5}, (_,i) => first+i);
  const values = years.flatMap(y => [growth.values[y], inflation.values[y]]).filter(Number.isFinite);
  const low = Math.min(0, ...values), high = Math.max(1, ...values);
  const y = value => 100 - (value-low)*89/(high-low);
  const chart = el('figure'), bars = el('div', undefined, 'weo-pairs');
  chart.append(el('figcaption','全球经济增长与总体通胀'), el('small','世界汇总 · 年度变化率（%） · IMF 世界经济展望 '+cut.edition), bars);
  for (const year of years) {
    const g = growth.values[year], i = inflation.values[year];
    const column = el('div'), plot = svg('svg',{viewBox:'0 0 50 108','aria-hidden':'true'});
    plot.append(svg('path',{class:'zero', d:'M2 '+y(0)+'h46'}));
    for (const [value,x,style] of [[g,9,'gdp'],[i,27,'cpi']]) {
      if (Number.isFinite(value)) plot.append(svg('rect',{class:style,x,y:Math.min(y(value),y(0)),width:13,height:Math.abs(y(value)-y(0))}));
    }
    column.append(plot,el('b',year),el('small',yearType(year,cut)),el('span','增长 '+fmt(g,1)),el('span','通胀 '+fmt(i,1)));
    bars.append(column);
  }
  const reading = years.slice(2,4).map(y => y+' 年增长 '+percent(growth.values[y])+'、通胀 '+percent(inflation.values[y])).join('，');
  const sources = el('small');
  sources.append(source(imfUrl(growth.source),'IMF 全球增长'),' · ',source(imfUrl(inflation.source),'IMF 总体通胀'));
  chart.append(el('p','实心柱为实际 GDP 增速，空心柱为年平均消费价格涨幅。'+reading+'。'),sources);
  return chart;
}

function debtFigure(cut) {
  const row = cut.series.debt;
  const years = Object.keys(row.values).map(Number).sort((a,b)=>a-b);
  if (!years.length) return el('p','全球政府总债务数据待确认。');
  const start = years[0], end = years.at(-1), values = Object.values(row.values);
  const min = Math.floor(Math.min(...values)/10)*10, max = Math.ceil(Math.max(...values)/10)*10;
  const editionYear = Number(cut.edition.slice(0,4));
  const x = t => 38+270*(t-start)/Math.max(1,end-start);
  const y = v => 89-74*(v-min)/Math.max(1,max-min);
  const chart = el('figure'), plot = svg('svg',{role:'img','aria-label':'世界一般政府总债务占 GDP 比率，图下注明年度读数',viewBox:'0 0 320 113'});
  chart.id='world-debt';
  for (const tick of [min,max]) plot.append(svg('text',{x:34,y:y(tick)+4,'text-anchor':'end'},tick+'%'),svg('path',{class:'zero',d:'M39 '+y(tick)+'h269'}));
  for (const [i,year] of years.entries()) {
    const prior = years[i-1];
    if (year === prior+1) {
      const type = yearType(year,cut);
      const style = type==='预测'?'projected':type==='估计／预测待核'?'unclassified':'recorded';
      plot.append(svg('path',{class:style,d:'M'+x(prior)+' '+y(row.values[prior])+'L'+x(year)+' '+y(row.values[year])}));
    }
    if (prior!==year-1 || years[i+1]!==year+1) plot.append(svg('circle',{class:'debt-dot',cx:x(year),cy:y(row.values[year]),r:2}));
  }
  plot.append(svg('text',{x:38,y:108},start),svg('text',{x:306,y:108,'text-anchor':'end'},end));
  const periodReadings = [editionYear-1,editionYear,editionYear+1].map(t => t+' 年（'+yearType(t,cut)+'）'+percent(row.values[t])).join('，');
  const styleNote = cut.projectionsFrom?'虚线为已标明的预测年份。':'点线为出版当年及以后，估计与预测的分界待核。';
  const credits = el('small');
  credits.append(source(imfUrl(row.source),'IMF DataMapper · 世界政府总债务'));
  chart.append(el('figcaption','全球一般政府总债务'),el('small','债务占 GDP 的百分比 · IMF 世界经济展望 '+cut.edition),plot,el('p',periodReadings+'。'+styleNote),credits);
  return chart;
}

function renderOutlook(archive) {
  const target = document.getElementById('world-outlook');
  if (!target || !archive?.editions?.length) return;
  const editions = archive.editions;
  function draw(index) {
    const cut=editions[index];
    const label=el('label','出版版本 '), select=el('select'), grid=el('div',undefined,'weo-grid');
    select.setAttribute('aria-label','选择 IMF 出版版本');
    editions.forEach((c,i)=>{
      const option=el('option',c.edition+' · 取得 '+day(c.obtained));
      option.value=String(i);
      option.selected=i===index;
      select.append(option);
    });
    select.addEventListener('change',()=>draw(Number(select.value)));
    label.append(select);
    grid.append(weoPair(cut),debtFigure(cut));
    const note=el('p','同版世界汇总。历史栏可能包含 IMF 估计与事后修订。出版期 '+cut.edition+'，取数 '+day(cut.obtained)+'。');
    note.append(source(imfUrl(cut.report),'IMF 出版说明'));
    target.replaceChildren(el('h4','世界经济展望'));
    if (archive.lastFailure) target.append(el('p','最近一次核对未取得新版本（'+day(archive.lastFailure)+'），沿用各版所列的取得日。'));
    target.append(label,grid,note);
  }
  draw(editions.length-1);
}

const finite=Number.isFinite;
const fresh=(date,now,days)=>{const age=(Date.parse(now)-Date.parse(date))/86400000;return finite(age)&&age>=0&&age<=days;};
function creditWindow(series, hy, now) {
  const rates=new Map(series.shortRate?.points||[]);
  const joint=(hy||[]).filter(v=>finite(v.bps)&&finite(rates.get(v.date))).sort((a,b)=>a.date.localeCompare(b.date));
  const [a,b]=joint.slice(-2);
  if(!a||!b||!fresh(b.date,now,14)||!fresh(a.date,b.date,7)) return null;
  return {from:a.date,to:b.date,short:Math.round((rates.get(b.date)-rates.get(a.date))*100),hy:b.bps-a.bps,level:b.bps};
}
function node(title,state,text,refs) {return {title,state,text,refs};}
const observed='已观察到', reverse='出现反向证据', pending='待验证';
export function pressureNodes(radar,oil,cycle,bubble,now=new Date().toISOString()) {
  const series=cycle?.series||{}, price=radar?.macroDrivers?.inflationEnergy?.wti, cpi=radar?.macroDrivers?.inflationEnergy?.cpi;
  const observedOil=price?.sourceStatus==='live' && finite(price.price)&&fresh(price.updatedAt,now,21);
  const physical=oil?.evidence?.crudeStocksExSpr;
  const oilText=observedOil?'WTI 现货 '+fmt(price.price)+' 美元／桶（'+day(price.updatedAt)+'）。':'现货观察待确认。';
  const p=cpi?.comparisonEvidence?.headlineIndex?.latest;
  const long=series.longRate?.points?.at(-1);
  const credit=creditWindow(series,bubble?.credit_spreads?.series?.hy,now);
  const ofr=radar?.mainPressureReadout;
  const ofrOk=ofr?.currentEligible===true&&finite(ofr.index?.value)&&fresh(ofr.index.observedDate,now,10);
  const cap=cycle?.assessment?.layers?.find(l=>l.id==='capacity'), stock=cycle?.assessment?.layers?.find(l=>l.id==='inventory');
  const current=cycle?.asOf && fresh(cycle.asOf,now,14);
  return [
    node('能源交付及价格',observedOil?observed:pending,oilText+(physical?.sourceStatus==='live' && finite(physical.change1w)&&fresh(physical.asOfDate,now,18)?'美国商业原油库存周变动 '+fmt(physical.change1w)+' 千桶（'+day(physical.asOfDate)+'）。':'交付数量待验证。'),[['oil-market.html#oil-prices','现货与曲线'],['oil-market.html#oil-physical','库存'],['oil-market.html#oil-transport','运输']]),
    node('通胀与长端利率',p&&finite(cpi.headlineMoM)&&fresh(p.date,now,105)&&long&&fresh(long[0],now,14)?observed:pending,
      (p&&finite(cpi.headlineMoM)?'美国 CPI 环比 '+fmt(cpi.headlineMoM*100)+'%（'+day(p.date)+'）。':'通胀待确认。')+(long?'十年期国债 '+fmt(long[1])+'%（'+long[0]+'）。':'长期利率待确认。')+'能源的直接贡献待验证。',[['#card-c1-cpi','CPI 观测'],['https://fred.stlouisfed.org/series/DGS10','十年期收益率']]),
    node('地产或算力项目再融资',pending,'缺少同一批项目到期借款与续借成本的连续对照，银行调查只提供背景。',[['#card-c3-cre','商业地产信贷'],['bubble-watch.html#credit-spreads','信用利差']]),
    node('资本开支',current&&cap&&['up','down'].includes(cap.dir)?observed:pending,cap?.lead?.period?cap.phase+'，'+cap.lead.label+' '+cap.lead.value+'（'+cap.lead.period+'）。':'设备投资待确认。',[['four-cycles.html#investment-breadth','广义设备与行业投资'],['bubble-watch.html#cloud-capex-evidence','云厂商财报']]),
    node('订单和库存',current&&stock&&stock.dir!=='pending'?observed:pending,stock?.lead?.period?stock.phase+'。美国存销比 '+stock.lead.value+'（'+stock.lead.period+'）。':'企业存销共同月份待确认。',[['four-cycles.html#inventory-evidence','实际销售与企业库存']]),
    node('短钱与高收益债信用',credit?(credit.hy<0?reverse:credit.hy>0?observed:pending):pending,credit?'同一观察窗 '+credit.from+' 至 '+credit.to+'，SOFR '+(credit.short>0?'上升 ':credit.short<0?'下降 ':'持平 ')+Math.abs(credit.short)+' 个基点，高收益债利差'+(credit.hy<0?'收窄 ':credit.hy>0?'扩大 ':'持平 ')+Math.abs(credit.hy)+' 个基点。'+(credit.hy<0?'信用走阔这一环尚未确认。':'仅说明已观测到的利差变化。'):'缺少日期对齐的融资利率和利差。',[['https://fred.stlouisfed.org/series/SOFR','隔夜融资原始利率'],['bubble-watch.html#credit-spreads','高收益债利差']]),
    node('市场上已显现的压力',ofrOk?observed:pending,ofrOk?'OFR 金融压力指数 '+fmt(ofr.index.value,3)+'（'+day(ofr.index.observedDate)+'）。':'当期 OFR 原值待确认。',[['#homepage-today-judgment','OFR 原值与观察日']])
  ];
}
const local = async path => {
  try { const r=await fetch(path,{signal:AbortSignal.timeout(7000),cache:'no-cache'});return r.ok?await r.json():null; } catch { return null; }
};
async function publishedCycle() {
  const ref=await local('data/four-cycles/current.json');
  if(!/^[\dTZ-]+-[a-f0-9]{16}\.json$/.test(ref?.file||''))return null;
  const cut=await local('data/four-cycles/'+ref.file);
  return cut?.asOf===ref.asOf?cut:null;
}
export async function renderResearchPanels(radar,oil) {
  const path=document.getElementById('pressure-path');
  if (!path) return;
  const world=local('data/world-outlook.json').then(renderOutlook);
  const [cycle,bubble]=await Promise.all([publishedCycle(),local('data/bubble-watch.json')]);
  const nodes=pressureNodes(radar,oil,cycle,bubble);
  const list = el('ol',undefined,'pressure-stages');
  for (const n of nodes) {
    const style = n.state===reverse?'counter':n.state===pending?'unconfirmed':'seen';
    const item = el('li'), title = el('div'), links = el('small');
    title.append(el('b',n.title),' ',el('span',n.state,'path-status '+style));
    n.refs.forEach(([href,label],i)=>{
      if (i) links.append(' · ');
      links.append(source(href,label));
    });
    item.append(title,el('p',n.text),links);
    list.append(item);
  }
  path.replaceChildren(el('h4','压力传到了哪一步？'),el('p','箭头表示可检验的传导方向。单个环节有读数，还需要下游信号印证。'),list);
  await world;
}
