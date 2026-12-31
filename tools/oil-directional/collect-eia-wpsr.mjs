// Independent, zero-dependency client. Only a reviewed local copy runs under the
// user's account. Remote contents are parsed as data, never executed.
import {execFileSync} from 'node:child_process';
import {gzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';
import {publishedEiaWindow} from '../../scripts/oil-directional/eia-weekly-fallback.mjs';
import {downloadWpsr,parseWpsr} from '../../scripts/oil-directional/eia-wpsr.mjs';
import {isComplete} from '../../scripts/oil-directional/eia-recovery-window.mjs';

const repo='ctmaomao/gfrr-auto-update-site';
function github(args,input) {
  // A fixed executable on Windows. Never pass a payload through a shell.
  const bin=process.platform==='win32' ? 'C:\\Program Files\\GitHub CLI\\gh.exe' : 'gh';
  return execFileSync(bin,args,{input,encoding:'utf8',timeout:30000,windowsHide:true,
    stdio:['pipe','pipe','pipe'],env:{...process.env,GH_PROMPT_DISABLED:'1'}});
}
const readCurrent=()=>JSON.parse(github(['api','repos/'+repo+'/contents/data/oil-directional-pressure.json?ref=main',
  '-H','Accept: application/vnd.github.raw+json']));
function send(inputs) {
  return github(['workflow','run','refresh-oil-directional-pressure.yml','--repo',repo,
    '--ref','main','--json'],JSON.stringify(inputs)).trim();
}

export async function collect(mode,{now=Date.now(),read=readCurrent,download=downloadWpsr,dispatch=send}={}) {
  if (!['--check','--recover','--refresh'].includes(mode)) throw Error('mode');
  const pin=publishedEiaWindow(now);
  if (!pin) throw Error('no_published_window');
  if (mode==='--recover') {
    const age=(now-Date.parse(pin.releaseAt))/60000;
    if (age<30 || age>24*60) return 'Outside recovery window';
    if (isComplete(read(),pin)) return 'Week already complete: '+pin.week;
  }
  const bytes=await download(pin);
  const record=parseWpsr(bytes,pin);
  const encoded=gzipSync(bytes).toString('base64');
  if (encoded.length>60000) throw Error('large_input');
  const receipt='WPSR '+pin.week+' 8/8 sha256='+record.sha256+' bytes='+bytes.length;
  if (mode==='--check') return receipt;
  return receipt+' '+dispatch({recovery_week:mode==='--recover'?pin.week:'',wpsr_gzip:encoded});
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  collect(process.argv[2]??'--check').then(console.log).catch(()=>{
    console.error('Independent EIA collection failed. Check the published window, Table 2 and GitHub CLI availability.');
    process.exitCode=1;
  });
}
