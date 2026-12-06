import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { catalog } from './catalog.mjs';
import { days, expires, formatPeriod, qualifies, tail } from './periods.mjs';
import { commonPeriods, escape, link, inventoryReading, layerFigures, perez } from './figures.mjs';
import { directions, num } from './rules.mjs';

const asset = path => path + '?v=' + createHash('sha256').update(readFileSync(new URL('../../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n')).digest('hex').slice(0, 10);
const paras = (...parts) => parts.map(text => '<p>' + escape(text) + '</p>').join('');

function status(id, series, asOf) {
  const [p] = tail(series);
  if (!p) return '<span>缺少观察</span>';
  const deadline = expires(id, p);
  const fresh = qualifies(id, series, asOf);
  const label = !fresh ? '历史观察 · 超出时效' : series.status === 'cached' ? '本次未取到新值 · 沿用上次' : '在观察窗口内';
  return '<span data-expires="' + deadline + '">' + label + '</span>';
}

function ledger(id, series, asOf) {
  const s = catalog[id], [p, v] = tail(series);
  const info = series ?? {};
  const sources = [link(info.url || s.url, s.source), info.releaseUrl && link(info.releaseUrl, '本期原文'),
    ...(info.links || []).map((url, i) => link(url, '原始财务数据 ' + (i + 1)))].filter(Boolean);
  return '<article><h4>' + s.region + ' · ' + s.name + '</h4><p>' + (p ? num(v) + ' ' + s.unit : '数据待确认') + ' · ' +
    formatPeriod(p) + ' · ' + status(id, info, asOf) + '</p><p>发布日期 ' + (info.published || '未提供') +
    (info.sourceUpdated ? ' · 源表更新 ' + info.sourceUpdated : '') + ' · 最近成功取得 ' + (info.fetchedAt?.slice(0, 10) || '尚无') +
    '</p><p>' + sources.join(' · ') + (info.sourceName ? '（' + escape(info.sourceName) + '）' : '') + '</p></article>';
}

function layerDetail(layer, report) {
  const head = '<h2>' + layer.name + '</h2><div class="cycle-period">' + layer.span + ' · ' + layer.scope + '</div>';
  const text = '<h3>' + layer.phase + '</h3>' + paras(layer.basis) + '<h3>反向证据与局限</h3>' + paras(layer.contrary);
  const extra = layer.id === 'housing' ? ['advancedPrice','emergingPrice'] : layer.id === 'inventory' ? ['manufacturingOutput'] : [];
  const ids = [...layer.ids, ...extra.filter(id => Object.hasOwn(report.series,id))];
  return '<section class="cycle-section" id="' + layer.id + '">' + head + '<p class="layer-verdict">' + escape(layer.phase) + '</p>'+layerFigures(report,layer)+
    '<details class="explain"><summary>判断依据、相反证据与改判条件</summary>'+text+'<p><strong>判断把握</strong>　'+escape(layer.confidence)+'</p><p><strong>何时改判</strong>　'+escape(layer.revise)+'</p></details>'+
    '<details><summary>核对 '+ids.length+' 项指标、日期与来源</summary><div class="cycle-ledger">'+ids.map(id=>ledger(id,report.series[id],report.asOf)).join('')+'</div></details></section>';
}

const gaps = { 'long-wave':'研究估计欧盟采用企业人均营收提高约 4.1%', housing:'等待成交与开工同向', capacity:'等待行业投资形成同向证据' };
function phaseStrip(layer) {
  const outline='<path class="wave" d="M3 25C17 25 21 5 35 5S52 27 66 27S83 7 97 7"/>';
  const segments=['M3 25C17 25 21 5 35 5','M35 5C43 5 47 15 52 20','M52 20C57 27 61 29 66 27','M66 27C79 27 83 7 97 7'];
  const stocks={'主动补库迹象':0,'被动补库，有积压迹象':1,'主动去库迹象':2,'被动去库，销售吸收库存':3};
  const segment=layer.id==='inventory'?stocks[layer.phase]:undefined;
  const marker=Number.isInteger(segment)?'<path class="phase-active" d="'+segments[segment]+'"/>':'';
  return '<svg class="phase-strip" viewBox="0 0 100 32" aria-hidden="true">'+outline+marker+'</svg>';
}
function card(l, report) {
  const lead=l.lead, arrow={up:'↑',down:'↓',mixed:'↑↓',flat:'→',pending:'…'}[l.dir];
  const scopes={'long-wave':'欧美样本',housing:'全球及四地',capacity:'美国设备投资',inventory:'美国企业'};
  const pendingLabels = { 'long-wave': '长波方向待确认', inventory: '存货动机待确认' };
  const dirLabel = l.dir === 'pending' ? pendingLabels[l.id] ?? directions.pending : directions[l.dir];
  let support = l.dir === 'pending' ? gaps[l.id] : l.phase;
  if (l.id === 'inventory' && l.dir === 'pending') support = inventoryReading(report, lead.period);
  if (l.id === 'housing' && l.dir === 'mixed') {
    const quarter = commonPeriods(report, ['hkPrice', 'nzPrice']).at(-1);
    const change = id => report.series[id]?.points.find(([p]) => p === quarter)?.[1];
    const hk = change('hkPrice'), nz = change('nzPrice');
    if (hk * nz < 0) support = '同季香港' + (hk > 0 ? '涨' : '跌') + '、新西兰' + (nz > 0 ? '涨' : '跌');
  }
  return '<a class="cycle-card phase-row" href="#'+l.id+'"><span class="phase-name"><strong>'+l.name+'</strong><small>'+l.span+'</small></span>'+
    phaseStrip(l)+'<span class="phase-dir"><b>'+arrow+' '+dirLabel+'</b><small>'+scopes[l.id]+'</small></span>'+
    '<span class="phase-evidence"><span>'+escape(support)+'</span><small>'+escape(lead.label)+' <b class="cycle-value">'+escape(lead.value)+'</b> · '+formatPeriod(lead.period)+(report.series[lead.id]?.status==='cached'?' · 沿用':'')+'</small></span></a>';
}

export function render(report, editions) {
  const { layers, headline, alignment, alignmentText } = report.assessment;
  const day = report.asOf.slice(0, 10);
  const used = Object.keys(catalog).filter(id => qualifies(id, report.series[id], day));
  const reviewBy = [new Date(Date.parse(day) + 10 * days).toISOString().slice(0, 10), ...used.map(id => expires(id, tail(report.series[id])[0]))].sort()[0];
  const warning = Object.keys(catalog).filter(id => report.series[id]?.status !== 'ok' || !qualifies(id, report.series[id], day)).length;
  const nav = [['weekly-reports.html', '每周周报'], ['index.html?view=radar', '全球雷达'], ['bubble-watch.html', 'AI泡沫'], ['oil-market.html', '油市观察'], ['four-cycles.html', '四周期嵌套观察']];
  const scales = [[1, '康波'], [3, '房地产'], [6, '产能'], [18, '库存']].map(([n, label]) => '<div class="lane"><span>' + label + ' × ' + n +
    '</span><span aria-hidden="true" class="segments">' + '<i></i>'.repeat(n) + '</span></div>').join('');
  const conditions = [layers[3], layers[1], layers[0]].map(l => '<li><strong>' + link('#' + l.id, l.name) + '</strong>　' + escape(l.revise) + '</li>').join('');
  const history = [...editions].reverse().map(e => '<li><strong>' + escape(e.asOf.slice(0, 16).replace('T',' ')+' UTC') + '</strong>　' + escape(e.headline) +
    '<br><small>' + escape(e.phases.join(' · ')) + '</small>　' + link('data/four-cycles/' + e.file, '核对当期结论和全部观测') + '</li>').join('');
  return '<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>四周期嵌套观察｜全球金融风险雷达</title><link rel="stylesheet" href="' + asset('assets/styles.css') + '"><link rel="stylesheet" href="' + asset('assets/four-cycles.css') +
    '"><script defer src="' + asset('scripts/four-cycles-age.js') + '"></script></head><body class="cycles-page">\n' +
    '<nav class="page-bookmarks" aria-label="站内页面切换">' + nav.map(([url, label]) => '<a class="pbm' + (url === 'four-cycles.html' ? ' pbm-active' : '') + '" href="' + url + '"' + (url === 'four-cycles.html' ? ' aria-current="page"' : '') + '>' + label + '</a>').join('') +
    '</nav><main class="container" data-review-by="' + reviewBy + '"><header class="masthead"><div class="cycle-edition">宏观研究 · <span id="edition-label">本期判读</span>　<time>' +
    day + '</time></div><h1 class="title">四周期嵌套观察</h1><p class="cycle-lead">' + escape(headline) + '</p>' +
    '<p class="cycle-watch">下次核对 <a href="#conditions">销售能否消化库存、成交能否带动开工、技术投入能否扩散</a>。</p>' +
    '<p class="cycle-warning" id="edition-age" hidden>本页为历史判读，已过复核日期 ' + reviewBy + '。各层结论按本期所列观察期阅读。</p>' +
    (warning ? '<p class="cycle-warning">本期有 ' + warning + ' 项沿用、超龄或缺测，详见每层来源记录。</p>' : '') + '</header>\n' +
    '<section id="comparison" class="phase-map"><h2>四周期定位图</h2><div class="cycle-cards">'+layers.map(l=>card(l,report)).join('')+'</div><p class="map-reading"><strong>'+escape(alignment)+'</strong>　'+escape(alignmentText)+'</p><small>轮廓为阶段示意。箭头表示观测方向，实线加粗仅用于规则已确认的阶段。</small></section>'+
    '<nav class="cycle-jumps" aria-label="专题章节">'+[['#housing','房价涨跌'],['#inventory','库存与销售'],['#capacity','行业投资'],['#long-wave','技术扩散'],['#conditions','改判条件'],['#method','读图方法'],['#history','往期']].map(([url,title])=>link(url,title)).join('')+'</nav>\n'+
    '<section class="cycle-section" id="conditions"><h2>什么会改变当前判断</h2><ul class="cycle-conditions">' + conditions + '</ul></section>\n' +
    [layers[1],layers[3],layers[2],layers[0]].map(l => layerDetail(l, report)).join('\n') +
    '\n<section class="cycle-section" id="method"><h2>怎样读周期</h2><div class="cycle-grid"><div><h3>不同速度的四类变化</h3>' +
    '<p>借鉴周金涛《涛动周期论》和熊彼特的周期嵌套思路。技术普及通常跨数十年，住房建设、设备更替和企业备货依次更快。同一时间，企业可以扩建数据中心，也可以减少积货。</p>' +
    '<figure><figcaption>时间尺度 · 概念示意</figcaption><div class="cycle-lanes">' + scales + '</div></figure><p>一轮康波约含三轮房地产、六轮产能、十八轮库存周期。各段仅用于比较尺度；转折由实际观测定位，年份和长度可变。</p></div>' +
    '<div>'+perez()+'<h3>与金融风险栏目怎样配合</h3><p>本页判断实体经济阶段。' + link('bubble-watch.html', 'AI 泡沫专题') + '跟踪金融脆弱性累积，' +
    link('index.html?view=radar#homepage-today-judgment', '全球雷达的 OFR 金融压力指数') + '观察压力在市场上的表现。企业可以继续投资，同时融资变得脆弱，市场压力也可能稍后才出现。</p>' +
    '<p>仅供参考,不参与平台的风险打分与决策。库存的方向指需求带动的阶段，各层保留原频率和地区范围。</p><p>公开数据按来源频率发布，本站每周核对。日期分别列出观察期、可核实的发布日期和最近成功取得时间。BIS 数据中文说明为本站翻译。' +
    link('https://data.bis.org/help/legal', 'BIS 使用说明') + '</p></div></div></section>\n' +
    '<section class="cycle-section" id="history"><h2>往期为什么这样判断</h2><p>历史曲线使用编制当日可取得的修订序列。每期固定保存当时取得的数据和规则版本，之后的修订在新一期体现。首版之前缺少逐次发布快照，无法据此计算历史命中率。</p>' +
    '<ol class="cycle-history">' + history + '</ol></section></main></body></html>\n';
}
