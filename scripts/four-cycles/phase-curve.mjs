import { escape, latestInventoryPattern } from './figures.mjs';
import { qualifies, tail } from './periods.mjs';

const economicStages = ['回升','扩张','回落','筑底'];
const technologyStages = ['导入','行业扩散','广泛应用','成熟调整'];
const stockStages = ['被动去库','主动补库','被动积压','主动去库'];
const stockBands = new Map([
  ['被动去库，销售吸收库存',0],['主动补库迹象',1],['被动补库，有积压迹象',2],['主动去库迹象',3],
]);

function position(report, layer) {
  if (layer.id === 'long-wave') {
    if (layer.dir === 'up') return [technologyStages,2,false,'欧美应用与投资'];
    const spreading = ['云厂商扩张，应用向外扩散','企业采用范围扩大'].includes(layer.phase);
    return [technologyStages,spreading ? 1 : null,true,'欧美 AI 应用'];
  }
  if (layer.id === 'housing') {
    const price = report.series.worldPrice;
    const value = qualifies('worldPrice',price,report.asOf) ? tail(price)[1] : null;
    // The BIS yearly rate identifies rising/falling prices, never a confirmed peak or trough.
    return [['回升','上涨','回落','筑底'],value > 0 ? 1 : value < 0 ? 2 : null,false,'全球实际房价'];
  }
  if (layer.id === 'capacity') {
    return [economicStages,layer.dir === 'up' ? 1 : layer.dir === 'down' ? 2 : null,false,'美国设备投资'];
  }
  const monthly = layer.dir === 'pending';
  const pattern = monthly ? latestInventoryPattern(report,layer.lead.period) : layer.phase;
  return [stockStages,stockBands.get(pattern) ?? null,monthly,monthly ? '美国最新单月' : '美国连续两月'];
}

export function phaseCurve(report, layer) {
  const [labels,band,partial,scope] = position(report,layer);
  const located = band !== null;
  const reading = located ? scope+' · '+labels[band]+(partial ? '（局部或单月线索）' : '') : '本期暂不定位';
  const stages = labels.map((label,i)=>'<span'+(i===band?' class="is-current"':'')+'>'+label+'</span>').join('');
  return '<span class="phase-curve" role="img" aria-label="'+escape(reading+'。阶段示意：'+labels.join('、'))+'">'+
    '<span class="phase-plot" aria-hidden="true"><svg viewBox="0 0 400 100" preserveAspectRatio="none" focusable="false">'+
    '<rect class="band-rise" width="100" height="100"/><rect x="100" class="band-expand" width="100" height="100"/>'+
    '<rect x="200" class="band-fall" width="100" height="100"/><rect x="300" class="band-base" width="100" height="100"/>'+
    '<path d="M0 87 C20 87 34 76 50 65 S104 17 150 17 S218 33 250 58 S303 85 350 82 S386 62 400 45"/></svg>'+
    (located ? '<span class="phase-pin band-'+band+(partial?' partial':'')+'"></span>' : '')+
    '</span><span class="phase-bands" aria-hidden="true">'+stages+'</span>'+
    (!located ? '<small class="phase-unplaced">本期暂不定位</small>' : '')+'</span>';
}
