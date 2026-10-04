"""
Object storage for uploaded images (student photos, school logos).

Files live in a single public Supabase Storage bucket (default: `smartschool`)
under per-feature prefixes, rather than in the database or the web server's
filesystem, so they survive redeploys and can be served straight from the CDN:

    student-photos/{tenant_id}/{student_key}-{hash}.jpg
    school-logos/{tenant_id}/logo-{hash}.png

If Supabase credentials are not configured the helper falls back to writing
into `backend/uploads/` and serving from `/uploads/...`, which keeps local
development working without cloud setup. Local paths mirror the remote object
paths exactly, so switching between the two never changes the URL shape.
"""
import io
import os
import uuid
from pathlib import Path
from typing import Optional, Tuple
import httpx
from app.config import settings

try:
    from PIL import Image, ImageOps
except ImportError:  # pragma: no cover - Pillow is a declared dependency
    Image = None  # type: ignore[assignment]
    ImageOps = None  # type: ignore[assignment]


BUCKET = (
    os.getenv("SUPABASE_STORAGE_BUCKET")
    or os.getenv("SUPABASE_STUDENT_PHOTO_BUCKET")  # legacy variable name
    or "smartschool"
)
LOCAL_ROOT = Path(__file__).resolve().parent.parent / "uploads"

ALLOWED_CONTENT_TYPES = {
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
}

MAX_PHOTO_BYTES = 5 * 1024 * 1024  # 5 MB
MAX_LOGO_BYTES = 2 * 1024 * 1024   # 2 MB


def _supabase_base() -> str:
    """
    Normalised project URL. Accepts the bare project URL and the common
    mis-paste `…/rest/v1` suffix from the API settings page.
    """
    url = (settings.supabase_url or "").strip().rstrip("/")
    for suffix in ("/rest/v1", "/storage/v1"):
        if url.endswith(suffix):
            url = url[: -len(suffix)]
    return url


def storage_is_remote() -> bool:
    """
    True when Supabase Storage is configured. The .env.example placeholder
    (`your-project.supabase.co`) counts as unconfigured so local development
    falls back to the uploads/ directory until a real URL is provided.
    """
    url = _supabase_base()
    if not url or "your-project" in url:
        return False
    return bool(settings.supabase_service_key)


def _extension_for(content_type: str) -> str:
    ext = ALLOWED_CONTENT_TYPES.get(content_type.lower())
    if not ext:
        raise ValueError(
            "Unsupported image type. Please upload a JPEG, PNG, or WebP image."
        )
    return ext


def _slug(value: str) -> str:
    return "".join(c for c in value if c.isalnum() or c in "-_") or "file"


def _compress_image(data: bytes, content_type: str, max_px: int) -> Tuple[bytes, str]:
    """
    Downscale and re-encode an uploaded image, returning (bytes, content_type).

    Phone photos arrive at 3-5 MB but are only ever displayed at avatar size
    or in profile headers, so we cap the long edge and strip metadata. Images
    with alpha (PNG logos) become WebP to preserve transparency; everything
    else becomes a progressive JPEG. If Pillow is unavailable or the file
    cannot be decoded, the original bytes pass through untouched rather than
    failing the upload.
    """
    if Image is None:
        return data, content_type
    try:
        im = Image.open(io.BytesIO(data))
        im = ImageOps.exif_transpose(im)  # honour phone rotation, then drop EXIF
    except Exception:
        return data, content_type

    if max(im.size) > max_px:
        im.thumbnail((max_px, max_px), Image.LANCZOS)

    has_alpha = im.mode in ("RGBA", "LA") or (
        im.mode == "P" and "transparency" in im.info
    )
    out = io.BytesIO()
    if has_alpha:
        im.save(out, "WEBP", quality=82, method=4)
        return out.getvalue(), "image/webp"
    im.convert("RGB").save(out, "JPEG", quality=82, optimize=True, progressive=True)
    return out.getvalue(), "image/jpeg"


async def _store(object_path: str, data: bytes, content_type: str) -> str:
    """Persist an object and return its publicly readable URL."""
    if not storage_is_remote():
        target = LOCAL_ROOT / object_path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        return f"/uploads/{object_path}"

    base = _supabase_base()
    url = f"{base}/storage/v1/object/{BUCKET}/{object_path}"
    headers = {
        "Authorization": f"Bearer {settings.supabase_service_key}",
        "apikey": settings.supabase_service_key,
        "Content-Type": content_type,
        "x-upsert": "true",
    }

    async with httpx.AsyncClient(timeout=30) as client:
        response = await client.post(url, content=data, headers=headers)

    if response.status_code >= 400:
        raise RuntimeError(f"Image upload failed ({response.status_code}): {response.text}")

    return f"{base}/storage/v1/object/public/{BUCKET}/{object_path}"


async def delete_object(file_url: Optional[str]) -> None:
    """Best-effort removal of a previously uploaded file."""
    if not file_url:
        return

    if file_url.startswith("/uploads/"):
        candidate = LOCAL_ROOT / file_url[len("/uploads/"):]
        if candidate.exists():
            candidate.unlink(missing_ok=True)
        return

    if not storage_is_remote():
        return

    marker = f"/storage/v1/object/public/{BUCKET}/"
    if marker not in file_url:
        return
    object_path = file_url.split(marker, 1)[1]

    base = _supabase_base()
    url = f"{base}/storage/v1/object/{BUCKET}/{object_path}"
    headers = {
        "Authorization": f"Bearer {settings.supabase_service_key}",
        "apikey": settings.supabase_service_key,
    }
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            await client.delete(url, headers=headers)
    except Exception:
        # Orphaned files are harmless; never fail the request over cleanup.
        pass


# ---------------------------------------------------------------------------
# Student passport photos
# ---------------------------------------------------------------------------
async def upload_student_photo(
    tenant_id: int,
    student_key: str,
    data: bytes,
    content_type: str,
) -> str:
    """
    Store a photo and return a publicly readable URL.

    The Supabase bucket must be created once and marked public (or served via a
    signed-URL edge function). See README for the one-time setup command.
    """
    if len(data) > MAX_PHOTO_BYTES:
        raise ValueError("Photo is too large. Maximum size is 5 MB.")

    data, content_type = _compress_image(data, content_type, max_px=800)
    ext = _extension_for(content_type)
    object_path = f"student-photos/{tenant_id}/{_slug(student_key)}-{uuid.uuid4().hex[:8]}{ext}"
    return await _store(object_path, data, content_type)


async def delete_student_photo(photo_url: Optional[str]) -> None:
    """Backwards-compatible alias for removing a stored photo."""
    await delete_object(photo_url)


# ---------------------------------------------------------------------------
# School logos
# ---------------------------------------------------------------------------
async def upload_school_logo(
    tenant_id: int,
    school_slug: str,
    data: bytes,
    content_type: str,
) -> str:
    """Store a school's logo and return its publicly readable URL."""
    if len(data) > MAX_LOGO_BYTES:
        raise ValueError("Logo is too large. Maximum size is 2 MB.")

    data, content_type = _compress_image(data, content_type, max_px=512)
    ext = _extension_for(content_type)
    object_path = f"school-logos/{tenant_id}/{_slug(school_slug)}-{uuid.uuid4().hex[:8]}{ext}"
    return await _store(object_path, data, content_type)


async def delete_school_logo(logo_url: Optional[str]) -> None:
    await delete_object(logo_url)
