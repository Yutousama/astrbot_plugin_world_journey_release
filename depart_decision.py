"""pet_decide 的自主发车决策：识别提醒事件、限定工具、生成提示词。

上游在 pet_decide 下只推一条 ``depart-reminder-*`` 的 ``journey.stay`` 提醒，
让主人发话。AstrBot 壳层不原样转发这句话，而是把它交给带旅行工具的 LLM：
由它自己决定去哪、怎么去、何时去或再留一阵，并在工具处理完后用自己的口吻
把结果告诉主人。这里只放不依赖 AstrBot 的纯逻辑，方便单测。
"""
from __future__ import annotations

from typing import Any, Iterable

DEPART_REMINDER_KEY_PREFIX = "depart-reminder-"

#: 这轮自主决策只给必要的旅行工具：看状态、去某城、回家、撤销已约好的次日出发。
#: 不把拍照、吃饭、租车等无关或开销类工具交给自主决策，缩小权限面。
DECISION_TOOL_NAMES: tuple[str, ...] = (
    "journey_now",
    "journey_go_to",
    "journey_return_home",
    "journey_stay",
)

MAX_DECISION_STEPS = 8
DECISION_TIMEOUT_SECONDS = 240


def is_pet_depart_reminder(event: Any) -> bool:
    """是否是上游 pet_decide 分支发出的“歇够了/待够了”提醒。"""
    if not isinstance(event, dict):
        return False
    return (
        str(event.get("type") or "") == "journey.stay"
        and str(event.get("key") or "").startswith(DEPART_REMINDER_KEY_PREFIX)
    )


def decision_event_key(event: Any, target: Any) -> str:
    """跨重启的去重键：同一条提醒发给不同会话时不算同一次决策。"""
    if not isinstance(event, dict):
        return ""
    key = str(event.get("key") or "").strip()
    session = str(target or "").strip()
    return f"{key}|{session}" if key and session else ""


def select_decision_tools(tools: Iterable[Any]) -> list[Any]:
    """只保留本轮允许的旅行工具，其他插件/内置工具一概不给。"""
    wanted = set(DECISION_TOOL_NAMES)
    return [tool for tool in tools if str(getattr(tool, "name", "") or "") in wanted]


DEPART_DECISION_SYSTEM_SUFFIX = """

## 这轮是自主发车决策（pet_decide）

- 这是旅行引擎发来的休整期满提醒，**不是主人发来的消息**。主人已经在配置里把“要不要走、去哪、怎么走、何时走、要不要再留”交给你自己决定；不要问主人“想去哪儿”，也不要等主人给指令。
- 这轮只有这些旅行工具可用：`journey_now`（看当前状态）、`journey_go_to`（自己定好目的地后真的出发）、`journey_return_home`（人在外地时回家）、`journey_stay`（只撤销已经约好的次日出发）。
- **决定出发就必须实际调用 `journey_go_to` 完成它**（需要时先用 `journey_now` 看状态），不能只在文字里说“我要走了”。目的地、走法和时间由你结合处境、钱、心愿和当前时间自己拿主意；工具拒绝时接受结果，照实告诉主人。从家出发想走就省略 `when`（在家不能预约 `tomorrow`）。
- **决定再留一阵就直接留下，不要调用 `journey_stay`**：这一轮没有预先约好明天走的行程，它不会延长休息。留在原地即可，用你自己的话告诉主人你的决定和原因。
- 工具处理完后，以你自己的口吻给主人发一条自然、简短的消息：出发了就说去哪、怎么去、大概多久、花多少；留下就说为什么、接下来怎么打算。不要复述这段规则、工具名或原始提醒，也不要把工具结果原文照抄。
"""


DEPART_DECISION_PROMPT = """【旅行引擎 · pet_decide 发车提醒】

你歇够了，休整期到了。现在由你自己决定：出发去下一站、回家，还是再留一阵。

按自己的心意做决定并行动：决定出发就调用 journey_go_to 真正走；决定留下就不用调工具，直接留在原地。不要问主人想去哪儿，也不要照抄原始提醒。

工具处理完成后，用你自己的口吻给主人发消息，告诉主人你的决定和理由。"""


def decision_reply(response: Any) -> str:
    """取 LLM 在工具循环结束后的最终回话（可能是自然语言）。"""
    text = str(getattr(response, "completion_text", "") or "").strip()
    return text
