"""AstrBot 插件配置 → 引擎配置。

上游新增字段时，优先走 `extra_config`（一段 JSON 文本）覆盖；不需要改这里。
注意 `extra_config` 会原样覆盖引擎字段，属于「用户显式填什么就生效什么」的兜底口，
所以只记键名不记值（值里可能有 URL/密钥），文档里也提示了谨慎使用。
secrets（高德/生图 key）只写文件，不打印。
"""
from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

FIELD_MAP: dict[str, str] = {
    "home_city": "homeCity",
    "speed": "speed",
    "beat_gap": "beatGap",
    "rest_days": "restDays",
    "ask_before_depart": "askBeforeDepart",
    # 0.8.6 起上游把「一次最多在外」从月改成周（maxTripMonths → maxTripWeeks）。
    # 旧键由 _migrate_max_trip() 换算，不再直接映射 —— 映射了上游也不认，
    # 用户的设置会静默失效（这正是改名最容易漏的那类破坏）。
    "max_trip_weeks": "maxTripWeeks",
    "with_user": "withUser",
    "money_enabled": "moneyEnabled",
    "budget": "budget",
    "has_license": "hasLicense",
    "meet_url": "meetUrl",
    "memory_dir": "memoryDir",
    # 1.1.0「车费桥」的三个开关**已从面板去掉**（AstrBot 场景没有写 `ride-pending/` 的邻居扩展）。
    # 上游那三个默认是 true，所以不能「不映射就完事」—— 那样她会因为读到一份陈旧的桥文件，
    # 在日记里写上一段谁都没叫过的车。引擎侧固定 False，见 _force_panel_dropped_defaults()。
    "amap_key": "amapKey",
    "image_api": "imageApi",
    "image_style": "imageStyle",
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
    # 生图提示词模板：面板上只剩「统一模板」+「空镜模板」两项（旧的 selfie_prompt 已合并）。
    # 「统一模板留空时回退旧 selfie_prompt」只在 adapter/bridge.ts 一处实现，这里不重复；
    # selfie_prompt 继续映射只为**没跑过迁移**的实例（迁移会把用户填的那份搬进统一模板）。
    "image_prompt_template": "imagePromptTemplate",
    "image_prompt_scene_template": "imagePromptSceneTemplate",
    "image_prompt_for_scene": "imagePromptForScene",
    # image_model 是列表，单靠 FIELD_MAP 传不过去；在下面统一拆成 imageModels/imageModel。
    "selfie_enabled": "selfieEnabled",
    "selfie_reference": "selfieReference",
    "selfie_reference_path": "selfieReferencePath",
    "selfie_subject": "selfieSubject",
    "selfie_prompt": "selfiePrompt",
    "selfie_api": "selfieApi",
    "selfie_key": "selfieKey",
    "selfie_model": "selfieModel",
    # 「接口形状」合并掉的旧四键（selfie_mode / selfie_edit_json / selfie_native_url /
    # selfie_image_field）**不再映射**：它们在 TS 里优先级高于模型名猜测，映射着就等于
    # 让固定 auto 失效。main.py 的迁移会把它们从配置里清掉；要覆盖就写 extra_config。
    "selfie_size": "selfieSize",
}

# 面板去掉的项 → 引擎侧必须固定成的值。不列在这里的（image_preset、image_shape）
# 上游默认就是我们要的那一个，不映射即可。
PANEL_DROPPED_ENGINE_DEFAULTS: dict[str, Any] = {
    # 车费桥：上游默认 true，AstrBot 没有配套打车扩展 → 固定关。
    "bridgeSpend": False,
    "bridgeDiary": False,
    "bridgeLive": False,
}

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

    _migrate_max_trip(config, engine, log)
    _migrate_image_compat(config, engine, log)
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

    # AstrBot 的 file 类型给的是插件根相对路径（files/<字段>/<文件>）；
    # sidecar 在插件根下运行，但显式转绝对路径更稳。
    if "selfieReference" in engine or "selfieReferencePath" in engine:
        refs = engine.get("selfieReference")
        items = refs if isinstance(refs, list) else [refs] if isinstance(refs, str) else []
        manual = engine.pop("selfieReferencePath", "")
        if isinstance(manual, str) and manual.strip():
            items.append(manual.strip())
        # 默认压；只有用户显式关掉才不压（旧配置里没有这个键 → 当作压）。
        shrink = config.get("selfie_reference_shrink", True) is not False
        engine["selfieReference"] = _resolve_references(items, base_dir or PLUGIN_DIR, log, shrink)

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


def _resolve_references(value: Any, base_dir: Path, log: Any = None, shrink: bool = True) -> list[str]:
    items = value if isinstance(value, list) else [value] if isinstance(value, str) else []
    out: list[str] = []
    for item in items:
        if not isinstance(item, str) or not item.strip():
            continue
        text = item.strip()
        if text.startswith(("http://", "https://", "data:")):
            out.append(text)
        elif Path(text).is_absolute():
            out.append(_shrink_reference(Path(text), base_dir, log, shrink))
        else:
            out.append(_shrink_reference((base_dir / text).resolve(), base_dir, log, shrink))
    return out


def _shrink_reference(path: Path, base_dir: Path, log: Any = None, shrink: bool = True) -> str:
    """过大的参考图压一份再交给 sidecar（可用 `selfie_reference_shrink` 关掉）。

    请求体太大时上游的表现是 502，或者「收下了但不用」——画面里的人物和参考图毫无关系。
    压到 600 KB 以内、最长边 1024，实际出图效果没差别，请求体却能小一个数量级。
    压缩失败（没装 Pillow、文件坏了）就原样返回，不让配置写不出来。
    """
    try:
        size = path.stat().st_size
    except OSError:
        return str(path)
    if not shrink or size <= MAX_REFERENCE_BYTES:
        return str(path)
    try:
        from PIL import Image  # type: ignore
    except Exception:
        return str(path)
    cache = base_dir / "files" / "selfie_reference" / "_cache"
    try:
        cache.mkdir(parents=True, exist_ok=True)
        stamp = int(path.stat().st_mtime)
        target = cache / f"{path.stem}-{size}-{stamp}.jpg"
        if not target.exists() or target.stat().st_size == 0:
            with Image.open(path) as im:
                im = im.convert("RGB")
                im.thumbnail((MAX_REFERENCE_SIDE, MAX_REFERENCE_SIDE), Image.LANCZOS)
                im.save(target, "JPEG", quality=REFERENCE_JPEG_QUALITY, optimize=True)
        if callable(getattr(log, "info", None)):
            log.info(
                "[world-journey] 参考图偏大（%.1f MB），已压到 %.0f KB 再发给生图接口；原图没动：%s",
                size / 1e6, target.stat().st_size / 1024, target,
            )
        return str(target)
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
