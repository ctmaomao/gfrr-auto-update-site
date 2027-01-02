# ADR-0103: Conservative editorial normalization and private failure handling

- Date: 2026-11-10
- Status: Owner-authorized revised implementation; independent re-review and serial integration pending.
- Base: `16a6cea14b2fac25fc362b7d9d7724ed84e2737e`.

## Acceptance baseline

The owner approved OFR migration, advisory length/section/source-count targets, evidence-backed limited single-search Bubble generation, deterministic formatting repair, truthful publication states, and preserving facts, units, dates, snapshots, budgets and final writer checks. This follow-up implements normalization and safe diagnostics. The coordinator explicitly approved the narrow existing-workflow changes needed to stop raw rejected/unsaved artifact disclosure. No further provider call, no-news generation mode, budget initialization/reset, new access, credentials, private storage or permission change is authorized. Status and follow-up adaptation are separate ADR-0104 work.

## Review correction: pressure numbers remain prohibited

Independent review rejected the initial proposal to replace the pressure digit ban with numeric-token membership in cited text. A number appearing in a disclaimer is not evidence that it is the current reading: the unchanged fixture has index zero but includes `0–100` in a disclaimer, allowing a false reading of 100 after removing the ban. Parenthesized/bracketed amounts, percentages and durations could also borrow bare numbers when the parser lost their units. These were real regressions, not evidence that the original rule was merely cosmetic.

The revised implementation restores the backend and browser pressure numeric guard. Pressure readings remain program-injected. The same narrow detection-only list-marker view is used in both guards so `1. 关注融资条件。` does not count as a numeric pressure claim. Actual digits, financial expressions, dates and periods still fail even when their number appears elsewhere in cited evidence. The forged999 browser negative is restored. The earlier positive test accepting copied pressure readings and its corresponding policy claim are withdrawn.

The general prose parser still has inherited semantic limits, including wrapped units and some denominator forms. This patch does not claim to bind every number to the correct economic fact, redesign accounting syntax, remove parentheses/signs, or solve semantic correctness across all article sections.

## Existing protections retained

OFR-v2 already permits short prose, empty optional sections and fewer than twelve sources. Bubble already supports limited single-search coverage and warning-only short prose. Bubble's writer loads the saved projection and current target, revalidates original transient input/news/output, current source digest, timestamps, provenance, review and a fresh projection immediately before atomic write. Its failure does not mutate the target. These gates, scoring and budget settlement are unchanged.

Four recent runs show different causes: Bubble 42730102677 stopped at budget currency admission; 42753287944 stopped at unhealthy search with no credible evidence; 42761513954 passed generation/publication before later factual quarantine; Macro 42770057296 failed the output contract. Macro's rejected text was not retained, so the semantics of its rejected numeric atoms cannot be recovered from diagnostics.

## Narrow formatting and diagnostics

- Number detection masks only one/two-digit line-start list markers followed by whitespace and an explicit Chinese prose introducer. It never rewrites the article. Ambiguous markers, English/date/financial/unit starts, decimals, dates, quantities and unsupported durations remain checked. 一元化 followed by 解释/分析/理解/视角 is a lexical expression, while 一元/一元人民币 and 一元化为美元 remain financial tokens. No blanket whitelist for 1 or 7 exists.
- Only absent optional arrays become empty arrays and absent optional historical comparison becomes null. Wrong types remain untouched and fail validation; Bubble adds its missing primitive historical-comparison rejection. Required fields, unknown citations and unsupported facts are never repaired.
- Failure diagnostics expose fixed rule codes, schema-bound paths, bounded counts, canonical numeric keys with bounded grammar and registered source references. Arbitrary legacy errors, unknown keys/IDs, unparsed financial text, URLs and arbitrary provider metadata remain process-local. Credential-derived numeric keys are omitted. Merged root evidence diagnostics identify actual output fields. This is diagnostic information, not proof of claim truth.

## Artifact and log privacy

Removing `replayCandidate` alone was insufficient. Bubble can write a provider-accepted candidate which later quality review rejects, and the old workflow uploaded that entire file. Macro's old uploader ran before final writer validation. Both existing refresh workflows now upload only `safe-diagnostic-receipt.json`; there are no raw-success exceptions, raw failure bundles, wildcards or projection/input/news uploads. Artifact names remain `bubble-watch-weekly-editorial-<run_id>` and `macro-risk-editorial-refresh-<run_id>`, with three-day retention. Upload requires successful preparation of the exact receipt file.

The receipt helper reads only fixed known transient filenames, caps each read at 2 MiB and refuses symlinks/nonfiles. It emits byte counts, SHA256 hashes, fixed provider/review/writer/save step outcomes, bounded review counts and an explicitly sanitized provider diagnostic projection. It never copies candidate, news, input or review text. CLI terminal error logs in provider/review/projection/writer paths withhold arbitrary parser/validator exception text. The receipt schema is `editorial-safe-diagnostic-receipt-v1`; `repositorySaveVerified` and `livePublicationVerified` remain false. Save-step success is not independently verified remote save or live deployment.

Transient runner files remain available to validation/writing. Accepted articles are retained only through the ordinary protected production Git path. Previously preserved historical/private artifacts are untouched; explicit offline replay helpers still work on already-authorized originals but cannot promote them. No full rejected/unsaved generation text is retained by ordinary artifacts. Hashes cannot reconstruct that text. The loss of future replay/debug recovery is an intentional privacy tradeoff, not complete generation retention.

## Interim follow-up compatibility gap

The old Bubble follow-up downloads raw `news-discovery-latest.json` to prove a no-credible-news skip before reserving its once-weekly recheck. Receipt-only future artifacts no longer contain that evidence. The existing classifier will conservatively report unverified and cannot reserve that recheck until ADR-0104 adds independently reviewed safe evidence. This patch does not change any reservation history, predicate, budget guard or recheck admission. It does not claim monitoring/status work is complete or fabricate source counts.

## Assertion changes and verification

The old mocked-provider expectation of a full rejected replay candidate is replaced by an absence requirement. The old 30-day raw failure-evidence upload test is replaced by an exact three-day receipt-only artifact assertion. Both workflow checkers retain all prior call/budget/source/writer guards and add the receipt-only allowlist. No fact or provenance assertion is relaxed. The browser forged999 assertion remains in place.

Synthetic tests exercise wrong pressure labels already numerically present in cited evidence, wrapped financial/unit/date forms through validation/writer/browser, legitimate list formatting, absent-only defaults, final Bubble evidence revalidation and output privacy. Artifact tests cover provider rejection, later quality rejection, writer failure, push failure/cancellation and success; all retain only safe receipts. Real offline CLIs with malicious malformed payloads log fixed failure text, not payload fragments. Oversized files, symlinks and arbitrary metadata are covered.

The frontend change affects qualification only, with no layout/colors/fonts/class changes. It follows DESIGN.md and asset-version rules. No production data is changed. Full final checks, independent exact-tree re-review, serial integration and remote deployment remain distinct stages. Source-body eligibility/supplementation belongs to ADR-0102, not this patch.

### Local verification receipt (revision two)

Revision one's independent review failed and its policy was corrected; its frozen patch remains historical, not approved. Revision two `npm run check:changed` / nested `check:all` passed (exit 0). Final `npm run test:unit:coverage` passed (99.86% lines, 93.24% branches, 97.96% functions). The final affected Macro core suite passed 116 tests; focused privacy/default/grounding/writer/browser checks passed. Changed functional files passed ESLint, app syntax and whitespace checks. Full `npm run lint` still reports 222 errors with exactly identical file/line/message records to archived base.

No production data changed. Only the two existing editorial artifact workflows changed, without new secrets/permissions/provider calls. No live browser screenshots, remote CI or deployment was performed. Independent exact-tree re-review and serial integration remain pending; repository-save and live-publication truth are not inferred from these offline results.

## 2026-12-25 amendment: two more fixed codes in the receipt

Owner decision 2026-12-25 ("按此修", on the proposal to have the receipt record the specific sub-rule and to make the rewrite instructions concrete, without relaxing any check). The bounded rewrite of 2026-12-15 produced one published Macro editorial that day; the next three runs that had slots for a rewrite (2026-12-17, 12-21, 12-22) each used two slots and failed. Of those, only the 2026-12-22 receipt was still retained. It shows the rewritten draft was rejected on two fields but could not say why: all ten OFR wording sub-rules were recorded as `ofr_semantic_boundary`. Whether the other two were rejected rewrites or rewrites that timed out or came back truncated is not known. The 2026-12-24 failure left no provider diagnostics, so its receipt could not say what kind of failure it was.

- A claim row whose `ruleCode` is `ofr_semantic_boundary` may carry `subRule`. Its value must be one of the ten codes in `OFR_SEMANTIC_RULE_CODES` (`scripts/macro-risk/editorial-ofr-semantics.mjs`); any other value is dropped.
- The receipt carries `failureCategory`: the runner's own classification of the failed provider step. It is passed through when it is one of nine fixed provider categories, or a gate code of the form `deepseek_budget_*` / `deepseek_count_*` made only of lowercase ASCII letters and underscores and bounded in length (the same shape the runner's classifier already trusts; the gates define several dozen such constants). Anything else is `other`. It is `null` when no failure file was read, when it was not valid JSON or its content was not an object, and for the private Bubble claim; a JSON array has no category to read and gives `other`.

The owner's approval named the sub-rule and the rewrite instructions. `failureCategory` was not in that proposal: the implementing session added it in the same change because one of the three receipts still readable that week (2026-12-24) carried no diagnostics at all, and told the owner so in the working session before merge.

Neither value can be written by the model: one is a validator constant from a fixed list, the other a runner or gate constant in a fixed list or a fixed ASCII shape. The rule of this ADR is unchanged: no provider text, no arbitrary keys. Retention stays three days.

## 2026-12-29 amendment: name the check that refused a returned response

The 2026-12-28 Bubble run paid for one response and the weekly gate refused it as `deepseek_budget_model_changed`. Four checks share that code and neither the receipt nor the log said which one refused, so the cause cannot be recovered. The Macro failure of 2026-12-24 (14 seconds, no provider diagnostics) fits the same pattern but is not proven. The owner asked on 2026-12-28 for the recurring Actions errors to be fixed for good and had asked to keep the cost protection unchanged.

- When the gate refuses a response that did arrive, both providers now attach the ordinary sanitized response diagnostics plus `gateMismatch` (one of `response_model`, `usage_detail_fields`, `reasoning_tokens`, `reasoning_content`), the names of the usage detail fields (a fixed list, anything else is `other`) and the reasoning token count.
- `responseModel` accepts a bounded lowercase `deepseek-*` identifier instead of four literals, so an unexpected name is visible. Anything else is still dropped.
- The two provider runners append the fixed failure category, `gateMismatch`, the returned model name and the usage detail field names to their single failure line in the Actions log. Exception text and draft text never reach it. The model name is chosen by the provider, so it is printed only in the bounded form above and is otherwise `unlisted`. The retired private one-call route still logs nothing beyond the generic line.

One gap remains: when a rewrite is refused by the gate, the original contract rejection is still what is reported, so the refusal is not named.

No check was relaxed: the same responses are refused, with the same code, and a refused response still consumes its weekly slot. Retention stays three days.

## 2026-12-31 amendment: accept the documented `safety_tokens` field

The Macro run of 2026-12-31 ([52890027196](https://github.com/ctmaomao/gfrr-auto-update-site/actions/runs/52890027196)) paid for one response and the gate refused it. The line added on 2026-12-29 named the cause: `usage_detail_fields; model=deepseek-flash; usage_details=reasoning_tokens+safety_tokens`. The Bubble refusal of 2026-12-28 and the Macro failure of 2026-12-24 may have the same cause; the code of those days never recorded which check refused.

DeepSeek reviews input and output by default, and the review cannot be switched off (`safety_check` offers `low`, the default, and `high`). Its [API reference](https://api-docs.deepseek.com/api/create-chat-completion/) and [safety guide](https://api-docs.deepseek.com/guides/safety/), read on 2026-12-31, define `usage.completion_tokens_details.safety_tokens` as the tokens of that review: already included in `completion_tokens`, billed at the output price, omitted or 0 when there are none.

- The gate accepts `safety_tokens` next to `reasoning_tokens` when it is an integer from 0 to `completion_tokens`. Any other value is refused with the same code and `gateMismatch: safety_tokens`.
- Unchanged: the exact model name, `reasoning_tokens` of 0, no reasoning content, no other detail field, the request bounds, and five requests per article per UTC week. The number of calls and their price do not change.
- This widens one check on a paid call, so its pull request waits for the owner's confirmation before merge.

## 2027-01-01 amendment: say which words were refused, and say it in the log

The Macro run of 2027-01-01 ([53079596245](https://github.com/ctmaomao/gfrr-auto-update-site/actions/runs/53079596245)) passed the cost gate, then lost both its draft and its rewrite. The receipt, downloaded with the owner's approval, shows two findings on the rewrite: `root.headlineZh` with `ofr_comparison_basis_required`, and one `contract_invalid` without a field. It says nothing about the first draft, so what the rewrite request asked for that day is not known. By its code, a request of that time could name a field and a wording rule but never the word, and for findings like the second it named no field.

- Findings that carried no location now have one: `source_ref_count`, `discovery_only_support`, `timeline_date`, `unsafe_wording`, `retired_score_or_allocation`. The receipt also names `size_limit`, `text_bounds`, `array_bounds` and `object_shape` instead of `contract_invalid`.
- For refused wording the rewrite request quotes the word with up to 18 characters on each side, at most three per field and rule with a count of the rest. Every kind above has its own fix sentence. These hints match Macro messages only; Bubble's rewrite request is unchanged. The excerpt is draft text: it goes back only to the model that wrote it, and the sanitized projection drops it.
- The Macro prompt lists the words the contract refuses in any field, denials included, and tells the model to keep every checked word out of the headline.
- The Actions log line of both commentaries lists field paths and fixed codes for the first draft and the rewrite, at most eight each. Bubble findings carry no field path and mostly share `contract_invalid`. The receipt is still written and still kept three days.

No check was relaxed. The contract refuses the same drafts with the same messages; only the location and the wording sent back to the model were added. The number of calls and the weekly limit are unchanged.

## 2027-01-02 amendment: give the model the number forms the contract accepts

The Macro run of 2027-01-02 ([53238235501](https://github.com/ctmaomao/gfrr-auto-update-site/actions/runs/53238235501)) lost its draft and its rewrite again. The log and the receipt (downloaded with the owner's approval) name twelve findings on the rewrite: the headline wording, one section object with an undeclared field, and ten figures with only four codes: `year:1e1` five times, `number:8e0` three times, `month-day:12-29` and `scaled-number:9e5` once each.

The contract compares how a figure is written as well as its value. Against an English source it refuses "10年期" for "10-year", "8个基点" for "8 basis points", "12月29日" for "Dec. 29" and "90万" for "900,000". All ten codes fit that. The draft and the articles are not kept, so this is an inference, not a word-by-word check. The rewrite fixed both wording findings in the confidence note, which it had been given in words. Every field the log lists with a refused figure in the draft was refused again for a figure; those had been given as codes such as `year:1e1`.

The owner asked for the prompt to follow the source, number and structure rules, not for looser checks or a paid rerun.

- The first prompt pairs figures of each usable article with a Chinese form, next to the original wording. The program reads only complete English or Chinese figures from fixed patterns, and keeps a form only if the contract's number, unit, date and money-denominator comparisons accept it for that article. A figure it cannot read in full ("2.5 years", "$5T", "4½%", "NT$1.2 trillion", "$4,100 per ounce", or "$5…" where the excerpt was cut) is left out, and the model is told to write such figures in words. The patterns are needed: the shared parser misses some of those units, so its comparison alone would accept "5美元" for "$5T". Site facts are Chinese and are copied as they stand.
- For a refused figure the rewrite request quotes it as written, found by its own unit, and gives the listed form of the same quantity, or says to delete it. Equal digits of another unit (ten years, October) are never suggested. A figure refused in several fields is reported in each.
- An undeclared field is located (`object_shape`) and named to the model. The headline gets one ready-made wording that passes every headline wording rule for any snapshot.
- The log adds the figure's fixed code and lists up to sixteen findings per draft.

Tenors and year counts are spelled ("十年期", "三十年"), which the number check does not read, so only the pattern guards them: a tenor must stand next to a debt word such as Treasury, yield or note.

Some correct renderings stay unavailable because the contract does not equate them, for example "0.3%" for "0.3 percent", "100亿欧元" for "10 billion euros", a price per ounce, and a day whose year the article leaves out (only its month is offered). A dollar amount is also refused when the same object cites a source that mentions Canada, Australia, New Zealand, Singapore or Hong Kong; the prompt says so. Accepting these would change the check and needs the owner's decision.

No check was relaxed, and the calls per run and the weekly limit are unchanged.
