"""HTML emails: one layout with inline styles, since mail clients (Gmail included) drop <style>."""

from __future__ import annotations

from html import escape
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.services.identity_service import get_setting, set_setting

AUTOMATIONS_KEY = "mail.automations"

DEFAULT_WELCOME = (
    "Welcome to ORGANUM, {name}.\n\n"
    "An account was created for you. Your username is {username}.\n"
    "Use the button below to choose your password and sign in."
)

DEFAULTS: dict[str, Any] = {
    "welcome": True,
    "welcome_subject": "Welcome to ORGANUM",
    "welcome_message": DEFAULT_WELCOME,
    "notifications": False,
    # Notification types that are also emailed; each person can still turn a type off.
    "types": ["mention", "assignment", "status", "cost_alert"],
    "footer": "You get this email because you have an ORGANUM account.",
}


async def load_automations(db: AsyncSession) -> dict[str, Any]:
    raw = await get_setting(db, AUTOMATIONS_KEY)
    return {**DEFAULTS, **(raw if isinstance(raw, dict) else {})}


async def save_automations(db: AsyncSession, value: dict[str, Any]) -> None:
    await set_setting(db, AUTOMATIONS_KEY, {k: value[k] for k in DEFAULTS if k in value})


def fill(template: str, **values: str) -> str:
    """`{name}` style fields; unknown fields stay as they were."""
    out = template
    for key, value in values.items():
        out = out.replace("{" + key + "}", value)
    return out


def _paragraphs(text: str) -> str:
    parts = [p.strip() for p in text.replace("\r\n", "\n").split("\n\n") if p.strip()]
    return "".join(
        '<p style="margin:0 0 14px 0;line-height:1.5">'
        + "<br>".join(escape(line) for line in p.split("\n"))
        + "</p>"
        for p in parts
    )


def render(
    *,
    title: str,
    text: str,
    button: str = "",
    link: str = "",
    footer: str = DEFAULTS["footer"],
) -> tuple[str, str]:
    """(plain text, html) of one email. Every value is escaped."""
    plain = f"{title}\n\n{text}\n"
    if link:
        plain += f"\n{button or 'Open'}: {link}\n"
    plain += f"\n--\n{footer}\n"
    action = ""
    if link:
        action = (
            '<p style="margin:22px 0"><a href="'
            + escape(link, quote=True)
            + '" style="background:#e8742a;color:#ffffff;text-decoration:none;padding:10px 18px;'
            'border-radius:6px;font-weight:600;display:inline-block">'
            + escape(button or "Open")
            + "</a></p>"
            + '<p style="margin:0;color:#6b6f76;font-size:12px">If the button does not work, '
            "copy this address: " + escape(link) + "</p>"
        )
    html = (
        '<!doctype html><html><body style="margin:0;padding:0;background:#f1f2f4">'
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
        'style="background:#f1f2f4;padding:24px 0"><tr><td align="center">'
        '<table role="presentation" width="560" cellpadding="0" cellspacing="0" '
        'style="max-width:560px;width:100%;background:#ffffff;border-radius:8px;'
        'font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#1d2025;font-size:14px">'
        '<tr><td style="background:#1d2025;color:#ffffff;padding:16px 24px;'
        'border-radius:8px 8px 0 0;font-weight:700;letter-spacing:2px">ORGANUM</td></tr>'
        '<tr><td style="padding:24px">'
        '<h1 style="margin:0 0 16px 0;font-size:18px">'
        + escape(title)
        + "</h1>"
        + _paragraphs(text)
        + action
        + "</td></tr>"
        '<tr><td style="padding:14px 24px;border-top:1px solid #e3e5e8;'
        'color:#6b6f76;font-size:12px">'
        + escape(footer)
        + "</td></tr></table></td></tr></table></body></html>"
    )
    return plain, html
