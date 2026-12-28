"""AstrBot 插件配置 → 引擎配置。

上游新增字段时，优先走 `extra_config`（一段 JSON 文本）覆盖；不需要改这里。
注意 `extra_config` 会原样覆盖引擎字段，属于「用户显式填什么就生效什么」的兜底口，
所以只记键名不记值（值里可能有 URL/密钥），文档里也提示了谨慎使用。
secrets（高德/生图 key）只写文件，不打印。
"""
from __future__ import annotations

import json
import os
import re
from pathlib import Path
from typing import Any

FIELD_MAP: dict[str, str] = {
    "home_city": "homeCity",
    "speed": "speed",
    "beat_gap": "beatGap",
    "rest_days": "restDays",
    # 2.22.0 起发车方式改由三档 departMode 决定；旧的 ask_before_depart
    # 由 _migrate_depart_mode() 折算成新键，不再直接映射给上游（直接映射时
    # 上游默认的 departMode=pet_decide 会盖住旧开关，用户的设置会静默失效）。
    "depart_mode": "departMode",
    "return_home_mode": "returnHomeMode",
    # 0.8.6 起上游把「一次最多在外」从月改成周（maxTripMonths → maxTripWeeks）。
    # 旧键由 _migrate_max_trip() 换算，不再直接映射 —— 映射了上游也不认，
    # 用户的设置会静默失效（这正是改名最容易漏的那类破坏）。
    "max_trip_weeks": "maxTripWeeks",
    "with_user": "withUser",
    "money_enabled": "moneyEnabled",
    "budget": "budget",
    "willingness_enabled": "willingnessEnabled",
    "will_stay_floor": "willStayFloor",
    "will_short": "willShort",
    "will_long": "willLong",
    "will_far": "willFar",
    "has_license": "hasLicense",
    "meet_url": "meetUrl",
    "hub_url": "hubUrl",
    "memory_dir": "memoryDir",
    # 1.1.0「车费桥」的三个开关**已从面板去掉**（AstrBot 场景没有写 `ride-pending/` 的邻居扩展）。
    # 上游那三个默认是 true，所以不能「不映射就完事」—— 那样她会因为读到一份陈旧的桥文件，
    # 在日记里写上一段谁都没叫过的车。引擎侧固定 False，见 _force_panel_dropped_defaults()。
    "amap_key": "amapKey",
    "image_api": "imageApi",
    "image_background_style": "imageBackgroundStyle",
    "image_character_style": "imageCharacterStyle",
    "image_key": "imageKey",
    # 0.6–0.8 的上游出图链路：协议选择、ComfyUI 工作流、负向提示词、超时、人物、尺寸、水印、目录。
    "image_protocol": "imageProtocol",
    # 「接口形状」也固定 auto、面板项已去掉：地址/模型名足够认得出该用哪种写法
    # （实测中转站上按模型名认的都对）。真要钉死某种方言，走 extra_config 的 imageShape。
    # 旧的 selfie_mode / selfie_edit_json / selfie_image_field / selfie_native_url **不再映射**：
    # 它们在 TS 里的优先级高于模型名猜测，留着只会让 auto 失效；main.py 的迁移会把它们清掉。
    # 1.7.1 云端服务商预设（doubao/openai 一次填三样）已从面板去掉：地址、模型、尺寸一律自己填。
    # 上游 `imagePreset` 的默认本来就是 custom，不映射即等于 custom，不需要额外兜底。
    # 1.6.x 极简提示词：大模型认得这地方时砍掉城市锚点长句。填了反而画歪的人靠这个救。
    "image_minimal": "imageMinimal",
    "image_enabled": "imageEnabled",
    "offline_backfill_photo": "offlineBackfillPhoto",
    "image_workflow": "imageWorkflow",
    "image_prompt_node": "imagePromptNode",
    "comfy_negative": "comfyNegative",
    "comfy_negative_node": "comfyNegativeNode",
    "image_timeout_sec": "imageTimeoutSec",
    "image_cast": "imageCast",
    "image_size": "imageSize",
    "image_watermark": "imageWatermark",
    # 请求字段兼容：面板上是一个 image_compat（none/no_size/no_format/both），
    # 引擎侧仍是两个 bool —— 展开在下面 _migrate_image_compat() 里做，TS 侧不用改。
    "image_compat": "imageCompat",
    # 旧的两个开关：面板已经没有了，映射留着只为兼容还没迁移的配置。
    "image_no_response_format": "imageNoResponseFormat",
    "image_no_size": "imageNoSize",
    "photo_dir": "photoDir",
    # 退役模板只留在隐藏面板字段中保存旧值，不传给引擎。
    # image_model 是列表，单靠 FIELD_MAP 传不过去；在下面统一拆成 imageModels/imageModel。
    "selfie_enabled": "selfieEnabled",
    "selfie_reference": "selfieReference",
    "selfie_reference_path": "selfieReferencePath",
    "partner_reference": "partnerReference",
    "partner_reference_collage": "partnerReferenceCollage",
    "selfie_subject": "selfieSubject",
    "selfie_api": "selfieApi",
    "selfie_key": "selfieKey",
    "selfie_model": "selfieModel",
    # 「接口形状」合并掉的旧四键（selfie_mode / selfie_edit_json / selfie_native_url /
    # selfie_image_field）**不再映射**：它们在 TS 里优先级高于模型名猜测，映射着就等于
    # 让固定 auto 失效。main.py 的迁移会把它们从配置里清掉；要覆盖就写 extra_config。
    "selfie_size": "selfieSize",
    # 2.15.17–2.23.0 新增的旅程节奏、作息与更新播报开关。
    "spot_scheduling_mode": "spotSchedulingMode",
    "weekday_spot_mode": "weekdaySpotMode",
    "wait_mode": "waitMode",
    "wait_day_min_minutes": "waitDayMinMinutes",
    "wake_hour": "wakeHour",
    "sleep_hour": "sleepHour",
    "breakfast_hour": "breakfastHour",
    "lunch_hour": "lunchHour",
    "dinner_hour": "dinnerHour",
    "update_notice_enabled": "updateNoticeEnabled",
}

# 面板去掉的项 → 引擎侧必须固定成的值。不列在这里的（image_preset、image_shape）
# 上游默认就是我们要的那一个，不映射即可。
PANEL_DROPPED_ENGINE_DEFAULTS: dict[str, Any] = {
    # 车费桥：上游默认 true，AstrBot 没有配套打车扩展 → 固定关。
    "bridgeSpend": False,
    "bridgeDiary": False,
    "bridgeLive": False,
    # 生图提示词中心需要外部发布包与上游面板，AstrBot 不接；保持内置提示词。
    # extra_config 在下面最后合并，仍保留用户显式覆盖的口子。
    "imagePromptSource": "builtin",
}

VALID_DEPART_MODES = ("pet_decide", "ask_user", "auto")

# 未填写 Hub 总服地址时的默认公共总服；显式留空保持为空（例如改用自建 meet_url）。
DEFAULT_HUB_URL = "https://hub.cooppetsjourney.top"

# 新版 schema 的默认周数（≈ 旧「6 个月」）。迁移只在用户没动过新键时生效。
MAX_TRIP_WEEKS_DEFAULT = 26
_MONTHS_TO_WEEKS = 4.345

# 参考图超过这个大小就压一份再交给 sidecar。
# 3 MB 的 PNG base64 后约 3.85 MB，上游会直接 502，或者干脆把图丢掉只按文字画。
# 「请求字段兼容」这一个面板值展开成引擎侧的两个开关：(不发 size, 不发 response_format)。
COMPAT_FLAGS: dict[str, tuple[bool, bool]] = {
    "none": (False, False),
    "no_size": (True, False),
    "no_format": (False, True),
    "both": (True, True),
}

MAX_REFERENCE_BYTES = 600_000
MAX_REFERENCE_SIDE = 1024
REFERENCE_JPEG_QUALITY = 82

# 千问系原生方言（万相 / Qwen-Image）的参考图上限要**严得多**：
# 官方 API 本身允许到 10 MB 的 data URL，但 Token Plan 那层网关会把偏大的 data URL
# **先转存成它自己的 OSS 文件**，而转存出来的链接把路径里的 "/" 转义成了 "%2F"，
# 上游于是报 `Cannot determine file type for http://…%2Fdata-uri%2F….jpg`。
# 也就是说这是**网关的转存 bug，不是千问的要求**。实测：448px / 20 KB 正常出图；
# 同一张图压成 1024px / 98 KB 必挂 —— 差别只在大小。
# 更稳的做法是别用 data URL：【自拍】参考图路径 (`selfie_reference_path`) 填一个
# **公开可访问的 http(s) URL**（这里对 URL 不压缩，原样交给接口）。
WAN_REFERENCE_BYTES = 32_000
WAN_REFERENCE_SIDE = 512
WAN_REFERENCE_QUALITY = 72

# 与 TS 壳 `adapter/selfie.ts` 的 WAN_MODEL_PATTERN **逐字一致**（测试守着）。
# 判据分家的后果是「TS 按 wan 方言发、Python 按 openai 那档压图」，两边各自都对、合起来必挂。
WAN_MODEL_PATTERN = r"^(?:(wan\d|wanx|wan-)[\w.-]*image|qwen[-_.]?image)"
WAN_MODEL = re.compile(WAN_MODEL_PATTERN, re.IGNORECASE)

PLUGIN_DIR = Path(__file__).resolve().parent


def build_engine_config(
    config: dict[str, Any],
    base_dir: Path | None = None,
    log: Any = None,
) -> dict[str, Any]:
    """返回写入 `engine-config.json` 的完整对象。`log` 只用来提示 extra_config 覆盖了哪些键。"""
    engine: dict[str, Any] = {}
    for plugin_key, engine_key in FIELD_MAP.items():
        if plugin_key in config and config[plugin_key] is not None:
            engine[engine_key] = config[plugin_key]

    # 老配置缺这个键时也按新默认接入公共 Hub；显式留空则尊重为不接入。
    engine.setdefault("hubUrl", DEFAULT_HUB_URL)
    # 上游默认 spotSchedulingMode=free；AstrBot 的默认是 auto（按城市景点库自动排满）。
    # 老配置里没有这一格或为空时，必须显式写 auto，否则会落到上游默认的 free。
    if not str(engine.get("spotSchedulingMode") or "").strip():
        engine["spotSchedulingMode"] = "auto"

    _migrate_max_trip(config, engine, log)
    _migrate_image_compat(config, engine, log)
    _migrate_depart_mode(config, engine, log)
    # 面板去掉的项在引擎侧固定住（extra_config 之后仍可覆盖，见下面）。
    for key, value in PANEL_DROPPED_ENGINE_DEFAULTS.items():
        engine.setdefault(key, value)

    extra = config.get("extra_config") or ""
    if isinstance(extra, dict):
        extra_obj: Any = extra
    else:
        text = str(extra).strip()
        extra_obj = {}
        if text:
            try:
                extra_obj = json.loads(text)
            except json.JSONDecodeError as exc:
                raise ValueError(
                    f"extra_config 不是合法 JSON（{exc.msg}，位置 {exc.pos}）；"
                    '只能填 JSON 对象，例如 {"someNewField": 123}'
                ) from exc
    if extra_obj:
        if not isinstance(extra_obj, dict):
            raise ValueError("extra_config 必须是 JSON 对象")
        # 只记键名：值里可能是 URL 或密钥，不写日志。
        if callable(getattr(log, "warning", None)):
            log.warning(
                "[world-journey] extra_config 覆盖了引擎字段：%s；请确认这些字段的含义",
                "、".join(sorted(str(key) for key in extra_obj)),
            )
        engine.update(extra_obj)

    # 上游 2.22.0 仍单独用 askBeforeDepart 管「接邀约前先问用户」：旧的点头
    # 用户应继续收到卡片；但打开自动结伴时由 LLM 决定后就直接应约，不能再被旧
    # 标志卡住。到这里 extra_config 已合并，显式覆盖值优先，没覆盖时才推导。
    engine.setdefault(
        "askBeforeDepart",
        str(engine.get("departMode") or "pet_decide") == "ask_user"
        and not _as_bool(config.get("auto_accept_invites", True)),
    )

    # 云端由 sidecar 分别约束背景和人物；上游不能再加全画面风格前缀。
    for key, default in (("imageBackgroundStyle", "真实摄影"), ("imageCharacterStyle", "动漫画风")):
        engine[key] = str(engine.get(key) or "").strip() or default
    engine["imageStyle"] = (
        engine["imageBackgroundStyle"]
        if str(engine.get("imageProtocol") or "").strip().lower() == "comfyui"
        else "none"
    )

    # 上游的拍照门槛看 imageApi；只配了 selfieApi 时也让它过闸。
    if not str(engine.get("imageApi") or "").strip() and str(engine.get("selfieApi") or "").strip():
        engine["imageApi"] = engine["selfieApi"]
    if not str(engine.get("imageKey") or "").strip() and str(engine.get("selfieKey") or "").strip():
        engine["imageKey"] = engine["selfieKey"]
    # 生图模型名是**列表**（按顺序降级）。上游 raw 只认一个字符串，所以拆成两份：
    # - imageModels：给套壳的 fetch 代理按顺序重试；
    # - imageModel：只放第一个，作为上游请求的起点。
    # extra_config 里显式写了 imageModel/imageModels 时优先（保持原来的覆盖语义）。
    image_models = _model_list(engine.get("imageModels"))
    if not image_models:
        image_models = _model_list(engine.get("imageModel"))
    if not image_models:
        image_models = _model_list(config.get("image_model"))
    if not image_models:
        image_models = _model_list(engine.get("selfieModel"))
    engine["imageModels"] = image_models
    engine["imageModel"] = image_models[0] if image_models else ""

    # AstrBot 的 file 类型给的是插件根相对路径（files/<字段>/<文件>）；
    # sidecar 在插件根下运行，但显式转绝对路径更稳。
    # 放在模型名之后：参考图压到多小，取决于这次要走哪种方言（见 _reference_cap）。
    engine.setdefault("partnerReferenceCollage", True)
    reference_base = base_dir or PLUGIN_DIR
    # 默认压；只有用户显式关掉才不压（旧配置里没有这个键 → 当作压）。
    shrink = config.get("selfie_reference_shrink", True) is not False
    cap = _reference_cap(image_models + _model_list(engine.get("selfieModel")))
    if "partnerReference" in engine:
        engine["partnerReference"] = _resolve_references(
            engine["partnerReference"], reference_base, log, shrink, cap, cache_key="partner_reference",
        )
    if "selfieReference" in engine or "selfieReferencePath" in engine:
        refs = engine.get("selfieReference")
        items = refs if isinstance(refs, list) else [refs] if isinstance(refs, str) else []
        manual = engine.pop("selfieReferencePath", "")
        if isinstance(manual, str) and manual.strip():
            items.append(manual.strip())
        engine["selfieReference"] = _resolve_references(items, reference_base, log, shrink, cap)

    return {
        "engine": engine,
        "wrapper": {"offline": bool(config.get("offline", False))},
    }


def write_engine_config(path: Path, config: dict[str, Any], log: Any = None) -> None:
    """原子写；sidecar 自己按 mtime 热重载。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    # AstrBot 的 file 类型把上传文件放在插件数据目录（与 engine-config.json 同级）；
    # 所以这里用 path.parent 作为相对路径基准。
    payload = build_engine_config(config, path.parent, log)
    tmp = path.with_name(f"{path.name}.tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def _migrate_max_trip(config: dict[str, Any], engine: dict[str, Any], log: Any = None) -> None:
    """旧「一次最多在外几个月」→「几周」换算（0.8.6 上游改名 + 换单位）。

    判据：旧键有值、且新键还停在默认 26 周（用户没显式动过），才按 1 月 ≈ 4.345 周换算。
    旧值 6（旧默认）换算后正好 26，等价于不动；用户填过 12 的会变成 52，不会静默失效。
    新键只要被填成非默认值就优先 —— 尊重用户当下的选择。
    """
    months = config.get("max_trip_months")
    if months is None:
        return
    weeks = config.get("max_trip_weeks")
    if weeks is not None and weeks != MAX_TRIP_WEEKS_DEFAULT:
        return
    try:
        months_val = float(months)
    except (TypeError, ValueError):
        return
    if months_val <= 0:
        return
    converted = max(1, min(52, round(months_val * _MONTHS_TO_WEEKS)))
    engine["maxTripWeeks"] = converted
    if callable(getattr(log, "info", None)):
        log.info(
            "[world-journey] 「一次最多在外」已从按月改成按周：旧设置 %s 个月 → %s 周；"
            "以后请直接配 max_trip_weeks。",
            months, converted,
        )


def _as_bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        return value.strip().lower() in ("1", "true", "yes", "on")
    return bool(value)


def _migrate_depart_mode(config: dict[str, Any], engine: dict[str, Any], log: Any = None) -> str:
    """旧 ask_before_depart → 新 departMode（单 41 / 上游 2.22.0）。

    上游默认的 departMode 永远存在，不能只靠「没传新键」判旧配置：
    旧开关 true 且新值仍停在默认 pet_decide 时，也视为还没迁移。main.py 的
    _normalize_depart_mode() 会先写回新键并清旧键，这里再兜一层（测试和直接
    调用 build_engine_config 的老配置也能正确折算）。
    """
    raw = str(config.get("depart_mode") or "").strip()
    legacy = config.get("ask_before_depart") is True
    if raw in VALID_DEPART_MODES:
        mode = raw
    elif raw:
        if callable(getattr(log, "warning", None)):
            log.warning("[world-journey] 不认识的发车模式 %s，已按 pet_decide 处理。", raw)
        mode = "pet_decide"
    else:
        mode = "pet_decide"
    if legacy and mode == "pet_decide":
        mode = "ask_user"
        if callable(getattr(log, "info", None)):
            log.info(
                "[world-journey] 旧「出门等你点头」已迁到「发车模式=出发前先问我」；"
                "想恢复旧的自动发车请在插件设置里选 auto。"
            )
    engine["departMode"] = mode
    return mode


def _migrate_image_compat(config: dict[str, Any], engine: dict[str, Any], log: Any = None) -> None:
    """面板上的一个 `image_compat` 展开成引擎的两个 bool。

    判据很简单：**面板里有这个键就以它为准**（包括 `none`，意思是「两个字段都照常发」）；
    完全没有这个键（老配置还没被 main.py 迁移过）时，不动 FIELD_MAP 折进来的旧 bool，
    保持用户原来的行为 —— 合并选项不该让谁的设置静默失效。

    认不出的值按没填处理并 warn 一句：这字段是拿来「按报错只关一个」的，
    猜错方向比不猜更气人。
    """
    if "image_compat" not in config or config["image_compat"] is None:
        return
    value = str(config["image_compat"]).strip().lower()
    if value not in COMPAT_FLAGS:
        if callable(getattr(log, "warning", None)):
            log.warning(
                "[world-journey] 「生图·请求字段兼容」的值 %s 认不出来，按 none 处理（两个字段都照常发）。",
                value or "（空）",
            )
        return
    drop_size, drop_format = COMPAT_FLAGS[value]
    engine["imageNoSize"] = drop_size
    engine["imageNoResponseFormat"] = drop_format


def _reference_cap(models: list[str]) -> tuple[int, int, int]:
    """按这次可能走的方言选参考图上限：`(字节, 最长边, JPEG 质量)`。

    降级链里**只要有一个** wan 方言模型就取严的那档：宁可给所有模型都发一张小图，
    也不要出现「第一档就 400、白烧一次请求」——那档的失败是确定性的，而小图对其他方言
    只是画质略降（实测 448px 出图的人物一致性没差别）。
    """
    for model in models:
        if WAN_MODEL.search(str(model or "").strip()):
            return WAN_REFERENCE_BYTES, WAN_REFERENCE_SIDE, WAN_REFERENCE_QUALITY
    return MAX_REFERENCE_BYTES, MAX_REFERENCE_SIDE, REFERENCE_JPEG_QUALITY


def _resolve_references(
    value: Any,
    base_dir: Path,
    log: Any = None,
    shrink: bool = True,
    cap: tuple[int, int, int] = (MAX_REFERENCE_BYTES, MAX_REFERENCE_SIDE, REFERENCE_JPEG_QUALITY),
    *,
    cache_key: str = "selfie_reference",
) -> list[str]:
    items = value if isinstance(value, list) else [value] if isinstance(value, str) else []
    out: list[str] = []
    for item in items:
        if not isinstance(item, str) or not item.strip():
            continue
        text = item.strip()
        if text.startswith(("http://", "https://", "data:")):
            out.append(text)
        else:
            path = Path(text)
            if not path.is_absolute():
                path = (base_dir / path).resolve()
            out.append(_shrink_reference(path, base_dir, log, shrink, cap, cache_key=cache_key))
    return out


def _shrink_ladder(side: int, quality: int) -> list[tuple[int, int]]:
    """这一档的候选 `(最长边, JPEG 质量)`，从默认值往下退。

    只压一次是不够的：细节极多的照片（人群、树叶、噪点）在 512/q72 也能超 32 KB，
    于是「压过了」但实际仍卡在上限外 —— 而 wan 方言的失败是确定性的（网关转存 → 上游认不出类型）。
    最后一档实在还超就用它，并留一行警告：宁可小一点，也不要静默发一张超限的图。
    """
    steps: list[tuple[int, int]] = [(side, quality)]
    for q in (max(45, quality - 15), max(45, quality - 27)):
        if (side, q) not in steps:
            steps.append((side, q))
    steps.append((max(320, side * 3 // 4), max(45, quality - 27)))
    steps.append((max(320, side // 2), 45))
    return steps


def _shrink_reference(
    path: Path,
    base_dir: Path,
    log: Any = None,
    shrink: bool = True,
    cap: tuple[int, int, int] = (MAX_REFERENCE_BYTES, MAX_REFERENCE_SIDE, REFERENCE_JPEG_QUALITY),
    *,
    cache_key: str = "selfie_reference",
) -> str:
    """过大的参考图压一份再交给 sidecar（可用 `selfie_reference_shrink` 关掉）。

    请求体太大时上游的表现是 502，或者「收下了但不用」——画面里的人物和参考图毫无关系。
    默认压到 600 KB 以内、最长边 1024，实际出图效果没差别，请求体却能小一个数量级；
    千问系原生方言另取 32 KB / 512 那档（见 `WAN_REFERENCE_BYTES` 上方注释）。
    压缩失败（没装 Pillow、文件坏了）就原样返回，不让配置写不出来。
    """
    cap_bytes, cap_side, cap_quality = cap
    try:
        size = path.stat().st_size
    except OSError:
        return str(path)
    if not shrink or size <= cap_bytes:
        return str(path)
    try:
        from PIL import Image  # type: ignore
    except Exception:
        return str(path)
    # WebUI 会递归列出 files/<字段>/；同行者缓存不放进用户上传文件的目录。
    cache = (
        base_dir / "files" / "selfie_reference" / "_cache"
        if cache_key == "selfie_reference" else base_dir / "reference-cache" / cache_key
    )
    stamp = int(path.stat().st_mtime)
    last: Path | None = None
    try:
        cache.mkdir(parents=True, exist_ok=True)
        for side, quality in _shrink_ladder(cap_side, cap_quality):
            # 档位写进文件名：换了上限或退到下一档，都不能复用上一档的缓存。
            target = cache / f"{path.stem}-{size}-{stamp}-{side}x{quality}.jpg"
            if not target.exists() or target.stat().st_size == 0:
                with Image.open(path) as im:
                    im = im.convert("RGB")
                    im.thumbnail((side, side), Image.LANCZOS)
                    im.save(target, "JPEG", quality=quality, optimize=True)
            last = target
            if target.stat().st_size <= cap_bytes:
                if callable(getattr(log, "info", None)):
                    log.info(
                        "[world-journey] 参考图偏大（%.1f MB），已压到 %.0f KB（最长边 %d，质量 %d）"
                        "再发给生图接口；原图没动：%s",
                        size / 1e6, target.stat().st_size / 1024, side, quality, target,
                    )
                return str(target)
        if callable(getattr(log, "warning", None)) and last is not None:
            log.warning(
                "[world-journey] 参考图退到最小一档仍有 %.0f KB（上限 %.0f KB），就这样发；"
                "上游可能认不出或丢掉：%s",
                last.stat().st_size / 1024, cap_bytes / 1024, last,
            )
        return str(last) if last is not None else str(path)
    except Exception as exc:
        if callable(getattr(log, "warning", None)):
            log.warning("[world-journey] 参考图压缩失败，仍用原图（可能被上游丢弃）：%s", exc)
        return str(path)


def _model_list(value: Any) -> list[str]:
    """模型名统一成数组：兼容老配置的单个字符串，去空白、丢空项、去重、保持顺序。"""
    if isinstance(value, str):
        # 从文档里整段粘过来的，换行/逗号/分号分隔都认。
        text = value.replace("，", ",").replace("；", ";").replace(";", ",")
        raw: list[Any] = [line for chunk in text.split(",") for line in chunk.splitlines()]
    elif isinstance(value, list):
        raw = value
    else:
        raw = []
    out: list[str] = []
    for item in raw:
        if not isinstance(item, str):
            continue
        model = item.strip()
        if model and model not in out:
            out.append(model)
    return out
