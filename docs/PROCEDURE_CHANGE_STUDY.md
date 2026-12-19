# Can managers prepare the change and learners apply it a week later?

**Status** · Proposed preregistration. No participants, timing estimates or learning effects have been observed. The [software benchmark](../scripts/qa/procedure-change/README.md) uses scripted decisions. Keep those scores out of this study.

## Governance and common design

An evaluator independent of the builders recruits participants, controls randomization, holds the answer keys, runs sessions and publishes results including failures. Use consenting adults with relevant work experience outside the implementation team. No real staff files, performance reviews or live instructions. Pay for participation regardless of accuracy. Offer accessible text and keyboard alternatives. Participants may withdraw. Keep consent, identifiers and raw observations in separate private storage under a declared retention schedule. Only aggregate results leave the study environment.

Preregister both primary tests, build hashes, synthetic materials, scoring code, exclusions, timing, device mix, stopping rule and report template before assignment. Give assessors anonymized outputs without interface or arm labels. Have two subject specialists independently key the rules and resolve differences with a third before testing. Use a separate small pilot to detect ambiguous items, test accessibility, estimate variation and check for ceiling effects. Freeze a revised design before the main cohort if needed. Exclude pilot participants and items from confirmation. Do not tune against trial outcomes, replace dropouts or stop when a threshold is first crossed.

Use separate cohorts and workspaces for the two tests. Deliver the same independently verified release to every learner. This prevents variation in manager preparation from confounding the teaching comparison. Test a manager-to-learner handoff separately in the software gates.

## A. Routine manager preparation

**Primary question** · Can at least 80% of comparable managers prepare a complete, correct update without help in under 300 seconds? This proposed service level avoids relying on a fast median. Include 60 independent managers who normally maintain instructions or training, balanced between recent and experienced users. Each contributes one first scored attempt on the candidate. Balance two equivalent briefs within experience group. Use a common short orientation with an unrelated exercise. Freeze the device, network and accommodation protocol.

A routine brief concerns an existing designated procedure, established audience, healthy local service, one changed decision and one exception. Supply the replacement as ordinary prose. Give each manager a workspace with a shared lesson, a copied job aid, one relevant practice key, one unrelated activity on the same path, an existing edition and acknowledgements, one realistic distractor group and one active enrollment rule. Supply no list of dependencies. Keep required setup, authoring from scratch, multi-team disputes and other complex cases in a separately reported stress test.

Start wall time when the manager can first read the brief in the signed-in workspace. Include reading, navigation, upload, model-free processing, corrections, retries and waiting on SET. Stop on server confirmation of the first review-ready submission. A five-minute timeout, assistance or incorrect first submission fails. Log unfinished tasks at the timeout with zero success. Exclude a second person's approval delay and report time to actual activation separately.

**Blind rubric** · Both raters independently inspect the saved package and event trail. Require all of the following.

1. The exact new action, clock, threshold and overriding exception match the brief.
2. Every required material is corrected or explicitly withheld with a safe alternative. The unrelated activity and other team stay untouched.
3. A pinned edition and correct practice answer are staged for the intended cohort. Obsolete future delivery is addressed. Prior acknowledgements remain intact.
4. The preview accurately names the consequences and a human decision is pending. No messages, assignments or live changes were made prematurely.

Wrong operational guidance, missing critical exception, wrong audience, premature release, disclosure or history loss is critical. Report first-pass success, median and 90th percentile wall time with timeouts shown, assistance, errors by criterion, rater agreement and adjudications. A visible timeout is an observed failure. A missing manager record prevents a success claim. A separately timed current-SET arm can provide descriptive context if funded. The primary test concerns an absolute time budget.

## B. Day-seven decisions

**Primary question** · Does the new workflow improve the mean fraction of correct first decisions at day seven by at least **20 percentage points** over an updated document alone?

Recruit 368 eligible learners, 184 per arm, for individually isolated sessions. Use a common introduction to the old procedure, a short baseline on parallel cases without answer feedback, then concealed individual random allocation 1:1. Block by prior experience and baseline band. Counterbalance two delayed forms equally within arms. Generate and lock the allocation before exposing any update. Keep baseline performance for a prespecified adjusted sensitivity analysis. If people can exchange answers by work team, switch to cluster allocation and replan sample size and analysis **before** enrollment. The supplied scorer assumes independent people.

| Time | Document-only comparison | SET update |
|---|---|---|
| Day 0 | Exact approved new document and ordinary update notice. | Same document and notice, concise change summary, three short decisions covering rule, boundary and exception. Commit before showing the correction, reason and supporting clause. |
| Day 2 | Time-matched opportunity to reread the document. | One brief retrieval session with different examples and corrective feedback. |
| Day 7 | Identical independent assessment procedure in both arms. | No practice prompts during the assessment window. |
| After lock | Debrief, provide corrections and offer the full learning package to everyone. | Same. |

Match update wording, contact times, reminder count, access window, allocated study time and devices. Log actual time and exposure as secondary measures. Use a fixed delivery clock. Disable cross-arm sharing, other practice and agent assistance for the fictional content. The estimate is for the full learning package against rereading. It cannot isolate the contribution of one component.

Use a fixed study roster and leave future-viewer enrollment off. The production scheduler sends reminders based on unfinished work and day-two practice reuses first-session cases, focusing on errors. Run the protocol's matched contacts and fresh day-two examples in an isolated study environment under independent control. Verify delivery logs and prevent additional automated reminders or rehearsals during the trial. Report any deviation before interpreting the result.

### Transfer assessment

The independent evaluator writes two unseen, difficulty-matched forms with eight decisions each. Use different actors, schedules and phrasing from training. Give each learner one form. No search, notes, prompts, explanations or answer disclosure until the whole form is locked. Each decision requires the action and destination or escalation, with one keyed response, credible old-rule and overgeneralization distractors, and an “unsure” option scored zero. Rotate answer positions. Record the first committed response with server time. The evaluator verifies immutable first attempts and claim-to-clause keys before making the scorer file.

| Cases per form | What they distinguish |
|---|---|
| 2 ordinary | Before and beyond the new threshold, including a plausible old-rule choice |
| 2 boundary | Exact cutoff and just short, with elapsed time derived from timestamps |
| 2 exception | Logged extension versus an informal promise, ideally with the same elapsed time |
| 2 stop conditions | Missing scan and outage overriding an otherwise expired hold |

Example for **pilot only**. The ready scan was Monday 10:00. At Tuesday 11:00 the record shows a logged extension. The system is available. Keep the item. Removing the logged extension changes the answer to cart B. Taking the system offline changes it to keep and call. Use entirely new cases in the trial. Record error categories, especially acting on the retired rule. Immediate practice accuracy, confidence, satisfaction, speed, completion and optional later follow-up are secondary. A day-seven result establishes performance on these decisions at this delay.

The timing and feedback choices are hypotheses. [Roediger and Karpicke](https://pubmed.ncbi.nlm.nih.gov/16507066/) found immediate and delayed recall can favor different strategies. [Butler](https://pubmed.ncbi.nlm.nih.gov/20804289/) tested transfer to new questions after a week. [Butler and Roediger](https://pubmed.ncbi.nlm.nih.gov/18491500/) found feedback reduced later intrusion of multiple-choice distractors. [Cepeda and colleagues](https://pubmed.ncbi.nlm.nih.gov/19076480/) found the useful spacing interval varied with the retention interval. These experiments motivate the design. None predicts SET's effect size.

## Decision rule

Use the [standard-library scorer](../scripts/qa/procedure-change/study.py). The evaluator locks the complete randomized roster and separately verifies it against enrollment. Verify assignment timestamps, complete first forms in the 156–180 hour window after assignment, blind scoring, role isolation and absence of test-key exposure upstream. Record early or late completions with their actual elapsed seconds. Omit incomplete learner forms from outcomes but retain every person in the roster. Publish arm counts, reasons for loss and sensitivity to missing outcomes. A compromised assessment requires a new independent test.

- **Managers** pass with a one-sided 95% Wilson lower bound ≥80%, every record available and zero critical errors. That requires at least 54/60. At exactly 300 seconds the attempt fails.
- **Learners** contribute one binary-score mean per person (eight equally weighted decisions). Report both observed arm means and the absolute difference in percentage points. The primary contrast uses every randomized participant, assigning a missing or invalid delayed score 0 in SET and 1 in document-only. Report the opposite extreme as well. Pass only if the one-sided 95% lower bound for the adverse difference is ≥0.20. Use independent participant sample variances and a normal approximation. Do not count 2,944 decisions as independent learners. An estimate of +20 points with a lower bound of +12 is inconclusive.
- **Planning assumptions** are a true +30 points, person-level SD 0.25, one-sided 5% test and 80% power. With 2% random loss per arm, adverse coding yields an expected difference of 0.274. A conservative planning variance is `0.98 × 0.25² + 0.02 × 0.98 = 0.08085` per arm. The normal approximation gives `2 × 0.08085 × (1.645 + 0.842)² / 0.074² ≈ 183` per arm, rounded to 184 for balanced forms. At 15% random loss the expected adverse contrast drops to 10.5 points. Secure follow-up appointments before launch. An effect exactly at the margin is unlikely to clear a lower-bound test.
- **Overall claim** requires both endpoints and all authorization, history and currency gates. Report each outcome separately even if the combined claim fails. Do not promote a completion result into a learning result.

```sh
python3 scripts/qa/procedure-change/study.py --plan
python3 scripts/qa/procedure-change/study.py --self-test
python3 scripts/qa/procedure-change/study.py /private/roster.csv /private/outcomes.csv
```

Roster header `id,arm` with one pseudonymous ID per person and arm `manager`, `update` or `document`. Outcomes header `id,elapsed_s,correct,assisted,critical`. A manager row might be `M17,256,1,0,0`. A learner row might be `L17,605020,10111011,,`. Preserve leading zeros in the eight binary scores. Exit 0 means both statistical gates passed, 1 means one or both did not pass, 2 means invalid input. Scores are fractions. Multiply by 100 to report percentage points. The scorer cannot verify study conduct or replace independent review.
