# Finished conversations

A line above the message box when a conversation no longer waits for anything, so you can see it is done and close it yourself.

It reads `La discussion et les tâches sont terminées · Vous pouvez la fermer`, with a check icon and the cross that dismisses it. When the thread works in a worktree, the detail names it: `Vous pouvez la fermer — branche feat/…`. The two French sentences are the owner's wording.

## When it shows

Three seconds after a turn ends in a thread, when all of this holds:

- the turn ended in `completed` — a failed, interrupted, step-limited or context-full turn still asks you to retry or continue;
- no approval or question card is open;
- no subagent is running;
- no background command of the thread is still running;
- the agent's final reply contains no `?`.

It goes away as soon as the thread is at work again — a new turn, a tool call, a card, a running job, a subagent — and comes back after the next turn that ends well. Dismissing it with its cross hides it for that conversation until a turn ends there again.

## Limits

- **It only tells.** A mod cannot archive or close a conversation: Werk's mod API has no archive call and no such permission. The cross is the only control, there is no "Archive" button, and the mod writes nothing anywhere.
- **No bot conversations.** Werk never archives a bot's conversation and does not draw the banner in a bot chat, so a thread a bot owns or started gets none, and the probe answers `bot-owned` there.
- **What it cannot see.** The mod API exposes no message queue, no thread reminder and no delegation state. A queued message, a scheduled reminder or an answer owed by another thread or bot can show the banner for a few seconds, until the turn that answers it starts and clears it.
- **Nothing survives a restart.** The mod keeps no state on disk: a dismissed banner can show again for an idle thread after an app restart or a mod reload.
- **One banner at a time.** Werk shows one composer banner across all mods, the most urgent first, and this one is `neutral`: another mod's banner wins.
- **The `?` test is crude.** Any question mark in the final reply — a real question, a quoted one, one in a code sample — keeps the banner off until the next turn. A miss costs nothing, a wrong banner would claim the conversation waits for nothing while it waits for an answer.
- **The branch is a name, not a state.** The detail names the worktree the thread works in — the name the user gave it, which is its branch until they rename it. Werk's mod API exposes no per-repository branch, and the mod runs no `git`, so it says nothing about commits, uncommitted changes or pushes.

## Permissions

- `ui.slots`: show the banner.
- `threads.events`: follow the thread's events, and read whether it is running or owned by a bot.
- `workspace.read`: find the worktree the thread works in.

## Check the rule

`werk_mods` with action `rpc`, id `finished-conversations`, method `why` and `{"threadId": "…"}` returns `{show, reason, detail}` without setting a banner. `reason` is `idle` when the banner would show, or one of `no-turn`, `turn-not-completed`, `approval-pending`, `subagent-running`, `job-running`, `question-asked`, `bot-owned`; `detail` is the detail line it would show, `null` when hidden. It answers the rule the banner itself follows, on the events Werk keeps in memory for a thread: a thread not loaded since the app started has none and answers `no-turn`.

`node --test` in this folder runs the tests of `decide.ts`, the rule the mod applies to a thread's events.

To install it, follow the [steps in the main README](../../README.md#install-a-mod).
