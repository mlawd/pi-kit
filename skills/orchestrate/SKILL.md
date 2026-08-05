---
name: orchestrate
description: >
  Mandatory phased workflow for every task that may change code or repository
  files. Gather context, plan, obtain explicit approval, implement, validate,
  and run a bounded warden loop. The agent must load this skill before
  writing or editing repository files.
---

# Orchestrate Code Changes

Use this workflow for every task that may modify code or repository files. The
phases are mandatory and ordered:

1. Context gathering
2. Planning
3. Explicit approval
4. Implementation
5. Validation
6. Review and remediation

Do not skip a phase because a change appears small or because the initial
request says to implement it. Never treat the initial request as approval of a
plan that has not yet been presented.

### Context and output discipline

Keep the parent context bounded so it remains available for every required phase:

- Use subagents where possible to keep context clean
- When using subagents, be specific in your ask and include the output shape you expect
- Do not repeat the work of subagents, if you require clarification ask the subagent you got the original information from

### Delegated-work completion

After delegating work, wait for its completion notification or result. Do not
use shell `sleep`, repeated status polling, or timer loops to wait. Use a status
check only when a completion notification appears to be missing, and send a
follow-up only when the result needs clarification or remediation.

## Persistent specialist delegation

When persistent specialist subagents are available, use them as follows:

- Start a new subagent for every new task that you require
- Re-use an existing subagent if the task you require is a follow up to work already done
    - e.g. If you have used `wayfinder` to explore a specific part of the codebase and need clarification, re-use the same subagent
    - If you have used `wayfinder` to explore a specific part of the codebase and need a different question answered, start a new subaget
- You may start multiple parallel subagents where required

## Phase 1: Context Gathering

Do not write code, edit files, or create a detailed implementation plan during
this phase.

Use the brainstorm skill to ensure you understand what is being asked.

For repository work, first read applicable project instructions. Delegate
codebase discovery to read-only wayfinders when they are available rather than
personally performing a broad scan. Split discovery into multiple focused
wayfinder tasks when concerns are meaningfully separable, naming each instance
by role and number. Reuse a wayfinder only to clarify or expand its prior
investigation; otherwise start a new focused instance. Ask each wayfinder for
the evidence relevant to its question, such as paths and line numbers, callers,
dependencies, tests, current behavior, and unresolved questions. Verify focused
details directly as needed.

Keep exploration progressive and bounded:

1. Start with the smallest known relevant path, symbol, or behavior.
2. For a localized change, give the wayfinder a focused question, practical path
   or tool-call limits, and an explicit stop condition.
3. Expand to callers, dependencies, tests, or architecture only when evidence or
   unresolved risk requires it.
4. Stop once scope, behavior, impact, and validation evidence are sufficient to
   plan safely.
5. Note intentionally unexplored areas only when they materially limit
   confidence or create a follow-up risk.


## Phase 2: Planning

Produce a concise implementation plan containing:

- Goal and agreed scope
- Files or components likely to change
- Ordered implementation slices
- Dependencies and serial or parallel boundaries
- Validation commands or evidence for each relevant slice
- Risks, assumptions, and unresolved questions

Do not modify repository files during planning. Resolve material open questions
before requesting approval.

## Phase 3: Explicit Approval

Present the plan and ask a direct question such as:

> Plan ready. Should I begin implementation?

Wait for an unambiguous affirmative response. Silence, the original request,
feedback on the plan, or unrelated instructions are not approval. If the user
changes the requested scope, update the context and plan and request approval
again.

Approval authorizes ordinary implementation, validation, and review-remediation
cycles within the agreed scope. Pause again before destructive operations,
material scope expansion, or decisions made ambiguous by new evidence.

## Phase 4: Implementation

Implement only the approved plan, one coherent slice at a time. Keep writes
serialized within a repository; use at most one write-capable agent at a time.
Do not overwrite unrelated user changes.

Run focused checks during implementation when useful, but complete the dedicated
validation phase before review. Track changed paths, deviations from the plan,
and remaining risks.

## Phase 5: Parallel Validation

Ask the wayfinder agent to run independent test, lint, typecheck, build, and other safe
checks concurrently in one delegated task. "Parallel validation" means those
checks may run concurrently inside one wayfinder task; it does not require
multiple wayfinder agents. The wayfinder must return only this contract:

```text
STATUS: PASS
```

or:

```text
STATUS: FAIL
FAILURES:
- command: <command>
  exit_code: <code or unknown>
  summary: <minimal actionable failure>
```

On `FAIL`, fix failures that are within the approved scope and invoke validation
again. Validation failures do not consume review attempts. If validation cannot
be made to pass without changing scope, making a destructive change, or guessing
at requirements, stop and ask the user.

Do not invoke the warden until validation passes.

## Phase 6: Review and Remediation

Scope review to the actual diff, changed files, and directly affected callers or
dependencies needed to assess the approved behavior. Do not request an unrelated
codebase audit, architectural review, cleanup, or stylistic pass. Treat findings
outside the approved impact scope as optional follow-up items rather than
blockers unless the change introduces or materially worsens a correctness or
security issue there.

After validation passes, start a focused, read-only warden (prefer the
`warden` profile with a role-and-number instance name such as `warden-1`).
Reuse the same warden only for remediation re-reviews or closely related
follow-up review rounds. Give it the approved requirements and plan, review
scope, relevant changed-file paths, and validation result. Instruct it to
inspect the repository's current files and obtain the working-tree and index
diffs itself with appropriate `git diff` commands; do not paste or require the
parent to provide the full diff. Require review of the actual current files and
diff, not an implementation report.

Request this verdict contract:

```text
VERDICT: CLEAN
```

or:

```text
VERDICT: FAIL
FINDINGS:
- severity: <severity>
  location: <file and line>
  problem: <concrete actionable defect>
  fix: <practical fix>
```

`CLEAN` means no actionable correctness, security, or maintainability findings
remain. Stylistic preferences alone are not failures.

Maintain a failed-review counter starting at zero:

1. On `CLEAN`, finish.
2. On `FAIL`, verify each finding against the current files.
3. Increment the counter once for that failed review round, regardless of the
   number of findings.
4. If the counter is less than three, fix verified findings within the approved
   scope, rerun the verification steps until it passes, and send the updated work to the
   same warden.
5. On the third `FAIL`, stop without beginning another remediation round. Ask
   the user how to proceed and include the remaining verified findings and the
   validation status.

Do not request user approval between ordinary fix, validation, and re-review
rounds. They are part of the approved workflow.

## Completion

When the review is clean, report concisely:

- What changed
- Exact files changed
- Validation performed and its result
- Review result and number of failed review rounds
- Any remaining risks or follow-up work

Distinguish validated facts from uncertainty. Never claim checks or review were
performed without evidence.
