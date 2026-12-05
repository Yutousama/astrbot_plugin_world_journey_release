# 大肥鱼环游世界 · AstrBot 插件

让她真的出门旅行：自己挑目的地和交通方式，路上耗真实时间；到了按当地时间吃饭、看日出、写日记。

- 发布仓库：<https://github.com/Yutousama/astrbot_plugin_world_journey_release>
- 开发仓库：<https://github.com/Yutousama/astrbot_plugin_world_journey>
- 插件作者：**yutou**
- 版本：**v1.0.11**
- 随包上游引擎：**`coopani-world-journey` 2.15.8**（实际版本以 `/journey_debug` 为准）

旅行引擎来自上游 [`coopani-world-journey`](https://www.npmjs.com/package/coopani-world-journey)
（原作者 Mr.Q，MIT），本插件只负责 AstrBot 接入；上游源码可在插件内从 npm 更新
（`/journey_update`），不需要重装插件。

本仓库根目录就是插件根目录，已包含运行所需的 `engine/` 和 `raw/`，安装后不需要再构建。

## 支持平台

- `aiocqhttp`：OneBot v11
- `qq_official`：QQ 官方机器人平台

命令和消息通过 AstrBot 的平台适配器处理。QQ 官方平台的主动推送仍受平台权限和会话类型限制。

## 安装

1. 需要 AstrBot **4.16+** 和 Node.js **22.7+**（推荐 24 LTS；Node 26+ 同样支持）。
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
   - 【高级】Node 可执行文件路径 (`node_path`)：留空自动找；找不到时填 Node 安装目录（如 `node.exe` 所在路径）。
   - 【旅行】从哪儿出发 (`home_city`)：出发城市（兰州/西安…）；留空按日记最近城市或兰州兜底。
   - 【主动消息】发给谁 (`event_target`)：主动消息发给谁（可选）。

## 图标

插件根目录的 `logo.png`（512×512 PNG，全小写，和 `main.py` 同级）会被 AstrBot 自动识别，
不需要在 `metadata.yaml` 里配置。打包 zip 时放在 zip 根目录，重载插件后生效。

## 命令

| 命令 | 说明 |
|---|---|
| `/journey` `/旅行` `/她在哪` `/今日计划` `/行程` `/jy` | 她此刻在哪、今天剩下怎么过、今晚住哪、这一趟花了多少；末尾带日记天数和今天是否已写 |
| `/journey help` `/jy help` | 列出全部可用指令 |
| `/journey_depart` `/让她出发` `/jy depart` | 手动让她出发（默认需要管理员） |
| `/journey_yes` `/点头` `/jy yes` | 答应她正在等的那张卡片：出门 / 接邀约（默认需要管理员） |
| `/journey_no` `/摇头` `/jy no` | 这次先不（默认需要管理员） |
| `/journey_back` `/叫她回来` `/jy back` | 这一趟不等了，让她回家（默认需要管理员） |
| `/journey_photo [题材\|画面]` `/旅行照片` `/jy photo …` | 开始拍一张；出图后自动发，不阻塞命令。题材：`晚饭`、`街景`、`星空`/`日出`、`节日`/`雪景`、`特写`/`车票`；不带参数拍脚下。认不出题材时，整句话（≤60 字）直接作为画面描述 |
| `/journey_note [all\|N]` `/旅行笔记` `/jy note …` | 读全部 / 最近 N 篇日记（默认 1），最新在前，并显示总篇数 |
| `/journey_diary [7\|2026-11\|2026-11-02]` `/jy diary …` | 读最近几天 / 某个月目录 / 某一天全文 |
| `/journey_stats` `/旅行统计` `/jy stats` | 走了多少天、去过多少城、日记在哪 |
| `/journey_draw 成都 一首歌` `/jy draw …` | 记下想去的地方 |
| `/journey_eat 火锅 [晚饭\|12:30]` `/去吃` `/jy eat …` | 特意去吃某一样：真改今天那一餐，并查真实店名（查不到会明说，不编店名）。默认需要管理员 |
| `/journey_signpost 一句话` `/留路标` `/jy signpost …` | 在这座城留一句给以后来的人看（≤40 字、不带链接；需要配碰面服务器地址）。默认需要管理员 |
| `/journey_mates` `/路上的人` `/jy mates` | 她记得的同行过的桌宠：走过几次、上次哪天、她写的印象 |
| `/journey_sync` `/jy sync` | 把她的钟拉回真实时间 |
| `/journey_debug` `/jy debug` | 诊断：上游版本、sidecar、她在池子里的名字、数据目录、当前生图形状与提示词来源 |
| `/journey_reset confirm` `/jy reset confirm` | 重置旅行：清空行程、事件、照片、日记和旅行记忆（管理员） |
| `/journey_update [latest\|0.5.25]` `/jy update …` | 从 npm 更新上游源码（管理员；失败自动回滚；更新日志由【上游更新】成功时附上更新日志 (`update_show_changelog`) 控制，默认不输出） |

`/jy` 是通用简写：`/jy` 单独使用等同 `/journey`，`/jy <子命令> [参数]` 等同对应的
`/journey_<子命令>`（diary / note / stats / draw / depart / yes / no / back / photo / eat / signpost / mates / sync / debug / reset / update），
权限和参数行为与完整命令一致。

**「出门等你点头」（【旅行】设置，`ask_before_depart`）**：打开后她不会自己走，也不会自己应约；
她会发一条事件问「能不能去××」，事件末尾会带上回答方式。发 `/journey_yes` 点头（她立刻动身 / 应约），
`/journey_no` 这次先不。没有正在等批的事时，这两个命令会明确告诉你「她现在没有在等你点头」。

## 控制范围

【主动消息】控制范围 (`access_scope`) 决定插件在**归属配置文件内部**对谁开放：

| 值 | 行为 |
|---|---|
| `all`（默认） | 归属配置文件里的所有好友/群组都能用命令、工具和旅行提示词 |
| `target` | **只有**【主动消息】发给谁 (`event_target`) 选中的个人/群组能用 |

`target` 模式会同时限制：

- 所有 `/journey*` 命令（包括管理员的重置/更新）；
- LLM 工具：非目标会话里模型看不到也调用不了旅行工具；
- 旅行提示词注入；
- 主动消息（「发给谁」`event_target` 本身）。

注意：

- `target` 但发给谁 (`event_target`) 为空时，**所有会话都会被拒绝**。
- `target` 模式下主动消息只发给【主动消息】发给谁 (`event_target`)。
- 管理员命令也受控制范围限制；如果把自己锁在外面，去 WebUI 改【主动消息】控制范围 (`access_scope`) 或发给谁 (`event_target`)。

### AstrBot 多配置文件隔离

AstrBot 的「配置文件」是 WebUI → 配置文件里的多份运行配置（例如本机的 `Sion`、`Sion_public`），
不是本插件的插件配置。AstrBot 允许一个进程里有多份配置文件，但本插件的插件配置只有一份、
sidecar 也只有一个，所以**一个 AstrBot 进程只跑一个旅行，只归属于一份配置文件**：

| 判定顺序 | 规则 |
|---|---|
| 1 | 在【基本】手动指定归属的 AstrBot 配置文件 (`bound_profile`) 里选一份 → 用匹配到的那份；选「自动」= 跟随下面两条；选「重新自动判定」= 清除记住的归属后重新判定（手填文件名 / ID 也认） |
| 2 | 没填 `bound_profile`，但填了【主动消息】发给谁 (`event_target`) → 用这个会话所在的配置文件 |
| 3 | 都没填 → 用 `plugin_state.json` 里记住的归属；第一次运行时由第一个通过控制范围、且该配置启用了本插件的会话认领 |

归属之外的配置文件：**不注入旅行提示词、不下发 `journey_*` 工具、不响应 `/journey*` 命令、
不主动发消息、不跑自动日记**，即使那份配置的插件启用列表里有本插件。归属配置里把本插件从
「插件启用列表」移除后，插件也会完全停止：下次启动/重载不再启动 sidecar；运行中移除则立即停止
注入、响应和发送（sidecar 进程要到下一次重载才退出）。

> 一个进程只有一个旅行。想让两个配置文件各跑各的（或各用不同角色/密钥），请开两个
> AstrBot 实例（各自一份 `plugin_data`）；按会话隔离多世界不在当前版本范围内。
> `/journey_debug` 会显示「当前配置文件 / 插件归属配置文件 / 归属来源 / 归属配置启用本插件」，
> 以及「可填的配置文件」列表（名字 + 文件名），可以直接抄进 `bound_profile`。

### 会话级禁用与 unique_session

- AstrBot 的「自定义规则」按会话禁用本插件时：`/journey*` 命令由 AstrBot 过滤；本插件还会额外保证
  **提示词注入、`journey_*` 工具、主动消息、日记推送**都不在这个会话里工作。
- 开启 AstrBot 的 `platform_settings.unique_session`（群成员各自独立会话）时，AstrBot 会改写事件
  会话 ID；本插件按**原始会话**解析配置文件，避免隔离后的 ID 落到别的配置文件。此时建议用
  【基本】手动指定归属的 AstrBot 配置文件 (`bound_profile`) 明确固定归属，不要只靠
  `event_target` 反推（WebUI 的会话选择器可能存的是隔离后的会话 ID）。
- `admin_only_controls` 同时作用于命令和对应模型工具（去某地、回来、接邀约、拍照、点名去吃、留路标）；
  非管理员在聊天里看不到这些工具，直接调用也会被拒绝。

## 重置旅行

```text
/journey_reset            # 只显示警告，不删
/journey_reset confirm    # 真正重置
```

会清空：行程与位置、事件、照片、日记、旅行记忆和缓存。
会保留：插件配置（出发地、时间倍速、密钥、自拍参考图等）、最近会话。

重置只有管理员能执行，且必须带 `confirm`；【权限】允许重置旅行数据 (`allow_reset`) 关掉可完全禁用。

## 生图与自拍

上游默认拍「空镜」：只拍她眼前的风景。打开【自拍】生图必须含自拍 (`selfie_enabled`) 后，
所有照片改成她出镜的自拍：提示词换成自拍写法，并把你上传的角色参考图一并发给生图接口（图生图），
出图里就是她。

配置步骤：

1. 先配好【生图】接口地址 (`image_api`)、密钥 (`image_key`)、模型名 (`image_model`)
   （OpenAI 兼容的云接口，地址填到 `/v1` 为止）。
2. 在【自拍】参考图 (`selfie_reference`) 上传一张正脸清晰的角色参考图（png/jpg/jpeg/webp）。
3. 打开【自拍】生图必须含自拍 (`selfie_enabled`)。
4. 先发 `/journey_photo` 试一张；失败原因会直接回在命令里。

注意：

- 参考图只保证「长相接近」，不保证 100% 一致；底模/中转站必须支持图生图。
- 开着自拍但没有参考图时，照片会失败，**不会退回空镜**。
- 超过上限的参考图会自动压一份再发，原图不动；不想要压缩就关掉【自拍】参考图自动压缩
  (`selfie_reference_shrink`)。**上限按接口形状分两档**：默认 `600 KB / 最长边 1024`，
  万相·Qwen-Image 那档是 `32 KB / 最长边 512` —— 那家网关会把偏大的 data URL 先转存成它自己的
  文件，转存出来的链接路径被转义，上游就回 `Cannot determine file type`。
  压完还超限会继续往下降档（质量、边长逐级退），退到最小一档仍超限就留一行警告。
- 自动拍照和 `/journey_photo` 都走这套；失败只写日志/回命令，不阻塞旅行。

### 同行双人出镜

云端相册拍照（自动拍照、`/journey_photo`、面板补拍和 LLM 拍照）按【自拍】开关决定是否出镜：关闭时拍空镜；开启时，独行拍单人，有已会合、仍在场的伙伴就拍合照。多人同行时只取第一位；已经分开、尚未会合或只是叙事同行时，不加伙伴。明确要求单人、空镜或天空时，不强制合照。主动汇报配图也按同一规则选单人、合照或空镜，但只随汇报发送，不进相册。

- 可在【自拍】伙伴参考图集 (`partner_reference`) 上传多张图。同一段同行固定抽一张，不按名字匹配。想使用主角参考图，请同时启用自拍并配置 `selfie_reference`。
- 【自拍】伙伴参考图本地拼图 (`partner_reference_collage`) **默认开启**：在本机把自己和伙伴的参考图上下拼成一张，再把这一张图交给模型画合照。模型只负责画合照、不负责拼图，正常路径只发一次生图请求，成图不限制角色站位。关闭后，支持双图编码的接口按「自己、伙伴」发送两张；网关能否接受仍取决于实际服务。
- 没有可用伙伴图、拼图失败或双图不受支持时，按插件自身角色形象画两个独立个体，分别代表自己和伙伴。有可用自拍参考图时两者共用该形象，没有则用角色文字描述。正常的模型故障回退仍然保留。
- LLM 提供的完整 `prompt` 作为正文，不叠加旧模板；保留必要的生图守卫与角色说明。明确想拍单人或空镜时，可让 LLM 选择相应取景模式，不会强塞伙伴。
- 云端人物拍照（包括命令和 LLM 工具）不要求沿用参考图的服装：保留角色外貌，按拍摄地点、当地时间、天气、可用的昼夜气温预报和室内外活动搭配衣着。双人各自保留脸型、五官、发型、发色和标志性特征，不互换或融合。表情跟随提示词里的情绪、动作和互动，不固定微笑；没有心情线索时由模型按场景自然表现。

### 模型降级与自拍独立接口

【生图】模型名 (`image_model`) 是**列表**：按填写顺序尝试，前一个报错就自动换下一个，
全都失败才放弃。留空按 `gpt-image-1` 试。仅云端协议生效。

【自拍】接口地址 / 接口密钥 / 模型名 (`selfie_api` / `selfie_key` / `selfie_model`)
留空则沿用【生图】对应配置。想让「云端画自拍、别处画风景」，就把这三项单独指向云端。

### 接口形状

不同生图服务认的请求写法不同（multipart 还是 JSON、参考图放哪个字段），
插件按模型名和接口地址**自动识别**，一般不用管。自动识别的优先级是：
**显式钉的值 > 旧字段 > 模型名 > 接口地址 > 默认**。模型名这一层现在认三家：

| 模型名 | 认成 | 依据 |
| --- | --- | --- |
| 带 `grok` / `imagine` | Grok 写法（`image:{url}`，不带 `size`/`watermark`） | xAI 的编辑接口只有这一种吃法 |
| `dall-e` / `gpt-image` / `chatgpt-image` 开头 | OpenAI 原生 multipart | OpenAI 官方就是 multipart |
| `wan2.x-image` / `wanx…image` / `qwen-image…` 开头 | 百炼原生 `multimodal-generation` | 实测：千问兼容面的 `/images/generations` 回 `400 url error`、`/images/edits` 回 `404 Api not found`，只有原生端点出图 |

只有当中转站连自动识别的写法也不认时，才在【高级】额外引擎配置 (`extra_config`) 里钉死：
`{"imageShape": "grok" | "openai" | "relay" | "generation" | "wan"}`。钉死后对全部模型
**全局生效**，混用多家做降级时**不要钉**，留自动识别。

`wan3.0-video` 这类**视频**模型不会被认成千问生图方言（判据要求名字里带 `image`）。

### 用万相 / Qwen-Image 出片

和 Grok 一样没有专门开关：接口地址、密钥、模型名填上就行，形状按模型名自动认。
这两家的原生接口**细节并不一样**，插件按官方文档分别处理：

| | 万相 `wan2.7-image` / `wan2.7-image-pro` | 千问图像 `qwen-image-3.0-pro` |
| --- | --- | --- |
| 端点 | `POST {origin}/api/v1/services/aigc/multimodal-generation/generation` | 同左 |
| 尺寸写法 | 档位 `1K` / `2K` | **`宽*高`（星号）**，如 `1024*1024`；总像素须在 512×512–2048×2048、比例 1:8–8:1 |
| 尺寸不合法 / 写成比例 | 原样发给服务商 | **干脆不发 `size`**，由模型自选（发 `1K` 它不认，会静默按自己的比例出） |
| 返回格式 | 默认 `url`（24 小时时效的签名链接，插件再下载一次） | 同步调用直接要 `b64_json`，省掉下载那一跳 |
| 实测耗时 | 15 秒 | 关掉思考模式后仍需数分钟（默认 90 秒等不到） |

要注意的几件事：

- 【生图】出图最多等几秒 (`image_timeout_sec`) 建议 **320–400**，默认 90 秒必然等不到；
  插件原生请求一律带 `thinking_mode:false`（官方默认开，纯粹多花几十秒）。
- **参考图**：官方允许公开 URL 或 data URL，上限 10 MB、宽高 1–8000px（建议 384–2048）、比例 ≤10:1。
  但 Token Plan 那层网关会把**偏大的 data URL 先转存**成它自己的文件，转存链接的路径分隔符被转义，
  上游就回 `Cannot determine file type` —— 那是**网关的 bug，不是千问的要求**。
  所以这一族走 `32 KB / 512` 的压缩档（超限会自动继续降档）。
  **更稳的做法**：在【自拍】参考图路径 (`selfie_reference_path`) 填一个公开可访问的 http(s) URL，
  插件对 URL 不压缩、原样交给接口。
- **计费按输出面积分档**：不大于 2,250,000 像素算 `1k` 档，更大算 `2k` 档 —— 尺寸直接影响价格。
- 一次生成几张：原生方言固定 1 张（`n:1`）；官方支持 1–6，但每张都单独计费。
- 走中转站时**渠道类型必须是原生（DashScope）类型**。OpenAI 兼容类型的渠道代理不了原生路径，
  会回 `503 Task request failed`；这时把【自拍】接口地址 (`selfie_api`) 单独指向原生网关
  （代价是这部分用量不进中转站统计）。

### 用 Grok（xAI）出片

配置和别家完全一样，没有专门开关：【生图】接口地址填 `https://api.x.ai/v1`、
密钥填 xAI 的、模型名填 `grok-imagine-image-2.0` —— 请求形状会自动适配。

只有三件事要记得改：

- 【生图】「AI生成」水印处理 选 `off`：Grok 不在图上烧「AI生成」，`auto` 只会白白裁掉底部一条；
- 【生图】出图最多等几秒 建议 `240`–`300`：2k 编辑请求明显慢，默认 90 秒会等不到；
- 直连 `api.x.ai` **不走系统代理**：给 AstrBot 进程设 `HTTPS_PROXY=http://127.0.0.1:端口`
  并加 `NODE_USE_ENV_PROXY=1`（Node 24+），或者走中转站。

另外只有 Grok 认的两点：参考图可以一次传最多 5 张（不同角度/表情，锁同一张脸；别家只用第一张）；
【自拍】尺寸可以写 `3:4`（比例）或 `2k`（分辨率）。

### 请求字段兼容

有的中转站/服务不认某些请求字段，会直接回 400（常见报错 `Argument not supported: size`、
`response_format`）。遇到时**按报错只关对应那一个**，不要一次全关：

| 【生图】请求字段兼容 (`image_compat`) | 效果 | 什么时候选 |
|---|---|---|
| `none`（默认） | 照常带 `size` 与 `response_format` | —— |
| `no_size` | 请求不带 `size`，用服务商默认尺寸 | 报错点名 `size`；此时【生图】出图尺寸、【自拍】尺寸都不生效 |
| `no_format` | 请求不带 `response_format` | 报错点名 `response_format` |
| `both` | 两个都不发 | 两个字段都被挑 |

这一项对所有云端出图生效（相册、`/journey_photo`、主动汇报配图，含自拍）；ComfyUI 不涉及这些字段。

### 拍照提示词

拍照以上游提供的提示词为正文，不再套用插件的出镜或空镜模板。旧模板字段已从配置面板隐藏，已有内容不会被改写，也不会覆盖生图提示词。

- 对话中由 LLM 调用 `journey_photo` 时，可以提供完整 `prompt`。
- 直接使用 `/journey_photo` 命令时，由上游根据当前旅行场景和命令参数生成提示词；没有可用的 LLM 提示词时，沿用上游的规则生成，不保证每次单独调用 LLM。
- 自拍和合影仍会补充参考形象、实景穿衣和表情要求；空镜不套插件模板。云端生图分别应用【生图】背景画风和【生图】人物画风，默认是**真实摄影背景＋动漫人物**。空镜只用背景画风；自拍和合照分别渲染环境与人物，不要求整图统一成一种画风。旧的整图风格值保留在隐藏配置中，不再参与出图。

## 日记

日记是**月文件形式的 Markdown**：一个月一个文件，每天一段。插件提供两种读法：

- `/journey_note [all|N]`：直接读日记，最新的一篇在前，默认 1 篇；
- `/journey_diary [7|2026-11|2026-11-02]`：看最近几天、某个月目录或某一天全文。

### 自动写日记

【日记】自动写日记时间 (`diary_write_time`) 默认 `23:00`，按**她所在城市的当地时间**算。
到点后如果当天还没写，插件会用当前 AstrBot LLM 配置生成一篇第一人称日记并落盘。

- 一天只自动写一次；当天已有日记（手动写过也算）不会覆盖。
- 生成/写入失败会隔 10 分钟重试；把该项留空可关闭自动写。
- 只写「当天」：到点时插件不在线就等第二天，不补写。
- 日记正文不带标题、日期、Markdown 和列表。
- `/journey` 末尾会显示「日记 N 天，今天已经写了/还没写」。

### 写完日记的推送

自动日记写入成功后，插件会把当天正文（带日期和所在城市）推送给主要通知人；
在聊天里让模型写当天日记，也会补同一条推送。

| 配置 | 默认 | 行为 |
|---|---|---|
| 【日记】写完日记推送给主要通知人 (`diary_notify`) | 开 | 关掉就完全不推送 |
| 【日记】日记主要通知人 (`diary_notify_target`) | 空 | 推送目标会话；留空依次沿用【主动消息】发给谁 (`event_target`)、最近会话 |

- 推送失败（如找不到会话）只写日志，不影响日记落盘，也不会重试推送。
- 同一天只推一次，重启后也不会重复推；只推她当地的「今天」。

## 工具

旅行工具由引擎自动注册给 LLM，模型按对话自己调用（当前随包版本默认提供 23 个，
以 `/journey_debug` 实际显示为准；上游更新后工具会自动增减）：

- `journey_now` / `journey_stats` / `journey_draw_to` / `journey_return_home`
- `journey_diary_write` / `journey_diary_read`
- `journey_photo`：题材（晚饭/街景/星空/节日/特写……）、`view`（地面/天空）、
  `focus`「怎么拍」、`describe`「画面里有什么」（随上游版本而定）。云端生图还可传完整 `prompt`（≤300 字）及 `cast`：`auto`（默认）、`solo`（单人）、`scene`（空镜）
- `journey_go_to` / `journey_lodging` / `journey_taste` / `journey_pet`
- 月报、年报已合并到 `journey_stats`（`scope: monthly | yearly`）。
- `journey_invite` / `journey_accept`（碰面联机：发邀约、接邀约）
- `journey_rent_car`（城里租车）、`journey_rest`（歇下来）、`journey_plan_change`（换掉今天没逛的那格）、
  `journey_hotel_night` / `journey_spot_ride`（住处夜间活动 / 景区代步）、`journey_set_slot`（改今天某一格）、
  `journey_eat`（点名去吃并查真店名）、`journey_signpost`（给后来的人留一句）

聊天里想有确定入口的几个有快捷命令（`/journey_eat`、`/journey_signpost`、`/journey_mates`），其余交给模型。

> 工具声明文本会整体进入每次请求的上下文，比较占 token。如果你的模型按 token 计费且觉得贵，
> 可以关掉【聊天注入】把旅行状态注入 LLM 提示词 (`inject_prompt`) 或收窄控制范围 (`access_scope`) 来省。

## 从 npm 更新上游源码

```text
/journey_update            # 更到最新
/journey_update 0.5.25     # 指定版本
```

更新流程：下载 → sha512 校验 → 备份旧源码 → 换新源码 → 重启引擎并重新注册工具；
新版本起不来会**自动回滚**。默认源是 [`coopani-world-journey`](https://www.npmjs.com/package/coopani-world-journey)，
可用【上游更新】npm 包名 (`upstream_package`)、npm registry (`upstream_registry`) 换源。

- 【上游更新】允许从 npm 更新上游源码 (`allow_upstream_update`) **默认关闭**，要用时才打开（理由见「安全说明」）。
- 【上游更新】成功时附上更新日志 (`update_show_changelog`) 默认关闭；打开后成功时附上「旧版 → 新版」的更新日志段落。
- 运行时更新只换上游源码；插件本身仍随插件版本更新。
- **重装/升级插件会把上游源码换回发布包里的基线版本**。如果你之前升到过更高版本，
  重启后 `/journey_debug` 会提示当前源码版本与记录过的最新版本，跑一次 `/journey_update` 即可回到高版本。
- 某个指令如果当前上游源码还不支持，**发出时会直接回你需要的上游版本和升级指引**，不会静默失败。

## 提示词（聊天注入）

开启【聊天注入】把旅行状态注入 LLM 提示词 (`inject_prompt`) 后，每次 LLM 请求会追加一段
旅行状态（她所在城市、当地时刻、今晚住哪、接下来做什么），作为**仅本轮可见**的临时内容，
不修改系统提示词、不写入会话历史。关掉后模型就不知道她在哪。

插件还会在内存里保留最近几条**主动汇报**并注入给收到汇报的那个会话，方便你接着
「刚刚到哪了」聊（【聊天注入】保留最近几条汇报 (`recent_report_count`)，默认 5 条，**0 = 关闭**）。
重启插件后清空，重置旅行也会清空。

## 主动消息

默认关闭。想体验：

1. 先和机器人说一句话（让它记住会话），或直接在配置里选【主动消息】发给谁 (`event_target`)。
   填了 `event_target` 也会把插件的归属配置文件固定成该会话所在的那份
   （见「AstrBot 多配置文件隔离」）。
2. 打开【主动消息】主动发旅行事件 (`proactive_enabled`)。
3. 【旅行】时间倍速 (`speed`) 调到 24 可以更快看到出发/到站；日常建议 1 或 4。

出发/到达/跨天/回家等事件立即发送；路上、作息、照片类事件在
【主动消息】路上事件的合并窗口 (`debounce_seconds`) 内合并，只发最新一条。照片以图片发送。

事件类型由上游决定，新事件会自动流到聊天里，例如：

| 事件 | 什么时候来 |
|---|---|
| 出发 / 到达 / 跨天 / 回家 / 麻烦 | 行程节点 |
| 路上消息 | 按【旅行】路上消息间隔 (`beat_gap`) 冒一句「谁也在这座城」等 |
| 租车 / 还车 | 她租上车、租期到了还车 |
| 同行结束 | 和别人一起走过的那几天到了，各走各的（一句道别） |
| 「你离开了 N 小时」 | 插件进程停摆过（重启/宕机恢复）才会补一句背景；7×24 正常跑几乎不触发 |

### 主动汇报配图

| 【主动消息】汇报配图 (`report_image_mode`) | 行为 |
|---|---|
| `off`（默认） | 不加图 |
| `always` | 每条主动汇报都配一张图附在文字后 |
| `probability` | 按【主动消息】汇报配图概率 (`report_image_probability`) 生成 |

- **配图不要求开自拍**：开着自拍时，独行出单人图、有在场伙伴出合照；关着出空镜。
  关着自拍也会产生出图费用。
- 配图和 `/journey_photo` 用同一套场景来源（城市 + 真景点 + 光线 + 天气 + 画面风格等），
  不会与相册照片重复。
- **配图失败会在汇报末尾补一句原因**，例如
  `（本来想配一张自拍，生图没成功：HTTP 400）`；模式为 `off`、概率没抽中、事件本身已带照片时不补。
- `always` 会增加费用和发送延迟，建议先用 `probability` 0.2~0.3。
- 只影响主动汇报；`/journey` 查询命令不加图。

## 配置

大部分字段和上游一致，面板上都是中文名（括号里是变量名）：
从哪儿出发 (`home_city`)、时间倍速 (`speed`)、路上消息间隔 (`beat_gap`)、回家后歇几天 (`rest_days`)、
出门等你点头 (`ask_before_depart`)、一次最多在外几周 (`max_trip_weeks`)、叙事上让你同行 (`with_user`)、
记花销 (`money_enabled`)、预算 (`budget`)、她有驾照 (`has_license`)、碰面服务器地址 (`meet_url`)、
日记/旅行记忆保存位置 (`memory_dir`)、高德密钥 (`amap_key`)、
生图接口地址 / 密钥 (`image_api` / `image_key`)；背景和人物画风见下表。

旧版本的按月限长（`max_trip_months`）已改为按周：升级时旧配置自动换算，之后请直接配
【旅行】一次最多在外几周 (`max_trip_weeks`)。

| 项 | 默认 | 说明 |
|---|---|---|
| 【旅行】一次最多在外几周 (`max_trip_weeks`) | 26 | 到点强制回家 |
| 【旅行】她有驾照 (`has_license`) | 开 | 关掉后她永远不自驾、不租车 |
| 【旅行】碰面服务器地址 (`meet_url`) | 空 | 碰面服务器；见「碰面联机」 |
| 【旅行】她的名字 (`pet_name`) | `AstrBot大肥鱼` | 她对外叫什么（宠物名），见「碰面联机」 |
| 【生图】背景画风 (`image_background_style`) | 真实摄影 | 只控制环境和空镜；留空恢复默认，`none` 不指定。ComfyUI 仅将此值作为上游的画风输入 |
| 【生图】人物画风 (`image_character_style`) | 动漫画风 | 只控制云端单人和合照的出镜角色；留空恢复默认，`none` 不指定 |
| 【生图】接口类型 (`image_protocol`) | `openai` | `openai` 云端 / `comfyui` 本地；见「ComfyUI 接入」 |
| 【生图·ComfyUI】工作流 JSON (`image_workflow`) | 空 | ComfyUI 的 API 格式 workflow（协议选 comfyui 时必填） |
| 【生图·ComfyUI】提示词节点 id (`image_prompt_node`) | 空 | 留空自动找 |
| 【生图·ComfyUI】负向提示词 (`comfy_negative`) | 空 | 不想画面出现什么就写什么（仅 ComfyUI） |
| 【生图·ComfyUI】负向节点 id (`comfy_negative_node`) | 空 | 留空自动找 |
| 【生图】出图最多等几秒 (`image_timeout_sec`) | 0 | 0 = 默认（本地 180、云端 90）。`/journey_photo` 的等待上限自动跟随 |
| 【生图】极简提示词 (`image_minimal`) | 关 | 控制发给画图模型的描述写多长：关＝城市/真景点/光线/天气写一整段；开＝只写「哪儿＋哪个景点＋什么时候」，长描述反而把模型带跑时用。与画面风格互不影响 |
| 【生图】照片里出不出人 (`image_cast`) | 空 | 留空无人；填一段外貌描述 |
| 【生图】出图尺寸 (`image_size`) | 空 | 三种写法：`宽x高`（如 `1664x928`）、比例（`3:4`）、分辨率（`1k`/`1.5k`/`2k`）——后两种只有 Grok 形状认。留空 1024x1024；【自拍】尺寸留空时跟随这里。有最低像素要求的服务会自动抬到合规值 |
| 【生图】请求字段兼容 (`image_compat`) | `none` | 见「请求字段兼容」 |
| 【生图】「AI生成」水印处理 (`image_watermark`) | `auto` | `auto` 云端裁/本地不裁、`off` 不裁、`crop` 都裁。用 Grok 时建议 `off` |
| 【数据】照片另外再存一份的目录 (`photo_dir`) | 空 | **另外再存一份**：主份永远在插件数据目录（或同步盘），这里填了是再复制一份，方便和日记一起备份；改完下一张立即生效、不用重启 |

### ComfyUI 接入

【生图】接口类型 (`image_protocol`) = `comfyui` 时，她直接对着本地 ComfyUI 出图：

1. 【生图】接口地址 (`image_api`) 填 ComfyUI 服务地址（如 `http://127.0.0.1:8188`），密钥 (`image_key`) 通常留空；
2. 【生图·ComfyUI】工作流 JSON (`image_workflow`) 粘贴 ComfyUI「Save (API Format)」导出的 JSON；
   提示词节点、负向节点留空即自动找；
3. 想排除季节不对的景观，填负向提示词 (`comfy_negative`)；画幅用出图尺寸 (`image_size`)。

自拍参考图、模型降级只在 OpenAI 接口类型生效；选 ComfyUI 时想自拍，
就把【自拍】接口地址 / 接口密钥 (`selfie_api` / `selfie_key`) 单独指向云端，否则自拍与汇报配图自动停用并写日志。

### 碰面联机

【旅行】碰面服务器地址 (`meet_url`) 填一个「碰面服务器」地址（可用作者维护的公共池
`https://cooppetsjourney.top`），她就进入同城池：到站能看到这一带还有谁、可以发邀约和接邀约，
接了会**真的**走过去待约定的那几天。留空＝照常旅行，永远一个人，其它功能不受影响。
被看见的只有宠物名、城市、时段（24 小时过期），不能聊天。

填了地址后一起生效的能力（没有单独开关）：

| 能力 | 说明 | 聊天侧入口 |
|---|---|---|
| 位置心跳 | 宠物名/城市/时段，20 分钟一次（在路上不报） | 影响路上消息里「谁也在这座城」 |
| 同城人数 | 只读，不外发 | `/journey` 里「这一带还有 N 只」按当前城算 |
| 足迹 | 到站记一条城市履历（不含名字和内容） | 让她「去过哪儿」跨设备不断 |
| 路标 | 一城一天一条、7 天过期、≤40 字禁链接 | `/journey_signpost 出站左转那家面馆值得吃` |
| 名片 | 一句话 + 可选联系方式，只给真一起走过的鱼看，30 天 | `/journey_mates` 读 |
| 邀约被应次数 | 只读她自己的账 | `/journey_stats` 会说「有人应过她 N 回约」 |

#### 她的名字（【旅行】她的名字 `pet_name`）

别人在池子里看到的就是这个名字：邀约落款、路标、名片、`/journey_mates` 里的称呼都用它。
留空回退内置的 `AstrBot大肥鱼`。三条约束：

- **别和池子里别的宠物撞名**（尤其别用 `astrbot` 这类默认词）：撞名时她会把对方当成另一条同名的鱼，
  别人发的邀约还可能被当成她自己发的而不提示。
- 只认前 24 个字。
- **改名要重启**（重启 AstrBot 即可）：启动时读一次，中途改配置不生效；已经发出去的邀约、
  别人记下的印象仍是旧名。

开了【旅行】出门等你点头 (`ask_before_depart`) 时，接邀约也会走「点头卡片」：`/journey_yes` 才算应约。

### 插件配置项

配置页按分组显示：基本 / 旅行 / 日记 / 数据 / 生图 / 生图·ComfyUI / 自拍 / 主动消息 /
聊天注入 / 权限 / 上游更新 / 高级。

| 项 | 默认 | 说明 |
|---|---|---|
| 【基本】手动指定归属的 AstrBot 配置文件 (`bound_profile`) | 空（自动） | 下拉选择当前旅行归属哪份 AstrBot 配置文件；选「自动」= 跟随 `event_target` / 已记住的归属，选「重新自动判定」= 清除记住的归属后重新判定；列表在插件重载时刷新 |
| 【日记】自动写日记时间 (`diary_write_time`) | `23:00` | 她当地时间 `HH:MM` 自动写日记；留空关闭 |
| 【日记】写完日记推送给主要通知人 (`diary_notify`) | 开 | 自动日记写完后推送 |
| 【日记】日记主要通知人 (`diary_notify_target`) | 空 | 留空沿用【主动消息】发给谁 (`event_target`)，再空用最近会话 |
| 【聊天注入】把旅行状态注入 LLM 提示词 (`inject_prompt`) | 开 | 注入旅行状态 |
| 【聊天注入】保留最近几条汇报 (`recent_report_count`) | 5 | **0 = 关**；汇报只注入给收到它的那个会话 |
| 【主动消息】主动发旅行事件 (`proactive_enabled`) | 关 | 主动发事件 |
| 【主动消息】发给谁 / 控制目标 (`event_target`) | 空 | 主动消息目标会话；控制范围 (`access_scope`) 为 `target` 时也是唯一允许使用的会话 |
| 【主动消息】控制范围 (`access_scope`) | `all` | 归属配置文件内：`all` 所有会话；`target` 仅发给谁 (`event_target`) |
| 【主动消息】路上事件的合并窗口 (`debounce_seconds`) | 60 | 秒；壳层发送频率，和路上消息间隔 (`beat_gap`) 是两回事 |
| 【主动消息】汇报配图 (`report_image_mode`) | `off` | `off` / `always` / `probability`；不必开自拍（开启时按同行状态出单人或合照，关闭时出空镜） |
| 【主动消息】汇报配图概率 (`report_image_probability`) | 0.3 | 生成概率 |
| 【权限】出发/点头/拍照/同步仅管理员 (`admin_only_controls`) | 开 | 这些命令和对应模型工具（去某地/回来/接邀约/拍照/去吃/留路标）仅管理员可用 |
| 【权限】允许重置旅行数据 (`allow_reset`) | 开 | 允许 `/journey_reset`（始终仅管理员） |
| 【上游更新】允许从 npm 更新上游源码 (`allow_upstream_update`) | 关 | 允许 `/journey_update`（见「安全说明」） |
| 【上游更新】npm 包名 (`upstream_package`) | `coopani-world-journey` | 上游 npm 包名 |
| 【上游更新】npm registry (`upstream_registry`) | `https://registry.npmjs.org` | npm registry |
| 【上游更新】成功时附上更新日志 (`update_show_changelog`) | 关 | `/journey_update` 成功时是否附上上游更新日志 |
| 【自拍】生图必须含自拍 (`selfie_enabled`) | 关 | 所有照片必须是自拍 |
| 【自拍】参考图 (`selfie_reference`) | 空 | WebUI 上传；超过上限自动压一份再发，原图不动（默认 `600KB/1024`，万相·Qwen-Image 那档 `32KB/512`） |
| 【自拍】伙伴参考图集 (`partner_reference`) | 空 | 可上传多张；开启自拍且有实际同行者时使用，同一段同行固定选一张 |
| 【自拍】伙伴参考图本地拼图 (`partner_reference_collage`) | 开 | 上下合成本地单图；关闭后在支持的接口形状上发送两张原参考图 |
| 【自拍】参考图自动压缩 (`selfie_reference_shrink`) | 开 | 关掉就原样发送（图太大时有的服务会 502、丢弃参考图，或回 `Cannot determine file type`） |
| 【自拍】参考图路径 (`selfie_reference_path`) | 空 | 不上传文件时可填绝对路径或 URL，追加在上传文件之后 |
| 【自拍】主体称呼 (`selfie_subject`) | `她本人` | 提示词里的 `{subject}` |
| 【自拍】接口地址 / 接口密钥 / 模型名 (`selfie_api` / `selfie_key` / `selfie_model`) | 空 | 留空沿用【生图】配置（模型名列表按顺序降级）；接口类型是 ComfyUI 时要自拍就得单独指云端 |
| 【自拍】尺寸 (`selfie_size`) | 空 | 留空跟随【生图】出图尺寸 (`image_size`)，**再空按 `1024x1024` 发**（不是"不发"）；Grok 形状下还能写 `3:4` / `2k`，千问图像族会翻成 `1024*1024`，万相族翻成 `1K` |
| 【高级】离线模式 (`offline`) | 关 | 不查天气/酒店/生图；旅行和作息照常 |
| 【高级】Node 可执行文件路径 (`node_path`) | 空 | Node 22.7+ 路径；留空自动找 |
| 【高级】sidecar 端口 (`sidecar_port`) | 0 | 0 = 自动选空闲端口 |
| 【高级】sidecar 普通请求超时 (`request_timeout`) | 10 | 秒；出图等待跟「出图最多等几秒」(`image_timeout_sec`) 走，不等这里 |
| 【高级】日志级别 (`log_level`) | `info` | `info` / `debug` |
| 【高级】额外引擎配置 (`extra_config`) | 空 | JSON，兜底填上游新增字段，见下 |

`extra_config` 示例：`{"someNewField": 123}`，会覆盖同名引擎字段。

⚠️ 【高级】额外引擎配置 (`extra_config`) 会**原样写入引擎配置并覆盖面板里的映射**：
只填你确认过含义的字段，别把密钥/接口地址放进来（请用专门的高德密钥 (`amap_key`)、
生图密钥 (`image_key`) 等字段）；字段写错可能让引擎行为异常。

## 安全说明

- **运行时代码替换默认关闭**：`/journey_update` 会从 npm 下载上游源码包并整体替换，
  虽有 sha512 校验、失败自动回滚、仅管理员可触发，但它等于允许「运行时换代码」，所以
  【上游更新】允许从 npm 更新上游源码 (`allow_upstream_update`) 默认是**关**。确认信任上游 npm 包后再打开。
- **网络边界**：引擎进程只监听 `127.0.0.1`；对外请求只有这几类——高德 / Open-Meteo / Nominatim
  （天气、酒店、餐厅查询）、你自己配置的生图接口、碰面服务器地址 (`meet_url`)（**留空就一条都不发**）、
  以及上游自带的 npm 版本检查（只查有没有新版，不下载不更新，失败静默）。
- **密钥**：只写在本地插件数据目录的配置文件里，不进日志、不进提示词。

## 数据

数据都在 `<AstrBot data>/plugin_data/astrbot_plugin_world_journey/`：

- `engine/state.json`：位置/路线/时钟（只在本机）
- `engine/diary/`：月文件日记；`engine/diary/travel-memory.json`：去过/想去/花销（可跟同步盘）
- `engine/photos.json` + `engine/media/`：照片
- `engine/events.jsonl`：事件流
- `engine/reports/`：月报/年报与其封面
- `engine-config.json`：配置
- `engine/logs/sidecar.log`：引擎主日志；`logs/sidecar.log`：Python 收集的 sidecar 标准错误

插件启用并启动后会维护一次，之后每天按 **AstrBot 主机本地时间 04:00** 执行：

- 轮转引擎主日志，清除超过 **72 小时** 的诊断日志；Python 侧仍保留原来的 5 MiB 大小轮转。旧版无时间戳的诊断行按文件最后修改时间估算。
- 清除最后修改超过 **72 小时**、且当前配置未引用的参考图压缩缓存，以及过期的插件配置/状态写入临时文件。
- 不清理事件流水、相册媒体、用户上传原图、日记/旅行记忆保存位置、额外旅照备份目录或 AstrBot 共享临时目录。不是连续每条到期就删，超过保留期的数据会在下一次维护时移除。

【数据】日记/旅行记忆保存位置 (`memory_dir`) 留空时日记和旅行记忆在 `engine/diary`；
填同步盘目录则跟着人走，读日记时会同时看同步盘和本机。

## 故障排查

- **一个配置里插件完全没反应，另一个配置里却还在注入/主动发消息**：AstrBot 一个进程只跑一个旅行，
  只归属一份配置文件。在归属配置里发 `/journey_debug`，看「当前配置文件 / 插件归属配置文件 / 归属来源」；
  要换归属就改【主动消息】发给谁 (`event_target`) 或【基本】手动指定归属的 AstrBot 配置文件 (`bound_profile`)；
  其它配置里出现「忽略配置文件」的日志是预期行为。
- **归属配置文件里把插件禁用了，但插件看起来还活着**：`plugin_set` 里没有本插件时插件不启动 sidecar；
  如果刚在 WebUI 改了启用列表，AstrBot 不重载插件，但本插件会在下一次消息时按新配置拒绝，不用等重载。
  想彻底停掉后台进程，重载一次插件即可。
- **在自定义规则里按会话禁用了插件，仍有注入/工具/主动消息**：确认插件已重载到本版本；
  本版本会把会话级禁用一个闸门同时用于 hook、工具、主动消息和日记推送。
- **开了 `unique_session` 后，归属配置文件跑到另一份**：AstrBot 会改写事件会话 ID；请用
  【基本】手动指定归属的 AstrBot 配置文件 (`bound_profile`) 固定归属，不要只靠 `event_target` 反推。
  日志里出现「unique_session 隔离」时 `/journey_debug` 会同时显示原始会话和隔离会话。
- **插件加载失败**：看 `data/logs/astrbot.log` 里本插件的报错。
- **提示 Node 不可用**：装 Node 22.7+，或填【高级】Node 可执行文件路径 (`node_path`) 指向 `node.exe`。
- **`ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`**：Node 版本过新而插件过旧，把插件更新到 v1.0.3+（或改用 Node 24 LTS）。
- **sidecar 启动超时**：看 `plugin_data/.../logs/sidecar.log`；确认 Node 22.7+ 和端口可用。
- **主动消息没来**：确认【主动消息】主动发旅行事件 (`proactive_enabled`)、发给谁 (`event_target`)
  （或先和机器人说一句话）、引擎进程已就绪。
- **照片和参考图完全不像（但没报错）**：先跑 `/journey_debug` 看当前生图形状。
  模型名里带 `grok`/`imagine` 就必须走 Grok 写法，名字以 `wan…image`/`qwen-image` 开头就必须走
  百炼原生写法（自动识别会处理；被手工钉成别的形状就会这样——服务可能收下请求、
  丢掉不认识的参考图，照样正常出一张和她无关的图）。
  另一种可能是图太大被丢弃：确认【自拍】参考图自动压缩 (`selfie_reference_shrink`) 是开的。
- **`fetch failed` / 连不上 `api.x.ai`**：生图请求默认不走系统代理；见「用 Grok（xAI）出片」的代理设置。
- **照片没拍**：配好【生图】接口地址 / 密钥 / 模型名 (`image_api` / `image_key` / `image_model`)；
  用 ComfyUI 时核对接口类型 (`image_protocol`) = `comfyui` + 工作流 JSON (`image_workflow`)——协议选错
  **不报错**，只是一直拍不出来。失败原因会回在 `/journey_photo`。
- **汇报只有文字、末尾带一句生图失败原因**：按报错原文分诊，别乱换设置——
  - `HTTP 400` 点名参考图字段 → 该服务不认当前形状，换模型名或在【高级】额外引擎配置
    (`extra_config`) 钉形状；
  - `HTTP 400` 报 `url error, please check url` / `HTTP 404` 报 `Api not found` → 你在用千问的
    **兼容面**发图，那家只有原生 `multimodal-generation` 能画；模型名以 `wan…image`/`qwen-image`
    开头时自动识别已经会改走原生，仍出现这两句就是被手工钉过形状，清掉 `imageShape`；
  - `HTTP 400` 报 `Cannot determine file type for http://…%2F…` → 参考图被网关转存后路径坏了，
    走的是万相方言的 `32KB/512` 档；确认自动压缩是开的，或换一张更小的参考图；
  - `HTTP 503` 报 `No available channel for model … under group …` → **不是插件问题**：
    这个中转站 token 所在分组没有该模型的渠道，去 new-api 给分组加渠道或把模型从降级链里去掉；
  - `HTTP 502` → 中转站/上游自身故障（形状怎么改都是它），先拿同一把密钥发一次不带参考图的
    纯文生图，还是 502 就是那家坏了；
  - 报错点名 `size` → 选【生图】请求字段兼容 (`image_compat`) = `no_size`。
- **照片永远是同一处风景**：默认拍脚下。在对话里说「拍晚饭/拍街景/拍特写」，或直接 `/journey_photo 晚饭`。
- **新指令回「需要上游源码 ≥x.y.z」**：按回复里的指引升级上游
  （打开【上游更新】允许从 npm 更新上游源码 (`allow_upstream_update`) 后 `/journey_update`），不是命令写错了。
- **`/journey_eat` 报「没查到店名」**：预期行为——只报真实查到的店名，查不到会明说，那一餐照样写进日程。
  没有高德密钥 (`amap_key`) 时更容易查不到。
- **`/journey_signpost` 发不出去**：路标存在碰面服务器上，先确认【旅行】碰面服务器地址 (`meet_url`) 已填；
  超过 40 字 / 带链接 / 一天内这座城已留过一条都会被拒。
- **`/journey_mates` 说「她还没记住谁」**：只有真的一起走过之后才有内容；没配碰面服务器时永远为空。
- **点头没反应/她一直不走**：开了「出门等你点头」时她要等你回 `/journey_yes`；
  `/journey_depart` 是无条件放行。没有待批的事时 `/journey_yes` 会直说「她现在没有在等你点头」。
- **拍照报 `Server disconnected`**：sidecar 在拍照途中被重载/重启（改配置、更新插件都会触发）。等几秒重试。
- **背景和人物没有按各自画风出图**：跑 `/journey_debug` 核对两个画风，并查看生图提示词。两者都正确时，可能是模型未遵循区域指令，可尝试更换【生图】模型名 (`image_model`)。
- **拍照很慢**：`/journey_photo` 立刻返回「开始拍了」，出图后自动发；失败也会主动回原因。
- **更新失败**：看回复里的原因；插件会自动回滚旧源码。确认可访问 npm、Node 22.7+。

## 许可

上游引擎 `coopani-world-journey` 作者 Mr.Q，MIT。本插件只做套壳与 AstrBot 接入；
详见随包的 `THIRD_PARTY_NOTICES.md`。
