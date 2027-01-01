"""Private project source documents. No file data is part of a published plan."""
import http.client
import io
import json
import math
import os
import re

from projects import Problem

LIMIT = 8 * 1024 * 1024
TYPES = {"application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg"}


def initialize(db):
    db.execute("""CREATE TABLE IF NOT EXISTS project_originals (
        project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
        mime TEXT NOT NULL, object_path TEXT, content BYTEA,
        CHECK ((object_path IS NULL) <> (content IS NULL))
    )""")


def storage(method, path, data=None, mime=None):
    url = os.getenv("SUPABASE_URL", "").rstrip("/")
    key = os.getenv("SUPABASE_SECRET_KEY", "").strip()
    bucket = os.getenv("PLOT_ORIGINALS_BUCKET", "")
    if not (re.fullmatch(r"https://[a-z0-9-]+\.supabase\.co", url) and key
            and re.fullmatch(r"[A-Za-z0-9_-]+", bucket)):
        raise Problem(503, "Private layout storage is not configured.")
    headers = {"apikey": key}
    if key.startswith("eyJ"):
        headers["Authorization"] = "Bearer " + key
    client = http.client.HTTPSConnection(url[8:], timeout=12)
    try:
        base = "/storage/v1/"
        if method == "POST":
            client.request("GET", base+"bucket/"+bucket, headers=headers)
            info = client.getresponse()
            if info.status != 200 or json.loads(info.read()).get("public") is not False:
                raise Problem(503, "Choose an existing private bucket for original layouts.")
            headers["Content-Type"] = mime
        target = base+"object/"+bucket+"/"+path
        if method == "DELETE":
            target = base+"object/"+bucket
            data = json.dumps({"prefixes":[path]}).encode()
            headers["Content-Type"] = "application/json"
        client.request(method, target, data, headers)
        response = client.getresponse()
        if not 200 <= response.status < 300:
            raise Problem(503, "Could not access private layout storage. Please retry.")
        result = response.read(LIMIT+1)
        if len(result) > LIMIT:
            raise Problem(413, "Original file exceeds 8 MB.")
        return result
    except (ValueError, OSError, http.client.HTTPException):
        raise Problem(503, "Private layout storage is unavailable. Please retry.") from None
    finally:
        client.close()


def save(db, pid, original):
    mime, data = original
    path = None
    if os.getenv("PLOT_ORIGINALS_BUCKET"):
        path = pid + "." + TYPES[mime]
        storage("POST", path, data, mime)
        data = None
    db.execute("INSERT INTO project_originals(project_id,mime,object_path,content) VALUES(?,?,?,?)",
               (pid,mime,path,data))


def attach(store, pid, owner, original):
    with store.connect() as db:
        if not store.database_url:
            db.execute("BEGIN IMMEDIATE")
        store.find(db,pid,owner," FOR UPDATE" if store.database_url else "")
        if db.execute("SELECT 1 FROM project_originals WHERE project_id=?", (pid,)).fetchone():
            raise Problem(409, "This project already has an original. Reload the viewer.")
        save(db,pid,original)


def remove(db, pid):
    row = db.execute("SELECT object_path FROM project_originals WHERE project_id=?", (pid,)).fetchone()
    if row and row["object_path"]:
        storage("DELETE", row["object_path"])
    db.execute("DELETE FROM project_originals WHERE project_id=?", (pid,))


def read(store, pid, owner):
    with store.connect() as db:
        row = db.execute("""SELECT o.mime,o.content,o.object_path FROM project_originals o
            JOIN projects p ON o.project_id=p.id
            WHERE p.id=? AND p.owner=? AND p.deleted_at IS NULL""", (pid,owner)).fetchone()
    if not row:
        raise Problem(404, "No original layout is attached.")
    return row["mime"], (storage("GET",row["object_path"]) if row["object_path"] else bytes(row["content"]))


def preview(original, page, lock):
    """Serve a raster preview only. Serialize PDFium access with PDF conversion."""
    mime, data = original
    try:
        from PIL import Image, ImageOps
        with lock:
            if mime == "application/pdf":
                import pypdfium2 as pdf
                with pdf.PdfDocument(data) as doc:
                    count = len(doc)
                    if not 1 <= page <= count:
                        raise Problem(400, "Page unavailable.")
                    sheet = doc[page-1]
                    w,h = sheet.get_size()
                    if not (0 < min(w,h) and math.isfinite(max(w,h))):
                        raise ValueError()
                    bitmap = sheet.render(scale=4096/max(w,h), rev_byteorder=True)
                    image = bitmap.to_pil().convert("RGB")
                    bitmap.close()
            else:
                count = 1
                with Image.open(io.BytesIO(data)) as source:
                    if source.format not in ("JPEG","PNG") or source.width*source.height > 40000000:
                        raise ValueError()
                    source.thumbnail((4096,4096))
                    image = ImageOps.exif_transpose(source).convert("RGBA")
        output = io.BytesIO()
        image.save(output, "PNG", compress_level=2)
        return output.getvalue(), count
    except Problem:
        raise
    except ImportError:
        raise Problem(503, "Install the project image and PDF dependencies to preview layouts.") from None
    except Exception:
        raise Problem(422, "Cannot preview this document. Choose a readable PDF, PNG or JPEG.") from None
