from __future__ import annotations

import pytest

from app.services.resolver import (
    ADMIN,
    COMMENT,
    EDIT,
    HIDDEN,
    VIEW,
    Grant,
    Node,
    Subject,
    can_edit_account,
    can_grant,
    resolve,
)

ART = Subject("u1", "artist")
FOLDER = Node("folder", "secret")
ENT = Node("entity", "e1")


def g(
    effect: str,
    level: int = VIEW,
    *,
    st: str = "user",
    sid: str = "u1",
    res: Node = ENT,
    power: int = 0,
) -> Grant:
    return Grant(st, sid, res.resource_type, res.resource_id, effect, level, power)


def test_role_default_applies_without_rules() -> None:
    assert resolve(ART, [FOLDER, ENT], [], EDIT) == EDIT


def test_deny_beats_allow_anywhere_in_the_chain() -> None:
    rules = [g("allow", EDIT), g("deny", st="role", sid="artist", res=FOLDER)]
    assert resolve(ART, [FOLDER, ENT], rules, EDIT) == HIDDEN


def test_allow_can_lower_but_never_exceed_cap() -> None:
    assert resolve(ART, [ENT], [g("allow", VIEW)], EDIT) == VIEW
    assert resolve(ART, [ENT], [g("allow", ADMIN)], COMMENT) == COMMENT


def test_restricted_needs_an_allow_at_or_below_it() -> None:
    folder, ent = Node("folder", "secret", True), Node("entity", "e1", True)
    assert resolve(ART, [folder], [], EDIT) == HIDDEN
    assert resolve(ART, [folder, ENT], [g("allow", EDIT, res=folder)], EDIT) == EDIT
    # Opening the folder does not open a restricted entity inside it.
    assert resolve(ART, [folder, ent], [g("allow", EDIT, res=folder)], EDIT) == HIDDEN
    assert resolve(ART, [folder, ent], [g("allow", EDIT)], EDIT) == EDIT


def test_other_subjects_rules_are_ignored() -> None:
    rules = [g("deny", sid="u2"), g("deny", st="role", sid="lead")]
    assert resolve(ART, [ENT], rules, EDIT) == EDIT


def test_super_bypasses_even_explicit_deny() -> None:
    boss = Subject("u1", "executive_producer", True)
    assert resolve(boss, [Node("entity", "e1", True)], [g("deny")], VIEW) == ADMIN


def test_power_breaks_ties_between_allows() -> None:
    rules = [g("allow", EDIT, power=50), g("allow", VIEW, st="role", sid="artist", power=80)]
    assert resolve(ART, [ENT], rules, EDIT) == VIEW


@pytest.mark.parametrize(("a", "t", "ok"), [(80, 79, True), (80, 80, False), (80, 95, False)])
def test_never_edit_equal_or_higher_power(a: int, t: int, ok: bool) -> None:
    assert can_edit_account(a, t) is ok


def test_never_grant_above_own_role_or_power() -> None:
    assert can_grant("producer", 80, "artist", 40)
    assert not can_grant("producer", 80, "admin", 10)
    assert not can_grant("producer", 80, "executive_producer", 10)
    assert not can_grant("producer", 80, "artist", 81)
    assert not can_grant("executive_producer", 95, "admin", 95)
