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
    can_assign_role,
    can_edit_account,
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
) -> Grant:
    return Grant(st, sid, res.resource_type, res.resource_id, effect, level)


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


def test_wider_allow_wins_when_role_and_person_both_have_one() -> None:
    rules = [g("allow", EDIT), g("allow", VIEW, st="role", sid="artist")]
    assert resolve(ART, [ENT], rules, EDIT) == EDIT


@pytest.mark.parametrize(
    ("actor", "target", "same", "ok"),
    [
        ("admin", "admin", False, True),
        ("admin", "admin", True, True),  # Admins edit themselves
        ("producer", "artist", False, True),
        ("producer", "producer", False, True),
        ("producer", "producer", True, False),  # nobody else edits their own account
        ("producer", "executive_producer", False, False),
        ("executive_producer", "admin", False, False),
    ],
)
def test_who_edits_whom_follows_roles(actor: str, target: str, same: bool, ok: bool) -> None:
    assert can_edit_account("a", actor, "a" if same else "b", target) is ok


def test_only_admins_give_super_roles() -> None:
    assert can_assign_role("producer", "artist")
    assert can_assign_role("producer", "my_custom_role")
    assert not can_assign_role("producer", "admin")
    assert not can_assign_role("executive_producer", "admin")
    assert not can_assign_role("executive_producer", "executive_producer")
    assert can_assign_role("admin", "executive_producer")
