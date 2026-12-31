# Architecture Decision Records (ADR)

> 每个重大决策一个文件，保留原理由和范围。改变决策需新 ADR 并注明明确替代关系；拼写、坏链接、经证实的合并状态及带依据的纠错可就地维护，不必为普通文档修正新增 ADR。
> 新决策按实际阶段标为 Proposed / Accepted，不能在尚未审阅时预填 Accepted。历史段落和当时的 pending 不是今天的状态，当前任务查 PROJECT_BACKLOG，实际整合查 PR/main。通用审查主体按 ADR-0092；不能把真实人工来源事实改成 AI 已完成。
>
> 格式参考 Michael Nygard ADR 模板。每个决策包含:Context / Decision / Consequences / Status。

## Active

- [ADR-0111 — Brave shared free-only admission](0111-brave-shared-free-only.md): historical ledger design (distinct evidence-bound v2 grants). The ledger code was deleted on 2026-12-06; production admission is the identity pin plus the account's Free credits only hard stop in `scripts/lib/brave-provider-cap.mjs`. Kept for the identity-pin format and the decision record.

- [ADR-0109 — Macro budget pause notifications](0109-macro-budget-pause-notifications.md): explicitly classify only automatic dual-empty monthly configuration as a no-side-effect skip; preserve real failures and verify upstream job evidence before suppressing Pages/EdgeOne publication. Proposed, independent review and runtime acceptance pending.

- [ADR-0106 — Bubble evidence semantics](0106-bubble-evidence-semantics.md): correct RPO/pipeline/proxy labels and percentage-point units without score changes; bind new timeline rows to explicit report/observation dates. Local implementation, independent final-tree review and coordinated integration pending.

本索引按决策主题导航，不把每条旧“pending/local-only”当作全局禁令。明确的后续修订、当前有效授权和实际验收仍须逐项核对；状态更新不新增来源、费用或发布权限。

- [ADR-0099 — Shared editorial news hygiene](0099-shared-editorial-news-hygiene.md): reject mixed/navigation snippets and syndicated false corroboration in Bubble and Macro; additive input guards, unchanged budgets and historical metadata boundaries.

- [ADR-0095 — Full free-only Bubble refresh](0095-bubble-full-free-refresh.md): isolated manual workflow, unchanged original schedule, disabled Wind and no paid editorial trigger; local implementation, independent review and coordinated activation pending.

- [ADR-0093 — Bubble editorial proof preservation](0093-bubble-editorial-proof-preservation.md): preserve the registered NVIDIA proof through compact projection and make the ledger regression deterministic; strict validators, production data and no-retry boundaries unchanged.

- [ADR-0092 — Delegated AI review](0092-delegated-ai-review.md): merged #514; independent AI review replaces generic human-only review and repeated same-scope confirmation, with unchanged authorization boundaries and quality gates.

- [ADR-0090 — Shared editorial cap and free search](0090-shared-editorial-budget-and-free-search.md): owner-authorized CNY 5 shared article cap, verified search allowance and narrow CEO Wind fallback retirement; push/PR, independent AI review and checked serial publication authorized, operational activation evidence pending.

- [ADR-0087 — Oil-pressure evidence simplification](0087-oil-pressure-evidence-simplification.md): verified local evidence qualification and narrow non-predictive display contract; historical local receipt retained; current task/publication status must be checked against subsequent PRs. ADR-0086 was reserved by the separate PR #503.

- [ADR-0085 — Oil-news completion publication tail](0085-oil-news-publication-completion.md): append the existing producer completion while preserving main/success, quota and immutable checked-source guards; local implementation only, separate release approval pending.

- [ADR-0084 — NVIDIA same-period evidence](0084-nvda-period-qualified-ratio.md): owner-authorized local implementation; narrow r5 gap, independent review and publication pending.

- [ADR-0083 — Bubble October quarterly source continuation](0083-bubble-october-capex-source-continuation.md): separately reviewed fixed-four source/checker admission; legacy/runtime selection remains unchanged until a subsequent activation PR; ABS stays pending, no paid calls.

- [ADR-0082 — GDELT index wait and complete-day checkpoints](0082-gdelt-index-wait-and-day-checkpoints.md): owner-authorized free-only recovery; wait within the original budget, retain validated days without relaxing publication gates, review/CI and two-site verification required.

- [ADR-0081 — Bubble editorial claim-local reference consistency](0081-bubble-editorial-reference-consistency.md): owner-authorized offline repair and code release; only uniquely registered same-claim indicator/reference pairs may be completed, strict validators unchanged; no paid rerun or artifact promotion.

- [ADR-0080 — OFR主压力读数迁移提案](0080-ofr-primary-pressure-migration.md): #491/#492 已整合 OFR 主读数和旧公开建议退役；旧七候选研究协议保留，原准备阶段文字不是当前未接入状态。

- [ADR-0079 — Bubble SEC declared-contact production wiring](0079-bubble-sec-declared-contact-production-wiring.md): separate production wiring PR after #487; owner-designated Codex review; runtime acceptance pending.

- [ADR-0078 — ESLint minimatch security override](0078-eslint-minimatch-security-override.md): CI blocker repair; development-only dependency override; audit/syntax/full checks pass; owner-designated Codex review before merge.

- [ADR-0077 — Matrix repo-spread evidence qualification](0077-matrix-repo-evidence-qualification.md): owner-authorized implementation (H contract, issue #483); owner-selected Codex+DeepSeek cross-AI review (not human review); implementation in progress; not Accepted.

- [ADR-0076 — Repo spread basis-point display unit correction](0076-repo-spread-bp-unit.md): owner-authorized implementation (D0 unit-contract); owner-selected Codex+DeepSeek cross-AI pre-merge review (not human review); not Accepted.

- [ADR-0075 — Repo spread null wording contract](0075-repo-spread-null-wording.md): owner-authorized implementation (B design r2); pre-merge review by owner-selected Codex+DeepSeek cross-AI review (not human review); not Accepted.

- [ADR-0074 — NFCI direction contract correction](0074-nfci-direction-contract.md): owner-authorized implementation; owner-selected Codex+DeepSeek cross-AI pre-merge review complete (not human review); PR #475 merged at 8c2622ff; not Accepted.

- [ADR-0073 — Main radar pressure display labels](0073-main-radar-pressure-display-labels.md): owner-authorized dedicated label-contract migration; ADR design independently reviewed, implementation review required before integration.

- [ADR-0072 — Latest quarterly capex panel](0072-bubble-quarterly-capex-panel.md): owner-authorized source/association contract; independent review required before runtime.

| # | 标题 | 状态 |
|---|---|---|
| [ADR-0069](0069-bubble-qualified-evidence-and-score-bounds.md) | Bubble 四项证据资格与固定分母区间 | Owner-authorized implementation; contract review pending |
| [ADR-0068](0068-bubble-claim-numeric-equivalence.md) | Bubble 金融数字依据与提示分级 | Owner-authorized repair; independent contract review required |
| [ADR-0067](0067-baltic-public-ticker.md) | 公开 Baltic 聚合指数与准确来源迁移 | Owner-authorized; independent contract review before runtime |
| [ADR-0066](0066-pages-publication-coalescing.md) | 同一 main 源码的保守 Pages 发布去重 | Owner-authorized; independent publication review required |
| [ADR-0065](0065-node24-cache-action.md) | World Order 缓存 Action 固定 Node 24 版本 | Owner-authorized; independent checker review required |
| [ADR-0062](0062-bubble-editorial-attributed-media.md) | Bubble 周度专业媒体归因与有限证据简版 | Owner-approved implementation baseline; independent review required |
| [ADR-0061](0061-csp-optional-report-uri.md) | Optional CSP report-uri with one exact receiver endpoint | Local implementation authorized; independent contract review required; production activation excluded |
| [ADR-0060](0060-budget-hold-explicit-skip.md) | Pre-network search budget holds are explicit editorial skips | Owner-authorized implementation; amends the ADR-0059 readiness clause; independent review required |
| [ADR-0059](0059-tavily-runtime-budget.md) | Shared Tavily runtime usage ledger and budget | Implementation and publication authorized; independent review pending |
| [ADR-0058](0058-retire-expired-editorial-recovery.md) | Retire expired editorial recovery and reconcile current handoff | Owner-authorized simplification; independent review required |
| [ADR-0056](0056-acled-split-cadence.md) | ACLED Monday/Wednesday/Friday split cadence | Accepted; narrow recurring-cadence supersession of ADR-0055 |
| [ADR-0055](0055-acled-weekly-automation.md) | ACLED protected automatic acquisition/publication | Accepted; recurring cadence updated by ADR-0056 |
| [ADR-0057](0057-publication-current-main-and-odp-tail.md) | Checked latest-main Pages and bounded ODP publication trigger | Owner-authorized remediation; independent review required |
| [ADR-0053](0053-pressure-score-remediation.md) | Pressure baseline unit correction and response diagnostics | Accepted |
| [ADR-0054](0054-acled-private-batch-acceptance.md) | One private ACLED batch acceptance | Accepted; implementation review required |
| [ADR-0050](0050-bubble-editorial-followup.md) | Bubble editorial bounded midweek follow-up | Accepted |
| [ADR-0001](0001-zero-dependencies.md) | Zero production dependencies | Accepted |
| [ADR-0002](0002-worker-first-realtime.md) | Worker-first realtime as main runtime path | Accepted |
| [ADR-0003](0003-secondary-does-not-affect-scoring.md) | Secondary diagnostics do not affect scoring | Accepted |
| [ADR-0004](0004-world-order-is-overlay-not-risk-module.md) | World Order is regime overlay, not 7th risk module | Accepted |
| [ADR-0005](0005-console-log-in-scripts-is-feature.md) | `console.log` in `scripts/` is feature, not debug residue | Accepted |
| [ADR-0006](0006-isoweek-keyed-merge-for-qqq.md) | QQQ weekly history uses isoWeek-keyed merge (M-62) | Accepted |
| [ADR-0007](0007-effective-display-inputs-canonical.md) | `effectiveDisplayInputs` is the canonical current-value source | Accepted |
| [ADR-0008](0008-external-ai-read-only.md) | External AI is read-only display layer | Accepted |
| [ADR-0009](0009-brent-freshness-gated-promotion.md) | Brent promotion is freshness-gated (FRED anchor + Yahoo + TE) | Accepted |
| [ADR-0010](0010-node-24-only.md) | Node.js 24 only across CI and local | Accepted |
| [ADR-0011](0011-paper-not-dashboard-design.md) | UI is editorial paper aesthetic, not SaaS dashboard | Accepted |
| [ADR-0012](0012-check-all-composed-in-package-json.md) | `check:all` is composed in `package.json`, not separate config | Accepted |
| [ADR-0013](0013-dev-dependencies-allowed-for-local-tools.md) | devDependencies allowed for local development tools | Accepted |
| [ADR-0014](0014-design-md-is-ia-ground-truth.md) | DESIGN.md §4.1 is the IA ground truth; appendix sections have content boundaries | Accepted |
| [ADR-0015](0015-move-bond-volatility-structural-gate.md) | MOVE (债券/利率波动率) enters via structural gating, not a 7th risk module | Accepted |
| [ADR-0016](0016-bubble-watch-second-page.md) | AI 泡沫监测作为第二独立页面 + 自有周更数据管线 (display-only) | Accepted |
| [ADR-0017](0017-main-score-wind-fallback-policy.md) | Wind paid fallback may enter main radar scoring only through source arbitration and replay gates | Accepted |
| [ADR-0018](0018-m94-path-c-static-frontend-runtime.md) | M-94 Path C frontend consumes static daily snapshot | Accepted |
| [ADR-0019](0019-bubble-watch-v2-core-shadow-scoring.md) | Bubble Watch v2 使用固定 Core-23 + Shadow-4 | Accepted |
| [ADR-0020](0020-web-ngrams-primary-article-discovery.md) | Web NGrams as the primary Oil News article-discovery candidate | Accepted |
| [ADR-0021](0021-bubble-watch-weekly-editorial-read-only.md) | Bubble Watch weekly AI editorial is an independent read-only display layer | Accepted |
| [ADR-0022](0022-macro-risk-editorial-integrated-overview.md) | Macro Risk AI editorial is integrated into the main overview | Accepted |
| [ADR-0023](0023-macro-overview-narrative-first-evidence-on-demand.md) | Macro overview uses a narrative-first, evidence-on-demand reading path | Accepted |

## Pending human review

| # | 标题 | 状态 |
|---|---|---|
| [ADR-0024](0024-agent-domain-authority.md) | Domain assertions follow delegated authority | Implementation authorized; pending independent merge review |

| [ADR-0025](0025-proportionate-validation.md) | Proportionate local validation | Owner-authorized local implementation; pending merge review |

| [ADR-0026](0026-tiered-git-authorization.md) | Tiered Git authorization | Owner accepted; reviewer/confirmation policy partially superseded by ADR-0092 |

| [ADR-0027](0027-design-document-consistency.md) | Scoped design-document consistency correction; partial supersession of ADR-0011/0014 enforcement references | Owner authorized; independent merge review retained |

| [ADR-0028](0028-energy-record-assertion-location.md) | Historical Energy/Transport assertions follow their records | Owner authorized; independent checker merge review retained |

| [ADR-0029](0029-web-ngrams-shadow-claim-guards.md) | Web shadow claim guards and same-definition requalification | Merged PR #307 after owner-authorized AI review, exception limited to #307 |

| [ADR-0030](0030-web-ngrams-event-support-provenance.md) | Web event-candidate matching and sanitized support provenance | Merged PR #308 after owner-authorized AI review, exception limited to #308 |

| [ADR-0031](0031-web-ngrams-time-provenance.md) | Separate TOC metadata from original-publication qualification | Owner authorized implementation; independent checker/merge review required |

| [ADR-0032](0032-macro-editorial-upstream-admission.md) | Macro editorial upstream completion and durable day/input admission | Owner-authorized implementation; independent merge review required |

| [ADR-0033](0033-acled-weekly-completeness.md) | Complete weekly ACLED regional coverage with staggered official dates | Owner-authorized implementation; independent merge review required |

| [ADR-0034](0034-acled-complete-month-windows.md) | ACLED consecutive complete-calendar-month trend windows | Owner-authorized implementation; independent merge review required |

| [ADR-0035](0035-runtime-security-patch-baseline.md) | Actual Node security patch floor and reviewed test dependency upgrade | Owner-authorized implementation; independent merge review retained |

| [ADR-0036](0036-final-editorial-write-revalidation.md) | Final editorial input/output/review validation and bounded diagnostics | Owner-authorized implementation; independent merge review retained |

| [ADR-0037](0037-check-suite-deduplication.md) | Deduplicate execution while preserving transitive guard coverage | Owner-authorized implementation; independent checker/merge review retained |
| [ADR-0038](0038-acled-runtime-freshness.md) | ACLED runtime freshness and retained historical inputs | Owner-authorized; independent contract review required |
| [ADR-0039](0039-gdelt-pressure-scale.md) | Frozen GDELT pressure reference and post-normalization stale discount | Owner-authorized; independent model review required |
| [ADR-0040](0040-acled-common-week-window.md) | ACLED shared contiguous weekly windows and legacy exclusion | Owner-authorized; independent contract review required |
| [ADR-0041](0041-gdelt-event-and-article-units.md) | GDELT event and article quantity separation | Owner-authorized; independent review required |
| [ADR-0042](0042-editorial-retained-snapshot-expiry.md) | Retained editorial expiry versus strict production acceptance | Local checks and independent AI review passed; integration pending |
| [ADR-0043](0043-score-input-continuity.md) | Score input validity, structural continuity and publication holds | Implementation hardening independently reviewed; integration authorized |
| [ADR-0044](0044-contemporaneous-pressure-research.md) | Contemporaneous pressure research and prospective shadow | Research authorized; production model replacement remains evidence-gated |
| [ADR-0046](0046-editorial-previous-issue.md) | Dated previous Macro Risk issue during daily update gaps | Owner selected; implementation pending integration review |
| [ADR-0047](0047-pressure-evidence-continuity.md) | Research cohort continuity, partial candidates and vintage audit | Owner authorized; research contract independently reviewed |

| [ADR-0049](0049-bubble-evidence-gap-audit.md) | Bubble evidence-gap WARN versus source failure FAIL | Independent contract review passed; remote verification pending |

| [ADR-0051](0051-acled-authenticated-probe-policy.md) | Exact-content ACLED authenticated diagnostic credential exception | Owner authorized; separate policy review |
| [ADR-0052](0052-acled-detail-discovery-policy.md) | One-use authenticated twelve-page discovery exception | Owner authorized; separate policy review |

| [ADR-0070](0070-bubble-capex-event-inspection.md) | Bounded capex event inspection, no production admission | Independent review required |

| [ADR-0071](0071-bubble-editorial-essential-gates.md) | Essential editorial gates; presentation warnings | Independent contract review required |

| [ADR-0089](0089-bubble-editorial-reliability.md) | Bubble limited discovery, evidence-bound writer and original-issue history | Local implementation; independent review required |

| [ADR-0091](0091-cash-flow-period-selection.md) | Complete, dated SEC cash-flow concepts and aligned mirror fallback | Local implementation and independent AI review complete; integration pending |

## Superseded

| [ADR-0045](0045-editorial-single-recovery.md) | One-use 2026-09-11 editorial recovery | Executable route retired by ADR-0058; spent refs retained |

## How to add a new ADR

1. 复制最近一个 ADR 作为模板
2. 文件名格式: `NNNN-kebab-case-title.md`,NNNN 紧接上一个编号
3. 在本 README 的 Active 表追加一行
4. 若推翻已有 ADR,把旧 ADR `Status` 改为 `Superseded by ADR-NNNN`,并把它从 Active 移到 Superseded

- [ADR-0088 OFR 编辑契约与简版判读](0088-ofr-editorial-contract.md) — 独立v2迁移，原始观察程序投影，事实/费用底线保留。

- [ADR-0094: Bounded additional editorial generation grant](0094-editorial-one-shot-additional-grant.md) — explicit manual-only CNY4.33 grant; ordinary monthly gate unchanged.

- [ADR-0096: Manual balance-shape diagnosis](0096-deepseek-balance-shape-diagnostic.md) — single read-only GET, sanitized structure only, unchanged paid admission.

- [ADR-0097: CNY-only one-shot balance admission](0097-one-shot-cny-balance-admission.md) — exact CNY funding, optional zero USD metadata, unchanged monthly gate and spending grant.

- [ADR-0101: Bubble original observations and r6 eligibility](0101-bubble-observation-evidence-r6.md) — original dates, source-bound ARR uncertainty, coherent KPMG metric and immutable model epochs.

- [ADR-0102: Administrative release evidence](0102-administrative-release-evidence.md) — final compact guards and bounded Macro-only BLS public excerpts.
- [ADR-0103: Evidence-bound editorial normalization and safe failure diagnostics](0103-editorial-review-diagnostics.md)

- [ADR-0105: Separate two-page verification grant](0105-editorial-verification-grant.md) — a fresh explicit CNY4.33 approval, isolated history and unchanged production gates.

- [ADR-0107: OFR editorial semantic boundaries](0107-ofr-editorial-semantic-boundaries.md) — calibration baseline, strict prior-window ranking and site-only contribution gaps; bounded new-writer checks.

- [ADR-0108: ACLED common-window pair comparison](0108-acled-common-window-comparison.md) — compare current common cutoffs while preserving legacy, pins and strict publication gates.

- [ADR-0110: Monthly CNY10 and CNY balance](0110-monthly-cny-ten-and-balance.md) — explicit v2 genesis, immutable legacy grants, shared exact CNY funding; activation requires separate evidence.

- [ADR-0112: Transitional Bubble receipt-based one-call grant](0112-bubble-receipt-one-call.md) — immutable historical evidence, one Bubble attempt and offline key identification; no recurring activation.

- [ADR-0113: Private Bubble evidence and opaque one-use claim](0113-private-bubble-claim.md) — approved environment-secret evidence, atomic content-free marker and no public usage receipts.

- [ADR-0114: Thermal completion publication tail](0114-thermal-publication-completion.md) — one existing producer completion, unchanged publication admission and release quota.

- [ADR-0115: Baltic policy document ownership](0115-baltic-policy-single-authority.md) — canonical policy/fixture plus six checked navigation links; substantive runtime guards unchanged.

- [ADR-0116: Manual artifact dangling-link guard](0116-manual-artifact-dangling-links.md) — inspect path segments without following missing targets; retain ordinary new paths.

- [ADR-0118: Divergence missing evidence](0118-divergence-missing-evidence.md) — missing is not zero; preserve valid golden fixtures and explicitly verify corrected missing output.

- [ADR-0119: Daily completion publication tail](0119-daily-publication-completion.md) — normal guarded publication after Daily, independent of Macro budget skips.
- [ADR-0120: Credit period references](0120-credit-period-reference.md) — exact four-week/calendar-quarter comparisons and bounded SLOOS lookback; preserve unknown changes.

- [ADR-0121: Private budget offline store](0121-private-budget-offline-store.md) — fixed private identity and redacted status; no runtime activation or ledger initialization.

- [ADR-0122: CI tiering and checker retirement](0122-ci-tiering-and-checker-retirement.md) — owner-delegated decisions D1–D7 of the 2026-12-05 maintenance plan: data-tier checks for data refreshes and data-only publishes, hash locks instead of frozen-stage marker checks, unchanged data-contract, budget and independent-review protections; each work package lands as its own PR.
- [ADR-0123: Second-stage reduction owner decisions](0123-second-stage-reduction-owner-decisions.md) — owner replies of 2026-12-08 to the reduction plan: moving historical material off the trunk and stopping five monitors per the R4 table (each re-checked for readers first) are agreed; transport research tooling deferred; tool-script and whole-file checker deletion unanswered. Supersedes one ADR-0122 sentence for those five monitors only.
- [ADR-0124: Forward research authorization](0124-forward-research-authorization.md) — owner replies of 2026-12-08 to the v2 product-definition draft: research only on one pre-defined event (weekly OFR reading below 0, then two consecutive weeks above 0 within 4 weeks); no rebuild, no OFR replacement, no published probability; ADR-0080 and display-only boundaries stay in force; first step is the vintage and independent-event inventory.
- [ADR-0125: Reduction — transport archive conditions and kept monitors](0125-reduction-transport-archive-and-monitor-conditions.md) — owner second reply of 2026-12-08: archive the old transport-shock research tooling only after an offline before/after comparison covering one applied and one non-applied transport uplift; keep paid-freight research, the satellite baseline reminder and the Census import-cost shadow; spot-check retrieval from archive tags. Supersedes ADR-0123 item 1 and part of item 3, and, only once that comparison passes, ADR-0122 D3 for the archived files. Whether tag links satisfy the owner’s “keep still-referenced evidence” for R3a awaits the owner.
- [ADR-0127: Forward research — weekly probabilities stay out of the public repo](0127-forward-research-private-ledger.md) — owner text of 2026-12-08; the two changes it asked for had not reached main when the plan was frozen (#888) and its single backtest was run (#891, worse than baseline). Weekly records proceed from 2026-12-16 as recorded in #892, but from now on the model and baseline probabilities go to a private append-only ledger instead of the public execution record, which carries the ledger entry's hash; the historical table already published by #891 stays. The proposed split between historical reconstruction and formal backtest is not applied to the completed run and no re-run is made; it is kept as a reading note (the first 6 of the 12 scored transitions predate the OFR index launch on 2017-10-25). Supersedes part of the recorder's note in ADR-0124 item 7 and one item of the weekly procedure in #892. It was merged as the recorder's reading of the owner's intent; after the merge (2026-12-10) the owner confirmed the reading that the weekly record proceeds and the probabilities stay private. The ledger's location, a fixed weekly cutoff, and acceptance of no re-run and of leaving the published table still await the owner.
- [ADR-0128: Reduction — authorization to delete unused tool scripts and text-only checks](0128-reduction-delete-authorization.md) — owner reply of 2026-12-17 to item 4 of the reduction plan: whole-file deletion of text-only checks (R2) and of unused tool scripts by the keep-list method (R5), each cut behind an archive tag; transport stays under ADR-0125, R6 not covered.
- [ADR-0129: Stop the transport uplift](0129-stop-transport-uplift.md) — owner reply of 2026-12-27: the PortWatch chokepoint candidate stays published for audit but is no longer eligible for the legacy model score, so its contribution is 0. The P-score-50 authorization record, the 3-point cap and the scoring function stay unchanged; re-enabling needs a new owner decision. Supersedes the "live scoring path" row of ADR-0125 for the candidate only.

- [ADR-0130 — 同日现货裂解价差](0130-dated-crack-spread.md)（Proposed）仅供两页展示，保留旧字段与方向隔离。

- [ADR-0131 — 移除过期的 DeepSeek 一次性授权代码](0131-retire-expired-deepseek-grants.md)（Proposed）替代 0094、0096、0097、0105、0110、0112、0113 中保留旧实现的要求。远端记录、历史预留和每周次数上限不变。

- [ADR-0132 — 世界秩序三个维度改用每日更新的来源](0132-world-order-daily-channels.md)（Accepted）阵营化、经济武器化、资本管制不再用停在 2026-09-23 的摘要；权重不变，总分约高 3 至 5 分。旧的 GDELT Cloud 代码和摘要已于 2026-12-30 删除。

- [ADR-0133 — 只在需要人处理时报错，免费更新自动重跑](0133-alarms-and-self-healing.md)（Proposed）没通过检查的点评初稿、来源临时读不到等改为警告；免费更新失败或漏跑时自动重跑，两次不成才报错。预算和评分不变；放宽的一项检查是 Bubble 停更满 35 天只拦 Bubble 自己的流程，owner 单独同意。

- [ADR-0134 — 宏观点评接受具名媒体的单篇报道](0134-macro-editorial-named-media.md)（Accepted）与 Bubble 共用媒体名单和资格；正文和页面写明是单家媒体报道。数字核对和每周次数上限不变。
