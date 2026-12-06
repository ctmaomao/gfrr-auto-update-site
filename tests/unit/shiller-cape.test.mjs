import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readXlsSheetCells } from '../../scripts/bubble-watch/xls-cell-reader.mjs';
import { extractShillerDataUrl, fetchShillerCape, parseShillerCapeRows, SHILLER_PAGE_URL } from '../../scripts/bubble-watch/shiller-cape.mjs';

const A = 'e5e77e0b-59d1-44d9-ab25-4763ac982e53';
const B = '0d0587e6-7cac-4f90-aca1-314aab25f4ae';
const fileUrl = `https://img1.wsimg.com/blobby/go/${A}/downloads/${B}/ie_data.xls`;
const page = (links = [`//img1.wsimg.com/blobby/go/${A}/downloads/${B}/ie_data.xls?ver=1`]) =>
  `<html><body>${links.map(link => `<a href="${link}">U.S. Stock Markets 1871-Present and CAPE Ratio</a>`).join('')}</body></html>`;

// Same layout as the "Data" sheet: banner rows, a header row, then one row per month.
function sheet({ months = 130, endYear = 2026, endMonth = 12, cape = 38.33139198 } = {}) {
  const rows = [['Stock Market Data Used in "Irrational Exuberance"'], [null, 'S&P'],
    ['Date', 'P', 'D', 'E', 'CPI', 'Fraction', 'Rate GS10', 'Price', 'Dividend', 'Price', 'Earnings', 'Earnings', 'CAPE', null, 'TR CAPE']];
  const end = endYear * 12 + (endMonth - 1);
  for (let index = end - months + 1; index <= end; index += 1) {
    const year = Math.floor(index / 12), month = (index % 12) + 1;
    rows.push([Number(`${year}.${String(month).padStart(2, '0')}`), 5000 + index, null, null, 300, 0, 4, 0, 0, 0, 0, 0,
      index === end ? cape : 30 + (index % 7), null, 40]);
  }
  rows.push([null, null, 'footnote']);
  return rows;
}

test('the one spreadsheet link on the page is resolved to an https URL', () => {
  assert.equal(extractShillerDataUrl(page()), fileUrl);
  assert.equal(extractShillerDataUrl(page([`https://img1.wsimg.com/blobby/go/${A}/downloads/${B}/ie_data.xls?ver=2`, `//img1.wsimg.com/blobby/go/${A}/downloads/${B}/ie_data.xls?ver=3`])), fileUrl);
  for (const bad of [page([]), page([`//img1.wsimg.com/blobby/go/${A}/downloads/${B}/ie_data.xls?v=1`, `//img1.wsimg.com/blobby/go/${A}/downloads/${A}/ie_data.xls?v=1`]),
    page([`//evil.example/blobby/go/${A}/downloads/${B}/ie_data.xls?v=1`]), page([`//img1.wsimg.com/blobby/go/${A}/downloads/${B}/other.xls?v=1`])]) {
    assert.throws(() => extractShillerDataUrl(bad), /cape_file_link_ambiguous/u);
  }
});

test('the latest monthly row is read, including October stored as year.1', () => {
  assert.deepEqual(parseShillerCapeRows(sheet(), '2026-12-06'), { value: 38.33, observationMonth: '2026-12', observationDate: '2026-12-01' });
  // Before the file is updated in a new month, the previous month is still accepted.
  assert.equal(parseShillerCapeRows(sheet(), '2027-01-03').observationMonth, '2026-12');
  const october = sheet({ endMonth: 10 });
  assert.equal(october.at(-2)[0], 2026.1);
  assert.equal(parseShillerCapeRows(october, '2026-10-20').observationMonth, '2026-10');
  assert.equal(parseShillerCapeRows(sheet({ endMonth: 1 }), '2026-01-20').observationMonth, '2026-01');
});

test('old, future, broken or implausible sheets are refused', () => {
  assert.throws(() => parseShillerCapeRows(sheet(), '2027-02-01'), /cape_observation_stale/u);
  assert.throws(() => parseShillerCapeRows(sheet(), '2026-11-30'), /cape_observation_future/u);
  assert.throws(() => parseShillerCapeRows(sheet({ months: 50 }), '2026-12-06'), /cape_history_too_short/u);
  assert.throws(() => parseShillerCapeRows(sheet({ cape: 150 }), '2026-12-06'), /cape_value_invalid/u);
  // More than 35% away from the month before is refused; just inside is accepted.
  const before = sheet().at(-3)[12];
  assert.equal(typeof before, 'number');
  assert.throws(() => parseShillerCapeRows(sheet({ cape: before * 1.36 }), '2026-12-06'), /cape_value_jump/u);
  assert.throws(() => parseShillerCapeRows(sheet({ cape: before * 0.64 }), '2026-12-06'), /cape_value_jump/u);
  assert.equal(parseShillerCapeRows(sheet({ cape: before * 1.34 }), '2026-12-06').value, Number((before * 1.34).toFixed(2)));
  assert.throws(() => parseShillerCapeRows(sheet().filter(row => row[0] !== 'Date'), '2026-12-06'), /cape_header_missing/u);
  const twoColumns = sheet(); twoColumns[2][14] = 'CAPE';
  assert.throws(() => parseShillerCapeRows(twoColumns, '2026-12-06'), /cape_column_ambiguous/u);
  const gap = sheet(); gap.splice(-3, 1);
  assert.throws(() => parseShillerCapeRows(gap, '2026-12-06'), /cape_rows_not_consecutive/u);
  const badMonth = sheet(); badMonth.at(-2)[0] = 2026.13;
  assert.throws(() => parseShillerCapeRows(badMonth, '2026-12-06'), /cape_row_date_invalid/u);
  // A text cell in the latest month falls back to the last numeric row, which is then one month old.
  const textLast = sheet(); textLast.at(-2)[12] = 'NA';
  assert.equal(parseShillerCapeRows(textLast, '2026-12-06').observationMonth, '2026-11');
  assert.throws(() => parseShillerCapeRows(sheet(), 'today'), /cape_check_date_invalid/u);
  assert.throws(() => parseShillerCapeRows(null, '2026-12-06'), /cape_sheet_invalid/u);
});

test('fetch uses two requests, dates the observation from the upload and refuses other hosts or files', async () => {
  const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), Buffer.alloc(64)]);
  const calls = [];
  const respond = (overrides = {}) => async (url) => {
    calls.push(url);
    const isPage = url === SHILLER_PAGE_URL;
    const response = new Response(isPage ? page() : (overrides.fileBody || ole), {
      status: overrides.status?.[isPage ? 0 : 1] || 200,
      headers: isPage ? {} : { 'last-modified': overrides.lastModified || 'Fri, 04 Dec 2026 18:17:47 GMT' }
    });
    Object.defineProperty(response, 'url', { value: overrides.finalUrl?.[isPage ? 0 : 1] || url });
    return response;
  };
  const readRows = async (bytes) => { assert.equal(bytes[0], 0xd0); return sheet(); };

  const ok = await fetchShillerCape({ today: '2026-12-06', fetchImpl: respond(), readRows });
  assert.deepEqual(calls, [SHILLER_PAGE_URL, fileUrl]);
  assert.deepEqual(ok, { value: 38.33, observationMonth: '2026-12', observationDate: '2026-12-04', sourceUrl: fileUrl, sourceTimestamp: '2026-12-04T18:17:47.000Z' });

  // An upload date outside the reported month, or after the check date, is not used as the observation date.
  for (const lastModified of ['Mon, 30 Nov 2026 10:00:00 GMT', 'Tue, 08 Dec 2026 10:00:00 GMT', 'not a date']) {
    assert.equal((await fetchShillerCape({ today: '2026-12-06', fetchImpl: respond({ lastModified }), readRows })).observationDate, '2026-12-01');
  }
  // Without the injected reader, a block page or any non-spreadsheet body is refused by the real reader.
  await assert.rejects(fetchShillerCape({ today: '2026-12-06', fetchImpl: respond({ fileBody: Buffer.from('<html>blocked</html>'.padEnd(2000, ' ')) }) }), /xls_not_ole2/u);
  await assert.rejects(fetchShillerCape({ today: '2026-12-06', fetchImpl: respond({ fileBody: Buffer.from('short') }) }), /xls_too_small/u);
  await assert.rejects(fetchShillerCape({ today: '2026-12-06', fetchImpl: respond({ status: [200, 403] }), readRows }), /cape_source_http_403/u);
  await assert.rejects(fetchShillerCape({ today: '2026-12-06', fetchImpl: respond({ status: [503, 200] }), readRows }), /cape_source_http_503/u);
  await assert.rejects(fetchShillerCape({ today: '2026-12-06', fetchImpl: respond({ finalUrl: [null, 'https://elsewhere.example/ie_data.xls'] }), readRows }), /cape_source_redirected/u);
  await assert.rejects(fetchShillerCape({ today: '2026-12-06', fetchImpl: async () => new Promise(() => {}), timeoutMs: 20, readRows }), /cape_source_timeout/u);
});

test('a page or file larger than its cap is refused, by declared length or while reading', async () => {
  const readRows = async () => sheet();
  const MB = 1024 * 1024;
  // An endless body in 1 MB pieces: only a reader that stops at the cap can finish.
  const endless = () => {
    let pulls = 0;
    const stream = new ReadableStream({ pull(controller) { pulls += 1; if (pulls > 64) controller.error(new Error('read past cap')); else controller.enqueue(new Uint8Array(MB)); } });
    return { stream, pulls: () => pulls };
  };
  const respond = ({ pageBody = page(), pageHeaders = {}, fileBody = new Uint8Array(64), fileHeaders = {} }) => async (url) => {
    const isPage = url === SHILLER_PAGE_URL;
    const response = new Response(isPage ? pageBody : fileBody, { headers: isPage ? pageHeaders : fileHeaders });
    Object.defineProperty(response, 'url', { value: url });
    return response;
  };
  const run = options => fetchShillerCape({ today: '2026-12-06', fetchImpl: respond(options), readRows });

  // Declared length over the cap (page 2 MB, file 8 MB) is refused before the body is read.
  await assert.rejects(run({ pageHeaders: { 'content-length': String(2 * MB + 1) } }), /cape_source_size/u);
  await assert.rejects(run({ fileHeaders: { 'content-length': String(8 * MB + 1) } }), /cape_source_size/u);
  // Without a declared length, reading stops just past the cap.
  const bigPage = endless();
  await assert.rejects(run({ pageBody: bigPage.stream }), /cape_source_size/u);
  assert.ok(bigPage.pulls() <= 6, `page read ${bigPage.pulls()} MB`);
  const bigFile = endless();
  await assert.rejects(run({ fileBody: bigFile.stream }), /cape_source_size/u);
  assert.ok(bigFile.pulls() <= 12, `file read ${bigFile.pulls()} MB`);
  // A body exactly at the cap is still read.
  const atCap = await run({ fileBody: new Uint8Array(8 * MB) });
  assert.equal(atCap.value, 38.33);
});

// A small legacy-Excel file with the same sheet layout and synthetic numbers.
const fixture = fs.readFileSync(new URL('../fixtures/bubble-watch/shiller-ie-data-synthetic.xls', import.meta.url));

test('the built-in reader returns the cells of the named sheet from a legacy Excel file', () => {
  const rows = readXlsSheetCells(fixture, 'Data');
  assert.equal(rows.length, 133);
  assert.deepEqual(rows[2].slice(0, 2), ['Date', 'P']);
  assert.equal(rows[2][12], 'CAPE');
  assert.deepEqual(rows.at(-1).slice(0, 2), [2026.12, 5073.25]);
  assert.equal(rows.at(-1)[12], 38.33139198);
  assert.equal(rows[3][12], 'NA');
  assert.deepEqual(parseShillerCapeRows(rows, '2026-12-06'), { value: 38.33, observationMonth: '2026-12', observationDate: '2026-12-01' });
  assert.equal(readXlsSheetCells(fixture, 'Disclaimer')[0][0], 'Synthetic fixture. Not Robert Shiller data.');
  // Columns beyond the limit are dropped; more rows than the limit is an error, never a silent cut.
  const limited = readXlsSheetCells(fixture, 'Data', { maxColumns: 2 });
  assert.equal(limited.length, 133);
  assert.ok(limited.every(row => row.length <= 2));
  assert.throws(() => readXlsSheetCells(fixture, 'Data', { maxRows: 10 }), /xls_too_many_rows/u);
});

test('the built-in reader refuses anything that is not a readable legacy Excel file', () => {
  assert.throws(() => readXlsSheetCells(fixture, 'Missing'), /xls_sheet_missing/u);
  assert.throws(() => readXlsSheetCells('not a buffer', 'Data'), /xls_too_small/u);
  assert.throws(() => readXlsSheetCells(Buffer.alloc(4096), 'Data'), /xls_not_ole2/u);
  assert.throws(() => readXlsSheetCells(Buffer.from('PK\u0003\u0004'.padEnd(4096, 'x')), 'Data'), /xls_not_ole2/u);
  // Every truncation either still parses to the same header or throws; it never returns other data.
  for (const length of [1536, 4096, 8192, 16384, fixture.length - 512, fixture.length - 1]) {
    let rows = null;
    try { rows = readXlsSheetCells(fixture.subarray(0, length), 'Data'); } catch (error) { assert.match(error.message, /^xls_|out of range|ERR_/u); }
    if (rows) assert.deepEqual(rows[2].slice(0, 2), ['Date', 'P']);
  }
  // Corrupting the allocation table or the stream must throw, not loop or read elsewhere.
  for (const offset of [0x2c, 0x30, 0x4c]) {
    const broken = Buffer.from(fixture);
    broken.writeUInt32LE(0x00ffffff, offset);
    assert.throws(() => readXlsSheetCells(broken, 'Data'), /^Error: xls_/u);
  }
});

// A hand-built file exercising what the synthetic fixture does not contain: the shared-string
// table (with text continued in a following record, wide text and formatted text), compact
// number records and stored formula results.
function handBuiltWorkbook() {
  const record = (id, data) => { const head = Buffer.alloc(4); head.writeUInt16LE(id, 0); head.writeUInt16LE(data.length, 2); return Buffer.concat([head, data]); };
  const u16 = (...values) => { const b = Buffer.alloc(values.length * 2); values.forEach((v, i) => b.writeUInt16LE(v, i * 2)); return b; };
  const u32 = (value) => { const b = Buffer.alloc(4); b.writeUInt32LE(value >>> 0, 0); return b; };
  const f64 = (value) => { const b = Buffer.alloc(8); b.writeDoubleLE(value, 0); return b; };
  const bof = record(0x0809, Buffer.alloc(16));
  const eof = record(0x000a, Buffer.alloc(0));
  const sst = record(0x00fc, Buffer.concat([u32(5), u32(5),
    u16(4), Buffer.from([0]), Buffer.from('Date', 'latin1'),
    u16(1), Buffer.from([0]), Buffer.from('P', 'latin1'),
    u16(2), Buffer.from([1]), Buffer.from('é月', 'utf16le'),
    u16(4), Buffer.from([8]), u16(1), Buffer.from('CAPE', 'latin1'), Buffer.alloc(4),
    u16(6), Buffer.from([0]), Buffer.from('TR ', 'latin1')]));
  const more = record(0x003c, Buffer.concat([Buffer.from([1]), Buffer.from('CAP', 'utf16le')]));
  const sheetName = Buffer.from('Data', 'latin1');
  const globalsLength = bof.length + (4 + 8 + sheetName.length) + sst.length + more.length + eof.length;
  const boundsheet = record(0x0085, Buffer.concat([u32(globalsLength), Buffer.from([0, 0, sheetName.length, 0]), sheetName]));
  const labelSst = (row, column, index) => record(0x00fd, Buffer.concat([u16(row, column, 0), u32(index)]));
  const formulaText = Buffer.concat([u16(1, 3, 0), Buffer.from([0, 0, 0, 0, 0, 0, 0xff, 0xff]), Buffer.alloc(8)]);
  const sheet = Buffer.concat([bof,
    labelSst(0, 0, 0), labelSst(0, 1, 1), labelSst(0, 2, 2), labelSst(0, 3, 3), labelSst(0, 4, 4),
    record(0x0203, Buffer.concat([u16(1, 0, 0), f64(2026.12)])),
    record(0x027e, Buffer.concat([u16(1, 1, 0), u32((7406 << 2) | 2)])),
    record(0x0006, Buffer.concat([u16(1, 2, 0), f64(38.33139198), Buffer.alloc(8)])),
    record(0x0006, formulaText),
    record(0x00bd, Buffer.concat([u16(2, 0), u16(0), u32((12345 << 2) | 3), u16(0), u32((-5 << 2) | 2), u16(1)])),
    record(0x027e, Buffer.concat([u16(2, 2, 0), (() => { const b = f64(1.5); return b.subarray(4); })()])),
    eof]);
  const stream = Buffer.concat([bof, boundsheet, sst, more, eof, sheet]);
  const size = Math.max(4096, stream.length);
  const sectors = Math.ceil(size / 512);
  const header = Buffer.alloc(512, 0xff);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(header, 0);
  header.fill(0, 8, 0x4c);
  header.writeUInt16LE(9, 0x1e); header.writeUInt16LE(6, 0x20);
  header.writeUInt32LE(1, 0x2c); header.writeUInt32LE(1, 0x30); header.writeUInt32LE(4096, 0x38);
  header.writeUInt32LE(0xfffffffe, 0x3c); header.writeUInt32LE(0xfffffffe, 0x44); header.writeUInt32LE(0, 0x48);
  header.writeUInt32LE(0, 0x4c);
  const fat = Buffer.alloc(512, 0xff);
  fat.writeUInt32LE(0xfffffffd, 0); fat.writeUInt32LE(0xfffffffe, 4);
  for (let i = 0; i < sectors; i += 1) fat.writeUInt32LE(i === sectors - 1 ? 0xfffffffe : 3 + i, (2 + i) * 4);
  const directory = Buffer.alloc(512);
  const entry = (at, name, type, start, length) => {
    directory.write(name, at, 'utf16le'); directory.writeUInt16LE((name.length + 1) * 2, at + 0x40); directory[at + 0x42] = type;
    directory.writeUInt32LE(start, at + 0x74); directory.writeUInt32LE(length, at + 0x78);
  };
  entry(0, 'Root Entry', 5, 0xfffffffe, 0);
  entry(128, 'Workbook', 2, 2, size);
  const body = Buffer.alloc(sectors * 512); stream.copy(body);
  return Buffer.concat([header, fat, directory, body]);
}

test('shared strings, continued text, compact numbers and formula results are decoded', () => {
  const file = handBuiltWorkbook();
  assert.deepEqual(readXlsSheetCells(file, 'Data'), [
    ['Date', 'P', 'é月', 'CAPE', 'TR CAP'],
    [2026.12, 7406, 38.33139198],
    [123.45, -5, 1.5]
  ]);
  assert.throws(() => readXlsSheetCells(file, 'Data', { maxStrings: 4 }), /xls_strings_too_many/u);
  assert.throws(() => readXlsSheetCells(file, 'Other'), /xls_sheet_missing/u);
});

test('the real file path reads the spreadsheet with the built-in reader', async () => {
  let call = 0;
  const fetchImpl = async (url) => {
    const response = new Response(call++ === 0 ? page() : fixture);
    Object.defineProperty(response, 'url', { value: url });
    return response;
  };
  const result = await fetchShillerCape({ today: '2026-12-06', fetchImpl });
  assert.deepEqual(result, { value: 38.33, observationMonth: '2026-12', observationDate: '2026-12-01', sourceUrl: fileUrl, sourceTimestamp: null });
});
