import { readJson } from './lib/check-script-helpers.mjs';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FINAL_BIAS_VALUES } from './oil-directional/odp-classifier.mjs';

const ROOT = process.cwd();
const RENDERER_PATH = 'scripts/modules/renderOilDirectional.js';
const ODP_DATA_PATH = 'data/oil-directional-pressure.json';

const errors = [];

function fail(message) {
  errors.push(message);
}

function readText(relativePath) {
  return readFileSync(resolve(ROOT, relativePath), 'utf8');
}

function parseMapKeys(source, mapName) {
  const match = source.match(new RegExp(`const ${mapName} = \\{([\\s\\S]*?)\\};`));
  if (!match) {
    fail(`${mapName} map not found in ${RENDERER_PATH}`);
    return [];
  }
  return [...match[1].matchAll(/^\s*([A-Za-z0-9_]+)\s*:/gm)].map((item) => item[1]);
}

function parseSwitchCaseKeys(source, functionName) {
  const match = source.match(new RegExp(`function ${functionName}\\([\\s\\S]*?\\n\\}`));
  if (!match) {
    fail(`${functionName} not found in ${RENDERER_PATH}`);
    return [];
  }
  return [...match[0].matchAll(/case '([^']+)':/g)].map((item) => item[1]);
}

function assertExactEnumSet(label, observed, expected) {
  const observedSet = new Set(observed);
  const expectedSet = new Set(expected);
  for (const value of expectedSet) {
    if (!observedSet.has(value)) fail(`${label} missing finalBias enum: ${value}`);
  }
  for (const value of observedSet) {
    if (!expectedSet.has(value)) fail(`${label} has unknown finalBias enum: ${value}`);
  }
}

function validateFinalBiasMatrix() {
  const renderer = readText(RENDERER_PATH);
  const oilData = readJson(ODP_DATA_PATH);
  assertExactEnumSet('FINAL_BIAS_ZH', parseMapKeys(renderer, 'FINAL_BIAS_ZH'), FINAL_BIAS_VALUES);
  assertExactEnumSet('FINAL_BIAS_TONE', parseMapKeys(renderer, 'FINAL_BIAS_TONE'), FINAL_BIAS_VALUES);
  assertExactEnumSet('buildHeadline switch', parseSwitchCaseKeys(renderer, 'buildHeadline'), FINAL_BIAS_VALUES);
  if (!FINAL_BIAS_VALUES.includes(oilData.finalBias)) {
    fail(`production ODP finalBias is outside classifier enum: ${oilData.finalBias}`);
  }
  if (!FINAL_BIAS_VALUES.includes(oilData?.interpretation?.finalBias)) {
    fail(`production ODP interpretation.finalBias is outside classifier enum: ${oilData?.interpretation?.finalBias}`);
  }
  if (oilData.finalBias !== oilData?.interpretation?.finalBias) {
    fail(`production ODP finalBias mismatch: ${oilData.finalBias} vs ${oilData?.interpretation?.finalBias}`);
  }
}

validateFinalBiasMatrix();

if (errors.length > 0) {
  console.error('Oil Directional Pressure QA matrix check FAILED:');
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}

console.log(`Oil Directional Pressure QA matrix: PASS (${FINAL_BIAS_VALUES.length} finalBias enums)`);
