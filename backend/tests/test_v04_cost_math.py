from __future__ import annotations

from datetime import date

import pytest

from app.services.cost_math import (
    CostLine,
    Eventuality,
    Requirement,
    SourceLine,
    base_total,
    cashflow,
    date_alert,
    financing_totals,
    monthly_breakdown,
    months_between,
    moved,
    projected_total,
    split_evenly,
    to_cents,
)

D = date


def test_one_time_falls_in_one_month() -> None:
    c = CostLine("one_time", D(2026, 5, 31), None, 12345)
    assert monthly_breakdown(c) == {"2026-05": 12345}


def test_limited_splits_evenly_to_the_cent() -> None:
    c = CostLine("limited", D(2026, 1, 15), D(2026, 3, 2), 10000)
    assert list(monthly_breakdown(c).values()) == [3334, 3333, 3333]
    assert base_total(c) == 10000


def test_periodical_total_is_monthly_times_months() -> None:
    c = CostLine("periodical", D(2026, 11, 1), D(2027, 2, 28), monthly=50000)
    assert base_total(c) == 200000
    assert list(monthly_breakdown(c)) == ["2026-11", "2026-12", "2027-01", "2027-02"]


def test_eventualities_add_and_deduct() -> None:
    ev = (Eventuality(500, D(2026, 2, 1)), Eventuality(-200))
    c = CostLine("limited", D(2026, 1, 1), D(2026, 1, 31), 1000, 0, ev)
    assert projected_total(c) == 1300
    assert monthly_breakdown(c) == {"2026-01": 800, "2026-02": 500}


def test_resize_limited_keeps_total_and_periodical_keeps_monthly() -> None:
    lim = moved(
        CostLine("limited", D(2026, 1, 1), D(2026, 1, 31), 900), D(2026, 1, 1), D(2026, 3, 1)
    )
    assert list(monthly_breakdown(lim).values()) == [300, 300, 300]
    per = CostLine("periodical", D(2026, 1, 1), D(2026, 1, 31), monthly=900)
    assert base_total(moved(per, D(2026, 1, 1), D(2026, 4, 1))) == 3600
    one = moved(CostLine("one_time", D(2026, 1, 1), None, 5), D(2026, 2, 1), D(2026, 9, 1))
    assert one.end is None and one.start == D(2026, 2, 1)
    with pytest.raises(ValueError):
        moved(per, D(2026, 2, 1), D(2026, 1, 1))


def test_cashflow_matches_projected_total_and_has_no_gaps() -> None:
    lines = [
        CostLine("one_time", D(2026, 1, 1), None, 101),
        CostLine("limited", D(2026, 2, 1), D(2026, 4, 30), 1000),
        CostLine("periodical", D(2026, 6, 1), D(2026, 7, 1), monthly=333),
    ]
    flow = cashflow(lines)
    assert [m for m, _, _ in flow] == months_between(D(2026, 1, 1), D(2026, 7, 1))
    assert flow[-1][2] == sum(s for _, s, _ in flow) == sum(map(projected_total, lines))
    assert cashflow([]) == []


@pytest.mark.parametrize(("total", "parts"), [(1, 3), (-100, 7), (0, 4), (999_999, 13)])
def test_split_is_exact(total: int, parts: int) -> None:
    out = split_evenly(total, parts)
    assert sum(out) == total and max(out) - min(out) <= 1


def test_float_input_rounds_half_up() -> None:
    assert to_cents(0.1) + to_cents(0.2) == 30
    assert to_cents("1.005") == 101


def test_alerts() -> None:
    today, far, near = D(2026, 1, 1), D(2026, 6, 1), D(2026, 1, 10)
    unmet, met = Requirement("a", False), Requirement("b", True)
    assert date_alert(near, today, [met]) is None
    assert date_alert(near, today, [met, unmet]) == "red"
    assert date_alert(D(2025, 1, 1), today, [unmet]) == "red"
    assert date_alert(far, today, [unmet]) is None
    assert date_alert(far, today, [unmet, Requirement("c", False, "a")]) == "yellow"
    # The dependency may belong to another date.
    assert date_alert(far, today, [Requirement("c", False, "x")], known={"x": False}) == "yellow"


def test_financing_totals() -> None:
    t = financing_totals(
        [
            SourceLine("public", 100_00, 60_00, 1000_00, 30, 75_00),
            SourceLine("private", 100_00, 20_00),
        ]
    )
    assert (t["expected"], t["granted"], t["difference"]) == (200, 80, -120)
    assert (t["pct_public"], t["pct_private"]) == (75, 25)
    assert (t["incentive_amount"], t["pct_incentive_left"]) == (300, 75)
