// Export one explicitly selected, already-built figure for a future report original.
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { createStaticServer } from '../../tests/e2e/serve.mjs';
import { escape } from './figures.mjs';

const entries = {
  housing:['four-cycles.html','#house-prices'],inventory:['four-cycles.html','#inventory-evidence .research-figure'],
  capacity:['four-cycles.html','#cloud-capital'],technology:['four-cycles.html','#adoption-history .research-figure'],
  ai:['bubble-watch.html','#core-signal-mix'],world:['index.html?view=radar','#world-outlook figure'],
  debt:['index.html?view=radar','#world-debt'],transmission:['index.html?view=radar','#pressure-path .pressure-stages']
};
const utcInstant = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/;
const utcDay = /^\d{4}-\d\d-\d\d$/;
function parseClock(value, allowDay = false) {
  if (typeof value !== 'string') return NaN;
  const canonical = utcInstant.test(value) ? value.replace(/(?<=:\d\d)Z$/, '.000Z') :
    allowDay && utcDay.test(value) ? value + 'T00:00:00.000Z' : '';
  const ms = Date.parse(canonical);
  return Number.isFinite(ms) && new Date(ms).toISOString() === canonical ? ms : NaN;
}

export function verifyFigureCutoff(cutoff, availability, observationDay = null) {
  const ms = parseClock(cutoff);
  if (!Number.isFinite(ms)) throw Error('Use the exact UTC report cutoff: YYYY-MM-DDTHH:mm:ss[.sss]Z');
  if (availability.some(value => !(parseClock(value) <= ms)) ||
      (observationDay !== null && !(parseClock(observationDay, true) <= ms))) {
    throw Error('Selected data was unavailable by the report cutoff');
  }
  return ms;
}

export async function weeklyFigure(id, cutoff, root=resolve('_site')) {
  if (!Object.hasOwn(entries,id)) throw Error('Select one chart');
  verifyFigureCutoff(cutoff, []);
  const json=file=>JSON.parse(readFileSync(resolve(root,'data',file),'utf8'));
  const cycle=()=>json('four-cycles/current.json');
  const bubble=id==='ai'||id==='transmission'?json('bubble-watch.json'):null;
  const dates=id==='world'||id==='debt'?[json('world-outlook.json').editions.at(-1).obtained]:id==='ai'?[bubble.generated_at]:
    id==='transmission'?[cycle().asOf,bubble.generated_at,bubble.credit_spreads?.checkedAt,json('radar-data.json').updatedAt,json('oil-directional-pressure.json').builtAt]:[cycle().asOf];
  const cutoffMs=verifyFigureCutoff(cutoff, dates, id==='ai' ? (bubble.as_of_date ?? '') : null);
  const server=createStaticServer({root});
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try {
    browser=await chromium.launch();
    const page=await browser.newPage({viewport:{width:740,height:900},locale:'zh-CN'});
    await page.clock.setFixedTime(new Date(cutoffMs));
    await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const [path,selector]=entries[id];
    await page.goto(origin+'/'+path,{waitUntil:'networkidle'});
    const figure=page.locator(selector).first(); await figure.waitFor({state:'visible'});
    const caption=(await figure.innerText()).replace(/\s+/g,' ').trim();
    const png=await figure.screenshot({animations:'disabled'});
    return '<figure><img style="width:100%;height:auto" src="data:image/png;base64,'+png.toString('base64')+'" alt="'+escape(caption)+'"><figcaption>'+escape(caption)+'<br>本期冻结的图表 · 数据编制 '+escape(dates.map(d=>d.slice(0,10)).sort().at(-1))+'</figcaption></figure>';
  } finally { try {await browser?.close();} finally {await new Promise(done=>server.close(done));} }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) console.log(await weeklyFigure(process.argv[2],process.argv[3]));
