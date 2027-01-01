"""Copy a consistent SQLite snapshot into PlotVista's private Postgres schema."""
import argparse
from database_config import database_url
from pathlib import Path
import sqlite3
from contextlib import closing

from postgres_store import connect, initialize
from originals import initialize as initialize_originals

COLUMNS = {
    "accounts": "username,salt,verifier",
    "projects": "id,owner,title,count,updated,version,token,edits,plan",
    "project_originals": "project_id,mime,object_path,content",
}


def migrate(source, dsn):
    counts = {}
    with closing(sqlite3.connect(source.resolve().as_uri() + "?mode=ro", uri=True)) as local, connect(dsn) as target:
        local.execute("BEGIN")
        initialize(target)
        initialize_originals(target)
        target.execute("LOCK TABLE accounts, projects, project_originals IN SHARE ROW EXCLUSIVE MODE")
        for table, columns in COLUMNS.items():
            key = columns.split(",")[0]
            fields = columns.split(",")
            selection = columns
            available = {r[1] for r in local.execute(f"PRAGMA table_info({table})")}
            if not available and table in ("accounts", "project_originals"):
                continue
            if table == "projects" and "owner" not in available:
                selection = selection.replace(",owner,", ",'demo',")
            counts[table] = 0
            for values in local.execute(f"SELECT {selection} FROM {table}"):
                placeholders = ",".join("?" for _ in fields)
                target.execute(f"INSERT INTO {table} ({columns}) VALUES ({placeholders}) "
                               f"ON CONFLICT ({key}) DO NOTHING", values)
                stored = target.execute(f"SELECT {columns} FROM {table} WHERE {key}=?",
                                        (values[0],)).fetchone()
                if tuple(stored[k] for k in fields) != values:
                    raise ValueError(f"Existing {table} record differs. Migration rolled back.")
                counts[table] += 1
    return counts


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sqlite_file", type=Path)
    args = parser.parse_args()
    dsn = database_url()
    if not dsn:
        parser.error("Run database_config.py or set PLOT_DATABASE_URL first.")
    print(migrate(args.sqlite_file, dsn))
