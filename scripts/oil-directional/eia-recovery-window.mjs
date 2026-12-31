import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {publishedEiaWindow} from './eia-weekly-fallback.mjs';
import {EIA_SERIES} from './eia-wpsr.mjs';

export const daily = '45 23 * * *';
export const offsets = [30,120,360];

export function isComplete(data,pin) {
  return !!pin && data?.interpretation?.dataSufficiency==='full' &&
    Date.parse(data.builtAt)>=Date.parse(pin.releaseAt) && Date.parse(data.builtAt)<Date.parse(pin.validUntil) &&
    EIA_SERIES.every(({key,unit})=>{
      const e=data.evidence?.[key];
      return e?.sourceStatus==='live' && e.unit===unit && e.asOfDate===pin.week && Number.isFinite(e.value);
    });
}

export function recoverySlot(now,pin,cron) {
  if (!pin) return false;
  const released=Date.parse(pin.releaseAt);
  // Match the actual triggering expression. Queued jobs can start hours late.
  return offsets.some(minutes=>{
    const time=new Date(released+minutes*60000);
    const [hour,minute]=new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',
      hour:'2-digit',minute:'2-digit'}).format(time).split(':').map(Number);
    const spec=[minute,hour,'*','*',time.getUTCDay()].join(' ');
    return cron===spec && now>=time.getTime() && now-released<86400000;
  });
}

export function shouldBuild(now,data,cron,requestedWeek='') {
  if (!requestedWeek && (!cron || cron===daily)) return true;
  const pin=publishedEiaWindow(now);
  return !!pin && (requestedWeek ? requestedWeek===pin.week : recoverySlot(now,pin,cron)) && !isComplete(data,pin);
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const data=JSON.parse(readFileSync('data/oil-directional-pressure.json','utf8'));
  const now=Date.now();
  const build=shouldBuild(now,data,process.env.EIA_SCHEDULE,process.env.EIA_RECOVERY_WEEK);
  console.log('build='+build);
  console.log('week='+(publishedEiaWindow(now)?.week ?? ''));
}
