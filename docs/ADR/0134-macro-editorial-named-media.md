# ADR-0134 — 宏观点评接受具名媒体的单篇报道

- 日期：2026-12-31
- 状态：Accepted
- 批准：owner 于 2026-12-31 回复“宏观 AI 点评要也接受具名的知名媒体”
- 替代：[ADR-0088](0088-ofr-editorial-contract.md) 里“至少实际引用一条 official/cross_checked 新闻”的资格范围，[ADR-0060](0060-budget-hold-explicit-skip.md) 里 `credibleCount` 只数这两类的说法，以及 [ADR-0062](0062-bubble-editorial-attributed-media.md) 里媒体“含子域名”的说法。其余规则不变。

## 背景

宏观点评自 12-15 起没有新稿。12-16 至 12-30 的运行记录显示有几种原因：

- 12-17、12-21、12-22、12-24：找到了可信新闻，也调用了模型，稿子没有被采用。这是主要原因，本决定不解决它。
- 12-16、12-23：输入因新闻日期被拒，已由 [#921](https://github.com/ctmaomao/gfrr-auto-update-site/pull/921) 修好。
- 12-18 至 12-20、12-25 至 12-27：当周 5 次请求已用完。
- 12-28、12-30：约 30 条新闻里没有一条可信，流程在调用模型前跳过。12-29 是手动补跑的日报，按准入规则不触发点评。

本决定针对最后一种。原规则只认官方网站，或两家媒体标题几乎相同的报道；年底官方发布少，两家媒体又很少用相近的标题。Bubble 点评从 ADR-0062 起已接受具名媒体。

## 决定

1. 新增证据等级 `attributed_media`。名单和资格与 Bubble 共用 [`editorial-evidence-policy.mjs`](../../scripts/bubble-watch/editorial-evidence-policy.mjs)：Reuters、Bloomberg、CNBC、Financial Times、The Wall Street Journal、Morningstar、The Information。网址必须是该媒体主站或已登记的区域版（目前只有 `global.morningstar.com`），摘要至少 80 字符，日期在近 7 日内；论坛、赞助内容、公司新闻稿和付费墙提示不算，其他子域名也不算。这类页面也不能用来凑成“交叉印证”。这几条同时收紧了 Bubble 的资格。
2. 排序在官方和交叉印证之后、`discovery_only` 之前。`discovery_only` 照旧不能单独支撑事实。
3. 提示词列出每条单家报道的媒体名，要求正文写明媒体名称，不写成已核实的事实。数字、日期、引语仍须与同段引用逐项对上，否则整篇不发。
4. 没写媒体名称，或全篇新闻都来自单家报道时，发稿但在页面的“编辑覆盖提示”里说明。来源列表标明媒体名，例如“单家媒体报道（Reuters）”。
5. Tavily 的四项新闻查询改为只搜这份名单和已登记的官方网站，和 Bubble 的做法一致。Brave 的六项查询照旧搜全网，负责发现其他来源。查询次数、每项条数和费用上限都不变。代价是能互相印证的来源可能变少。

## 影响

- 点评会比以前更常进入模型调用，仍受每个 UTC 周 5 次请求的上限约束。稿子能否通过核对是另一件事，看 PROJECT_BACKLOG 的[“AI 周评的已知情况”](../PROJECT_BACKLOG.md#editorial-known-facts)。
- 单家报道可能有误或后来更正。读者能看到媒体名、链接和提示，但本站没有独立核实。
- 只影响展示用的点评，不进入评分、决策或世界秩序。
- 名单增减须同时考虑两份点评；不为某一期临时加入来源。
