# ADR-0131 — 移除过期的 DeepSeek 一次性授权代码

- 日期：2026-12-29
- Status：Proposed（提案）。随所在 PR 经独立 AI 审阅并合并进 main 后即为 Accepted，是否已合并以 main 为准。

## 背景

owner 于 2026-12-29 要求执行[任务书](../../deliverables/engineering-assurance/codex-tasks-2026-12-29.md)任务 3。[ADR-0128](0128-reduction-delete-authorization.md) 的清理范围没有涵盖预算测试。11 月的一次性授权已过期，生产流程只按周计次，预检和 Bubble 运行脚本仍在加载旧模块。单删模块会在预检时中断两条流程。

删除前已将 main 的 `d7fa36a3b5ef1fad5ed6439523c4653e50983a37` 存入标签 [`archive/pre-deepseek-grants-2026-12-29`](https://github.com/ctmaomao/gfrr-auto-update-site/tree/archive/pre-deepseek-grants-2026-12-29)。旧代码、测试、样本和操作说明可在那里查阅。存档不恢复调用或发布权限。

## 决定

只替代下列决策中要求保留过期实现和专用测试的部分。

| 原决策 | 移除范围 | 继续有效的限制 |
|---|---|---|
| [0094](0094-editorial-one-shot-additional-grant.md)、[0105](0105-editorial-verification-grant.md) | 额外授权、验证授权及其计划、准备和预检分支 | 两条历史账本分支、审批锚点、已耗名额与永久预留全部保留，不重置、不释放、不复用 |
| [0096](0096-deepseek-balance-shape-diagnostic.md)、[0097](0097-one-shot-cny-balance-admission.md)、[0110](0110-monthly-cny-ten-and-balance.md) | 临时余额诊断、一次性授权专用的余额入口 | 禁止恢复独立探测。旧策略摘要、月账本、人民币余额校验与按月只读查询保留 |
| [0112](0112-bubble-receipt-one-call.md)、[0113](0113-private-bubble-claim.md) | Bubble 回执授权、私有认领、候选打包和发布准备 | 保留历史证据和已存在的认领标记，不补造账单，不披露私有输入，不发布隔离稿件 |

所有既有远端标签和分支原样保留，包括 `gfrr-deepseek-count-v1/*`、`deepseek-editorial-one-shot-20261109` 和 `deepseek-editorial-verification-20261111`。保留完整的 `deepseek-budget.mjs`、[ADR-0121 私有账本](0121-private-budget-offline-store.md) 的离线边界、密钥核对和每周计数模块。宏观和 Bubble 各自每 UTC 周最多 5 次，手动与自动共用，改稿另占一次。原子占位与失败不退规则不变。

## 影响与验证

预检只接受现行周计次、明确的月查询或原有未指定模式的月查询。拒绝未知参数和已退役模式，拒绝前不查询账本。回执遇到已退役或未知模式时直接失败，不读取私有制品。当前周评的安全回执、质量、时效及原子写入要求不变。

| 原测试 | 仍有效的保护及去向（均在 `tests/unit/`） |
|---|---|
| `deepseek-one-shot` | `editorial-budget-wiring` 检查旧选项零调用、预检顺序、消费者与只写数据。月度余额单次无请求体 GET 由 `deepseek-budget` 覆盖 |
| `deepseek-verification-grant` | `editorial-budget-wiring` 拒绝验证授权、未知选项和旧配置入口。`deepseek-budget` 固定并重算旧策略摘要 |
| `deepseek-private-claim` | `editorial-budget-wiring` 检查密钥仅注入一次、无额外授权及正常调用计数日志。`editorial-artifact-privacy` 和 `editorial-repair` 检查旧模式不能生成回执 |
| `bubble-receipt-candidate` | `editorial-budget-wiring` 禁止旧选择和候选上传，保留安全回执路径 |
| `deepseek-balance-diagnostics` | `editorial-budget-wiring` 禁止恢复或复制诊断，核对上游白名单与跟进查询范围。`deepseek-budget` 继续拒绝不可用或不合规余额 |
| `deepseek-receipt-grant` | 专属快照、额度和预留转换随授权退役。旧选择由 `editorial-budget-wiring` 拒绝，现行并发占位和失败不退由 `deepseek-weekly-count` 覆盖 |
| `reviewed-bubble-publication` | 旧候选、认证和回放专用路径整体退役，无保留的发布入口。现行写入器及其保护不变 |

`deepseek-weekly-count` 用模拟 GitHub 响应分别运行两篇周评的真实预检命令，核对只读请求和可用结果。上线验收仍须分别核对下一次自然运行的 `Check weekly DeepSeek allowance before discovery` 步骤。不得为验收另发请求或重新运行流程。
