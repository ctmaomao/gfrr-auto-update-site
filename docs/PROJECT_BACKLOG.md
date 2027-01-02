# Project Backlog · GFRR Auto-Update Site

本页只保留当前工作、没做完的验收、待 owner 决定的事项和只记在这里的有效限制。已完成任务的过程见[历史交接与完成原件](MILESTONE_INDEX.md#immutable-handoffs)。合并不等于生产验收完成。

2026-12-25 做过一次瘦身。瘦身前的全文（356 行，含全部运行号、哈希和当时的验收回执）在标签 `archive/pre-r3b-backlog-2026-12-25`：[在 GitHub 上看](https://github.com/ctmaomao/gfrr-auto-update-site/blob/archive/pre-r3b-backlog-2026-12-25/docs/PROJECT_BACKLOG.md)，或用 `git show archive/pre-r3b-backlog-2026-12-25:docs/PROJECT_BACKLOG.md` 取回。旧 ADR 和旧报告里写「记录在 PROJECT_BACKLOG」的回执，也到那里找。移走不等于解除：下面没有列出、但在现行规则文件或 ADR 里的限制照旧有效。

## Section 1 · 维护状态

| 项 | 当前依据 / 职责 |
|---|---|
| Release/display version | `v28.0.10`；以 package.json / release 定义为准 |
| Data/decision contract version | `data.version` / `decisionModel.contractVersion` 保持 `v27.0`，不可机械同步展示版本 |
| Cache version | [scripts/app.js](../scripts/app.js) 中的 `APP_VERSION` |
| 前端输入 | 首页读取静态 JSON；默认入口与跨页导航见 [DESIGN §4.5](../DESIGN.md#45-周报默认入口与三标签2026-11-09)；旧实时叠加模块已删除（ADR-0122 D4） |
| 雷达主读数 | OFR 已发表 FSI；旧模型保留审计，旧公开仓位/状态/风险预算/动作建议已退役，不把百分位当风险分或概率 |
| Worker / Daily | `/market.worker-preview.json` 是 Worker 主预览，secondary 只作诊断；Daily 仍消费 `realtime-data` |
| 检查组成 | package.json / scripts/check-suite.mjs；不手抄检查数量 |

执行/权限见 [AGENTS](../AGENTS.md)；来源与字段见 [DATA_SOURCES](DATA_SOURCES.md)、[DATA_CONTRACT](DATA_CONTRACT.md)；运行步骤见 [OPERATIONS](OPERATIONS.md)。适用领域规则按 [AGENT_DOMAIN_BOUNDARIES](AGENT_DOMAIN_BOUNDARIES.md) 选择，不全量读取历史。

现有专题入口：**Market Pricing freshness/alignment review**（display-only）、**FOMC Minutes tone/topic quality review**（display-only）、**World Order source-health consistency review**（overlay-only）。这些检查不是取数、付费或发布授权。

## Section 2 · Open Backlog Items

<a id="active-worktable"></a>
### 单一工作表 · 当前推进队列

各行状态按 2026-12-25 的 main、已提交数据和运行记录核对；写明「未核验」的除外。合并、部署、自然采用分别验收；新证据更新原行，不另起重复条目。

2026-12-29 owner 看过未完成清单后答复「上述这些都要做，请一一安排，然后交给codex做」。八项的做法、授权范围和完成标准在[交给 Codex 的任务书](../deliverables/engineering-assurance/codex-tasks-2026-12-29.md)；进度仍只记在下表。

| 工作包 / 优先级 | 当前状态 | 下一步 | 阻塞与完成标准 |
|---|---|---|---|
| 周报自动交付 / P0 | 周报是默认首页，最新一期是 12/29。12-29 补齐 12/08、12/15、12/22 三期并发布本期（[#949](https://github.com/ctmaomao/gfrr-auto-update-site/pull/949)），四期在两个站点都与原件逐字节一致。定时任务还没建：命令行启动的 Codex 只有云端定时工具，建不了在 owner 电脑上运行的那种 | 由 owner 在 Codex 桌面版里建一个每周任务（周二 09:00 主发、周三 09:00 兜底），提示词只写「照 `origin/main` 的 `weekly-reports/SCHEDULE.md` 发布本周周报」，做法见[那份说明](../weekly-reports/SCHEDULE.md)。下一期是 2027-01-05 | 从来没有验收过一次「自然定时自动完成生成、持久交接、身份校验和双站发布」；按[既有接线与回读](../weekly-reports/README.md#原件构建与发布回读)验收 |
| AI 周评（宏观 + Bubble） / P1 | 现行闸门是每项每 UTC 周最多 5 次请求（见 [OPERATIONS](OPERATIONS.md)）。宏观 12-15 改稿后成稿一次，之后几次都失败。Bubble 自 11-23 起没有成稿。[#894](https://github.com/ctmaomao/gfrr-auto-update-site/pull/894)（被拒后改稿一次）、[#867](https://github.com/ctmaomao/gfrr-auto-update-site/pull/867)（数组上限）、[#904](https://github.com/ctmaomao/gfrr-auto-update-site/pull/904)（改稿指令写具体、回执记子规则）已合并，#904 还没有被运行验证。12-28、12-30 宏观因没有可信新闻跳过（没有调用模型）；12-31 owner 同意宏观也接受具名媒体（[ADR-0134](ADR/0134-macro-editorial-named-media.md)），当天自动运行有 20 条具名媒体报道过关并调用了模型。12-28 Bubble 的响应被次数闸拒绝（`deepseek_budget_model_changed`）；12-29 起改用官方现行模型名请求，并把拒绝原因写进日志。12-29 定时日报失败，手动补跑的日报按准入规则不触发宏观周评，新模型名到 12-31 的宏观运行才第一次真实调用：模型名相符，但响应多了 `safety_tokens`，仍被次数闸拒绝。这是 DeepSeek 官方写明、已计入输出用量的审核字段，已在 [#962](https://github.com/ctmaomao/gfrr-auto-update-site/pull/962) 接受，2027-01-01 的运行证实有效。那次运行首稿和改稿都被契约拒绝：改稿剩下标题的一处用词和一处回执没写清的问题；改稿请求现在会指出具体的词和字段，日志直接写出位置和代号（[ADR-0103](ADR/0103-editorial-review-diagnostics.md) 2027-01-01 补充）。2027-01-02 的运行首稿和改稿再次被拒，日志和回执定位到 12 项：10 项数字或日期（推断是写法对不上，见下方已知情况），1 项标题用词，1 项多余字段；提示词已改为逐条新闻列出能通过的写法（同一 ADR 2027-01-02 补充），效果要等 2027-01-04 起的自动运行。从 [ADR-0133](ADR/0133-alarms-and-self-healing.md) 起，稿子没被采用或服务商临时不可用时，流程写警告后正常结束，不再判失败；密钥、预算和没见过的错误照旧判失败 | 由 Codex 核对（[任务书](../deliverables/engineering-assurance/codex-tasks-2026-12-29.md)任务 5）：看 12-30 起的宏观自动运行和 2027-01-04 的 Bubble 自动运行。成功时日志 `repairCount` 为 0 或 1；没发布时先看日志里“这次没有发布 AI 点评”那条警告括号里的原因（运行显示成功也要看；判失败的运行看末尾方括号），被契约拒绝时括号里已写出字段和规则代号，一般不用下载回执。若仍是 `deepseek_budget_model_changed`，按写明的那一条处理，不预先放宽。细则见下方[「AI 周评的已知情况」](#editorial-known-facts) | 不重跑付费请求。若改稿后仍连续被拒，是否把标题改成只在提到 OFR 或压力时受检，属于放宽校验，须 owner 另行决定（2027-01-01 的改稿就卡在标题） |
| 第二阶段精简 / P1 | [精简方案](../deliverables/engineering-assurance/reduction-plan-2026-12-08.md)：R1–R5 都已执行，含 12-26 owner 同意清理的 transport 遗留脚本；R6 评估后定为不做；历史文档留 27 份、脚本留 15 个（12-27 owner 同意清理后，从 38 份和 17 个减下来，见方案 R5 第七、八步）。授权见 [ADR-0123](ADR/0123-second-stage-reduction-owner-decisions.md)、[ADR-0125](ADR/0125-reduction-transport-archive-and-monitor-conditions.md)、[ADR-0128](ADR/0128-reduction-delete-authorization.md) | 能定时运行的 11 条发布链在 R5 第一批删除后都已自然成功过，「列出实际加载文件」的临时步骤已拆，运行号见方案 R5 第六步。还差两项验收：四周期（每周五运行）在 12-26 的两批删除（[#918](https://github.com/ctmaomao/gfrr-auto-update-site/pull/918)、[#927](https://github.com/ctmaomao/gfrr-auto-update-site/pull/927)）之后还没有自然运行过，下一次运行后补看；两条 Bubble 流程（`refresh-bubble-qualified-evidence.yml`、`refresh-bubble-watch-free.yml`）只能手动触发，删除后还没有运行过，下次有人手动触发时补看 | 三份 transport 回放研究文档仍被引用，留着。R5 不手动触发任何生成或付费调用 |
| 压力模型研究 / 未定级 | 冻结批次 `pressure-shadow-29d69c0ecb7b98a0` 三项最低收集门槛已达到，12-25 做了第一次正式评审：**证据不足，继续观察**，准备者和独立评审者各自得出同一结论，见[评审包](PRESSURE_MODEL_REVIEW_2026_12_25.md)。可对照的 12 周里两个参考指标都没有出现压力周，分不出哪个模型能抓住压力；历史结果也不支持候选更好。生产评分没有变，也不会自动变 | 每日采集照常（免费，不改线上）。最新一份报告里 `prospectiveComparison` 的 `positiveWeeks` 大于 0 时（它不统计没采到的周五，要另外看一眼参考指标本身），才值得按[最终评审标准](PRESSURE_MODEL_FINAL_REVIEW_STANDARD.md)再评；可能要等很久；Codex 每月看一次两个参考指标（[任务书](../deliverables/engineering-assurance/codex-tasks-2026-12-29.md)任务 8） | 下次评审必须连同评审包「缺口」一节的事实一起交代：12-07 到 12-24 的空缺不回填；误开的批次 `pressure-shadow-7d33183f67246b34` 单独保留、不并入；[#604](https://github.com/ctmaomao/gfrr-auto-update-site/pull/604)（HOLD）的滞后口径偏差只作为限制写明。以后的周三可能还会失败：如果还是来源都取到、只是算不出分数，采集期间不用修；别的失败照常查。产物只保留 90 天，停采超过 90 天账本就会丢。**采集期间别改会影响批次号的代码，修采集失败也一样**：`implementationHash()` 列出的文件、`config/pressure-model-research.json`、`parseFredCsv`，以及 `run-daily-pipeline.mjs` 里由 `describeRiskImplementation()` 收录的评分函数和常量。确需改动这些地方时，改前改后各跑一次 `node scripts/research-pressure-model.mjs --print-cohort`，批次号不变才行。新旧批次不拼接，不声明通过或晋升。OFR 主读数迁移不代表七个候选的研究通过 |
| 裂解价差恢复读数 / 未定级 | [任务书](../deliverables/engineering-assurance/codex-tasks-2026-12-29.md)任务 2 已按 [ADR-0130](ADR/0130-dated-crack-spread.md) 恢复纽约港 2 号取暖油与布伦特同日现货价差，只供观察，不进评分、方向判断或交叉验证。原字段保留，超过 10 天退回待核验 | 核对下一次自动日报和雷达、油市两页 | 日报两端报价和日期须能重算价差及四周变化，两页读数、变化与观测日一致，压力批次保持 `pressure-shadow-29d69c0ecb7b98a0` |
| 四周期定时刷新 / P1 | 五页、五标签和各图都已上线；main 里最新一期是 12-25（复核日 2027-01-04）。12-11、12-18 两次的候选没有发布，也没有补进存档。12-25 那次国际清算银行的 7 条房价没有取到，沿用 12-04 取得的读数；IMF 接口在 12-11、12-18、12-25 三次定时运行里都返回 403，沿用原有版本；同一请求从本机能取到，推断是 GitHub 的网络被拦，目前没有漏掉新版本 | 每周五定时运行后审阅候选补丁并开 PR，2027-01-01 那期由 Codex 做，以后是否固定由它做再问 owner（[任务书](../deliverables/engineering-assurance/codex-tasks-2026-12-29.md)任务 6）；过了复核日还没有新一期，页面会自动标为「历史判读」。下一次全量《世界经济展望》（通常 4 月）之前，从 GitHub 试一次 IMF 的 SDMX 接口再决定要不要换 | 定时刷新只交付候选补丁，由 PR 审阅。2026—2035 年只作观察窗口，不是预测 |
| Bubble 全量与来源缺口 / P1 | 周一全量刷新和双站采用正常（监控 11-23 到 12-21 每周一都报已采用）；12-23 来源审计只数到 1/502 只股票，推断是一只股票日期更新、其余全被丢掉（日志没有逐只日期），这个算法缺陷已修（[#922](https://github.com/ctmaomao/gfrr-auto-update-site/pull/922)）；VC 已自动采纳 Crunchbase 季报 | 继续找合格证据：ARR 加速、Neocloud 当期覆盖、AI 专项 ABS。会计执法一项里，证监会站内搜索的两个页面一直返回 403，实际只靠证监会 RSS 和司法部接口，两者都只含最近的公告，覆盖不到页面所说的近两年；要不要改用申报过的访问标识，须单独评估，因为可能带来新的命中 | 新的获取时间不使旧里程碑变新；月度创投旁注不替代季度读数；全量验收不代替独立编辑或信用重放验收 |
| World Order / P1 | **12-19 到修复前发布的读数偏低，不可用**：制裁名单官网（OFAC）改版，旧解析把空页面当成正常读数，总分从 54 掉到 34–37；11-23 也出过一次同样的坏读数。[#924](https://github.com/ctmaomao/gfrr-auto-update-site/pull/924) 改读官网自己的列表文件，读不到就算失败；[#919](https://github.com/ctmaomao/gfrr-auto-update-site/pull/919) 让页面证据检查跟着数据走，并要求制裁条目始终存在。修复后第一次自然刷新（12-26，run `51885767480`）已恢复：总分 51，OFAC 近期公告 18 条、名单更新 10 条，双站一致。已发布的历史不改写。三个维度原来用的 GDELT Cloud 摘要停在 9 月 23 日；owner 12-29 要求从 GitHub 项目里找来源接入，[ADR-0132](ADR/0132-world-order-daily-channels.md) 换成三个免费日更来源，权重不变。12-30 第一次自动刷新三个来源都读到数，总分 54、等级不变，双站一致；owner 当天同意后，旧的 GDELT Cloud 代码、缓存和检查已删除，删除前后分数逐项相同；删除后的第一次刷新（run `52698992439`，由 ACLED 更新触发，只更新部分来源）总分仍是 54，公开数据里已没有 `externalSources.gdelt`。制裁名单读取失败时改为沿用上一份并照常发布，以前会被检查拦下整次刷新。V2 不确定性迁移（#559/#560/#570）已合并但未启用 | 看下一次定时完整刷新（会重新读取新闻文件）是否成功、双站一致。V2 另按[迁移设计](WORLD_ORDER_UNCERTAINTY_MIGRATION.md)推进来源资格、更新日历、美元口径校准、接线和页面验收；V1 的 Daily 基线没有最大时效闸，见[评分审计](WORLD_ORDER_SCORING_AUDIT_2026_11_13.md) | 缺失值不能归零制造低风险；六判据保持 unknown；发布成功、双站一致都不等于来源新鲜 |
| 卫星热观察 / P1 | 2026-12-27 发现页面每天约三分之一的时间是空的：NASA 的“一天”从 UTC 零点重新算起，0 到 7 点左右的运行会用空结果盖掉上一份好数据（最近 160 次运行里，UTC 0–7 点 58 次有 50 次为空）。已把每 3 小时一次改为每天 UTC 7、10、13 点三次（GitHub 常晚几小时才启动），请求窗口和研究口径不变；上线后头两天（12-27、12-28）各只启动了一次，读数都不是空的，再看几天。S-NPP 停源后旧基线比较暂停，双卫星基线还没有接替方案（[ADR-0086](ADR/0086-oil-thermal-source-retirement.md)、ADR-0125） | 按[回溯协议](OIL_THERMAL_RETROSPECTIVE_PROTOCOL.md)验配准、云和热质量、有效分母、独立事件与对照 | 研究结论见下方[「只记在本页的限制和结论」](#backlog-only-limits)。不推断运营，不接预测、方向或评分 |
| Daily / World Order 定时晚点 / P2 | Daily 启动比计划晚：定时改频后 14 天中位数 10.3 小时、最长 17.6 小时，近几天约 4–5 小时；定时改频（维护计划 WP-07）评估为「假设不成立」 | 执行者判断暂不改触发方式，owner 还没有表态；出现漏跑时重新评估。12-18 Recover Stale Realtime Market 和 publish-edgeone-release 各有一次失败，查明是 GitHub 自己连不上或返回 503，不用修。12-29 定时日报失败：行情输入已旧到 147 分钟，它申请的补刷被 GitHub 拖了 37 分钟才启动，当时只等两分钟；同日手动补跑成功，等待上限已放宽到约 40 分钟（见 [OPERATIONS](OPERATIONS.md) 的 Daily 输入预检一段）。[ADR-0133](ADR/0133-alarms-and-self-healing.md) 加了“自动恢复”流程：定时更新失败或漏跑时自动重跑，两次仍不成功才报错 | 自动恢复的验收：看它合并后头几次定时运行，和第一次真的替人重跑的记录。判定口径见[维护计划](../deliverables/engineering-assurance/maintenance-plan-2026-12-05.md) WP-07 |
| 代码与流程精简 / P2 | 按 [ADR-0122](ADR/0122-ci-tiering-and-checker-retirement.md) 与维护计划推进；D5（仓库保护设置）暂不执行；WP-10（收拢检查器公共函数）评估后不单做：剩下的重复每处只有几行。WP-13 剩下的部分已做：[AGENT_DOMAIN_BOUNDARIES](AGENT_DOMAIN_BOUNDARIES.md)、[DATA_CONTRACT](DATA_CONTRACT.md)、[DATA_SOURCES](DATA_SOURCES.md) 里已归档的运输研究工具和 Web NGrams 阶段工具的逐条说明移出，只留现行字段和仍有效的限制，移走前的全文在标签 `archive/pre-r5c-2026-12-26`。12-27 owner 同意清理三批（[精简方案](../deliverables/engineering-assurance/reduction-plan-2026-12-08.md) §6 第九次答复）：① 旧外部 AI 解读链已移除（方案 R5 第七步）；② 8 条闲置流程和它们专用的脚本已移除（方案 R5 第八步），19 条旧议题已关闭；③ Daily 每天算出来、又被 `retireLegacyAdvice()` 丢掉的旧决策、仓位、每日简报和规则解读已移除（方案 R5 第九步），同一批输入下九种情形的产物值不变 | 三批都已做完；合并后补看各条定时流程的下一次自然运行。owner 12-29 看过清单后答复「同意清理」，已删除 39 个合并过的本地工作副本和 211 个本地分支（[分支对照表](../deliverables/engineering-assurance/deleted-merged-branches-2026-12-29.tsv)），其中 27 个副本的审阅材料先存档并逐份核对；还有 38 个副本（含主目录）没动：查不到已合并的 PR、有没提交的改动，或别的副本还要用。[任务书](../deliverables/engineering-assurance/codex-tasks-2026-12-29.md)任务 3 已按 [ADR-0131](ADR/0131-retire-expired-deepseek-grants.md) 移除过期的 DeepSeek 一次性授权代码，两篇周评离线预检通过。分别核对下一次自然运行的每周次数预检步骤 | 再删本地分支或工作副本仍须 owner 确认清单；stash 和未合并分支没有动；保留数据、费用、凭据、权限及防并发覆盖／重复发布保护 |
| 12-27 复查发现的读数问题 / 未定级 | 三处用 12-26 的数据核对过。owner 12-27 逐项答复：①「这项改」，②「这项不碰，不改！」，③「这项改」。① 已改（12-28、12-29 两份日报核对，四个地区在 47–54）：雷达页热力图里中国、日韩、拉美三格（数据里还有页面不显示的新兴亚洲）的公式先乘权重又取平均，数值只有应有的一半；用 182 天已发布数据重放，四个地区都变成原来的两倍（12-27 从 24–27 变成 49–54），另外三个地区一天都没变；② 四周期页因为 ISM 的转载要求不刊出它的指数，雷达页却显示 55.4，雷达自己的来源条目也没有写许可依据（[DATA_SOURCES](DATA_SOURCES.md)）；③ 霍尔木兹一处的油轮数下降就能让旧模型总分加到上限 3 分，早期设计写的是单一咽喉不计分（这个差别已记在 [AGENT_DOMAIN_BOUNDARIES](AGENT_DOMAIN_BOUNDARIES.md#transport-manual)），它的 30 天均值又已跌到每天 0.77 艘，「-100%」没有信息量。只去掉这一条，当天分数不变：好望角和直布罗陀同时下降，多咽喉规则本身也给 3 分；霍尔木兹连计数也不算时是 2 分。owner 同意的结果是 49 分，所以 ③ 已改成整个运输项不再加分（[ADR-0129](ADR/0129-stop-transport-uplift.md)，12-28 的日报里 `eligibleForMainScore` 已是 `false`，来源状态相同的 12-21 还是 `true`；只看贡献为 0 不算证据，数据过期时旧代码也给 0）；重放 167 天：88 天各少 2 或 3 分，11 天低一档 | ①③已验收；②按 owner 答复保持现状，不再提 | 热力图四个地区约为原来两倍；旧分数的运输贡献为 0，卡片显示“已停止加分”；热力图颜色按 [DESIGN](../DESIGN.md) 7.3 节分档（50/70/85，owner 12-27「按设计改」） |
| Brent 模型研究 / P2 | 研究候选，不是已验证预测或生产评分。v1 真实拟合因 ALFRED 时点异常停止，v2 仍是未冻结草稿（[来源审计](OIL_DIRECTIONAL_PRESSURE_SOURCE_REVIEW.md)） | 每日油价研究拥有冻结协议与阶段结论；工程只承接明确实施包 | point-in-time、版本/定义断点、基线与样本外检验齐备；阶段结论允许有效、无增量或不可行，不无限追加特征 |
| 还开着的旧 PR / P2 | 只剩 [#604](https://github.com/ctmaomao/gfrr-auto-update-site/pull/604)，是 HOLD。owner 12-26 同意后关闭、分支保留的四个：[#799](https://github.com/ctmaomao/gfrr-auto-update-site/pull/799)（有用的部分已由 [#923](https://github.com/ctmaomao/gfrr-auto-update-site/pull/923) 上线）、[#803](https://github.com/ctmaomao/gfrr-auto-update-site/pull/803)（main 里已是修好的版本）、[#802](https://github.com/ctmaomao/gfrr-auto-update-site/pull/802)（改的是瘦身前的本工作表）、[#815](https://github.com/ctmaomao/gfrr-auto-update-site/pull/815)（由 [#929](https://github.com/ctmaomao/gfrr-auto-update-site/pull/929) 重做：期货价顶替布伦特现货时不再发布单日涨跌。6 月以来 31 份受影响的日报，和当时发布的分数比，旧模型总分都不变；按现行算法重放则有 2 份低 3 分。以后只会不变或变低） | 没有待关闭的 | 由 owner 或对应任务决定 |
| 独立审计 / P2 | 周审覆盖全项目盲点及优先级，不复制日检 | 检查本表遗漏和验收证据，必要时调整同一队列 | 报告新增风险、已关闭项、真实阻塞；无新证据不重启已完成修复 |

<a id="pending-natural-acceptance"></a>
### 只等自然触发的验收

这些路径代码已合并，但只有正常路径或离线测试的证据。不为验收造故障、不补跑、不强发 EdgeOne；出现自然回执时更新本表。

| 路径 | 还缺什么 |
|---|---|
| WALCL／WRESBAL 的 H.4.1 备用（#729）、ON RRP 的纽约联储备用（#731） | FRED 首选一直可用，备用没有触发过；查法见 [OPERATIONS](OPERATIONS.md) |
| 油市 EIA 整批备用（#787） | 12-15 自然采用过一次，双站回读没有找到记录。2026-12-27 已按 EIA 官方发布日历把 2027 全年写入代码，备用在 2028-01-05 15:30 UTC 自动停用；停用前要重新读官方日历，不得顺延推算。12-31 [当周仅 5/8 的运行](https://github.com/ctmaomao/gfrr-auto-update-site/actions/runs/52897193269)已由 [#963](https://github.com/ctmaomao/gfrr-auto-update-site/pull/963) 增加 API 定向复查，[刷新](https://github.com/ctmaomao/gfrr-auto-update-site/actions/runs/52901886006)首轮即 8/8，双站文件一致。第二阶段验收基线（owner 已授权实施、审查及 CI 通过后合并、刷新、双站验收）：[官网备用](OIL_DIRECTIONAL_PRESSURE_SOURCE_REVIEW.md#dnav-bounded-cohort-fallback)仅重试临时失败项一次，逐项记录诊断，保留 8 项同周、同发布日期及重叠历史一致性，禁止混用。[#964](https://github.com/ctmaomao/gfrr-auto-update-site/pull/964) 上线后[刷新](https://github.com/ctmaomao/gfrr-auto-update-site/actions/runs/52907681363)仅 4/8，官网全部 403，正确未重试。新验收基线（owner 已授权实施、独立审查和 CI 通过后合并、刷新及验收双站）：只沿用同一目标周核验通过的完整 8 项，显式披露本次刷新失败与原件时间，拒绝跨周拼接和冲突。主 API 取齐不算沿用自然触发。第三阶段验收基线（2026-12-31 用户授权）：接入 WPSR Table 2 官方 CSV，单独建立滚动生产历史，支持独立采集和按期补采。保留同周 8 项及快照防回退，审查、CI 通过后合并，刷新和验收两站。用户明确要求云端自动运行，使用 GitHub 托管 macOS 采集和 Ubuntu 写入，无个人电脑常驻依赖。 |
| Bubble「Fed 3/6个月隐含路径」恢复读数 | 美联储把 2027 年最后一次会议从 12-07 至 08 改到 11-16 至 17（官网的 2027 日期都标为暂定），代码里的旧日期从 11-17 起核对不符，这张卡就一直待确认。2026-12-27 已改正，12-28 全量刷新恢复了读数，验收完成；留在这里是因为它还会失效：官方再改日期时这张卡会再次变成待确认，要重新核对；代码只认 2026、2027 两年，2027-07 起六个月目标进入 2028 年，之前要先核对 2028 年会议日历 |
| Bubble「企业显著员工 AI 采用率」 | KPMG 三季度调查（9 月 24 日发布）从 2027-01-23 起超过 120 天。去年的四季度调查是 1 月 15 日发布的；新一季发布后，由执行者核对官方原文再更新 `config/bubble-watch-curated.json`。没有新一季时这张卡自动显示待确认，其余照常更新 |
| Bubble 周评成稿后只跑一次完整检查（#658） | Bubble 自 11-23 起没有成稿，这条路径没有走到 |
| Brave 新规则（[ADR-0122](ADR/0122-ci-tiering-and-checker-retirement.md) 第 7 节） | 宏观 12-15 那稿已引用 Brave 结果；Bubble 周评和高管新闻没有找到回执 |
| Daily／World Order 发布竞态重放（#653、#667）、Bubble 信用限次重放（#693） | 只验收过正常推送；重放分支是否触发过未核验 |
| Census 进口成本单字节探测（#721） | 只有 12-20 一次成功样本 |
| 纯周报说明提交不触发 Pages（#770） | 还没有出现这样的提交 |
| ACLED 自动更新的偶发停止 | 12-28 的更新带动了 World Order 刷新，并主动发布了 Pages 和 EdgeOne（#920 验收完成）。ACLED 登录偶尔返回 403（10-21 以来 29 次里 3 次），下一次登录都恢复，所以周数据不超过 10 天时只写警告（[ADR-0133](ADR/0133-alarms-and-self-healing.md)）；另有 11-11 一次登录正常、停在内容核对，这种仍判失败 |
| 期货价顶替布伦特现货时不发布单日涨跌（[#929](https://github.com/ctmaomao/gfrr-auto-update-site/pull/929)） | 等现货超过 72 小时没更新、同时期货报价又能互相印证（只满足前一条不会顶替）：那时 `realtime-data` 的 `changes.brent1d`、日报 `moduleTrends` 的能源和地缘两项都应为空值，雷达页显示「待核验」 |
| 现货读取失败时，沿用的布伦特期货价保留期货来源（[#930](https://github.com/ctmaomao/gfrr-auto-update-site/pull/930)） | 等「期货顶替之后现货读取失败」出现：那时 `sourceDetails.brent` 的 `source` 和 `timestamp` 应仍是期货的，`ok=false`，`anchorValue` 是被顶替的现货价；有新期货报价时应照常更新。owner 12-26 同意：和旧行为比，这种情形下旧模型总分最多差 5 分 |
| 11 月合并的缺值、日历和窗口修复（#568、#609、#611、#626、#628、#634、#637–#640、#652、#654、#657 等） | 正常数据已在生产使用；缺值、缺周、错配等异常分支只有离线测试。#609 没有追溯既有手工产物，再用旧产物须重算 |

<a id="editorial-known-facts"></a>
### AI 周评的已知情况

- 宏观解读：能读到的失败回执里，12-22 改稿后只剩「数据限制」第一条和「置信度说明」被 OFR 措辞规则拒绝，具体子规则未知（缺 `site:ofr:coverage` 只是本机复现的机制，不能证明当天就是它）。12-16 和 12-23 没有调用模型，失败在输入构建，两次日志报的都是新闻日期缺失、在未来或过期。原因：采集按“七天前的零点”留新闻，输入校验按满 168 小时拒收，一条超期新闻就让整份输入作废，已修（[#921](https://github.com/ctmaomao/gfrr-auto-update-site/pull/921)，两次运行正好命中是推断，日志没有记新闻日期）。12-24 的回执没有模型侧诊断；那次调用只用了 14 秒，不是 120 秒超时，可能与 12-28 Bubble、12-31 宏观同因（多出的 `safety_tokens` 字段），未证实。2027-01-01 改稿后剩两个问题：标题命中 `ofr_comparison_basis_required`，另一个只记成 `contract_invalid`。很多种拒绝当时都会记成这样；按回执里两项的先后顺序和字数推断，剩下的可能是五种（对象缺来源编号、只引用 discovery_only 新闻、日期无效、交易或确定性危机字样、旧评分或仓位字样），具体是哪一种无法追溯。首稿因什么被拒，回执没有记录。2027-01-02 改稿后的 10 项数字错误只有四种代号：`year:1e1`（5 次）、`number:8e0`（3 次）、`month-day:12-29`、`scaled-number:9e5`，与“10年期”“8个基点”“12月29日”“90万”这些正常中文写法对不上英文来源的情形一致；稿件和新闻原文没有留存，不能逐字核对。
- 日报每次重建都会删去 `macroRiskEditorialLayer`，这是既有设计：当天没有新成稿，页面就没有这一层。
- Bubble 周评：12-07 那次是时间线条数超限、两条时间线写了来源里没有的数字、正文超过 6,500 字符，12-14 是正文 6,562 字符，12-21 原因未知（回执已过期，但那次用了两个名额，说明首稿通过了次数闸并进入改稿）。12-28 只用一个名额，响应返回后被次数闸拒绝，分不清是模型名、用量字段还是推理内容，见 [ADR-0103](ADR/0103-editorial-review-diagnostics.md) 2026-12-29 补充。#904 没有针对它的改动；条数合格后可能暴露别的错误。
- 11 月隔离的两稿独立事实复核失败，不得恢复发布：Bubble 原稿 `423c9dc7`（run `42935389410`）、Macro 原稿 `d2905d32`（run `42950570179`）。两个一次性名额已永久消耗，各永久预留 CNY 2.161152、合计 CNY 4.322304；旧 monthly 预检失败的 run `42946982770` 不恢复名额。金额闸已由每周次数闸取代，旧账本和预留只作历史，不重置、不释放、不复用。私有账本（#632–#636）只有离线交付，启用条件见 [ADR-0121](ADR/0121-private-budget-offline-store.md)。
- [11 月 Bubble 一次性候选发布准备](BUBBLE_REVIEWED_PUBLICATION.md)已退役，旧候选不得据此发布。

<a id="backlog-only-limits"></a>
### 只记在本页的限制和结论

- **热源研究的阴性结论**（#791）：历史 GOES 区域实验用 2019–21 的 19 周校准，以 [EIA 当期周报](https://www.eia.gov/petroleum/supply/weekly/archive/)核对 2022–23 的 14 个独立留出周；加入热源后，炼厂进料周变化的平均绝对误差由 178.8 升至 263.5 千桶／日，两年留出期均变差。不接预测，这些留出周不再用于调参；结果不检验 VIIRS 覆盖或单独事故。真实 GOES 云掩膜不能替代 VIIRS 配准或事件留出。
- **油价权重**：不按旧油价占比快照直接调权重，不重新启用旧公开建议，不修改冻结协议。
- **周线日期**：QQQ/NDX 的日期只是来源周线标签，年龄不等于真实报价年龄，同标签不确认同期收盘；实际收盘日和完整周证据仍缺。周线归一化（#575）仍接受当周未结束的记录，这是保留的旧行为，不是已修复的来源语义。
- **Bubble 采用监控**：独立信用、市场或编辑层覆盖不冒充全量；同一快照不等于逐字节一致或所有来源新鲜。监控不取消、不重试、不触发发布或付费调用。
- **发布候选**：失败运行没有留下 artifact 的，不可补造候选。油市和热监测的 writer 暂不改用严格候选发布：只允许文档并发会误拦正常的 rebase，抽样 24 次没有发现产品错误。
- **CSP**：采集线冻结，生产 C 不启用；原生投递、alarm/清理、隐私、共享额度和真实平台验收缺口保留。仍有效的限制见[摘录](LEGACY_DOCUMENT_STATUS.md#still-valid-limits)，不把归档当重启或重复试验许可。
- **其它观察与源权利**：Oil News 同口径窗口、FIRMS 后续质量与独立晋升、ARR 跨周期证据、路线级运费权利和 HAPI 候选条件保留；没有新证据不制造待办或宣称恢复。旧失败次数、账户额度和样本计数按原日期保留，不冒充最新状态。

<a id="execution-contract"></a>
### 调度与验收入口

- 每个工作包只保留一个实施负责人和一个独立验收入口；可并行处理互不重叠的小包，main 集成保持串行。例行实施/测试优先最新 Sol，复杂架构、模型论证与独立复核优先最新 Astra；不得以模型名称代替独立证据。
- 调度提示词保留职责、频率、报告条件和本页入口；具体运行号、提交、一次性失败与下一步写入对应工作项。等待自然运行的条目仅在出现新运行或超过合理更新时间后检查，不通过重复 dispatch 制造进展。
- 每轮记录：目标、实际基线、已交付阶段、证据入口、下一步、真实阻塞。合并、CI、部署、自然采用分列；修复完成但自然运行未到，状态为“等待采用”，不是继续重复修复。
- 执行权限与检查规则以 [AGENTS](../AGENTS.md) 为准，日常操作以 [OPERATIONS](OPERATIONS.md) 为准；周报执行以 [weekly-reports/README](../weekly-reports/README.md) 为准。精简提示词不扩展付费、凭据、来源、评分或发布权限，不删预算、失败回报和事实校验保证。
- 紧急风险、费用异常、交付阻断或需要用户决定时及时报告；普通进展合并汇报。无变化不重复通知，研究阴性结论和安全降级也应如实登记。

### P3 · 研究候选与受限来源

以下是持续边界/候选，不是自动启动的实施队列。新功能按具体任务及来源契约推进，不需要为无关历史阶段重复审批。

#### P3-10: Fed dot plot / OIS / FOMC 文本

现有公开利率、SEP、期货/公共 OIS 代理与政策文本按 [DATA_SOURCES](DATA_SOURCES.md) 使用。proprietary dealer forward curve 和更完整 NLP 尚未连接；公开代理不冒充 licensed curve，政策文本不进入 scoring/decision。

#### P3-11: Brent 实物端 / 期限结构 / freight

现有公开 Brent、期限结构与广义运价仅按源契约使用；Platts Dated Brent、formal Dated Brent 和 official ICE settlement 不因代理可用而解锁。Baltic 公共 ticker 与 StockQ 缓存按 [ADR-0067](ADR/0067-baltic-public-ticker.md)，不再把 StockQ-only 当现行要求。

#### P3-14: Redbook + BoA raw card 高频消费证据

CARTS、MRTS、BoA 和 Redbook 公开摘要已连接；raw subscription/card feed 未连接。公开摘要不得写成原始交易数据，具体字段/失败降级见 [DATA_SOURCES](DATA_SOURCES.md)。

#### P3-15: CDX HY/IG + 私募信贷 fundraising

已有 OAS、ETF、公开 settlement、NAV 与 CRE 代理；true private credit marks、licensed Markit history、non-public CRE loan tape 未连接。保留 public proxy 身份，不把它们包装为非公开底层数据。

#### P3-16: China Macro Liquidity / Property Evidence Layer

70 城、社融、OMO、MLF 的已实施来源和聚合转载身份见 [China source review](CHINA_MACRO_LIQUIDITY_PROPERTY_SOURCE_REVIEW.md) / [DATA_SOURCES](DATA_SOURCES.md)。不把旧成功时点称作今日全 live；SLO 仅历史，不等于 Fed SLOOS。微观 raw tape 未连接，继续 display-only。

#### P3-19: Oil Directional Pressure (ODP)

ODP 为独立 audit-only/display-only 专题；不改变主分、Brent promotion、Heatmap 或 cross-validation。源/预登记回测门槛见 [source-of-record](OIL_DIRECTIONAL_PRESSURE_SOURCE_REVIEW.md)、[energy](AGENT_DOMAIN_BOUNDARIES.md#energy) 与[实施历史](ENERGY_TRANSPORT_IMPLEMENTATION_HISTORY.md#odp-records)。

Web NGrams 同口径观察、独立切源审查与 `automaticCutoverApproved=false` 保留，新闻/热异常/AIS 不作事故确认。FIRMS 首次成熟晋升已经完成，后续仍按 [P65 容量](OIL_THERMAL_HISTORY_WINDOW_CAPACITY.md)及 P60/P68 质量门槛，不因时间经过自动放宽。

#### P3-19a: Energy Stress Phase 2

STEO、库存与 PortWatch 摘要已接入；现行 [P50 授权](fixtures/transport-shock-confirmation-factor/runtime-scoring-migration-authorization-v1.json) / [P51–P53 runtime](AGENT_DOMAIN_BOUNDARIES.md#transport-runtime)只授权过合格 free proxy 的 +1/+2/+3、上限 +3、默认 fail-closed 0；2026-12-27 起已停用，贡献恒为 0（[ADR-0129](ADR/0129-stop-transport-uplift.md)）。该旧模型诊断路径不抬高 OFR 主读数。

`routeFreightConfirmation` / `marketConfirmation` 仍 `not_connected`；手工/replay/preflight 成功不构成 runtime、路线权利或生产批准。来源授权、PortWatch 条款差异与未解依赖见[领域附件](AGENT_DOMAIN_BOUNDARIES.md#transport-manual)和[历史记录](ENERGY_TRANSPORT_IMPLEMENTATION_HISTORY.md#energy-transport-records)，仍须保留，不借本轮整理解锁。

#### P3-20: External AI 深化（旧路径已完成并退役）

旧 `externalAiInterpretationLayer` 仅兼容/手工诊断；当前首页 [Macro Risk](MACRO_RISK_EDITORIAL_DESIGN.md) 与 Bubble 编辑层另有生产契约，均不改 scoring/decision/execution/position。旧阶段入口见[统一状态](LEGACY_DOCUMENT_STATUS.md#external-ai)。

#### P3-21: Bubble Watch

当前 Core-23 / Shadow-4、已批准 revision 和逐项来源资格以 [ADR-0069](ADR/0069-bubble-qualified-evidence-and-score-bounds.md)、[数据契约](DATA_CONTRACT.md)与实际配置为准。旧 24 指标、固定灯数、“24/24 全 live”属于历史，不能作当前保证；每次真实刷新仍验证证据日期、缺失/缓存、来源边界和独立编辑层资格。

## Section 3 · Completed Items

已完成事项不在本页逐条保留。各项的合并、部署和验收回执在上面的存档标签里；里程碑见 [MILESTONE_INDEX](MILESTONE_INDEX.md)，仍在使用的契约见对应 ADR 与现行文档。

| 已完成事项 | 证据 / 当前入口 |
|---|---|
| M-71 Brent public proxy source review | [Brent source review](BRENT_PUBLIC_PROXY_SOURCE_REVIEW.md)，公共代理和主值晋升隔离 |
| M-91 / P2-12 Market Pricing NDX/IXIC implementation | [M-91](MARKET_PRICING_NDX_IXIC_SOURCE_REVIEW_M91.md)，QQQ primary、NDX/IXIC auxiliary、display-only |

## Section 4 · Future Considerations

候选不自动成为任务：正式 Brent/路线运费源、政策文本质量、[Fed 流动性校准](FED_LIQUIDITY_RECALIBRATION_BRIEF.md)、年度 SIPRI 更新，以及大型模块拆分（须有明确收益、范围与验证，不能从旧下一步自动启动；现行 DESIGN、asset bump 与冻结边界保持）。来源权利、离线研究和独立模型评审在各自契约中定义。

## Section 5 · Audit History

- [历史交接与完成原件](MILESTONE_INDEX.md#immutable-handoffs)：保留迁移前完整 backlog、成本、失败、CSP 负例、来源审查及当时未验项。
- [Energy/Transport 历史](ENERGY_TRANSPORT_IMPLEMENTATION_HISTORY.md)：保留原始证据与适用的领域约束。
- 归档不取消未解条件，也不是新授权。

## Section 6 · 工作流约定

每个问题保留一个当前条目：目标/基线、状态、下一步、真实阻塞；状态变化直接更新同一条，不在顶部持续叠加相互矛盾的“最新”。完成后保留一行结论和证据入口，详细过程移到对应历史或任务文档。仅在有意义的实施/验收变化时更新，普通问答不用追加日志。不新建重复总结；当前事实与历史明确分离，仍有效边界不可因归档丢失。

现有 `check:docs` 验证六个必需章节、内容与链接；不为排版删除其契约。规则、命令、权限或 checker 消费文档改动仍走完整检查及独立审查，按 [AGENTS](../AGENTS.md) 复用相同输入的成功结果，CI/生产验收要求不减。

## 🔄 Session Handoff (最新)

当前交接使用[单一工作表](#active-worktable)与[调度与验收入口](#execution-contract)，不保留独立的第二份“最新任务”列表。每次接续先核对远端 main 和对应证据，再更新原行；已完成记录与历史快照不代表当前待办。
