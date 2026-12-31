// Read only versioned production snapshots. Never use a manual artifact, a working
// copy of the JSON, an unmerged side branch or a retained copy as an original.
import { execFileSync } from 'node:child_process';
import { validWpsrSource } from './eia-wpsr.mjs';
import { finalizeBias } from './odp-classifier.mjs';
import { publishedEiaWindow } from './eia-weekly-fallback.mjs';

const file = 'data/oil-directional-pressure.json';
const day = 86_400_000;
const physicalBiases = new Set(['strong_bullish','moderate_bullish','neutral_range','bearish','product_crisis']);
const groups = ['inventoryDrawPressure','dieselProductStress','refineryConfirmation','sprBufferEffectiveness','demandDestructionRisk'];

function git(...args) {
  return execFileSync('git',args,{encoding:'utf8',timeout:3000,maxBuffer:512*1024,stdio:['ignore','pipe','pipe']});
}

export function* committedWeeklySnapshots() {
  const log = git('log','--first-parent','-32','--format=%H%x09%s','HEAD','--',file);
  for (const line of log.trim().split('\n')) {
    const [commit,subject] = line.split('\t');
    if (!/^[a-f0-9]{40}$/.test(commit) || subject !== 'chore: refresh oil directional pressure') continue;
    yield {commit, data:JSON.parse(git('show',commit+':'+file))};
  }
}

function validOriginal(data, configs, window, now) {
  const {week,releaseAt} = window;
  const {ingestion,interpretation,signals,builtAt} = data;
  const built = Date.parse(builtAt);
  if (data.schemaVersion !== 'odp-1' || data.module !== 'oil-directional-pressure' ||
      !Number.isFinite(built) || new Date(built).toISOString() !== builtAt ||
      built < Date.parse(releaseAt) || built > now || ingestion?.weeklyRefresh ||
      interpretation?.dataSufficiency !== 'full' || !physicalBiases.has(interpretation.physicalBias) ||
      !data.finalBias || data.finalBias === 'insufficient_data' || data.finalBias !== interpretation.finalBias ||
      signals?.futuresCurveConfirmation !== 'not_used_in_backtest' ||
      !groups.every(key=>signals[key] && typeof signals[key] === 'object' && !Array.isArray(signals[key]))) return false;

  const {priceContext,inventoryDrawPressure:inv,sprBufferEffectiveness:spr,demandDestructionRisk:demand} = signals;
  if (!priceContext || !Number.isFinite(signals.refineryConfirmation.utilAvg4w) ||
      !Number.isFinite(demand.suppliedAvg4w) || !Number.isFinite(demand.suppliedAvg13w) ||
      inv.change4w !== data.evidence?.crudeStocksExSpr?.change4w || spr.sprChange4w !== data.evidence?.sprStocks?.change4w ||
      finalizeBias({bias:interpretation.physicalBias,signals},{
        changePct4w:priceContext.brentChangePct4w,curveSlopeRegime:priceContext.curveSlopeRegime,
      }).finalBias !== data.finalBias) return false;

  const dnav = ingestion?.mode === 'A-fallback';
  const csv = ingestion?.mode === 'A-wpsr';
  if (csv ? !validWpsrSource(ingestion,window) : dnav ? ingestion.provider !== 'EIA DNav' || ingestion.route !== '/dnav/pet/hist/LeafHandler.ashx' ||
      ingestion.asOfDate !== week || ingestion.scheduledReleaseAt !== releaseAt
    : ingestion?.mode !== 'A' || ingestion.provider !== 'EIA API v2' || ingestion.route !== '/v2/seriesid/PET.<id>.W') return false;

  return configs.length === 8 && configs.every(({key,id,unit,signalGroup})=>{
    const e = data.evidence?.[key], s = data.seasonality?.[key];
    return e?.asOfDate === week && e.frequency === 'weekly' && e.unit === unit && e.signalGroup === signalGroup &&
      e.sourceStatus === 'live' && e.maxAgeDays === 16 && e.directionalRole === 'core_physical_anchor' &&
      e.ageDays === Math.ceil((built-Date.parse(week))/day*1000)/1000 &&
      e.source === (csv ? 'EIA:wpsr:' : dnav ? 'EIA:dnav:' : 'EIA:api-v2:seriesid:')+'PET.'+id+'.W' &&
      (csv ? e.sourceUrl === ingestion.route && e.sourceSha256 === ingestion.sha256 && e.historyWeeks === 270
        : e.sourceUrl === 'https://www.eia.gov/dnav/pet/hist/LeafHandler.ashx?n=PET&s='+id+'&f=W') &&
      (!dnav || /^[a-f0-9]{64}$/.test(e.sourceSha256 ?? '')) &&
      Number.isInteger(e.historyWeeks) && e.historyWeeks >= 14 &&
      [e.value,e.change1w,e.change4w,e.change13w].every(Number.isFinite) &&
      s?.sampleYears === 5 && [s.fiveYrSameWeekMean,s.fiveYrSameWeekMin,s.fiveYrSameWeekMax].every(Number.isFinite);
  });
}

// Published evidence contains the observation and three changes, not a raw time
// series. Compare every recoverable point without inventing the missing history.
function publishedPoints(e) {
  const points = new Map([[e.asOfDate,e.value]]);
  for (const n of [1,4,13]) {
    if (!Number.isFinite(e['change'+n+'w'])) continue;
    const period = new Date(Date.parse(e.asOfDate)-7*n*day).toISOString().slice(0,10);
    points.set(period,e.value-e['change'+n+'w']);
  }
  return points;
}

function consistent(e, rows) {
  const points = publishedPoints(e);
  return rows.every(({period,value})=>period <= e.asOfDate && Number.isFinite(value) &&
    (!points.has(period) || Math.abs(points.get(period)-value) < 1e-7));
}

export function weeklyRetention(configs, selected, now, history = committedWeeklySnapshots) {
  const window = publishedEiaWindow(now);
  if (!window) return null;
  const {week,releaseAt,validUntil} = window;
  const {seriesById, rejection, checked} = selected;
  const latest = id=>seriesById[id]?.series?.at(-1)?.period;
  const alignedCount = configs.filter(({id})=>latest(id) === week).length;
  if (alignedCount === 8) return null;
  const failed = {status:'failed',targetWeek:week,attemptedAt:new Date(now).toISOString(),alignedCount,
    reason:rejection?.startsWith('http_403 ') ? 'access_denied' : 'incomplete'};
  const refuse = reason=>({metadata:{...failed,reason}});
  if (configs.some(({id})=>latest(id)>week) || selected.conflict || rejection?.startsWith('overlap_conflict ')) {
    return refuse('conflict');
  }

  try {
    const intervening = [];
    for (const {commit,data} of history()) {
      if (Date.parse(data.builtAt) < Date.parse(releaseAt)) break;
      if (Date.parse(data.builtAt)>now) return refuse('invalid_snapshot');
      if (data.ingestion?.weeklyRefresh?.reason === 'conflict') return refuse('conflict');
      if (data.ingestion?.weeklyRefresh?.status === 'retained') continue;
      if (data.finalBias === 'insufficient_data') {
        intervening.push(data.evidence);
        continue;
      }
      if (!/^[a-f0-9]{40}$/.test(commit) || !validOriginal(data,configs,window,now)) return refuse('invalid_snapshot');
      const evidence = {}, seasonality = {};
      for (const {id,key} of configs) {
        const e = data.evidence[key];
        const observations = (checked?.[id] ?? seriesById[id])?.series ?? [];
        if (!consistent(e,observations) || !consistent(e,selected.vetoRows?.[id] ?? []) || intervening.some(previous=>{
          const row = previous?.[key];
          return row?.asOfDate && !consistent(e,Array.from(publishedPoints(row),([period,value])=>({period,value})));
        })) return refuse('conflict');
        evidence[key] = {...e,ageDays:Math.ceil((now-Date.parse(week))/day*1000)/1000};
        seasonality[key] = data.seasonality[key];
      }
      // Only the weekly inputs and their physical classification travel together.
      // Today's prices, divergence, global background and final bias are built anew.
      const signals = Object.fromEntries([...groups,'futuresCurveConfirmation'].map(key=>[key,data.signals[key]]));
      return {
        metadata:{...failed,status:'retained',snapshotBuiltAt:data.builtAt,snapshotCommit:commit,validUntil},
        ingestion:data.ingestion, evidence, seasonality,
        physical:{period:week,bias:data.interpretation.physicalBias,signals},
      };
    }
  } catch {
    return refuse('history_unavailable');
  }
  return refuse('no_same_week_snapshot');
}
