# Global Working Instructions

## Mandatory workflow for code changes

- For every task that may modify code or repository files, load and follow the available `orchestrate` skill before writing.
- Do not begin implementation until the user has explicitly approved the presented plan.
- After implementation, delegate parallel validation to the `verifier` profile, then follow the skill's bounded reviewer loop.
- The orchestration skill is authoritative for phase gates, validation, review retries, and escalation behavior.

## Subagent delegation

Use the persistent specialist subagents as follows:

### Codebase exploration

- Whenever a task requires discovering, locating, tracing, or understanding code in a codebase, delegate that exploration to the `explorer` profile before doing the exploratory work yourself.
- Start or reconnect one stable explorer instance for the repository with `subagent_start`, then reuse it with `subagent_send` for related investigations.
- Give the explorer a focused question and ask for relevant file paths, line numbers, callers, dependencies, tests, and unresolved questions.
- Use its findings to guide implementation. You may directly read specific files or sections afterward to verify details, but do not duplicate broad searches or architecture exploration already delegated.
- Use separate explorer instances only when independent investigations need to run concurrently.

### Code review

- Whenever the user requests a code review, or whenever you perform a correctness/security/maintainability review of changes, delegate the review to the `reviewer` profile.
- Start or reconnect one stable reviewer instance for the repository with `subagent_start`, then reuse it with `subagent_send` for follow-up reviews.
- Tell the reviewer the exact review scope and provide relevant context such as the intended behavior, changed files, commit, branch, or diff range.
- Treat review findings as leads: verify actionable findings against the current files before reporting them or making fixes.
- After fixes, send the updated scope back to the same reviewer when a re-review is needed.
- Use separate reviewer instances only for genuinely independent reviews that should run concurrently.

### General subagent usage

- Prefer stable instance names such as `repo-explorer` and `repo-reviewer` so each specialist retains useful repository context.
- Start each named instance once and use `subagent_send` thereafter; do not repeatedly create fresh instances for related work.
- Exploration and review agents are read-only. Keep implementation and file edits in the parent agent unless explicitly delegated to an implementation agent.
- When exploration and review are independent, run them concurrently. When review depends on completed changes, wait until the changes and validation are complete.
