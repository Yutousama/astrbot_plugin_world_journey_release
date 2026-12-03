"""本地双人参考拼图：读取 stdin JSON，仅在成功时向 stdout 写出 JPEG。"""
from __future__ import annotations

import base64
import io
import json
import sys
import warnings

from PIL import Image, ImageOps

# 控制本地解码/编码的资源开销；请求限制可以比这些硬上限更严格。
_MAX_INPUT_BYTES = 20 * 1024 * 1024  # 每张解码前的图片文件
_MAX_IMAGE_PIXELS = 32_000_000
_MAX_OUTPUT_SIDE = 2048
_MAX_OUTPUT_BYTES = 4 * 1024 * 1024
_MAX_BASE64_CHARS = 4 * ((_MAX_INPUT_BYTES + 2) // 3)
_MAX_JSON_BYTES = 2 * _MAX_BASE64_CHARS + 1024
_QUALITIES = (88, 76, 64, 50, 35)
_BACKGROUND = (255, 255, 255)


def _load_panel(encoded: str, width: int, height: int) -> Image.Image:
    if not isinstance(encoded, str) or not encoded or len(encoded) > _MAX_BASE64_CHARS:
        raise ValueError("invalid reference encoding or size")
    raw = base64.b64decode(encoded, validate=True)
    if len(raw) > _MAX_INPUT_BYTES:
        raise ValueError("reference file is too large")
    with warnings.catch_warnings():
        warnings.simplefilter("error", Image.DecompressionBombWarning)
        with Image.open(io.BytesIO(raw), formats=("PNG", "JPEG", "WEBP", "GIF")) as source:
            if source.width * source.height > _MAX_IMAGE_PIXELS:
                raise ValueError("reference has too many pixels")
            with ImageOps.exif_transpose(source) as oriented:
                # 先转 RGB/RGBA，避免对调色板图缩放时使用最近邻。
                has_alpha = "A" in oriented.getbands() or "transparency" in oriented.info
                with oriented.convert("RGBA" if has_alpha else "RGB") as panel:
                    panel.thumbnail((width, height), Image.Resampling.LANCZOS)
                    result = Image.new("RGB", panel.size, _BACKGROUND)
                    if has_alpha:
                        result.paste(panel, mask=panel.getchannel("A"))
                    else:
                        result.paste(panel)
                    return result


def make_collage(images: list[str], max_side: int, max_bytes: int) -> bytes:
    """按原比例上下排列两张图；无法满足尺寸或体积上限时失败。"""
    if not isinstance(images, list) or len(images) != 2:
        raise ValueError("exactly two references are required")
    if type(max_side) is not int or max_side < 2:
        raise ValueError("maxSide must be an integer of at least 2")
    if type(max_bytes) is not int or max_bytes < 1:
        raise ValueError("maxBytes must be a positive integer")
    side = min(max_side, _MAX_OUTPUT_SIDE)
    byte_limit = min(max_bytes, _MAX_OUTPUT_BYTES)

    with (
        _load_panel(images[0], side, side // 2) as upper,
        _load_panel(images[1], side, side - side // 2) as lower,
    ):
        # 等比缩小每个面板，并确保极小的 JPEG 中仍然有上下两块。
        width, height = max(upper.width, lower.width), upper.height + lower.height
        longest = max(width, height)
        target = longest
        while True:
            upper_size = tuple(max(1, dim * target // longest) for dim in upper.size)
            lower_size = tuple(max(1, dim * target // longest) for dim in lower.size)
            canvas_width = max(upper_size[0], lower_size[0])
            with Image.new("RGB", (canvas_width, upper_size[1] + lower_size[1]), _BACKGROUND) as canvas:
                for panel, size, y in ((upper, upper_size, 0), (lower, lower_size, upper_size[1])):
                    with panel.resize(size, Image.Resampling.LANCZOS) as resized:
                        canvas.paste(resized, ((canvas_width - size[0]) // 2, y))
                for quality in _QUALITIES:
                    with io.BytesIO() as output:
                        canvas.save(output, "JPEG", quality=quality, optimize=True)
                        if output.tell() <= byte_limit:
                            return output.getvalue()
            if target == 1:
                break
            target = max(1, target * 3 // 4)
    raise ValueError("maxBytes is too small for a two-panel JPEG")


def main() -> int:
    try:
        data = sys.stdin.buffer.read(_MAX_JSON_BYTES + 1)
        if len(data) > _MAX_JSON_BYTES:
            raise ValueError("input exceeds the local size limit")
        payload = json.loads(data)
        if not isinstance(payload, dict):
            raise ValueError("expected an object")
        output = make_collage(payload.get("images"), payload.get("maxSide"), payload.get("maxBytes"))
    except (
        ValueError, TypeError, OSError, RecursionError,
        Image.DecompressionBombError, Image.DecompressionBombWarning,
    ):
        # 不打印输入原文、图像元数据或 Pillow 的详细异常。
        print("Invalid collage input or JPEG size limit", file=sys.stderr)
        return 1
    sys.stdout.buffer.write(output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
