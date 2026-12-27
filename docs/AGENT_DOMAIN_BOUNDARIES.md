# Agent domain boundaries

> 2026-10-11 窄范围接入修订：[ADR-0067](ADR/0067-baltic-public-ticker.md) 允许在既有 shippingFreight 广义展示层使用官方首页公共 ticker 的 BDI/BDTI/BCTI；保留 StockQ 缓存来源，source 仅允许两个提供方按三指数固定顺序的八种组合。旧 StockQ-only 描述在此范围由该 ADR 替代。owner 接受风险不等于第三方授权；其它来源、路线级 source-rights/manual fixtures、评分和 not_connected 边界不变。契约 PR 不启用采集或写生产数据。


> 本文件是根 AGENTS.md 明确委托的领域规则附件，修改对应路径前必须读相关段落；不要求全量加载。原条目保留，迁移不改变生产行为或审批。
> 阶段规则只约束点名的路径/helper；其“下一步”不是整个项目的当前任务。明确记录的窄范围例外只覆盖指定路径，不自动解锁旧 helper。

## 已有覆盖关系

- 通用项目审查主体及同范围免重复确认以根 AGENTS.md / [ADR-0092](ADR/0092-delegated-ai-review.md) 为准；本附件中手工样本、真实人工标注、来源权利、未解锁生产路径及费用边界不因 AI review 自动转换状态或解除。

- 默认检查的实际副作用以根 AGENTS.md §5 与 package.json / check-suite.mjs 为准；原条目中的“默认只读”指生产数据隔离，不能用来推断完全不写 ignored artifacts。

- G-4A/G-4B 为阶段记录；当前 Brent promotion 执行 G-4C freshness hard gate，PR #53 仍 superseded。
- P50/P51 只覆盖 Transport free-proxy runtime 的旧不入分约束，封顶 +3；manual/replay/source-rights helper 的审批锁继续有效。P30/P33 manifest 例外仅覆盖指定证据交接。
- 下文中的 Worker 提交/部署流程描述顺序，不授予执行权限；遵循根 AGENTS.md 的 Git 分级授权与部署批准要求。


按任务读取：runtime、external-ai、sources、energy、transport-manual 和 transport-runtime 的锚点保持。

## 迁移来源与背景

本附件保留逐阶段领域约束，不把旧阶段版本和验收状态当作当前基线。当前版本/任务见 PROJECT_BACKLOG；前端读取静态 radar-data，Worker 预览与 Daily 输入职责分开，具体见下方 runtime 段。

维护重点是稳定性、可观测性、数据契约、Worker 隔离边界和小步改进。没有明确任务时，不应大规模重构，不应重写站点结构，不应把项目改成 demo 或简化版。

当前关键边界：

<a id="runtime"></a>

## runtime

- 版本语义已收口为“双版本”:当前 release/display version 是 `v28.0.10`（package / release / 前端 ISSUE 显示 / 新 Daily 输出 `releaseVersion`）；根级 `data.version` 与 `decisionModel.contractVersion` 仍是兼容数据契约 `v27.0`，只有另开 reviewed contract migration 才能改。不得机械全局替换历史 `v27`。
- Worker-first 主链路：worker 生成 `/market.worker-preview.json` 作为主 realtime payload。**M-94 V0 路径 C 重写后，前端入口改读 `data/radar-data.json` 静态快照，不再在前端跑 worker-first strict gate；`scripts/modules/realtime.js`（fetch + strict-gate 逻辑）在 M-94 之后冻结、未接入，已按 ADR-0122 D4 删除（背景见 `docs/M94_V0_DATA_CONTRACT.md`）。是否在后续 stage 把 realtime overlay 重新接回前端属产品决策，须另开版本评审。**
- serial trunk mode：所有任务基于 latest main，一次只推进一个逻辑任务，no stacked PR，旧 PR 不继续堆改。
- `/market.secondary-preview.json` 只承载独立 secondary diagnostics，当前包含 VIX via Cboe、Gold via Yahoo `GC=F`、DXY via Yahoo `DX-Y.NYB`、US10Y via Yahoo `^TNX` 与 SPX via Yahoo `^GSPC`；不得污染主 preview。
- 当前 core secondary set 为 `vix` / `gold` / `dxy` / `us10y` / `spx`。E-4 后应先观察 Worker health workflow 与 secondary freshness，暂停继续堆新 secondary source。
- Brent 主逻辑为 FRED `DCOILBRENTEU` anchor + Yahoo `BZ=F` fresh confirmation + Trading Economics confirmation + D-6 extreme-move guard。
- v28.0G-4A Trading Economics observedAt 仅为 audit-only；`tradingeconomics-observedAt-unparsed` 不得阻止 Brent promotion，Trading Economics freshness 不得在未另开 G-4B 前进入 hard gate。
- v28.0G-4B decision 建议另开 G-4C 实现 Trading Economics freshness hard gate；G-4B does not change runtime behavior。G-4C 才能引入 `tradingeconomics-observedAt-invalid` / `tradingeconomics-confirmation-stale` hard hold reason；旧 PR #53 已 superseded，不得 merge 或 cherry-pick。
- v28.0G-4C 已实现 Trading Economics freshness hard gate；Brent promotion 需要 Yahoo fresh + TE observedAt fresh。TE observedAt 不可解析或超过 48 小时应 hold promotion，但 observedAt failure does not make candidate ok false；hard hold 只在 promotion decision 层处理，D-6 confirmed-extreme-move 也要求 TE freshness fresh。
- v28.0G-6 Operations Runbook / Decision Matrix 是运维判断入口；看 `docs/OPERATIONS.md`。PR #53 superseded；KV write guard deferred，先观察，不在未另开版本时加入复杂 runtime guard。
- v28.0G-7A 只增强 `Check Worker Health` 只读输出，生成 `worker-health-snapshot` artifact；不得把 snapshot 当作网站输入，不得写 KV 或 data/realtime，不得改变 Worker Health fail 边界。
- v28.0G-7B 新增本地只读 `review:worker-health-snapshot` helper，用于审阅下载后的 snapshot 并输出 PASS / WARN / FAIL；不得让它访问网络、写 KV、写 data/realtime 或替代 scheduled hard gate。
- v28.0G-10 Data Check Expected-Skip Noise Cleanup：默认 `npm run check:data` 不再为 local realtime / `dailyRealtimeInput` 时间不一致输出 warning；这是 expected skip，因为 Worker-first runtime 是主链路，本地 realtime 属于 fallback / Daily baseline，可能不是同一快照。需要原因用 `npm run check:data:verbose`，需要强制失败用 `npm run check:data:strict-live-alignment`。不得误解为删除 `validateRealtimeBaselineAlignment`。
- v28.0H-1 / H-2 World Order Stress Overlay 是 regime overlay / 结构性状态修正器，不是第七个底层风险模块。用户可见文案必须克制：不得预测战争，不得输出战争概率，不得把结构性压力写成确定性事件；H-2 前端只读展示 `data/world-order-stress.json`，不直接调用外部 API，不接 `decisionModel`，不改 Worker runtime。
- v28.0H-2B World Order marketConfirmation 输入优先级为 Worker-generated preview → local realtime → Daily baseline，并必须在 `data/world-order-stress.json.marketConfirmationInput` 记录来源、时间、关键市场值和 fallback reason；前端仍只读最终 JSON。
<a id="external-ai"></a>

## external-ai

- v28.0I 后，任何新增解释层 / 新信号 / 新数据源必须先检查 `docs/SYSTEM_UPGRADE_PLAN.md` 中的 v28.0I stable baseline 边界。
- `divergenceLayer`、`macroDrivers.consumer`、`macroDrivers.employment`、`macroDrivers.consumerRetail`、`macroDrivers.commercialRealEstate`、`consumer_vs_asset_pricing` 与 `brentPricingLayer` 均为解释层 / 审计层 / 展示层；不得直接接入 scoring、`decisionModel`、`executionLock`、`positionGuidance`、Action Queue、Trigger Monitor 或 Invalidation Rules。
- `dailyBrief`、rule-based `aiInterpretationLayer` 和旧仓位建议已停止发布，自 2026-12-27 起日报也不再计算；不得恢复，除非 owner 另行决定。旧字段 `externalAiInterpretationLayer` 仅保留旧数据兼容；可见的 DeepSeek 输出只写入独立的 `macroRiskEditorialLayer`。
- 不得让 AI 输出直接影响 scoring、`decisionModel`、`executionLock`、`positionGuidance`、Action Queue、Trigger Monitor 或 Invalidation Rules。
- 任何 DeepSeek / OpenAI 接入必须从设计文档和审计 contract 开始，并先定义 timeout、fallback、source attribution 与禁用文案检查。
- DeepSeek 密钥（两篇周评在用）只经 GitHub Environment 注入到需要它的那一步：不得写进命令行参数、日志、artifact、聊天、issue 或 PR。一旦外泄：先在服务商后台吊销旧密钥，再新建，吊销之后才更新 GitHub Environment 里的 secret，并在 `docs/OPERATIONS.md` 记下事件（不写密钥内容）。吊销、新建和更新都由 owner 操作。
- 改 DeepSeek 调用前先读 `docs/MACRO_RISK_EDITORIAL_DESIGN.md`、`docs/BUBBLE_WATCH_WEEKLY_EDITORIAL_DESIGN.md`、`docs/DATA_CONTRACT.md` 与 `docs/OPERATIONS.md`；新的外部 AI 输出必须作为单独 layer 设计。
- `macroRiskEditorialLayer` 是首页 `MACRO RISK OVERVIEW` 内唯一可见的外部 AI 编辑层：`schemaVersion=macro-risk-editorial-production-v1`、`provider=deepseek`，由 `Macro Risk Editorial Refresh` 按 [ADR-0032](ADR/0032-macro-editorial-upstream-admission.md) 的旧版三路约束运行；现行[自动 OFR 准入](OPERATIONS.md#ofr-admission-replay)仅依赖合格 Daily 与完整 OFR，且须预算、新闻与本期输入就绪才生成；持久日预算与输入凭据在 discovery 前预留，手动/自动均去重，失败不释放，不再使用独立 cron。输入仍为近 7 日 Tavily/Brave 新闻与站内紧凑结构化证据。必须保持 `qualityReview.promotionEligible=false`、`provenance.humanApproved=false`、`sourceDataUpdatedAt===radarData.updatedAt`、30 小时 freshness、每次一次 provider call/no retry（稿件被输出契约拒绝时加一次改稿，见 OPERATIONS“DeepSeek 每周调用次数”）；不得影响 scoring / 六大模块 / tail overlay / `decisionModel` / `executionLock` / `positionGuidance` / World Order / ODP / Bubble Watch。失败或陈旧时隐藏编辑层并沿用 deterministic macro overview。
- ADR-0046 的 owner-selected 更新连续性例外：Daily 可在独立 `macroRiskEditorialPreviousIssue` 中原样保留上一份合格生产判读，原期时钟、Actions 来源、摘要、账本与展示边界仍须复验；历史只以原日期显著展示，当前确定性依据保持展开。此例外不放宽 `macroRiskEditorialLayer` 的当期对齐、30 小时、新写入或费用门槛，不允许 manual artifact 晋升。
- `data/bubble-watch.json.summary.weekly_editorial` 是独立的 Bubble Watch DeepSeek 周度只读编辑层；唯一生产写入路径为 `Bubble Watch Weekly Editorial Refresh`。它不得覆盖确定性 `summary.verdict_desc`，不得影响 Core-23 / Shadow-4、主分、Stage / Trigger、verdict 或任何 GFRR scoring / decision / execution / position；provider/review/stale 失败时前端必须回退确定性正文，禁止手工编辑 production field。
- ADR-0089 允许合格生产周评以原日期、原正文与原评分快照保存在 `summary.previous_weekly_editorial`，只作显著历史展示；当期 Hero 保留确定性依据。单渠道受限简版与 writer 原证据复验按 ADR-0089，不放宽成本/事实/引用/时效/无重试或手工产物禁晋升。
- 真实 DeepSeek 调用只允许由 Bubble Watch weekly editorial 或 `Macro Risk Editorial Refresh` 路径触发；不得从 Daily、前端或其他 workflow 旁路调用，不得读取未显式注入的 key，不得打印或提交 API key，也不得削弱 timeout、fallback、source attribution 或 output validator。
- `manual-artifacts/` 里的产物不得提交，不得当作生产数据或前端展示。供应商不可用或超时后不得反复付费重试，先看失败回执；不得靠削弱禁用文案检查或质量审阅让输出通过。`promotionEligible` 保持 false。
- 旧的外部 AI 手动试跑、供应商测试和生产写入工具（v28.0K / v28.0L 各阶段）已于 2026-12-27 移除，逐阶段规则和原文在标签 `archive/pre-r6-2026-12-27`，见 [LEGACY_DOCUMENT_STATUS](LEGACY_DOCUMENT_STATUS.md#external-ai)。恢复它须另开 reviewed PR，不从历史继承授权。
<a id="sources"></a>

## sources

- v28.0I compact cockpit layout 不得被后续改动破坏，除非另开版本评审；Global Risk Heatmap 必须继续独立显示，World Order Stress Overlay 仍是独立 regime overlay，不是第七个底层风险模块。
- World Order 外部源失败必须降级 status / confidence，而不是清空旧可用缓存；GDELT partial / stale / error 必须可解释，不得伪装成功或输出 NaN / undefined。
- World Order UI 必须清楚显示低置信 / 数据限制，不得把 proxy、stale、manual_required 或 not_configured 数据包装成高确定性结论。
- World Order 用户可见 UI 文案必须中文化；source attribution 不得误导，多源 evidence 应尽量显示清楚来源组合。
- SIPRI normalized example/template 数据不得当作真实宏观数据参与 scoring；只有 `quality.isRealData=true` 的真实手动标准化文件才能让 SIPRI 进入 `ok`。
- M-63a/M-63b 后，ACLED 仅走 Open-license manual-xlsx workflow：operator 手动下载 aggregated xlsx，`scripts/world-order/sanitize-acled-weekly.mjs` 输出 `config/world-order-acled-regional-weekly.json`、`scripts/world-order/sanitize-acled-monthly.mjs` 输出 `config/world-order-acled-global-monthly.json`，`scripts/world-order/fetch-acled.mjs` 只读本地 JSON 并联合 weekly+monthly 输出 `ok` / `partial` / `manual_required` / `error`。旧 ACLED API adapter 已删除；不得恢复 `ACLED_API_KEY` / `ACLED_EMAIL` / `api.acleddata.com` / 自动访问 acleddata.com 的路径。`xlsx` 仅允许由 weekly/monthly sanitizer 按 ADR-0013 作为 devDependency 使用，不得被 runtime、check、workflow 或 frontend 导入。
- M-63b 是 evidence-only ingestion：monthly metrics 通过 `fetch-acled.mjs` 进入 World Order overlay 的 evidence/summary 字段，不修改 `peaceDividendRetreat` 权重 (SIPRI 0.35 + GDELT 0.20 + ACLED 0.25 + module 0.20 保持)；任何 monthly→scoring weight 改动必须另开 M-63d source-review/backtest PR。
- M-63c 的 ACLED 周/月提醒流程已于 2026-12-27 删除：每周一、三、五的自动更新（`acled-auto-update.yml`，ADR-0055/0056）已接替人工下载，提醒只会不断开出没人处理的议题。除这一条固定流程外，任何 workflow 仍不得访问 `acleddata.com` 或引用 ACLED 凭证；新增访问路径必须另开 reviewed PR 并附 EULA §3.3 重新评估。
- M-67 后,ISM PMI 来自 ismworld.org 公开报告页 (low-frequency monthly HTML parse with UA 'GFRRBot/1.0');保持 audit-only,不进 scoring/decision/execution/position;失败必须降级为 fallback/source_unavailable/parse_error,不得伪造或冒充替代指标。
- M-73 后,`macroDrivers.employment` 在 M-68 ICSA/CCSA/JTSJOL 基础上加入 FRED CES0500000003 平均时薪、U6RATE 与公开行业 payroll basket 扩散代理；audit-only/display-only；不得接入 scoring/decisionModel/executionLock/positionGuidance/Action Queue/Trigger Monitor/Invalidation Rules；不进 `displayInputsBaseline` / `effectiveDisplayInputs`；不进 cross-validation matrix；新源失败必须降级 `sourceStatus.{icsa,ccsa,jtsjol,ahe,u6,industryPayroll}` 为 `fallback` / `missing`,不得伪造或冒充 BLS proprietary diffusion index、职位质量明细或实时就业信号。
- M-69 后,`macroDrivers.consumerRetail` (Chicago Fed CARTS + CARTSR via FRED) 为周频零售/消费 nowcast evidence 层；audit-only/display-only；不得接入 scoring/decisionModel/executionLock/positionGuidance/Action Queue/Trigger Monitor/Invalidation Rules;不进 `displayInputsBaseline` / `effectiveDisplayInputs`;不进 cross-validation matrix;不接 CARTSP (价格指数,future scope only);**绝对不得**伪造为 Redbook 或 BoA raw card feed 数据,字段名/前端文案/notes 都不得暗示替代关系;Redbook + BoA raw card feed 为 P3-14 source-review candidates,不在 runtime 任何路径自动 fetch。
- M-70 后,`macroDrivers.commercialRealEstate` (FRED DRCRELEXFACBS + CORCREXFACBS + SUBLPDRCSN/C/M) 为季频 CRE 信用压力 evidence 层;audit-only/display-only；不得接入 scoring/decisionModel/executionLock/positionGuidance/Action Queue/Trigger Monitor/Invalidation Rules;不进 `displayInputsBaseline` / `effectiveDisplayInputs`;不进 cross-validation matrix;不扩写 `macroDrivers.credit`;除 M-84 public aggregate proxy 外,不接 loan balance/CRE exposure stock series;**绝对不得**伪造为 CDX、私募信贷数据或非公开 CRE loan tape,字段名/前端文案/notes 都不得暗示替代关系。
- M-74 后,`macroDrivers.shippingFreight` (StockQ BDTI/BCTI/BDI public pages),`macroDrivers.policyExpectations` (FRED DFEDTARL/DFEDTARU/DFF + Yahoo ZQ=F + Federal Reserve SEP/FOMC statement),`macroDrivers.privateCreditProxy` (Yahoo BIZD + FRED HY OAS),以及 `macroDrivers.consumerRetail` MRTS segment basket / `macroDrivers.commercialRealEstate` VNQ/REM public proxies 均为 audit-only/display-only；不得接入 scoring/decisionModel/executionLock/positionGuidance/Action Queue/Trigger Monitor/Invalidation Rules；不进 `displayInputsBaseline` / `effectiveDisplayInputs`;不进 cross-validation matrix;不得把 ZQ=F 写成 OIS forward,不得把 BIZD/HY OAS 写成 CDX 或 private credit marks,不得把 VNQ/REM 写成非公开 CRE loan tape。
- M-77 后,`macroDrivers.policyExpectations` 可读取 Federal Reserve `fomcminutesYYYYMMDD.htm` 做 keyword NLP tone/topic count;`macroDrivers.consumerRetail` 可读取 BoA Consumer Checkpoint 公开 HTML 摘要;`brentPricingLayer.futuresCurve` 只读取 ICE Brent futures contract structure (`live_structure_only`)。三者仍为 audit-only/display-only;不得接入 scoring/decisionModel/executionLock/positionGuidance/Action Queue/Trigger Monitor/Invalidation Rules;不进 `displayInputsBaseline` / `effectiveDisplayInputs`;不进 cross-validation matrix;不得把 ICE structure-only 写成正式结算价期限结构,不得把 BoA public summary 写成 Redbook 或 BoA 原始卡明细,不得把 minutes keyword count 写成外部 AI/NLP 决策模型。
- M-78 后,`macroDrivers.policyExpectations.fedFundsFuturesCurve` 可读取 Yahoo ZQ 月度 Fed funds futures proxy curve;`macroDrivers.privateCreditProxy` 可加入 FRED `BAMLC0A0CM` IG OAS cash-bond proxy;`brentPricingLayer.futuresPriceCurve` 可读取 Yahoo `BZ` 月度 Brent futures priced proxy。三者仍为 audit-only/display-only;不得接入 scoring/decisionModel/executionLock/positionGuidance/Action Queue/Trigger Monitor/Invalidation Rules;不进 `displayInputsBaseline` / `effectiveDisplayInputs`;不进 cross-validation matrix;不得把 ZQ futures curve 写成 OIS forward,不得把 HY/IG OAS 写成 CDX HY/IG,不得把 Yahoo BZ priced proxy 写成 ICE official settlement curve、Platts Dated Brent 或正式 Dated Brent。
- M-79 后,`macroDrivers.consumerRetail.redbookRetailSalesYoY` 可读取 Trading Economics Redbook public HTML 摘要;`macroDrivers.policyExpectations.sofrFuturesCurve` 可读取 Yahoo `SR3` 月度 Three-Month SOFR futures proxy curve。两者仍为 audit-only/display-only;不得接入 scoring/decisionModel/executionLock/positionGuidance/Action Queue/Trigger Monitor/Invalidation Rules;不进 `displayInputsBaseline` / `effectiveDisplayInputs`;不进 cross-validation matrix;不得把 Redbook public HTML 写成 Redbook raw subscription feed 或 BoA raw card feed,不得把 SR3 SOFR futures 写成 OIS forward。
- M-80 后,`macroDrivers.policyExpectations.oisForwardCurve` 可读取 CheckMySwap USD OIS public curve (DTCC/CFTC public swap data);`macroDrivers.commercialRealEstate.cmbsEtfPrice` 可读取 Yahoo `CMBS` ETF public proxy;`macroDrivers.privateCreditProxy.pbdcEtfPrice/seniorLoanEtfPrice` 可读取 Yahoo `PBDC` / `SRLN` listed public proxies。三者仍为 audit-only/display-only;不得接入 scoring/decisionModel/executionLock/positionGuidance/Action Queue/Trigger Monitor/Invalidation Rules;不进 `displayInputsBaseline` / `effectiveDisplayInputs`;不进 cross-validation matrix;不得把 CheckMySwap public curve 写成 proprietary dealer OIS forward,不得把 CMBS 写成 non-public CRE loan tape,不得把 PBDC/SRLN/BIZD 写成 CDX HY/IG 或 private credit marks。
- M-81 后,`macroDrivers.privateCreditProxy.cdxHyPrice/cdxIgPrice` 可读取 ICE Clear Credit public CDX index settlement prices (`CDX-NAHY*-5Y` / `CDX-NAIG*-5Y`)。该字段仍为 audit-only/display-only;不得接入 scoring/decisionModel/executionLock/positionGuidance/Action Queue/Trigger Monitor/Invalidation Rules;不进 `displayInputsBaseline` / `effectiveDisplayInputs`;不进 cross-validation matrix;不得把 ICE public EOD settlement 写成 private credit marks、full licensed Markit history database、Bloomberg/FactSet/Refinitiv feed 或私募信贷估值。
- M-82 后,`brentPricingLayer.iceFuturesPriceCurve` 可读取 ICE product-guide public contract-data 的 Brent futures delayed last-price curve。该字段仍为 audit-only/display-only;不得接入 `values.brent`、Brent promotion、scoring、decisionModel、executionLock、positionGuidance、Action Queue、Trigger Monitor 或 Invalidation Rules;不进 `displayInputsBaseline` / `effectiveDisplayInputs`;不进 cross-validation matrix;不得写成 Platts Dated Brent、正式 Dated Brent、official ICE settlement curve 或实物现货成交证据。
- M-83 后,`macroDrivers.privateCreditProxy.intervalFundNavPrice` 可读取 Yahoo `CCLFX` public interval-fund NAV proxy (Cliffwater Corporate Lending Fund)。该字段仍为 audit-only/display-only;不得接入 scoring/decisionModel/executionLock/positionGuidance/Action Queue/Trigger Monitor/Invalidation Rules;不进 `displayInputsBaseline` / `effectiveDisplayInputs`;不进 cross-validation matrix;不得写成 private credit marks、fundraising data、Cliffwater Direct Lending Index licensed dataset 或非公开私募贷款估值。
- M-84 后,`macroDrivers.commercialRealEstate.creLoanBalance` 可读取 FRED `CREACBW027SBOG` public weekly aggregate bank CRE loan balance / exposure stock proxy。该字段仍为 audit-only/display-only;不得接入 scoring/decisionModel/executionLock/positionGuidance/Action Queue/Trigger Monitor/Invalidation Rules;不进 `displayInputsBaseline` / `effectiveDisplayInputs`;不进 cross-validation matrix;不得写成 non-public CRE loan tape、private CRE marks、loan-level exposure、CDX 或 私募信贷数据。
- M-85 后,`brentPricingLayer.eiaBrentSpotProxy` 可读取 EIA Europe Brent Spot Price FOB public HTML (`RBRTE`)。该字段仍为 audit-only/display-only;不得接入 `values.brent`、Brent promotion、scoring、decisionModel、executionLock、positionGuidance、Action Queue、Trigger Monitor 或 Invalidation Rules;不进 `displayInputsBaseline` / `effectiveDisplayInputs`;不进 cross-validation matrix;不得写成 Platts Dated Brent、正式 Dated Brent 或实物现货成交证据。
- Energy Stress Phase 2 后,`macroDrivers.energySpareCapacity` 可读取 EIA STEO `COPS_OPEC` OPEC surplus crude oil production capacity monthly estimate/forecast。该字段仍为 audit-only/display-only 慢变量;不得接入 `values.*`、`displayInputsBaseline`、`effectiveDisplayInputs`、scoring、decisionModel、executionLock、positionGuidance、Action Queue、Trigger Monitor、Invalidation Rules、Brent promotion、World Order weights、Global Risk Heatmap 或 cross-validation matrix;不得写成实时物理闲置桶数、OPEC 官方配额执行、断供概率、战争概率或油价预测。无 key/网络/解析失败必须 fallback/missing/stale,不得伪造值。
- P6A 后,`macroDrivers.energyInventoryBalance` 可读取 EIA STEO `PASC_OECD_T3` OECD commercial inventory、`T3_STCHANGE_WORLD` global net inventory withdrawals 与 `PATC_WORLD` global consumption monthly estimate/forecast。该字段仍为 audit-only/display-only 慢变量;不得接入 `values.*`、`displayInputsBaseline`、`effectiveDisplayInputs`、scoring、decisionModel、executionLock、positionGuidance、Action Queue、Trigger Monitor、Invalidation Rules、Brent promotion、World Order weights、Global Risk Heatmap 或 cross-validation matrix;不得写成实时全球商业库存总量、Kpler/AIS oil-on-water 确认、OPEC 月报、断供概率、战争概率或油价预测。无 key/网络/解析失败必须 fallback/missing/stale,不得伪造值。
<a id="energy"></a>

## energy

- Energy Stress Phase 2 后,`macroDrivers.energyTransport` 可读取 IMF PortWatch `Daily_Chokepoints_Data` public ArcGIS FeatureServer,只保存 AIS-derived chokepoint compact 派生摘要(latest + 7d/30d averages + deviation),不得提交 raw AIS-derived 120 天历史。该字段仍为 audit-only/display-only;不得接入 `values.*`、`displayInputsBaseline`、`effectiveDisplayInputs`、scoring、decisionModel、executionLock、positionGuidance、Action Queue、Trigger Monitor、Invalidation Rules、Brent promotion、World Order weights、Global Risk Heatmap 或 cross-validation matrix;不得写成官方贸易统计、实际油轮流量确认、封锁确认、断供概率、战争概率或油价预测。`transportShockCandidate` 只是 `transport-shock-candidate-v1` 可入分前候选审计层,固定 `eligibleForMainScore=false` 且 route/market confirmation 未接入,不得被当成今日总判断加权输入;route-level tanker freight source-review 仅登记 TD3C/TD8/TC5 等未来路线级油轮运费确认候选,route-level tanker freight proof-of-source 后只允许 route-level tanker freight manual artifact scaffold 与 route-level tanker freight manual sample collection/review 作为 dry-run-only / local manual / ignored artifact-only 审阅工具,route-level tanker freight display-only candidate contract 仍是 `contract_only_no_production_write`,route-level tanker freight production display projection 与 route-level tanker freight production display projection review 也只是 dry-run-only / manual-artifact projection/review,route-level tanker freight frontend display brief 只是 docs-only future UI contract,route-level tanker freight production write readiness 只是 manual/local pre-write gate 且 source-rights 仍 manual_review_required / productionWriteApproved=false,route-level tanker freight thematic card brief 只是 docs-only final UI target 且不新增路线级油轮运费独立卡,route-level tanker freight production writer contract design 只是 `contract_design_only_no_writer` 且不写生产字段/不允许 `confirmed`,route-level tanker freight source-rights approval gate 当前是 `manual_review_required_no_source_rights_approved` 且 `source_rights_and_redistribution_not_approved`,route-level tanker freight source-rights approval template 只是 `template_only_no_approval` 人工证据模板且不授予 source/live fetch/redistribution/production/frontend approval,route-level tanker freight source-rights artifact review 只是 local/manual ignored artifact reviewer 且 `gateUpdateApproved=false` / `productionWriteApproved=false`,route-level tanker freight source-rights gate update proposal 只是 dry-run ignored proposal 且 `writesGateFixture=false` / `productionWriteApproved=false`,route-level tanker freight source-rights gate update proposal review 只是 manual/local ignored reviewer 且 `applyApprovedByThisReview=false` / `writesGateFixture=false`,[Baltic Freight 共存政策](ROUTE_LEVEL_TANKER_FREIGHT_BALTIC_CONTEXT_POLICY.md)规定广义背景与路线级确认隔离及独立退役评审,route-level tanker freight disabled writer scaffold 只允许输出 ignored manual artifact 且 `disabled_no_production_write` / `productionWriteAttempted=false` / `not_connected`,当前不得 live fetch、不得写 production data、不得接 frontend/workflow/Worker、不得把 `routeFreightConfirmation` 从 `not_connected` 改成已确认。`usageTermsPinned=partial` / `redistributionCaveat=true` 必须保留;网络/schema/stale/core chokepoint 缺失必须 fallback/missing/stale,不得伪造值。
- route-level tanker freight source-rights input prep 只是 manual/local ignored draft generator;`prepare:route-level-tanker-freight-source-rights-input` 默认只写 `manual-artifacts/route-level-tanker-freight/source-rights-input.json`,状态为 `draft_manual_input_no_approval`,所有 approval claims 默认 false,不得被当作 source-rights approval、production write approval、frontend approval 或主判断打分资格。
- route-level tanker freight source-rights input guide 只是 read-only local helper;`guide:route-level-tanker-freight-source-rights-input` 只列出 source-rights input 的缺失 evidence / approval claims / next command,不得写文件、不得更新 gate、不得写 production data、不得接 frontend/workflow/Worker 或主判断打分。
- ODP verdict history monitor（P64/P66 只读漂移监控）的定时 workflow 已于 2026-12-08 停用，工具和检查已于 2026-12-26 移出主干，原文和当时的完整限制在标签 `archive/pre-r5b-2026-12-26`。若日后恢复：只读 git history、`contents: read`，不得访问外部源、读取 secrets、触发刷新、写 production data 或自行计算新 verdict/score，不得改变 ODP `finalBias`、Brent promotion、`values.*`、scoring、decision、execution、position、Global Risk Heatmap 或 cross-validation；不得为消除低置信提示而削弱 confidence caps/classifier。
- P65 后,Oil Thermal baseline preparation/rolling refresh/quality monitor 的默认 history window 为 240 commits / 240 samples,CLI 上限统一为 500,使既有 30-day `established_observation_window` 门槛在当时约 6–7 samples/day 的频率下可达（2026-12-27 起每天三次）。该变更只扩大 sanitized committed history 的审阅容量；P60 health gate、post-policy diagnostics gate、30-day threshold 与人工 promotion 边界不变。跨过 30 天不得自动写 `config/oil-thermal-watch-baseline.json`,不得自动晋升,不得改变 repeated-observation 数学、ODP `finalBias`、`values.*`、scoring、decision、execution、position、Brent promotion、Global Risk Heatmap 或 cross-validation。
- P68 后,Oil Thermal baseline quality 必须按全部已晋升设施的最短 `windowDays` 守门:`sourceReview.effectiveQualityWindowDays=min(facilities[].windowDays)`；全局 healthy history `sampleWindowDays` 只保留为审计跨度,不得单独触发 `established_observation_window`。只有全部已晋升设施均达到 30 天才可标记 established quality；新增设施或混合批次不得借用更老设施的历史成熟度。旧 P60 baseline 缺少新字段时只允许兼容读取 `sampleWindowDays`；下一次人工 promotion 必须写 `minimumFacilityWindowDays` / `maximumFacilityWindowDays` / `effectiveQualityWindowDays` / target counts。该修复不得自动写 production baseline,不得改变 baseline `status`、repeated/elevated 数学、P60 health gate、ODP `finalBias`、`values.*`、scoring、decision、execution、position、Brent promotion、Global Risk Heatmap 或 cross-validation。
- P67 Web NGrams sample-age 只允许前端在 P63 aggregate-health approval 上读取既有 `sampleGate.latestSelectedTimestamp` 与 `staleAfterHours`,显示“历史审阅样本截至日期 / 距今时长 / 是否超时效”。时间戳必须按 UTC `yyyyMMddHHmmss` 严格解析,无效或超过 1 小时未来值必须 fail-closed；不得把该行写成当前新闻 freshness、事件确认或油价方向证据,不得读取 headline/URL/snippet/body/raw response,不得改变 Oil News signal、ODP `finalBias`、`values.*`、scoring、decision、execution、position、Brent promotion、Global Risk Heatmap 或 cross-validation。
- Transport Shock Confirmation Factor source-to-score contract 只是 P-score-1 合同层;`transport-shock-confirmation-factor-source-to-score-contract-v1` 可登记 PortWatch/StockQ/Oil News/Oil Thermal/Brent curve 现有证据与 Free Route-Linked Tanker Transport Pressure Proxy、Baltic Weekly Tanker Report public route-signal 两条候选输入,但该 contract 固定 `contract_only_no_shadow_score`:不得抓新源、不得写 production data、不得从 P-score-1 直接加前端卡、不得接 workflow/Worker、不得改变 ODP `finalBias`、Brent promotion、今日总判断打分、Global Risk Heatmap 或 cross-validation。
<a id="transport-manual"></a>

## transport-manual

Transport Shock 的手工样本、投影、replay、readiness、bridge 和监控工具（P-score-2 至 P-score-49 中的工具，以及 P-score-54 至 P-score-56）已全部归档（[ADR-0125](ADR/0125-reduction-transport-archive-and-monitor-conditions.md)）。工具原文和它们的逐条说明在标签 `archive/pre-r3a-2026-12-08`（2026-12-08 归档的部分）和 `archive/pre-r5c-2026-12-26`（其余部分，以及本节 2026-12-27 精简前的全文）。这里只留不随工具归档而解除的限制；以后从标签恢复任何一件，先遵守这些限制。

- **不联网、不写生产、不入分**：手工样本、fixture、replay、投影和 readiness 结果只能写进 ignored `manual-artifacts/transport-shock-confirmation-factor/`，不得读取密钥或环境变量，不得写 production data，不得让 workflow、Worker 或前端读取它们。这类结果“通过”或“ready”只说明可以另开评审，不构成来源授权、路线运费确认、市场确认、生产写入或入分批准。
- **两个确认位保持 `not_connected`**：`routeFreightConfirmation` 和 `marketConfirmation` 不得改成 connected。Brent 价格结构、ODP 原始证据、Oil News 市场反应、StockQ BDTI/BCTI、Baltic 周报和 Solactive / CME / ICE 链接都不能充当路线级油轮运费或市场确认；不得抓取未获授权的来源。逐个来源的使用限制见 [来源评审](TRANSPORT_SHOCK_CONFIRMATION_FACTOR_SOURCE_REVIEW.md)、[市场确认来源评审](TRANSPORT_SHOCK_CONFIRMATION_FACTOR_MARKET_CONFIRMATION_SOURCE_REVIEW.md)和[免费运费替代来源评审](TRANSPORT_SHOCK_FREE_FREIGHT_ALTERNATIVE_SOURCE_REVIEW.md)，内容由 `config/frozen-artifacts.json` 锁定。
- **入分只有一条路，现已停用**：只允许 [transport-runtime](#transport-runtime) 已授权的免费代理低权重路径，上限 3 分；2026-12-27 起它不再加分（[ADR-0129](ADR/0129-stop-transport-uplift.md)）。这条路径不读取新闻；PortWatch 数据超过 7 天时贡献为 0。早期设计契约写过“只有单一通道时贡献为 0”，加分函数没有实现这一条：停用前只有霍尔木兹下降也能得到最高 +3；恢复加分时要先处理。
- **没看到不等于没发生**：卫星热异常未出现重复高读数时，不得据此证明没有事故，不得降低 FRP、置信度、半径或重复观测门槛，不得清除 `high_frequency_physical_confirmation`（[`policy_review_no_thermal_blocker_bypass`](TRANSPORT_SHOCK_SATELLITE_HANDLING_POLICY.md)）。`probe:oil-thermal-targeted` 默认不联网，只有显式 `--run-diagnosis` 才查 FIRMS，也不写生产数据。
- **新闻复核的范围**：AI 代操作员复核只能把混合说法拆成“安全风险”和“供应流量”两轴，并把低置信的高主张降为不确认；不得据此确认通道关闭、断供、事故、路线级运费或油价方向，不得输出原始标题、正文或网址。
- **真实事件样本**：仓库里唯一的版本化样本是脱敏清单 [free-proxy-real-event-review-manifest.json](evidence/transport-shock/free-proxy-real-event-review-manifest.json)，只存白名单元数据、引用哈希、域名提示和原件字节的 SHA-256；不得提交原始档案、网址、引用正文或自由文本。哈希只用于追溯。`contributionBasis=manual_review_not_model_backtest`：样本门槛通过不等于预测验证、生产回测或评分晋升，也不批准来源再分发。
- **共同的不变项**：以上内容都不得改变 ODP `finalBias`、Brent promotion、今日总判断打分、Global Risk Heatmap、cross-validation 或 Bubble Watch。

<a id="transport-runtime"></a>

## transport-runtime

**2026-12-27 起已停用（[ADR-0129](ADR/0129-stop-transport-uplift.md)）**：Daily 把候选一律写成 `eligibleForMainScore=false`，`transportShockScoringImpact` 的贡献为 0。授权记录、上限和门槛原样保留，恢复加分须 owner 重新同意；下面各条是保留的授权与边界，其中“可以加分”的描述现在不会触发。

- Transport Shock Confirmation Factor runtime scoring migration authorization 是 P-score-50 owner-approved 授权契约;`transport-shock-confirmation-factor-runtime-scoring-migration-authorization-v1` fixture 状态为 `runtime_scoring_migration_authorized_capped_free_proxy`,记录 `authorizedBy=owner_thread_approval`。它授权 `macroDrivers.energyTransport.transportShockCandidate` 的 free-proxy low-weight runtime scoring migration,且 `maxContributionPct=3`、`defaultContributionPct=0`、pressure-only、fail-closed;仍不授权 routeFreightConfirmation connected、marketConfirmation connected、ODP `finalBias` mutation、Brent promotion mutation、Global Risk Heatmap/cross-validation/Bubble Watch mutation。P-score-51 后,原 P-score-50 checker 已归档；运行时实现现由 `npm run check:transport-shock-runtime-path` 核对。
- Transport Shock Confirmation Factor runtime scoring migration implementation 是 P-score-51 运行时受限实现;生产 payload 可新增顶层 `transportShockScoringImpact` / `transport-shock-scoring-impact-v1`,只从 `macroDrivers.energyTransport.transportShockCandidate` 读取 PortWatch free proxy。只有 source live、latestAgeDays<=7、candidate status 为 watch/elevated_watch 且 `eligibleForMainScore=true` 时才允许 1/2/3 分正贡献,硬上限 +3,默认 fail-closed 0,不得降低主分。该规则特定覆盖早期 `eligibleForMainScore=false` 的可入分前候选边界;routeFreightConfirmation/marketConfirmation 仍必须 `not_connected`,且不得改变 ODP `finalBias`、Brent promotion、Global Risk Heatmap、cross-validation 或 Bubble Watch。
- C1 `Transport Shock / 运输冲击确认因子` 卡（`renderTransportShockConfirmation`，P-score-7/12/18/40）只读 production payload 的 `macroDrivers.energyTransport`（含 `transportShockCandidate`）和顶层 `transportShockScoringImpact`；候选字段缺失时 fail closed 为“数据不足/候选字段待刷新”。`样本质量` / `数据龄` / `入分闸门` / `阻塞项` 只能由这两处字段（`latestAgeDays`、`sourceStatus`、`confidence`、两个确认位，以及入分字段的贡献和原因）派生，不得读取 manual artifacts，不得生成路线运费或市场确认。
- Transport Shock Confirmation Factor frontend score-impact row 是 P-score-52 前端细化;C1 `Transport Shock / 运输冲击确认因子` 卡可新增 `主分影响` 行,只读 production payload 顶层 `transportShockScoringImpact` 显示 0/+3 或 +1/+2/+3 capped contribution,并把 `入分闸门` / `阻塞项` 改成解释 runtime reason。该行不得读取 manual artifacts、不得自行计算 score、不得把 routeFreightConfirmation/marketConfirmation 改为 connected、不得确认封锁/断供/路线级油轮运费、不得改变 ODP `finalBias`、Brent promotion、Global Risk Heatmap、cross-validation 或 Bubble Watch。
- Transport Shock Confirmation Factor frontend score attribution 是 P-score-53 前端归因层;`#homepage-risk-engines` 可显示 `Transport Shock 主分归因`,但只能复用 production payload 顶层 `transportShockScoringImpact` 的 capped score impact、reason 与 scoreBeforeTransport/scoreAfterTransport,不得自行计算 score、不得读取 manual artifacts、不得写 production data、不得连接 routeFreightConfirmation/marketConfirmation、不得改变 ODP `finalBias`、Brent promotion、Global Risk Heatmap、cross-validation 或 Bubble Watch。
- 门槛与核对：candidateScore 达到 75 / 60 / 50 分别对应 +3 / +2 / +1，其余一律 0。门槛由评分测试守着，字段由 `scripts/validate-data.mjs` 校验，发布结果能否由发布的输入重算出来、有没有别处接线，由 `check:transport-shock-runtime-path` 守着。原 P-score-54 至 P-score-56 的历史监控与策略复核已归档（标签 `archive/pre-r5c-2026-12-26`）。

<a id="general"></a>

## general

- M-86 后,Macro Overview 前端必须把已接入的公开代理覆盖与正式/非公开源边界分开显示：`coverageNotes` 可说明 EIA/ICE/StockQ/ZQ/SR3/OIS/CDX/CRE/public retail 等公开代理已覆盖，`missingEvidence` 只保留真正未刷到的公开数据或 World Order 外部源限制；不得把 live public proxy 重新渲染成“缺失证据”，也不得把正式源边界写成高确定性真实源。
- M-87 后,缺失源的 `null` / `undefined` / empty string 不得在 Brent display 或 cross-validation evidence 中被 `Number(...)` 隐式转成 `0.00` / `+0.0bp`;`check:null-zero-display-guards` 必须保留在 frontend visual suite 中。
- World Order 外部数据刷新应先手动观察，再考虑 scheduled workflow；不要把 `build:world-order` 加入 `check:all`，H-4 的 `review:world-order` 只是本地只读人工审阅 helper。
- World Order 新外部源不得直接进入 scoring；必须先通过 diagnosis / source review，再另开版本接入。
- ReliefWeb 或任何新外部源不得直接进入 scoring；必须先通过 diagnosis / review，再另开 integration version。
- 修改 World Order Stress schema / scoring / data product 时，必须确保 `npm run check:world-order` 和 `npm run check:all` 通过；`check:all` 只检查现有 JSON，不应默认运行 `build:world-order`。
- frontend asset cache version must be bumped when index.html or frontend JS changes：以后修改 `index.html`、`scripts/app.js` 或 `scripts/modules/*.js`，必须同步 bump 入口脚本和所有本地 JS module import query。只改 Worker runtime、docs、check scripts、GitHub Actions、`data/*.json` / `realtime/*.json` 或只 deploy Worker 不需要 bump；Worker runtime 改动不需要 bump frontend asset version，除非同时改前端 HTML / JS。
- Worker runtime 改动流程：Cursor 实现 → 本地 checks → 提交 / push → deploy preflight → `wrangler deploy` → live validation → 观察 1-2 轮 scheduled Check Worker Health。文档 / check 脚本改动通常不需要 deploy。
- KV write guard deferred：只有持续 >800 writes/day、90% warning 或 429 时，才考虑 cron 调整、paid plan 或另开版本设计 guard。
- Worker sourceProbe 现仅保留 2 路 Google Finance probe（diagnostic-only）；Stooq Brent 诊断 sourceProbe 已于 F6（2026-06-02）删除。D-8B findings 已确认 Google Finance probe 当前不可升级为 validation source，除非另开版本连续验证。（realtime `run-realtime.mjs` 的 `/q/l/?s=cb.f` Stooq Brent consensus 候选属另一路径,未受 F6 影响。）
- VIX / Gold / DXY / US10Y / SPX secondary 当前只用于诊断，不影响 `values.*`、scoring、decision、healthScore、criticalMissing 或 unavailable。
- Worker fetch timeout guard 已上线；后续新增外部源必须继承短超时、try/catch、diagnostics-only 和失败隔离原则。
- Daily vs Worker Input Audit 只是 Summary 审计；Daily 仍消费 `origin/realtime-data:realtime/market.json`，不得在未另开版本评审时切到 Worker 作为 Daily 输入。
- Worker-first Health Check 是只读监控；不得把健康检查脚本改成写 KV、写数据产物或触发 deploy。
- Check Realtime Health 是 `realtime-data` fallback / Daily baseline freshness observer；stale / unavailable 只应 warning 与输出 `shouldRecover`，Worker-first runtime hard fail 由 Check Worker Health 承担。
- v28.0G-3 只优化 health workflow Summary 文案；不得借此改变 fail 边界、workflow 触发、Worker runtime、前端或数据产物。
- v28.0G-1 secondary freshness audit 只在 `check-worker-health` 中派生 `freshnessStatus` / `observedAgeHours` / `freshnessReason`；不得把这些字段当作 Worker payload contract，也不得让 stale warning 直接阻断 workflow。
- HY OAS、real10y、credit spread proxy、liquidity proxy 和其它 macro stress indicators 都是 future candidates；不得直接进主链路，必须另开版本并先作为 isolated secondary diagnostic 观察。

每次任务应尽量做到：

- 单一目标。
- 最小改动。
- 可验证。
- 可回滚。

必须保留完整项目结构和现有主要模块，包括 realtime、health、decision、action queue、trigger monitor、invalidation rules、heatmap 和六大风险模块。

---
