# Bubble Watch Weekly Editorial — DeepSeek 生产设计

## 1. 状态与目标

- 状态: Production live and browser-verified, 2026-08-11.
- 目标: 在不改变 Bubble Watch v2 评分合同的前提下，用 DeepSeek 将经过审计的周度
  新闻和站内结构化数据编辑为更丰富的「本周判读」。
- 参考结构: 周内时间线 → 分数变化 → 关键矛盾 → 分类分析 → 历史差异 → 下周观察。
- 非目标: 预测泡沫破裂日期、生成交易建议、修改灯色或让 AI 成为数据源。

## 2. 不可突破的边界

1. Core-23 / Shadow-4、主分、Stage / Trigger、分类共振、momentum、similarity 和
   `verdict_label` 只能由现有 builder / checker 决定。
2. `summary.verdict_desc` 和 `bubble-watch-narrative-v2` 永远保留为确定性 fallback。
3. DeepSeek 只能读 allowlisted compact input；provider 不浏览、不抓网页、不读取 secrets。
4. 新闻只作解释层 evidence。任何新闻失败不降低 Bubble Watch 数据与评分有效性。
5. 用户可见输出不得含交易、仓位、现金、敞口、执行、确定性崩盘或无来源市场数字。
6. 参考站 `summary.verdict_desc` 不进入 input，不复制到 output。

## 3. 统一数据架构归属

| 子路径 | assignedLayer | primaryOwnerLayer | 说明 |
|---|---|---|---|
| Tavily / Brave 周度发现 | `github_actions_backup_validation_layer` | `github_actions_backup_validation_layer` | 周一 Bubble Watch 数据完成后运行 |
| transient news discovery / compact input / provider output / review | `artifact_sanitizer_layer` | `artifact_sanitizer_layer` | ignored / workflow artifact，不是 production data |
| `summary.weekly_editorial` | `frontend_display_layer` | `frontend_display_layer` | 仅写 `data/bubble-watch.json` 的独立只读字段 |

禁止 `standalone` / `ad_hoc`，禁止 Worker、Daily radar、realtime 或浏览器端外部请求。

## 4. Source registry

### 4.1 站内结构化来源

- `data/bubble-watch.json`: Core-23 / Shadow-4、各指标来源、narrative plan、WoW、历史相似度。
- `data/radar-data.json`: allowlisted 宏观/市场背景摘要；只取 compact 字段。
- `data/oil-news-event-watch.json`: 只取已清洗的聚合状态和 data gaps，不把其 proxy 写成
  油价方向或供应中断确认。

OFR 迁移后的雷达旧模型仅供历史审计。紧凑输入发现 `mainPressureReadout`、
`advicePolicy`、`legacyModelAudit` 或 `scoreRole=legacy_model_audit_only` 时，
排除整个旧雷达背景及其来源引用，包括旧分数、周变化与派生叙事；即使新读数
缺失或损坏也不回退旧分数。数据缺口明确说明 OFR 未纳入本周评证据包，
不能把 OFR 原值填进旧分数位置。Bubble 自身评分、新闻证据、旧历史样本
和输出验证器保持不变。此处只落实已批准的旧模型退役，不新增模型或来源。

### 4.2 新闻发现来源

- Tavily Search API `topic=news` / `search_depth=basic` / `time_range=week`，仍为 6 个预登记 topic、每 topic 最多 5 条。`include_domains` 直接派生自 `editorial-evidence-policy.mjs` 已有专业媒体与官方域名，不维护第二份来源名单；Brave 查询不变。
- 该检索收窄可能减少无关候选，也可能减少结果与名单外的跨来源印证，不保证得到可用新闻。Tavily 的 [include_domains](https://docs.tavily.com/documentation/api-reference/endpoint/search) 为字符串数组、上限 300 项，默认限制到列明域名；结果仍须通过原 URL、日期、摘要、分类和就绪检查，不因命中名单自动升级。免费预算门禁与 usage 回执不变。
- Brave News Search API `freshness=pw`,相同 topic、每 topic 最多 5 条。
- 一期不新增 GDELT endpoint。现有 GDELT Bubble cache 仍只服务 `ceo_hedging`。
- 搜索结果只在 transient artifact 中保留 bounded title / URL / snippet；production 只投影
  provider 实际引用的 title / URL / domain / publishedAt / topic / evidence status。

### 4.3 预登记 topics

1. `ai_capex_earnings`
2. `ai_financing_credit`
3. `ai_demand_fundamentals`
4. `market_structure_valuation`
5. `macro_policy`
6. `accounting_regulatory`

Collector 必须按 canonical URL + title fingerprint 去重。官方来源可标 `official`；至少两个
不同 domain 的同一 story cluster 可标 `cross_checked`（不同域名不保证报道独立）；经登记的专业媒体可标 `attributed_media`，必须有有效日期、至少 80 字符可用摘要并逐段归因；其余只能 `discovery_only`，不得作为
AI `facts` 的唯一依据。

## 5. Contract family

### 5.1 News discovery

- `schemaVersion = bubble-watch-weekly-news-discovery-v1`
- 包含 `generatedAt`、`window`、`sourceStatus`、`topics[]`、`stories[]`、`dataGaps[]`。
- `stories[]` 每项包含稳定 `id`、topic、bounded title/snippet、canonical URL、domain、
  publishedAt、providers、evidenceStatus。
- 禁止 raw response、headers、API key、完整正文和不受限数组。

### 5.2 DeepSeek compact input

- `schemaVersion = bubble-watch-weekly-editorial-input-v1`
- 包含:
  - `asOfDate`
  - `scoringSnapshot`
  - `narrativeBaseline`
  - `structuredFacts[]`
  - `newsContext`
  - `historicalContext`
  - `sourceRefs[]`
  - `dataGaps[]`
  - `boundaries`
- `sourceRefs[].id` 是所有 output 引用的唯一主键。
- Input 不包含 `summary.weekly_editorial`，防止模型自我复述。
- 完整 discovery artifact 可保留每 topic 最多 5 条；DeepSeek compact input 再按既有
  evidence-quality/date 顺序压缩为每 topic 最多 2 条、总计最多 12 条，并移除 query-run
  诊断明细。27 个结构化指标必须全部保留，最终 input 必须小于 60 KiB。

### 5.3 Provider output

- `schemaVersion = bubble-watch-weekly-editorial-output-v1`
- `provider=deepseek`
- `mode=external_ai_weekly_editorial`
- 必需字段:
  - `headlineZh`
  - `leadZh`
  - `weeklyTimeline[]`
  - `scorecardSynthesisZh`
  - `keyTensions[]`
  - `categoryAnalysis[]`
  - `historicalComparison`
  - `watchNextWeek[]`
  - `dataGaps[]`
  - `sourceAttribution[]`
  - `confidence`
  - `auditFlags[]`
  - `boundaries`
- 所有事实性段落必须带 `sourceRefIds` 或 `sourceIndicatorIds`；引用必须存在于 input。
- `sourceAttribution[]` 必须逐一覆盖 output 实际使用的全部 `sourceRefIds`。Provider 若遗漏已引用来源，adapter
  只可从 input `sourceRefs[]` 确定性补齐 attribution row；不得改写 AI 正文、增加引用或把
  `discovery_only` 冒充 official/cross-checked。

- **ADR-0081 窄范围替代上述“不得增加引用”**：adapter 可补齐同一事实对象已明确声明的站内指标 ID 与唯一登记 indicator:* 引用之间的另一种表示，条件及负向边界见 [ADR-0081](ADR/0081-bubble-editorial-reference-consistency.md)。不得从正文数字、其它段落或新闻推断/增加来源；原 validator 对缺配对的原输出仍拒绝，全部事实与质量闸门保持。
- 2026-08-11 长度标定样本为参考站最近 12 个已提交周度版本：全样本均值
  1,976 字，最近 5 期均值 2,947 字，P90 3,137 字，最大 3,278 字。早期短稿
  不代表当前成熟版，因此 production prompt 以最近 5 期均值为主标定。
- Provider 生成目标为用户可见中文 2,600–3,400 字，覆盖参考站近期均值并
  保留约 15% 上侧篇幅余量；同时对 timeline/tension/category/
  history/watch/gap/attribution 各字段设置数量和字符硬上限；quality review 对 1,800–4,200
  保留兼容接受窗口。不以堆砌内容凑长度，必须在 token budget 内闭合完整 JSON。

### 5.4 Quality review

- `schemaVersion = bubble-watch-weekly-editorial-review-v1`
- 状态 `pass | warn | fail`。
- `warn` 只用于非安全类质量维度，例如分类覆盖略低，或 Tavily/Brave 都成功但
  本周只形成 1 条 official/cross_checked/attributed_media 新闻。后一种情形必须在 `dataGaps`
  披露覆盖限制，其余事实性段落必须同时引用站内指标；可展示但必须披露 warning。
- `fail` 包括 invalid refs、unsafe copy、来源不足、结构错误、评分越权、外部验证虚构或
  provider failure；两个索引均无可用结果或 official/cross_checked/attributed_media 为 0 也必须 fail，
  不得 production write。
- 上述 official/cross_checked/attributed_media 为 0 仍是 provider/review/write 的 hard stop。仅当 Tavily 与
  Brave 的全部 6 个 topic 查询均为 `ok`、但本期确实只有 `discovery_only` 时，workflow 可在
  provider 前记录 `SKIPPED_NO_CREDIBLE_NEWS` 并成功结束；该 expected skip 必须保持
  DeepSeek calls=0、production writes=0，并继续显示 deterministic fallback。任一搜索源不健康、
  schema/contract 异常或进入 provider 后失败，仍必须非零退出。
- `promotionEligible=false` 恒成立，表示不得晋升为评分输入。

### 5.5 Production layer

- `schemaVersion = bubble-watch-weekly-editorial-production-v1`
- 路径: `data/bubble-watch.json.summary.weekly_editorial`
- visible 条件:
  - `status=valid`
  - `displayEnabled=true`
  - `boundaries.frontendDisplayApproved=true`
  - `asOfDate === data.as_of_date`
  - `freshness.isStale=false`
  - `validation.status=pass`
  - `qualityReview.status in {pass,warn}`
- `qualityReview.promotionEligible=false`、`provenance.humanApproved=false` 恒成立。

## 6. DeepSeek request

- 复用仓库 DeepSeek endpoint / model 默认值，provider 固定为 DeepSeek。
- `response_format={type:"json_object"}`。
- 默认 `max_tokens=8000`、timeout `120000ms`。8,000 是 provider JSON 序列化预算，不是用户
  可见正文字数；它覆盖约 3,000 中文可见正文以及 stable IDs、引用、边界和
  JSON 字段名的额外序列化成本。
- 每个 workflow 一次调用，retry=0；稿件被输出契约拒绝时加一次改稿请求（2026-12-15 起，最多 2 次请求、2 个每周名额，见第 9 节）。
- 输入在调用前必须通过 sanitizer / contract validation。
- Prompt 必须声明:
  - 只使用 input；不浏览、不发明数据。
  - 新闻 snippet 是 discovery context，不等于独立事实核验。
  - `discovery_only` 不能单独进入 facts。
  - 只能解释既有评分，不能改分。
  - 所有引用使用 input 的 stable IDs。
  - 输出一个 JSON object，无 markdown。

## 7. 生产工作流

新增 `Bubble Watch Weekly Editorial Refresh`：

1. `workflow_run` 监听成功的 `Refresh Bubble Watch`，另保留 manual dispatch。
2. checkout / fast-forward latest main。
3. 构建 bounded 新闻发现 artifact。
4. 评估新闻 readiness；双索引完全健康但可信新闻为 0 时执行 side-effect-free expected skip，
   否则构建并验证 compact input。
5. 仅在 `editorial_ready=true` 时调用 DeepSeek 一次。
6. output validation。
7. quality review。
8. projection + production writer。
9. production contract + writer guard + Bubble Watch checker + frontend smoke。
10. protected path assertion：只允许 `data/bubble-watch.json`。
11. 仅在字段变化时 commit / push main。

Workflow 使用现有 `external-ai-production-refresh` environment 的 `DEEPSEEK_API_KEY`，
并读取 repository secrets `TAVILY_API_KEYS` / `BRAVE_API_KEYS`。不新增或提交 secret。

## 8. Frontend

- Hero 使用 `weekly_editorial.output.headlineZh` + `leadZh`；无有效层时继续显示
  `verdict_label` + `verdict_desc`。
- Hero 后增加纸媒式长文 section：时间线、关键矛盾、分类、历史差异、观察条件、数据限制。
- 展示 provider / model / generatedAt / confidence / quality warnings / 来源链接。
- `confidence.score` 的生产/展示口径固定为 0–100；provider 若返回常见 0–1 比例，adapter
  确定性换算为百分制。用户界面把 confidence / quality / source evidence class 枚举映射为
  中文，不直接暴露 `medium` / `warn` / `site_structured` / `cross_checked` 等内部值。
- 不新增 SaaS card、彩色 pill、圆角或阴影；390px 单列且无横向溢出。

## 9. Fallback / rollback

- Collector source unavailable: 不调用 DeepSeek，保留确定性正文。
- 两个 collector 全部查询健康但可信新闻为 0：记录 `SKIPPED_NO_CREDIBLE_NEWS`，不创建 input、
  provider output、review 或 projection，不写 production；这不是成功生成周报。
- Provider unavailable / timeout / invalid JSON: 不写 production；不自动重试。
- Validator / review fail: 不写 production；artifact 仅供诊断。输出契约拒绝完整返回的稿件时，同一次运行带着问题清单改稿一次（另占一个每周名额，规则见 OPERATIONS“DeepSeek 每周调用次数”），仍不通过才失败。
- Stale / as-of mismatch: 前端忽略 AI 层。
- Rollback: revert 最近一次 `chore: refresh Bubble Watch weekly editorial` data commit，或通过
  reviewed data update 将 `displayEnabled=false` 与 `frontendDisplayApproved=false` 同时关闭。

## 10. 验收标准

- Fixture contract positive / negative self-tests PASS。
- News collector dry-run / fixture test PASS；无 secrets / raw response / unbounded body。
- 真实 run `31999823886` 的 30 条全 `discovery_only` artifact replay 必须归类为双 provider 健康的
  zero-call expected skip；source-health 异常的相似场景必须继续 hard fail。
- Provider failure、timeout、invalid JSON、unknown ref、unsafe copy 均 fail closed。
- Writer guard 证明除 `summary.weekly_editorial` 外没有语义变化。
- `npm run check:bubble-watch`、`npm run check:all`、`git diff --check` PASS。
- Playwright 1440px / 390px runtime 与 missing/stale layer fallback PASS。
- Main 上一次授权 DeepSeek workflow run 成功后，核对 Pages JSON 与 DOM。

## 11. 分阶段实施状态（2026-08-11）

- Stage 1 complete: ADR / contract family / positive-negative fixtures / machine validator。
- Stage 2 complete: Tavily + Brave bounded collector、URL/title 去重、evidence status、27-card + radar/oil compact input；默认 no-network，输出仅允许 `manual-artifacts/bubble-watch-weekly-editorial/`。
- Stage 3 complete: DeepSeek 单次 JSON request、prompt contract、output validation、quality review、production projection、source ledger、原子 writer 与 protected-target/write-semantic guard。离线 provider replay 证明 call=1 / retry=0，timeout / invalid JSON / fixture promotion / unsafe target 均 fail closed。
- Stage 4 complete: GitHub post-refresh/manual workflow、protected path、Bubble Watch 长篇 frontend、240h/as-of fallback、1440px/390px runtime acceptance 与 Pages trigger 均已实现；本地 full check 作为该阶段提交前硬门禁。
- Stage 5 complete: owner-authorized run `31462238973` 在 8,000-token 预算下以
  `finishReason=stop` 生成完整 JSON，workflow/review/writer/full checks/protected-path 全链通过，
  bot commit `9ac2b911` 只写 `data/bubble-watch.json`。生产正文 3,691 可见字符，包含
  3 timeline / 2 tensions / 6 categories / 3 watch / 26-source ledger；本周期只有 1 条
  cross-checked 新闻，因此 quality=`warn`、blockers=0、display eligible=true，限制已在页面披露。
  最终 Pages run `31462975922` 成功；真实桌面 DOM 无溢出，390px Playwright、来源 HTTPS、
  中文 confidence/quality/source labels 和 deterministic fallback 均通过。

## 2026-09-16 补检与状态可见性扩展

[ADR-0050](ADR/0050-bubble-editorial-followup.md) 增加周三 05:45 UTC 的一次有条件补检；只有本期、全周运行均已证实为健康新闻不足且从未进入 provider 时才可消费。先持久预留、后派发，收件 workflow 在共享锁内重验并记入 admittedRunId。手工状态刷新及 completed 事件不安排补检。付费失败、取消、证据缺失、已有判读、换期与 rerun 均 fail closed；原有 AI workflow 无 cron、不自动重试。

独立 JSON 仅展示原因和预约账本；数据、分数与 AI 正文资格不变。EdgeOne 直接订阅 AI 完成，Pages/EdgeOne 同时订阅状态完成。搜寻预算最坏增加每 provider 每月 30 次，原 200 预留和 1,000 上限不变。

## 2026-10-06 owner-approved 窄范围替代（ADR-0062）

本节在新闻资格、简版内容数量及长度上替代此前仅 official/cross_checked 的门槛；其它保护不变。
专业媒体单源摘要可以支持注明出处的报道/机构观点，不冒充交叉确认。官方清单补登记加州司法部。
标题或付费墙提示不得支撑正文；数字和引述须在实际输入摘要中出现，不补写不可见正文。
少于两条可用新闻时启用简版：时间线 0–8、矛盾 1–6、分类 2–6、至少 5 项指标和 2 条观察条件；可见长度 600–6500，生成目标 600–1800 字。新闻覆盖缺口必须披露，置信度 low/medium 且不超过 70。完整版本保留原数量和 1200–6500 长度门槛。
生产仅保留来源类别、名称及 contentScope 元数据，不保存摘要；摘要数字/引述检查发生在 provider 输出和 projection 前，生产回读只复核来源元数据、归因与既有输出契约，不声称重新核验未保存的摘要。自动化只能检查归因标记、数字/引述与结构，无法证明自然语言完全蕴含于原文。
零可用新闻仍不调用 provider；单次调用（2026-12-15 起被契约拒绝时加一次改稿）、费用、引用、unsafe、时效、writer 与评分隔离保护不变。

## 2026-11-08 可靠性窄范围替代（ADR-0089）

[ADR-0089](ADR/0089-bubble-editorial-reliability.md) 替代旧双搜索渠道硬门槛和旧稿全部隐藏规则：只在一个完整健康渠道有合格原摘要证据时允许明确披露的受限简版；零可靠证据仍阻断。writer 使用 transient writeEvidence 重验原输入摘要、事实、引用、哈希、原数据快照与时效，只接收匹配当前 Actions 的生产路径。原期合格生产文章可在 previous_weekly_editorial 保留并明确历史展示，当前 Hero 仍用本期确定性依据。费用、一次调用、无重试、不得晋升手工产物或历史为现稿不变。

## Publication-date and metric-semantics correction (ADR-0106)

[ADR-0106](ADR/0106-bubble-evidence-semantics.md) adds full-input, fail-closed timeline date binding. News rows identify a cited eligible publication day in both date and visible reporting prose; titles identify reporting/disclosure. Structured-only rows identify their cited fact observation day. There is no inferred eventDate or provider-output date repair. Historical metadata-only checks keep their existing rules because excerpts are not retained, while review/projection/final writer still require the complete transient input for new writes. Compact current metrics distinguish RPO from deferred revenue, return differences from percent returns, pending pipelines from completed IPOs, and broad HY context from AI-specific credit evidence. The scoped SPY unit guard and new timeline checks only add assertions; all earlier source, financial, quotation, budget and writer gates remain.
