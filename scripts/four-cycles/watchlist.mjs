import { escape, link } from './figures.mjs';
import { expires, formatPeriod, qualifies, shiftPeriod, tail } from './periods.mjs';
import { num, pct } from './rules.mjs';

// Read the edition at its own cutoff. Inventory uses the assessment's aligned month,
// which can be earlier than an individual series' latest observation.
function observation(report, id, label, measure, period = tail(report.series[id])[0]) {
  const series = report.series[id];
  const eligible = period && qualifies(id, series, report.asOf) && expires(id, period) >= report.asOf.slice(0,10);
  const at = date => series.points.find(([p]) => p === date)?.[1];
  let reading = '待确认';
  if (eligible) {
    const value = at(period);
    if (Number.isFinite(value)) {
      if (measure === 'months') reading = num(value) + ' 个月';
      else if (measure === 'share') reading = num(value) + '%';
      else if (measure === 'rate') reading = pct(value);
      else {
        const base = at(shiftPeriod(period, measure === 'three-year' ? -12 : -1));
        if (base > 0) reading = pct(100 * (Math.pow(value / base, measure === 'three-year' ? 1/3 : 1) - 1));
      }
    }
  }
  const date = eligible ? ' · ' + formatPeriod(period) + (series.status === 'cached' ? ' · 沿用' : '') : '';
  return '<li>' + escape(label) + ' <b>' + escape(reading) + '</b><small>' + escape(date) + '</small></li>';
}

export function watchlist(report, hasComparison = false) {
  const obs = (...args) => observation(report,...args);
  const stockMonth = report.assessment.layers.find(l => l.id === 'inventory').lead.period;
  const productivity = tail(report.series.productivity)[0];
  // Both three-year rates belong to the same current series vintage. The historical
  // comparator is intentionally older than a new quarterly release's freshness limit.
  let priorRate = '待确认';
  if (qualifies('productivity',report.series.productivity,report.asOf)) {
    const points = new Map(report.series.productivity.points);
    const end = points.get(shiftPeriod(productivity,-12));
    const start = points.get(shiftPeriod(productivity,-24));
    if (Number.isFinite(end) && start > 0) priorRate = pct(100 * (Math.pow(end / start,1/3) - 1));
  }
  const groups = [
    ['月度', [
      ['美国企业销售与库存','inventory',[
        obs('sales','实际销售环比','growth',stockMonth),obs('inventories','实际库存环比','growth',stockMonth),obs('ratio','存销比','months',stockMonth)],
      '渐进调整或多周期向下共振','若销售回稳、设备投资延续，渐进调整更可信。若实际销售连降两月，且同期库存与存销比都连升，或库存连降、存销比持平或下降，再与设备投资连降两季核对。观察期重叠，才构成多周期向下共振的初步信号。'],
      ['美国新房成交与住宅许可','housing',[obs('usSales','新房销量环比','growth'),obs('usPermits','住宅许可环比','growth')],
      '多周期向下共振','若两者在同一组月份连续两次下降，且实际房价仍跌，下行就从价格延伸到建设。再看库存需求和设备投资是否也在转弱。'],
      ['美国设备订单与产能利用率','capacity',[obs('orders','核心资本品订单环比（名义）','growth'),obs('utilization','工业产能利用率','share')],
      '多周期向下共振','若剔除国防和飞机的资本品订单、工业产能利用率各连降两月，且实际设备投资连降两季，投资端的下行信号增强。'],
    ]],
    ['季度', [
      ['美国实际设备投资','capacity',[obs('equipment','季环比','growth')],
      '多周期向下共振','若设备投资连降两季，与库存需求转弱的月份重叠，初步共振成立。核心资本品订单和工业产能利用率若也连降两月，会进一步印证投资疲弱。'],
      ['美国实际住宅价格','housing',[obs('usPrice','房价同比','rate')],
      '渐进调整','若同比跌幅逐季收窄，同时销售回稳、设备投资仍增长，楼市缓慢调整的解释会增强。'],
      ['美国每小时实际产出','long-wave',[obs('productivity','近三年年均增长','three-year'),'<li>此前三年年均增长 <b>'+escape(priorRate)+'</b>'+
        (priorRate === '待确认' ? '' : '<small> · 截至 '+formatPeriod(shiftPeriod(productivity,-12))+'</small>')+'</li>'],
      'AI 带动新一轮扩张','若近三年增速为正且超过此前三年，再看欧盟采用率和德国行业投资能否共同上升。总生产率只提供旁证，AI 的持续收益仍需采用企业的盈利与需求印证。'],
    ]],
    ['年度', [
      ['欧盟企业 AI 采用率','long-wave',[obs('manufacturingAI','制造业','share'),obs('constructionAI','建筑业','share')],
      'AI 带动新一轮扩张','若两业采用率在同一组年份连续两年上升，说明技术走出先行行业。还要看到设备、软件投资一同增加，以及生产率加快。'],
      ['德国两行业实际投资','capacity',[obs('factoryEquipment','制造业设备同比','growth'),obs('factorySoftware','制造业软件同比','growth'),
        obs('builderEquipment','建筑业设备同比','growth'),obs('builderSoftware','建筑业软件同比','growth')],
      'AI 带动新一轮扩张','若两业的设备、软件四项投资在同一组年份都连续两年增长，且欧盟采用率与美国生产率也满足上两项条件，扩张情景将获得更广泛的支持。'],
    ]],
  ];
  const bodies = groups.map(([frequency, rows]) => '<tbody role="rowgroup"><tr role="row" class="watch-frequency"><th role="rowheader" scope="rowgroup" colspan="3">'+frequency+'</th></tr>'+
    rows.map(([title,id,values,scenario,signal]) => '<tr role="row" class="watch-item"><th role="rowheader" scope="row">'+link('#'+id,title)+'</th>'+
      '<td role="cell"><span class="watch-mobile-label" aria-hidden="true">本期读数</span><ul>'+values.join('')+'</ul></td>'+
      '<td role="cell"><strong>'+scenario+'</strong><p>'+signal+'</p></td></tr>').join('')+'</tbody>').join('');
  return '<section id="next-watch" class="cycle-section"><h2>下一期看什么？</h2><p>先看月度销售和库存，再用季度投资核对是否共振。AI 能否带动长期扩张，要等年度行业数据。每个读数旁列出实际观察期，新一期沿用旧读数时保留原日期。</p>'+
    '<table role="table" class="watch-table"><caption>三种情景的改判信号 · '+escape(report.asOf.slice(0,10))+' 期</caption><thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">关键指标</th><th role="columnheader" scope="col">本期读数</th><th role="columnheader" scope="col">支持哪种情景，条件是什么？</th></tr></thead>'+bodies+'</table>'+
    (hasComparison ? '<p>'+link('#edition-changes','核对这些信号比上期变了什么')+'</p>' : '')+'</section>';
}
