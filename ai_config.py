"""Local key configuration. No importer dependencies or browser storage required."""

import getpass
import os
from pathlib import Path
import sys
import tempfile

KEY_FILE = Path(__file__).resolve().parent / "data" / "openai_api_key"


def api_key():
    key = os.getenv("OPENAI_API_KEY", "").strip()
    if key:
        return key
    try:
        return KEY_FILE.read_text().strip()
    except (OSError, UnicodeError):
        return ""


def configure():
    if not sys.stdin.isatty():
        raise SystemExit("Run this setup in a local terminal.")
    if os.getenv("OPENAI_API_KEY", "").strip():
        raise SystemExit("OPENAI_API_KEY is already set and takes precedence.")
    print("Enables paid OpenAI PDF fallback for all local PlotVista accounts.")
    print("Stores the key in the Git-ignored data folder. Keep it out of shared backups.")
    key = getpass.getpass("OpenAI API key (hidden, leave blank to cancel): ").strip()
    if not key:
        return
    if not key.startswith("sk-") or not key.isascii() or any(c.isspace() for c in key):
        raise SystemExit("Expected an OpenAI API key.")
    KEY_FILE.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=KEY_FILE.parent, mode="w", delete=False) as f:
        f.write(key)
    os.replace(f.name, KEY_FILE)
    print("Key saved locally. Reload the workspace. No API request was made.")


if __name__ == "__main__":
    configure()
