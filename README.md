# 大肥鱼环游世界 · AstrBot 插件

让她真的出门旅行：自己挑目的地和交通方式，路上耗真实时间；到了按当地时间吃饭、看日出、写日记。

- 发布仓库：<https://github.com/Yutousama/astrbot_plugin_world_journey_release>
- 开发仓库：<https://github.com/Yutousama/astrbot_plugin_world_journey>
- 插件作者：**yutou**
- 版本：**v1.0.9**
- 随包上游引擎：**`coopani-world-journey` 1.8.0**（实际版本以 `/journey_debug` 那行为准——
  跑过 `/journey_update` 之后本机可能比随包版本更新）

旅行引擎来自上游 [`coopani-world-journey`](https://www.npmjs.com/package/coopani-world-journey)
（原作者 Mr.Q，MIT），感谢原项目；本插件只做 AstrBot 接入，上游源码可在插件内从 npm 更新
（`/journey_update`），不需要重装插件。

本仓库根目录就是插件根目录，已经包含运行所需的 `engine/` 和 `raw/`，安装时不需要再构建。

## 安装

1. 需要 AstrBot **4.16+** 和 Node.js **22.7+**。Node 22.7–25.x 用自带的
   `--experimental-transform-types` 跑上游 TS；**Node 26+ 同样支持**——该版本移除了这个 flag，
   插件会自动改用随包发布的 `engine/amaro` 转换器。推荐 24 LTS。
2. AstrBot WebUI → 插件 → 从 GitHub 安装，填：

   ```text
   https://github.com/Yutousama/astrbot_plugin_world_journey_release
   ```

   或把整个仓库/目录复制到：

   ```text
   <AstrBot>/data/plugins/astrbot_plugin_world_journey/
   ```

3. AstrBot WebUI → 插件 → 重载。
4. 插件配置里确认：
   - `node_path`：留空自动找；找不到时填 `C:\Program Files\nodejs\node.exe` 或 Node 安装目录。
   - `home_city`：从哪儿出发（兰州/西安…）；留空按日记最近城市/兰州兜底。
   - `event_target`：主动消息发给谁（可选）。

## 图标

插件根目录的 `logo.png` 会被 AstrBot 自动识别，不需要在 `metadata.yaml` 里配置：

```text
astrbot_plugin_world_journey/
  logo.png      512x512 PNG，和 main.py 同级
  main.py
  metadata.yaml
```

必须是全小写 `logo.png`，不要用 `icon.png` 或 `logo.jpg`；打包 zip 时放在 zip 根目录，
重载插件后生效。当前图标为 512×512 PNG。

## 命令

| 命令 | 说明 |
|---|---|
| `/journey` `/旅行` `/她在哪` `/今日计划` `/行程` `/jy` | 她此刻在哪、今天剩下怎么过、今晚住哪、这一趟花了多少；末尾带日记天数和今天是否已写 |
| `/journey help` `/jy help` | 列出全部可用指令（别名 `/旅行 帮助` 等也可） |
| `/journey_depart` `/让她出发` `/jy depart` | 手动让她出发（默认需要管理员） |
| `/journey_yes` `/点头` `/jy yes` | 答应她正在等的那张卡片：出门 / 接邀约（默认需要管理员） |
| `/journey_no` `/摇头` `/jy no` | 这次先不（默认需要管理员） |
| `/journey_back` `/叫她回来` `/jy back` | 这一趟不等了，让她回家（默认需要管理员） |
| `/journey_photo [题材\|画面]` `/旅行照片` `/jy photo …` | 开始拍一张；出图后自动发，不阻塞命令。题材：`晚饭`（吃的）、`街景`、`星空`/`日出`、`节日`/`雪景`、`特写`/`车票`；不带参数拍脚下。**认不出题材时整句交给她自己写画面**（上游 1.0.9 的 `describe`，≤60 字）：`/journey_photo 路灯下蹲着一只猫，歪头看过来` |
| `/journey_note [all\|N]` `/旅行笔记` `/jy note …` | 读全部 / 最近 N 篇日记（默认 1），最新在前，并显示总篇数 |
| `/journey_diary [7\|2026-11\|2026-11-02]` `/jy diary …` | 读最近几天 / 某个月目录 / 某一天全文 |
| `/journey_stats` `/旅行统计` `/jy stats` | 走了多少天、去过多少城、日记在哪 |
| `/journey_draw 成都 一首歌` `/jy draw …` | 记下想去的地方 |
| `/journey_eat 火锅 [晚饭\|12:30]` `/去吃` `/jy eat …` | 特意去吃某一样：真改今天那一餐，并由上游去高德查**真店名**（查不到会明说，不编店名）。默认需要管理员 |
| `/journey_signpost 一句话` `/留路标` `/jy signpost …` | 在这座城留一句给以后来的人看（≤40 字、不带链接；需要配 `meet_url`）。默认需要管理员 |
| `/journey_mates` `/路上的人` `/jy mates` | 她记得的同行过的桌宠：走过几次、上次哪天、她写的那句印象 |
| `/journey_sync` `/jy sync` | 把她的钟拉回真实时间 |
| `/journey_debug` `/jy debug` | 诊断：上游版本、sidecar、她在池子里的名字、数据目录、最后 seq |
| `/journey_reset confirm` `/jy reset confirm` | 重置旅行：清空行程、事件、照片、日记和旅行记忆（管理员） |
| `/journey_update [latest\|0.5.25]` `/jy update …` | 从 npm 更新上游源码（管理员；失败自动回滚；更新日志默认不输出，由 `update_show_changelog` 控制） |

`/jy` 是通用简写：`/jy` 单独使用等同 `/journey`，`/jy <子命令> [参数]` 等同对应的
`/journey_<子命令>`（diary / note / stats / draw / depart / yes / no / back / photo / eat / signpost / mates / sync / debug / reset / update），
权限和参数行为与完整命令一致。

**「出门等你点头」（`ask_before_depart`）在聊天里的用法**：开了之后她不会自己走；她会发一条
`journey.ask` 事件问「能不能去××」（接别人的邀约也是这张卡片），事件末尾会带上回答方式。
发 `/journey_yes` 点头（她立刻动身 / 应约），`/journey_no` 这次先不。没有正在等批的事时，
这两个命令会明确告诉你「她现在没有在等你点头」，不会静默。

## 控制范围

`access_scope` 决定插件对谁开放：

| 值 | 行为 |
|---|---|
| `all`（默认） | 所有好友/群组都能用命令、工具和旅行提示词 |
| `target` | **只有** `event_target` 选中的个人/群组能用 |

`target` 模式会同时限制：

- 所有 `/journey*` 命令（包括管理员的重置/更新）；
- LLM 工具：非目标会话的 `req.func_tool` 里会移除 `journey_*`，模型看不到也调用不了；
- 旅行提示词注入；
- 主动消息（`event_target` 本身）。

注意：

- `target` 但 `event_target` 为空时，**所有会话都会被拒绝**。
- `target` 模式不再用 `last_umo` 兜底；主动消息只发 `event_target`。
- 管理员命令也受控制范围限制；如果把自己锁在外面，去 WebUI 改 `access_scope` 或 `event_target`。

## 重置旅行

```text
/journey_reset            # 只显示警告，不删
/journey_reset confirm    # 真正重置
```

会清空：

- `engine/` 里的位置、路线、时钟、事件、照片、`photos.json`、日记、caches；
- 同步盘 `memory_dir` 里的月文件日记、`travel-memory*.json`、`_bak/legacy/`；
- 事件游标（last_seq / event_log_id）。

会保留：

- 插件配置（`home_city`、倍速、API key、自拍参考图等）；
- `engine-config.json`；
- 最近会话 `last_umo`（主动消息还发同一个地方）。

重置只有管理员能执行，且必须带 `confirm`；`allow_reset=false` 可完全关闭。

## 生图提示词与自拍参考图

上游原本只拍空镜。开启 `selfie_enabled` 后，插件会在 sidecar 里套一层生图代理：

1. 拦截上游的 `POST /images/generations`；
2. 把「没有人物」的空镜提示词换成自拍提示词；
3. 用 WebUI 上传的 `selfie_reference` 作为参考图，走图生图；
4. 把结果包回上游认识的结果。

配置步骤：

1. `image_api` / `image_key` / `image_model` 先配好（用于兜底）。
2. 在 `selfie_reference` 上传一张正脸清晰的角色参考图（png/jpg/jpeg/webp）。
3. 打开 `selfie_enabled`。
4. 先发 `/journey_photo` 试一张；失败原因会直接回在命令里。

接口形状：决定发出去的请求长什么样。**面板上已经没有这一项，固定 `auto`** —— 按模型名认
（含 `grok`/`imagine`→`grok`，`gpt-image`/`dall-e`→`openai`），实测够准，没必要让人再选一次。
它合并掉了旧的 `selfie_mode`、`selfie_edit_json`、`selfie_image_field`、`selfie_native_url`
四项（那四项说的本来就是同一件事），升级时这四个旧键会被清空并写日志。

真要把形状钉死（比如某家中转站只认 JSON、模型名又认不出来），走 `extra_config`：
`{"imageShape": "relay"}`；参考图字段名同理 `{"selfieImageField": "image"}`，
万相原生端点 `{"selfieNativeUrl": "https://…"}`。下面这张表就是这几种取值的差异，
当参考手册看，不是面板上的下拉。

**这一节的表就是全部细节**：六个取值各打哪儿、参考图放哪个字段、配错了会怎么坏。

| 取值 | 打哪儿 | 参考图放哪 | 什么时候用 |
|---|---|---|---|
| `auto`（**唯一在用的**） | 先按**模型名**认（含 `grok`/`imagine`→`grok`，`gpt-image`/`dall-e`→`openai`），再看接口地址（`api.x.ai`→`grok`，`dashscope`/`aliyuncs`→`wan`），都不认识→`openai` | —— | 默认且固定；中转站就靠这条 |
| `grok` | `POST {api}/images/edits`，**只收 `application/json`** | `image:{url}` 对象；2 张以上换 `images:[…]`（≤5，与 `image` 互斥） | xAI Grok（`grok-imagine-image-2.0`） |
| `openai` | `POST {api}/images/edits`，multipart | 表单字段 `image` | OpenAI 原生那套（旧默认行为） |
| `relay` | `POST {api}/images/edits`，JSON | 顶层 `image_url` 的 data URL | 只认 JSON 的中转站（＝旧的 `selfie_edit_json` 打开） |
| `generation` | `POST {api}/images/generations` | 顶层图片字段（默认 `image_url`，可 `image`） | 没有编辑接口的服务 |
| `wan` | 阿里百炼原生 `/api/v1/services/aigc/multimodal-generation/generation` | `input.messages` 里的 data URL | `wan2.7-image` 那类 |

`auto` 为什么先看模型名而不是接口地址：中转站一个域名后面挂着几十家模型（实测那台
`ai.yutou233.cn` 同时有 `grok-imagine-image`、`gpt-image-2.6-flare`、`qwen-image-3.0-pro`、
`wan2.7-image`），地址什么也说明不了；模型名才说得出这次该用哪种写法。而且降级链里
**每换一个模型都重新认一次**，所以「`grok-imagine-image` 主 + `gpt-image-*` 兜底」这种混用
也各用各的形状，不再受「形状全局一套」的限制。`wan` 是唯一例外：同一个万相模型名既可能配
百炼原生端点（要 `wan`）也可能配中转站的兼容端点（要 `openai`/`relay`），这种歧义只有地址能解。

形状选错的表现是这条链路上最难查的一种：**接口收下整个请求、把不认识的参考图字段丢掉，
照样 `HTTP 200` 出一张跟她毫无关系的照片** —— 报错一个字都没有，你只会以为是她换了个人。
所以：地址指向 `api.x.ai` 却被配成别的形状时，启动日志 warn 一句；`/journey_debug` 里
直接显示当前形状；`engine/logs/sidecar.log` 每次生图都记一行
`生图提示词（selfie-grok）：…` 和 `自拍接口响应：HTTP 200（grok）`。

`openai` 形状默认发 multipart，失败时（415 / 5xx / 错误正文点名 Content-Type、`image`）
会自动兜底一次 JSON，等于替你把旧 `selfie_edit_json` 那一步做掉。

### 用 Grok（xAI）参考图出片

Grok 的图片编辑接口和 OpenAI 那套**不是同一个形状**（官方文档
[Image Editing](https://docs.x.ai/developers/model-capabilities/images/editing) 与
`https://docs.x.ai/openapi.json` 核对过）：

- `/v1/images/edits` **只接受 `application/json`**，multipart 直接拒；
- 参考图必须是**对象** `image:{url}`（`url` 可以写公网地址、`data:image/...;base64,...`
  或 Files API 的 `file_id`），多图换 `images:[…]`，最多 5 张；
- 请求体里**没有 `size`、也没有 `watermark`**，尺寸靠 `aspect_ratio` + `resolution` 表达；
- 模型 ID 要写 **`grok-imagine-image-2.0`**（`grok-imagine-image` 是上一代，`quality` 也不支持）。

代理把这一切都做好了：自拍走 `image:{url}`（传了多张参考图就自动换 `images`），
空镜把 `size`/`watermark` 换成 `aspect_ratio`/`resolution`，永不发 multipart。你要配的只有：

| 配置 | 填什么 |
|---|---|
| `image_model` | `grok-imagine-image-2.0`（模型名里带 `grok`/`imagine`，形状就自动认成 `grok`） |
| `image_api` / `image_key` | `https://api.x.ai/v1` / XAI 密钥 |
| `image_model` | `grok-imagine-image-2.0` |
| `selfie_enabled` / `selfie_reference` | 开 / 传 1–2 张正脸清晰、无遮挡的角色图 |
| `selfie_size` | 想更清晰就写 `2k`（也可以写 `3:4` 这种比例） |
| `image_watermark` | **`off`** —— Grok 不在图上烧「AI生成」，`auto` 只会白白裁掉底部 8%，比例也跟着变 |
| `image_timeout_sec` | `240`–`300`（2k 的编辑请求明显慢，默认 90 秒会等不到） |
| `image_prompt_template` | 面板上就是通用默认文本；**Grok 不用它** —— 模型名含 grok/imagine 时运行期自动换成按 xAI 官方纪律写的编辑型默认。想自己控制就把这段改成你要的 |

三个只有 Grok 有的能力：

1. **多张参考图锁同一张脸。** `selfie_reference` 本来就支持多文件，形状是 `grok` 时会一次喂进去
   最多 5 张（不同角度/表情），提示词里还能用 `<IMAGE_0>`、`<IMAGE_1>` 指名。别的形状只用第一张。
2. **尺寸字段的三种写法。** `1664x928`（各家通用）、`3:4`（只发比例）、`2k`（只发分辨率）都能写；
   写 `WxH` 时代理自己吸附到 Grok 认的比例枚举，并按长边推分辨率（≥1792→`2k`、≥1152→`1.5k`）。
   **单张参考图的编辑不要管比例**：官方明确说它总是从输入图推比例，所以这时 `aspect_ratio` 不发 ——
   想固定竖构图，就把参考图裁成 3:4 再上传。反过来，别家形状收到 `3:4`/`2k` 这种值时
   宁可不发 `size` 并 warn 一行，免得吃一个看不懂的 400。
3. **质量。** 想钉 `quality: medium`（认得出脸的细节推荐），走
   `extra_config`：`{"imageQuality": "medium"}`。留空按默认 `auto`，编辑请求上 `auto` 本来就是 medium。

提示词为什么单独做一份：xAI 的
[Prompting Guide](https://docs.x.ai/developers/model-capabilities/images/prompting-guide)
要求编辑请求**先说要改什么、再一句话锁定主体/机位/道具**，并且明确说长 avoid 列表容易被忽略、
还把 prompt 预算花在模型本来不会画的东西上。通用默认模板里那句「不要换脸，不要变成陌生人，
没有文字、水印、边框」正是它建议避免的写法。所以形状是 `grok` 且你没写过自己的模板时，
用内置那份编辑型模板（先场景与机位 → 再一句「保持参考图中…完全一致，是同一个人」→ 画风/时间 →
只留一条负面）。**你自己填过的内容一个字都不会被替换**，`/journey_debug` 会告诉你模板取自哪一处。

直连 `api.x.ai` 还需要注意：sidecar 用的是 Node 的 `fetch`，**默认不走系统代理**。
要么给 AstrBot 进程设 `HTTPS_PROXY=http://127.0.0.1:端口` 并加 `NODE_USE_ENV_PROXY=1`
（Node 24+ 支持，插件会把它继承给 sidecar），要么走中转站。连不上时错误里会带这句提示。

一个限制要说在前面：`image_shape` 留 `auto` 时形状**按模型名逐个认**，「Grok 主 + 别家兜底」
的降级链各用各的形状，可以混用；但如果在面板里**显式钉死**一个形状，那它就是全局一套 ——
这时混用两家，兜底那家若不认这个形状会一起失败。要混用就留 `auto`。

**参考图别太大。** 传送前会自动检查：超过 600 KB 的参考图会压一份（最长边 1024、JPEG）再交给
接口，原图不动；不想要压缩就关掉 `selfie_reference_shrink`。原因很实际——3 MB 的 PNG base64 后
请求体接近 4 MB，有的上游直接 `502`，有的收下了却不用，表现就是「人物和参考图完全不像」。

`selfie_api` / `selfie_key` / `selfie_model` 留空则沿用 `image_api` / `image_key` /
`image_model`。`image_model` 是**列表**：按顺序尝试，前一个报错就换下一个，全都失败才放弃；
`selfie_model` 留空时自拍也走这条降级链。

### 请求字段兼容

有的中转站/上游不认某些请求字段，会直接回 400（常见报错 `Argument not supported: size`、
`bad_response_body`）。遇到时**按报错只关对应那一个**，不要一次全关。
这里合并了旧的 `image_no_size` / `image_no_response_format` 两个开关（升级时自动折算写回）：

| `image_compat` | 效果 | 什么时候选 |
|---|---|---|
| `none`（默认） | 照常带 `size` 与 `response_format=b64_json` | —— |
| `no_size` | 请求不带 `size`，用服务商默认尺寸 | 报错点名 `size`；此时「出图尺寸」「自拍尺寸」都不生效 |
| `no_format` | 请求不带 `response_format`，改用服务商默认返回格式 | 报错点名 `response_format`（默认我们要 `b64_json`：图不落地，也不用再下一次外链） |
| `both` | 两个都不发 | 两个字段都被挑 |

这一项对**所有云端出图**生效（相册、`/journey_photo`、主动汇报配图），包括自拍的每一条路径；
ComfyUI 协议不走这些字段。另有一层是「请求形状」（`image_shape`，multipart 还是 JSON、
参考图放哪个字段），两者正交：形状已经处理掉的不必再关 —— 例如 `grok` 本来就不发 `size`。

### 提示词模板

出镜模板现在**只有一个字段**：`image_prompt_template`（统一提示词模板）。旧的
`selfie_prompt` 已合并进来 —— 两个字段本来就是同一件事，而且老面板把通用默认值**写进了**
配置，于是「谁真的写过自己的模板」永远分不清（运行期靠 `isBuiltInTemplate` 补这个洞）。
现在默认值是空，语义干净了：

| 配置 | 什么时候用它 | 留空时 |
| --- | --- | --- |
| `image_prompt_template` | 所有**出镜**出图：相册照片、`/journey_photo`、主动汇报配图（开着自拍时还带上参考图） | 面板上直接给出通用内置默认；模型名含 grok/imagine 时运行期改用「编辑型」那份 |
| `image_prompt_scene_template` | **空镜**出图（自拍关着时，含关着自拍的汇报配图） | 面板上直接给出内置默认（守住「画面里没有人物」） |
| `image_prompt_for_scene` | 空镜要不要套模板，默认开 | 关掉 = 空镜只用上游原话 |

升级时的迁移（`_normalize_image_prompt`，只跑一次并写回）：

- 统一模板没被用户写过（空 / 等于任一内置默认，含旧版那份）→ **把通用内置默认填进字段**，
  配置页上看到的就是要发出去的那段文字，不留空框；
- 只有旧 `selfie_prompt` 被用户写过 → **把用户那份搬进统一模板**（他填的就是统一模板）；
- 两处都被用户写过且内容不同 → 只能留一个：保留当前生效的统一模板，旧那份从配置清空，
  **全文备份**到 `plugin_data/…/template_backup/selfie_prompt-<时间>.txt`，日志给路径 ——
  不静默丢用户内容；
- 空镜模板同理：没写过就填内置默认。

「填了默认」不会夺走用户的控制权：填进去的那段本身就是内置默认，运行期
`isBuiltInTemplate`（TS）/ `is_builtin_prompt`（Python）认得出这不是用户内容，所以形状是
Grok 时照样换成编辑型那份；**只要改动一个字**，就永久以你写的为准。

占位符：

- `{scene}`：上游的场景描述（城市/景点/光线/天气/体感）；
- `{subject}`：主体称呼（默认「她本人」）；
- `{style}`：**画面风格**，取自 `image_style`；留空或填 `none` 时整行自动删掉，不留「画风：」残骸；
- `{time}`：**时段描述词**，如「清晨」「正午」「黄昏」「暮色」「入夜」「午夜前」；
- `{clock}`：**她所在城市的当地时间**，`HH:MM`，如 `18:12`。

时段按她当地的分钟数分段，从午夜到午夜前共 23 档（凌晨、黎明前、拂晓、黎明、破晓、晨光初现、
清晨、早晨、上午、上午将尽、临近正午、正午、午后、下午、下午将尽、傍晚、黄昏、暮色、
入夜、夜晚、深夜、午夜前等），比「早/中/晚」细，专门给光线用。
老模板没写 `{style}` / `{time}` / `{clock}` 的，升级后自动补在末尾，不用改配置。

画风就填 `image_style`（例如「动漫画风」）。内置模板里**没有**写死照片质感，出图是动漫还是真人
由这一个配置决定；一旦自己在模板里写「真实手机自拍质感」「胶片颗粒」这类句子，就会盖掉 `image_style`。

`/journey_debug` 会显示当前画风、模板实际取自哪一处、空镜套模板开没开。sidecar 日志
（`engine/logs/sidecar.log`）里每次生图都会记一行 `生图提示词（…）：…`，那是真正发给接口的原文。

注意：

- 参考图只保证“长相接近”，不保证 100% 一致；底模/中转站必须支持图生图。
- 开启后没有参考图，照片会失败，**不会退回空镜**。
- 自动拍照和 `/journey_photo` 都走这套；失败只写日志/回命令，不阻塞旅行。

## 日记

上游的日记是**文件记忆**，不是单独的页面：一个月一个 Markdown 文件，每天一段
frontmatter + 正文。插件侧有两条读法：

- `/journey_note [all|N]`：直接读日记文件，**最新的一篇在前**，默认 `N=1`；
  输出第一行是「一共有多少篇日记可读」，正文按纯文本输出，不用 Markdown 分隔线。
- `/journey_diary [7|2026-11|2026-11-02]`：走上游的 `journey_diary_read`，
  看最近几天、某个月目录或某一天全文。

### 自动写日记

`diary_write_time` 控制自动写，默认 **`23:00`**，按**她所在城市的当地时间**算（不是服务器时间）。
到点后如果当天还没写，插件会用当前 AstrBot LLM provider 生成一篇第一人称日记，再通过
`journey_diary_write` 落盘。

- 一天只自动写一次；如果当天已经有日记（手动写过也算），不会覆盖。
- 生成失败/写入失败会隔 10 分钟重试；留空 `diary_write_time` 可关闭自动写。
- 只会写「当天」：如果到点时插件不在线，错过就等第二天，不做补写。
- 自动日记的正文要求不带标题、日期、Markdown 和列表；`/journey_note` 输出前还会再清一遍。
- `/journey` 末尾会显示「日记 N 天，今天已经写了/还没写」。

### 写完日记的推送

自动日记落盘成功后，插件会把当天正文（带日期和所在城市）推送给**主要通知人**；模型在聊天里主动调用 `journey_diary_write` 写当天日记，也会补同一条推送。

| 配置 | 默认 | 行为 |
|---|---|---|
| `diary_notify` | 开 | 关掉就完全不推送 |
| `diary_notify_target` | 空 | 主要通知人（会话）；留空依次沿用 `event_target`、最近会话 |

- 目标解析顺序：`diary_notify_target` → `event_target` → 最近和机器人说话的会话
  （`access_scope=target` 时不用最近会话兜底）；三者都没有就只写日志跳过。
- 推送失败（如找不到会话）只写日志，不影响日记落盘，也不会重试推送。
- 同一天只推一次：推送成功后记下 `diary_notified_date`（存 `plugin_state.json`），自动日记和工具写共用这道防重，重启后也不会重复推。
- 只推她当地的「今天」；模型调工具补写前几天的日记不会触发推送。

## 工具

LLM 工具由引擎自动注册（随包上游 1.8.0 提供 **23 个**，以实际 `tools()` 为准；数量只由上游决定）：

- `journey_now` / `journey_stats` / `journey_draw_to` / `journey_return_home`
- `journey_diary_write` / `journey_diary_read`
- `journey_photo`：`subject` 六题材（0.8.5）、`view`（`ground`/`sky`）、
  `focus`「怎么拍」（1.0.7）、`describe`「画面里有什么」≤60 字（1.0.9）。
  用户说「拍靠窗一点」→ `focus`，说「路灯下有只猫」→ `describe`
- `journey_go_to` / `journey_lodging` / `journey_taste` / `journey_pet`
- `journey_monthly` / `journey_yearly`（月报、年报）
- `journey_invite` / `journey_accept`（碰面联机：发邀约、接邀约）
- 1.x 新增：`journey_rent_car`（0.8.7，城里租车）、`journey_rest`（今天剩下的不逛了，真的歇下来）、
  `journey_plan_change`（1.0.6，换掉今天还没逛的那格）、`journey_hotel_night` / `journey_spot_ride`
  （1.0.8，住处的夜间活动 / 景区代步真坐上车）、`journey_set_slot`（1.0.10，改今天某一格吃什么几点起）、
  `journey_eat`（1.6.18，点名去吃并查真店名）、`journey_signpost`（1.8.0，给后来的人留一句）

上游新增工具会自动出现；不需要改插件代码。插件侧只为「聊天里想给管理员一个确定入口」的那几个
加快捷指令（`/journey_eat`、`/journey_signpost`、`/journey_mates`），其余交给模型按对话自己调。

> 23 个工具的声明文本会整体进每次请求的上下文（上游的英文描述写得很长，`journey_photo` 一条就 ~1.5 KB）。
> 现阶段不做白名单裁剪，保持与上游一致；如果你的模型按 token 计费且觉得贵，可以先用
> `inject_prompt=false` 或控制会话范围来省，裁剪开关等有实测数据再考虑加。

## 内置更新上游源码

默认源：[`coopani-world-journey`](https://www.npmjs.com/package/coopani-world-journey)。

```text
/journey_update            # 最新
/journey_update 0.5.25     # 指定版本
```

更新流程：

1. 从 `https://registry.npmjs.org/coopani-world-journey` 取元数据；
2. 下载 tarball，校验 `dist.integrity` 的 sha512；
3. 解压到插件目录的 staging；
4. 停事件泵 → 停 sidecar → 备份旧 `raw/` → 换新 `raw/`；
5. 重启 sidecar、重新注册工具、恢复事件泵；
6. 新版本起不来则**自动回滚**到旧 `raw/` 并重启；
7. 成功后的输出**默认只有版本和结果**，不附更新日志。

`update_show_changelog` **默认关闭**；打开后更新成功时附上从新版 `raw/CHANGELOG.md` 截取来的
「旧版 → 新版」段落（旧版没收录时只截新版一节；超过 2500 字截断并提示看全文；
日志读不到或没收录就在回复里说明，不影响更新本身）。「已经是最新」时不输出日志。

`allow_upstream_update` **默认关闭**，要用时才在配置里打开（理由见「安全说明」）；
`upstream_package`、`upstream_registry` 可换源。
运行时更新只换上游源码，本插件/Python 代码仍随插件版本更新。
Node 26+ 也一样：`engine/amaro` 只在启动 sidecar 时参与，替换 `raw/` 不碰它。

注意：**重装/升级插件会把 `raw/` 换回发布包里的基线版本**。如果你之前用 `/journey_update`
升到过更高版本，重装后看起来会「又升级了一次」——插件启动时会对比
`plugin_data/upstream-state.json` 里记录的历史版本，发现被换回旧版就在日志里 warn，
`/journey_debug` 也会显示当前源码版本与记录的最新版本两行。

反过来「**壳是新的、上游是旧的**」（更新了插件但 `raw/` 停在旧基线）也有兜底：
新指令在**命中时**先确认上游真有这个功能，没有就**不去调引擎**，直接回明确指引，例如：

> 「点名要吃某一样（/journey_eat …）」用不了：需要上游源码 ≥1.6.18，当前是 1.2.9。
> npm 上已有 1.8.0。管理员先在插件配置里打开「允许从 npm 更新上游源码」再发 /journey_update；
> 或把插件升级到随包带新上游的版本。

（这条只在「上游真没有这个功能」时出现。判定优先看引擎实测，所以上面那个 `1.2.9` 是
**实际跑着的 raw 版本**，不是随包基线——随包基线写在页首。）

判定**优先用引擎的能力实测**：sidecar 的 `/api/health` 报告当前真加载进来的 raw
有没有 `answerAsk` 方法、`journey_return_home` 这类工具、`journey_photo` 的 `subject`/`focus`/`describe`
参数、`mates` 面板在不在——上游一更新这份实测自动跟上，**不依赖手工版本表**；只有 sidecar 没起来、
或旧引擎不报实测时，才退回「raw 版本号 vs 最低版本表」兜底。所以上游 `/journey_update` 升到未来
版本、甚至哪天把功能改名了，都不会被过期的表误拦或漏拦。

覆盖的指令（实测键 ↔ 最低版本，取自上游 CHANGELOG 的功能引入版本）：

| 指令 | 实测键 | 最低上游版本 |
|---|---|---|
| `/journey_yes` `/journey_no` | `answerAsk` | 0.7.9 |
| `/journey_back` | `returnHome` | 0.5.19 |
| `/journey_photo <题材>` | `photoSubject` | 0.8.5 |
| `/journey_photo <怎么拍>` | `photoFocus` | 1.0.7 |
| `/journey_photo <画面里有什么>` | `photoDescribe` | 1.0.9 |
| `/journey_eat` | `eat` | 1.6.18 |
| `/journey_signpost` | `signpost` | 1.8.0 |
| `/journey_mates` | `matesPanel` | 1.2.2 |
| （给模型用的工具，无快捷指令）`journey_plan_change` / `journey_set_slot` | `planChange` / `setSlot` | 1.0.6 / 1.0.10 |

「npm 已有哪个版本」在 `plugin_data/upstream-latest.json` 缓存 6 小时，
查询失败不报错、沿用旧缓存——只在功能缺失时才走这条网络路径。
（上游 1.0.1 起自己也有一份 npm 对账，见「数据与网络」一节，两者互不依赖。）

**维护约定**：以后每加一个「面板方法类指令」，三处各加一行——`adapter/bridge.ts` 的
`capabilities()` 加实测键，`main.py` 的 `_FEATURE_MIN_RAW` 与 `_FEATURE_CAP_KEY` 各加一条
（表只提供文案与离线兜底；漏登记不会误拦，判定主路永远以实测为准）。

## 提示词

开启 `inject_prompt` 后，每次 LLM 请求会追加一段旅行状态（她所在城市、当地时刻、今晚住哪、接下来做什么）。
这段来自上游 `ENV_PROMPT.md`，已剥掉桌面立绘的动作段、清洗了 AstrBot 不存在的 `music_pick` 工具。

注入方式是 `req.extra_user_content_parts` + `TextPart.mark_as_temp()`：内容作为**仅本轮可见**的临时
user 内容块，不修改 `system_prompt`、不写入会话历史，避免系统提示之后的历史无法命中 prompt cache。
如果 AstrBot 版本不支持临时内容块，插件会跳过注入并写日志，不会退回拼接 system prompt。

另外，插件会在内存里保留最近几条**主动汇报**（`recent_report_count`，默认 5 条，**0 = 关闭**；
原独立开关 `inject_recent_reports` 已并进这个数——旧配置里选过「关」的仍以旧开关为准），
只注入给实际收到汇报的那个会话，和旅行状态合并在同一个临时内容块里。这样用户接着
「刚刚到哪了」聊时，主 agent 知道在说哪条汇报。重启插件后
缓冲清空，重置旅行也会清空。

## 主动消息

默认关闭。建议：

1. 先和机器人说一句话（让它记住会话），或直接在配置里选 `event_target`。
2. 打开 `proactive_enabled`。
3. `speed` 调到 24 可以更快看到出发/到站；日常建议 1 或 4。

`flush` 事件（出发/到达/跨天/回家/麻烦）立即发；`debounce` 事件（作息/路上/照片）在
`debounce_seconds` 内合并，只发最新一条。照片以图片段发送。

事件类型由上游决定、套壳**不做白名单**（新事件自动流到聊天里），上游 1.x 多出来的这几类：

| 事件 | 引入 | 什么时候来 |
|---|---|---|
| `journey.car` | 1.x（租车/包车） | 她租上车、或租期到了还车 |
| `journey.part` | 1.6.16 | 和别人一起走过的那几天到了，各走各的（一句道别，不是总结） |
| `journey.ride` | 1.1.0 | 车费桥结算/拒收/金额异常（只有装了配套打车扩展才会有） |
| 离线回来那段背景 | 1.6.2，判据 1.6.21 改成「上次巡检」 | 对 AstrBot 就是**进程停摆过**（bot 重启/宕机后恢复）才会补一句「你离开了 N 小时」。7×24 正常跑几乎不触发 |

### 主动汇报配图

| `report_image_mode` | 行为 |
|---|---|
| `off`（默认） | 不加图 |
| `always` | 每条主动汇报都配一张图附在文字后 |
| `probability` | 按 `report_image_probability` 概率生成 |

- **配图不要求开自拍**（以前 `selfie_enabled` 关着就完全不配图）：开着自拍出带她的自拍，
  关着出她眼前的景 —— 走空镜模板 `image_prompt_scene_template`，守住「画面里没有人物」。
  所以「不想每句话都塞一张自拍、但想配一张风景」现在配得出来；代价是关着自拍也会产生出图费用。
- 提示词和 `/journey_photo`、上游自动拍照**同一套来源**：先由上游 `photoPrompt()` 生成场景描述
  （城市 + **city id** 的真景点锚点 + 光线 + 天气 + 体感 + `image_style` 画风 + `image_minimal`
  + `image_cast`），末尾附一行「她此刻：这条汇报的文字」（截到 120 字），再套对应的模板
  （开着自拍＝统一模板，关着＝空镜模板）；
  - 1.8.0 那次更新里补上了 `cityId`／`minimal`／`cast` 三件，并把「在路上取哪座城」改成
    与上游一致的**过半才算目的地**：以前汇报图会缺真景点锚点、你填的「画面里出不出人」
    和「极简提示词」也只对相册生效，出图风格两边对不上；
  - 小时按上游口径**四舍五入**（18:40 按 19 点判光），不再出现「她说明天亮了而图里是黑夜」；
- 不经过上游 `journey.photo`，所以不会和相册照片重复；
- **配图失败会在汇报末尾补一句小尾巴**，例如
  `（本来想配一张自拍，生图没成功：HTTP 400：images[].image_url is required）`；
  关着自拍时说成「本来想配一张现场的图」。只有**真的试过了且失败**才有这句：
  `report_image_mode=off`、概率没抽中、事件本身已带照片，都不补。
  原因取自 sidecar 那句错误并压缩过（优先取 `message`，其次 `HTTP <码>`，上限 60 字），
  不写进聊天就得去翻 `logs/sidecar.log`。
- 事件本身已有照片时跳过；
- 生图失败只发文字（加上面那句尾巴），并写 `sidecar.log`；
- `always` 会增加费用和发送延迟，建议先用 `probability=0.2~0.3`。
- 只影响主动汇报，`/journey` 查询命令不加图。

## 配置

大部分字段和上游一致：`home_city`、`speed`、`beat_gap`、`rest_days`、`ask_before_depart`、
`max_trip_weeks`、`with_user`、`money_enabled`、`budget`、`has_license`、`meet_url`、
`memory_dir`、`amap_key`、`image_api/key/style`。

> **`max_trip_months` 没了**：上游 0.8 起「一次最多在外」按**周**算（`max_trip_weeks`，1–52，默认 26）。
> 插件会自动把旧配置换算过来（1 个月 ≈ 4.345 周，日志里会写明换算结果）；
> 之后请直接配 `max_trip_weeks`。

上游 0.6–1.8.0 新增、插件表单已接上的字段：

| 项 | 默认 | 说明 |
|---|---|---|
| `max_trip_weeks` | 26 | 一次最多在外几周，到点强制回家 |
| `has_license` | 开 | 关掉后她永远不自驾、不租车 |
| `meet_url` | 空 | 碰面服务器；见「碰面联机」 |
| `pet_name` | `AstrBot大肥鱼` | **她对外叫什么**（宠物名）。不是上游配置项，而是传给上游构造参数 `botName` 的值；走 `--bot-name` 给 sidecar，不进 `engine-config.json`。见「碰面联机」里「她的名字」那一节 |

> **车费桥三项（`bridge_spend` / `bridge_diary` / `bridge_live`）已从面板去掉**：AstrBot 场景里
> 没有写 `ride-pending/` 的那个配套打车扩展。上游默认是 `true`，所以不是「不映射就完事」——
> `config_map.py` 的 `PANEL_DROPPED_ENGINE_DEFAULTS` 把它们固定成 `False`，免得她因为读到一份
> 陈旧的桥文件，在日记里写上一段谁都没叫过的车。将来真有配套扩展时，把面板项加回来即可；
> 现在要临时打开走 `extra_config`：`{"bridgeSpend": true}`。
| `image_protocol` | `openai` | `openai` 云端 / `comfyui` 本地；见「ComfyUI 接入」。上游 1.7.1 起这一项是**枚举**，填别的值不生效 |
| `image_workflow` | 空 | ComfyUI 的 API 格式 workflow（协议选 comfyui 时必填） |
| `image_prompt_node` | 空 | ComfyUI 提示词节点 id；留空自动找 |
| `comfy_negative` | 空 | 负向提示词（仅 ComfyUI，主拍照和海报都传） |
| `comfy_negative_node` | 空 | 负向节点 id；留空自动找 |
| `image_timeout_sec` | 0 | 出图最多等几秒；0 = 默认（本地 180、云端 90）。`/journey_photo` 的等待上限自动跟随 |
| `image_minimal` | 关 | 极简提示词（上游 1.6）：**控制发给画图模型的那段描述写多长**。关着＝把知道的都写上（城市、真景点、光线、天气、体感，一整段）；打开＝只写「哪儿 ＋ 哪个景点 ＋ 什么时候」，地理细节和气候句全砍。什么时候开：模型本来就认得这地方，长描述反而把它带跑（写了「丹霞山红色砂砾岩」它画成沙漠）。什么时候没用：抬头拍天、在路上拍窗外，那两种本来就不带这段。跟「画面风格」互不影响：风格照发，砍的只是地理与气候那部分 |
| `image_cast` | 空 | 照片里出不出人（留空无人；填一段外貌描述） |
| `image_size` | 空 | 出图尺寸，三种写法：`宽x高`（如 `1664x928`）、比例（`3:4`）、分辨率（`1k`/`1.5k`/`2k`）—— 后两种只有 `image_shape=grok` 认。留空 1024x1024；自拍尺寸留空时跟随这里。豆包等有最低像素要求的服务商，上游会按原比例自动抬到合规值（不静默改你的配置，日志里说明） |
| `image_compat` | `none` | 请求字段兼容：`none` / `no_size`（报 `Argument not supported: size`）/ `no_format`（报 `response_format`）/ `both`。合并了旧的 `image_no_size`、`image_no_response_format`；见「请求字段兼容」 |
| `image_watermark` | `auto` | 「AI生成」水印：`auto` 云端裁/本地不裁、`off` 不裁、`crop` 都裁。`image_shape=grok` 时建议 `off`（Grok 不烧水印，裁的只是构图） |
| `photo_dir` | 空 | **另外再存一份**的目录（不是「照片存哪儿」）：主份永远在插件数据目录 / `memory_dir`，这里填了是再复制一份，方便和日记一起备份。上游 1.6.15 修好了「填了不生效」，改完下一张立即生效、不用重启 |

`image_model` 是**列表**（`生图模型名`）：按填写顺序尝试，第一个模型报错就自动换下一个，
全部失败才抛出错误。留空按 `gpt-image-1` 试。仅云端协议生效。

### ComfyUI 接入

`image_protocol=comfyui` 时她直接对着本地 ComfyUI 出图（`POST /prompt`，用你的 workflow）：

1. `image_api` 填 ComfyUI 服务地址（如 `http://127.0.0.1:8188`），`image_key` 通常留空；
2. `image_workflow` 粘贴「Save (API Format)」导出的 JSON；提示词节点、负向节点留空即自动找；
3. 想排除季节不对的景观，填 `comfy_negative`；画幅用 `image_size`（自动吸附 8 的倍数）。

套壳的**自拍参考图、提示词模板、模型列表降级只在 OpenAI 协议生效**（ComfyUI 的请求形状不同，
拦不到也不该拦）；`image_protocol=comfyui` 且没单独配 `selfie_api` 时，自拍套壳与主动汇报配图
自动停用并写日志。想「ComfyUI 画风景 + 云端画自拍」，把 `selfie_api/key` 单独指向云端即可。
`image_watermark=auto` 也不会对本地出图动刀 —— 水印是云端服务商盖的，本地图没有。

### 碰面联机

`meet_url` 填一个「碰面服务器」地址（作者公共池 `https://cooppetsjourney.top`），
她就进入同城池：到站能看到这一带还有谁、`journey_invite` 发邀约、`journey_accept` 接邀约，
接了会**真的**走过去待约定的那几天。只开一半没有意义（只能看别人或只能被看都是占便宜），
所以是一个开关管两头。留空＝照常旅行，永远一个人，其它功能不受影响。
被看见的只有宠物名、城市、时段（24 小时过期），不能聊天。

#### 她的名字（`pet_name`）

别人在池子里看到的那个「宠物名」，就是 `pet_name` —— 上游没有单独的配置项，
这个名字只能由宿主在**构造引擎时**注入（Coopani 那边是桌宠的名字），套壳用 `--bot-name`
把它递进去。邀约的落款、谁接了她的约（服务端把名字写进 `taken_pet`）、路标、名片、
`/journey_mates` 里的称呼，用的全是它。留空回退内置的 `AstrBot大肥鱼`——**不会**传空串，
上游拿到空名会直接判定「没配碰面服务器」，整个联机静默失效。

三条实际约束：

- **别和池子里别的鱼撞名**，尤其别用 `astrbot` 这种所有套壳用户都会撞上的默认词。
  上游在这个池子里只认名字、不发 uid，撞名会命中两处按**字符串相等**判的分支：
  她管对方叫「另一位同名的鱼」，而别人发的邀约可能被当成她自己发的、**一句都不提**（漏提示，日志里没有）。
- 上游只认前 24 个字，控制字符和零宽字符由套壳先清一遍再发（`/journey_debug` 能看到实际生效的名字）。
- **改名要重启**（重启 AstrBot，或跑一次 `/journey_update`）。上游在启动时读一次存起来，
  中途改配置不生效；已经发出去的邀约、别人记下的印象仍是旧名 —— 同一个人会拆成两条记录，这是上游的设计。

开了 `ask_before_depart` 时，接邀约也会走「点头卡片」：`/journey_yes` 才算应约。

填了地址之后，上游 1.x 陆续加上的这几项会**一起生效**（都挂在同一个开关上，没有单独开关）：

| 能力 | 引入 | 发出去的是什么 | 聊天侧入口 |
|---|---|---|---|
| 位置心跳 | 1.0.11 | 宠物名/城市/时段，20 分钟一次（在路上不报） | 影响 `journey.day` 里的「谁也在这座城」 |
| 同城人数 `here` | 1.8.0 | 只读，不外发 | `/journey` 里那句「这一带还有 N 只」按当前城算，不再是全池子总数 |
| 足迹 | 1.8.0 | 到站写一条 `uid + 城市 + 首尾时间 + 次数`，**没有名字也没有内容** | 无（她自己的履历，用来「去过哪儿」跨设备不断） |
| 路标 | 1.8.0 | 你/她写的那一句（≤40 字，禁链接），一城一天一条、7 天过期 | `/journey_signpost 出站左转那家面馆值得吃` |
| 同行卡 / 名片 | 1.6 | 一句话 + 可选联系方式，只给真一起走过的鱼看，30 天 | `/journey_mates` 读；写目前只有 Coopani 面板有入口，插件不代填 |
| 邀约被应次数 `mineTaken` | 1.8.0 | 只读回她自己的账 | `/journey_stats` 会说「有人应过她 N 回约」；只说数，不说谁 |

> 1.7.1 起上游**不再随包提供自建服务端**，README 与设置页也只留「填公共池，或留空」两条路。
> 想私有部署需要自己按 `/sight*` 接口实现；`raw/site/meet-setup.html` 是上游给的只读探测页。
> 不想被看见又不想用公共池的人，现在没有第三条路——这是上游的决定，套壳不改 `raw/`。

套壳自己的（配置页按【分组】顺序显示：基本 / 旅行 / 日记 / 数据 / 生图 / 生图·ComfyUI /
模板 / 自拍 / 主动消息 / 聊天注入 / 权限 / 上游更新 / 高级。下表同序）：

| 项 | 默认 | 说明 |
|---|---|---|
| `diary_write_time` | `23:00` | 她当地时间自动写日记；`HH:MM`，留空关闭 |
| `diary_notify` | 开 | 自动日记写完后推送给主要通知人 |
| `diary_notify_target` | 空 | 日记主要通知人（会话）；留空沿用 `event_target`，再空用最近会话 |
| `inject_prompt` | 开 | 注入旅行状态 |
| `recent_report_count` | 5 | 保留并注入几条汇报；**0 = 关**（原 `inject_recent_reports` 开关已并入；旧配置选过「关」的仍以旧开关为准） |
| `proactive_enabled` | 关 | 主动发事件 |
| `event_target` | 空 | 主动消息目标会话；`target` 模式下也是唯一允许使用的会话 |
| `access_scope` | `all` | `all` 所有会话；`target` 仅 `event_target` |
| `debounce_seconds` | 60 | 路上事件合并窗口（壳层发送频率；和 `beat_gap` 是两回事） |
| `report_image_mode` | `off` | `off` / `always` / `probability`；**不必开自拍**（开着出自拍，关着出空镜）。配图失败会在汇报末尾补一句原因 |
| `report_image_probability` | 0.3 | 汇报配图概率 |
| `admin_only_controls` | 开 | 出发/点头/拍照/同步/更新仅管理员 |
| `allow_reset` | 开 | 允许 `/journey_reset`（始终仅管理员） |
| `allow_upstream_update` | 关 | 允许 `/journey_update`（默认关闭，见下方说明） |
| `upstream_package` | `coopani-world-journey` | 上游 npm 包名 |
| `upstream_registry` | `https://registry.npmjs.org` | npm registry |
| `update_show_changelog` | 关 | `/journey_update` 成功时是否附上上游更新日志 |
| `selfie_enabled` | 关 | 所有照片必须是自拍 |
| `selfie_reference` | 空 | 自拍参考图（WebUI 上传）；超过 600KB 会自动压一份再发，原图不动 |
| `selfie_reference_shrink` | 开 | 参考图自动压缩开关；关掉就原样发送（图太大时上游可能 502 或丢弃参考图） |
| `selfie_reference_path` | 空 | 参考图绝对路径/URL（可选） |
| `selfie_subject` | `她本人` | 提示词主体 |
| `image_prompt_template` | 内置默认文本 | **统一提示词模板**（出镜：相册、`/journey_photo`、汇报配图），可用 `{scene}`/`{subject}`/`{style}`/`{time}`/`{clock}`；旧的 `selfie_prompt` 已合并进来。**面板上直接摆出默认文本**，留空也会被填回来 |
| `image_prompt_scene_template` | 内置默认文本 | 空镜模板（自拍关着时用），守住「画面里没有人物」；同样留空会被填回默认 |
| `image_prompt_for_scene` | 开 | 关掉后空镜只用上游原话，不套模板 |
| `selfie_api/key/model` | 空 | 留空沿用生图配置（`image_model` 列表按顺序降级）；生图协议是 ComfyUI 时要自拍就得单独指云端 |
| `selfie_size` | 空 | 自拍尺寸；**留空跟随 `image_size`**，再空＝不发尺寸（云端默认方形）。`image_shape=grok` 下还能写 `3:4` / `2k`；旧配置里存的 `1024x1024` 照旧生效 |

自拍这一组不再有「接口模式 / 编辑接口直接发 JSON / generation 图片字段 / 万相原生端点」四项：
它们都是「这家云端认什么写法」的碎片，已合并进 [`image_shape`](#生图提示词与自拍参考图)，
升级时自动折算并写回；填过非默认字段名的仍生效（改用 `extra_config` 的
`selfieImageField` / `selfieNativeUrl`）。
| `offline` | 关 | 不查天气/酒店/生图 |
| `node_path` | 空 | Node 22.7+ 路径 |
| `sidecar_port` | 0 | 0 = 自动选空闲端口 |
| `request_timeout` | 10 | 普通命令的 sidecar 超时（秒）；出图等待跟 `image_timeout_sec` 走，不等这里 |
| `log_level` | `info` | `info` / `debug` |
| `extra_config` | 空 | 上游新增字段的 JSON 兜底 |

`extra_config` 示例：`{"someNewField": 123}`，会覆盖同名引擎字段。

⚠️ `extra_config` 会**原样写进 `engine-config.json` 并覆盖插件表单里的映射**：只填你确认过含义的
上游字段，别把密钥/接口地址放进来（上面有专门的 `amap_key`、`image_key` 等字段），字段写错可能让
引擎行为异常。插件启动时会用 warn 日志列出被覆盖的**键名**（不打印值），方便核对。

## 安全说明

- **运行时代码替换默认关闭**：`/journey_update` 会从 npm 下载上游 tarball 并整体替换 `raw/`，
  虽然有 sha512 校验、失败自动回滚、仅管理员可触发，但它等于允许「运行时换代码」，所以
  `allow_upstream_update` 默认是 **关**。确认信任 `coopani-world-journey` 这个 npm 包后再打开。
- **网络边界**：sidecar 只监听 `127.0.0.1`，每次启动带随机 token；对外请求只有这几类——
  高德 / Open-Meteo / Nominatim（天气、酒店、1.6.18 起的餐厅 POI）、用户自己配的生图接口、
  `meet_url`（**留空就一条都不发**）、以及上游自带的 npm 版本对账（见下一条）。
- **上游自带的 npm 版本对账**：1.0.1 起 `raw/` 会在 sidecar 启动时打一次
  `registry.npmjs.org`（8 秒超时、失败静默、结果缓存 `engine/version-check.json`），之后每 3 小时一次。
  这一项**没有开关**（不在 `raw/` 之外可关），它只是「知道有没有新版」，不会自己更新任何东西；
  真正的更新仍然是这里的 `/journey_update`。离线/被墙表现为一次失败请求，不影响旅行。
- **密钥**：只写在本地 `engine-config.json`，不进日志、不进提示词。上游 1.6.19 想把 amapKey/imageKey
  搬进部署 `.env`，但那条路要求宿主提供密钥写入端口；套壳**不传**这个端口，所以搬家不发生、
  密钥仍按这里的约定放在 `engine-config.json`（不写日志）。

## 数据

`<AstrBot data>/plugin_data/astrbot_plugin_world_journey/`：

- `engine/state.json`：位置/路线/时钟（只在本机）
- `engine/diary/2026-11.md`：月文件日记
- `engine/diary/travel-memory.json`：去过/想去/花销（可跟同步盘）
- `engine/photos.json` + `engine/media/`：照片
- `engine/events.jsonl`：事件流
- `engine/weather-cache.json` / `engine/poi-cache.json` / `engine/eatery-cache.json`：
  上游的第三方查询缓存（1.6.18 起多一份餐厅 POI 缓存）
- `engine/version-check.json`：上游 npm 版本对账的缓存（1.0.1 起，写失败不影响任何东西）
- `engine/party-log.json` / `engine/meet-uid.txt`：同行过的那几趟与她的池内身份（只在配了 `meet_url` 时产生）
- `engine/reports/`：月报/年报与其封面
- `engine-config.json`：配置映射
- `plugin_state.json`：last_seq / last_umo / 自动日记写到哪一天
- `upstream-state.json`：见过的上游源码版本（重装插件被换回基线时用来提示）
- `logs/sidecar.log`：sidecar 日志

`memory_dir` 留空时日记和旅行记忆在 `engine/diary`；填同步盘则跟人走。
`/journey_note` / `/journey` 读日记时会同时看同步盘和本机兜底目录，同一天取文件更新的那份。

从旧版迁移：把旧数据目录的 `state.json`、`diary/`、`photos.json`、`media/` 复制进 `engine/`。
上游会把旧的一天一篇日记自动并进月文件，旧文件挪进 `_bak/legacy/`，不删。

## 故障排查

- **插件加载失败**：看 `data/logs/astrbot.log` 里 `astrbot_plugin_world_journey` 的报错。
- **提示 Node 不可用**：装 Node 22.7+，或配置 `node_path` 指向 `node.exe`。
- **`ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` / `parameter property`**：Node 26+ 移除了
  `--experimental-transform-types`，说明这份插件还没有随包的 `engine/amaro`；把插件更新到
  v1.0.3+（或临时改用 Node 24 LTS）。
- **sidecar 启动超时**：看 `plugin_data/.../logs/sidecar.log`；确认 22.7+ 和端口。
- **重载后没有孤儿进程**：插件用真实 `node.exe` + 心跳 + terminate；如果还有，查 `journey_debug`。
- **主动消息没来**：确认 `proactive_enabled`、`event_target`（或先和机器人说话）、以及 sidecar 已就绪。
- **照片和参考图完全不像（但没报错）**：先看 `/journey_debug` 的「生图形状」那行，再翻
  `logs/sidecar.log` 里的 `自拍接口响应：HTTP 200（grok）` 与 `生图提示词（selfie-grok）：…`。
  形状不对时接口可能**收下请求、把不认识的参考图字段丢掉**，照样 200 出一张跟她无关的照片 ——
  模型名里带 `grok`/`imagine` 就必须走 `grok` 形状（留 `auto` 会自己按模型名认）。另有一种是图太大被丢弃：
  超过 600 KB 的参考图默认会自动压一份再发，`selfie_reference_shrink` 关了就可能吃这个。
- **`fetch failed` / 连不上 `api.x.ai`**：sidecar 用的是 Node 的 `fetch`，**默认不走系统代理**。
  给 AstrBot 进程设 `HTTPS_PROXY=http://127.0.0.1:端口` 并加 `NODE_USE_ENV_PROXY=1`（Node 24+），
  或者走中转站。错误文本里已经带这句提示。
- **照片没拍**：配 `image_api`/`image_key`/`image_model`；失败原因会回在 `/journey_photo`。
  用 ComfyUI 时先核对 `image_protocol=comfyui` + `image_workflow` —— 协议选错**不报错**，只是一直拍不出来。
- **汇报只有文字、没有图**：现在失败会在文字末尾补一句 `（本来想配一张…，生图没成功：原因）`。
  看到 `HTTP 400 …images[].image_url is required` → 那家中转的编辑接口不认当前形状，
  换模型名或走 `extra_config` 钉形状；`Argument not supported: size` → 选到 `grok` 形状
  就不会再发 `size`；`HTTP 502` → 中转站自己上游的问题，重试或换模型。
  这句尾巴只在真的试过并失败时出现，`report_image_mode=off` 或概率没抽中时不会有。
- **照片永远是同一处风景**：那是默认题材 `ground`。在对话里说「拍晚饭/拍街景/拍特写」（模型会选
  `subject`），或直接 `/journey_photo 晚饭`。
- **新指令回「需要上游源码 ≥x.y.z」**：壳是新的、`raw/` 还是旧基线 —— 按回复里的指引升级上游
  （打开 `allow_upstream_update` 后 `/journey_update`），不是命令写错了。
- **`/journey_eat` 报「没查到店名」**：那是**预期行为**，不是失败。上游只报高德真查到的店名，
  查不到时明说「找了一家本地人排队的」，绝不编一个 —— 那一餐照样写进日程。没有 `amap_key`
  时更容易查不到。
- **`/journey_signpost` 发不出去**：路标存在碰面服务器上。先确认 `meet_url` 已填；
  上游还会因「超过 40 字 / 带链接 / 一天内这座城已经留过一条」拒收，拒收原因按上游原话回显。
- **`/journey_mates` 说「她还没记住谁」**：这本记忆只在**真的一起走过**之后才有内容；
  没配 `meet_url` 时她碰不到别人，这一条永远为空。
- **相册与汇报图风格不一致**：先看 `/journey_debug` 的画风/模板三行，再确认
  `image_minimal`、`image_cast` 是不是只在一处生效过（1.8.0 之前会有这种分裂，现在两边同一套）。
- **每次启动多一次 npm 请求**：那是上游 1.0.1 自带的版本对账（无开关、失败静默、
  缓存 `engine/version-check.json`），不会自己更新任何东西；和 `/journey_update` 互不依赖。
- **点头没反应/她一直不走**：先确认不是版本闸提示；开了「出门等点头」时她发的是 `journey.ask` 事件，要回 `/journey_yes`（或 `/jy yes`）；
  `/journey_depart` 是无条件放行。没有待批的事时 `/journey_yes` 会直说「她现在没有在等你点头」。
- **拍照报 `Server disconnected`**：sidecar 在拍照途中被重载/重启（改配置、更新插件、重载插件）。
  等几秒重试；客户端等待上限跟 `image_timeout_sec` 走（至少 150s），不会用 10s 默认超时误杀慢图。
- **出图画风和 `image_style` 不一致**：先跑 `/journey_debug` 看「生图画风 / 提示词模板 / 空镜套模板」
  三行，再到 `logs/sidecar.log` 找 `生图提示词（…）：…`，那行就是发给接口的原文。
  原文里没有你的画风，说明模板被自定义文本盖住了（统一模板里写死了「真实手机自拍质感」这类句子）；
  合并前如果两处都填过，被清空的那份旧模板会备份到 `plugin_data/.../template_backup/`，日志里给路径；
  原文里有画风还是出真人，那就是底模不听指令，换 `image_model`。
- **拍照很慢**：v0.6.6 起 `/journey_photo` 立刻返回“开始拍了”，后台等图；出图后自动发。
  如果主动消息关着，后台任务会直接发到发命令的会话；失败也会主动回原因。
- **更新失败**：看回复里的原因；插件会回滚旧 `raw/`。确认能访问 npm，且 Node 22.7+。

## 许可

上游引擎 `coopani-world-journey` 作者 Mr.Q，MIT。本插件只做套壳与 AstrBot 接入；
详见随包的 `THIRD_PARTY_NOTICES.md`。
