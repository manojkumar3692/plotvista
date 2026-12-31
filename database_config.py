"""Private database configuration for local development and migration."""
import os
from pathlib import Path

CONFIG = Path(__file__).resolve().parent / "data" / "database_url"


def database_url():
    configured = os.environ.get("PLOT_DATABASE_URL")
    if configured:
        return configured
    try:
        return CONFIG.read_text().strip()
    except FileNotFoundError:
        return None


def setup():
    import getpass
    import tempfile
    from urllib.parse import quote, urlsplit
    import psycopg

    uri = getpass.getpass("Paste the Session pooler URI from Supabase Connect (hidden): ").strip()
    uri = uri.replace("[YOUR-DATABASE-PASSWORD]", "[YOUR-PASSWORD]")
    if "[YOUR-PASSWORD]" in uri:
        password = getpass.getpass("Database password (hidden): ")
        uri = uri.replace("[YOUR-PASSWORD]", quote(password, safe=""))
    try:
        parts = urlsplit(uri)
        if (parts.scheme not in ("postgres", "postgresql") or not parts.hostname
                or not parts.hostname.endswith(".pooler.supabase.com")
                or parts.username != "postgres.glwikwkgibhyozjwmxoy" or parts.port != 5432):
            raise ValueError
        with psycopg.connect(uri, sslmode="require", connect_timeout=10) as db:
            db.execute("SELECT 1")
    except (ValueError, psycopg.Error):
        raise SystemExit("Connection check failed. Check the plotAi Session pooler URI and password.")
    from psycopg.conninfo import make_conninfo
    CONFIG.parent.mkdir(exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=CONFIG.parent, delete=False) as file:
        file.write(make_conninfo(uri, sslmode="require"))
    os.replace(file.name, CONFIG)
    print("Connection verified and saved privately. Ready to migrate.")


if __name__ == "__main__":
    setup()
