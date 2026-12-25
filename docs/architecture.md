# Architecture

## Goal

`ai-factory` turns defined tasks into reviewed pull requests while keeping the
process from `basic-skills`:

```text
issue / task flag
      |
      v
  intake + triage  ---> needs-info (question, human decision)
      |
      v
  optional design / decomposition
      |
      v
  isolated worktree per task
      |
      +-- implement   (runtime role: design / implement / review)
      +-- verify      (project-defined checks)
      +-- review      (independent role; not the implementer)
      +-- deliver     (commit, push, draft PR/MR)
      |
      v
  human review and merge
```

The factory owns deterministic orchestration: state, isolation, retries,
gates, and audit logs. The agent owns judgement inside a stage.

## Packages

The repository is a pnpm workspace with two packages.

### `ai-factory`

The CLI and core library. It contains:

- the versioned `.ai-factory.yaml` schema (`config/schema.ts`);
- config loading, validation, and serialization (`config/store.ts`);
- project detection (`init/detect.ts`);
- initialization planning and application (`init/planner.ts`);
- the interactive wizard (`init/wizard.ts`);
- the doctor (`doctor/doctor.ts`);
- the structured agent report contract and its fenced-block parser
  (`report/`);
- the Effect CLI entry point (`cli.ts`).

### `ai-factory-runtime`

The provider boundary. At present it contains:

- provider metadata for `dsh`, `opencode`, and `omp`;
- explicit capability flags (headless run, model selection, MCP injection);
- a `RuntimeCommandRunner` service;
- `probeRuntime` to detect an executable and its version;
- the provider-independent `AgentRuntime` service with a `run` request/result
  contract (workspace, prompt, role, model, agent, timeout, cancellation, MCP
  config, environment additions).

The runtime package must not know about tasks, trackers, prompts, or
`basic-skills`. Its next job is to run one stage headlessly through the
provider adapters and translate the neutral MCP configuration for the selected
provider.

## Effect conventions

The project uses Effect 4 (`effect@4.2.2`):

- `effect/cli` for the command tree and prompts;
- `effect` Schema for domain models and validation;
- `Context.Service` for runtime command execution and other services;
- tagged errors for user-facing failures;
- Vitest for tests.

Node platform services are provided at the CLI edge with
`@effect/platform-node`'s `NodeServices.layer`.

## Configuration

See [examples/.ai-factory.yaml](../examples/.ai-factory.yaml).

The root fields are:

| Field | Meaning |
| --- | --- |
| `version` | schema version, currently `1` |
| `project` | name, `backend`/`frontend` type, default branch |
| `workflow` | `project` or `managed` basic-skills mode, source, packs |
| `tracker` | GitHub/GitLab project, optional self-hosted base URL, token env name, status labels |
| `scm` | optional provider/project override, remote, branch prefix, draft/human-merge PR policy |
| `runtime` | default provider, optional model/agent, role overrides, timeout |
| `mcp` | neutral MCP server definitions |
| `checks` | engineering and documentation check commands |
| `limits` | attempts and parallelism |

Secrets are only referenced as `{env:VAR}`. The config never contains tokens.

## Initialization

`ai-factory init` is a plan-then-apply operation:

1. **Detect** — git root, remotes, provider, project path, branch, project
   type, checks, existing workflow, and available runtimes.
2. **Ask or resolve** — interactive prompts, or flags with `--yes`.
3. **Plan** — build a `ProjectConfig` and an `InitPlan` with actions and
   warnings.
4. **Confirm** — print the YAML and planned changes.
5. **Apply** — update the local git exclude file and atomically create the
   config.

Init is idempotent: a valid existing config stops initialization. It never
overwrites files and never accepts token values on the command line.

## Workflow modes

`project` mode uses the basic-skills assets already committed to the target
repository. `managed` mode stores a source (git or local path), a ref, and the
selected packs; the runtime stage will materialize the selected packs into a
worktree without touching the main checkout.

The `common` pack is mandatory. The project type adds `backend` or `frontend`.

## Agent reports

Every stage ends with a fenced `ai-factory` JSON block. The parser takes the
last top-level block, ignores examples inside block quotes or other fences, and
requires all five fields: `status`, `summary`, `questions`, `verification`, and
`findings`. A missing or invalid report is an explicit failure, never a
successful stage. `status: "needs-info"` requires at least one question.

## Task documentation flag

Documentation work is a property of a task, not an inferred label: the task
payload carries a required `docs` boolean. Init stores separate
`checks.engineering` and `checks.documentation` lists. The future pipeline runs
documentation checks when the flag is set and the task touches documentation.

## Planned pipeline stages

- **intake** — read a task or issue and its `docs` flag;
- **design** (optional) — contract and decomposition via `design` /
  `to-tickets`;
- **implement** — test-first vertical slices, guided by `basic-skills`;
- **verify** — configured engineering and/or documentation checks;
- **review** — independent role and, ideally, an independent runtime/model;
- **deliver** — commit, push, draft PR/MR; merge is always human.

## Delivery

GitHub and GitLab are selected per project. The tracker and SCM providers are
independent fields. Authentication will use environment variables and REST
APIs; no `gh`/`glab` binary is required. The API URL is derived from the
provider and an optional self-hosted `baseUrl`.

## Safety properties

- tasks run in separate worktrees and branches;
- generated control files live under `.ai-factory/` and are not committed;
- agents do not commit or push; the factory commits after checks pass;
- prompt-injection boundaries treat issue text as data;
- `autoMerge` defaults to `false`;
- retries, time, and cost are bounded per task.
