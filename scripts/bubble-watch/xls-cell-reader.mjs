// Minimal reader for one worksheet of a legacy Excel file (.xls: OLE2 container + BIFF8).
// It returns numbers and text cells only: no formulas are evaluated, no styles, dates or
// other sheets are interpreted. Everything is bounds-checked and anything unexpected throws,
// so a caller either gets the cells as stored or an error.
//
// The spreadsheet package (xlsx) is deliberately not used here: it is restricted to the two
// manual-file sanitizers (scripts/check-xlsx-security.mjs), and this reader runs on a file
// fetched by an automated workflow.

const fail = (code) => { throw new Error(`xls_${code}`); };
const END_OF_CHAIN = 0xfffffffe;
const FREE_SECTOR = 0xffffffff;

function workbookStream(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 1536) fail('too_small');
  if (bytes.readUInt32LE(0) !== 0xe011cfd0 || bytes.readUInt32LE(4) !== 0xe11ab1a1) fail('not_ole2');
  if (bytes.readUInt16LE(0x1e) !== 9) fail('sector_size_unsupported');
  const sector = 512;
  const sectorAt = (index) => {
    const start = (index + 1) * sector;
    if (!Number.isInteger(index) || index < 0 || start + sector > bytes.length) fail('sector_out_of_range');
    return start;
  };
  const fatSectorCount = bytes.readUInt32LE(0x2c);
  // Up to 109 allocation-table sectors are listed in the header (files up to about 6.8 MB).
  if (fatSectorCount < 1 || fatSectorCount > 109 || bytes.readUInt32LE(0x48) !== 0) fail('allocation_table_unsupported');
  const fat = [];
  for (let i = 0; i < fatSectorCount; i += 1) {
    const start = sectorAt(bytes.readUInt32LE(0x4c + i * 4));
    for (let offset = 0; offset < sector; offset += 4) fat.push(bytes.readUInt32LE(start + offset));
  }
  const chain = (first, limit) => {
    const sectors = [];
    for (let current = first; current !== END_OF_CHAIN; current = fat[current]) {
      if (current === FREE_SECTOR || current >= fat.length || sectors.length >= limit) fail('chain_invalid');
      sectors.push(current);
    }
    return sectors;
  };
  const directory = Buffer.concat(chain(bytes.readUInt32LE(0x30), 64).map(index => bytes.subarray(sectorAt(index), sectorAt(index) + sector)));
  for (let offset = 0; offset + 128 <= directory.length; offset += 128) {
    const nameBytes = directory.readUInt16LE(offset + 0x40);
    if (directory[offset + 0x42] !== 2 || nameBytes < 2 || nameBytes > 64) continue;
    const name = directory.toString('utf16le', offset, offset + nameBytes - 2);
    if (name !== 'Workbook') continue;
    const size = directory.readUInt32LE(offset + 0x78);
    // Streams under 4096 bytes live in a separate mini-stream, which no real data file needs.
    if (size < 4096 || size > bytes.length) fail('workbook_stream_size');
    const sectors = chain(directory.readUInt32LE(offset + 0x74), Math.ceil(size / sector));
    if (sectors.length !== Math.ceil(size / sector)) fail('workbook_stream_truncated');
    return Buffer.concat(sectors.map(index => bytes.subarray(sectorAt(index), sectorAt(index) + sector))).subarray(0, size);
  }
  return fail('workbook_stream_missing');
}

function* records(stream, start) {
  for (let offset = start; ;) {
    if (offset + 4 > stream.length) fail('record_truncated');
    const id = stream.readUInt16LE(offset), length = stream.readUInt16LE(offset + 2);
    if (offset + 4 + length > stream.length) fail('record_truncated');
    yield { id, data: stream.subarray(offset + 4, offset + 4 + length) };
    offset += 4 + length;
    if (id === 0x000a) return; // EOF of this substream
  }
}

// Shared strings: text may continue in following CONTINUE records, where the character
// data restarts with a one-byte encoding flag.
function sharedStrings(chunks, maxStrings) {
  if (!chunks.length) return [];
  let chunk = 0, at = 8;
  const need = (count) => { if (at + count > chunks[chunk].length) fail('strings_truncated'); };
  const nextChunk = () => { chunk += 1; at = 0; if (chunk >= chunks.length) fail('strings_truncated'); };
  const skip = (count) => {
    for (let left = count; left > 0;) {
      if (at === chunks[chunk].length) nextChunk();
      const step = Math.min(left, chunks[chunk].length - at);
      at += step; left -= step;
    }
  };
  if (chunks[0].length < 8) fail('strings_truncated');
  const unique = chunks[0].readUInt32LE(4);
  if (unique > maxStrings) fail('strings_too_many');
  const strings = [];
  for (let index = 0; index < unique; index += 1) {
    if (at === chunks[chunk].length) nextChunk();
    need(3);
    let characters = chunks[chunk].readUInt16LE(at);
    const flags = chunks[chunk][at + 2];
    at += 3;
    let wide = (flags & 1) === 1, runs = 0, extra = 0;
    if (flags & 8) { need(2); runs = chunks[chunk].readUInt16LE(at); at += 2; }
    if (flags & 4) { need(4); extra = chunks[chunk].readUInt32LE(at); at += 4; }
    let text = '';
    while (characters > 0) {
      if (at === chunks[chunk].length) { nextChunk(); need(1); wide = (chunks[chunk][at] & 1) === 1; at += 1; }
      const width = wide ? 2 : 1;
      const count = Math.min(characters, Math.floor((chunks[chunk].length - at) / width));
      if (count === 0) fail('strings_truncated');
      text += chunks[chunk].toString(wide ? 'utf16le' : 'latin1', at, at + count * width);
      at += count * width; characters -= count;
    }
    skip(runs * 4 + extra);
    strings.push(text);
  }
  return strings;
}

function rkValue(raw) {
  let value;
  if (raw & 2) value = raw >> 2;
  else {
    const buffer = Buffer.alloc(8);
    buffer.writeUInt32LE((raw & 0xfffffffc) >>> 0, 4);
    value = buffer.readDoubleLE(0);
  }
  return raw & 1 ? value / 100 : value;
}

export function readXlsSheetCells(bytes, sheetName, { maxRows = 5000, maxColumns = 64, maxStrings = 50000 } = {}) {
  const stream = workbookStream(bytes);
  let sheetOffset = null;
  const stringChunks = [];
  let previous = 0;
  for (const { id, data } of records(stream, 0)) {
    if (id === 0x0085 && data.length >= 8) {
      const length = data[6], wide = (data[7] & 1) === 1;
      if (8 + length * (wide ? 2 : 1) > data.length) fail('sheet_name_truncated');
      const name = data.toString(wide ? 'utf16le' : 'latin1', 8, 8 + length * (wide ? 2 : 1));
      if (name === sheetName) { if (sheetOffset !== null) fail('sheet_ambiguous'); sheetOffset = data.readUInt32LE(0); }
    } else if (id === 0x00fc) stringChunks.push(data);
    else if (id === 0x003c && previous === 0x00fc) { stringChunks.push(data); continue; }
    previous = id;
  }
  if (sheetOffset === null) fail('sheet_missing');
  if (sheetOffset + 4 > stream.length || stream.readUInt16LE(sheetOffset) !== 0x0809) fail('sheet_offset_invalid');
  const strings = sharedStrings(stringChunks, maxStrings);
  const rows = [];
  const put = (row, column, value) => {
    if (row >= maxRows) fail('too_many_rows');
    if (column >= maxColumns) return;
    while (rows.length <= row) rows.push([]);
    const cells = rows[row];
    while (cells.length <= column) cells.push(null);
    cells[column] = value;
  };
  for (const { id, data } of records(stream, sheetOffset)) {
    if (id === 0x0203 && data.length >= 14) put(data.readUInt16LE(0), data.readUInt16LE(2), data.readDoubleLE(6));
    else if (id === 0x027e && data.length >= 10) put(data.readUInt16LE(0), data.readUInt16LE(2), rkValue(data.readInt32LE(6)));
    else if (id === 0x00bd && data.length >= 12) {
      const row = data.readUInt16LE(0), first = data.readUInt16LE(2), count = (data.length - 6) / 6;
      if (!Number.isInteger(count)) fail('cell_record_invalid');
      for (let i = 0; i < count; i += 1) put(row, first + i, rkValue(data.readInt32LE(4 + i * 6 + 2)));
    } else if (id === 0x0006 && data.length >= 14) {
      // A formula's stored result. 0xFFFF in the last two bytes marks a non-numeric result.
      if (data.readUInt16LE(12) !== 0xffff) put(data.readUInt16LE(0), data.readUInt16LE(2), data.readDoubleLE(6));
    } else if (id === 0x00fd && data.length >= 10) {
      const index = data.readUInt32LE(6);
      if (index >= strings.length) fail('string_index_invalid');
      put(data.readUInt16LE(0), data.readUInt16LE(2), strings[index]);
    } else if (id === 0x0204 && data.length >= 9) {
      // Text stored in the cell record itself instead of the shared-string table.
      const length = data.readUInt16LE(6), width = (data[8] & 1) === 1 ? 2 : 1;
      if (9 + length * width > data.length) fail('cell_record_invalid');
      put(data.readUInt16LE(0), data.readUInt16LE(2), data.toString(width === 2 ? 'utf16le' : 'latin1', 9, 9 + length * width));
    }
  }
  return rows;
}
