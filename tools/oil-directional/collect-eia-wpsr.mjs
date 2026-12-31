// Read-only GitHub-hosted collector. No project API key or repository write access.
import {appendFileSync,readFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';
import {publishedEiaWindow} from '../../scripts/oil-directional/eia-weekly-fallback.mjs';
import {downloadWpsr,parseWpsr} from '../../scripts/oil-directional/eia-wpsr.mjs';
import {isComplete} from '../../scripts/oil-directional/eia-recovery-window.mjs';

export async function collect({now=Date.now(),requestedWeek='',current,download=downloadWpsr}={}) {
  const pin=publishedEiaWindow(now);
  if (!pin || (requestedWeek && requestedWeek!==pin.week) || isComplete(current,pin)) return null;
  const bytes=await download(pin);
  const record=parseWpsr(bytes,pin);
  const encoded=gzipSync(bytes).toString('base64');
  if (encoded.length>60000) throw Error('large_input');
  return {packet:pin.week+'.'+encoded,receipt:'WPSR '+pin.week+' 8/8 sha256='+record.sha256+' bytes='+bytes.length};
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const production=process.argv[2]==='--job';
  const requestedWeek=process.env.EIA_RECOVERY_WEEK || '';
  const skipComplete=production && (requestedWeek || process.env.GITHUB_EVENT_NAME==='schedule');
  const current=skipComplete ? JSON.parse(readFileSync('data/oil-directional-pressure.json','utf8')) : undefined;
  try {
    const result=await collect({requestedWeek,current});
    if (result) {
      console.log(result.receipt);
      if (production) appendFileSync(process.env.GITHUB_OUTPUT,'report='+result.packet+'\n');
    } else console.log('No eligible incomplete week');
  } catch (error) {
    const reason=/^(http_\d{3}|csv_[a-z]+|large_input)$/.test(error.message)?error.message:'unavailable';
    console.log('Independent WPSR collection failed: '+reason);
    // The writer can still recover from API, direct archive or DNav without this job.
    if (!production) process.exitCode=1;
  }
}
