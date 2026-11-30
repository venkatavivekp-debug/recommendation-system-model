# ContextFit Verification

## Application Stabilization Record

This section describes the current live application. The Adaptive Core v1 observations below it are retained historical evidence, not measurements of this revision. Neither set of application checks measures Amazon ranking accuracy. The original Amazon study, controlled BPR/A/B/C extension, evaluation protocol and checkpoints are unchanged.

### Architecture and Score Contract

The existing path remains candidate generation, explicit eligibility, domain features, base relevance, per-user/per-target-domain LinUCB, diversity selection, explanation and durable impression logging. Feedback learns from the original stored impression, not client-provided features. No second recommendation service or new algorithm was introduced.

Let B be the domain's base score, x the canonical eight-feature vector, and A/b the target-domain policy state:

```text
A initially = I; b initially = 0; theta = solve(A, b)
e = theta^T x
u = min(0.08, 0.08 * sqrt(x^T solve(A, x)))
rankingUtility = B + 0.25 * e + u
preferenceUtility = B + 0.25 * e
Fit = clip(preferenceUtility, 0, 1)
A += x x^T; b += reward * x
```

Lambda remains 1, alpha 0.08 and dimension 8. Feature order remains bias, baseRelevance, preferenceMatch, feedbackAffinity, sessionIntentFit, attributeFit, contextFit, crossDomainFit; clip each to [0,1], substitute zero for missing/nonfinite values, then divide by sqrt(8). Rewards remain Select/Save +1, Helpful +0.5 and Not Interested -1. Silence and views do not update the policy. Exploration is uncertainty-driven, not random swapping.

| Field | Meaning and units |
| --- | --- |
| `scoreTrace.baseScore` | Base relevance B before this policy's contribution; existing domain-specific scoring remains in place. |
| `banditExploitation` | Predicted linear reward e, not a probability. |
| `adaptivePolicyContribution` | 0.25 e. |
| `banditExploration` / `explorationBonus` | Capped uncertainty bonus u. |
| `banditScore` | Legacy diagnostic e + u; not the final combined ranking utility. |
| `rankingUtility` / `scoreTrace.finalScore` | Full-precision B + 0.25 e + u, not clipped for ranking. |
| `fitScore` / `fitScorePct` | Bounded preference utility in [0,1] / [0,100]. |
| `confidence` / `confidencePct` | Compatibility aliases for Fit, not calibrated confidence. |
| `score` | Compatibility ranking utility multiplied by 100; may exceed 100. |
| `diversityAdjustment` | Zero where diversity is enforced by selection, not numeric score modification. |

Canonical Fit takes precedence over compatibility fields in every updated card. Missing Fit is shown as unavailable, not zero. Only display formatting rounds values. A candidate can rank above another with higher displayed Fit because exploration or diversity affects selection. The existing score-details disclosure explains this distinction. Top-level and nested adaptive traces agree.

B is not one universal nutrition formula. Food's existing `recommendationEngine` combines macro, calorie, preference, history and goal features, with an allergy penalty and normalized weights. `rankWithUnifiedPipeline` retains its configured heuristic/local-model blend (heuristic alone, or 0.2 heuristic + 0.8 local-model score); `optimizationService` retains 0.7 base + 0.3 weighted objectives. The legacy item-feedback prior is then incorporated before LinUCB. These live local models are not the Amazon NeuMF checkpoints. The separate contextual scorer retains weights 0.34 macro / 0.28 calorie / 0.22 preference / 0.16 legacy feedback and, when intent exists, 0.68 base + 0.32 intent. Media retains 0.72 winning context mode + 0.28 mean mode score, then its existing 0.62/0.38 session-intent and 0.76/0.24 legacy-affinity blends when applicable. The implementation and emitted traces define the exact intermediate rounding and configured weights; none were tuned to improve fixture outcomes.

### Preference and Context Mapping

| Existing input | Actual effect |
| --- | --- |
| Diet and allergies | Known conflicts excluded before ranking and after soft search-filter relaxation; session requests cannot weaken stored vegan/vegetarian constraints. Unknown allergen information is not verified safe. |
| Nutrition goals / macro preference | Remaining-nutrition and macro-fit features. Missing nutrients remain missing and cannot earn zero-calorie, low-fat or macro-balance benefits. |
| Cuisine | Candidate cuisine matching and preference contribution. |
| Fitness goal | Existing Food goal-alignment feature. Fitness advisory guidance itself remains rule-based. |
| Activity / intensity | Existing generic Fitness relevance and explicit Food/Media context. No new Fitness endpoint. |
| Movie genres / moods | `favoriteGenres` / `preferredMoods`; not substituted for music preferences. |
| Music genres / moods | `musicGenres` / `musicMoods`. |
| Walking / workout music preference | Existing mood feature for the matching activity context. Explicit workout-session music intent takes precedence over the profile activity default. |
| Preferred languages | Retained language metadata; matching language 1, known mismatch 0.35, unknown 0.5 caps the existing Media context-fit feature. Language codes and names are normalized; unknown language is not assumed English. |
| Typical watch time | Duration-fit target unless an explicit session duration applies. |
| Disliked genres | Existing genre-match penalty, not an absolute exclusion. |
| Temporary food/music intent | Session-intent feature; does not rewrite long-term taste or update a policy without feedback. |
| Recent workout | Explicit source domain/event/timestamp, target domain and applicability reason; changes target features, not source-domain learned parameters. |

`typicalMusicContexts` is retained legacy profile metadata, not a newly claimed ranking input. Local Media variants contain simulated attributes and are labeled accordingly. TMDB/Spotify identity is distinguished from estimated runtime, mood, energy or tempo; missing language remains unknown. This is not validated audio analysis, verified movie runtime, or evidence of real-user satisfaction.

### Correctness and Persistence

Corrected defects include ambiguous score units and exploration-as-Fit; invalid Food actions becoming positive feedback; partial local feedback/save writes; duplicate-retry revision increments; account-crossing search caches and late responses; stale feedback messages attached to replacement cards; music preferences borrowing movie fields; omitted language/activity preferences; missing workout provenance in moderate-activity branches; unknown nutrition becoming zero; strict diets/allergies bypassed by relaxed search or recipe fallbacks; invented fallback scores/activity totals; synthetic pre/post-workout nutrient multipliers; and fallback mode turning failed writes into successful HTTP responses.

Local JSON feedback, policy/history changes and affected saves now share one serialized draft and atomic file rename. Injected history/write failures roll back the group; concurrent saves retain both items. Receipts prevent the same action on an impression from learning twice. Different explicit actions on one impression remain distinct. Durable impressions are persisted before returning IDs. Collection projections copy only requested data, retaining isolation and writes; no private-user global cache or write-behind queue was added.

These guarantees apply to the supported single-process JSON adapter, not multi-process writers or power-loss durability. Mongo adaptive feedback and the associated save operations fail before mutation with HTTP 503 / `ATOMIC_FEEDBACK_UNAVAILABLE`; reads and safe profile operations remain available. The guard applies to the current adapter even if a server could support transactions. Mocked service/HTTP tests verify the guard and failure status, including fallback mode; **no real MongoDB integration or transaction test was available**. Deployments needing those operations must use the JSON configuration or separately validate a transactional/recoverable Mongo implementation.

Empty eligible sets remain empty. Provider/time-out unavailability and internal generation failure have distinct status labels; missing score is a separate display state. No canned fallback is passed off as personalized scoring or dietary-safe food. Normal local catalogs still run through eligibility/scoring and retain their demo/estimate disclosure. Informational food lookup and local nutrition data remain estimates, not dietary or medical verification. The documented dashboard timeout remains a runtime limitation; no recovery guarantee or timeout increase is claimed.

### Controlled Behavioral Evidence

The same isolated accounts and fixed-condition harness were used before/after; no real user data or offline research experiment was used. Counts refer to fixture candidates, not recommendation accuracy.

| Scenario | Preserved before evidence | Final evidence |
| --- | --- | --- |
| Known peanut conflict | 12 conflicting candidates in query pool | 0 candidates |
| Vegan BBQ search | 10 incompatible results | 0 results; honest empty state |
| Missing fat in diagnostic scorer | Unknown tied known zero-fat at base 0.8446 | Unknown base 0.5454; known zero-fat 0.8446 |
| Missing nutrition in live Food path | Reproduced null-to-zero conversion | Null retained; calorie/macro/goal benefits unavailable, tested through live ranking service |
| Protein versus carbohydrate preference | Chicken / Lentils respectively rank 1 | Preserved |
| Indian versus Italian cuisine | Matching cuisine rank 1 | Preserved; 0.055 base difference in otherwise matched fixture |
| Moderate workout context | Workout intent dropped | Intent and provenance retained |
| Documentary / comedy | 4/8 and 7/8 matching genres | 4/8 and 7/8; no forced improvement |
| Calm / energetic music | 1/8 and 3/8 matching fixture labels | 8/8 and 7/8 in final catalog check; simulated labels, not factual relevance judgments |
| Language / duration / activity defaults | Incomplete wiring | Fixed-candidate tests distinguish matches, mismatches, unknown language and explicit context |
| Unavailable / failed / empty Media | Canned fallback Fit could appear | Empty arrays with distinct availability states; no policy update |

The preserved deterministic Food and Media ablation each starts with the relevant candidate at rank 2 under base-only scoring. Twelve simulated alternating positive/negative feedback events move it to rank 1; duplicate retries leave exactly twelve policy updates. Relevant exploitation is 0.6016805296214565, Fit 0.6504201324053641 and ranking utility 0.6783541429632772. The contrasting candidate has exploitation -0.3014768290612798, Fit 0.4746307927346801 and utility 0.49608054017496667. This is a controlled learning check, not a real-user accuracy experiment or unbiased off-policy estimate.

Independent checks use the rank-one inverse identity for all four rewards, verify original-impression vectors, symmetry/finiteness and bounded exploration, exercise malformed-state rejection, and compare 1,000 repeated synthetic updates against a closed-form solution. Concurrency/retry, user/domain isolation and trace arithmetic remain tested. No LinUCB parameters or reward mappings changed.

### Browser Evidence and Its Limits

Actual isolated-account workflows covered login/dashboard, Food Select/Not Interested, Media Helpful/Save, saved items, fresh login, profile changes, search, account switching, workout creation/removal, session intent, history and profile navigation. Persisted policy counts and matrices, not just card appearance, establish isolation.

In the retained Food browser scenario, Turkey Sandwich exploitation changed 0.01718081976472971 to 0.21677637382831008; base stayed 0.6070681212121212, Fit changed 0.6113633261533036 to 0.6612622146691987, and utility changed 0.6522540898793397 to 0.6969748175333097. Food updates advanced 2 to 3. Not Interested on Lentils advanced 3 to 4 and suppressed the exact item across a new authenticated session. These cards preceded removal of synthetic workout variants; the historical item labels/scores are retained, not claimed as current catalog output.

Sunny Walk Vibes Playlist received Helpful +0.5, advancing Media updates 1 to 2; Save advanced 2 to 3. Food/Fitness policy state stayed unchanged. A 40-minute workout changed Food crossDomainFit 0 to 0.5 and sessionIntentFit 0 to 1 without changing any policy matrix or stable preference; deleting that activity reset the temporary features. A delayed older search response could not overwrite the newer result. A deliberately rejected feedback request showed an error without changing persisted state; refreshing to a new impression removed the old card's error.

The final read-only closure compared 22 rendered Food/Media cards to authoritative API Fit values, checked score explanations and deduplication, and exercised controlled unavailable, generation-failed and empty states. Those failure states were injected in the browser adapter; backend tests separately cover their service/HTTP behavior. They are not evidence of a live third-party outage or Mongo integration. No new feedback was submitted in this closure. Dashboard/Workout/Discover/History/Profile showed no overflow or broken images; mobile dashboard width was 390 px without horizontal overflow. Fresh browser acceptance recorded zero application errors. Earlier development-session HMR errors and temporary-helper locator/quoting errors are not represented as clean runs. Local JSON fallback and missing-provider warnings are disclosed, not hidden.

### Research Roles and Limits

The live generation/scoring/diversity pipeline follows the separation described in [Google's recommendation workflow](https://developers.google.com/machine-learning/recommendation/overview/types). [LinUCB](https://arxiv.org/pdf/1003.0146) supplies the linear solve/uncertainty/update foundation; ContextFit uses per-user/domain feature policies plus a base score and bounded bonus, not a faithful reproduction of the paper's disjoint-arm deployment or a transferred regret guarantee. [Impatient Bandits](https://arxiv.org/html/2501.07761v1) motivates adaptive exploration, not implemented delayed rewards. [TimeMCL](https://arxiv.org/html/2506.05515v1) motivates multiple plausible outcomes only: no WTA training is claimed. [SyNCRec](https://arxiv.org/html/2407.11245v2) motivates caution about negative transfer; its sequential architecture is not implemented. [CRSLab](https://aclanthology.org/2021.acl-demo.22/) informs interaction boundaries. [Microsoft Recommenders](https://github.com/recommenders-team/recommenders) informs evaluation workflow. [NeuMF](https://arxiv.org/abs/1708.05031) and [BPR](https://arxiv.org/abs/1205.2618) remain offline foundations/baselines under the frozen ContextFit protocol, not live-app accuracy evidence or direct reproduction of their published numerical benchmarks.

The application checks do not establish calibrated reward probabilities, clinical/dietary safety, real-user satisfaction, causal benefit or production latency. Three offline training seeds and paired-user bootstrap have their previously documented limits. No academic conclusion or frozen result changed.

### Matched Local Performance

The preserved baseline and final run both used Node **22.23.2**, local providers, a single-process JSON store copied from the same **2,291,488-byte** main fixture and **5,715,381-byte** impression fixture, localhost HTTP requests, one cold request, three warmups and **30 measured sequential requests per endpoint**. Feedback used 30 explicit actions in a separate disposable benchmark copy. The original fixture and personal stores were not mutated. Impressions remained durable; no persistence was disabled. Earlier Node 20 measurements are not mixed into this table.

| Request | Baseline median / P95 ms | Final median / P95 ms | Median change |
| --- | ---: | ---: | ---: |
| Food, limit 8 | 174.57 / 203.89 | 142.64 / 164.90 | -18.29% |
| Media, daily | 364.55 / 405.74 | 290.33 / 325.68 | -20.36% |
| Nutrition remaining | 564.37 / 596.89 | 479.29 / 565.32 | -15.07% |
| Dashboard | 1660.51 / 1775.19 | 1498.66 / 1608.70 | -9.75% |
| Feedback | 158.28 / 170.81 | 141.01 / 157.21 | -10.91% |
| Feedback + fresh list | 421.76 / 449.23 | 376.72 / 394.04 | -10.68% |

The same-source read-projection control measured Food **171.27**, Media **365.98**, Nutrition **557.09**, Dashboard **1668.06 ms** medians without projection. The paired projection-enabled run measured **142.77 / 291.52 / 471.80 / 1510.83 ms** respectively: approximately **16.64% / 20.35% / 15.31% / 9.43%** reductions. Thus there is measured support for copying fewer collections; no global private-data cache or write-behind mechanism was needed. Instrumented read/write and impression timings dominate the small policy solve; inclusive timings overlap and must not be summed as independent costs.

These are local engineering observations, not production SLAs or causal statistical estimates. The final measurement follows the complete source freeze, including metadata serialization. Host load, growing impression logs and wall-clock context can vary across sessions; the workload did not freeze the wall clock. All intermediate measurements are retained: one intermediate feedback-plus-refresh P95 was **554.69 ms**, above the baseline **449.23 ms**, whereas the final observation was **394.04 ms**. That variation is a reason not to promise a universal percentage speedup or conceal a tail-latency regression. No further optimization was performed.

### Final Validation and Change Inventory

All automated checks used Node 22.23.2 and the existing research Python environment. The final results are backend **66/66**, frontend **9/9**, research **123/123**, frontend lint/build PASS, **187 JavaScript syntax checks** and **48 Python AST syntax checks** PASS. The build validates JSX. No skipped or cancelled test is counted as passing. Backend count increased from 64 to 66 because generic missing-score and live missing-nutrition regressions were added; existing assertions were retained or corrected to enforce the approved strict-diet behavior.

Hash comparisons found **664/664 original protected files**, **730/730 research files including the controlled extension**, and **9/9 selected checkpoints unchanged**. Both personal runtime JSON stores and the other four personal/configuration baseline paths (including the pre-existing root lockfile) matched their saved hashes. Tests and browsers used disposable accounts/stores outside the repository. No Amazon training, checkpoint scoring or result regeneration occurred.

The final metadata-disclosure browser check verified all **19 displayed Media cards**, including repeated focus/list presentations, carried the local-demo notice; policies and saved/profile state did not change. The earlier 22-card Fit comparison remains applicable because the final disclosure change does not alter numeric scores. The additional live-nutrition fix changes missing-data behavior only; the catalog examples used known nutrition. A fresh full regression run includes both corrections. Browser timers required waiting for actual responses rather than assuming a fixed delay; helper failures were not counted as application passes.

The production build reports main JS **272.18 kB / 90.17 kB gzip**, Dashboard chunk **52.40 / 13.17 kB**, and CSS **19.55 / 4.93 kB**. The preserved earlier build was main JS 271.72 / 90.06 kB and Dashboard 57.15 / 14.68 kB. Removal of canned fallback content reduced the Dashboard chunk; this is not a claim of measured browser startup acceleration. The external build-output-directory warning is expected.

The final cleanup removed only the two verified unused candidates:
- `frontend/src/assets/react.svg`: unused starter asset, with no runtime, build or test reference. Historical research hash inventories mention the old asset; those inventories remain unchanged as provenance, not current runtime dependencies.
- `@react-google-maps/api` from `frontend/package.json`, plus its nine exclusively used transitive packages from the frontend lockfile. No first-party import or build/test usage was found. Shared dependencies were retained; no package was added or upgraded.
- `frontend/public/vite.svg` remains because the HTML references it. The pre-existing untracked root `package-lock.json`, all research/history/evidence and external verification helpers remain untouched. No broad cleanup was performed.

After cleanup, frontend tests passed **9/9**, lint passed and the production build passed with Node **22.23.2**. Main JS, Dashboard and CSS sizes remained the same at the reported precision above; no runtime speedup is claimed for removing an unused asset or dependency. Fresh hash checks again matched all 730 research files, 664 protected originals, nine checkpoints and six personal/configuration baseline paths. Backend/research test and syntax results above are retained from the approved source freeze; cleanup changed no executable source.

The following **53 tracked paths** are the complete stabilization change inventory: 43 application files, three test files, four documentation files, two dependency manifests and one deleted unused starter asset (**52 modified, one deleted**). There are no new production modules or scientific edits. The branch is `improvement/contextfit-stabilization`, based on `b73053681f0681c6e1540a9b7bb79768d581fe00`. The untracked root lockfile predates this work and is excluded from the commit.

| Path | Classification | Reason |
| --- | --- | --- |
| `README.md` | Documentation | Current Fit, persistence, validation and latency; label historical evidence. |
| `REPORT_NOTES.md` | Documentation | Link the controlled extension and distinguish its seed policy. |
| `docs/PROJECT_SUMMARY.md` | Documentation | Include matched BPR/three-seed findings and their uncertainty limits. |
| `backend/src/controllers/contentController.js` | Application | Preserve empty failure states; remove fallback re-ranking. |
| `backend/src/controllers/foodController.js` | Application | Reject invalid actions; pass stored restrictions to search. |
| `backend/src/middleware/errorHandler.js` | Application | Do not convert failed operations to HTTP success. |
| `backend/src/models/dataStore.js` | Application | Atomic transaction draft and isolated collection projections. |
| `backend/src/models/recommendationInteractionModel.js` | Application | Read only the needed feedback collection. |
| `backend/src/models/userContentInteractionModel.js` | Application | Read only the needed Media history collection. |
| `backend/src/models/userModel.js` | Application | Projected user reads and idempotent policy revisions. |
| `backend/src/services/banditDecisionService.js` | Application | Separate Fit/utility, synchronize traces, validate stored vectors. |
| `backend/src/services/candidateGenerationService.js` | Application | Enforce eligibility and preserve unknown nutrition. |
| `backend/src/services/contentRecommendationService.js` | Application | Wire existing preferences, honest metadata/failures, atomic saves. |
| `backend/src/services/crossDomainMappingService.js` | Application | Retain workout context in existing rule branches. |
| `backend/src/services/dataProviders/foodDataProvider.js` | Application | Remove synthetic workout nutrient multipliers. |
| `backend/src/services/dataProviders/movieDataProvider.js` | Application | Preserve real language or unknown instead of assumed English. |
| `backend/src/services/dataProviders/songDataProvider.js` | Application | Retain supplied language. |
| `backend/src/services/explanationService.js` | Application | Do not describe a known-allergen check as safety verification. |
| `backend/src/services/fallbackReliabilityService.js` | Application | Remove fabricated recommendation/score fallback paths. |
| `backend/src/services/feedbackLearningService.js` | Application | Atomic JSON feedback and explicit Mongo fail-closed boundary. |
| `backend/src/services/feedbackStorageService.js` | Application | Do not default missing feedback to Select. |
| `backend/src/services/foodLookupService.js` | Application | Apply restrictions to suggestions; remove fabricated search fallback. |
| `backend/src/services/mealBuilderService.js` | Application | Do not bypass diet/allergies when ingredients are exhausted. |
| `backend/src/services/mlModelService.js` | Application | Correct known-allergen explanation label only; no model change. |
| `backend/src/services/optimizationService.js` | Application | Correct known-allergen explanation label only; no weights change. |
| `backend/src/services/recommendationEngine.js` | Application | No nutritional benefit for missing nutrient values. |
| `backend/src/services/recommendationScoringService.js` | Application | No low-fat bonus for unknown fat. |
| `backend/src/services/recommendationService.js` | Application | Explicit units, no positional invented Fit, preserve missing nutrition. |
| `backend/src/services/searchService.js` | Application | Retain strict eligibility when soft filters relax. |
| `backend/src/utils/fallbackData.js` | Application | Return unavailable shapes without invented user totals or food. |
| `backend/test/api.test.js` | Test | Analytical, constraint, persistence, preference, fallback and regression tests. |
| `docs/VERIFICATION.md` | Documentation | Current evidence, score contract, limits and exact change inventory. |
| `frontend/package.json` | Dependency cleanup | Remove unused Google Maps integration dependency. |
| `frontend/package-lock.json` | Dependency cleanup | Remove only unused dependency entries; retain existing package versions. |
| `frontend/src/assets/react.svg` | Deleted starter asset | No runtime, build or test reference; historical hash inventories preserved. |
| `frontend/src/App.jsx` | Application | Remount account-specific routes on account change. |
| `frontend/src/components/ContentRecommendationCard.jsx` | Application | Canonical Fit and explicit estimated/demo metadata disclosure. |
| `frontend/src/components/DashboardFocus.jsx` | Application | Canonical Fit, missing nutrients and accurate context heading. |
| `frontend/src/components/FeedbackActions.jsx` | Application | Bind pending/error/success to impression and request. |
| `frontend/src/components/FoodScanPanel.jsx` | Application | Canonical explicit score units and unavailable Fit. |
| `frontend/src/components/SearchResultCard.jsx` | Application | Canonical explicit score units and unavailable Fit. |
| `frontend/src/context/AuthContext.jsx` | Application | Clear account-owned search state on login/logout. |
| `frontend/src/pages/DashboardPage.jsx` | Application | Reject stale responses and distinguish empty/failure states. |
| `frontend/src/pages/ResultsPage.jsx` | Application | Account-owned results and latest-request refresh handling. |
| `frontend/src/pages/SearchPage.jsx` | Application | Account-owned searches and stale-response protection. |
| `frontend/src/services/api/client.js` | Application | Ignore prior-session results and prior-session 401s. |
| `frontend/src/services/api/foodApi.js` | Application | Account/profile-scoped search cache. |
| `frontend/src/services/api/session.js` | Application | Clear search state on invalidation. |
| `frontend/src/utils/fallbackData.js` | Application | No canned recommendation, score or activity fallback. |
| `frontend/src/utils/recommendationDisplay.js` | Application | Explicit Fit units and truthful score explanation. |
| `frontend/src/utils/storage.js` | Application | Shared narrow session-search cleanup. |
| `frontend/test/recommendationDisplay.test.js` | Test | Fit units, missing values, trace and fallback regression tests. |
| `frontend/test/sessionExpiry.test.js` | Test | Account/profile cache and late-session regression tests. |

## Retained Adaptive Core v1 Record

Everything below is historical verification of earlier project states. Its counts, latency and score-display observations are superseded by the stabilization validation above where applicable; the original observations are not rewritten.

## Final System State

ContextFit: Context-Aware Adaptive Recommendation with Transferability-Aware Cross-Domain Learning has two separate components. The live React/Node application provides Food, Fitness and Media context, explicit feedback, per-user/per-target-domain LinUCB, diversity selection and explanations. The frozen offline NeuMF/Amazon study supplies quantitative evidence about preference transfer; its models do not serve the live app.

The observations below are the retained results of the completed Adaptive Core v1 browser verification. They are system-behavior observations, not offline recommendation-accuracy measurements or guarantees about every user's ranking. The numerical examples are transcribed from that verification record; they are not new measurements from the interface captures. Private session payloads, tokens and runtime datastores are not committed. Repeatable integrity checks are in `backend/test/api.test.js` and `frontend/test/recommendationDisplay.test.js`.

## Adaptive Core v1 Verification

### Food Feedback

| Turkey Sandwich | Before Select | After Select |
| --- | ---: | ---: |
| Rank | 2 | 2 |
| Final score | 0.69218 | 0.75927 |
| Bandit exploitation | 0 | 0.29163 |
| Food policy update count/revision | 0 | 1 |

Select supplied reward +1 and used the **original stored impression feature vector**. Fitness and Media learned policy state remained unchanged. The increased exploitation and total score show a positive adaptive effect without forcing the candidate to rank 1. Other scoring components still matter; this is not a claim that every component besides exploitation stayed fixed.

For **Last Resort Grill**, Not Interested supplied reward -1. The item was suppressed on a fresh recommendation request and remained suppressed after logout/login. The update used the original stored impression vector and advanced Food policy state once, leaving Fitness and Media unchanged. After both Food interactions, Food update count/revision was **2**. Replaying the same feedback receipt did not apply a second policy update.

### Policy Specification

The implementation is `backend/src/services/banditDecisionService.js`; reward mapping is `backend/src/utils/feedbackSignals.js`. Policy version is `contextfit-bandit-v1`, schema version is `contextfit-features-v1`, dimension is **8**, ridge **lambda = 1**, and exploration coefficient **alpha = 0.08**.

Feature order: `bias`, `baseRelevance`, `preferenceMatch`, `feedbackAffinity`, `sessionIntentFit`, `attributeFit`, `contextFit`, `crossDomainFit`. The bias is 1. Other values are clipped to [0,1], missing/nonfinite values become 0, and each vector component is divided by sqrt(8). Sources and domain-specific fallbacks are documented in [Frozen Feature Schema](../README.md#frozen-feature-schema).

```text
A = I; b = 0
theta = solve(A, b)
exploitation = theta^T x
exploration = min(0.08, 0.08 * sqrt(x^T solve(A, x)))
finalScore = baseScore + 0.25 * exploitation + exploration

A += x x^T
b += reward * x
```

Explicit rewards are Select +1, Save +1, Helpful +0.5 and Not Interested -1. Silence, views, shown impressions and ignored/unknown actions do not update this policy. No delayed reward is inferred. Cholesky solves avoid persisting an inverse; invalid state fails closed. The server binds feedback to the authenticated user, domain, candidate and stored versioned impression, not a client-supplied feature vector.

## User and Domain Isolation

The second account had independent adaptive policies and impression IDs. The first account's suppression was not inherited: Last Resort Grill remained available to the second account. Fresh login preserved the first account's Food state and suppression.

Policy state is stored as `adaptivePolicies[targetDomain]` on each user, with its own matrix, reward vector, update count, revision and feedback receipts. Food feedback did not mutate Fitness or Media state; Media feedback did not mutate Food or Fitness state. There are no hidden shared adaptive embeddings or learned cross-domain policy parameters.

## Cross-Domain Context Verification

Workout/activity context changed Food **crossDomainFit from 0 to 0.36333**. Food features changed through explicit context, while Fitness learned policy state remained unchanged. Provenance retained `sourceDomain`, `sourceEvent`, `sourceTimestamp`, `targetDomain` and the applicability `reason`, alongside source context and derived values. This is the Transferability Guard: cross-domain information changes target-domain context features, not another domain's adaptive parameters.

Fitness/activity advisory guidance remains rule-based. The existing generic ranked Fitness candidate path uses LinUCB where applicable; there is no separate ranked endpoint added solely for symmetry. Fitness can supply explicit context to Food/Media without sharing its learned state.

## Session-State Verification

Temporary intent changed **sessionIntentFit from 0 to 1** and affected recommendation context. Persistent profile/taste state remained unchanged, and removing temporary workout/session context reset the temporary features. Long-term preferences, goals, retained affinities/dislikes and learned policy state persist separately from transient intent and recent meal/activity context. Setting intent alone does not create a reward update.

## Media Adaptation Verification

For **Back In Black**, Helpful supplied **+0.5** reward. Media policy updates advanced **0 to 1**, using the original stored impression feature vector. A fresh request had exploitation **0.19143**. Food and Fitness adaptive state remained unchanged. Impression IDs reached the client and were referenced by feedback. No arbitrary rank jump was required.

## Explanation Integrity

Food and Media explanations were checked against actual `scoreTrace` and context. Relevant fields include `baseScore`, `feedbackContribution`, `banditExploitation`, `banditExploration`, `banditScore`, `finalScore`, and contextual features `contextFit` and `crossDomainFit`. The UI need not display every internal value; displayed reasons must be supported by the trace/context. Fit scores are not calibrated probabilities.

## Diversity and Exploration

Exploration is an uncertainty-driven UCB bonus, not downstream random swapping. Existing deterministic tests show that higher uncertainty can elevate a candidate with lower exploitation; no separate browser example is claimed. Diversity and near-duplicate selection follow adaptive ranking. Distinct Food/Media cards remained present; `diversityAdjustment` can remain numerically zero because diversity is enforced through selection rather than an extra score.

## Interface Quality Verification

Login, dashboard, Food results and expanded scoring details, feedback controls, Workout, Media, History and Profile were inspected in Chromium at 1440 x 1000. Food scoring details and Workout were also inspected at 390 x 844, without horizontal overflow. No blocking clipping, overlapping controls, unreadable values, raw JSON or broken artwork layout was found. Missing Media artwork uses an explicit fallback; local Food results identify their demo catalog and estimated nutrition. No application source change was required.

This interface check submitted no feedback, activity or profile changes. One expired-session Food request returned 401 and redirected to login with an explicit session-expired message. Normal demo login restored access; subsequent inspected requests completed without HTTP errors or uncaught browser exceptions. This expected authentication response is separate from the earlier adaptive verification's clean authenticated request record.

The captures show the existing demo state, not a replay of the Turkey Sandwich or Back In Black numerical examples:

| Capture | Evidence |
| --- | --- |
| [Dashboard](screenshots/contextfit-dashboard.png) | Current activity context and distinct Food/Media recommendations. |
| [Food ranking](screenshots/contextfit-food-ranking.png) | Ranked local-catalog results, estimates and visible fallback labeling. |
| [Food explanation and feedback](screenshots/contextfit-food-feedback.png) | Expanded score components and explicit feedback controls; no action submitted. |
| [Activity context](screenshots/contextfit-cross-domain-context.png) | Existing workout/session context and rule-based activity controls. |
| [Media ranking](screenshots/contextfit-media-ranking.png) | Contextual Media cards, expanded scoring details and feedback controls. |

The activity and dashboard captures show the context source and its target-domain use; the earlier controlled feature change is recorded in Cross-Domain Context Verification. Screenshots alone do not prove parameter isolation or recommendation accuracy.

## Performance Measurements

Recorded localhost measurements used local providers, the same machine and request shapes, three warmups and 30 measured requests per endpoint. These are engineering measurements, not production latency claims. The compact values below retain the recorded two-decimal summaries; the [README latency table](../README.md#verification-and-local-latency) retains three-decimal measurements.

| Request | Before median / P95 (ms) | After median / P95 (ms) |
| --- | ---: | ---: |
| Food | 5.14 / 7.65 | 10.21 / 12.68 |
| Media | 35.57 / 49.93 | 49.26 / 66.40 |
| Nutrition/Fitness context | 93.54 / 123.89 | 84.34 / 92.37 |

Policy-only calculation for 120 candidates was **0.380 ms median / 0.493 ms P95**, with 500 measured calls after 30 warmups. Durable impression provenance, serialization and storage contribute more to added request cost than the eight-dimensional solve. Food/Media latency increased; Nutrition's observed decrease is not evidence of a production speedup. No latency experiment was repeated for documentation changes.

## Automated Validation

| Check | Final validated result |
| --- | --- |
| Backend tests | 51/51 passed |
| Frontend tests | 5/5 passed |
| Frontend lint | Passed |
| Frontend production build | Passed with Node 22.23.2 |
| Research tests | 113/113 passed |
| Backend JavaScript syntax | 158 files passed |
| Research Python syntax | 46 files passed |
| Protected research set | 664 files unchanged during documentation/interface verification |

Research tests use existing synthetic fixtures; they do not retrain the frozen Amazon experiments. Commands are in [Reproducibility](../README.md#reproducibility). The protected-set comparison includes the separately approved layout-only transferability SVG correction as its baseline; source CSV bytes and scientific values were not changed by that correction.

## Known Limitations

The completed adaptive walkthrough found no uncaught frontend errors, malformed responses, repeated feedback submissions, failed expected API calls or duplicate impression-write storm. Its transient dashboard timeout fallback after restart recovered on reload. During the separate interface check, a reload remained on the explicitly labeled fallback even though the dashboard API returned normal data; navigating through Workout and back restored the live dashboard. Reload does not guarantee automatic recovery. This is a runtime availability limitation, not a research result, and timeout behavior was not changed. Local JSON-store and unavailable-provider fallback warnings were expected and were not hidden.

These checks do not establish live recommendation accuracy, production availability or causal benefit. The JSON adapter is single-process; Mongo concurrency was not exercised against a live deployment. Provider failures can return labeled local catalogs, nutrition/artwork can be illustrative, and external playback/checkout are outside the verification. Demo authentication and in-memory rate limits are not a hardened production baseline.

The offline conclusion is bounded: the tested Amazon Food/Fitness/Media product-preference domains show weak temporal/representation relatedness, and the tested sharing approaches did not show a reliable ranking advantage under those protocols. Expanded results use one training seed; historical V2 uses three under a different cohort/protocol. Paired-user intervals do not measure training-seed uncertainty. Expanded Media has a verified zero Top-10 result. See [Final Study](../research/FINAL_STUDY.md) for exact values, limitations and research references.

## Earlier System Verification

The following observations predate Adaptive Core v1. Their test counts, ranking adjustments and runtime versions are superseded by the final sections above. They remain as evidence of the earlier system, not the current policy specification. The backend used a temporary copy of the file datastore; the normal local datastore and frozen research runs were unchanged.

### Run And Test Results

- Backend: `npm start` in `backend`, with `DATASTORE_PATH` pointing to the temporary copy; `http://localhost:5001`.
- Frontend: `npm run dev -- --host 127.0.0.1` in `frontend`; `http://127.0.0.1:5173`.
- Demo account: `user@bfit.com` / `user123`.
- Backend `npm test`: 17/17 passed, including search feedback, UTC day boundaries and positive save/helpful training labels.
- Backend JavaScript syntax checks: passed.
- Research unittest discovery: 21/21 passed. These use temporary synthetic fixtures; the MovieLens experiments were not rerun.
- Research Python compile checks: passed.
- Frontend `npm run lint` and `npm run build`: passed.

### Browser Walkthrough

Login, dashboard, food search, results, nutrition, explanations, feedback controls, exercise, media, history and profile loaded successfully. Food feedback returned 201; saving a media suggestion returned 200. The final fresh browser session showed no console errors, failed API requests, CORS failures or React warnings. Vite debug messages and the React DevTools suggestion were informational.

The dashboard showed 560 kcal consumed, 137.1 kcal burned, 422.9 net kcal and two workouts. Selected-day details agreed, with whole-number rounding. Daily totals and calendar keys now consistently use UTC. Initial dashboard loading no longer briefly displays fallback activity as real data. Only the top recommendation carries the Best Choice label.

### Feedback Before And After

The same rice search was requested before and after selecting/saving Your Pie and marking Taqueria Tsunami Not Interested through the existing controls.

| Item | Rank before | Rank after | Item affinity before | Item affinity after | Reranking score before | Reranking score after |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Your Pie | 2 | 1 | 0.5378 | 0.9026 | 0.3991 | 0.4559 |
| Taqueria Tsunami | 3 | 8 | 0.5378 | 0.4761 | 0.3981 | 0.4072 |

These were actual responses, not manually adjusted rankings. Displayed match percentages did not change. Taqueria's absolute reranking score increased slightly because shared feedback signals also changed; its item affinity and relative rank fell. This is evidence of feedback-sensitive reranking, not proof that predictive accuracy improved.

Request a new search to see updated ranking. Reloading Results alone restores its saved search snapshot. Shared food names and cuisines can transfer feedback across candidates, so the system is not learning perfectly isolated item preferences.

### Cross-Domain Checks

- Workout to food: after recording strength activity, food context changed from `daily` to `post_workout`, with high-protein/recovery guidance. Context confidence changed from 0.5 to 0.86 and calorie flexibility from 0 to 220 in this example.
- Food to fitness: the remaining-nutrition response included a 20-minute light walk suggestion tied to food context. This verifies the existing mapping, not every possible nutrition branch.
- Eating context returned shows including Brooklyn Nine-Nine, Modern Family and Ted Lasso.
- Walking and workout contexts returned music suggestions. Media saving worked; external playback was not tested.

These are application rules and contextual mappings, not neural SyNCRec learning. The UI's Model: ML label refers to the application scoring path, not offline PyTorch NCF inference.

### Safety Checks And Limits

Health and the admin adaptive summary returned 200. Invalid search and incomplete feedback returned safe 400 responses; malformed JSON returned 400 with `INVALID_JSON`. Security headers were present, and backend logs included ISO timestamps, request IDs, status and duration. The backend tests verified rate limiting. No intentional load test was run.

MongoDB and Google credentials were absent, so file storage and curated restaurant fallbacks were expected. The installed Node 20.12.2 produced a Vite version warning, although the build and dev server worked. Use Node 22.12+ for this setup. Development Strict Mode can repeat read requests; successful duplicate reads are not API failures.

Fallback images/nutrition are sample estimates. Match percentages are not calibrated probabilities. Demo authentication, in-memory rate limits and single-process JSON storage are not a production deployment baseline. This pass did not test public deployment, external checkout/playback or every possible user input.

### Earlier Screenshots

- `screenshots/01-dashboard.png`: current meal/activity totals and recommendation context.
- `screenshots/02-food-results.png`: food ranking and nutrition before the feedback example.
- `screenshots/03-explainable-ranking.png`: scoring explanation and feedback controls after feedback.
- `screenshots/05-cross-domain.png`: eating and walking media suggestions.

The captures show different points in the walkthrough, not a controlled predictive evaluation. Exact adaptive changes are recorded in the table above. Duplicate screenshots were left out.
