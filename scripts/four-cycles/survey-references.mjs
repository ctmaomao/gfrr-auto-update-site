import { readFile } from 'node:fs/promises';
const directory = 'https://www.pmi.spglobal.com/Public/Release/PressReleases';
const months = 'january february march april may june july august september october november december'.split(' ');

// The publisher's directory dates a release, not necessarily its survey month.
// The verified release is retained if the publisher declines an automatic directory request.
const catalogReceipt = { url:'https://www.pmi.spglobal.com/Public/Home/PressRelease/8f9c743355c14dccac1939d557c4d834', published:'2026-12-01', period:null, checkedAt:'2026-12-04', cached:true };
export function globalManufacturingReference(html) {
  for(const item of html.split(/class="listItem"/i)) {
    if(!/class="releaseTitle">J\.?P\.?\s*Morgan Global Manufacturing PMI<\/span>/i.test(item)) continue;
    const href=item.match(/https:\/\/www\.pmi\.spglobal\.com\/Public\/Home\/PressRelease\/([a-f0-9]{32})/i);
    const d=item.replaceAll('&nbsp;',' ').match(/class="releaseDate">([A-Za-z]+) (\d{1,2}) (\d{4})/);
    const month=d&&months.indexOf(d[1].toLowerCase());
    if(href&&d&&month>=0)return {url:href[0],published:d[3]+'-'+String(month+1).padStart(2,'0')+'-'+d[2].padStart(2,'0'),period:null};
  }
  return null;
}
export function usManufacturingReference(consumer) {
  const info=consumer?.diagnostics?.pmi, n=months.indexOf(info?.reportMonthLabel?.toLowerCase());
  if(consumer?.sourceStatus?.pmi!=='live'||n<0||!info?.parsedAt||info.reportUrl!=='https://www.ismworld.org/supply-management-news-and-reports/reports/ism-pmi-reports/pmi/'+months[n]+'/')return null;
  const retrieved=new Date(info.parsedAt);
  if(!Number.isFinite(+retrieved))return null;
  // ISM publishes a completed survey month. Only accept its last completed calendar month.
  const previous=new Date(Date.UTC(retrieved.getUTCFullYear(),retrieved.getUTCMonth()-1,1));
  return {url:info.reportUrl,period:previous.getUTCMonth()===n?previous.toISOString().slice(0,7):null, published:null};
}
export async function surveyReferences(previous,asOf) {
  const fallback=(id)=>previous?.[id]?{...previous[id],cached:true}:id==='global' && catalogReceipt.checkedAt<=asOf.slice(0,10)?catalogReceipt:null;
  const [us,global]=await Promise.all([
    readFile(new URL('../../data/radar-data.json',import.meta.url),'utf8').then(s=>usManufacturingReference(JSON.parse(s).macroDrivers?.consumer)).catch(()=>null),
    fetch(directory,{signal:AbortSignal.timeout(9000)}).then(r=>r.ok?r.text():'').then(globalManufacturingReference).catch(()=>null)
  ]);
  const current=(id,row)=>row&&(!row.published||row.published<=asOf.slice(0,10))?{...row,checkedAt:asOf,cached:false}:fallback(id);
  return {us:current('us',us),global:current('global',global)};
}
