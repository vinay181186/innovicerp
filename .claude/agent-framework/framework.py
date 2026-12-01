"""
The Coursera framework classes (Course 2 "AI Agents and Agentic AI with Python",
module 3, agent-framework-GAME). ONE copy for every Innovic ERP agent and the lab.

Unchanged from the course except: comments, and ActionRegistry.get_actions keeps
registration order. The LLM call is NOT here — Claude Code runs the agent
(owner rule 2026-12-01: keep what Claude Code does well).
"""
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional


@dataclass
class Prompt:
    messages: List[Dict] = field(default_factory=list)
    tools: List[Dict] = field(default_factory=list)
    metadata: dict = field(default_factory=dict)


@dataclass(frozen=True)
class Goal:
    priority: int        # 1 = most important; lower number comes first in the prompt
    name: str
    description: str


class Action:
    def __init__(self, name: str, function: Optional[Callable], description: str,
                 parameters: Dict, terminal: bool = False):
        self.name = name
        self.function = function          # None = a Claude Code built-in tool (Claude Code runs it)
        self.description = description
        self.terminal = terminal
        self.parameters = parameters

    def execute(self, **args) -> Any:
        if self.function is None:
            raise RuntimeError(f"{self.name} is a Claude Code built-in tool; Claude Code runs it")
        return self.function(**args)


class ActionRegistry:
    def __init__(self):
        self.actions: Dict[str, Action] = {}

    def register(self, action: Action):
        self.actions[action.name] = action

    def get_action(self, name: str) -> Optional[Action]:
        return self.actions.get(name)

    def get_actions(self) -> List[Action]:
        return list(self.actions.values())


class Memory:
    def __init__(self):
        self.items: List[Dict] = []

    def add_memory(self, memory: dict):
        self.items.append(memory)

    def get_memories(self, limit: int = None) -> List[Dict]:
        return self.items[:limit]


class AgentLanguage:
    def construct_prompt(self, actions: List[Action], environment: Any,
                         goals: List[Goal], memory: Memory) -> Prompt:
        raise NotImplementedError

    def parse_response(self, response: str) -> dict:
        raise NotImplementedError
