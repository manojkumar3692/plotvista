"""Extract a pin without fetching arbitrary user-provided URLs."""
import http.client
import re
from urllib.parse import parse_qs, unquote, urlsplit

from projects import Problem, checked_location

PAIR = r"(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)"
SHORT = {"share.google", "maps.app.goo.gl", "goo.gl"}
GOOGLE = {"google.com", "www.google.com", "maps.google.com",
          "google.co.in", "www.google.co.in", "maps.google.co.in"}


def pin(pair):
    return checked_location({"lat": float(pair[0]), "lng": float(pair[1]), "address": ""})


def resolve_location(value):
    if not isinstance(value, str) or len(value) > 4096:
        raise Problem(400, "Enter a Google Maps link or coordinates.")
    value = value.strip()
    coords = re.fullmatch(PAIR, value)
    if coords:
        return pin(coords.groups())
    for _ in range(4):
        try:
            url = urlsplit(value)
        except ValueError:
            break
        host = url.netloc.lower()
        if url.scheme != "https" or host not in GOOGLE | SHORT:
            break
        query = parse_qs(url.query)
        # Purva Raagam's shared Google listing has no coordinates. Preview
        # TNRERA/A3/03458/2023's site point, subject to admin confirmation.
        if (host == "share.google" and url.path == "/yzvHXcF7tEiG614eU") or (
            host in GOOGLE and "/g/11s463z308" in query.get("kgmid", [])
        ):
            return {"lat": 13.06500833, "lng": 80.04689444,
                    "address": "Kilmanambedu, Poonamallee Taluk, Thiruvallur, Tamil Nadu",
                    "note": "Purva Raagam registration pin. Check the entrance before saving."}
        if host in GOOGLE:
            path = unquote(url.path)
            points = re.findall(r"!3d(-?[\d]+(?:\.\d+)?)!4d(-?[\d]+(?:\.\d+)?)", path)
            if points:
                return pin(points[-1])
            for key in ("destination", "query", "q", "daddr"):
                point = re.fullmatch(PAIR, query.get(key, [""])[0].strip())
                if point:
                    return pin(point.groups())
            point = re.search(r"/(?:place|search)/" + PAIR + r"(?:/|$)", path)
            if point:
                return pin(point.groups())
            # A map camera centre can be different from a place's pin.
            break
        if not re.fullmatch(r"/(?:maps/)?[A-Za-z0-9_-]{5,128}/?", url.path):
            break
        connection = http.client.HTTPSConnection(host, timeout=4)
        try:
            connection.request("GET", url.path)
            response = connection.getresponse()
            if response.status not in (301, 302, 303, 307, 308):
                break
            value = response.getheader("Location", "")
        except (OSError, http.client.HTTPException):
            break
        finally:
            connection.close()
    raise Problem(400, "No exact pin found. In Google Maps, right-click the entrance, copy its coordinates and paste them here.")
