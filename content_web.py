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
from datetime import date as date_type
from datetime import datetime, timedelta, timezone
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
            {"date": entry.date_key, "city": entry.city, "city_id": entry.city_id, "body": entry.body}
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


def _parse_moment(value: Any) -> datetime | None:
    text = str(value or "").strip()
    if not text:
        return None
    try:
        if text.endswith(("Z", "z")):
            text = text[:-1] + "+00:00"
        moment = datetime.fromisoformat(text)
        if moment.tzinfo is None:
            moment = moment.replace(tzinfo=timezone.utc)
        return moment.astimezone(timezone.utc)
    except (TypeError, ValueError):
        return None


def _moment_text(moment: datetime) -> str:
    return moment.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _city_offset(city: Mapping[str, Any]) -> timedelta:
    """按经度估算当地时区，只用于把日记日期/事件时间排到同一天。"""
    try:
        lon = max(-180.0, min(180.0, float(city.get("lon") or 0)))
    except (TypeError, ValueError):
        lon = 0.0
    return timedelta(hours=int(round(lon / 15.0)))


def _city_local_date(moment: datetime, city: Mapping[str, Any]) -> str:
    return moment.astimezone(timezone(_city_offset(city))).date().isoformat()


def _date_noon_utc(value: Any, city: Mapping[str, Any]) -> datetime | None:
    try:
        day = date_type.fromisoformat(str(value or "").strip())
    except ValueError:
        return None
    local = datetime(day.year, day.month, day.day, 12, 0, tzinfo=timezone(_city_offset(city)))
    return local.astimezone(timezone.utc)


def _arrow_names(text: Any) -> tuple[str, str]:
    """从 `A → B` 的措辞里取出发地和目的地名称。"""
    match = re.search(r"(?:^|[，,。])\s*([^，,。→\n]+?)\s*→\s*([^，,。\n]+)", str(text or ""))
    if match is None:
        return "", ""
    return match.group(1).strip(), match.group(2).strip()


def _arrival_event_name(event: Mapping[str, Any]) -> str:
    match = re.match(r"^到了。\s*([^，,。\n]+)", str(event.get("text") or "").strip())
    return match.group(1).strip() if match else ""


def _city_from_arrow(
    event: Mapping[str, Any],
    *,
    destination: bool,
    by_name: Mapping[str, str],
    fallback: str = "",
) -> str:
    origin, target = _arrow_names(event.get("text"))
    name = target if destination else origin
    return by_name.get(name, "") or fallback


def _city_from_arrival(event: Mapping[str, Any], geo_by_id: Mapping[str, dict[str, Any]], by_name: Mapping[str, str]) -> str:
    key = str(event.get("key") or "")
    # 先按城市 id 后缀匹配（匹配最长前缀，未来即使出现带短横线的 id 也不会截错）。
    for city_id in sorted(geo_by_id, key=len, reverse=True):
        if key.endswith("-" + city_id):
            return city_id
    return by_name.get(_arrival_event_name(event), "")


def _city_from_photo(photo: Mapping[str, Any], geo_by_id: Mapping[str, dict[str, Any]], by_name: Mapping[str, str]) -> str:
    target = str(photo.get("city_id") or "").strip()
    if target in geo_by_id:
        return target
    return by_name.get(str(photo.get("city") or "").strip(), "")


def _city_from_diary(entry: Mapping[str, Any], geo_by_id: Mapping[str, dict[str, Any]], by_name: Mapping[str, str]) -> str:
    target = str(entry.get("city_id") or "").strip()
    if target in geo_by_id:
        return target
    return by_name.get(str(entry.get("city") or "").strip(), "")


def _merge_stop_candidates(candidates: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """按时间排序并合并连续的同一座城；隔了别的城再回来仍保留为新的到访。"""
    ordered = sorted(candidates, key=lambda item: (item["when"], item["priority"], item["ordinal"]))
    stops: list[dict[str, Any]] = []
    for candidate in ordered:
        city_id = candidate["city_id"]
        if stops and stops[-1]["city_id"] == city_id:
            stop = stops[-1]
            stop["sources"].add(candidate["source"])
            stop["end_when"] = max(stop["end_when"], candidate["when"])
            if candidate["when"] < stop["start_when"]:
                stop["start_when"] = candidate["when"]
                stop["visit_date"] = candidate["date"]
            if candidate.get("real") and (
                stop["real_at_when"] is None or candidate["when"] < stop["real_at_when"]
            ):
                stop["real_at_when"] = candidate["when"]
            continue
        stops.append(
            {
                "city_id": city_id,
                "start_when": candidate["when"],
                "end_when": candidate["when"],
                "visit_date": candidate["date"],
                "sources": {candidate["source"]},
                "real_at_when": candidate["when"] if candidate.get("real") else None,
            }
        )
    return stops


def _build_visit_stops(
    engine_dir: Path,
    geo_by_id: Mapping[str, dict[str, Any]],
    by_name: Mapping[str, str],
    *,
    home_id: str,
    photos: list[dict[str, Any]],
    entries: list[dict[str, Any]],
    raw_visited: list[str],
    warnings: list[str],
    note_unmapped: Any,
) -> list[dict[str, Any]]:
    """构建按时间排列的到访序列。

    到站/回家事件给精确时间与重访；日记、旅拍只在事件日志缺失时补位。
    日记与旅拍不是每天都有，不能单独决定完整路线。相邻的同城证据合为一次到访，
    被其他城市隔开的同城记录保留为新的到访（回家再出发也一样）。
    """
    events: list[dict[str, Any]] = []
    events_path = engine_dir / "events.jsonl"
    if events_path.is_file():
        try:
            with events_path.open("r", encoding="utf-8-sig", errors="replace") as handle:
                for line in handle:
                    if not line.strip():
                        continue
                    try:
                        item = json.loads(line)
                    except ValueError:
                        continue
                    if isinstance(item, dict):
                        events.append(item)
        except OSError:
            warnings.append("到站事件日志暂不可读，已用日记与旅拍回退")

    event_candidates: list[dict[str, Any]] = []
    seen_event_keys: set[str] = set()
    start_checked = False

    def add_candidate(
        target: list[dict[str, Any]],
        city_id: str,
        moment: datetime,
        date_text: str,
        source: str,
        priority: int,
        ordinal: int,
        real: bool,
    ) -> None:
        target.append(
            {
                "city_id": city_id,
                "when": moment,
                "date": date_text,
                "source": source,
                "priority": priority,
                "ordinal": ordinal,
                "real": real,
            }
        )

    for index, event in enumerate(events):
        event_type = str(event.get("type") or "")
        key = str(event.get("key") or "")
        moment = _parse_moment(event.get("ts"))
        if event_type == "journey.depart" and not start_checked:
            start_checked = True
            city_id = _city_from_arrow(event, destination=False, by_name=by_name, fallback=home_id)
            if city_id and moment is not None:
                add_candidate(
                    event_candidates, city_id, moment, _city_local_date(moment, geo_by_id[city_id]),
                    "depart", 0, index, True,
                )
        elif event_type == "journey.arrive":
            if key and key in seen_event_keys:
                continue
            if key:
                seen_event_keys.add(key)
            city_id = _city_from_arrival(event, geo_by_id, by_name)
            if not city_id:
                note_unmapped(_arrival_event_name(event) or key)
                continue
            if moment is not None:
                add_candidate(
                    event_candidates, city_id, moment, _city_local_date(moment, geo_by_id[city_id]),
                    "arrive", 0, index, True,
                )
        elif event_type == "journey.home":
            if key and key in seen_event_keys:
                continue
            if key:
                seen_event_keys.add(key)
            _, destination = _arrow_names(event.get("text"))
            city_id = by_name.get(destination, "") or home_id
            if not city_id:
                note_unmapped(destination)
                continue
            if moment is not None:
                add_candidate(
                    event_candidates, city_id, moment, _city_local_date(moment, geo_by_id[city_id]),
                    "home", 0, index, True,
                )

    evidence: list[dict[str, Any]] = []
    evidence_ordinal = len(events)
    for entry in entries:
        city_id = _city_from_diary(entry, geo_by_id, by_name)
        if not city_id:
            continue
        day = str(entry.get("date") or "").strip()
        moment = _date_noon_utc(day, geo_by_id[city_id])
        if moment is None:
            continue
        add_candidate(evidence, city_id, moment, day, "diary", 2, evidence_ordinal, False)
        evidence_ordinal += 1
    for photo in photos:
        city_id = _city_from_photo(photo, geo_by_id, by_name)
        if not city_id:
            continue
        city = geo_by_id[city_id]
        day = str(photo.get("date") or "").strip()
        at = _parse_moment(photo.get("at"))
        if at is not None:
            add_candidate(evidence, city_id, at, day or _city_local_date(at, city), "photo", 1, evidence_ordinal, True)
        else:
            moment = _date_noon_utc(day, city)
            if moment is None:
                continue
            add_candidate(evidence, city_id, moment, day, "photo", 1, evidence_ordinal, False)
        evidence_ordinal += 1

    # 事件已经覆盖的停留（同一城、同一停留区间或同一当地日期）不再用日记/旅拍补一遍；
    # 事件日志缺失的日期仍由证据补位。
    event_stops = _merge_stop_candidates(event_candidates)
    for index, stop in enumerate(event_stops):
        stop["cover_until"] = (
            event_stops[index + 1]["start_when"]
            if index + 1 < len(event_stops)
            else datetime.max.replace(tzinfo=timezone.utc)
        )
    extra: list[dict[str, Any]] = []
    for candidate in evidence:
        covered = False
        for stop in event_stops:
            if stop["city_id"] != candidate["city_id"]:
                continue
            if stop["start_when"] <= candidate["when"] < stop["cover_until"]:
                covered = True
                break
            if candidate["date"] == stop["visit_date"]:
                covered = True
                break
        if not covered:
            extra.append(candidate)

    stops = _merge_stop_candidates(event_candidates + extra)
    seen = {stop["city_id"] for stop in stops}
    if not stops and home_id:
        stops.append(
            {
                "city_id": home_id,
                "start_when": None,
                "end_when": None,
                "visit_date": "",
                "sources": {"home"},
                "real_at_when": None,
            }
        )
        seen.add(home_id)
    for city_id in raw_visited:
        if city_id in geo_by_id and city_id not in seen:
            stops.append(
                {
                    "city_id": city_id,
                    "start_when": None,
                    "end_when": None,
                    "visit_date": "",
                    "sources": {"everVisited"},
                    "real_at_when": None,
                }
            )
            seen.add(city_id)
    return stops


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
    """只读汇总时间线足迹、日记和旅拍；不启动或访问 sidecar。

    `visits` 是保留重访的按时间到访序列；`cities` 是同城聚合后的唯一城市，
    供地图定位点/详情使用。到站事件是时间线主来源，日记与旅拍用于补位和计数。
    """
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
    by_name: dict[str, str] = {}
    for city in geo_cities:
        name = str(city.get("name") or "").strip()
        if name:
            by_name.setdefault(name, str(city["id"]))

    home_raw = str(state.get("homeId") or "").strip()
    here_raw = str(state.get("hereId") or "").strip()
    unmapped_city_ids: list[str] = []

    def note_unmapped(value: str) -> None:
        if value and value not in unmapped_city_ids:
            unmapped_city_ids.append(value)

    for value in [home_raw, here_raw, *raw_visited]:
        if value and value not in geo_by_id:
            note_unmapped(value)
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

    stops = _build_visit_stops(
        engine_dir,
        geo_by_id,
        by_name,
        home_id=home_id,
        photos=photos,
        entries=entries,
        raw_visited=raw_visited,
        warnings=warnings,
        note_unmapped=note_unmapped,
    )
    stop_city_ids = {stop["city_id"] for stop in stops}
    city_indices: dict[str, list[int]] = {}
    for index, stop in enumerate(stops):
        stop["photo_ids"] = []
        stop["diary_count"] = 0
        stop["last_date"] = ""
        city_indices.setdefault(stop["city_id"], []).append(index)

    photos_by_city: dict[str, list[str]] = {city_id: [] for city_id in stop_city_ids}
    unmapped_photo_ids: list[str] = []
    for photo in photos:
        target = _city_from_photo(photo, geo_by_id, by_name)
        if target not in stop_city_ids:
            if photo.get("id"):
                unmapped_photo_ids.append(str(photo["id"]))
            continue
        photo_id = str(photo.get("id") or "")
        if photo_id:
            photos_by_city[target].append(photo_id)
        indices = city_indices[target]
        chosen = indices[-1]
        moment = _parse_moment(photo.get("at"))
        if moment is not None:
            eligible = [
                index for index in indices
                if stops[index]["start_when"] is not None and stops[index]["start_when"] <= moment
            ]
            if eligible:
                chosen = eligible[-1]
            elif stops[indices[0]]["start_when"] is not None:
                chosen = indices[0]
        else:
            day = str(photo.get("date") or "").strip()
            if day:
                eligible = [
                    index for index in indices
                    if stops[index]["visit_date"] and stops[index]["visit_date"] <= day
                ]
                if eligible:
                    chosen = eligible[-1]
                elif stops[indices[0]]["visit_date"]:
                    chosen = indices[0]
        if photo_id:
            stops[chosen]["photo_ids"].append(photo_id)

    for entry in entries:
        target = _city_from_diary(entry, geo_by_id, by_name)
        if target not in stop_city_ids:
            continue
        indices = city_indices[target]
        chosen = indices[-1]
        day = str(entry.get("date") or "").strip()
        if day:
            eligible = [
                index for index in indices
                if stops[index]["visit_date"] and stops[index]["visit_date"] <= day
            ]
            if eligible:
                chosen = eligible[-1]
        stop = stops[chosen]
        stop["diary_count"] += 1
        if day and day > stop["last_date"]:
            stop["last_date"] = day

    last_index_by_city: dict[str, int] = {}
    for index, stop in enumerate(stops):
        last_index_by_city[stop["city_id"]] = index

    visits: list[dict[str, Any]] = []
    countries: list[str] = []
    admin1_codes: list[str] = []
    seen_cities: set[str] = set()
    for order, stop in enumerate(stops):
        city_id = stop["city_id"]
        geo = geo_by_id[city_id]
        country = str(geo.get("country") or "").upper()
        admin1 = str(geo.get("admin1") or "")
        if country and country not in countries:
            countries.append(country)
        if admin1 and admin1 not in admin1_codes:
            admin1_codes.append(admin1)
        visit = dict(geo)
        visit.update(
            {
                "visit_id": f"{city_id}:{order}",
                "id": city_id,
                "city_id": city_id,
                "country": country,
                "is_home": city_id == home_id,
                "is_here": city_id == here_id and order == last_index_by_city[city_id],
                "visit_order": order,
                "visit_date": stop["visit_date"],
                "is_revisit": city_id in seen_cities,
                "at": _moment_text(stop["real_at_when"]) if stop["real_at_when"] is not None else "",
                "sources": sorted(stop["sources"]),
                "photo_ids": list(stop["photo_ids"]),
                "photo_count": len(stop["photo_ids"]),
                "diary_count": stop["diary_count"],
                "last_date": stop["last_date"],
            }
        )
        visits.append(visit)
        seen_cities.add(city_id)

    cities: list[dict[str, Any]] = []
    seen_cities.clear()
    for order, stop in enumerate(stops):
        city_id = stop["city_id"]
        if city_id in seen_cities:
            continue
        seen_cities.add(city_id)
        geo = geo_by_id[city_id]
        indices = city_indices[city_id]
        photo_ids = photos_by_city.get(city_id, [])
        last_date = max((stops[index]["last_date"] for index in indices), default="")
        city = dict(geo)
        city.update(
            {
                "country": str(geo.get("country") or "").upper(),
                "is_home": city_id == home_id,
                "is_here": city_id == here_id,
                "visit_order": order,
                "visit_count": len(indices),
                "photo_count": len(photo_ids),
                "photo_ids": photo_ids,
                "diary_count": sum(stops[index]["diary_count"] for index in indices),
                "last_date": last_date,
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
        "route": [visit["id"] for visit in visits],
        "visited_countries": countries,
        "visited_admin1": admin1_codes,
        "cities": cities,
        "visits": visits,
        "unmapped_photo_ids": unmapped_photo_ids,
        "unmapped_city_ids": unmapped_city_ids,
        "map": {"base_url": base_url, "offline": bool(cfg.get("offline", False))},
        "stats": {
            "countries": len(countries),
            "admin1": len(admin1_codes),
            "cities": len(cities),
            "visits": len(visits),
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
