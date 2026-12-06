import { escape, link } from './figures.mjs';
import { formatPeriod, qualifies, tail } from './periods.mjs';
import { num } from './rules.mjs';
import { scenarioSignals } from './scenarios.mjs';

const scenarios = [
  ['gradual','渐进调整','较受支持','支持条件尚未满足'],
  ['downturn','多周期向下共振','已见初步信号','尚缺初步共振信号'],
  ['diffusion','AI 带动新一轮扩张','扩散证据增强','扩散证据尚待印证'],
];
export const editionAnchor = time => 'edition-' + time.replace(/\D/g,'');
const stamp = time => time.slice(0,19).replace('T',' ') + ' UTC';

function historicalChange(oldPoints, points) {
  // Compare common dates individually. A moving history window can drop its oldest
  // entries; only gaps inside the shared interval count as withdrawn observations.
  const before = new Map(oldPoints), after = new Map(points);
  const last = oldPoints.at(-1)[0];
  const newest = points.at(-1)[0];
  const first = newest > last ? points[0][0] : oldPoints[0][0];
  for (const [p,v] of [...points].reverse()) {
    if (p > last) continue;
    if (!before.has(p)) return formatPeriod(p)+' 补入观察';
    if (before.get(p) !== v) return formatPeriod(p)+' 数值修订（'+before.get(p)+' → '+v+'）';
  }
  const removed = oldPoints.find(([p]) => p >= first && p <= newest && !after.has(p));
  return removed ? formatPeriod(removed[0])+' 原有观察缺失' : '';
}

function classify(current, previous, id) {
  const now = current.series[id], old = previous?.series[id];
  const [p,v] = tail(now), [q,w] = tail(old);
  const meta = current.catalog?.[id] ?? previous.catalog[id];
  const reading = (date,value) => date ? formatPeriod(date)+' · '+num(value)+' '+meta.unit : '缺测';
  const notes = [];
  let kind;
  if (!p) kind = '本期缺测';
  else if (!previous) kind = '首期基线';
  else if (!old) kind = '首次纳入';
  else if (!q) kind = '恢复观测';
  else {
    const revision = historicalChange(old.points,now.points);
    if (p > q) kind = '有新观察期';
    else if (p < q) kind = '观察期回退';
    else kind = revision ? '同一观察期有修订' : '沿用上期读数';
    if (revision) notes.push(revision);
  }
  if (q && p !== q) notes.unshift('上期 '+reading(q,w));
  if (p) {
    if (!qualifies(id,now,current.asOf)) notes.push('本期已超龄');
    else if (q && !qualifies(id,old,previous.asOf)) notes.push('本期恢复时效');
    if (now.status === 'cached') notes.push('本期使用缓存');
    else if (old?.status === 'cached') notes.push('本期重新取到来源');
  }
  const label = meta.region+' · '+meta.name;
  return {kind, html:'<li><b>'+escape(label)+'</b><span>'+escape(reading(p,v))+'</span>'+
    (notes.length ? '<small>'+escape(notes.join('；'))+'</small>' : '')+'</li>'};
}

export function editionChanges(current, previous) {
  const supported = scenarioSignals(current);
  const prior = previous && scenarioSignals(previous);
  const changed = prior && scenarios.filter(([key]) => prior[key] !== supported[key]).length;
  const verdict = !prior ? '首期建立基线，尚无上期可比' : changed ? changed+' 种情景的支持信号发生变化' : '三种情景均未触发改判';
  const judgments = scenarios.map(([key,name,on,off]) => {
    const state = supported[key] ? on : off;
    const before = prior?.[key] ? on : off;
    return '<li><b>'+name+'</b>　'+(!prior ? state : before === state ? '仍为「'+state+'」' : before+' → '+state)+'</li>';
  }).join('');
  const groups = new Map();
  for (const id of new Set([...Object.keys(current.series),...Object.keys(previous?.series ?? {})])) {
    const {kind,html} = classify(current,previous,id);
    if (!groups.has(kind)) groups.set(kind,[]);
    groups.get(kind).push(html);
  }
  const rows = ['有新观察期','首次纳入','恢复观测','同一观察期有修订','观察期回退','本期缺测','沿用上期读数','首期基线'].map(kind => {
    const items = groups.get(kind);
    if (!items) return '';
    const list = '<ul class="edition-indicators">'+items.join('')+'</ul>';
    return '<tr><th scope="row">'+kind+'<small>'+items.length+' 项</small></th><td>'+
      (items.length > 6 ? '<details><summary>查看 '+items.length+' 项指标及观察期</summary>'+list+'</details>' : list)+'</td></tr>';
  }).join('');
  return '<table class="edition-table" id="'+editionAnchor(current.asOf)+'"><caption>'+escape(stamp(current.asOf))+' 编制'+
    (previous ? '<small>与 '+escape(stamp(previous.asOf))+' 对照</small>' : '<small>首份归档</small>')+'</caption>'+
    '<tbody><tr><th scope="row">情景判断</th><td><strong>'+verdict+'</strong><ul class="edition-judgments">'+judgments+'</ul></td></tr>'+
    rows+'</tbody></table>'+(previous ? '<p class="edition-links">'+link('#'+editionAnchor(previous.asOf),'查看上期对照表')+'</p>' : '');
}
