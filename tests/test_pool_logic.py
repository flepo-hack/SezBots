#!/usr/bin/env python3
"""Model tests for the 45-bot cap and auto-refill policy."""

MAX_BOTS = 45
checks = 0
failures = []


def check(name, cond):
    global checks
    checks += 1
    if not cond:
        failures.append(name)


def clamp(requested, saved):
    available = MAX_BOTS - saved
    if available <= 0:
        return 0
    return min(requested, available)


def should_refill(saved, active, creating):
    return 1 <= saved < MAX_BOTS and active and not creating


check("clamp 5 from 0", clamp(5, 0) == 5)
check("clamp 5 from 43", clamp(5, 43) == 2)
check("clamp 5 from 45", clamp(5, 45) == 0)
check("clamp 1 from 44", clamp(1, 44) == 1)
check("no refill from zero", should_refill(0, True, False) is False)
check("refill while active", should_refill(5, True, False) is True)
check("no refill at cap", should_refill(45, True, False) is False)
check("no refill while inactive", should_refill(5, False, False) is False)
check("no refill while creating", should_refill(5, True, True) is False)

saved = 5
for _ in range(80):
    if should_refill(saved, True, False):
        saved += 1
check("refill reaches 45", saved == MAX_BOTS)
check("refill never exceeds 45", saved <= MAX_BOTS)

if failures:
    print("FAIL", failures)
    raise SystemExit(1)
print(f"OK: {checks} pool logic checks passed")
