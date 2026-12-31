"""Create the optional bundled example from an original plan."""

import argparse
import json
from pathlib import Path

from convert import LIMIT, prepare
from landscape import decorate

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--title", default="Plot layout")
    args = parser.parse_args()
    with args.source.open("rb") as f:
        plan = decorate(prepare(f.read(LIMIT + 1), reference=True))
    plan["title"] = args.title
    Path(__file__).with_name("scene.json").write_text(
        json.dumps(plan, separators=(",", ":"), allow_nan=False)
    )
    print(len(plan["plots"]), "plot outlines,", len(plan["other"]), "other sites")
