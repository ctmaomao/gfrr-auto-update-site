import { escape, link, readerTitle } from './figures.mjs';
import { formatPeriod, periodEnd, qualifies, shiftPeriod, tail } from './periods.mjs';
import { pct } from './rules.mjs';

// Typical durations in years, on one linear 0–60 year scale. The interval is not a forecast.
const scales = {
  'long-wave': [50, 60], housing: [18, 20], capacity: [9, 10], inventory: [3, 3.5],
};

export function overlappingDownturn(stock, equipment) {
  if (stock.dir !== 'down' || equipment.dir !== 'down') return false;
  // Compare the last two inventory movements with the latest declining equipment quarter.
  const month = stock.lead.period;
  const quarter = equipment.lead.period;
  if (!month || !quarter) return false;
  const end = periodEnd(quarter).slice(0, 7);
  return month >= shiftPeriod(end, -2) && shiftPeriod(month, -1) <= end;
}

function firstDownturn(stock, equipment) {
  if (overlappingDownturn(stock, equipment)) return '美国库存需求与设备投资已出现初步向下共振';
  if (stock.dir === 'down' && equipment.dir === 'down') {
    return '美国两层都向下，观察期尚未对齐';
  }
  if (equipment.dir === 'up') return '美国设备投资仍在扩张，尚未与库存形成向下共振';
  if (stock.dir === 'up') return '美国库存需求仍向上，尚未与设备投资形成向下共振';
  return '美国库存与设备投资尚缺同时向下的证据';
}

export function nestingFigure(report) {
  const { layers, alignment, alignmentText } = report.assessment;
  const equipment = layers.find(layer => layer.id === 'capacity');
  const stock = layers.find(layer => layer.id === 'inventory');
  const usPrice = report.series.usPrice;
  const [quarter, price] = tail(usPrice);
  const mismatch = qualifies('usPrice', usPrice, report.asOf) && price < 0 && equipment.dir === 'up';
  const why = mismatch ? '美国实际房价同比 ' + pct(price) + '（' + formatPeriod(quarter) + '），设备投资环比 ' +
    equipment.lead.value + '（' + formatPeriod(equipment.lead.period) + '）。楼市降温时，企业仍在添置设备；货架上的库存则随当月销售调整。' : alignmentText;
  const rows = layers.map(layer => {
    const [low, high] = scales[layer.id];
    return '<li><div class="nesting-label">'+link('#'+layer.id,layer.name)+'<small>'+escape(layer.span)+'</small></div>'+
      '<svg viewBox="0 0 60 8" preserveAspectRatio="none" aria-hidden="true"><path class="nesting-guide" d="M0 4H60 M30 1V7 M60 1V7"/>'+
      '<rect class="nesting-band" y="2" height="4" width="'+low+'"/><rect class="nesting-range" x="'+low+'" y="2" height="4" width="'+(high-low)+'"/></svg>'+
      '<div class="nesting-reading">'+escape(readerTitle(report,layer))+'<small>'+escape(layer.lead.label)+' '+escape(layer.lead.value)+' · '+formatPeriod(layer.lead.period)+'</small></div></li>';
  }).join('');
  return '<figure id="nesting" class="nesting-figure"><figcaption>四个周期怎样嵌套，又会怎样转向？</figcaption>'+
    '<p class="nesting-intro"><strong>本期 · '+escape(alignment)+'</strong> '+escape(why)+'</p>'+
    '<div class="nesting-scale"><span>典型周期长度</span><div><span>0 年</span><span>30 年</span><span>60 年</span></div><span>本期观察</span></div>'+
    '<ol class="nesting-layers">'+rows+'</ol><p class="figure-note">横条共用一把年尺，浅色末端表示长度范围。一次技术扩散可以跨过多轮建房、设备更新和备货。</p>'+
    '<h3>如果需求转弱，哪些变化可能先出现？</h3><ol class="nesting-path">'+
    '<li><b>先看库存和订单</b><p>若美国实际销售连续两月下降，同期库存和存销比都连升，说明货在积压。若实际库存也连降、存销比持平或下降，则更像企业主动减少备货。</p></li>'+
    '<li><b>再看设备投资</b><p>订单可以按月削减，已开工的设备项目往往还会继续。若美国实际设备投资连续两季下降，再看核心资本品订单和工业利用率是否也连续两月下降。</p></li>'+
    '<li><b>楼市与长波分别求证</b><p>若房价持续承压，美国新房成交和住宅许可也连续两月走低，说明疲弱延伸到建设端。技术长波转弱还要看到跨行业采用、投资与生产率的多年证据。</p></li></ol>'+
    '<div class="nesting-verdict"><strong>'+escape(firstDownturn(stock,equipment))+'</strong><p>本图把美国库存需求与设备投资同时向下、且月份与季度观察窗口有交集，作为初步共振的观察条件。楼市和长波另行核对。上述顺序是可能的传导路径，实际先后要看后续观测。</p></div></figure>';
}
