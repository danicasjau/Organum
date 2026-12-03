"""Before ORGANUM is opened to the network: list active accounts that still use a known password.

Exit code 1 when there is one; `--names` prints only the usernames, one per line. The server
refuses a non-loopback start in that case too (services.auth_service.verify_startup_security).
"""

from __future__ import annotations

import sqlite3
import sys
from pathlib import Path

from app.core.settings import get_settings


def main() -> int:
    url = get_settings().app_db_url
    path = Path(url.split("///", 1)[1]) if "///" in url else None
    if path is None or not path.is_file():
        return 0  # Fresh install: the first administrator chooses their own password.
    with sqlite3.connect(f"file:{path.as_posix()}?mode=ro", uri=True) as db:
        names = [
            row[0]
            for row in db.execute(
                "select username from accounts where has_initial_password = 1 and active = 1"
            )
        ]
    if not names:
        return 0
    if "--names" in sys.argv:
        print("\n".join(names))
        return 1
    print("These accounts still use their initial password:", ", ".join(names))
    print("Anyone who knows it could sign in from the network.")
    return 1


if __name__ == "__main__":
    sys.exit(main())
