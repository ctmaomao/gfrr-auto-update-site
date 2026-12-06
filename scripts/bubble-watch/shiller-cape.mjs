// Shiller CAPE from Robert Shiller's own online data (shillerdata.com).
// The site links one spreadsheet, ie_data.xls, whose "Data" sheet has one row per month.
// The link changes with every upload, so it is read from the page each time.
// The value is monthly: the latest row is the current month, or the previous month in the
// days before the file is updated. Anything older is refused.

import { readXlsSheetCells } from './xls-cell-reader.mjs';

export const SHILLER_PAGE_URL = 'https://shillerdata.com/';
// The site id on the CDN host is not pinned: only a link found on the shillerdata.com page is used,
// and two different links are refused.
const FILE_LINK = /(?:https:)?\/\/img1\.wsimg\.com\/blobby\/go\/[0-9a-f-]{36}\/downloads\/[0-9a-f-]{36}\/ie_data\.xls(?=[?"'\s<])/giu;
const PAGE_MAX_BYTES = 2 * 1024 * 1024;
const FILE_MAX_BYTES = 8 * 1024 * 1024;

export function extractShillerDataUrl(html) {
  const urls = new Set([...String(html).matchAll(FILE_LINK)].map(match => `https:${match[0].replace(/^https:/iu, '')}`));
  if (urls.size !== 1) throw new Error('cape_file_link_ambiguous');
  return [...urls][0];
}

// 2026.1 is October (the sheet stores year.month as a number), 2026.01 is January.
function monthIndex(value) {
  const year = Math.floor(value);
  const month = Math.round((value - year) * 100);
  if (!(year > 1870 && year < 2200) || month < 1 || month > 12) throw new Error('cape_row_date_invalid');
  return year * 12 + (month - 1);
}

export function parseShillerCapeRows(rows, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(String(today)) || !Number.isFinite(Date.parse(today))) throw new Error('cape_check_date_invalid');
  if (!Array.isArray(rows)) throw new Error('cape_sheet_invalid');
  const headerAt = rows.findIndex(row => Array.isArray(row) && row[0] === 'Date' && row[1] === 'P');
  if (headerAt < 0) throw new Error('cape_header_missing');
  const columns = rows[headerAt].flatMap((cell, index) => (typeof cell === 'string' && cell.trim() === 'CAPE' ? [index] : []));
  if (columns.length !== 1) throw new Error('cape_column_ambiguous');
  const column = columns[0];
  const data = rows.slice(headerAt + 1)
    .filter(row => Array.isArray(row) && typeof row[0] === 'number' && typeof row[column] === 'number');
  if (data.length < 120) throw new Error('cape_history_too_short');
  const last = data.at(-1);
  const lastMonth = monthIndex(last[0]);
  if (lastMonth !== monthIndex(data.at(-2)[0]) + 1) throw new Error('cape_rows_not_consecutive');
  const value = last[column];
  if (!(value > 5 && value < 100)) throw new Error('cape_value_invalid');
  // A guard against a damaged cell. In the file's history since 1881 only August 1932 moved more
  // than 35% from the month before (the largest move since 1950 is 19.5%, October 2008). A real
  // move of that size would make the builder fall back and the source audit turn red.
  const previousValue = data.at(-2)[column];
  if (!(Math.abs(value / previousValue - 1) <= 0.35)) throw new Error('cape_value_jump');
  const todayMonth = Number(today.slice(0, 4)) * 12 + (Number(today.slice(5, 7)) - 1);
  const lagMonths = todayMonth - lastMonth;
  if (lagMonths < 0) throw new Error('cape_observation_future');
  if (lagMonths > 1) throw new Error('cape_observation_stale');
  const observationMonth = `${Math.floor(lastMonth / 12)}-${String((lastMonth % 12) + 1).padStart(2, '0')}`;
  return { value: Number(value.toFixed(2)), observationMonth, observationDate: `${observationMonth}-01` };
}

const readWorkbookRows = (bytes) => readXlsSheetCells(bytes, 'Data');

async function download(url, { fetchImpl, timeoutMs, userAgent, maxBytes, host }) {
  const controller = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(new Error('cape_source_timeout')); }, timeoutMs);
  });
  try {
    return await Promise.race([deadline, (async () => {
      const response = await fetchImpl(url, { signal: controller.signal, redirect: 'follow', headers: { 'User-Agent': userAgent } });
      if (!response.ok) throw new Error(`cape_source_http_${response.status}`);
      if (response.url && new URL(response.url).hostname !== host) throw new Error('cape_source_redirected');
      if (Number(response.headers?.get('content-length')) > maxBytes) throw new Error('cape_source_size');
      // Read in pieces and stop at the cap, so an oversized or endless body is never held in memory.
      const chunks = [];
      let length = 0;
      for await (const chunk of response.body ?? []) {
        length += chunk.byteLength;
        if (length > maxBytes) throw new Error('cape_source_size');
        chunks.push(chunk);
      }
      return { bytes: Buffer.concat(chunks, length), lastModified: response.headers?.get('last-modified') || null };
    })()]);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

export async function fetchShillerCape({ today, fetchImpl = fetch, timeoutMs = 30000, userAgent = 'gfrr-bubble-watch/1.0', readRows = readWorkbookRows } = {}) {
  const page = await download(SHILLER_PAGE_URL, { fetchImpl, timeoutMs, userAgent, maxBytes: PAGE_MAX_BYTES, host: 'shillerdata.com' });
  const sourceUrl = extractShillerDataUrl(page.bytes.toString('utf8'));
  const file = await download(sourceUrl, { fetchImpl, timeoutMs, userAgent, maxBytes: FILE_MAX_BYTES, host: 'img1.wsimg.com' });
  const observation = parseShillerCapeRows(await readRows(file.bytes), today);
  // The upload date of the file dates the observation when it falls in the reported month;
  // otherwise only the month is known and its first day is used.
  const modified = file.lastModified ? Date.parse(file.lastModified) : NaN;
  const sourceTimestamp = Number.isFinite(modified) ? new Date(modified).toISOString() : null;
  const uploaded = sourceTimestamp?.slice(0, 10);
  const observationDate = uploaded && uploaded.startsWith(observation.observationMonth) && uploaded <= today ? uploaded : observation.observationDate;
  return { ...observation, observationDate, sourceUrl, sourceTimestamp };
}
