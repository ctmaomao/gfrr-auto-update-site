export const EXTERNAL_AI_LEGACY_PRODUCTION_CONTRACT = {
  schemaVersion: 'v28.0L-external-ai-production-1',
  sourceMode: 'manual_local_compact',
  inputSource: 'local_compact',
  sourceSemantics: 'site_structured_data_compact_summary',
  requiredAuditFlags: ['site_structured_data_only'],
};

export const EXTERNAL_AI_ANALYST_PRODUCTION_CONTRACT = {
  schemaVersion: 'v28.0L-external-ai-production-analyst-1',
  sourceMode: 'manual_analyst_compact_v1',
  inputSource: 'analyst_compact_v1',
  sourceSemantics: 'site_structured_analyst_evidence_pack_v1',
  requiredAuditFlags: ['site_structured_data_only', 'analyst_compact_v1'],
  maxConfidenceScore: 45,
};

export const EXTERNAL_AI_PRODUCTION_MODEL = 'deepseek-v4-flash';

export const EXTERNAL_AI_PRODUCTION_CONTRACTS = [
  EXTERNAL_AI_LEGACY_PRODUCTION_CONTRACT,
  EXTERNAL_AI_ANALYST_PRODUCTION_CONTRACT,
];

export const ALLOWED_EXTERNAL_AI_PRODUCTION_SCHEMA_VERSIONS = new Set(
  EXTERNAL_AI_PRODUCTION_CONTRACTS.map((contract) => contract.schemaVersion),
);

export function resolveExternalAiProductionContract(layer) {
  for (const contract of EXTERNAL_AI_PRODUCTION_CONTRACTS) {
    if (
      layer?.schemaVersion === contract.schemaVersion &&
      layer?.sourceMode === contract.sourceMode &&
      layer?.inputSource === contract.inputSource &&
      layer?.sourceSemantics === contract.sourceSemantics
    ) {
      return contract;
    }
  }
  return null;
}
