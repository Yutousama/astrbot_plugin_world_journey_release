"""AstrBot Web 配置中心：配置快照、校验与插件 Web API。

只负责 AstrBot 的插件配置页；配置到引擎的映射仍在 config_map.py。
本模块前半部分不导入 AstrBot，测试可以直接导入纯函数；需要 astrbot.api.web 的
处理函数都在调用时才导入，因此不支持 Plugin Pages 的旧版 AstrBot 仍可加载插件。
"""
from __future__ import annotations

import asyncio
import copy
import hashlib
import inspect
import json
import logging
import math
import os
import re
import uuid
from collections.abc import Mapping
from datetime import datetime
from pathlib import Path, PurePosixPath
from typing import Any
from urllib.parse import urlsplit, urlunsplit

from .upstream_auto import next_auto_update_at, parse_auto_update_time

PLUGIN_NAME = "astrbot_plugin_world_journey"

logger = logging.getLogger(__name__)

# (id, 标题, 说明)。标题与 _conf_schema.json 的 description 前缀【…】逐字对应。
GROUPS: tuple[tuple[str, str, str], ...] = (
    ("basic", "基本", "启用、配置文件归属与模型"),
    ("travel", "旅行", "行程节奏、预算与碰面联机"),
    ("diary", "日记", "自动日记与通知"),
    ("data", "数据", "记忆与照片存放位置"),
    ("image", "生图", "生图接口、模型与画面设置"),
    ("image_comfyui", "生图·ComfyUI", "本地 ComfyUI 工作流"),
    ("selfie", "自拍", "自拍、参考图与独立接口"),
    ("proactive", "主动消息", "主动推送与汇报配图"),
    ("chat", "聊天注入", "旅行状态提示词与最近汇报"),
    ("permissions", "权限", "管理员控制与重置"),
    ("upstream", "上游更新", "上游源码更新与更新说明"),
    ("advanced", "高级", "离线、Node、端口与额外配置"),
)
OTHER_GROUP: tuple[str, str, str] = ("other", "其他", "未归类的配置项")
_GROUP_ID_BY_TITLE = {title: gid for gid, title, _ in GROUPS}
_TAG_PREFIX = re.compile(r"^【([^】]+)】\s*")
_HHMM = re.compile(r"^(?:[01]\d|2[0-3]):[0-5]\d$")
_JSON_OBJECT_FIELDS = frozenset({"extra_config", "image_workflow"})
MAX_UPLOAD_BYTES = 10 * 1024 * 1024
_MISSING = object()


class ConfigValidationError(ValueError):
    """面向用户的配置校验错误；key 用于前端定位字段。"""

    def __init__(self, message: str, key: str | None = None) -> None:
        super().__init__(message)
        self.key = key


def _visible_items(schema: Mapping[str, Any]) -> list[tuple[str, Mapping[str, Any]]]:
    """按 schema 原顺序返回可见字段；invisible 是旧版遗留项，不提供编辑。"""
    items: list[tuple[str, Mapping[str, Any]]] = []
    if not isinstance(schema, Mapping):
        return items
    for key, spec in schema.items():
        if not isinstance(key, str) or not isinstance(spec, Mapping):
            continue
        if spec.get("invisible"):
            continue
        items.append((key, spec))
    return items


def _field_type(spec: Mapping[str, Any]) -> str:
    return str(spec.get("type") or "string").strip().lower()


def _group_title(spec: Mapping[str, Any]) -> str:
    match = _TAG_PREFIX.match(str(spec.get("description") or ""))
    if match and match.group(1) in _GROUP_ID_BY_TITLE:
        return match.group(1)
    return OTHER_GROUP[1]


def _label(key: str, spec: Mapping[str, Any]) -> str:
    text = str(spec.get("description") or "").strip()
    stripped = _TAG_PREFIX.sub("", text, count=1).strip()
    return stripped or key


def _string_list(value: Any) -> list[str]:
    if not isinstance(value, (list, tuple)):
        return []
    return [str(item) for item in value]


def _is_configured(value: Any) -> bool:
    if isinstance(value, str):
        return bool(value.strip())
    return bool(value)


def _config_value(config: Mapping[str, Any], key: str, spec: Mapping[str, Any]) -> Any:
    try:
        if key in config:
            return copy.deepcopy(config[key])
    except Exception:
        pass
    return copy.deepcopy(spec.get("default"))


def _display_value(field_type: str, value: Any) -> Any:
    if field_type not in ("list", "file"):
        return value
    if value is None:
        return []
    if isinstance(value, (list, tuple)):
        return [str(item) for item in value]
    if isinstance(value, str):
        return [value] if value else []
    return []


def _control_for(field_type: str, spec: Mapping[str, Any], has_options: bool) -> str:
    if spec.get("secret"):
        return "secret"
    if field_type == "bool":
        return "switch"
    if field_type in ("int", "float"):
        return "number"
    if field_type == "text":
        return "textarea"
    if field_type == "list":
        return "multiselect" if has_options else "list"
    if field_type == "file":
        return "files"
    if field_type == "string":
        return "select" if has_options else "input"
    return "json"


def _apply_options(
    field: dict[str, Any],
    options: Any,
    labels: Any = None,
    subtitles: Any = None,
) -> None:
    if not isinstance(options, (list, tuple)) or not options:
        return
    field["options"] = copy.deepcopy(list(options))
    if isinstance(labels, (list, tuple)) and labels:
        field["labels"] = _string_list(labels)
    if isinstance(subtitles, (list, tuple)) and subtitles:
        field["subtitles"] = _string_list(subtitles)


def _build_field(
    key: str,
    spec: Mapping[str, Any],
    config: Mapping[str, Any],
    dynamic_options: Mapping[str, Any],
    suggestions: Mapping[str, Any],
) -> dict[str, Any]:
    field_type = _field_type(spec)
    secret = bool(spec.get("secret"))
    raw_value = _config_value(config, key, spec)
    dynamic = dynamic_options.get(key) if isinstance(dynamic_options, Mapping) else None
    if isinstance(dynamic, Mapping):
        options = dynamic.get("options", [])
        labels = dynamic.get("labels")
        subtitles = dynamic.get("subtitles")
    else:
        options = spec.get("options")
        labels = spec.get("labels")
        subtitles = spec.get("subtitles")

    field: dict[str, Any] = {
        "key": key,
        "label": _label(key, spec),
        "type": field_type,
        "hint": str(spec.get("hint") or ""),
        "default": copy.deepcopy(spec.get("default")),
        "secret": secret,
    }
    if secret:
        field["configured"] = _is_configured(raw_value)
        field["control"] = "secret"
        return field

    field["value"] = _display_value(field_type, raw_value)
    _apply_options(field, options, labels, subtitles)
    field["control"] = _control_for(field_type, spec, bool(field.get("options")))
    file_types = _string_list(spec.get("file_types"))
    if field_type == "file" and file_types:
        field["file_types"] = file_types
    special = spec.get("_special")
    if special:
        field["special"] = str(special)
    hints = suggestions.get(key) if isinstance(suggestions, Mapping) else None
    hint_values = [value for value in _string_list(hints) if value]
    if hint_values:
        field["suggestions"] = hint_values
    return field


def _schema_signature(schema: Mapping[str, Any]) -> list[dict[str, Any]]:
    """配置版本只包含可见字段结构；不含提示文案，也不含密钥值。"""
    signature: list[dict[str, Any]] = []
    for key, spec in _visible_items(schema):
        signature.append(
            {
                "key": key,
                "type": _field_type(spec),
                "secret": bool(spec.get("secret")),
                "default": copy.deepcopy(spec.get("default")),
                "options": copy.deepcopy(spec.get("options"))
                if isinstance(spec.get("options"), list)
                else [],
            }
        )
    return signature


def _revision_value(spec: Mapping[str, Any], value: Any) -> Any:
    if spec.get("secret"):
        return {"set": _is_configured(value)}
    field_type = _field_type(spec)
    if field_type in ("list", "file"):
        return _display_value(field_type, value)
    return value


def compute_revision(schema: Mapping[str, Any], config: Mapping[str, Any]) -> str:
    """配置版本：标签页/原生页改过配置，或配置结构变了，就拒绝旧草稿。

    返回值只依赖可见字段结构与可见配置；密钥只体现为“是否已设置”，原文不进入哈希输入。
    """
    values: list[list[Any]] = []
    for key, spec in _visible_items(schema):
        values.append([key, _revision_value(spec, _config_value(config, key, spec))])
    payload = json.dumps(
        {"schema": _schema_signature(schema), "values": values},
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
        default=str,
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def build_snapshot(
    schema: Mapping[str, Any],
    config: Mapping[str, Any],
    *,
    dynamic_options: Mapping[str, Any] | None = None,
    suggestions: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """生成前端所需的可见字段、分组和当前值；密钥只返回是否已设置。"""
    dynamic_options = dynamic_options or {}
    suggestions = suggestions or {}
    buckets: dict[str, list[dict[str, Any]]] = {
        gid: [] for gid, _, _ in (*GROUPS, OTHER_GROUP)
    }
    for key, spec in _visible_items(schema):
        title = _group_title(spec)
        gid = _GROUP_ID_BY_TITLE.get(title, OTHER_GROUP[0])
        buckets[gid].append(
            _build_field(key, spec, config, dynamic_options, suggestions)
        )

    groups: list[dict[str, Any]] = []
    for gid, title, description in (*GROUPS, OTHER_GROUP):
        if not buckets[gid]:
            continue
        groups.append(
            {
                "id": gid,
                "title": title,
                "description": description,
                "fields": buckets[gid],
            }
        )
    return {"revision": compute_revision(schema, config), "groups": groups}


def _error_for(key: str, spec: Mapping[str, Any], message: str) -> ConfigValidationError:
    return ConfigValidationError(f"「{_label(key, spec)}」({key}) {message}", key)


def normalize_footprint_map_base_url(value: Any) -> str:
    """规范化足迹地图基础地址；空串允许，其余必须是可安全拼接路径的 HTTP(S) 地址。"""
    if not isinstance(value, str):
        raise ValueError("必须是文本")
    cleaned = value.strip()
    if not cleaned:
        return ""
    if re.search(r"[\s\x00-\x1f\x7f]", cleaned):
        raise ValueError("不能包含空白或控制字符")
    try:
        parts = urlsplit(cleaned)
        _ = parts.port
    except ValueError:
        raise ValueError("不是合法的 http:// 或 https:// 地址") from None
    if parts.scheme.lower() not in ("http", "https") or not parts.hostname:
        raise ValueError("必须是以 http:// 或 https:// 开头的完整地址")
    if parts.username is not None or parts.password is not None:
        raise ValueError("不能包含账号或密码")
    if parts.query or parts.fragment:
        raise ValueError("不能包含查询串或 # 片段，基础地址只填协议、域名和可选路径")
    path = parts.path.rstrip("/")
    return urlunsplit((parts.scheme.lower(), parts.netloc.lower(), path, "", ""))


def _check_constraints(key: str, value: Any, spec: Mapping[str, Any]) -> Any:
    if key == "report_image_probability" and not (0.0 <= float(value) <= 1.0):
        raise _error_for(key, spec, "必须在 0 到 1 之间")
    if key == "sidecar_port" and not (0 <= int(value) <= 65535):
        raise _error_for(key, spec, "必须在 0 到 65535 之间")
    if key in ("diary_write_time", "auto_update_upstream_time"):
        cleaned = str(value).strip()
        if cleaned and not _HHMM.fullmatch(cleaned):
            raise _error_for(key, spec, "必须为空或 HH:MM 格式（00:00–23:59）")
        return cleaned
    if key == "footprint_map_base_url":
        try:
            return normalize_footprint_map_base_url(value)
        except ValueError as exc:
            raise _error_for(key, spec, str(exc)) from None
    return value


def _is_safe_upload_ref(field_key: str, value: str) -> bool:
    """新加入的文件只能是本字段上传目录下的相对路径，不能指向任意本地文件。"""
    if not value or "\\" in value or ":" in value or value.startswith("/"):
        return False
    path = PurePosixPath(value)
    parts = path.parts
    if len(parts) != 3 or parts[0] != "files" or parts[1] != field_key:
        return False
    name = parts[2]
    return name not in ("", ".", "..") and path.name == name


def _validate_json_object(key: str, spec: Mapping[str, Any], value: str) -> str:
    if not value.strip():
        return value
    try:
        parsed = json.loads(value)
    except (TypeError, ValueError):
        raise _error_for(key, spec, "必须是合法的 JSON 对象") from None
    if not isinstance(parsed, dict):
        raise _error_for(key, spec, "必须是 JSON 对象（不能是数组或字符串）")
    return value


def _validate_value(
    key: str,
    spec: Mapping[str, Any],
    value: Any,
    current: Any,
) -> Any:
    field_type = _field_type(spec)
    options = spec.get("options") if isinstance(spec.get("options"), list) else []

    if field_type == "bool":
        if not isinstance(value, bool):
            raise _error_for(key, spec, "必须是布尔值")
        return value
    if field_type == "int":
        if isinstance(value, bool) or not isinstance(value, int):
            raise _error_for(key, spec, "必须是整数")
        return _check_constraints(key, value, spec)
    if field_type == "float":
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise _error_for(key, spec, "必须是数字")
        number = float(value)
        if not math.isfinite(number):
            raise _error_for(key, spec, "必须是有限数字")
        return float(_check_constraints(key, number, spec))
    if field_type == "string":
        if not isinstance(value, str):
            raise _error_for(key, spec, "必须是文本")
        cleaned = _check_constraints(key, value, spec)
        if options and cleaned not in options:
            raise _error_for(key, spec, "不在可选值中")
        return cleaned
    if field_type == "text":
        if not isinstance(value, str):
            raise _error_for(key, spec, "必须是文本")
        if key in _JSON_OBJECT_FIELDS:
            return _validate_json_object(key, spec, value)
        return value
    if field_type == "list":
        if not isinstance(value, list):
            raise _error_for(key, spec, "必须是列表")
        cleaned_items: list[str] = []
        for item in value:
            if not isinstance(item, str):
                raise _error_for(key, spec, "列表项必须全是文本")
            cleaned = item.strip()
            if cleaned:
                cleaned_items.append(cleaned)
        if options and any(item not in options for item in cleaned_items):
            raise _error_for(key, spec, "包含不在可选项中的项")
        return cleaned_items
    if field_type == "file":
        if not isinstance(value, list):
            raise _error_for(key, spec, "必须是文件列表")
        old_items = _string_list(current)
        new_items: list[str] = []
        for item in value:
            if not isinstance(item, str):
                raise _error_for(key, spec, "文件项必须全是路径文本")
            cleaned = item.strip()
            if not cleaned:
                continue
            if cleaned not in old_items and not _is_safe_upload_ref(key, cleaned):
                raise _error_for(key, spec, "只能引用配置中心上传到本字段目录的文件")
            new_items.append(cleaned)
        return new_items
    raise _error_for(key, spec, f"不支持在配置中心编辑类型 {field_type}")


def normalize_changes(
    schema: Mapping[str, Any],
    config: Mapping[str, Any],
    changes: Any,
) -> dict[str, Any]:
    """校验并规范化 changes；只返回可写入的键。密钥空串视为不修改。"""
    if not isinstance(changes, Mapping):
        raise ConfigValidationError("changes 必须是对象")
    visible = dict(_visible_items(schema))
    normalized: dict[str, Any] = {}
    for raw_key, value in changes.items():
        if not isinstance(raw_key, str) or raw_key not in visible:
            raise ConfigValidationError(f"不存在或不可修改的配置项：{raw_key}", str(raw_key))
        spec = visible[raw_key]
        if spec.get("secret"):
            if not isinstance(value, str):
                raise _error_for(raw_key, spec, "必须是文本")
            if value == "":
                continue
            normalized[raw_key] = value
            continue
        current = _config_value(config, raw_key, spec)
        normalized[raw_key] = _validate_value(raw_key, spec, value, current)
    return normalized


def normalize_clear_secrets(schema: Mapping[str, Any], clear_secrets: Any) -> list[str]:
    if clear_secrets is None:
        return []
    if not isinstance(clear_secrets, list):
        raise ConfigValidationError("clear_secrets 必须是列表")
    visible = dict(_visible_items(schema))
    result: list[str] = []
    for raw_key in clear_secrets:
        if not isinstance(raw_key, str) or raw_key not in visible:
            raise ConfigValidationError(f"不存在或不可修改的配置项：{raw_key}", str(raw_key))
        spec = visible[raw_key]
        if not spec.get("secret"):
            raise ConfigValidationError(f"配置项 {raw_key} 不是密钥，不能清除标记", raw_key)
        if raw_key not in result:
            result.append(raw_key)
    return result


def apply_changes(
    config: Mapping[str, Any],
    changes: Mapping[str, Any],
    clear_secrets: list[str],
) -> dict[str, Any]:
    """不改动入参，返回应用改动后的新配置（测试与调用方均可使用）。"""
    updated = copy.deepcopy(dict(config))
    updated.update(copy.deepcopy(dict(changes)))
    for raw_key in clear_secrets:
        updated[raw_key] = ""
    return updated


def upload_extension(filename: str, spec: Mapping[str, Any]) -> str:
    """从原始文件名取白名单扩展名；不接受客户端提供的路径。"""
    name = str(filename or "").replace("\\", "/").rsplit("/", 1)[-1]
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    allowed = [item.lower().lstrip(".") for item in _string_list(spec.get("file_types"))]
    if not ext or not re.fullmatch(r"[a-z0-9]+", ext) or ext not in allowed:
        allowed_text = "、".join(allowed) or "（未声明）"
        raise ConfigValidationError(f"只允许上传这些格式的文件：{allowed_text}")
    return ext


def upload_filename(ext: str) -> str:
    return f"{uuid.uuid4().hex}.{ext}"


def looks_like_image(ext: str, header: bytes) -> bool:
    """核对常见图片魔数；未知扩展名不凭扩展名冒充图片。"""
    if ext == "png":
        return header.startswith(b"\x89PNG\r\n\x1a\n")
    if ext in ("jpg", "jpeg"):
        return header.startswith(b"\xff\xd8\xff")
    if ext == "webp":
        return len(header) >= 12 and header[:4] == b"RIFF" and header[8:12] == b"WEBP"
    if ext == "gif":
        return header[:6] in (b"GIF87a", b"GIF89a")
    return False


def _web_api() -> tuple[Any, Any, Any]:
    from astrbot.api.web import error_response, json_response, request

    return request, json_response, error_response


def _same_value(left: Any, right: Any) -> bool:
    try:
        return left == right
    except Exception:
        return False


def _reload_result(result: Any) -> tuple[bool, str | None]:
    if isinstance(result, tuple):
        ok = bool(result[0]) if result else False
        error = result[1] if len(result) > 1 else None
        return ok, str(error) if error else None
    if isinstance(result, bool):
        return result, None
    return True, None


class ConfigWebHandlers:
    """持有单实例锁与处理函数；路由由 register_web_routes 注册。"""

    def __init__(self, plugin: Any) -> None:
        self.plugin = plugin
        self._lock = asyncio.Lock()

    def _schema(self) -> dict[str, Any]:
        refresh = getattr(self.plugin, "_refresh_profile_choices", None)
        if callable(refresh):
            try:
                refresh()
            except Exception as exc:  # 下拉候选失败不应挡住整个配置页
                logger.debug("[world-journey] 刷新配置文件候选项失败：%s", exc)
        schema = getattr(getattr(self.plugin, "_config_obj", None), "schema", None)
        if isinstance(schema, dict) and schema:
            return schema
        plugin_dir = Path(getattr(self.plugin, "plugin_dir", Path(__file__).resolve().parent))
        for name in ("_conf_schema.json", "config.schema.json"):
            path = plugin_dir / name
            try:
                loaded = json.loads(path.read_text(encoding="utf-8"))
            except FileNotFoundError:
                continue
            except Exception as exc:
                raise RuntimeError("插件配置 schema 读取失败") from exc
            if isinstance(loaded, dict):
                return loaded
        raise RuntimeError("找不到插件配置 schema")

    def _provider_options(self) -> dict[str, dict[str, Any]]:
        context = getattr(self.plugin, "context", None)
        getter = getattr(context, "get_all_providers", None)
        if not callable(getter):
            return {}
        try:
            providers = getter() or []
            entries: list[tuple[str, str]] = []
            seen: set[str] = set()
            for provider in providers:
                meta = None
                raw_meta = getattr(provider, "meta", None)
                if callable(raw_meta):
                    try:
                        meta = raw_meta()
                    except Exception:
                        meta = None
                source = meta if isinstance(meta, Mapping) or meta is not None else provider
                provider_id = _meta_value(source, "id") or _meta_value(source, "provider_id")
                provider_id = str(provider_id or "").strip()
                if not provider_id or provider_id in seen:
                    continue
                seen.add(provider_id)
                model = str(_meta_value(source, "model") or _meta_value(source, "model_name") or "").strip()
                label = f"{model}（{provider_id}）" if model and model != provider_id else provider_id
                entries.append((provider_id, label))
            if not entries:
                return {}
            return {
                "llm_provider_id": {
                    "options": [""] + [item[0] for item in entries],
                    "labels": ["跟随目标会话（自动）"] + [item[1] for item in entries],
                }
            }
        except Exception as exc:
            logger.debug("[world-journey] 读取 AstrBot 提供商候选项失败：%s", exc)
            return {}

    def _suggestions(self) -> dict[str, list[str]]:
        state = getattr(self.plugin, "state", None)
        last = str(state.get("last_umo") or "").strip() if isinstance(state, Mapping) else ""
        if not last:
            return {}
        return {"event_target": [last], "diary_notify_target": [last]}

    def _snapshot(self) -> dict[str, Any]:
        schema = self._schema()
        return build_snapshot(
            schema,
            self.plugin.cfg,
            dynamic_options=self._provider_options(),
            suggestions=self._suggestions(),
        )

    def _upstream_auto_status(self) -> dict[str, Any]:
        """只读诊断：定时任务是否在跑、上次尝试日期与下一次触发时间。"""
        cfg = self.plugin.cfg
        state = getattr(self.plugin, "state", {}) or {}
        enabled = bool(cfg.get("auto_update_upstream", False))
        time_text = str(cfg.get("auto_update_upstream_time") or "")
        task = getattr(self.plugin, "_auto_update_task", None)
        running = task is not None and not task.done()
        now = datetime.now()
        next_at = next_auto_update_at(now, time_text) if enabled and running else None
        return {
            "enabled": enabled,
            "time": time_text,
            "valid_time": parse_auto_update_time(time_text) is not None,
            "running": running,
            "last_attempt_date": str(state.get("auto_update_attempt_date") or ""),
            "last_result": str(state.get("auto_update_last_result") or ""),
            "next_check_at": next_at.isoformat(timespec="seconds") if next_at else "",
            "allow_manual_update": bool(cfg.get("allow_upstream_update", False)),
            "host_time": now.isoformat(timespec="seconds"),
        }

    async def get_upstream_auto_status(self) -> Any:
        _, json_response, error_response = _web_api()
        try:
            return json_response(self._upstream_auto_status())
        except Exception as exc:
            logger.warning("[world-journey] 自动更新状态读取失败：%s", exc)
            return error_response(f"读取自动更新状态失败：{exc}", status_code=500)

    async def get_config(self) -> Any:
        _, json_response, error_response = _web_api()
        try:
            return json_response(self._snapshot())
        except Exception as exc:
            logger.warning("[world-journey] 配置中心读取失败：%s", exc)
            return error_response(f"读取配置失败：{exc}", status_code=500)

    async def save_config(self) -> Any:
        request, json_response, error_response = _web_api()
        try:
            payload = await request.json(default={})
        except Exception:
            return error_response("请求体不是合法的 JSON 对象。", status_code=400)
        if not isinstance(payload, dict):
            return error_response("请求体必须是 JSON 对象。", status_code=400)

        async with self._lock:
            try:
                schema = self._schema()
            except Exception as exc:
                logger.warning("[world-journey] 配置中心保存前读取 schema 失败：%s", exc)
                return error_response(f"读取配置失败：{exc}", status_code=500)
            cfg = self.plugin.cfg
            expected = payload.get("revision")
            if not isinstance(expected, str) or not expected:
                return error_response("缺少配置版本，请刷新页面后重试。", status_code=400)
            current_revision = compute_revision(schema, cfg)
            if expected != current_revision:
                return error_response(
                    "配置已在其他页面或成员处修改，请刷新页面后重试。",
                    status_code=409,
                )
            try:
                changes = normalize_changes(schema, cfg, payload.get("changes", {}))
                clear_secrets = normalize_clear_secrets(schema, payload.get("clear_secrets", []))
            except ConfigValidationError as exc:
                logger.info(
                    "[world-journey] 配置中心校验拒绝：字段 %s",
                    getattr(exc, "key", None) or "（请求体）",
                )
                return error_response(str(exc), status_code=400)

            actual_changes: dict[str, Any] = {}
            for key, value in changes.items():
                previous = cfg.get(key, _MISSING) if hasattr(cfg, "get") else _MISSING
                if previous is _MISSING or not _same_value(previous, value):
                    actual_changes[key] = value
            actual_clears = [
                key
                for key in clear_secrets
                if _is_configured(cfg.get(key, "") if hasattr(cfg, "get") else "")
            ]
            if not actual_changes and not actual_clears:
                return json_response(
                    {
                        "revision": current_revision,
                        "saved_keys": [],
                        "reload": {"attempted": False, "ok": False, "message": ""},
                        "message": "没有需要保存的改动。",
                    }
                )

            config_obj = self.plugin._config_obj
            previous_values: dict[str, Any] = {}
            for key in (*actual_changes.keys(), *actual_clears):
                previous_values[key] = cfg.get(key, _MISSING) if hasattr(cfg, "get") else _MISSING
            try:
                for key, value in actual_changes.items():
                    cfg[key] = copy.deepcopy(value)
                for key in actual_clears:
                    cfg[key] = ""
                result = config_obj.save_config()
                if result is False:
                    raise RuntimeError("AstrBot 未确认配置写入")
            except Exception as exc:
                for key, previous in previous_values.items():
                    if previous is _MISSING:
                        cfg.pop(key, None)
                    else:
                        cfg[key] = previous
                logger.error("[world-journey] 配置中心保存失败：%s", exc)
                return error_response(f"保存配置失败：{exc}", status_code=500)

            saved_keys = sorted([*actual_changes.keys(), *actual_clears])
            saved_revision = compute_revision(schema, cfg)
            logger.info(
                "[world-journey] Web 配置中心已保存 %d 项：%s",
                len(saved_keys),
                "、".join(saved_keys),
            )
            attempted, ok, reload_message = await self._reload_plugin()
            if attempted and ok:
                message = "配置已保存，插件已重新加载并生效。"
            elif attempted:
                message = f"配置已保存，但插件重载失败：{reload_message or '未知错误'}"
            else:
                message = "配置已保存；当前 AstrBot 不支持从插件内重载，请到插件页手动重载。"
            return json_response(
                {
                    "revision": saved_revision,
                    "saved_keys": saved_keys,
                    "reload": {
                        "attempted": attempted,
                        "ok": ok,
                        "message": reload_message or "",
                    },
                    "message": message,
                }
            )

    async def _reload_plugin(self) -> tuple[bool, bool, str]:
        """优先走公开 API；旧版回退到原生保存所用的 manager 入口。"""
        context = getattr(self.plugin, "context", None)
        if context is None:
            return False, False, "AstrBot context 不可用。"
        try:
            registered = getattr(context, "get_registered_star", None)
            if callable(registered) and registered(PLUGIN_NAME) is None:
                return False, False, "AstrBot 中没有找到已注册的本插件，未执行重载。"
        except Exception:
            pass

        public_reload = getattr(context, "reload_star", None)
        manager = getattr(context, "_star_manager", None)
        private_reload = getattr(manager, "reload", None)
        for reloader in (public_reload, private_reload):
            if not callable(reloader):
                continue
            try:
                result = reloader(PLUGIN_NAME)
                if inspect.isawaitable(result):
                    result = await result
                ok, error = _reload_result(result)
                if not ok:
                    logger.warning("[world-journey] Web 配置中心保存后重载未成功：%s", error or "未知错误")
                    return True, False, error or "重载返回失败"
                return True, True, ""
            except Exception as exc:
                logger.error("[world-journey] Web 配置中心保存后重载失败：%s", exc)
                return True, False, str(exc)
        return False, False, "当前 AstrBot 不支持从插件内重载，请到插件页手动重载。"

    async def upload_config_file(self, field_key: str) -> Any:
        request, json_response, error_response = _web_api()
        try:
            schema = self._schema()
            visible = dict(_visible_items(schema))
            spec = visible.get(field_key)
            if not isinstance(spec, Mapping) or _field_type(spec) != "file":
                return error_response("该配置项不支持上传文件。", status_code=400)
            files = await request.files()
            upload = files.get("file") if hasattr(files, "get") else None
            if upload is None:
                return error_response("没有收到上传文件。", status_code=400)
            original = str(getattr(upload, "filename", "") or "")
            try:
                ext = upload_extension(original, spec)
            except ConfigValidationError as exc:
                return error_response(str(exc), status_code=400)
            content_length = getattr(upload, "content_length", None)
            if isinstance(content_length, int) and content_length > MAX_UPLOAD_BYTES:
                return error_response("文件超过 10 MiB 上限。", status_code=413)

            filename = upload_filename(ext)
            data_dir = Path(getattr(self.plugin, "data_dir"))
            target_dir = data_dir / "files" / field_key
            target_dir.mkdir(parents=True, exist_ok=True)
            temp = target_dir / f".upload-{uuid.uuid4().hex}.tmp"
            target = target_dir / filename
            try:
                save = getattr(upload, "save", None)
                if not callable(save):
                    raise RuntimeError("当前 AstrBot 的上传对象不支持保存到磁盘")
                try:
                    parameters = inspect.signature(save).parameters
                    accepts_limit = "max_bytes" in parameters or any(
                        item.kind == inspect.Parameter.VAR_KEYWORD
                        for item in parameters.values()
                    )
                except (TypeError, ValueError):
                    accepts_limit = False
                if accepts_limit:
                    await save(temp, max_bytes=MAX_UPLOAD_BYTES)
                else:
                    await save(temp)
                if temp.stat().st_size > MAX_UPLOAD_BYTES:
                    raise ValueError("文件超过 10 MiB 上限")
                with temp.open("rb") as handle:
                    header = handle.read(16)
                if not looks_like_image(ext, header):
                    raise ValueError("文件内容不是有效的图片")
                os.replace(temp, target)
            except Exception as exc:
                try:
                    temp.unlink(missing_ok=True)
                except OSError:
                    pass
                logger.warning(
                    "[world-journey] 配置中心参考图上传失败（字段 %s）：%s",
                    field_key,
                    exc,
                )
                return error_response(f"上传失败：{exc}", status_code=400)

            relative = f"files/{field_key}/{filename}"
            logger.info(
                "[world-journey] 配置中心参考图已上传：字段 %s，文件 %s",
                field_key,
                filename,
            )
            return json_response(
                {"field": field_key, "path": relative, "name": original[:200]}
            )
        except Exception as exc:
            logger.warning("[world-journey] 配置中心上传处理异常：%s", exc)
            return error_response(f"上传失败：{exc}", status_code=500)


def _meta_value(source: Any, name: str) -> Any:
    if isinstance(source, Mapping):
        return source.get(name)
    return getattr(source, name, None)


def register_web_routes(plugin: Any) -> bool:
    """AstrBot 支持 register_web_api 时注册三个接口；否则返回 False 由调用方静默跳过。"""
    context = getattr(plugin, "context", None)
    register = getattr(context, "register_web_api", None)
    if not callable(register):
        return False
    handlers = ConfigWebHandlers(plugin)
    register(
        f"/{PLUGIN_NAME}/config",
        handlers.get_config,
        ["GET"],
        "World Journey config center: read config",
    )
    register(
        f"/{PLUGIN_NAME}/config/save",
        handlers.save_config,
        ["POST"],
        "World Journey config center: save config",
    )
    register(
        f"/{PLUGIN_NAME}/upstream-auto/status",
        handlers.get_upstream_auto_status,
        ["GET"],
        "World Journey config center: automatic upstream update status",
    )
    register(
        f"/{PLUGIN_NAME}/config/files/<field_key>",
        handlers.upload_config_file,
        ["POST"],
        "World Journey config center: upload a reference image",
    )
    return True
