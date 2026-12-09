# claude-code-handoff

A Claude Code plugin that hands a long session off to a fresh one.

Every reply in a Claude Code session re-reads the whole conversation so far. When I summed 137,076 replies from my own transcripts, 98% of the input tokens were that re-reading, not my questions. Long sessions are where the usage limit goes.

This hook watches how many tokens one reply reads. Once it crosses the threshold, Claude writes a short handoff note (goal, what is done, current state, next steps, open questions) and tells you. Type `/clear`, or open a new session in the same folder, and the new session starts from that note instead of the full history.

## Install

In Claude Code:

```
/plugin marketplace add jota-kit/claude-code-handoff
/plugin install handoff@claude-code-handoff
```

Restart Claude Code. Needs Node.js (it ships with Claude Code's npm install). Plain command hooks (`Stop`, `SessionStart`), so it works in the terminal CLI, the VS Code / JetBrains extensions and the desktop app, with no flags.

## How it decides

- It reads the token usage Claude Code already writes to the session transcript. Nothing is sent anywhere.
- Threshold: if the first reply of a session already read over 100k tokens, you are on a 1M window, so it hands off once a reply costs twice a fresh start (at least 200k). Otherwise it assumes 200k and hands off around 120k-140k.
- Set your own with `AUTO_HANDOFF_TOKENS=150000`.
- It asks once per session, and skips while background tasks are still running.
- Notes go to `~/.claude/handoffs` (override with `AUTO_HANDOFF_DIR`). A note is picked up by the next new or cleared session in the same folder within 7 days, once.

## A bug worth knowing about

My first version read the whole transcript into a string. One of my transcripts was 891 MB, which is past V8's maximum string length, so the hook threw, exited quietly, and did nothing on exactly the sessions that needed it most. It now reads only the first and last 4 MB. If you write your own transcript hooks, the write-up is here: https://dev.to/jota_kit/my-claude-code-hook-silently-did-nothing-an-891mb-transcript-and-v8s-string-limit-1a0d

## Uninstall

```
/plugin uninstall handoff@claude-code-handoff
```

## More

This hook is the free part of Solo Company OS, a paid kit for running several Claude Code sessions as one lead session with worker sessions: a relay between sessions, a queue for things only a human can do (logins, payments), a today panel and a watchdog for background jobs. https://cc-token-check.musunsai.workers.dev/?from=gh-handoff

MIT licensed.
