import { escape, link, readerTitle } from './figures.mjs';
import { overlappingDownturn } from './nesting.mjs';
import { formatPeriod, qualifies, tail } from './periods.mjs';
import { pct } from './rules.mjs';

// All three paths remain open throughout the four observation windows.
const windows = [
  ['2026—2027', '楼市降温时，企业还在扩投吗？'],
  ['2027—2029', '销售、设备投资和住房建设会一起降温吗？'],
  ['2029—2032', 'AI 的收益能从先行企业扩散到更多行业吗？'],
  ['2032—2035', '企业盈利、生产率和实际需求能持续同升吗？'],
];

function leadReading(layer) {
  const { label, value, period } = layer.lead;
  return period ? label + ' ' + value + '（' + formatPeriod(period) + '）' : label + '缺少合格观测';
}

export function scenarioSignals(report) {
  const { layers } = report.assessment;
  const find = id => layers.find(layer => layer.id === id);
  const technology = find('long-wave'), equipment = find('capacity'), stock = find('inventory');
  const price = report.series.usPrice;
  const hasPrice = qualifies('usPrice', price, report.asOf);
  const [, change] = tail(price);
  const downturn = overlappingDownturn(stock, equipment);
  const diffusion = technology.dir === 'up';
  const gradual = hasPrice && change < 0 && equipment.dir === 'up' && !diffusion;
  return { gradual, downturn, diffusion };
}

export function scenarioFigure(report) {
  const { layers } = report.assessment;
  const find = id => layers.find(layer => layer.id === id);
  const technology = find('long-wave'), equipment = find('capacity'), stock = find('inventory');
  const price = report.series.usPrice;
  const hasPrice = qualifies('usPrice', price, report.asOf);
  const [quarter, change] = tail(price);
  const { gradual, downturn, diffusion } = scenarioSignals(report);
  let reading = '本期证据尚不足以选出更受支持的情景';
  if (downturn && diffusion) reading = '美国短周期转弱与欧美技术扩散并存，三种情景仍需比较';
  else if (downturn) reading = '本期更需防范多周期向下共振，美国已有初步信号';
  else if (diffusion) reading = 'AI 扩张情景获得更多支持，企业收益仍待验证';
  else if (gradual) reading = '本期证据更支持渐进调整';

  const branches = [
    {
      title:'渐进调整', status:gradual ? '当前较支持' : '观察错位', marked:gradual,
      mechanism:'楼市消化前期涨幅，企业仍更新设备，经济各部分分头调整。',
      evidence:(hasPrice ? '美国实际房价同比 ' + pct(change) + '（' + formatPeriod(quarter) + '）' : '美国实际房价缺少合格观测') +
        '。' + leadReading(equipment) + '。',
      trigger:'若销售回稳、设备投资延续，楼市跌幅逐步收窄，这条路径更可信。若需求和投资同步收缩，则转看下行情景。',
      links:[['housing','房价'],['capacity','设备投资']],
    },
    {
      title:'多周期向下共振', status:downturn ? '已见初步信号' : '观察下行风险', marked:downturn,
      mechanism:'销售走弱使企业削减备货和设备订单；若住房建设也降温，几个部门会一起拖累需求。',
      evidence:'美国存销观察（' + formatPeriod(stock.lead.period) + '）显示，' + readerTitle(report, stock) + '。' + (downturn ? '库存需求和设备投资已在重叠时段转弱。' :
        equipment.dir === 'up' ? '美国设备投资仍在扩张。' : '两层尚缺观察期重叠的同降证据。'),
      trigger:'若实际销售连降两月，存货变化也印证需求转弱，且与设备投资连降两季的窗口重叠，下行风险上升。再看新房成交与住宅许可是否同降。',
      links:[['inventory','存销变化'],['nesting','共振条件']],
    },
    {
      title:'AI 带动新一轮扩张', status:diffusion ? '扩散证据增强' : '观察扩张条件', marked:diffusion,
      mechanism:'企业把 AI 用进日常生产。若每小时产出和盈利持续提高，更多行业才有动力继续投资。',
      evidence:leadReading(technology) + '。' + (diffusion ? '欧美样本已出现应用、投资和生产率扩散信号。' : '跨行业采用、投资和生产率尚缺一致印证。'),
      trigger:'若欧盟制造和建筑业采用率、德国两业设备与软件投资持续提高，美国三年生产率增速加快，扩张解释会增强。还要看采用企业的持续盈利与实际需求。',
      links:[['long-wave','技术扩散与收益']],
    },
  ];
  const paths = branches.map(({title,status,marked,mechanism,evidence,trigger,links}) =>
    '<li class="scenario-path' + (marked ? ' scenario-marked' : '') + '"><span class="scenario-status">' + status +
    '</span><h3>' + title + '</h3><p>' + mechanism + '</p><h4>本期证据</h4><p>' + escape(evidence) +
    '</p><h4>什么会改变判断</h4><p>' + trigger + '</p><div class="scenario-links">' +
    links.map(([id,label]) => link('#' + id,label)).join(' · ') + '</div></li>').join('');
  return '<figure id="scenarios" class="scenario-figure"><figcaption>2026—2035 年，经济可能走哪条路？</figcaption>' +
    '<p class="scenario-origin"><small>' + escape(report.asOf.slice(0,10)) + ' · 本期判读</small><strong>' + reading +
    '</strong></p><ul class="scenario-paths">' + paths + '</ul><h3 class="scenario-window-title">四个观察窗口</h3>' +
    '<p class="figure-note">年份只标出值得追问的问题。三种路径在每个窗口都可能发生，实际转向要由后续观测确认。</p>' +
    '<ul class="scenario-windows">' + windows.map(([year,question]) => '<li><b>' + year + '</b>' + question + '</li>').join('') +
    '</ul></figure>';
}
