"""插件侧默认值（与 adapter/selfie.ts 的 DEFAULT_PROMPT / DEFAULT_SCENE_PROMPT 保持同步）。

两个模板分工，别混成一个：

- ``DEFAULT_IMAGE_PROMPT``：出镜的自拍模板。用于「生图必须含自拍」打开时的所有出图
  （相册照片、``/journey_photo``、主动汇报配图）。
- ``DEFAULT_SCENE_PROMPT``：空镜模板。自拍关着时用，末尾守住「画面里没有人物」。
- ``DEFAULT_GROK_PROMPT``：接口形状是 ``grok``（xAI）时替掉第一份的「编辑型」模板。

画风一律走 ``{style}``（= 配置里的「画面风格」），模板里**不再写死**照片质感 ——
以前写着「真实手机自拍质感」，用户填了「动漫画风」也只能在背景里冒半句，出图照样真人。
"""
from __future__ import annotations

DEFAULT_IMAGE_PROMPT = (
    "一张自拍照片：{subject}在画面里，手机前置镜头近距离自拍，脸和上半身清晰，眼睛看着镜头，表情自然。\n"
    "画风：{style}\n"
    "时间：{time}（{clock}）。\n"
    "背景：{scene}\n"
    "参考图是{subject}的长相参考：保持五官、脸型、发型、肤色、年龄和气质一致；"
    "不要换脸，不要变成陌生人，不要照搬参考图的背景和衣服；按上面的画风绘制，不要自行改成真人照片。\n"
    "画面里只有{subject}一个人，没有文字、水印、边框。"
)

DEFAULT_SCENE_PROMPT = (
    "画风：{style}\n"
    "{scene}\n"
    "时间：{time}（{clock}）。\n"
    "画面里没有人物，没有文字，没有水印，没有边框。"
)

#: 接口形状 = ``grok``（xAI Grok）且用户两个模板都没填（或正好等于内置默认）时用的默认模板。
#:
#: 和 ``DEFAULT_IMAGE_PROMPT`` 的分工不是「换个说法」，而是**换一种提示词形状**：
#: xAI 官方 Image Prompting Guide 要求编辑请求「先说要改什么，再一句话锁定主体/机位/道具」，
#: 并且明确说长 avoid 列表容易被忽略、还把 prompt 花在模型本来不会画的东西上。
#: 通用模板里「不要换脸，不要变成陌生人，没有文字、水印、边框」那一串正是它建议避免的写法。
#: 必须与 ``adapter/selfie.ts`` 的 ``DEFAULT_GROK_PROMPT`` 逐字一致（test/selfie.test.ts 守）。
DEFAULT_GROK_PROMPT = (
    "把{subject}放进这个场景：{scene}。改成手机前置镜头的近距离自拍，脸和上半身清晰，眼睛看着镜头，表情自然。\n"
    "保持参考图中{subject}的五官、脸型、发型、肤色、年龄和气质完全一致，是同一个人；"
    "只重画背景和姿态，不要沿用参考图里的衣服与场景。\n"
    "画风：{style}\n"
    "时间：{time}（当地 {clock}），光线按这个时段来。\n"
    "画面里只有{subject}一个人。"
)

# 旧名字：老代码和历史测试还在用，指向同一份自拍模板。
DEFAULT_SELFIE_PROMPT = DEFAULT_IMAGE_PROMPT

#: 所有「我们自己写进配置字段的默认值」。判断「用户到底填没填过自己的模板」就认这份表 ——
#: 面板默认值和历次迁移都曾把通用模板**落进** `image_prompt_template`，字段几乎永远非空，
#: 光看「非空」就会把我们的默认当成用户的内容（`adapter/selfie.ts` 的 `isBuiltInTemplate`
#: 是运行期的同一套判据，两边必须一致）。
BUILT_IN_PROMPTS = (
    DEFAULT_IMAGE_PROMPT,
    DEFAULT_SCENE_PROMPT,
    DEFAULT_GROK_PROMPT,
)


def is_builtin_prompt(value: object) -> bool:
    """空串，或正好等于某份内置默认 —— 都算「用户没写过自己的模板」。"""
    text = str(value or "").strip()
    if not text:
        return True
    return any(text == one.strip() for one in (*BUILT_IN_PROMPTS, LEGACY_SELFIE_PROMPT))

# 升级前的旧默认模板。识别「用户其实没改过」时要用它，才能安全地把配置迁到新字段。
LEGACY_SELFIE_PROMPT = (
    "一张自拍照片：{subject}在画面里，手机前置镜头近距离自拍，脸和上半身清晰，眼睛看着镜头，表情自然。\n"
    "时间：{time}（{clock}）。\n"
    "背景：{scene}\n"
    "参考图是{subject}的长相参考：保持五官、脸型、发型、肤色、年龄和气质一致；"
    "不要换脸，不要变成陌生人，不要照搬参考图的背景和衣服。\n"
    "真实手机自拍质感，自然光，轻微手持感；画面里只有{subject}一个人，没有文字、水印、边框。"
)
