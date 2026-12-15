"""Cost arithmetic. Integer cents everywhere, so every view and export adds up exactly."""

from __future__ import annotations

import calendar
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal

ONE_TIME, LIMITED, PERIODICAL = "one_time", "limited", "periodical"
NEAR_DAYS = 14


def to_cents(value: float | int | str | Decimal) -> int:
    return int((Decimal(str(value)) * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def to_units(cents: int) -> float:
    return cents / 100


def month_key(d: date) -> str:
    return f"{d.year:04d}-{d.month:02d}"


def months_between(start: date, end: date) -> list[str]:
    """Calendar months touched by the inclusive period."""
    if end < start:
        return []
    first, last = start.year * 12 + start.month - 1, end.year * 12 + end.month - 1
    return [f"{i // 12:04d}-{i % 12 + 1:02d}" for i in range(first, last + 1)]


def split_evenly(total: int, parts: int) -> list[int]:
    """Parts differ by at most one cent and always sum to `total`."""
    if parts <= 0:
        return []
    sign = -1 if total < 0 else 1
    base, extra = divmod(abs(total), parts)
    return [sign * (base + (1 if i < extra else 0)) for i in range(parts)]


@dataclass(frozen=True)
class Eventuality:
    delta: int
    on: date | None = None


@dataclass(frozen=True)
class CostLine:
    type: str
    start: date
    end: date | None = None
    amount: int = 0  # one_time and limited: total
    monthly: int = 0  # periodical
    eventualities: Sequence[Eventuality] = field(default_factory=tuple)


def base_total(c: CostLine) -> int:
    if c.type == PERIODICAL:
        return c.monthly * len(months_between(c.start, c.end or c.start))
    return c.amount


def projected_total(c: CostLine) -> int:
    return base_total(c) + sum(e.delta for e in c.eventualities)


def monthly_breakdown(c: CostLine) -> dict[str, int]:
    """Cents per month; always sums to projected_total."""
    out: dict[str, int] = {}
    months = [month_key(c.start)]
    if c.type != ONE_TIME:
        months = months_between(c.start, c.end or c.start)
    if c.type == PERIODICAL:
        parts = [c.monthly] * len(months)
    else:
        parts = split_evenly(c.amount, len(months))
    for m, v in zip(months, parts, strict=True):
        out[m] = out.get(m, 0) + v
    for e in c.eventualities:
        m = month_key(e.on or c.start)
        out[m] = out.get(m, 0) + e.delta
    return out


def cashflow(lines: Iterable[CostLine]) -> list[tuple[str, int, int]]:
    """(month, spent in the month, cumulative), with no gaps between months."""
    total: dict[str, int] = {}
    for c in lines:
        for m, v in monthly_breakdown(c).items():
            total[m] = total.get(m, 0) + v
    if not total:
        return []
    y0, m0 = map(int, min(total).split("-"))
    y1, m1 = map(int, max(total).split("-"))
    out, running = [], 0
    for m in months_between(date(y0, m0, 1), date(y1, m1, 1)):
        running += total.get(m, 0)
        out.append((m, total.get(m, 0), running))
    return out


def spending_series(
    budgeted: Iterable[CostLine], paid: Iterable[CostLine], projection: dict[str, int]
) -> list[tuple[str, int, int, int | None]]:
    """(month, budgeted, spent, projected) over every month any of them touches, no gaps.

    `projected` is None for a month the team gave no expectation for.
    """
    plan: dict[str, int] = {}
    for c in budgeted:
        for m, v in monthly_breakdown(c).items():
            plan[m] = plan.get(m, 0) + v
    spent: dict[str, int] = {}
    for c in paid:
        for m, v in monthly_breakdown(c).items():
            spent[m] = spent.get(m, 0) + v
    keys = set(plan) | set(spent) | set(projection)
    if not keys:
        return []
    y0, m0 = map(int, min(keys).split("-"))
    y1, m1 = map(int, max(keys).split("-"))
    return [
        (m, plan.get(m, 0), spent.get(m, 0), projection.get(m))
        for m in months_between(date(y0, m0, 1), date(y1, m1, 1))
    ]


def moved(c: CostLine, start: date, end: date | None) -> CostLine:
    """Drag or resize. One-time costs can only move."""
    if c.type == ONE_TIME:
        return CostLine(c.type, start, None, c.amount, 0, c.eventualities)
    stop = end or start
    if stop < start:
        raise ValueError("End date is before the start date")
    return CostLine(c.type, start, stop, c.amount, c.monthly, c.eventualities)


def month_end(d: date) -> date:
    return d.replace(day=calendar.monthrange(d.year, d.month)[1])


@dataclass(frozen=True)
class Requirement:
    id: str
    met: bool
    depends_on: str | None = None


def date_alert(
    when: date,
    today: date,
    requirements: Sequence[Requirement],
    near_days: int = NEAR_DAYS,
    known: dict[str, bool] | None = None,
) -> str | None:
    """red: near or past and unsatisfied. yellow: waiting on another unmet requirement."""
    unmet = [r for r in requirements if not r.met]
    if not unmet:
        return None
    if when <= today + timedelta(days=near_days):
        return "red"
    state = dict(known or {}) | {r.id: r.met for r in requirements}
    if any(r.depends_on and not state.get(r.depends_on, True) for r in unmet):
        return "yellow"
    return None


@dataclass(frozen=True)
class SourceLine:
    origin: str  # public | private
    expected: int
    granted: int
    incentive_base: int = 0
    incentive_pct: float = 0.0
    incentive_claimed: int = 0


def incentive_amount(s: SourceLine) -> int:
    return int(
        (Decimal(s.incentive_base) * Decimal(str(s.incentive_pct)) / 100).quantize(
            Decimal(1), rounding=ROUND_HALF_UP
        )
    )


def financing_totals(sources: Sequence[SourceLine]) -> dict[str, float]:
    expected = sum(s.expected for s in sources)
    granted = sum(s.granted for s in sources)
    public = sum(s.granted for s in sources if s.origin == "public")
    incentive = sum(incentive_amount(s) for s in sources)
    claimed = sum(s.incentive_claimed for s in sources)
    # Shares describe real money once any is granted, and the plan before that.
    if granted:
        pct_public = public * 100 / granted
    elif expected:
        pct_public = sum(s.expected for s in sources if s.origin == "public") * 100 / expected
    else:
        pct_public = 0.0
    left = max(0, incentive - claimed)
    return {
        "expected": to_units(expected),
        "granted": to_units(granted),
        "difference": to_units(granted - expected),
        "pct_public": round(pct_public, 2),
        "pct_private": round(100 - pct_public, 2) if expected or granted else 0.0,
        "incentive_amount": to_units(incentive),
        "incentive_claimed": to_units(claimed),
        "pct_incentive_left": round(left * 100 / incentive, 2) if incentive else 0.0,
    }
