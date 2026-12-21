"""Export charts + notes from the old local SQLite database to charts.json.

Run on the computer that ran the old local app (the one with api/astrokarma.db):

    python api/scripts/export_charts.py            # reads api/astrokarma.db
    python api/scripts/export_charts.py path/to/astrokarma.db

Then open Astro Karma (Firebase), go to Learning library, and use "Import charts".
Uses only the Python standard library.
"""

import json
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path


def _ms(value: str | None) -> int | None:
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(str(value))
    except ValueError:
        return None
    return int(dt.replace(tzinfo=timezone.utc).timestamp() * 1000)


def _json(value, default):
    if value is None or value == "":
        return default
    try:
        return json.loads(value)
    except (TypeError, ValueError):
        return default


def main() -> None:
    here = Path(__file__).resolve().parent.parent
    db_path = Path(sys.argv[1]) if len(sys.argv) > 1 else here / "astrokarma.db"
    if not db_path.exists():
        sys.exit(f"Database not found: {db_path}")

    con = sqlite3.connect(db_path)
    con.row_factory = sqlite3.Row
    cols = {r["name"] for r in con.execute("PRAGMA table_info(charts)")}
    vargas_col = ", c.vargas" if "vargas" in cols else ""
    rows = con.execute(
        f"""
        SELECT c.id, c.name, c.birth_date, c.place, c.asc_sign, c.houses, c.positions{vargas_col},
               n.body AS note, n.saved_at
        FROM charts c LEFT JOIN notes n ON n.chart_id = c.id
        ORDER BY c.created_at DESC
        """
    ).fetchall()

    charts = []
    for r in rows:
        charts.append(
            {
                "id": r["id"],
                "name": r["name"],
                "date": r["birth_date"],
                "place": r["place"] or "",
                "ascSign": r["asc_sign"] or 1,
                "houses": _json(r["houses"], []),
                "notes": {"whole": r["note"] or ""},
                "savedAt": _ms(r["saved_at"]),
                "positions": _json(r["positions"], None),
                "vargas": _json(r["vargas"], {}) if vargas_col else {},
            }
        )

    out = Path.cwd() / "charts.json"
    out.write_text(json.dumps({"charts": charts}, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"Wrote {len(charts)} charts to {out}")


if __name__ == "__main__":
    main()
