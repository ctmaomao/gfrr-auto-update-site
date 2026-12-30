import fs from 'node:fs';
import { acledFailureCanWait, runAcledAutoUpdate } from './world-order/acled-auto-update.mjs';
const args = process.argv.slice(2);
if (!args.length || (args.length === 1 && args[0] === '--dry-run')) {
  console.log(JSON.stringify({ status: 'dry_run', acledRequests: 0, githubRequests: 0, maxAcledRequests: 26,
    weeklyOnlyMaxAcledRequests: 14, recurringWeeklyMaxAcledRequests: 54,
    maxGithubRequests: 5, timeoutMsEach: 15000, retries: 0, redirects: 0, productionWritten: false }));
} else if (args.length === 1 && args[0] === '--live') {
  const report = await runAcledAutoUpdate({ execute: true });
  console.log(JSON.stringify(report));
  if (!['unchanged', 'refresh_dispatched_site_pending'].includes(report.status)) {
    const { preparedAt } = JSON.parse(fs.readFileSync('config/world-order-acled-regional-weekly.json', 'utf8'));
    if (acledFailureCanWait(report, preparedAt)) {
      console.log(`::warning title=ACLED 这次没有下载成功::页面沿用 ${preparedAt.slice(0, 10)} 的数据，下一次定时会再试，不用处理。`);
    } else process.exitCode = 1;
  }
} else {
  console.log(JSON.stringify({ status: 'execution_hold', reason: 'invalid_arguments', acledRequests: 0 })); process.exitCode = 1;
}
