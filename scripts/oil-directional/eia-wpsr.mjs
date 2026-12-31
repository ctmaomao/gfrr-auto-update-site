// EIA WPSR Table 2 is an entire current week. Never take individual replacements.
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';

export const EIA_SERIES = [
  { key: 'crudeStocksExSpr',         id: 'WCESTUS1', unit: 'thousand barrels',         signalGroup: 'inventoryDrawPressure' },
  { key: 'sprStocks',                id: 'WCSSTUS1', unit: 'thousand barrels',         signalGroup: 'sprBufferEffectiveness' },
  { key: 'distillateStocks',         id: 'WDISTUS1', unit: 'thousand barrels',         signalGroup: 'dieselProductStress' },
  { key: 'gasolineStocks',           id: 'WGTSTUS1', unit: 'thousand barrels',         signalGroup: 'dieselProductStress' },
  { key: 'refineryUtilization',      id: 'WPULEUS3', unit: 'percent',                  signalGroup: 'refineryConfirmation' },
  { key: 'refinerCrudeInputs',       id: 'WCRRIUS2', unit: 'thousand barrels per day', signalGroup: 'refineryConfirmation' },
  { key: 'demandGasolineSupplied',   id: 'WGFUPUS2', unit: 'thousand barrels per day', signalGroup: 'demandDestructionRisk' },
  { key: 'demandDistillateSupplied', id: 'WDIUPUS2', unit: 'thousand barrels per day', signalGroup: 'demandDestructionRisk' },
];

export const cacheFile = 'data/eia-weekly-production.json';
const width = 270; // 5 seasonal references, with room for the nearest Friday
const weekMs = 604800000;
const limit = 1_000_000;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const digest = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const day = ms => new Date(ms).toISOString().slice(0,10);
const offset = (date,n) => day(Date.parse(date)+n*weekMs);
const validValue = (v,i) => Number.isFinite(v) && v >= 0 &&
  (EIA_SERIES[i].unit === 'percent' ? v <= 110 : Number.isSafeInteger(v));
const columns = EIA_SERIES.map(c=>c.id);
const header = 'Release_Date,Date,Description,Sourcekey,Frequency,Value,Units,Suppression_Flag';

export function archiveUrl(releaseAt) {
  const date = releaseAt.slice(0,10);
  return 'https://www.eia.gov/petroleum/supply/weekly/archive/'+date.slice(0,4)+'/'+date.replaceAll('-','_')+'/download/psw02.2.csv';
}

// Single-line records only. Reject unclosed quotes and shifted columns.
function fields(line) {
  const items = [];
  let pos=0;
  while (pos<=line.length) {
    let value='';
    if (line[pos]==='"') {
      pos++;
      for (;;) {
        const end=line.indexOf('"',pos);
        if (end<0) throw Error('csv_quote');
        value+=line.slice(pos,end);
        pos=end+1;
        if (line[pos]!=='"') break;
        value+='"';
        pos++;
      }
      if (pos<line.length && line[pos]!==',') throw Error('csv_delimiter');
    } else {
      const end=line.indexOf(',',pos);
      value=line.slice(pos,end<0?line.length:end);
      if (value.includes('"')) throw Error('csv_quote');
      pos=end<0?line.length:end;
    }
    items.push(value);
    if (items.length>8) throw Error('csv_width');
    pos++;
  }
  if (items.length!==8) throw Error('csv_width');
  return items;
}

export function parseWpsr(bytes,{week,releaseAt}) {
  if (!Buffer.isBuffer(bytes) || bytes.length>limit) throw Error('csv_size');
  const [first,...lines]=bytes.toString('utf8').replace(/^\uFEFF/,'').split(/\r?\n/);
  if (first!==header) throw Error('csv_schema');
  const values=new Map();
  for (const line of lines) {
    if (!line) continue;
    const [release,date,,id,freq,raw,unit,flag]=fields(line);
    const i=columns.indexOf(id);
    if (i<0 || freq==='4-Week' || freq==='Change from Prior Week') continue;
    if (freq!=='Weekly' || date!==week || release!==releaseAt.slice(0,10) || values.has(id) ||
        unit!==EIA_SERIES[i].unit || flag!=='' || !/^\d+(?:\.\d+)?$/.test(raw) ||
        !validValue(Number(raw),i)) throw Error('csv_record');
    values.set(id,Number(raw));
  }
  if (values.size!==8) throw Error('csv_incomplete');
  return {values:columns.map(id=>values.get(id)),sha256:hash(bytes)};
}

export async function downloadWpsr(pin,fetchImpl=fetch) {
  const r=await fetchImpl(archiveUrl(pin.releaseAt),{
    signal:AbortSignal.timeout(12000),redirect:'error',
    headers:{'User-Agent':'GFRRBot/1.0 (+https://github.com/ctmaomao/gfrr-auto-update-site/issues)'},
  });
  if (!r.ok) throw Error('http_'+r.status);
  const chunks=[];
  let size=0;
  for await(const chunk of r.body) {
    size+=chunk.length;
    if (size>limit) throw Error('csv_size');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// The collector is outside the main-writer queue. Discard its packet if the
// published Friday changed while it waited. Same-week bytes still require full validation.
export function currentReport(packet,pin) {
  if (!packet || !pin || !packet.startsWith(pin.week+'.')) return '';
  return packet.slice(11);
}

export function unpackWpsr(encoded) {
  if (!encoded || encoded.length>60000 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(encoded)) throw Error('invalid_input');
  const compressed=Buffer.from(encoded,'base64');
  if (compressed.toString('base64')!==encoded) throw Error('invalid_input');
  return gunzipSync(compressed,{maxOutputLength:limit});
}

function seal(week,rows,origin) {
  const body={version:1,week,columns,rows,origin};
  return {...body,sha256:hash(JSON.stringify(body))};
}

export function verifyHistory(cache) {
  const {version,week,columns:ids,rows,origin,sha256}=cache;
  if (version!==1 || typeof week!=='string' || day(Date.parse(week))!==week || new Date(week).getUTCDay()!==5 ||
      JSON.stringify(ids)!==JSON.stringify(columns) || !Array.isArray(rows) || rows.length!==width ||
      rows.some((row,i)=>!Array.isArray(row) || row.length!==9 || row[0]!==offset(week,i-width+1) ||
        !row.slice(1).every(validValue)) || !['API','DNav','WPSR'].includes(origin?.kind) ||
      (origin.kind==='WPSR' && (!digest(origin.file) || !digest(origin.previous))) ||
      (origin.kind==='DNav' && !(origin.pages?.length===8 && origin.pages.every(digest))) ||
      seal(week,rows,origin).sha256!==sha256) throw Error('invalid_history');
  return cache;
}

// Bootstrap or roll the bounded window only from one complete, dated cohort.
export function projectHistory(seriesById,week,origin) {
  const tables=columns.map(id=>{
    const series=seriesById[id]?.series;
    if (!seriesById[id]?.ok || series?.at(-1)?.period!==week || series.length<width) throw Error('short_history');
    return series.slice(-width);
  });
  const rows=Array.from({length:width},(_,i)=>{
    const period=offset(week,i-width+1);
    return [period,...tables.map(a=>{
      if (a[i].period!==period) throw Error('history_gap');
      return a[i].value;
    })];
  });
  return verifyHistory(seal(week,rows,origin));
}

export function validWpsrSource(ingestion,pin) {
  return ingestion?.mode==='A-wpsr' && ingestion.provider==='EIA WPSR Table 2' &&
    ingestion.route===archiveUrl(pin.releaseAt) && ingestion.scheduledReleaseAt===pin.releaseAt &&
    ingestion.asOfDate===pin.week && ['archive','independent'].includes(ingestion.channel) &&
    digest(ingestion.sha256) && digest(ingestion.historySha256);
}

export function fromWpsr(bytes,pin,cache,checked,channel,vetoRows={}) {
  const {week,releaseAt}=pin;
  const {values,sha256}=parseWpsr(bytes,pin);
  verifyHistory(cache);
  const same=cache.week===week;
  if (!same && cache.week!==offset(week,-1)) throw Error('history_gap');
  const rows=[...cache.rows.slice(same?0:1,same?-1:undefined),[week,...values]];
  const seriesById={};
  for (const [i,id] of columns.entries()) {
    const series=rows.map(row=>({period:row[0],value:row[i+1]}));
    const lookup=new Map(series.map(r=>[r.period,r.value]));
    if ((same && cache.rows.at(-1)[i+1]!==values[i]) ||
        [...(checked[id]?.series??[]),...(vetoRows[id]??[])].some(r=>r.period>week || (lookup.has(r.period) && lookup.get(r.period)!==r.value))) {
      throw Error('csv_conflict');
    }
    seriesById[id]={ok:true,series,wpsrSha256:sha256,wpsrUrl:archiveUrl(releaseAt)};
  }
  return {seriesById,ingestion:{mode:'A-wpsr',provider:'EIA WPSR Table 2',route:archiveUrl(releaseAt),
    asOfDate:week,scheduledReleaseAt:releaseAt,sha256,channel,historySha256:cache.sha256}};
}

export function updatedHistory(selected,pin,prior) {
  if (!pin || !columns.every(id=>selected.seriesById[id]?.ok &&
      selected.seriesById[id].series.at(-1)?.period===pin.week)) return null;
  const origin=selected.ingestion ? {kind:'WPSR',file:selected.ingestion.sha256,previous:selected.ingestion.historySha256}
    : selected.fallback ? {kind:'DNav',pages:columns.map(id=>selected.seriesById[id].dnavSha256)} : {kind:'API'};
  const next=projectHistory(selected.seriesById,pin.week,origin);
  if (prior) {
    verifyHistory(prior);
    if (prior.week>pin.week) throw Error('future_cache');
    if (prior.week===pin.week && JSON.stringify(next.rows)===JSON.stringify(prior.rows)) return null;
  }
  return next;
}
