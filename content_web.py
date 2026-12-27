"""AstrBot Web 页面的日记与旅拍数据（只读）。

日记沿用 diary_view 的月文件/日文件读取规则；旅拍读上游照片簿 photos.json，
图片字节只从当前照片簿登记过的 media 文件里取，不接受前端传来的任意路径。
与 config_web.py 一样，本模块不在顶层导入 astrbot，纯逻辑可以直接单测。
"""
from __future__ import annotations

import base64
import io
import json
import logging
import re
from collections.abc import Mapping
from functools import lru_cache
from pathlib import Path
from typing import Any

from .config_web import normalize_footprint_map_base_url
from .diary_view import read_diary_entries

PLUGIN_NAME = "astrbot_plugin_world_journey"

logger = logging.getLogger(__name__)

_SAFE_MEDIA_NAME = re.compile(r"^[A-Za-z0-9._-]+$")
_THUMB_MAX_SIDE = 720
_FULL_MAX_SIDE = 2200
_THUMB_QUALITY = 83
_FULL_QUALITY = 88
_MAX_PROMPT_CHARS = 5000
_MIME_BY_EXT = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
}


class ContentNotFound(LookupError):
    """请求的日记/照片不存在，或不在当前照片簿里。"""


def diary_payload(plugin: Any) -> dict[str, Any]:
    """最新在前；正文保持上游写下的原文，前端只做文本展示。"""
    getter = getattr(plugin, "_diary_dirs", None)
    directories = getter() if callable(getter) else []
    entries = read_diary_entries(list(directories or []))
    return {
        "entries": [
            {"date": entry.date_key, "city": entry.city, "body": entry.body}
            for entry in entries
        ],
        "total": len(entries),
    }


def _logo_data_url(path: Path) -> str:
    """页头用插件自己的 icon；缩到 192px 再走 bridge，避免每次加载传整张原图。"""
    fallback_mime = _MIME_BY_EXT.get(path.suffix.lower(), "image/png")
    try:
        from PIL import Image, ImageOps
    except ImportError:
        raw = path.read_bytes()
        return f"data:{fallback_mime};base64,{base64.b64encode(raw).decode('ascii')}"
    try:
        with Image.open(path) as opened:
            image = ImageOps.exif_transpose(opened)
            if image.mode not in ("RGBA", "RGB"):
                image = image.convert("RGBA")
            image.thumbnail((192, 192), Image.Resampling.LANCZOS)
            buffer = io.BytesIO()
            image.save(buffer, format="PNG", optimize=True)
        return f"data:image/png;base64,{base64.b64encode(buffer.getvalue()).decode('ascii')}"
    except Exception:
        raw = path.read_bytes()
        return f"data:{fallback_mime};base64,{base64.b64encode(raw).decode('ascii')}"


def branding_payload(plugin: Any) -> dict[str, Any]:
    """插件图标以 data URL 提供给页面；没有图标时返回空串，前端保持简洁占位。"""
    plugin_dir = Path(getattr(plugin, "plugin_dir", Path(__file__).resolve().parent))
    for name in ("logo.png", "logo.webp", "logo.jpg", "logo.jpeg"):
        path = plugin_dir / name
        try:
            if path.is_file():
                return {"logo_data_url": _logo_data_url(path)}
        except OSError:
            continue
    return {"logo_data_url": ""}


def _safe_media_name(value: Any) -> str:
    name = str(value or "").strip()
    if (
        not name
        or name in (".", "..")
        or name.startswith(".")
        or not _SAFE_MEDIA_NAME.fullmatch(name)
    ):
        return ""
    return name


def photo_file_from_handle(handle: Any, fallback_file: Any = "") -> str:
    """上游句柄如 `log:ab12.png`；只取安全 basename，拒绝路径。"""
    text = str(handle or "").strip()
    name = text.rsplit(":", 1)[-1] if text else ""
    safe = _safe_media_name(name)
    if safe:
        return safe
    return _safe_media_name(fallback_file)


def normalize_photo_items(raw: Any) -> list[dict[str, Any]]:
    """把 photos.json 的 items（或旧版快照 photos）归一成页面 DTO；坏条目忽略。"""
    items = raw.get("items") if isinstance(raw, dict) else raw
    if not isinstance(items, list):
        return []
    result: list[dict[str, Any]] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        file = photo_file_from_handle(item.get("handle"), item.get("file"))
        if not file:
            continue
        prompt = item.get("prompt")
        prompt_text = str(prompt)[:_MAX_PROMPT_CHARS] if isinstance(prompt, str) else ""
        result.append(
            {
                "id": file,
                "title": str(item.get("title") or "未命名").strip() or "未命名",
                "city_id": str(item.get("cityId") or "").strip(),
                "city": str(item.get("cityName") or item.get("city") or "").strip(),
                "date": str(item.get("dateKey") or "").strip(),
                "spot": str(item.get("spot") or "").strip(),
                "at": str(item.get("at") or "").strip(),
                "prompt": prompt_text,
            }
        )
    return result


def read_photos(plugin: Any) -> list[dict[str, Any]]:
    """读照片簿索引。文件不存在 = 还没有照片；索引损坏给页面报错而不是冒充空。"""
    engine_dir = Path(getattr(plugin, "engine_dir", Path(plugin.data_dir) / "engine"))
    book = engine_dir / "photos.json"
    if not book.is_file():
        return []
    try:
        raw = json.loads(book.read_text(encoding="utf-8-sig"))
    except (OSError, UnicodeError, ValueError) as exc:
        raise ValueError("照片索引 photos.json 读取失败") from exc
    return normalize_photo_items(raw)


def photos_payload(plugin: Any) -> dict[str, Any]:
    photos = read_photos(plugin)
    return {"photos": photos, "total": len(photos)}


def _city_geo_path(plugin: Any) -> Path:
    plugin_dir = Path(getattr(plugin, "plugin_dir", Path(__file__).resolve().parent))
    return plugin_dir / "pages" / "config-center" / "geo" / "city_geo.json"


def _read_city_geo(plugin: Any) -> list[dict[str, Any]]:
    try:
        payload = json.loads(_city_geo_path(plugin).read_text(encoding="utf-8"))
    except (OSError, UnicodeError, ValueError) as exc:
        raise ValueError("足迹地理索引读取失败") from exc
    cities = payload.get("cities") if isinstance(payload, dict) else None
    if not isinstance(cities, list):
        raise ValueError("足迹地理索引结构无效")
    return [city for city in cities if isinstance(city, dict) and isinstance(city.get("id"), str)]


def _read_optional_json(path: Path) -> dict[str, Any]:
    """可选来源不存在算没有；损坏交给调用方决定是跳过还是报错。"""
    if not path.is_file():
        return {}
    raw = json.loads(path.read_text(encoding="utf-8-sig"))
    if not isinstance(raw, dict):
        raise ValueError("顶层不是对象")
    return raw


def _string_ids(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    result: list[str] = []
    for item in value:
        if isinstance(item, str) and item.strip() and item.strip() not in result:
            result.append(item.strip())
    return result


def _configured_memory_dirs(plugin: Any) -> list[Path]:
    result: list[Path] = []

    def add(path: Any) -> None:
        if not path:
            return
        try:
            candidate = Path(path).expanduser()
            if not candidate.is_absolute():
                plugin_dir = Path(getattr(plugin, "plugin_dir", Path(__file__).resolve().parent))
                candidate = (plugin_dir / candidate).resolve()
            if candidate not in result:
                result.append(candidate)
        except (OSError, RuntimeError, TypeError, ValueError):
            pass

    effective = getattr(plugin, "_effective_memory_dir", None)
    if callable(effective):
        try:
            add(effective())
        except Exception:
            pass
    cfg = getattr(plugin, "cfg", None)
    if isinstance(cfg, Mapping):
        add(str(cfg.get("memory_dir") or "").strip())
    return result


def footprints_payload(plugin: Any) -> dict[str, Any]:
    """只读汇总历史足迹、日记和旅拍；不启动或访问 sidecar。"""
    engine_dir = Path(getattr(plugin, "engine_dir", Path(plugin.data_dir) / "engine"))
    warnings: list[str] = []
    state: dict[str, Any] = {}
    state_path = engine_dir / "state.json"
    if state_path.is_file():
        try:
            state = _read_optional_json(state_path)
        except (OSError, UnicodeError, ValueError) as exc:
            raise ValueError("足迹状态 state.json 读取失败") from exc

    raw_visited = _string_ids(state.get("everVisited"))
    memory_paths = [engine_dir / "travel-memory.json"]
    for directory in _configured_memory_dirs(plugin):
        path = directory / "travel-memory.json"
        if path != memory_paths[0] and path not in memory_paths:
            memory_paths.append(path)
    for path in memory_paths:
        try:
            memory = _read_optional_json(path)
            raw_visited.extend(_string_ids(memory.get("everVisited")))
        except (OSError, UnicodeError, ValueError):
            warnings.append(f"旅行记忆 {path.name} 暂不可读，已跳过这份备份")

    geo_cities = _read_city_geo(plugin)
    geo_by_id = {city["id"]: city for city in geo_cities}
    home_raw = str(state.get("homeId") or "").strip()
    here_raw = str(state.get("hereId") or "").strip()
    unmapped_city_ids: list[str] = []

    def note_unmapped(value: str) -> None:
        if value and value not in unmapped_city_ids:
            unmapped_city_ids.append(value)

    for value in [home_raw, here_raw, *raw_visited]:
        if value and value not in geo_by_id:
            note_unmapped(value)

    route_ids: list[str] = []
    if home_raw in geo_by_id:
        route_ids.append(home_raw)
    for value in raw_visited:
        if value in geo_by_id and value not in route_ids:
            route_ids.append(value)
    home_id = home_raw if home_raw in geo_by_id else ""
    here_id = here_raw if here_raw in geo_by_id else ""

    photos: list[dict[str, Any]] = []
    try:
        photos = read_photos(plugin)
    except (OSError, UnicodeError, ValueError):
        warnings.append("旅拍索引暂不可读，本次只展示足迹与日记")

    entries: list[dict[str, Any]] = []
    try:
        diary = diary_payload(plugin)
        entries = [entry for entry in diary.get("entries", []) if isinstance(entry, dict)]
    except Exception:
        warnings.append("日记索引暂不可读，本次不显示日记统计")

    by_name: dict[str, str] = {}
    for city_id in route_ids:
        city = geo_by_id[city_id]
        by_name.setdefault(str(city.get("name") or "").strip(), city_id)
    photos_by_city: dict[str, list[str]] = {city_id: [] for city_id in route_ids}
    unmapped_photo_ids: list[str] = []
    for photo in photos:
        target = str(photo.get("city_id") or "").strip()
        if target not in photos_by_city:
            target = by_name.get(str(photo.get("city") or "").strip(), "")
        if target:
            photos_by_city[target].append(str(photo["id"]))
        elif photo.get("id"):
            unmapped_photo_ids.append(str(photo["id"]))

    diary_counts = {city_id: 0 for city_id in route_ids}
    last_dates = {city_id: "" for city_id in route_ids}
    for entry in entries:
        target = by_name.get(str(entry.get("city") or "").strip())
        if not target:
            continue
        diary_counts[target] += 1
        date = str(entry.get("date") or "").strip()
        if date and date > last_dates[target]:
            last_dates[target] = date

    countries: list[str] = []
    admin1_codes: list[str] = []
    cities: list[dict[str, Any]] = []
    for order, city_id in enumerate(route_ids):
        geo = geo_by_id[city_id]
        country = str(geo.get("country") or "").upper()
        admin1 = str(geo.get("admin1") or "")
        if country and country not in countries:
            countries.append(country)
        if admin1 and admin1 not in admin1_codes:
            admin1_codes.append(admin1)
        photo_ids = photos_by_city[city_id]
        city = dict(geo)
        city.update(
            {
                "country": country,
                "is_home": city_id == home_id,
                "is_here": city_id == here_id,
                "visit_order": order,
                "photo_count": len(photo_ids),
                "photo_ids": photo_ids,
                "diary_count": diary_counts[city_id],
                "last_date": last_dates[city_id],
            }
        )
        cities.append(city)

    cfg = getattr(plugin, "cfg", None)
    cfg = cfg if isinstance(cfg, Mapping) else {}
    try:
        base_url = normalize_footprint_map_base_url(str(cfg.get("footprint_map_base_url") or ""))
    except ValueError:
        base_url = ""
        warnings.append("足迹地图地址配置无效，已使用本地地球")

    return {
        "home_id": home_id,
        "here_id": here_id,
        "route": route_ids,
        "visited_countries": countries,
        "visited_admin1": admin1_codes,
        "cities": cities,
        "unmapped_photo_ids": unmapped_photo_ids,
        "unmapped_city_ids": unmapped_city_ids,
        "map": {"base_url": base_url, "offline": bool(cfg.get("offline", False))},
        "stats": {
            "countries": len(countries),
            "admin1": len(admin1_codes),
            "cities": len(cities),
            "photos": len(photos),
        },
        "warnings": warnings,
    }


def _data_url_for_file(path: Path, variant: str) -> tuple[str, int, int]:
    """用 Pillow 生成 JPEG data URL；返回 (data_url, width, height)。"""
    max_side = _THUMB_MAX_SIDE if variant == "thumb" else _FULL_MAX_SIDE
    quality = _THUMB_QUALITY if variant == "thumb" else _FULL_QUALITY
    try:
        from PIL import Image, ImageOps
    except ImportError:
        raw = path.read_bytes()
        if len(raw) > 12 * 1024 * 1024:
            raise ValueError("图片过大，无法直接显示") from None
        mime = _MIME_BY_EXT.get(path.suffix.lower(), "application/octet-stream")
        return (
            f"data:{mime};base64,{base64.b64encode(raw).decode('ascii')}",
            0,
            0,
        )

    with Image.open(path) as opened:
        image = ImageOps.exif_transpose(opened)
        if image.mode not in ("RGB", "L"):
            if "A" in image.getbands():
                rgba = image.convert("RGBA")
                background = Image.new("RGB", rgba.size, (255, 255, 255))
                background.paste(rgba, mask=rgba.getchannel("A"))
                image = background
            else:
                image = image.convert("RGB")
        elif image.mode == "L":
            image = image.convert("RGB")
        image.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
        width, height = image.size
        buffer = io.BytesIO()
        image.save(
            buffer,
            format="JPEG",
            quality=quality,
            optimize=True,
            progressive=True,
        )
    encoded = base64.b64encode(buffer.getvalue()).decode("ascii")
    return f"data:image/jpeg;base64,{encoded}", width, height


@lru_cache(maxsize=128)
def _thumb_cached(path_text: str, mtime_ns: int) -> tuple[str, int, int]:
    return _data_url_for_file(Path(path_text), "thumb")


@lru_cache(maxsize=8)
def _full_cached(path_text: str, mtime_ns: int) -> tuple[str, int, int]:
    return _data_url_for_file(Path(path_text), "full")


def photo_image_payload(
    plugin: Any,
    photo_key: str,
    variant: str = "thumb",
) -> dict[str, Any]:
    """只为当前照片簿里登记过、且字节存在的 media 文件名出图。"""
    variant = "full" if variant == "full" else "thumb"
    safe_key = _safe_media_name(photo_key)
    if not safe_key:
        raise ContentNotFound("照片不存在")
    photos = read_photos(plugin)
    if not any(photo["id"] == safe_key for photo in photos):
        raise ContentNotFound("照片不在当前相册里")
    engine_dir = Path(plugin.engine_dir)
    media_dir = engine_dir / "media"
    path = (media_dir / safe_key).resolve()
    try:
        path.relative_to(media_dir.resolve())
    except ValueError:
        raise ContentNotFound("照片路径无效") from None
    if not path.is_file():
        raise ContentNotFound("照片文件已不存在")
    mtime_ns = path.stat().st_mtime_ns
    if variant == "full":
        data_url, width, height = _full_cached(str(path), mtime_ns)
    else:
        data_url, width, height = _thumb_cached(str(path), mtime_ns)
    return {
        "id": safe_key,
        "variant": variant,
        "data_url": data_url,
        "width": width,
        "height": height,
    }


def _web_api() -> tuple[Any, Any, Any]:
    from astrbot.api.web import error_response, json_response, request

    return request, json_response, error_response


class ContentWebHandlers:
    def __init__(self, plugin: Any) -> None:
        self.plugin = plugin

    async def get_branding(self) -> Any:
        _, json_response, error_response = _web_api()
        try:
            return json_response(branding_payload(self.plugin))
        except Exception as exc:
            logger.warning("[world-journey] 插件图标读取失败：%s", exc)
            return error_response(f"读取插件图标失败：{exc}", status_code=500)

    async def get_diary(self) -> Any:
        _, json_response, error_response = _web_api()
        try:
            return json_response(diary_payload(self.plugin))
        except Exception as exc:
            logger.warning("[world-journey] 日记页面读取失败：%s", exc)
            return error_response(f"读取日记失败：{exc}", status_code=500)

    async def get_photos(self) -> Any:
        _, json_response, error_response = _web_api()
        try:
            return json_response(photos_payload(self.plugin))
        except Exception as exc:
            logger.warning("[world-journey] 旅拍页面读取失败：%s", exc)
            return error_response(f"读取旅拍照片失败：{exc}", status_code=500)

    async def get_footprints(self) -> Any:
        _, json_response, error_response = _web_api()
        try:
            return json_response(footprints_payload(self.plugin))
        except Exception as exc:
            logger.warning("[world-journey] 足迹页面读取失败：%s", exc)
            return error_response(f"读取足迹失败：{exc}", status_code=500)

    async def get_photo(self, photo_key: str) -> Any:
        request, json_response, error_response = _web_api()
        variant = str(request.query.get("variant", "thumb") or "thumb")
        try:
            return json_response(photo_image_payload(self.plugin, photo_key, variant))
        except ContentNotFound as exc:
            return error_response(str(exc), status_code=404)
        except Exception as exc:
            logger.warning("[world-journey] 旅拍图片读取失败：%s", exc)
            return error_response(f"读取照片失败：{exc}", status_code=500)


def register_content_routes(plugin: Any) -> bool:
    """AstrBot 支持 register_web_api 时注册日记/旅拍接口；否则静默跳过。"""
    context = getattr(plugin, "context", None)
    register = getattr(context, "register_web_api", None)
    if not callable(register):
        return False
    handlers = ContentWebHandlers(plugin)
    register(
        f"/{PLUGIN_NAME}/branding",
        handlers.get_branding,
        ["GET"],
        "World Journey web page: plugin icon and branding",
    )
    register(
        f"/{PLUGIN_NAME}/diary",
        handlers.get_diary,
        ["GET"],
        "World Journey web page: read travel diary",
    )
    register(
        f"/{PLUGIN_NAME}/photos",
        handlers.get_photos,
        ["GET"],
        "World Journey web page: list travel photos",
    )
    register(
        f"/{PLUGIN_NAME}/photos/<photo_key>",
        handlers.get_photo,
        ["GET"],
        "World Journey web page: read a travel photo image",
    )
    register(
        f"/{PLUGIN_NAME}/footprints",
        handlers.get_footprints,
        ["GET"],
        "World Journey web page: read travel footprints",
    )
    return True
