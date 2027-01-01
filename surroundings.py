"""Project-scoped neighbourhood data. Never persist private commute requests."""
import http.client
import json
import math
import os
import threading
import time
from collections import deque
from pathlib import Path
from urllib.parse import urlencode

from projects import Problem, checked_location, encode

_lock = threading.Lock()
_cache_locks = [threading.Lock() for _ in range(128)]
_geo_calls = deque()
_calls = deque()
# One Overpass request per project location, including distinct search radii.
TAGS = {
    "airport": ('["aeroway"="aerodrome"]["iata"]', 80000),
    "rail": ('["railway"="station"]', 18000),
    "hospital": ('["amenity"="hospital"]', 10000),
    "school": ('["amenity"="school"]', 6000),
    "shops": ('["shop"~"^(mall|supermarket)$"]', 8000),
    "work": ('["landuse"="commercial"]["name"~"IT Park|Tech Park|Techpark|Technopark|IT City",i]', 25000)
}


def geoapify_key(local):
    key = os.getenv("GEOAPIFY_API_KEY", "").strip()
    if key or not local:
        return key
    try:
        return (Path(__file__).parent / "data" / "geoapify_api_key").read_text().strip()
    except (OSError, UnicodeError):
        return ""


def fetch(host, path, params, post=False):
    with _lock:
        now = time.monotonic()
        while _calls and _calls[0] <= now - 60:
            _calls.popleft()
        if len(_calls) >= 50:
            raise Problem(429, "The map is busy. Try again in a minute.")
        if host == "api.geoapify.com":
            while _geo_calls and _geo_calls[0] <= now - 1:
                _geo_calls.popleft()
            if len(_geo_calls) >= 5:
                raise Problem(429, "Map service busy. Please retry in a second.")
            _geo_calls.append(now)
        _calls.append(now)
    conn = http.client.HTTPSConnection(host, timeout=16)
    headers = {"User-Agent": "PlotVista/1.0 (project surroundings)", "X-Client-Id": "PlotVista"}
    try:
        body = None
        if post:
            headers["Content-Type"] = "application/x-www-form-urlencoded"
            body = urlencode(params)
        else:
            path += "?" + urlencode(params)
        conn.request("POST" if post else "GET", path, body, headers)
        response = conn.getresponse()
        if response.status != 200 and not (path.startswith("/v1/isoline?") and response.status == 202):
            raise ValueError()
        data = json.loads(response.read(4000000))
        if not isinstance(data, dict) or data.get("remark"):
            raise ValueError()
        return data
    except (OSError, http.client.HTTPException, ValueError, RecursionError):
        raise Problem(503, "Map service unavailable. Retry or open Google Maps.") from None
    finally:
        conn.close()


def distance(a, b):
    x, y = math.radians(a["lat"]), math.radians(b["lat"])
    delta = math.radians(a["lng"] - b["lng"])
    h = math.sin((x-y)/2)**2 + math.cos(x)*math.cos(y)*math.sin(delta/2)**2
    return round(12742000 * math.asin(math.sqrt(min(1, h))))


def nearby(site):
    parts = [f'nwr(around:{radius},{site["lat"]},{site["lng"]}){tag}["name"];'
             for tag, radius in TAGS.values()]
    data = fetch("overpass-api.de", "/api/interpreter",
                 {"data": "[out:json][timeout:12];(" + "".join(parts) + ");out center;"}, True)
    places = []
    for item in data["elements"]:
        tags = item["tags"]
        if tags.get("access") == "private" or tags.get("military"):
            continue
        kind = ("airport" if tags.get("aeroway") == "aerodrome" else
                "metro" if tags.get("station") == "subway" or tags.get("subway") == "yes" else
                "rail" if tags.get("railway") == "station" else
                "shops" if tags.get("shop") else tags.get("amenity", "work"))
        pos = item.get("center", item)
        if "lat" not in pos or "lon" not in pos:
            continue
        p = dict(lat=pos["lat"], lng=pos["lon"], kind=kind,
                 name=(tags.get("name:en") or tags["name"])[:150])
        places.append(dict(p, metres=distance(site,p)))
    groups = {}
    for item in sorted(places, key=lambda p:p["metres"]):
        group = groups.setdefault(item["kind"], [])
        if len(group) < 10 and not any(p["name"] == item["name"] and distance(p,item)<400 for p in group):
            group.append(item)
    return [p for group in groups.values() for p in group]


def cached(store, key, load):
    # Read again inside the lock so concurrent customers reuse the first result.
    # No SQLite write transaction is held while calling an external provider.
    with _cache_locks[hash(key) % len(_cache_locks)], store.connect() as db:
        lookup = "SELECT content FROM neighbourhood WHERE id=?"
        row = db.execute(lookup, (key,)).fetchone()
        if not row and store.database_url:
            db.execute("SELECT pg_advisory_xact_lock(76431027, hashtext(?))", (key,))
            row = db.execute(lookup, (key,)).fetchone()
        if row:
            return json.loads(row["content"])
        value = load()
        db.execute("""INSERT INTO neighbourhood (id,saved,content) VALUES (?,?,?)
                    ON CONFLICT(id) DO NOTHING""", (key, int(time.time()), encode(value)))
        return value


def explore(store, payload, *, token=None, pid=None, owner=None, local=False):
    if not isinstance(payload, dict):
        raise Problem(400, "Choose a location tool.")
    field = "plan::json -> 'location' AS site" if store.database_url else "json_extract(plan,'$.location') AS site"
    where, args = ("token=?", (token,)) if token else ("id=? AND owner=?", (pid,owner))
    with store.connect() as db:
        row = db.execute("SELECT "+field+" FROM projects WHERE deleted_at IS NULL AND "+where, args).fetchone()
    if not row or not row["site"]:
        raise Problem(404, "Project location unavailable.")
    site = row["site"] if store.database_url else json.loads(row["site"])
    center = f'{site["lat"]},{site["lng"]}'
    key = geoapify_key(local)
    provider = "geoapify" if key else "valhalla" if local else None
    action = payload.get("action")
    def geo(path, **params):
        if not key:
            raise Problem(503, "Address search is unavailable. Use Google Maps directions.")
        return fetch("api.geoapify.com", "/v1/"+path, dict(params, apiKey=key))
    def demo(path, points, **options):
        locations = [dict(lat=p["lat"],lon=p["lng"]) for p in points]
        return fetch("valhalla1.openstreetmap.de", "/"+path,
                     {"json":encode(dict(locations=locations,costing="auto",**options))})
    def places():
        return cached(store, "places2:"+center, lambda:nearby(site))
    def areas():
        if key and minutes <= 15:
            # Geoapify charges for the largest range in a multi-range request.
            raw = geo("isoline", lat=site["lat"],lon=site["lng"],mode="drive",type="time",range="300,900")
            for delay in (1, 2, 3):
                job = raw.get("properties", {}).get("id")
                if raw.get("features") or not job:
                    break
                time.sleep(delay)
                raw = geo("isoline", id=job)
            result = {}
            for f in raw["features"]:
                seconds = int(f["properties"]["range"])
                if seconds in (300,900) and f["geometry"]["type"] in ("Polygon","MultiPolygon"):
                    result[str(seconds//60)] = {"type":"GeometryCollection","geometries":[f["geometry"]]}
            if len(result) != 2:
                raise Problem(503, "Drive-time areas are unavailable. Retry shortly.")
            return result
        raw = demo("isochrone",[site],contours=[{"time":minutes}], polygons=True)
        shapes = [f["geometry"] for f in raw["features"] if f["geometry"]["type"] in ("Polygon","MultiPolygon")]
        if not shapes:
            raise Problem(404,"No drive-time area found here.")
        return {str(minutes): {"type":"GeometryCollection","geometries":shapes}}

    def route():
        if key:
            raw = geo("routing",waypoints=center+"|"+f'{end["lat"]},{end["lng"]}',mode="drive")
            feature = raw["features"][0]
            stats = feature["properties"]
            geometry, seconds = feature["geometry"], stats["time"]
        else:
            stats = demo("route",[site,end],format="osrm",shape_format="geojson")["routes"][0]
            geometry, seconds = stats["geometry"], stats["duration"]
        if geometry["type"] not in ("LineString","MultiLineString"):
            raise ValueError()
        return {"geometry":geometry,"metres":round(stats["distance"]),"minutes":max(1,round(seconds/60))}
    try:
        if action == "nearby":
            return {"places":places(),"provider":provider}
        if action == "search":
            q = payload.get("query")
            if not isinstance(q,str) or not 3 <= len(q.strip()) <= 180:
                raise Problem(400,"Enter an address including the city.")
            result = geo("geocode/search",text=q.strip(),limit=5,bias=f'proximity:{site["lng"]},{site["lat"]}')
            return {"results":[dict(name=f["properties"]["formatted"],lat=f["properties"]["lat"],
                                    lng=f["properties"]["lon"],kind="commute") for f in result["features"]]}
        if not provider:
            raise Problem(503,"Driving estimates unavailable. Open directions in Google Maps.")
        prefix = provider+":"+center+":"
        if action == "area":
            minutes = payload.get("minutes")
            if type(minutes) is int and minutes in (5,15,30):
                if minutes == 30 and not local:
                    raise Problem(400, "This plan supports drive times up to 15 minutes.")
                zone_key = ("geoapify:zones:5,15:" if key and minutes <= 15
                            else f"valhalla:zones:{minutes}:") + center
                return {"geometry":cached(store,zone_key,areas)[str(minutes)]}
        if action == "route":
            index = payload.get("index")
            if type(index) is int:
                options = places()
                if 0 <= index < len(options):
                    end = options[index]
                    if [end["lat"],end["lng"]] != payload.get("point"):
                        raise Problem(409,"Nearby places changed. Reopen the map.")
                    return cached(store,prefix+str(end["lat"])+","+str(end["lng"]),route)
            elif key and isinstance(payload.get("point"),list) and len(payload["point"]) == 2:
                lat,lng = payload["point"]
                end = checked_location(dict(lat=lat,lng=lng,address=""))
                if distance(site,end) > 300000:
                    raise Problem(400,"Choose a commute within 300 km of the project.")
                return route()
    except (ValueError,KeyError,IndexError,TypeError,OverflowError):
        raise Problem(503,"No usable map result. Try another destination.") from None
    raise Problem(400,"Choose a valid landmark or drive time.")
