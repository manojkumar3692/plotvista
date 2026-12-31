#!/bin/sh
set -eu
cd "$(dirname "$0")"
exec .venv/bin/python database_config.py
