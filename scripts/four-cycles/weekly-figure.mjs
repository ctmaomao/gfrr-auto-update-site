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
  capacity:['four-cycles.html','#cloud-capital'],technology:['four-cycles.html','#long-wave .research-figure'],
  ai:['bubble-watch.html','#core-signal-mix'],world:['index.html?view=radar','#world-outlook figure'],
  debt:['index.html?view=radar','#world-debt'],transmission:['index.html?view=radar','#pressure-path .pressure-stages']
};
export async function weeklyFigure(id, cutoff, root=resolve('_site')) {
  if(!Object.hasOwn(entries,id)||!/^\d{4}-\d\d-\d\d$/.test(cutoff||'') || new Date(cutoff).toISOString().slice(0,10)!==cutoff) throw Error('Select one chart and a valid report date');
  const json=file=>JSON.parse(readFileSync(resolve(root,'data',file),'utf8'));
  const cycle=json('four-cycles/current.json'), bubble=json('bubble-watch.json');
  const dates=id==='world'||id==='debt'?[json('world-outlook.json').editions.at(-1).obtained]:id==='ai'?[bubble.generated_at,bubble.as_of_date]:
    id==='transmission'?[cycle.asOf,bubble.credit_spreads?.checkedAt,json('radar-data.json').updatedAt,json('oil-directional-pressure.json').builtAt]:[cycle.asOf];
  if(dates.some(d=>!d||!Number.isFinite(Date.parse(d))||d.slice(0,10)>cutoff)) throw Error('Selected data was unavailable by the report date');
  const server=createStaticServer({root});
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try {
    browser=await chromium.launch();
    const page=await browser.newPage({viewport:{width:740,height:900},locale:'zh-CN'});
    await page.clock.setFixedTime(new Date(cutoff+'T23:59:59Z'));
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
