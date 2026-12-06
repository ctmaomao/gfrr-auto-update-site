// Preloaded only by the weekly handoff subprocess fixtures. All ordinary Git
// commands still use the installed executable with their original arguments.
const childProcess = require('node:child_process');
const { appendFileSync } = require('node:fs');
const { syncBuiltinESMExports } = require('node:module');
const execFileSync = childProcess.execFileSync;

childProcess.execFileSync = function (file, args, ...options) {
  if (file === 'git' && args.some(arg => ['fetch', 'push', 'ls-remote'].includes(arg))) {
    if (process.env.TEST_NETWORK_LOG) {
      appendFileSync(process.env.TEST_NETWORK_LOG, 'x');
      throw new Error('Unexpected network operation in handoff fixture');
    }
    if (process.env.TEST_PUSH_LOG && args.includes('push')) {
      execFileSync(file, args, ...options);
      appendFileSync(process.env.TEST_PUSH_LOG, 'x');
      throw new Error('Lost response after successful fixture push');
    }
  }
  return execFileSync(file, args, ...options);
};
syncBuiltinESMExports();
