# GDELT Web NGrams Display Fallback Production Display Write

P56 writes one scoped production display-only cache field:

`data/oil-news-event-watch.json.sourceCaches.gdeltWebNgramsFallback`

The field contract is `gdelt-web-ngrams-display-fallback-cache-v1`, with display
mode `aggregate_source_health_only_no_headlines`.

> 2026-12-26: the manual writer and its check named below were removed from main (tag
> `archive/pre-r5b-2026-12-26`). The live cache is attached by the daily Oil News build.

## Status

- Phase: `p56_display_only_fallback_production_display_write`
- Writer command:
  `write:gdelt-web-ngrams-display-fallback-production-cache`
- Check command:
  `check:gdelt-web-ngrams-display-fallback-production-display-write`
- Production field path:
  `sourceCaches.gdeltWebNgramsFallback`
- Production write approval: `productionDataWriteApproved=true`

## Scope

P56 only attaches a compact cache derived from the P55-reviewed candidate:

- sample gate counts;
- selected timestamp count and observation window;
- source health state;
- GDELT DOC relief role;
- cache limitation text.

The writer preserves all existing Oil News fields and only replaces the
`sourceCaches.gdeltWebNgramsFallback` object.

## Boundaries

The production field keeps:

- `frontendDisplayApproved=false`
- `workflowAutomationApproved=false`
- `liveFetchApproved=false`
- `apiKeyReadApproved=false`
- `currentSignalEnhancement=false`
- `eventConfirmationSource=false`
- `headlineSource=false`
- `oilDirectionInput=false`
- `eligibleForScoring=false`

It must not contain raw article titles, URLs, snippets, bodies, raw responses,
title hashes, provider payloads, credentials, request headers, or source URLs.

It does not confirm a chokepoint closure/reopening, tanker-flow fact, facility
incident, sanctions impact, supply interruption, oil direction, or oil-price
forecast. It does not feed ODP `finalBias`, values, scoring, decision,
execution, position, Brent promotion, Global Risk Heatmap, or cross-validation.

## Future Work

Frontend rendering and workflow automation remain separate reviewed changes.
P63 subsequently approved only the aggregate source-health frontend row; see
`docs/GDELT_WEB_NGRAMS_FRONTEND_AGGREGATE_HEALTH.md`. Workflow automation,
live fetch, current-signal enhancement, event confirmation, headlines, and
scoring remain unapproved.
