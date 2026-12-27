# ADR-0080: OFR 主压力读数迁移提案

> **当前状态核对（2026-11-10）**：#491/#492 已分别合入 `b537a779` / `09412f1c`，OFR 主读数与旧公开建议退役已进入生产代码；2026-11-01 双站验收记录保存在[原文快照](https://github.com/ctmaomao/gfrr-auto-update-site/blob/87fa3710a2975d4d96ea0175c1b51d362089ac66/docs/PROJECT_HANDOFF_HISTORY_2026_09_TO_11.md)。下方“未接 runtime/待最终确认/Proposed”保留原准备阶段语境，不是今天仍未迁移的结论。当前字段/消费者以 DATA_CONTRACT、DESIGN 及后续明确修订为准；原始/历史数据、冻结七候选、来源和不作概率/仓位映射的边界继续有效。

## Status

**Owner-selected direction / contract review in progress — owner已选择正式退役旧公开建议，并授权本次讨论issue、独立Codex代审及分项PR推送；最终合并部署待完整迁移补丁可审后确认。** 本补丁仅实施未接入的解析/读数适配器、回归测试与可审阅迁移契约，不修改任何现行评分、DESIGN、checker断言、Daily、前端、生产JSON或workflow。

## Context

现行六模块混合分数叠加尾部保底，既用于主页判读，也进入执行锁、仓位区间、动作队列及状态叙事。只替换Hero数字会使正文及行动建议继续使用旧尺度；把OFR值或百分位填入旧`score`也会误用25/40/60等旧阈值。前期研究不能证明七个自研候选一致改善，不将其包装为已通过评审。

## Decision proposed for review

1. 第一版主压力读数使用OFR官方发表的派生FSI原值，明确实际观察日与约两个营业日发布滞后；旁列严格过去十年历史百分位及约一周前变化。原值高/低于0只解释为高/低于其历史平均，不派生危机、见顶、仓位或旧档位。百分位是历史相对位置，不是0–100风险评分。
2. 基础模块、尾部/运输警报、World Order及结构证据分层展示；尾部与World Order不抬高OFR。现行历史分数/旧发布记录保留，不重标，不把口径切换的数值差当市场改善。
3. 推荐同时停止对外给出旧分数推导的状态/仓位/动作建议；保留其历史审计。若owner选择保留旧实验建议，必须另定显著隔离及冲突处置，不能默认采用。**本条是待决策选项，未实施。** 新OFR读数没有到交易/仓位的映射。
4. 新来源归属`daily_history_layer`，经`artifact_sanitizer_layer`；当前仅准备解析、单次bounded抓取能力和本地试跑。将来沿用既有Daily cadence，不增加独立调度或浏览器live fetch。任何生产接入仍按具体来源/写入审阅批准实施。
5. 原七候选及84日/40输入/12周协议保持原状。新契约发布的是机构测量读数，不宣称新自研模型胜出、概率已校准或独立危机分类准确。本ADR在Proposed状态不替代ADR-0044/0047/0053或其冻结标准。

## Concrete adapter contract

- 代码：`scripts/daily/ofr-pressure-readout.mjs`；顶层导入无网络/写入副作用，未被任何runtime入口导入。`lifecycle=prepared_not_activated`、`productionEligible=false`。
- 只用OFR公开发表的派生指数/贡献；不取得33项底层授权数据、不使用官方徽章、不暗示背书。权利核查依据[官方法律说明](https://www.financialresearch.gov/legal-notices/)；来源归因/第三方限制保留。
- 精确CSV schema、严格日期/排序/去重/有限数；真实0有效，空值保留null。最新一期总值缺失时显示缺失，不静默以旧值充当本期。
- 原始FSI不clamp到0–100、不用贡献重建总值；原始字节SHA和retrievedAt独立于observedDate。旧快照不改写；相同日期数值修订与null/zero可得性变化单列。
- 7个日历日年龄仅为保守发布屏障提案，不冒充美国营业日/假日release clock。失效保留带日期的旧观察并退出当前主判读资格，不回退到旧综合分制造平稳。
- 百分位：`100*(低于当前值的历史条数+0.5*相等条数)/有效历史条数`，窗口为观察日之前十个日历年、排除当前/未来，至少2000条，起点距窗口开始≤7日、最大间隔≤14日。不足只使辅助百分位缺失，不抹掉有效官方原值。工程覆盖屏障不是经济状态阈值。
- 周变化：观察日之前7日为目标，取不晚于目标且距目标≤4日的有效值；同时显示实际端点。不能以0替代缺失。

## Required migration patch after decision

适用契约列于[迁移清单](../OFR_PRIMARY_MIGRATION_2026_11_01.md)。涉及DESIGN §5.3/5.5及主分标尺/观察层语义，必须先形成讨论issue，再准备独立契约PR；不得把checker断言变化夹在展示补丁。实施PR仅按已审阅契约更新消费者，完整检查、独立审阅和生产验收通过后发布。

## Consequences

主位含义明确、有可核对来源，但存在来源集中、发布延迟、历史修订及宏观/流动性覆盖局限。派生百分位随参照窗口变化；不将平静期相对高位当危机。不承诺替换即获得危机预测准确率。部署资格需看实际补丁及审阅，不由本提案或检查通过自动取得。

## 2026-11-01 owner定案与审阅回执

owner明确选择“正式退役旧建议，保留历史审计”，并授权“本次issue、独立Codex代审及分项PR推送”。[讨论#490](https://github.com/ctmaomao/gfrr-auto-update-site/issues/490)已创建。本记录在本任务范围替代上文旧建议保留/退役的待决状态；旧仓位/状态/风险预算/动作建议正式按退役方向准备，原数据、独立警报、历史审计及数据安全闸门保留。最终merge/deploy尚未授权。

独立Codex审阅固定准备提交fa888920：无阻断，独立27项测试/真实CSV复算通过；这是AI审阅，不是实际人工review。其指出总指数修订比较不覆盖贡献项，现将返回结果明确标为`scope=total_index_only`及`contributionsCompared=false`，新增同总值/不同贡献反例；贡献项若未来公开，须另行跟踪其修订，不能把总指数未改称全部字段未改。旧冻结实验和原checker断言均保留。

## 消费者契约迁移与检查替代

发布契约固定本地提交`9439bfaa`已获独立Codex r2复审（7文件，原lastKnown缓存漏洞已修）；完整check:changed及11项专项通过。最终消费者作为明确的契约迁移补丁准备，不伪称普通展示改动。唯一既有checker断言替代在`check-macro-overview-evidence-fold.mjs`：原“E2E须包含当前旧AI稿可见态断言”改为“E2E须覆盖OFR缺席时的待更新主位”，保留13导航、5证据块、原静态/运行态折叠、安全边界与fallback断言；旧稿本身的校验器不放宽。配套E2E改测旧AI不可移植、新主位不得旧分回退及独立OFR趋势。须随实际差异独立审阅，以契约迁移PR发布，不夹带进普通presentation PR。

## 迁移后真实形状的全套校验兼容

> 2026-12-27：下文的 `check-external-ai-provenance-completeness.mjs` 已随旧外部 AI 代码删除；“缺少整套退役契约不得通过”改由 `scripts/validate-data.mjs`（`check:data`）直接要求。

对实际退役JSON投影运行完整保护网时，旧`check-external-ai-provenance-completeness.mjs`仍强求已退役的`externalAiInterpretationLayer.provenance`。现新增严格的模型分支：必须先通过完整`validateOfrPublicationIfPresent`（新主读数、完整退役对象、无旧AI字段/仓位/风险预算），才接受旧字段缺席；半套字段、仅mode标志或旧AI复活都拒绝。原旧模型全部溯源断言及disabled-fallback分支不改，新增CLI stdin正反例验证。该变化是本次明确契约迁移的一部分，须独立审阅，不作为宽泛skip。

旧主位/旧AI过渡E2E fixture显式去除新模型入口，避免正式数据迁移后测试错误地把合法OFR当旧分回退；新主位场景额外使用损坏的旧评分历史，验证它既不能生成也不能污染OFR趋势。真实生产数据文件未写，完整校验以进程只读fixture及独立Pages测试产物运行。

## 最终生产发布授权（2026-11-01）

owner在完整补丁035fb41e可审、独立Codex复审与迁移后JSON全套检查通过后，明确“授权按上述顺序合并上线（推荐）”。本ADR方向现获本任务生产合并/发布批准：#491先合，再以独立迁移契约PR经CI整合；首发只作一次免费官方OFR抓取及新读数/旧建议退役字段写入，保留原score/快照日期/市场数据/历史与安全闸门；实际JSON校验和差异审阅后部署两站。此前Proposed/待最终确认文字保留为阶段记录，由本段在该范围替代；不授权额外Daily、Wind、DeepSeek、付费调用、其它新源或协议重标。首次生产与两站验收以实际回执决定，不由批准本身声明完成。
