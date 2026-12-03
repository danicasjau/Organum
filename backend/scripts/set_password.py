"""Set a new password for an account from this computer, without signing in.

    uv run python scripts/set_password.py admin

The password is typed twice and never shown. It must follow the normal policy (10+ characters,
not the username, not a common one). Open sessions of the account are signed out.
"""

from __future__ import annotations

import asyncio
import getpass
import sys

from sqlalchemy import select

from app.core.errors import AppError
from app.core.settings import get_settings
from app.db.session import create_engine_and_sessionmaker
from app.models.identity import Account
from app.services import identity_service as ids
from app.services.auth_service import hash_password, validate_password


async def set_password(username: str, password: str) -> None:
    engine, sessions = create_engine_and_sessionmaker(get_settings().app_db_url)
    try:
        async with sessions() as db:
            account = (
                await db.execute(select(Account).where(Account.username == username))
            ).scalar_one_or_none()
            if account is None:
                raise AppError("not_found", f"No account named '{username}'", status_code=404)
            validate_password(password, account.username)
            account.password_hash = hash_password(password)
            account.must_change_password = False
            account.has_initial_password = False
            await ids.revoke_sessions(db, account.id)
            await ids.audit(db, account.id, "auth.password_set_locally", "user", account.id)
            await db.commit()
    finally:
        await engine.dispose()


def main() -> int:
    if len(sys.argv) != 2:
        print("Usage: python scripts/set_password.py <username>")
        return 2
    username = sys.argv[1]
    for _ in range(3):
        first = getpass.getpass(f"New password for {username} (10+ characters): ")
        if first != getpass.getpass("Type it again: "):
            print("The two passwords are different. Try again.")
            continue
        try:
            asyncio.run(set_password(username, first))
        except AppError as err:
            print(err.message)
            if err.code == "not_found":
                return 1
            continue
        print(f"Password of {username} changed.")
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
