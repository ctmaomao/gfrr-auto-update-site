import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { crc32, deflateRawSync } from 'node:zlib';
import calibration from '../../config/world-order-structural-channels.json' with { type: 'json' };
import { DAILY_EVENTS_LIMITS } from '../../scripts/gdelt/events-download.mjs';
import { readEventsZip } from '../../scripts/gdelt/events-zip.mjs';
import { scoreWorldOrderStress } from '../../scripts/world-order/score-world-order-stress.mjs';
import { STRUCTURAL_KEYS, averageTradePolicy, countAssetFreezes, countBlocFriction, fetchStructuralChannels, structuralScore, validateStructuralChannels }
  from '../../scripts/world-order/structural-channels.mjs';
import { worldOrderSourceClock, worldOrderSourceDisclosure } from '../../scripts/modules/worldOrderSourceDisplay.js';

const nowMs = Date.parse('2026-12-29T23:20:00Z'), DAY = 86400000;
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const eventRow = (first, second, root) => { const f = Array(58).fill(''); f[7] = first; f[17] = second; f[28] = root; return f.join('\t'); };
const eventFile = (friction, cross = 3000) => [...Array(friction).fill(eventRow('USA', 'CHN', '16')), ...Array(cross - friction).fill(eventRow('IND', 'PAK', '16'))].join('\n') + '\n';
function zip(day, text) {
  const name = Buffer.from(`${day}.export.CSV`), data = Buffer.from(text), body = deflateRawSync(data), crc = crc32(data);
  const local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50); local.writeUInt16LE(8, 8); central.writeUInt32LE(0x02014b50); central.writeUInt16LE(8, 10);
  for (const [b, o] of [[local, 14], [central, 16]]) { b.writeUInt32LE(crc, o); b.writeUInt32LE(body.length, o + 4); b.writeUInt32LE(data.length, o + 8); b.writeUInt16LE(name.length, o + 12); }
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(46 + name.length, 12); end.writeUInt32LE(30 + name.length + body.length, 16);
  return Buffer.concat([local, name, body, central, name, end]);
}
const tradeFile = (last = nowMs - DAY, value = 600) => ['day,month,year,daily_tpu_index', ...Array.from({ length: 10100 }, (_, i) => {
  const [y, m, d] = iso(last - i * DAY).split('-').map(Number); return `${d},${m},${y},${i < 30 ? value : 100}.00`; })].join('\r\n') + '\r\n';
const uk = day => day.split('-').reverse().join('/');
const ukFile = ({ recent = 100, listDate = '2026-12-23', recentDate = '2026-12-01', measure = 'Asset freeze|Travel Ban' } = {}) => `<?xml version="1.0"?>\n<Designations><DateGenerated>${uk(listDate)}</DateGenerated>${
  Array.from({ length: 4200 }, (_, i) => `<Designation><DateDesignated>${uk(i < recent ? recentDate : '2022-03-15')}</DateDesignated><SanctionsImposed>${measure}</SanctionsImposed></Designation>`).join('')}</Designations>\n`;
const network = ({ missing = [], down = [], events = 81, log = [], at = nowMs, tradeEnd = at - DAY, listEnd = at - 6 * DAY } = {}) => async url => {
  log.push(url);
  const day = /events\/(\d{8})\.export/u.exec(url)?.[1];
  if (day) return missing.includes(day) || down.includes('events') ? new Response('', { status: 404 }) : new Response(zip(day, eventFile(events)));
  if (url.includes('policyuncertainty')) return down.includes('trade') ? new Response('', { status: 503 }) : new Response(tradeFile(tradeEnd));
  if (url.includes('fcdo')) return down.includes('uk') ? new Response('', { status: 503 }) : new Response(ukFile({ listDate: iso(listEnd), recentDate: iso(at - 28 * DAY) }));
  assert.fail(`unexpected address ${url}`);
};
const read = (options = {}, extra = {}) => fetchStructuralChannels({ config: { enabled: true }, fetchImpl: network(options), now: () => nowMs, ...extra });

test('the frozen event reference is the median of the samples stored beside it', () => {
  const shares = calibration.blocSamples.map(([, friction, cross]) => 1000 * friction / cross).sort((a, b) => a - b);
  assert.equal(shares.length, 129);
  assert.equal(Number(shares[64].toFixed(2)), calibration.references.blocFormation);
  assert.ok(calibration.blocSamples.every(([day]) => day >= '20210701' && day <= '20260630'));
  for (const key of STRUCTURAL_KEYS) assert.equal(structuralScore(key, calibration.references[key]), 50);
});
test('only non-violent friction between the two blocs is counted, in either direction', () => {
  const rows = [['USA', 'CHN', '10'], ['RUS', 'POL', '17'], ['USA', 'CHN', '18'], ['USA', 'CHN', '19'], ['USA', 'CHN', '20'], ['USA', 'CHN', '05'], ['USA', 'GBR', '16'], ['RUS', 'UKR', '16'], ['USA', 'USA', '16'], ['USA', '', '16']];
  const text = rows.map(row => eventRow(...row)).join('\n') + '\n' + eventFile(0);
  assert.deepEqual(countBlocFriction(text), { friction: 2, cross: 3008 });
  assert.throws(() => countBlocFriction(eventFile(0, 2999)), /incomplete/);
  assert.throws(() => countBlocFriction(`${eventFile(0)}${'too\tshort\n'.repeat(40)}`), /new layout/);
});
test('the larger daily file gets its own size limits and the quarter-hour files keep theirs', () => {
  const long = 'a'.repeat(17 * 1024 * 1024), dense = randomBytes(2.5 * 1024 * 1024).toString('hex');
  for (const text of [long, dense]) {
    assert.throws(() => readEventsZip(zip('20261228', text), '20261228'), /events_zip_invalid/);
    assert.equal(readEventsZip(zip('20261228', text), '20261228', DAILY_EVENTS_LIMITS).length, text.length);
  }
});
test('trade policy uses the last 30 published days and rejects a reshaped file', () => {
  assert.deepEqual(averageTradePolicy(tradeFile(), nowMs), { value: 600, windowStart: '2026-11-29', windowEnd: '2026-12-28' });
  assert.equal(averageTradePolicy(tradeFile(nowMs), nowMs).windowEnd, '2026-12-28', 'an unfinished day is ignored');
  assert.throws(() => averageTradePolicy(tradeFile().replace('daily_tpu_index', 'index'), nowMs), /new layout/);
  assert.throws(() => averageTradePolicy(tradeFile().slice(0, 2000), nowMs), /incomplete/);
});
test('UK list counts new asset freezes in the 90 days before its own date and rejects a truncated list', () => {
  assert.deepEqual(countAssetFreezes(ukFile(), nowMs), { value: 100, windowStart: '2026-09-25', windowEnd: '2026-12-23' });
  assert.equal(countAssetFreezes(ukFile({ recentDate: '2026-12-24' }), nowMs).value, 0, 'an entry dated after the list is ignored');
  assert.equal(countAssetFreezes(ukFile({ measure: 'Travel Ban' }), nowMs).value, 0);
  assert.throws(() => countAssetFreezes(ukFile().slice(0, -40), nowMs), /incomplete/);
  assert.throws(() => countAssetFreezes(ukFile({ listDate: '2027-01-02' }), nowMs), /in the future/);
  assert.throws(() => countAssetFreezes(ukFile().replaceAll('DateDesignated', 'Date'), nowMs), /new layout/);
});
test('a normal refresh reuses stored days; one missing day is tolerated; three missing newest days are not', async () => {
  const first = await read();
  assert.deepEqual(STRUCTURAL_KEYS.map(key => first[key].status), ['ok', 'ok', 'ok']);
  assert.deepEqual([first.blocFormation.value, first.blocFormation.score], [27, 50]);
  assert.deepEqual([first.blocFormation.windowStart, first.blocFormation.windowEnd], ['2026-12-22', '2026-12-28']);
  const log = [];
  const second = await read({ log }, { previous: first, now: () => nowMs + DAY });
  assert.equal(log.filter(url => url.includes('/events/')).length, 1);
  assert.equal(second.blocFormation.windowEnd, '2026-12-29');
  const gap = await read({ missing: ['20261226'] });
  assert.equal(gap.blocFormation.status, 'ok'); assert.equal(gap.blocFormation.days.length, 7); assert.equal(gap.blocFormation.windowStart, '2026-12-21');
  assert.equal('blocFormation' in await read({ missing: ['20261228', '20261227', '20261226'] }), false);
});
test('a source that stopped updating keeps its last reading instead of draining to a calm one', async () => {
  const good = await read();
  // Forty days on, an unchanged list still gives the same count; after sixty it is no longer accepted as current.
  const frozen = { listEnd: nowMs - 6 * DAY, tradeEnd: nowMs - DAY };
  const soon = await read({ ...frozen, at: nowMs }, { previous: good, now: () => nowMs + 40 * DAY });
  assert.deepEqual([soon.capitalControlRisk.status, soon.capitalControlRisk.value, soon.capitalControlRisk.windowEnd], ['ok', 100, '2026-12-23']);
  assert.deepEqual([soon.economicWeaponization.status, soon.economicWeaponization.reason], ['stale', 'structural_channel_invalid:economicWeaponization: the source stops at 2026-12-28']);
  const late = await read({ ...frozen, at: nowMs }, { previous: good, now: () => nowMs + 70 * DAY });
  assert.deepEqual([late.capitalControlRisk.status, late.capitalControlRisk.score], ['stale', good.capitalControlRisk.score]);
});
test('an outage keeps the last reading with its own dates; a source-free refresh makes no request', async () => {
  const good = await read();
  const later = await read({ down: ['events', 'trade', 'uk'] }, { previous: good, now: () => nowMs + 5 * DAY });
  for (const key of STRUCTURAL_KEYS) {
    assert.deepEqual([later[key].status, later[key].score, later[key].windowEnd, later[key].lastFetchedAt], ['stale', good[key].score, good[key].windowEnd, good[key].lastFetchedAt]);
    assert.match(later[key].reason, /HTTP/);
  }
  validateStructuralChannels(later, nowMs + 5 * DAY);
  assert.deepEqual(await fetchStructuralChannels({ config: { enabled: true }, previous: good, allowNetwork: false, fetchImpl: () => assert.fail('network'), now: () => nowMs }), good);
  assert.deepEqual(await fetchStructuralChannels({ config: { enabled: true }, allowNetwork: false, now: () => nowMs }), {});
  assert.equal(await fetchStructuralChannels({ config: { enabled: false } }), null);
});
test('published readings that do not match their own numbers or dates are rejected', async () => {
  const good = await read();
  for (const change of [x => { x.score++; }, x => { x.value = -1; }, x => { x.value = '27'; }, x => { x.reference = 1; }, x => { x.calibrationId = 'other'; }, x => { x.windowEnd = '2026-12-31'; },
    x => { x.windowStart = x.windowEnd; }, x => { delete x.days; }, x => { x.days[2].friction = 0; }, x => { x.days[2].friction = 9999; }, x => { x.days.reverse(); }, x => { x.lastFetchedAt = '2026-12-20T00:00:00Z'; }, x => { x.status = 'partial'; }, x => { x.status = 'stale'; }, x => { x.lastFetchedAt = '2027-01-01T00:00:00Z'; }]) {
    const copy = structuredClone(good); change(copy.blocFormation);
    assert.throws(() => validateStructuralChannels(copy, nowMs), /structural_channel_/, String(change));
  }
  assert.throws(() => validateStructuralChannels({ other: good.blocFormation }, nowMs), /invalid/);
  assert.throws(() => validateStructuralChannels({ economicWeaponization: { ...good.economicWeaponization, lastFetchedAt: '2027-01-20T00:00:00Z' } }, Date.parse('2027-01-21')), /stops at/);
});
test('new readings replace the frozen summary in exactly three dimensions; a missing one falls back alone', async () => {
  const world = JSON.parse(fs.readFileSync('data/world-order-stress.json'));
  const rules = { ...JSON.parse(fs.readFileSync('config/world-order-rules.json')), gdeltEvents: { enabled: false } };
  const input = { externalSources: world.externalSources, marketConfirmation: world.dimensions.marketConfirmation,
    dataPayload: JSON.parse(fs.readFileSync('data/radar-data.json')), rules, nowMs };
  const channels = await read();
  const old = scoreWorldOrderStress(input), current = scoreWorldOrderStress({ ...input, structuralChannels: channels });
  for (const key of ['peaceDividendRetreat', 'multiTheaterConflict', 'marketConfirmation']) assert.deepEqual(current.dimensions[key], old.dimensions[key]);
  assert.equal(current.scoringModel.legacyFinancialChannelsRetained, false);
  assert.equal(current.scoringModel.structuralCalibrationId, calibration.id);
  for (const key of STRUCTURAL_KEYS) assert.match(JSON.stringify(current.dimensions[key].evidence), /五年中位数/);
  const at = Date.parse(world.updatedAt);
  const live = scoreWorldOrderStress({ ...input, rules: { ...rules, gdeltEvents: { enabled: true } }, gdeltEvents: world.externalSources.gdeltEvents, nowMs: at,
    structuralChannels: await read({ at }, { now: () => at }) });
  assert.match(live.warnings[0], /三个维度已改用每日核对的新来源.*不代表现实风险上升/);
  const mixed = scoreWorldOrderStress({ ...input, rules: { ...rules, gdeltEvents: { enabled: true } }, gdeltEvents: world.externalSources.gdeltEvents, nowMs: at,
    structuralChannels: await read({ at, down: ['uk'] }, { now: () => at }) });
  assert.match(mixed.warnings[0], /；资本管制[^；]*仍保留注明时效的历史 Cloud 代理/);
  // Raising one input by 40 points moves only its own dimension, by its published share.
  for (const [key, share] of [['blocFormation', 0.45], ['economicWeaponization', 0.25], ['capitalControlRisk', 0.25]]) {
    const copy = structuredClone(channels); const reference = copy[key].reference;
    const at = score => {
      const value = Number((reference * score / (100 - score)).toFixed(2));
      Object.assign(copy[key], { value, score: structuralScore(key, value) });
      copy[key].days?.forEach(item => Object.assign(item, { friction: Math.round(value * 100), cross: 100000 }));
      return scoreWorldOrderStress({ ...input, structuralChannels: copy });
    };
    const low = at(30), high = at(70);
    assert.ok(Math.abs(high.dimensions[key].score - low.dimensions[key].score - 40 * share) <= 1, key);
    for (const other of STRUCTURAL_KEYS.filter(item => item !== key)) assert.equal(high.dimensions[other].score, low.dimensions[other].score);
  }
  const { capitalControlRisk: _, ...two } = channels;
  const partial = scoreWorldOrderStress({ ...input, structuralChannels: two });
  assert.deepEqual(partial.dimensions.capitalControlRisk, old.dimensions.capitalControlRisk);
  assert.equal(partial.scoringModel.structuralCalibrationId, undefined);
  // The publication check accepts this result and refuses one whose readings and scores disagree.
  const child = `import fs from 'node:fs'; import path from 'node:path'; import { syncBuiltinESMExports } from 'node:module';
    const payload = fs.readFileSync(0, 'utf8'), original = fs.readFileSync;
    fs.readFileSync = function(file, ...args) { return typeof file === 'string' && path.resolve(file) === path.resolve('data/world-order-stress.json') ? payload : original.call(this, file, ...args); };
    syncBuiltinESMExports(); await import('./scripts/check-world-order-stress.mjs');`;
  const channelsAt = await read({ at }, { now: () => at });
  const unscored = x => { const item = x.dimensions.capitalControlRisk; item.evidence = item.evidence.filter(entry => entry.source !== 'ukSanctions'); };
  for (const [refusal, change] of [[null, () => {}], [/structural_channel_invalid/, x => { x.externalSources.structuralChannels.blocFormation.score++; }],
    [/reading and its scored evidence disagree/, x => { delete x.externalSources.structuralChannels; }], [/capitalControlRisk reading and its scored evidence disagree/, unscored]]) {
    const output = structuredClone({ ...world, ...live, externalSources: { ...world.externalSources, structuralChannels: channelsAt } });
    change(output);
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', child], { input: JSON.stringify(output), encoding: 'utf8', windowsHide: true });
    assert.equal(run.status, refusal ? 1 : 0, run.stdout + run.stderr);
    if (refusal) assert.match(run.stderr, refusal);
  }
  assert.deepEqual(scoreWorldOrderStress({ ...input, structuralChannels: channels, rules: { ...rules, structuralChannels: { enabled: false } } }).dimensions, old.dimensions);
});
test('the page names each reading date and says when a source stopped, instead of the September summary', async () => {
  const channels = await read();
  const wo = { updatedAt: '2026-12-29T23:21:00Z', externalSources: { gdelt: { lastFetchedAt: '2026-09-23T01:14:09Z' }, gdeltEvents: { status: 'ok', summary: {} }, structuralChannels: channels } };
  const at = Date.parse('2026-12-30T01:00:00Z');
  assert.match(worldOrderSourceClock(wo, at), /阵营摩擦截至 2026-12-28；贸易政策不确定性截至 2026-12-28；英国冻结资产名单截至 2026-12-23。$/);
  assert.doesNotMatch(worldOrderSourceClock(wo, at) + worldOrderSourceDisclosure(wo, at), /Cloud|undefined/);
  channels.economicWeaponization.status = 'stale';
  assert.match(worldOrderSourceClock(wo, at), /贸易政策不确定性截至 2026-12-28（来源没有更新，沿用旧读数）/);
  delete channels.capitalControlRisk;
  assert.match(worldOrderSourceClock(wo, at), /阵营摩擦截至 2026-12-28；贸易政策不确定性截至 2026-12-28（来源没有更新，沿用旧读数）。历史 Cloud 摘要最后获取/);
  assert.match(worldOrderSourceDisclosure(wo, at), /；资本管制仍含历史 Cloud 代理。$/);
  delete wo.externalSources.structuralChannels;
  assert.match(worldOrderSourceDisclosure(wo, at), /；其余三维仍含历史 Cloud 代理。$/);
});
