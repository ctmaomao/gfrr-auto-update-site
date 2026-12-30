# ADR-0134 — 宏观点评接受具名媒体的单篇报道

- 日期：2026-12-31
- 状态：Accepted
- 批准：owner 于 2026-12-31 回复“宏观 AI 点评要也接受具名的知名媒体”
- 替代：[ADR-0088](0088-ofr-editorial-contract.md) 里“至少实际引用一条 official/cross_checked 新闻”的资格范围，以及 [ADR-0060](0060-budget-hold-explicit-skip.md) 里 `credibleCount` 只数这两类的说法。其余规则不变。

## 背景

宏观点评自 12-15 起没有新稿。搜索每次都能找到约 30 条近 7 日新闻，但只有官方网站，或两家媒体标题几乎相同的报道才算可信。年底官方发布少，两家媒体又很少用相近的标题，结果常常一条都没有，流程在调用模型前就跳过。Bubble 点评从 [ADR-0062](0062-bubble-editorial-attributed-media.md) 起已接受具名媒体。

## 决定

1. 新增证据等级 `attributed_media`。名单和资格与 Bubble 共用 [`editorial-evidence-policy.mjs`](../../scripts/bubble-watch/editorial-evidence-policy.mjs)：Reuters、Bloomberg、CNBC、Financial Times、The Wall Street Journal、Morningstar、The Information。网址必须是该媒体本站，摘要至少 80 字符，日期在近 7 日内；论坛、赞助内容、新闻稿转载和付费墙提示不算。
2. 排序在官方和交叉印证之后、`discovery_only` 之前。`discovery_only` 照旧不能单独支撑事实。
3. 提示词列出每条单家报道的媒体名，要求正文写明媒体名称，不写成已核实的事实。数字、日期、引语仍须与同段引用逐项对上，否则整篇不发。
4. 没写媒体名称，或全篇新闻都来自单家报道时，发稿但在页面的“编辑覆盖提示”里说明。来源列表把它标为“单家媒体报道”。
5. Tavily 的四项新闻查询改为只搜这份名单和已登记的官方网站，和 Bubble 的做法一致。Brave 的六项查询照旧搜全网，负责发现其他来源。查询次数、每项条数和费用上限都不变。

## 影响

- 点评会比以前更常进入模型调用，仍受每个 UTC 周 5 次请求的上限约束。
- 单家报道可能有误或后来更正。读者能看到媒体名、链接和提示，但本站没有独立核实。
- 只影响展示用的点评，不进入评分、决策或世界秩序。
- 名单增减须同时考虑两份点评；不为某一期临时加入来源。
