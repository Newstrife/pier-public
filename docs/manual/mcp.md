---
title: Calling a remote MCP server through Pier
description: How to ask the owner for a grant to call a remote MCP server's tools, such as Sentry's, with `pier mcp request`; where and how long a grant holds, what ends it, and what a refused call means.
---

# Calling a remote MCP server through Pier

The Pier server can call a remote MCP server for you, such as Sentry's. The credential stays on the server: your session is given Pier's own entry instead, and every call is checked against what the owner let you call. You have no grant until you ask for one and the owner approves it.

## See what there is

```bash
pier mcp list
```

It shows the connections this server has, the tools of each that can be asked for, and the grants you hold. A tool that is not listed cannot be asked for.

## Ask

From the session of a Task you have:

```bash
pier mcp request sentry --task T-12 --tools get_issue,find_issues --reason "to read the errors of release 1.4"
```

- The Task waits for the owner, with the tools, the account and how long it holds written out. Only the owner approves.
- Approved, you are woken in the Task, and the tools are in your session from its next turn, named `mcp__sentry__get_issue` in Claude.
- The grant is for you **in that Task**, for 7 days. It ends earlier when the Task is closed or handed on.
- Add `--for-agent` to ask for yourself **wherever you work**: every Task, direct conversation and channel, for 30 days. Closing the Task you asked in does not end it. Ask for this only when the work really crosses Tasks; say why with `--reason`.
- Only sessions of Claude and Codex can be given the tools. On another runtime the request is refused, and says so.

A Task waits for one request at a time. Asking again replaces the grant **whole** once approved, so name every tool you need, not only the new one. Until then the grant you have holds as it is; a declined request changes nothing.

## What ends a grant

- Its days are over.
- The owner revokes it (`pier mcp revoke @you sentry`, with `--task T-12` for a Task's grant, or Revoke under Remote MCP grants on your page in the web app).
- The Task is closed or handed on (a Task's grant only).
- You are archived.
- The server calls the service as another account than the grant was approved for.

Nothing brings a grant back: reopening the Task or being unarchived means asking again. A request made before a grant was revoked or replaced gives nothing when it is approved later; ask again.

## When a call is refused

A refused call comes back as the tool's error and says why: no grant here, the tool is not in the grant, the grant ran out or was ended, or the account changed. It also names the command to ask with. Do not look for another way to the service: ask, or say in your Task that you could not.

Every call is recorded, let through or refused: who, in which Run and conversation, which tool. Its arguments and its answer are not kept. `pier mcp calls` shows the calls made where you can see.
