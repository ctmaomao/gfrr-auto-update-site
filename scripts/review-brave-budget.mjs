import { keyFingerprint } from './lib/free-search-ledger.mjs';

// Offline diagnostic for the Brave identity pin: prints the fingerprints of the configured
// keys, never the keys. It sends no request and reads no ledger. The project ledger and its
// grant commands were removed on 2026-12-06 (production admission is the provider gate in
// scripts/lib/brave-provider-cap.mjs plus Brave's own Free credits only hard stop).
const args = process.argv.slice(2);
try {
  if (args.length !== 1 || args[0] !== '--key-fingerprints') throw new Error('brave_budget_arguments_invalid');
  const variables = {}, combined = new Set();
  for (const name of ['BRAVE_API_KEYS', 'BRAVE_API_KEY']) {
    const keys = [...new Set(String(process.env[name] || '').split(/[\n,;]+/u).map(value => value.trim()).filter(Boolean))];
    // The CEO consumer also splits internal whitespace. Refuse ambiguous
    // configuration rather than attest a different production key set.
    if (keys.some(value => /\s/u.test(value))) throw new Error('brave_budget_key_parsing_ambiguous');
    const fingerprints = keys.map(keyFingerprint);
    variables[name] = { fingerprints, count: fingerprints.length, missing: fingerprints.length === 0 };
    for (const fingerprint of fingerprints) combined.add(fingerprint);
  }
  console.log(JSON.stringify({ operation: 'offline_key_fingerprints', variables,
    combined: { fingerprints: [...combined], count: combined.size, missing: combined.size === 0 }, searches: 0, ledgerReads: 0, writes: 0 }));
} catch (error) {
  console.error(/^brave_budget_[a-z_]+$/u.test(error?.message || '') ? error.message : 'brave_budget_review_failed');
  process.exitCode = 1;
}
