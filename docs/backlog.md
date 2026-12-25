# Backlog

Concrete tasks for continuing ai-factory. Each task has an ID, dependencies,
and acceptance criteria so a human or an agent can pick it up without
reconstructing the whole conversation.

Status legend:

- `[x]` done
- `[ ]` todo
- `[~]` in progress
- `[!]` blocked

Priority order is the order of milestones. Do not start a later milestone
before its dependencies are done unless the task explicitly says otherwise.

## Current state

The first vertical slice is implemented and pushed:

- [x] **M0.1** Effect 4 workspace with `ai-factory` and `ai-factory-runtime`.
- [x] **M0.2** Versioned `.ai-factory.yaml` schema, validation, defaults, and
  YAML round-trip.
- [x] **M0.3** `init` detection: git root, remotes, GitHub/GitLab, project path,
  default branch, project type, candidate checks, workflow assets, runtimes.
- [x] **M0.4** Project type selection (`backend` / `frontend`) and packs:
  `common` is mandatory, plus the matching domain pack.
- [x] **M0.5** `init` interactive wizard, `--yes`, `--dry-run`, idempotent
  create, local git exclude update.
- [x] **M0.6** Neutral MCP config, catalogue, custom HTTP/stdio entry,
  `--mcp-config` file input, secret placeholder validation.
- [x] **M0.7** `ai-factory-runtime` provider metadata and probes for `dsh`,
  `opencode`, `omp`.
- [x] **M0.8** `doctor` for config, git, workflow, runtimes, tokens, optional
  online tracker access, checks, MCP, delivery, and limits.
- [x] **M0.9** 34 tests, `tsc`, `tsup` build, and end-to-end init/doctor smoke
  test on a temporary repository.

Known gaps from M0:

- [ ] **M0.10** Exercise the interactive wizard in a real TTY on Windows and
  fix any prompt/navigation issues. `init --yes` is covered by tests.
- [ ] **M0.11** Import MCP servers from existing runtime configs
  (`opencode.json`, `.mcp.json`) during init.
- [ ] **M0.12** Optional explicit workflow installation
  (`--install-workflow` or `ai-factory workflow install`) beyond `project` and
  `managed` modes.

## M1 — Runtime adapters and MCP translation

Goal: run one stage of an agent headlessly through any configured provider and
get a machine-readable report back. No task state or git worktrees are needed
in this milestone.

- [x] **R1 — Runtime run contract**
  - Add a provider-independent `AgentRuntime.run` (or `RuntimeRun`) contract to
    `ai-factory-runtime`.
  - Request: workspace directory, prompt/message, role, model, agent,
    timeout, cancellation, MCP config, environment additions.
  - Result: exit code, final message, stdout/stderr or log path, duration,
    timeout flag, and provider metadata.
  - Define explicit provider capability flags (headless run, model selection,
    MCP injection).
  - Acceptance: public types and a fake runtime test; no dependency on
    `ai-factory` task/tracker types.

- [x] **R2 — Structured agent report**
  - Define the `ai-factory` report JSON block: `status`
    (`done` / `needs-info` / `blocked`), `summary`, `questions`,
    `verification`, `findings`.
  - Parse the last fenced `ai-factory` block; ignore quoted examples and
    unrelated JSON.
  - Turn missing/invalid reports into an explicit failure, not a success.
  - Acceptance: unit tests for valid, missing, malformed, and
    `needs-info` reports.

- [ ] **R3 — MCP translation**
  - Neutral server config to DSH: generated `--patch` YAML with
    `@deepseek-ai/dsh-mcp-client` entries; translate `{env:VAR}` to safe
    `process.env` expressions, never literal secrets.
  - Neutral server config to OpenCode: `OPENCODE_CONFIG_CONTENT` override;
    support the installed v1 top-level `mcp` shape and v2 `mcp.servers`.
  - Neutral server config to oh-my-pi: worktree-local `.mcp.json` with
    `mcpServers`; convert `{env:VAR}` to `${VAR}`; remove or restore it after
    the run.
  - Acceptance: snapshot tests for all three translations, stdio and HTTP,
    env/header placeholders; generated files are excluded from commits.

- [ ] **R4 — DSH headless adapter**
  - Use `dsh headless` with task input (stdin where possible),
    `--approval-policy never`, configured permission mode, and `--add-dir` for
    the repository git metadata when required.
  - Pass a generated `--patch` for MCP.
  - Detect model/profile limitations: `dsh headless` has no `--model` flag in
    the current CLI, so model selection must come from the profile or a
    documented overlay.
  - Acceptance: fake executable integration test; real smoke test when DSH is
    installed; timeout/cancel behavior covered.

- [ ] **R5 — OpenCode headless adapter**
  - Use `opencode run` with configured agent/model, JSON events where useful,
    and auto-approval appropriate for an isolated workspace.
  - Inject MCP through `OPENCODE_CONFIG_CONTENT`.
  - Resolve the executable on Windows (`opencode.cmd`/PATH) without shell
    injection of user prompts.
  - Acceptance: fake executable test; real smoke test when OpenCode is
    installed.

- [ ] **R6 — oh-my-pi headless adapter**
  - Use `omp -p` with model/profile and an explicit non-interactive policy;
    decide session persistence and cost/time limits.
  - Inject MCP through a temporary worktree `.mcp.json`.
  - Acceptance: fake executable test; real smoke test when OMP is installed.

- [ ] **R7 — `doctor` runtime readiness**
  - Extend provider probes from "binary + version" to headless readiness
    checks where cheap.
  - Report provider-specific remedy text.
  - Acceptance: doctor tests for available, missing, and broken runtime CLIs.

## M2 — Task model and local pipeline

Goal: `ai-factory run` takes one task in the current repository, creates an
isolated worktree, implements and reviews it, runs checks, and commits the
result locally. Trackers and PRs are not required yet.

- [ ] **T1 — Task schema with required `docs` flag**
  - Fields: id, title, description, `docs: boolean`, source, status, branch,
    worktree, attempts, stage reports, timestamps, error.
  - The docs flag is part of the task payload; it is not inferred from tracker
    labels. Decide how issue intake will pass it (CLI `--docs` in M3).
  - Acceptance: schema tests and serialization round-trip.

- [ ] **T2 — Durable state and logs**
  - Store task state under `.ai-factory/state/tasks/<id>.json`.
  - Store stage logs under `.ai-factory/logs/<id>/` with stdout/stderr and
    report artifacts.
  - Atomic writes and resumable states.
  - Acceptance: state transitions tested on a temp repository.

- [ ] **T3 — Worktree and branch lifecycle**
  - Create a branch per task from the configured base branch; create one
    worktree per task under `.ai-factory/worktrees/<id>`.
  - Ensure `.ai-factory/` is excluded and never staged.
  - Cleanup policy: remove on success unless `--keep-worktree`, keep on failure.
  - Acceptance: integration tests for create/reuse/cleanup and dirty main
    checkout.

- [ ] **T4 — Stage prompts based on basic-skills**
  - Reuse the `basic-skills` process for `design`, `implement`, and `review`
    without copying its rules into the factory config.
  - Provide short prompts plus task/contract references; avoid giant inline
    task bodies by using task files inside the worktree.
  - Acceptance: prompt snapshot tests and a documented mapping from stages to
    skill names/packs.

- [ ] **T5 — Pipeline: implement → verify → review**
  - Implement retries and the `needs-info` / `blocked` terminal states.
  - Run engineering checks always; run documentation checks only when the task
    `docs` flag is true. A docs-only task may skip engineering checks only if
    the task contract says so.
  - Review uses the configured review role; blocking findings feed back into
    implement.
  - Bounded by `limits.maxAttempts`, timeout, and (when available) cost.
  - Acceptance: fake-runtime pipeline tests for success, needs-info, check
    failure, review rejection, and retry exhaustion.

- [ ] **T6 — Check runner**
  - Execute configured commands in the worktree, capture logs, and report
    each check separately.
  - Never run project scripts during `init`; only during a task.
  - Acceptance: tests with a passing and failing check command.

- [ ] **T7 — Commit policy**
  - Agents do not commit; the factory commits after green checks and review.
  - Exclude generated config/prompt/MCP files; commit message includes task
    id/title.
  - Acceptance: tests confirm `.ai-factory/`, generated prompts, and runtime
    MCP files are absent from commits.

- [ ] **T8 — Local run CLI**
  - `ai-factory run --task "..." [--docs] [--type ...] [--keep-worktree]`.
  - `--dry-run` shows the resolved task, runtime role, worktree, and checks.
  - Report branch, commit, changed files, and actual verification results.
  - Acceptance: CLI tests with a fake runtime; one real smoke run.

- [ ] **T9 — Managed workflow materialization**
  - Fetch the pinned basic-skills source, cache it, materialize the selected
    packs for the runtime into the worktree, and keep them out of commits.
  - Verify the selected `common` + domain packs exist; fail with a clear
    message when a pack or skill is missing.
  - Acceptance: tests for git source, local path source, cache reuse, and
    missing pack errors.

## M3 — GitHub and GitLab

Goal: a task can come from an issue and the result becomes a draft PR/MR for a
human to merge. `autoMerge` must remain off by default.

- [ ] **C1 — Connector interfaces**
  - Tracker: read issue, list ready issues, comment, set labels, check labels.
  - SCM: push branch, create draft PR/MR, find/reuse PR for a branch.
  - Keep GitHub and GitLab behind one interface; auth comes from env.
  - Acceptance: contract tests with a fake connector.

- [ ] **C2 — GitHub REST connector**
  - Implement issue read/comment/labels and draft PR creation via REST.
  - Derive the API URL from `tracker.baseUrl` for GitHub Enterprise.
  - Acceptance: HTTP-mocked tests; no `gh` binary required.

- [ ] **C3 — GitLab REST connector**
  - Implement issue read/comment/labels and draft MR creation via REST,
    including nested group project paths.
  - Acceptance: HTTP-mocked tests; no `glab` binary required.

- [ ] **C4 — Issue intake**
  - `ai-factory run --issue <number>` and a queue command for `ready` tasks.
  - Pass the task docs flag explicitly (`--docs` or a task-side field); do not
    infer it from labels.
  - Map `needs-info` questions to issue comments and update labels.
  - Acceptance: integration tests with fake tracker; rate-limit and auth
    failures produce actionable messages.

- [ ] **C5 — Delivery**
  - Push the task branch, open a draft PR/MR, link it on the issue, and stop.
  - Keep human merge mandatory; do not implement auto-merge.
  - Acceptance: mocked tests confirm draft flag, target branch, and labels.

## M4 — Productization

- [ ] **P1 — Queue and parallel workers**
  - Multiple tasks with `maxParallel`, locking, retries, and a durable queue.
- [ ] **P2 — Optional design/triage/decomposition**
  - Use the basic-skills design/tickets flow when the task is ambiguous;
    avoid forcing it for small changes.
- [ ] **P3 — Observability**
  - Per-task durations, retries, token/cost data where the runtime exposes it,
    and a summary command.
- [ ] **P4 — Eval/golden tasks**
  - A small set of repeatable tasks to catch regressions in prompts, review,
    and adapters.
- [ ] **P5 — CI**
  - Build, typecheck, and tests on push/PR; keep Windows in the matrix because
    the runtime CLIs are Windows-sensitive.
- [ ] **P6 — Publishing**
  - `publish:runtime` and `publish:factory` scripts using `pnpm publish`.
  - Publish runtime first, then factory; verify `workspace:*` is replaced and
    that installing only `ai-factory` pulls the runtime package.
- [ ] **P7 — User documentation**
  - End-to-end guide from init to PR, troubleshooting, Windows notes, and a
    clear statement of which agent CLIs must be installed separately.
- [ ] **P8 — Security review**
  - Prompt-injection boundaries, secret redaction, filesystem/tool
    permissions, and generated-file exclusion checks.

## Open decisions

- How issue intake passes the task docs flag: CLI `--docs` is the default;
  a task-side field is required by the contract.
- Whether docs-only tasks skip engineering checks, and how that is expressed
  in the task contract.
- DSH model selection: profile-based versus a generated overlay.
- Session policy for OMP and OpenCode: reuse a session between stages or keep
  each stage isolated.
- If ai-factory is published before the pipeline is complete, mark the npm
  package as prerelease and document which commands are stable.
