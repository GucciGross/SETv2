"""Score a locked, independent study from deidentified CSVs outside the repository.

Roster columns are id,arm (manager, update or document). Outcomes columns are
id,elapsed_s,correct,assisted,critical. Supply one first task per manager, seconds
since brief and three 0/1 flags (complete correct package, assistance, critical error).
For learners supply seconds from assignment to the delayed test, eight 0/1 first
decision scores in correct, and two empty fields. Omit absent/incomplete tests.
The independent evaluator verifies timing, unseen forms and first attempts upstream.
"""
import argparse
import csv
import json
import math
import re
from collections import Counter
from statistics import NormalDist, mean, variance


Z = NormalDist().inv_cdf(.95)
MARGIN = .20
# Plan for the same worst-case coding used below. With random loss r, the
# two imputed means move apart in the adverse direction by r plus dilution.
LOSS = .02
GAP = (1-LOSS)*.30 - LOSS - MARGIN
VAR = (1-LOSS)*.25**2 + LOSS*(1-LOSS)  # conservative between-group term for scores in [0,1]
N = 2 * math.ceil(VAR * (Z + NormalDist().inv_cdf(.80))**2 / GAP**2)  # two balanced forms
DESIGN = {"manager": 60, "update": N, "document": N}


def wilson_lower(k, n):
    p = k / n
    return (p + Z**2 / (2*n) - Z * math.sqrt((p*(1-p) + Z**2 / (4*n)) / n)) / (1 + Z**2 / n)


def read_csv(path, header):
    with open(path, encoding="utf-8-sig", newline="") as file:
        rows = csv.reader(file, strict=True)
        if next(rows, None) != header.split(","):
            raise ValueError(f"Expected header {header}")
        return list(rows)


def score(roster, outcomes):
    arms = {}
    for person, arm in roster:
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", person) or person in arms:
            raise ValueError("Invalid or duplicate roster ID")
        arms[person] = arm
    if Counter(arms.values()) != DESIGN:
        raise ValueError(f"Locked design requires {DESIGN}")

    seen, late_or_early = set(), Counter()
    successes = critical = managers_seen = 0
    observed = {"update": [], "document": []}
    for person, elapsed, correct, helped, error in outcomes:
        if person not in arms or person in seen:
            raise ValueError("Unknown or duplicate outcome ID")
        seen.add(person)
        arm = arms[person]
        seconds = float(elapsed)
        if not math.isfinite(seconds) or seconds <= 0:
            raise ValueError("Expected positive elapsed seconds")
        if arm == "manager":
            if any(v not in ("0", "1") for v in (correct, helped, error)):
                raise ValueError("Expected three binary manager flags")
            managers_seen += 1
            critical += int(error)
            successes += seconds < 300 and (correct, helped, error) == ("1", "0", "0")
        elif helped or error or not re.fullmatch("[01]{8}", correct):
            raise ValueError("Expected eight learner scores and two empty fields")
        elif 156*3600 <= seconds <= 180*3600:
            observed[arm].append(correct.count("1") / 8)
        else:
            late_or_early[arm] += 1

    total = DESIGN["manager"]
    lower = wilson_lower(successes, total)
    managers = dict(enrolled=total, missing=total-managers_seen, critical=critical,
                    successes=successes, lower95=lower,
                    passed=managers_seen == total and critical == 0 and lower >= .80)
    arms_summary = {}
    for arm, values in observed.items():
        arms_summary[arm] = dict(enrolled=N, valid=len(values), out_of_window=late_or_early[arm],
                                 missing=N-len(values)-late_or_early[arm],
                                 observed_mean=mean(values) if values else None)

    a, b = observed["update"], observed["document"]
    # Bound the difference over every possible missing score in [0,1].
    worst_a, worst_b = a + [0]*(N-len(a)), b + [1]*(N-len(b))
    worst = mean(worst_a) - mean(worst_b)
    best = mean(a + [1]*(N-len(a))) - mean(b + [0]*(N-len(b)))
    # Independent participants are the units. No inference from a zero standard error.
    se = math.sqrt((variance(worst_a) + variance(worst_b)) / N)
    bound = worst - Z*se if se else None
    learners = dict(arms=arms_summary, complete_case_difference=mean(a)-mean(b) if a and b else None,
                    itt_range=[worst, best], worst_case_lower95=bound,
                    passed=bound is not None and bound >= MARGIN)
    return dict(managers=managers, learners=learners)


def self_test():
    roster = [(f"{arm}{i}", arm) for arm, n in DESIGN.items() for i in range(n)]
    rows = [(person, "299", "1", "0", "0") if arm == "manager" else
            (person, "604800", ("11111110" if i % 2 else "11111100")
             if arm == "update" else "11100000", "", "")
            for i, (person, arm) in enumerate(roster)]
    rows[:6] = [(r[0], "300", *r[2:]) for r in rows[:6]]
    good = score(roster, rows)
    assert N == 184 and good["managers"]["passed"]
    assert good["managers"]["successes"] == 54 and good["learners"]["passed"]
    assert not score(roster, rows[1:])["managers"]["passed"]
    for i, flag in [(0, "1"), (6, "0")]:
        failed = rows.copy()
        failed[i] = (rows[i][0], "299", "1", "1", flag)
        assert not score(roster, failed)["managers"]["passed"]
    sparse = score(roster, rows[:60+N//2] + rows[60+N:])["learners"]
    assert sparse["complete_case_difference"] > .20 and not sparse["passed"]
    assert sparse["itt_range"] == [.03125, .53125]
    timing = rows.copy()
    for i, hour in enumerate([155, 156, 180, 181], 60):
        timing[i] = (rows[i][0], str(hour*3600), *rows[i][2:])
    assert score(roster, timing)["learners"]["arms"]["update"]["out_of_window"] == 2
    for people, data in [(roster[:-1], rows), (roster+roster[:1], rows), (roster, rows+rows[:1]),
                         (roster, [("other", *rows[0][1:])]), (roster, [(*rows[60][:2], "111", "", "")])]:
        try:
            score(people, data)
        except ValueError:
            continue
        raise AssertionError("Expected input rejection")
    print("Synthetic scorer checks passed. No participant evidence was collected.")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--plan", action="store_true")
    mode.add_argument("--self-test", action="store_true")
    parser.add_argument("files", nargs="*", metavar="CSV")
    args = parser.parse_args()
    if args.plan or args.self_test:
        if args.files:
            parser.error("Use a single mode")
        if args.self_test:
            if not __debug__:
                parser.error("Run self-tests without Python optimization")
            self_test()
        else:
            print(f"Enroll {DESIGN}. Plan for 80% power at +30 pp vs +20 pp margin,")
            print("SD .25, one-sided 5%, 2% random loss per arm with adverse coding.")
            print("At 15% random loss per arm the expected worst-case difference falls to +10.5 pp.")
        return 0
    if len(args.files) != 2:
        parser.error("Supply roster.csv outcomes.csv, --plan or --self-test")
    try:
        result = score(read_csv(args.files[0], "id,arm"),
                       read_csv(args.files[1], "id,elapsed_s,correct,assisted,critical"))
    except (ValueError, csv.Error, OSError) as e:
        parser.error(str(e))
    print(json.dumps(result, indent=2))
    return 0 if all(cohort["passed"] for cohort in result.values()) else 1


if __name__ == "__main__":
    raise SystemExit(main())
