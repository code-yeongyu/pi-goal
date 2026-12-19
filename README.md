# pi-goal

Persistent `/goal` support for pi. The extension ports the useful parts of Codex goal mode into a pi package: a session-scoped goal store, Codex-style TUI footer indicator, hidden continuation prompts, token/time accounting, and agent-callable tools.

## Installation

```bash
pi install npm:pi-goal
```

For local development:

```bash
pi -e ./src/index.ts
```

## Commands

```bash
/goal <objective>
/goal
/goal pause
/goal resume
/goal clear
```

Goals are stored under Pi's active session directory, keyed by session id. If Pi is launched without a persisted session, the extension falls back to `$PI_CODING_AGENT_DIR/extensions/pi-goal/...`. That means `PI_CODING_AGENT_DIR=$HOME/.senpi/agent` keeps goal state under `~/.senpi/agent/...` even when pi is launched from a workspace such as `~/local-workspaces/senpi-mono`.

## Agent Tools

- `create_goal({ objective })` creates a new active goal. Objectives are limited to 4,000 characters; oversized objectives are truncated with the full text saved beside the goal store.
- `update_goal({ status: "complete" })` marks the current goal complete.
- `update_goal({ status: "blocked", reason })` records a repeated blocking condition and its reason.
- `get_goal({})` returns the current goal summary.

Statuses are `active`, `paused`, `blocked`, and `complete`. Pause and resume remain user/system controlled.

## TUI Behavior

When a goal exists, pi keeps the normal footer information and renders the Codex-style goal indicator on the bottom-right footer line: `Pursuing goal (...)`, `Goal paused (/goal resume)`, `Goal blocked`, or `Goal achieved (...)`. The older below-editor goal widget is cleared.

On session start, after `/goal <objective>`, after `/goal resume`, and after every agent turn that leaves the goal `active`, the extension queues Codex's goal continuation prompt as hidden model-visible context. The objective is XML-escaped and wrapped as untrusted user data so it does not become higher-priority instructions.

## Blocked goals

Use `update_goal` with `status: "blocked"` only after the same blocking condition has recurred for at least three consecutive goal turns. A resumed goal starts a fresh audit; do not block a goal merely because work is hard, slow, or uncertain.

If an active turn ends with `ctx.signal.aborted`, pi-goal records `user interrupted the turn` and suppresses continuation. A blocked goal stays blocked until the user explicitly `/goal resume`s, replaces, or clears it. Unrelated user prompts and goal-continuation messages do not resume it. Continuation prompts label the objective as untrusted goal data rather than user-provided data, because `create_goal` may store a model-inferred objective. The published extension API exposes no abort source, so this `ctx.signal` heuristic cannot distinguish user-initiated aborts from system aborts and may label a non-user abort as `user interrupted the turn`. Follow-up: upstream an `aborted` flag and abort-source field in the published extension API.

## Development

```bash
bun install --frozen-lockfile
bun run check
bun run test
npm pack --dry-run --ignore-scripts
```

For an npm checkout, `npm ci` uses `package-lock.json` instead of `bun.lock`. Development checks and lint regression tests require Bun 1.5.0 with either package manager. Installing the published extension does not require Bun.

```bash
npm ci
npm run check
npm test
```

`bun run check` runs TypeScript 7.1.2 (`tsc --noEmit`), `bun lint --no-script --type-aware` and `bun fmt --no-script --check`. Bun loads the five no-excuse rules from `scripts/no-excuse.ts` through `.oxlintrc.json`. `scripts/preset.ts` uses the same Bun syntax tree for identity `flatMap` callbacks, mismatched case comparisons and `this` in static members. No separate checker is needed.

`test/lint.test.ts` checks the migration from the previous recommended preset. It asserts the diagnostic IDs for explicit `any`, non-null assertions, value imports of types, `let` instead of `const`, and representative preset violations. It also checks that bare Node imports, literal member keys, control-character regexes and empty interfaces remain allowed. Declaration files are exempt from the five no-excuse rules only.

### Packaging

Keep `pi.extensions` pointing to `src/index.ts` and the Pi and TypeBox peer ranges independent of the development pins. Before a release, check both lockfiles in separate clean checkouts and inspect `npm pack --dry-run --ignore-scripts`. The package should contain the TypeScript sources, `SKILL.md`, package metadata, README, changelog and license only. CI checks packages but does not publish them.

## Related

- [senpi](https://github.com/code-yeongyu/senpi) — the fork/runtime these extensions are extracted from.
- [Ultraworkers Discord](https://discord.gg/PUwSMR9XNk) — community link from the senpi README.
- [Dori](https://sisyphuslabs.ai) — the product powered by senpi under the hood.
