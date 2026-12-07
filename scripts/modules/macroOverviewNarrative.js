// scripts/modules/macroOverviewNarrative.js
// Display-only text helpers for Macro Risk Overview: repo-spread evidence wording and the
// recorded score attribution. They never write data or affect scoring / decisions.
// The local narrative planner that used to live here (macro-overview-narrative-v1) was
// retired: the hero is drawn by renderOfrPrimary.js since the OFR primary migration.

const REPO_REGIMES = new Set(['正常', '轻微偏离', '压力', '危机水平']);

export function classifyRepoEvidence(fedLiquidity = {}) {
  const spread = fedLiquidity?.bgcrSofrSpread;
  const regime = fedLiquidity?.repoSpreadRegime;
  const sameDay = fedLiquidity?.repoSpreadDateStatus?.bgcrSofr === 'same_day';
  if (!Number.isFinite(spread) || !sameDay || !REPO_REGIMES.has(regime)) {
    return { status: 'pending', spreadBp: null, regime: null };
  }
  return {
    status: regime === '正常' ? 'confirmed_normal' : 'confirmed_stress',
    spreadBp: +(spread * 100).toFixed(1),
    regime,
  };
}

export function repoEvidenceLabel(fedLiquidity = {}) {
  const evidence = classifyRepoEvidence(fedLiquidity);
  return evidence.status === 'pending' ? '待核验' : evidence.regime;
}

export function repoEvidenceNote(fedLiquidity = {}) {
  const evidence = classifyRepoEvidence(fedLiquidity);
  if (evidence.status === 'pending') {
    return '该回购利差待核验：值缺失或非同一观测日，不能确认正常或压力。';
  }
  if (evidence.status === 'confirmed_normal') {
    return '该回购利差处于既有正常档；仅描述该利差，不代表三层整体或历史事件。';
  }
  return `该回购利差处于既有「${evidence.regime}」档；仅描述该利差，不代表三层整体或历史事件。`;
}

// Display only the producer's recorded decomposition. Inconsistent or missing
// metadata must not be reconstructed from module scores in the frontend.
export function scoreDecompositionText(radarData) {
  const tail = radarData?.tailRiskOverlay;
  const transport = radarData?.transportShockScoringImpact;
  const values = [radarData?.score, tail?.baseScore, tail?.adjustedScore, tail?.scoreAdd];
  if (!values.every(value => Number.isFinite(value) && value >= 0 && value <= 100)
    || tail.adjustedScore - tail.baseScore !== tail.scoreAdd
    || tail.applied !== (tail.scoreAdd > 0)) return '分数组成待确认。';
  const contribution = transport === undefined ? 0 : transport?.contributionPct;
  if (!Number.isFinite(contribution) || contribution < 0 || contribution > 3
    || tail.adjustedScore + contribution !== radarData.score
    || (transport !== undefined && (transport?.scoreBeforeTransport !== tail.adjustedScore
      || transport?.scoreAfterTransport !== radarData.score))) return '分数组成待确认。';
  const tailText = tail.applied ? `尾部风险规则升档 +${tail.scoreAdd} 至 ${tail.adjustedScore}` : '未触发尾部升档';
  const transportText = contribution > 0 ? `,运输冲击 +${contribution}` : '';
  return `六模块基础分 ${tail.baseScore},${tailText}${transportText}。`;
}

// A short attribution beside the published score, using recorded contributions
// only. Legacy payloads without transport metadata retain an unknown breakdown.
export function scoreAttributionText(radarData) {
  if (!radarData?.transportShockScoringImpact
    || scoreDecompositionText(radarData) === '分数组成待确认。') return '分数组成待确认。';
  const tail = radarData.tailRiskOverlay;
  return `基础分 ${tail.baseScore} + 尾部调整 ${tail.scoreAdd} + 运输贡献 ${radarData.transportShockScoringImpact.contributionPct} = 综合分 ${radarData.score}。`;
}
