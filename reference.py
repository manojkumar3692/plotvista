"""Optional editor-only crop of the original sheet for visual comparison."""

import base64
import math
import shutil
import struct
import subprocess


def page_crop(data, plan, projection):
    binary = shutil.which("pdftoppm")
    if not binary:
        return
    width, height, origin_x, origin_y, points_per_unit = projection
    ratio = 8000 / max(width, height)
    pixels = ratio * points_per_unit
    ox = origin_x * ratio
    oy = origin_y * ratio
    points = [p for region in plan["site"] for p in region[0]]
    left = max(0, math.floor(min(x for x, _ in points) * pixels + ox) - 80)
    top = max(0, math.floor(min(y for _, y in points) * pixels + oy) - 80)
    right = min(
        math.floor(width * ratio),
        math.ceil(max(x for x, _ in points) * pixels + ox) + 80,
    )
    bottom = min(
        math.floor(height * ratio),
        math.ceil(max(y for _, y in points) * pixels + oy) + 80,
    )
    if not (
        0 < (right - left) * (bottom - top) <= 30000000
        and left < right
        and top < bottom
    ):
        return
    try:
        # Fixed argv and stdin keep uploaded names out of the subprocess.
        image = subprocess.run(
            [
                binary,
                "-scale-to",
                "8000",
                "-x",
                str(left),
                "-y",
                str(top),
                "-W",
                str(right - left),
                "-H",
                str(bottom - top),
                "-singlefile",
                "-png",
                "-",
            ],
            input=data,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=12,
            check=True,
        ).stdout
    except (OSError, subprocess.SubprocessError):
        return
    if len(image) < 24 or len(image) > 6500000 or not image.startswith(b"\x89PNG"):
        return
    w, h = struct.unpack(">II", image[16:24])
    plan["reference"] = {
        "x": (left - ox) / pixels,
        "y": (top - oy) / pixels,
        "width": w / pixels,
        "height": h / pixels,
        "url": "data:image/png;base64," + base64.b64encode(image).decode("ascii"),
    }
