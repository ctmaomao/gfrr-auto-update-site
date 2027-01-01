import fs from 'node:fs';

// Outcomes that publish nothing and need nobody: the page keeps its rule-based text and the next
// scheduled run tries again within the same weekly limit. Key, budget and unknown errors stay failures.
const WAITS = Object.freeze({
  provider_output_contract_invalid: '稿件没有通过内容检查',
  invalid_provider_json: '初稿格式不完整',
  provider_output_truncated: '初稿写到一半被截断',
  provider_completion_invalid: 'AI 服务没有返回完整初稿',
  provider_timeout: 'AI 服务超时',
  provider_unavailable: 'AI 服务暂时不可用',
  provider_transport_error: '没有连上 AI 服务'
});

/** Tells later workflow steps whether there is a draft to review. Returns false when the run must fail. */
export function recordDraftOutcome(category, { reason = '', outputFile = process.env.GITHUB_OUTPUT, log = console.log } = {}) {
  const accepted = category === null;
  if (outputFile) fs.appendFileSync(outputFile, `draft_accepted=${accepted}\n`);
  if (accepted) return true;
  if (!Object.hasOwn(WAITS, category)) return false;
  log(`::warning title=这次没有发布 AI 点评::${WAITS[category]}（${reason || category}）。页面其他内容照常，下次定时会再试。`);
  return true;
}
