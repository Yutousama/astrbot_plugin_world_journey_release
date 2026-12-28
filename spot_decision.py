"""free 模式白天空档的自主安排：识别内部提醒、限定工具、生成决策提示。

上游 ``tickFreeSpotScheduling`` 在白天某半天还空着时推一条
``type='journey.beat'``、``key='spot-remind-<date>-<half>-<city>'`` 的提醒。
它是写给模型看的内部材料，不是给主人回答的问题。AstrBot 壳层把它交给
带 ``journey_set_slot`` 的 LLM 自主决策，不把原文发到会话；若模型没排，
上游到兜底时间会自动从候选池取第一处。
"""
from __future__ import annotations

from typing import Any, Iterable

SPOT_REMINDER_KEY_PREFIX = "spot-remind-"
SPOT_DECISION_TOOL_NAMES: tuple[str, ...] = ("journey_now", "journey_set_slot")
SPOT_DECISION_MAX_STEPS = 6
SPOT_DECISION_TIMEOUT_SECONDS = 240


def is_spot_scheduling_reminder(event: Any) -> bool:
    """是否是 ``tickFreeSpotScheduling`` 发出的上午/下午空档提醒。"""
    if not isinstance(event, dict):
        return False
    return (
        str(event.get("type") or "") == "journey.beat"
        and str(event.get("key") or "").startswith(SPOT_REMINDER_KEY_PREFIX)
    )


def select_spot_decision_tools(tools: Iterable[Any]) -> list[Any]:
    """自主排景点只给看状态和排景点两个工具，不暴露其它写操作。"""
    wanted = set(SPOT_DECISION_TOOL_NAMES)
    return [tool for tool in tools if str(getattr(tool, "name", "") or "") in wanted]


def spot_decision_prompt(event_text: str) -> str:
    """把上游原始提醒作为内部材料交给 LLM；候选池的真实校验仍由上游工具做。"""
    return f"""【旅行引擎 · 白天空档自主安排提醒】

下面是旅行引擎发来的内部空档提醒和候选池（不是主人发来的问题）：

{str(event_text or "").strip()}

请你自己从上面列出的本城开放候选里选一处想去的景点，并用 journey_set_slot 排进对应时段。
- 需要时先调用 journey_now 看当前状态。
- journey_set_slot 传 spot（候选池里的原景点名）和 period（morning 或 afternoon；以提醒里的时段为准）。
- 不要问主人“想去哪一处”，不要等主人回答，也不要把这段内部提醒或候选池原文发给主人。
- 没有合适的候选或不想排，就留在空档，不要编造景点，也不要调用无关工具。
- 工具完成后，用你自己的口吻发一句很短的安排说明（例如“下午去南普陀走走。”）；不要提工具名或规则。"""


SPOT_DECISION_SYSTEM_SUFFIX = """

## 这轮是白天空档的自主安排（spotSchedulingMode=free）

- 这是旅行引擎发来的内部空档提醒，不是主人发来的消息。主人已经把白天景点交给你自行安排，不需要主人干预，更不要反问“想去哪一处”。
- 你只有 journey_now（看当前状态）和 journey_set_slot（把选中的景点排进上午/下午）这两个旅行工具；不要调用其它工具。
- 若要安排，必须实际调用 `journey_set_slot`：spot 用候选池里的原名，period 用提醒对应的 morning 或 afternoon。不要只说要排；工具拒绝、说不在候选里或时段不合适时接受结果，不要编造景点。
- 决定不排、没有合适候选或工具失败时留在空档即可；上游到兜底时间会自动补一处，不要因此去问主人。
- 工具处理完以后，用你自己的口吻发一条简短安排（例如“下午去南普陀走走。”），不要提内部提醒、候选池、工具名或这段规则，也不要向主人提问。
"""
