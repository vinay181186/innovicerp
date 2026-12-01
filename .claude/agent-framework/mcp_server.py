"""
MCP server for the ERP tools (step 5). Standard library only — speaks MCP over stdio
(newline-delimited JSON-RPC 2.0): initialize, tools/list, tools/call, ping.

Claude Code starts it from the live copy (wt-agents, pinned to origin/test):
    claude mcp add --scope user erp -- python C:/Innovic_projects/innovic-erp/wt-agents/.claude/agent-framework/mcp_server.py
Tool names in Claude Code: mcp__erp__<tool>, e.g. mcp__erp__erp_rule.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import erp_tools  # noqa: E402,F401  (registers the tools)
from framework import tools  # noqa: E402

PROTOCOL = "2025-06-18"


def handle(msg: dict):
    method, mid = msg.get("method"), msg.get("id")
    if mid is None:                                  # a notification: never answered
        return None
    if method == "initialize":
        result = {"protocolVersion": msg.get("params", {}).get("protocolVersion", PROTOCOL),
                  "capabilities": {"tools": {}},
                  "serverInfo": {"name": "erp", "version": "1.0"}}
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        result = {"tools": [{"name": n, "description": t["description"], "inputSchema": t["parameters"],
                             "annotations": {"readOnlyHint": True}} for n, t in tools.items()]}
    elif method == "tools/call":
        p = msg.get("params", {})
        t = tools.get(p.get("name"))
        if not t:
            return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32602, "message": f"unknown tool {p.get('name')}"}}
        try:
            text, err = str(t["function"](**(p.get("arguments") or {}))), False
        except Exception as e:                       # a tool error is a result the agent can read
            text, err = f"ERROR: {type(e).__name__}: {e}", True
        result = {"content": [{"type": "text", "text": text}], "isError": err or text.startswith("ERROR:")}
    else:
        return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": f"method not found: {method}"}}
    return {"jsonrpc": "2.0", "id": mid, "result": result}


def main():
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8", newline="\n")
    for line in sys.stdin:
        if not line.strip():
            continue
        try:
            reply = handle(json.loads(line))
        except Exception as e:
            reply = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": str(e)}}
        if reply is not None:
            sys.stdout.write(json.dumps(reply, ensure_ascii=False) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
