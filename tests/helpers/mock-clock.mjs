// Runs code that waits on setTimeout without waiting in real time.
//
// `start` is called after setTimeout has been replaced by node:test's mock clock. The clock is
// then advanced in steps, yielding to the event loop between steps, until the returned promise
// settles. `elapsedMs` is how much mock time that took, so a test can assert that a deadline
// fired at its production value and not earlier. A promise that has not settled after `limitMs`
// of mock time fails the test instead of hanging it.
//
// It only removes waits made with setTimeout. Work that waits on something else (a socket, a
// child process, setInterval, Date-based polling) still takes real time or does not advance.
// `elapsedMs` is counted in whole steps, so it is the real deadline rounded up to `stepMs`
// (500 ms by default); pass a smaller step to assert a deadline more exactly.
export async function settleWithMockClock(t, start, { stepMs = 500, limitMs = 120000 } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let settled = false;
    let elapsedMs = 0;
    const outcome = Promise.resolve().then(start).then(
      (value) => { settled = true; return { value }; },
      (error) => { settled = true; return { error }; },
    );
    while (!settled) {
      // setImmediate is not mocked: this lets pending promise callbacks and stream work run.
      await new Promise((resolve) => setImmediate(resolve));
      if (settled) break;
      if (elapsedMs >= limitMs) throw new Error(`still pending after ${limitMs} ms of mock time`);
      // Zero-delay timers run first and cost no mock time, so a timer they set starts on time.
      t.mock.timers.tick(0);
      await new Promise((resolve) => setImmediate(resolve));
      if (settled) break;
      t.mock.timers.tick(stepMs);
      elapsedMs += stepMs;
    }
    const result = await outcome;
    if ('error' in result) throw result.error;
    return { value: result.value, elapsedMs };
  } finally {
    t.mock.timers.reset();
  }
}
