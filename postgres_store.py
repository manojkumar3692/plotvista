"""Server-only Postgres connections for the private PlotVista schema."""
from contextlib import contextmanager

import psycopg
from psycopg.rows import dict_row


class Connection:
    def __init__(self, connection):
        self.connection = connection

    def execute(self, statement, params=()):
        return self.connection.execute(statement.replace("?", "%s"), params)


@contextmanager
def connect(dsn):
    with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=10,
                         prepare_threshold=None) as connection:
        connection.execute("SET LOCAL search_path TO plotvista, pg_catalog")
        yield Connection(connection)


def initialize(db):
    db.execute("SELECT pg_advisory_xact_lock(76431025)")
    db.execute("CREATE SCHEMA IF NOT EXISTS plotvista")
    db.execute("REVOKE ALL ON SCHEMA plotvista FROM PUBLIC")
    db.execute("""CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, title TEXT NOT NULL, count INTEGER NOT NULL,
        updated BIGINT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
        token TEXT UNIQUE, edits TEXT NOT NULL DEFAULT '{}', plan TEXT NOT NULL
    )""")
    db.execute("""CREATE TABLE IF NOT EXISTS accounts (
        username TEXT PRIMARY KEY, salt BYTEA NOT NULL, verifier BYTEA NOT NULL
    )""")
