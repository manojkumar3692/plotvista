"""Leave out one printed label or dimension pair at a time in the first layout."""

import os
import unittest
from collections import defaultdict
from pathlib import Path
from unittest.mock import patch

import convert
import row_rules as rules


@unittest.skipUnless(
    os.getenv("CAD_PLAN"), "Set CAD_PLAN to the sample vector PDF path"
)
class RowValidation(unittest.TestCase):
    def test_masked_labels(self):
        with patch.object(convert, "apply_rules", side_effect=self.validate):
            convert.prepare(Path(os.environ["CAD_PLAN"]).read_bytes())

    def validate(self, faces, models, dims, roads, printed):
        sides = {i: rules.edges(faces[i]) for i in models if not faces[i].interiors}
        paths = list(rules.frontages(faces, sides, roads))
        fixed = {i: row["number"] for i, row in models.items() if "number" in row}
        recovered = 0
        for i, n in fixed.items():
            copy = {key: row.copy() for key, row in models.items()}
            del copy[i]["number"]
            rules.infer_ids(paths, copy, sides, set(printed) - {n})
            if "number" in copy[i]:
                recovered += 1
                self.assertEqual(copy[i]["number"], n)
        # The recovered 377 outline now brackets 376 with plot 375.
        self.assertEqual((len(fixed), recovered), (329, 125))
        rules.apply_rules(faces, models, dims, roads, printed)
        # Isolate row inference. Only original internal measurements on other
        # plots are available as sources. No shared-edge copies are fed back.
        values = {}
        for i, row in models.items():
            if "number" not in row or i not in sides or not rules.rectangle(sides[i]):
                continue
            labels = rules.readings(sides[i], dims.get(i, []))
            if labels is not None:
                values[i] = {k: (v, "printed", None) for k, v in labels.items()}
        for both, count, hits in [(False, 494, 443), (True, 132, 113)]:
            attempts = 0
            recovered = 0
            for i, info in values.items():
                if both and len(info) != 2:
                    continue
                for key in [None] if both else info:
                    masked = values.copy()
                    attempts += 1
                    masked[i] = {a: v for a, v in info.items() if not both and a != key}
                    proposals = defaultdict(list)
                    for path in paths:
                        if any(j == i for j, k in path):
                            rules.row_proposals(path, models, sides, masked, proposals)
                    resolved = rules.resolve(sides[i], i, masked[i], proposals)
                    missing = info.keys() - masked[i].keys()
                    for k in missing & resolved.keys():
                        self.assertEqual(resolved[k][0], info[k][0])
                    recovered += int(missing <= resolved.keys())
            self.assertEqual((attempts, recovered), (count, hits))
