// Offline: reduce one preselected historical opportunity on fixed land support.
// The caller must establish the mask edition, per-unit registration and QA.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const NASA_MASKS = new Set(['VJ114IMG.002', 'VJ214IMG.002']);
const MASK_GAPS = { 0: 'unprocessed', 1: 'bowtie_deleted', 2: 'glint', 3: 'water',
  4: 'cloud', 6: 'unclassified' };
const validId = id => typeof id === 'string' && id.length > 0 && id === id.trim();

export function reduceOpportunity({ product, passId, support, observations }) {
  if (!NASA_MASKS.has(product)) throw new Error('Unsupported fire-mask edition');
  if (!validId(passId)) throw new Error('Expected preselected pass ID');
  if (!Array.isArray(support) || !support.length || !Array.isArray(observations)) {
    throw new Error('Expected nonempty fixed support and an observations array');
  }
  const weights = new Map();
  let totalArea = 0;
  for (const { id, area } of support) {
    if (!validId(id) || weights.has(id) || !Number.isSafeInteger(area) || area < 1) {
      throw new Error('Invalid or duplicate fixed support unit');
    }
    weights.set(id, area);
    totalArea += area;
    if (!Number.isSafeInteger(totalArea)) throw new Error('Fixed support area overflow');
  }
  const areas = { detected: 0, no_reported_detection: 0, uncertain: 0,
    unregistered: 0, qa_unverified: 0, missing: totalArea,
    ...Object.fromEntries(Object.values(MASK_GAPS).map(reason => [reason, 0])) };
  const seen = new Set();
  for (const { id, passId: observedPass, classCode, registrationVerified, qaPassed } of observations) {
    if (observedPass !== passId) throw new Error('Observation belongs to a different pass');
    if (!weights.has(id) || seen.has(id)) throw new Error('Unknown or duplicate observed unit');
    if (!Number.isInteger(classCode) || classCode < 0 || classCode > 9) {
      throw new Error('Invalid fire-mask class');
    }
    seen.add(id);
    const state = registrationVerified !== true ? 'unregistered'
      : (MASK_GAPS[classCode] ?? (qaPassed !== true ? 'qa_unverified'
        : classCode >= 8 ? 'detected' : classCode === 7 ? 'uncertain' : 'no_reported_detection'));
    areas[state] += weights.get(id);
    areas.missing -= weights.get(id);
  }
  const assessableArea = areas.detected + areas.no_reported_detection + areas.uncertain;
  const coverage = assessableArea === totalArea ? 'complete' : assessableArea ? 'partial' : 'unknown';
  const signal = areas.detected ? 'detected' : areas.uncertain ? 'uncertain'
    : coverage === 'complete' ? 'no_reported_detection' : 'undetermined';
  return { product, passId, signal, coverage, totalArea, assessableArea, areas };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3) throw new Error('Usage: node reduce-thermal-opportunity.mjs input.json');
  console.log(JSON.stringify(reduceOpportunity(JSON.parse(readFileSync(process.argv[2], 'utf8'))), null, 2));
}
