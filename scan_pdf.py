"""Render an image-dominated PDF only after vector extraction declined it."""
import math

from convert import require, log


def scan_plan(data, reference):
    import cv2
    import pypdfium2 as pdf
    from raster import image_plan

    with pdf.PdfDocument(data) as doc:
        require(len(doc) == 1, "Use a single page.")
        page = doc[0]
        width, height = page.get_size()
        require(min(width, height) > 0, "Invalid page bounds.")
        coverage = 0
        pixels = 0
        for image in page.get_objects(filter=[pdf.raw.FPDF_PAGEOBJ_IMAGE]):
            x, y, X, Y = image.get_bounds()
            w, h = image.get_px_size()
            pixels += w * h
            coverage += abs((X - x) * (Y - y))
        if coverage < width * height * 0.5:
            return None
        require(0 < pixels <= 40000000, "Scan exceeds the image decoding limit.")
        scale = 3000 / max(width, height)
        require(math.ceil(min(width, height) * scale) >= 100, "Invalid scan aspect ratio.")
        bitmap = page.render(scale=scale, rev_byteorder=True)
        img = cv2.cvtColor(bitmap.to_numpy(), cv2.COLOR_RGB2BGR)
    log.info("reader=scanned-pdf")
    plan = image_plan(img, reference)
    plan["scanned"] = True
    return plan
