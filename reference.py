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
    try:
        check_alignment(plan, image)
    except (ImportError, OSError, ValueError):
        # Optional diagnostic only. A missing image decoder cannot prevent import.
        return


def check_alignment(plan, image):
    """Look for ink contrast near sampled outline points, not inside plot text."""
    import io
    import numpy as np
    from PIL import Image

    with Image.open(io.BytesIO(image)) as source:
        pixels = np.asarray(source.convert("L"))
    height, width = pixels.shape
    ref = plan["reference"]
    scale = np.array([width / ref["width"], height / ref["height"]])
    offsets = np.r_[-10, np.arange(-5, 6), 10]
    for row in plan["plots"]:
        ring = (np.asarray(row["shape"][0]) - [ref["x"], ref["y"]]) * scale
        # Sample at equal distances around the perimeter, including short lots.
        path = np.vstack([ring, ring[0]])
        lengths = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
        distance = (np.arange(64) + 0.5) * lengths[-1] / 64
        x, y = (np.interp(distance, lengths, axis).astype(int) for axis in path.T)
        xs = (x[:, None] + offsets).clip(0, width - 1)
        ys = (y[:, None] + offsets).clip(0, height - 1)
        samples = pixels[ys[:, :, None], xs[:, None, :]]
        visible = (x >= 0) & (x < width) & (y >= 0) & (y < height)
        # Weak contrast is a reason to compare, never evidence of a wrong plot.
        if np.mean(visible & (np.ptp(samples, axis=(1, 2)) >= 18)) < 0.7:
            row["pdfMismatch"] = True
    plan["alignmentChecked"] = True
