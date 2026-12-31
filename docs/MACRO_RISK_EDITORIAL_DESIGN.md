# Macro Risk Editorial — 主总览 DeepSeek 生产设计

## 2026-11-08 OFR v2迁移

[ADR-0088](ADR/0088-ofr-editorial-contract.md)为新OFR编辑路径的当前契约；下文v1分数/六模块/篇幅配额是旧模型兼容记录。v2仅读已验证OFR原值、真实观察日、变化及缺失时效；程序注入数字，AI只解释。短稿与栏目/来源数量仅warning，事实引用/单位日期/安全/30小时/writer与费用保护保留。当前仅本地准备，不代表已生成、发布或取得付费许可。

## 2026-11-11 OFR 定性语义边界

[ADR-0107](ADR/0107-ofr-editorial-semantic-boundaries.md) 在 v2 新稿 validator/review/final writer 中增加有界检查：原值与校准均值、严格过去十年样本排序、本站贡献分解缺项分开解释。比较基准须在同一分句，方向由原始已验证快照决定，并引用相应站内事实；不创造压力等级。输入新增可引用的本站覆盖事实，生产快照 schema、数值、时钟、旧稿读兼容和历史正文不变。检查只覆盖登记表达及这些关系，不证明全部经济语义、新闻事实或因果。零新增 provider/search 调用，不削弱既有数值/币种/日期/引语/来源/安全门槛。

## 1. 状态与目标

- 状态: Owner approved for staged implementation, 2026-08-11.
- 目标: 把近 7 日经审计新闻和站内结构化宏观数据编辑成丰富的主页面本期判读。
- 用户可见标题: `本期宏观判读 · THIS ISSUE'S VERDICT`。
- 结构: 执行摘要 → 近 7 日时间线 → 分数变化 → 六大模块 → 跨市场矛盾 →
  历史差异 → 后续观察与反证。
- 非目标: 修改主分、预测危机日期/概率、生成交易建议、让新闻或 AI 成为评分数据源。

## 2. 不可突破的边界

1. `score`、六大模块、`tailRiskOverlay`、`dailyBrief`、`divergenceLayer`、
   `decisionModel` 和所有执行/仓位字段只能由现有 deterministic pipeline 决定。
2. 页面顶部必须始终有不依赖 AI 的确定性读数。原实现是 `buildMacroOverviewHeadline` + `buildMacroOverviewVerdictBody`
   作为 fallback；OFR 主读数迁移后改由 `renderOfrPrimary.js` 直接绘制，这两个函数已于 2026-12-07 删除。
3. DeepSeek 只能读取 allowlisted compact input；provider 不浏览、不抓网页、不读 secrets。
4. 新闻只作解释 evidence；collector 失败不影响 radar data 或评分有效性。
5. 用户可见输出不得包含交易、仓位、现金、敞口、执行指令、战争概率、危机概率或
   确定性市场结论。
6. 生产主分的科学审计结论必须保留：它可识别同步压力，但未证明六个月预警能力。

## 3. 统一架构归属

| 子路径 | assignedLayer | primaryOwnerLayer | 说明 |
|---|---|---|---|
| Tavily / Brave 近 7 日发现 | `github_actions_backup_validation_layer` | `github_actions_backup_validation_layer` | provider 前的有界新闻 context |
| discovery / input / output / review | `artifact_sanitizer_layer` | `artifact_sanitizer_layer` | ignored / workflow artifact |
| `macroRiskEditorialLayer` | `frontend_display_layer` | `frontend_display_layer` | 只写 `data/radar-data.json` 的独立字段 |

禁止浏览器端外部请求，禁止 Worker、realtime 和 Bubble Watch 旁路写入。

## 4. Source registry

### 4.1 站内结构化来源

- `data/radar-data.json`: score/deltas、六模块、dailyBrief、macroDrivers、divergence、
  tail-risk、data health 和 rule-based baseline。
- `data/world-order-stress.json`: 状态、六维度、confidence、source status 和 market confirmation。
- `data/market-pricing-metrics.json`: QQQ/NDX/IXIC 温度与 vintage。
- `data/radar-history.json`: 有限期历史分数/状态对照。
- `data/oil-directional-pressure.json`: final/physical bias、反证、confidence、data sufficiency。
- `data/oil-news-event-watch.json`: 只取清洗后 event state / data gaps，不将新闻代理写成物理确认。

### 4.2 新闻发现来源

- Tavily Search API，近 7 日、每 topic 最多 5 条、`search_depth=basic`。六个既有查询中，央行/通胀与增长/就业两项改用 `topic=general` + `include_domains` 定向检索已登记的 `federalreserve.gov` / `bls.gov`；其余四项仍为 `topic=news`，2026-12-31 起用 `include_domains` 只搜登记的媒体和官方网站（[ADR-0134](ADR/0134-macro-editorial-named-media.md)）。不增加调用次数、结果上限或 provider。
- 增长/就业槽只聚焦 BLS `"Employment Situation" payroll unemployment` 永久归档页；不固定日期 URL，不扩展 PDF/日期解析，不保证命中或通过证据检查。
- Brave News Search API，`freshness=pw`，相同 topic，每 topic 最多 5 条。
- 定向 general 结果只接受这两个精确 host（可带 `www`）的已登记日期路径：Fed `newsevents/speech|pressreleases/<name>YYYYMMDD<letter>.htm`、BLS `news.release/archives/<series>_MMDDYYYY.htm`。日期必须是合法日历日期；不把索引更新时间、首页更新时间、摘要日期或抓取时间充作发布时间。其他格式保持不采纳，扩展须有来源证据与回归。
- 所有结果在聚类前按本次近 7 日窗口与实际 `generatedAt` 过滤；缺日期、旧日期和未来值不能赋予事件簇官方/交叉印证资格。general search 的 `time_range` 可能按发布或更新筛选，因此不能单独作为新鲜度依据。API 参数依据 [Tavily Search 文档](https://docs.tavily.com/documentation/api-reference/endpoint/search)。
- 受注册资格约束的美国 `.gov` 根域及其子域按政府官方来源标记为 `official`；名称中仅含
  `gov` 的普通商业域不得获得该标记。
- production 只投影实际引用来源的 title / URL / domain / publishedAt / topic /
  evidence status；不提交 snippet、raw response、headers 或完整正文。

### 4.3 预登记 topics

1. `central_bank_inflation`
2. `energy_geopolitics`
3. `credit_liquidity`
4. `growth_employment_consumer`
5. `global_china_europe`
6. `market_volatility_valuation`

官方来源可标 `official`；至少两个独立 domain 的同一事件簇可标 `cross_checked`；登记媒体的单篇
报道可标 `attributed_media`，正文须写明媒体名称；其余为 `discovery_only`，不得单独支撑事实性判断。

## 5. Contract family

### 5.1 News discovery

- `schemaVersion = macro-risk-editorial-news-discovery-v1`
- 有界字段: `generatedAt`、`window`、`sourceStatus`、`topics[]`、`stories[]`、`dataGaps[]`。

### 5.2 Compact input

- `schemaVersion = macro-risk-editorial-input-v1`
- 包含 `sourceDataUpdatedAt`、`riskSnapshot`、`moduleSnapshot`、`structuredFacts[]`、
  `marketContext`、`historicalContext`、`newsContext`、`sourceRefs[]`、`dataGaps[]`、
  `boundaries`。
- 不包含 `macroRiskEditorialLayer` 或旧 `externalAiInterpretationLayer` 文本，避免自我复述。
- 新闻 compact 输入每 topic 最多 2 条、总计最多 12 条；全部 input 小于 64 KiB。

### 5.3 Provider output

- `schemaVersion = macro-risk-editorial-output-v1`
- 必需字段:
  - `headlineZh`
  - `leadZh`
  - `weeklyTimeline[]`
  - `scoreSynthesisZh`
  - `keyTensions[]`
  - `moduleAnalysis[]`（固定六模块）
  - `crossMarketAnalysis[]`
  - `historicalComparison`
  - `watchNext[]`
  - `dataGaps[]`
  - `sourceAttribution[]`
  - `confidence`
  - `auditFlags[]`
  - `boundaries`
- 事实性段落必须引用 input stable IDs；provider attribution 漏项只可从 input source ledger
  确定性补齐，不得改写正文或提升 evidence class。
- 目标可见中文 4,000–5,600 字；quality review 兼容窗口 2,000–6,800 字。可见字数只统计前端实际渲染的标题、日期、正文、数据限制与置信度说明，不得把 `sourceRefIds`、module 枚举、claim type 或 audit flags 等机器元数据计入正文长度。上限略高于 Bubble Watch 的 6,500 字，以容纳六大模块和跨市场归因，同时禁止为凑字数重复。

### 5.4 Quality review

- `schemaVersion = macro-risk-editorial-review-v1`
- `pass | warn | fail`。
- `warn`: 新闻交叉确认偏少、个别模块只有站内慢变量、历史对照不足等非安全质量问题；
  必须在页面披露。
- `fail`: 无 credible news、invalid refs、unsafe wording、结构错误、虚构外部验证、评分越权、
  provider failure 或 source-data mismatch。
- 上述“无 credible news”仍禁止生成、审阅或写入 AI output。仅当 Tavily 与 Brave 的所有
  topic 查询都为 `ok`、但结果确实为 0 条 credible news 时，workflow 可在 provider 前记录
  `SKIPPED_NO_CREDIBLE_NEWS` 并成功结束；该 expected skip 必须保持 DeepSeek calls=0、
  production writes=0，并继续使用 deterministic overview。任一搜索源不健康仍是 hard failure。
- `promotionEligible=false` 恒成立。

### 5.5 Production layer

- `schemaVersion = macro-risk-editorial-production-v1`
- 路径: `data/radar-data.json.macroRiskEditorialLayer`
- visible 条件:
  - `status=valid`
  - `displayEnabled=true`
  - `boundaries.frontendDisplayApproved=true`
  - `sourceDataUpdatedAt === radarData.updatedAt`
  - `freshness.isStale=false`
  - `validation.status=pass`
  - `qualityReview.status in {pass,warn}`
- `qualityReview.promotionEligible=false`、`provenance.humanApproved=false` 与所有 non-impact
  boundary 恒成立。

## 6. DeepSeek request

- provider/model 复用仓库已批准 DeepSeek adapter。
- `response_format={type:"json_object"}`。
- `max_tokens=8000`、timeout `120000ms`、temperature `0.2`。
- 每个 workflow 最多一次调用，retry=0。
- 输入必须先过 sanitizer / contract validation。
- Prompt 明确：只用 input、不浏览、不发明数据、新闻 discovery status 限制、不得改分、
  不得输出预测/交易/仓位文案、所有引用使用 stable IDs、只返回一个 JSON object。
- Prompt 必须给出按前端字段划分的字符预算，要求采用合同允许数量的低端组合并在输出前把真实可见正文压到 6,200 字以内，为 6,800 字 hard cap 留出缓冲；不得依赖 adapter/writer 截断或改写。provider contract failure 的脱敏 diagnostics 应记录各可见 section 的字符数，但不得保存未通过的候选正文。
- Provider user prompt 必须把 `discovery_only` 与可独立支撑的 site structured / official /
  cross-checked / attributed-media source IDs 分组列出，并要求对每个事实对象逐项自检；若使用
  `discovery_only`，同一个 `sourceRefIds` 数组必须同时包含独立支撑，不能只在
  `sourceAttribution` 补来源。无法满足时应放弃该新闻断言，不得削弱 validator。
- Provider user prompt 还必须单独枚举本期 `official` / `cross_checked` / `attributed_media` 新闻 ID，并要求
  `weeklyTimeline` 至少一个对象以及全体事实对象的引用并集实际引用其中至少 1 条；仅在
  `sourceAttribution` 列出可信新闻不算合格。reviewer 的零可信新闻引用 hard fail 不得削弱，
  也不得在 provider 后确定性补写引用来伪造 AI 已使用该来源。

## 7. 生产工作流迁移

新增 `Macro Risk Editorial Refresh`：

1. [ADR-0032](ADR/0032-macro-editorial-upstream-admission.md) 起，以 Daily / World Order / ODP 成功完成事件替代独立 cron；仅同库 main、首次 scheduled 上游运行有自动资格，三项最新运行与本期快照就绪后才执行。另保留 owner 手动成本确认入口。
2. checkout / fast-forward latest main。
3. 读取完成后的 Daily Radar、World Order、ODP 和 market-pricing artifacts。
4. 在 discovery 前创建持久日预算与 Daily 输入去重 refs；任一已存在、创建不确定或失败均不调用，失败不释放预算。已有匹配输入的编辑层直接跳过。然后构建 bounded 新闻 discovery 与 compact input。
5. 单次 DeepSeek call。
6. output validator + quality review。
7. production projection + single-field writer；按 [ADR-0036](ADR/0036-final-editorial-write-revalidation.md)，writer 必须通过 `--source-input` 读取原始 compact input，重新核验 input/output 摘要、完整输出契约、质量审阅及来源账本。projection 记录实际检出的 commit。
8. contract / writer guard / data / frontend scoped checks。
9. protected path 只允许 `data/radar-data.json`。
10. 字段变化时 commit / push main；成功完成后触发 Pages 和 EdgeOne 的既有验证/发布路径，EdgeOne 保留无变化跳过和配额门槛。

旧 `External AI Production Refresh` scheduled workflow 退役；原 protected environment 和
`DEEPSEEK_API_KEY` 供新 workflow 复用，不新增或提交 secrets。

## 8. Frontend

- Hero headline/body 始终由 `renderOfrPrimary.js` 写入确定性的 OFR 读数，与 AI 层是否有效无关（OFR 主读数迁移之前是：有效 AI 层时用 `headlineZh` + `leadZh`，否则用确定性输出）。本期 AI 层无效时展开确定性依据区；长篇判读区此时隐藏，或在上一期合格时展示带标注的上一期文章。
- Hero 后增加纸媒式长篇，不创建 SaaS card、彩色 pill、圆角或阴影。
- 展示 provider/model/generatedAt/confidence/quality warnings 和 HTTPS 来源账本。
- 枚举映射为中文，不暴露内部 `medium` / `warn` / `cross_checked` 等值。
- 删除 `#external-ai-auxiliary`、顶部“外部 AI”导航和旧 `renderExternalAi.js`。
- 390px 单列，无横向溢出；JSON 缺失、stale、mismatch 时 fail closed。
- ADR-0023 后，Hero → 有效编辑层 → 本期关键变化构成主叙事；压力来源、信号分层、风险引擎、交叉验证与跨市场印证统一置于 `#macro-professional-evidence`。
- 编辑层有效时该专业证据区默认收起；编辑层缺失、过期、mismatch、无资格或渲染失败时自动展开，确保 deterministic fallback 仍完整可见。

## 9. 兼容与 rollback

- `externalAiInterpretationLayer` 已随旧建议退役：Daily 不再保留或生成它，数据合同只留旧数据的校验。
- 它不再有 frontend consumer，也不再日常付费刷新。
- Collector/provider/validator/review/write 任一步失败：不写 production，主页面继续 deterministic。
- rollback 可 revert 最近一次 `chore: refresh macro risk editorial` 数据提交，或同时关闭
  `displayEnabled` / `frontendDisplayApproved`。

## 10. 验收标准

- Contract fixture positive/negative self-tests PASS。
- Collector no-network / fixture / live-input gate PASS。
- Provider timeout、invalid JSON、unknown refs、unsafe wording、second-call attempt 全部 fail closed。
- Writer guard 证明除 `macroRiskEditorialLayer` 外没有语义变化。
- 旧 External AI DOM/nav/renderer/workflow schedule 均不存在。
- `npm run check:data`、scoped macro editorial checks、`npm run check:all`、`git diff --check` PASS。
- Playwright 桌面/390px、missing/stale/mismatch fallback、HTTPS source links PASS。
- 一次 owner-authorized production workflow 成功后核对 Pages JSON、DOM、overflow 和截图。

## 11. 分阶段计划

- Stage 1: ADR + production design。
- Stage 2: contract/input/news/provider/review/writer + fixtures/checkers。
- Stage 3: workflow migration + frontend integration + old visible module removal。
- Stage 4: local full acceptance + commit/push。
- Stage 5: one owner-authorized production run + Pages/browser final review。
