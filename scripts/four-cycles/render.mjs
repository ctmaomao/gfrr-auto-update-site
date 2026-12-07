import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { catalog } from './catalog.mjs';
import { days, expires, formatPeriod, qualifies, tail } from './periods.mjs';
import { cardEvidence, escape, link, inventoryReading, inventoryTransition, investmentBreadth, layerFigures, perez, readerTitle } from './figures.mjs';
import { directions, num, technologyEvidenceAt } from './rules.mjs';
import { nestingFigure } from './nesting.mjs';
import { scenarioFigure } from './scenarios.mjs';
import { watchlist } from './watchlist.mjs';
import { editionAnchor } from './edition-changes.mjs';
import { phaseCurve } from './phase-curve.mjs';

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
  const transition = layer.id === 'inventory' && inventoryTransition(report,layer);
  const text = '<h3>' + escape(transition || layer.phase) + '</h3>' + paras(layer.basis) + '<h3>反向证据与局限</h3>' + paras(layer.contrary);
  const extra = layer.id === 'housing' ? ['advancedPrice','emergingPrice'] : layer.id === 'inventory' ? ['manufacturingOutput'] : [];
  const ids = [...layer.ids, ...extra.filter(id => Object.hasOwn(report.series,id))];
  return '<section class="cycle-section" id="' + layer.id + '">' + head + '<p class="layer-verdict">' + escape(readerTitle(report, layer)) + '</p>'+layerFigures(report,layer)+
    '<details class="explain"><summary>判断依据、相反证据与改判条件</summary>'+text+'<p><strong>判断把握</strong>　'+escape(layer.confidence)+'</p><p><strong>何时改判</strong>　'+escape(layer.revise)+'</p></details>'+
    '<details><summary>核对 '+ids.length+' 项指标、日期与来源</summary><div class="cycle-ledger">'+ids.map(id=>ledger(id,report.series[id],report.asOf)).join('')+'</div></details></section>';
}

const gaps = { 'long-wave':'研究估计，采用 AI 的欧盟企业人均营收提高约 4.1%', housing:'等待成交与开工同向', capacity:'等待行业投资形成同向证据' };
function card(l, report) {
  const lead=l.lead, arrow={up:'↑ ',down:'↓ ',mixed:'↑↓ ',flat:'→ ',pending:''}[l.dir];
  const scopes={'long-wave':'欧美样本',housing:'全球及四地',capacity:'美国设备投资',inventory:'美国企业'};
  const pendingLabels = { 'long-wave': '长波方向待确认', inventory: '存货动机待确认' };
  let dirLabel = l.dir === 'pending' ? pendingLabels[l.id] ?? directions.pending : directions[l.dir];
  let title = readerTitle(report,l);
  let support = l.dir === 'pending' ? gaps[l.id] : '';
  if (l.id === 'inventory' && l.dir === 'pending') {
    support = inventoryReading(report, lead.period);
    const transition = inventoryTransition(report,l);
    if (transition) {
      title = transition;
      dirLabel = '两月动因不同，持续性待确认';
    }
  }
  if (l.id === 'long-wave' && l.dir === 'pending') {
    const {adoption,investment} = technologyEvidenceAt(report);
    if (adoption?.rising.length === 2 && investment && investment.rising.length < 4) {
      title = 'AI 应用扩散，行业投资尚未全面跟进';
      dirLabel = '扩散期 · 长期盈利持续性待确认';
      support = investmentBreadth(investment);
    }
  }
  if (l.id === 'housing' || l.id === 'capacity') support = cardEvidence(report,l) || support;
  return '<a class="cycle-card phase-row" href="#'+l.id+'"><span class="phase-name"><strong>'+l.name+'</strong><small>'+l.span+'</small></span>'+
    phaseCurve(report,l)+
    '<span class="phase-dir"><b>'+escape(title)+'</b><small>'+scopes[l.id]+' · '+arrow+dirLabel+'</small></span>'+
    '<span class="phase-evidence">'+(support?'<span>'+escape(support)+'</span>':'')+'<small>'+escape(lead.label)+' <b class="cycle-value">'+escape(lead.value)+'</b> · '+formatPeriod(lead.period)+(report.series[lead.id]?.status==='cached'?' · 沿用':'')+'</small></span></a>';
}

export function render(report, editions) {
  const { layers, alignment, alignmentText } = report.assessment;
  const usPrice = report.series.usPrice;
  const housingDown = qualifies('usPrice', usPrice, report.asOf) && tail(usPrice)[1] < 0;
  const overview = housingDown && layers[2].dir === 'up' ? '美国实际房价下跌，企业设备投资仍在扩张' : alignment + '。' + alignmentText.split('。')[0];
  const day = report.asOf.slice(0, 10);
  const used = Object.keys(catalog).filter(id => qualifies(id, report.series[id], day));
  const reviewBy = [new Date(Date.parse(day) + 10 * days).toISOString().slice(0, 10), ...used.map(id => expires(id, tail(report.series[id])[0]))].sort()[0];
  const warning = Object.keys(catalog).filter(id => report.series[id]?.status !== 'ok' || !qualifies(id, report.series[id], day)).length;
  const nav = [['weekly-reports.html', '每周周报'], ['index.html?view=radar', '全球雷达'], ['bubble-watch.html', 'AI泡沫'], ['oil-market.html', '油市观察'], ['four-cycles.html', '四周期嵌套观察']];
  const conditions = layers.map(l => '<li><strong>' + link('#' + l.id, l.name) + '</strong>　' + escape(l.revise) + '</li>').join('');
  const current = editions.at(-1);
  const history = [...editions].reverse().map(e => '<li><strong>' + escape(e.asOf.slice(0, 16).replace('T',' ')+' UTC') + '</strong>　' + escape(e.headline) +
    '<br><small>' + escape(e.phases.join(' · ')) + '</small>　' + link('data/four-cycles/' + e.file, '核对当期结论和全部观测') +
    (e === current ? ' · '+link('#'+editionAnchor(e.asOf),'查看本期对照表') : e.changes) + '</li>').join('');
  return '<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>四周期嵌套观察｜全球金融风险雷达</title><link rel="stylesheet" href="' + asset('assets/styles.css') + '"><link rel="stylesheet" href="' + asset('assets/four-cycles.css') +
    '"><script defer src="' + asset('scripts/four-cycles-age.js') + '"></script></head><body class="cycles-page">\n' +
    '<nav class="page-bookmarks" aria-label="站内页面切换">' + nav.map(([url, label]) => '<a class="pbm' + (url === 'four-cycles.html' ? ' pbm-active' : '') + '" href="' + url + '"' + (url === 'four-cycles.html' ? ' aria-current="page"' : '') + '>' + label + '</a>').join('') +
    '</nav><main class="container" data-review-by="' + reviewBy + '"><header class="masthead"><div class="cycle-edition">宏观研究 · <span id="edition-label">本期判读</span>　<time>' +
    day + '</time></div><h1 class="title">四周期嵌套观察</h1><p class="cycle-lead">' + escape(overview) + '</p>' +
    '<p class="cycle-watch">技术从试用到普及要多年，住房建设和设备投资各有节奏，企业却能随每月销量调整备货。</p>' +
    '<p class="cycle-warning" id="edition-age" hidden>本页为历史判读，已过复核日期 ' + reviewBy + '。各层结论按本期所列观察期阅读。</p>' +
    (warning ? '<p class="cycle-warning">本期有 ' + warning + ' 项沿用、超龄或缺测，详见每层来源记录。</p>' : '') + '</header>\n' +
    '<section id="comparison" class="phase-map"><h2>四个周期现在各在哪？</h2><p class="phase-legend">'+day.slice(0,4)+' 年 '+Number(day.slice(5,7))+' 月　● 本期阶段　○ 局部或单月线索</p>'+
    '<details class="phase-key"><summary>读图说明与指标</summary><p>曲线示意阶段顺序，点位标出本期证据支持的区域。横向距离不代表持续时间，曲线高低不代表实测数值。每行可点开核对。</p></details>'+
    '<div class="cycle-cards">'+layers.map(l=>card(l,report)).join('')+'</div></section>'+
    '<nav class="cycle-jumps" aria-label="专题章节">'+[['#nesting','嵌套与共振'],['#scenarios','十年三种情景'],['#next-watch','下一期看什么'],...(current ? [['#edition-changes','比上期变了什么']] : []),['#long-wave','技术扩散'],['#housing','房价涨跌'],['#capacity','行业投资'],['#inventory','库存与销售'],['#conditions','改判条件'],['#method','读图方法'],['#history','往期']].map(([url,title])=>link(url,title)).join('')+'</nav>\n'+
    nestingFigure(report) +
    scenarioFigure(report) + watchlist(report, Boolean(current)) +
    (current ? '<section id="edition-changes" class="cycle-section"><h2>比上期变了什么？</h2><p>按两次归档的观察期和数值逐项对照。首次纳入表示专题增加了指标；来源重新取到相同读数，仍算沿用。三种情景按同一套条件和各期当时的证据比较。</p>'+
      current.changes+'<p class="edition-links">'+link('#history','查看历期判断和归档')+' · '+link('#next-watch','回到下一期观察表')+'</p></section>' : '') +
    layers.map(l => layerDetail(l, report)).join('\n') +
    '<section class="cycle-section" id="conditions"><h2>什么会改变当前判断</h2><ul class="cycle-conditions">' + conditions + '</ul></section>\n' +
    '\n<section class="cycle-section" id="method"><h2>怎样读周期</h2><div class="cycle-grid"><div><h3>不同速度的四类变化</h3>' +
    '<p>借鉴周金涛《涛动周期论》和熊彼特的周期嵌套思路。技术普及通常跨数十年，住房建设、设备更替和企业备货依次更快。同一时间，企业可以扩建数据中心，也可以减少积货。</p>' +
    '<p>'+link('#nesting','对照四种时间尺度与本期转向信号')+'。</p></div>' +
    '<div>'+perez()+'<h3>与金融风险栏目怎样配合</h3><p>本页判断实体经济阶段。' + link('bubble-watch.html', 'AI 泡沫专题') + '跟踪金融脆弱性累积，' +
    link('index.html?view=radar#homepage-today-judgment', '全球雷达的 OFR 金融压力指数') + '观察压力在市场上的表现。企业可以继续投资，同时融资变得脆弱，市场压力也可能稍后才出现。</p>' +
    '<p>仅供参考,不参与平台的风险打分与决策。库存的方向指需求带动的阶段，各层保留原频率和地区范围。</p><p>公开数据按来源频率发布，本站每周核对。日期分别列出观察期、可核实的发布日期和最近成功取得时间。BIS 数据中文说明为本站翻译。' +
    link('https://data.bis.org/help/legal', 'BIS 使用说明') + '</p></div></div></section>\n' +
    '<section class="cycle-section" id="history"><h2>往期为什么这样判断</h2><p>历史曲线使用编制当日可取得的修订序列。每期固定保存当时取得的数据和规则版本，之后的修订在新一期体现。首版之前缺少逐次发布快照，无法据此计算历史命中率。</p>' +
    '<ol class="cycle-history">' + history + '</ol></section></main></body></html>\n';
}
