# Engineering organisation — coordination files

Owned by the orchestrator (CTO session). Agents read these; only the orchestrator edits them, except where a file says otherwise.

| File | Responsibility |
|---|---|
| [TASK_BOARD.md](TASK_BOARD.md) | Canonical task state, owners, branches, dependency graph, statuses |
| [ISSUE_REGISTER.md](ISSUE_REGISTER.md) | Every finding (GB-F-nnn) with the issue-to-solution record |
| [TEST_EVIDENCE.md](TEST_EVIDENCE.md) | Executed commands and their actual results, per integration checkpoint |
| [RISK_REGISTER.md](RISK_REGISTER.md) | Open risks, blockers and founder decisions needed |
| [HANDOFF.md](HANDOFF.md) | Continuation state for the next session |
| `../CANONICAL_SPEC.md`, `../DECISION_LOG.md` | Owned by Team A (architecture) |
| `../audit/` | Owned by Team G (independent audit); implementers never edit it |
| `../research/`, `../design/` | Owned by Teams B and C |

Statuses: `READY → IN_PROGRESS → REVIEW → REMEDIATION → VERIFIED → INTEGRATED`, plus `BLOCKED`, `DEFERRED`, `REJECTED`.
Integration branch: `ccr-c76c623e-m374yp` (the only branch pushed). Agents work in isolated git worktrees on their own local branches; the orchestrator merges.
Commit rule: no `Co-Authored-By` or other attribution trailers (founder instruction).
