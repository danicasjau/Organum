"""SMTP delivery (any server, Gmail included): plain text plus an optional HTML part."""

from __future__ import annotations

import asyncio
import logging
import smtplib
import ssl
from dataclasses import dataclass
from email.message import EmailMessage

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.services.identity_service import get_setting

log = logging.getLogger(__name__)
SMTP_KEY = "smtp"


@dataclass(frozen=True)
class SmtpConfig:
    host: str
    port: int
    username: str
    password: str
    sender: str
    security: str  # starttls | ssl | none


async def load_config(db: AsyncSession) -> SmtpConfig | None:
    raw = await get_setting(db, SMTP_KEY)
    if not isinstance(raw, dict) or not raw.get("host") or not raw.get("sender"):
        return None
    return SmtpConfig(
        host=str(raw["host"]),
        port=int(raw.get("port") or 587),
        username=str(raw.get("username") or ""),
        password=str(raw.get("password") or ""),
        sender=str(raw["sender"]),
        security=str(raw.get("security") or "starttls"),
    )


def _clean(value: str) -> str:
    """Header injection guard."""
    return " ".join(value.split())


def _send(cfg: SmtpConfig, to: str, subject: str, body: str, html: str | None = None) -> None:
    msg = EmailMessage()
    msg["From"] = _clean(cfg.sender)
    msg["To"] = _clean(to)
    msg["Subject"] = _clean(subject)
    msg.set_content(body)
    if html:
        msg.add_alternative(html, subtype="html")
    ctx = ssl.create_default_context()
    server: smtplib.SMTP
    if cfg.security == "ssl":
        server = smtplib.SMTP_SSL(cfg.host, cfg.port, timeout=20, context=ctx)
    else:
        server = smtplib.SMTP(cfg.host, cfg.port, timeout=20)
    with server:
        if cfg.security == "starttls":
            server.starttls(context=ctx)
        if cfg.username:
            server.login(cfg.username, cfg.password)
        server.send_message(msg)


async def send(
    cfg: SmtpConfig, to: str, subject: str, body: str, html: str | None = None
) -> None:
    try:
        await asyncio.to_thread(_send, cfg, to, subject, body, html)
    except (OSError, smtplib.SMTPException) as exc:
        raise AppError("smtp_failed", f"Email was not sent: {exc}", status_code=502) from exc


async def send_quietly(
    cfg: SmtpConfig, to: str, subject: str, body: str, html: str | None = None
) -> None:
    try:
        await send(cfg, to, subject, body, html)
    except AppError as exc:
        log.warning("email delivery failed: %s", exc)
