# ai-factory

An agent-workflow factory built around
[basic-skills](https://github.com/AndrewGanzha/basic-skills):
per-project configuration, a headless execution pipeline, independent review,
and pull requests that a human merges.

This repository contains two packages:

| Package | Purpose |
| --- | --- |
| `ai-factory` | CLI, project configuration, initialization, doctor, and (later) the task pipeline and GitHub/GitLab connectors |
| `ai-factory-runtime` | Agent runtime provider detection and (later) headless adapters for DSH, OpenCode, and oh-my-pi |

## Current status

The first vertical slice is implemented: **`ai-factory init` and
`ai-factory doctor`**.

- `init` detects the git repository, GitHub/GitLab provider, default branch,
  project type, candidate checks, existing basic-skills workflow assets, and
  installed runtimes.
- It writes a validated `.ai-factory.yaml`, adds `.ai-factory/` to the local
  git exclude file, and supports both an interactive wizard and
  non-interactive flags.
- `doctor` validates the config, git repository, workflow availability,
  runtimes, tracker token and (optionally) API access, check lists, MCP
  configuration, and delivery defaults.
- The project type (`backend` or `frontend`) always installs the `common`
  skills pack plus the matching domain pack.
- MCP servers are configured once per project in a neutral format; adapters
  for DSH, OpenCode, and oh-my-pi are the next runtime milestone.

Task execution (worktrees, `implement` / `verify` / `review`, commits, PR
creation, and tracker intake) is not implemented yet. The task contract will
carry a required `docs` flag so documentation work is requested per task
rather than inferred from labels.

## Requirements

- Node.js 22.19 or newer
- pnpm 10
- git

## Development

```bash
pnpm install
pnpm build
pnpm test
pnpm typecheck
```

Run the CLI from the repository:

```bash
node packages/ai-factory/dist/cli.js init
node packages/ai-factory/dist/cli.js doctor
```

For source-only development:

```bash
pnpm dev -- init
```

## Quick start in a project

```bash
cd path/to/your-project
ai-factory init
ai-factory doctor
```

The wizard:

1. Detects the git remote, provider, project path, branch, project type,
   candidate checks, workflow assets, and runtimes.
2. Asks for the tracker/SCM provider, project type, default runtime and
   optional review runtime, workflow mode, checks, and MCP servers.
3. Shows the resulting YAML and asks for confirmation before writing.

Non-interactive example:

```bash
ai-factory init --yes \
  --tracker github \
  --project acme/example \
  --project-type backend \
  --runtime opencode \
  --workflow-mode managed \
  --mcp-config ./mcp.yaml
```

Use `--dry-run` to print the plan without writing. Init refuses to overwrite an
existing `.ai-factory.yaml`.

## Project types and skills

| Project type | Packs |
| --- | --- |
| `backend` | `common`, `backend` |
| `frontend` | `common`, `frontend` |

`common` is always included. The packs come from the
[basic-skills](https://github.com/AndrewGanzha/basic-skills) repository.

## Workflow modes

- **`project`** — the repository already contains the basic-skills assets for
  every configured runtime (for example `.dsh/skills`, `.opencode/...`, or
  `.omp/...`, plus `AGENTS.md`). Init does not modify them.
- **`managed`** — the repository does not need basic-skills committed. The
  config pins a source and a ref; the factory materializes the selected packs
  into each isolated worktree at run time.

Init defaults to `project` when the workflow is complete and `managed`
otherwise. A managed git source is attempted to be pinned to a commit SHA;
when resolution is not possible, the unresolved ref is kept and `doctor`
reports a warning.

## MCP servers

MCP servers live in `.ai-factory.yaml` under `mcp.servers`:

```yaml
mcp:
  servers:
    context7:
      url: https://mcp.context7.com/mcp
    playwright:
      command: npx
      args: ["-y", "@playwright/mcp@latest"]
    github:
      command: npx
      args: ["-y", "@modelcontextprotocol/server-github"]
      env:
        GITHUB_PERSONAL_ACCESS_TOKEN: "{env:GITHUB_TOKEN}"
```

Use `{env:NAME}` for secrets. Init never stores token values. The interactive
wizard offers a small catalogue (Context7, Playwright, filesystem, GitHub) and
lets you add custom HTTP or stdio servers. `--mcp-config` accepts a YAML/JSON
file in the same shape.

Runtime-specific translation is planned in `ai-factory-runtime`:

- OpenCode receives an `OPENCODE_CONFIG_CONTENT` override.
- DSH receives a generated `--patch` YAML overlay.
- oh-my-pi receives a worktree-local `.mcp.json` (removed after the run).

## Security and safety

- No tokens or secrets are written to the configuration.
- Init does not execute project scripts; it only reads files to suggest
  checks.
- Existing configuration is never overwritten.
- Worktrees and MCP injection will keep all generated files out of commits.
- Auto-merge defaults to `false`; PRs are for human review and merge.

## Development layout

```text
packages/
|-- ai-factory/             # CLI + core library
|-- ai-factory-runtime/     # provider detection and runtime adapters
docs/architecture.md        # design and roadmap
examples/.ai-factory.yaml   # annotated config example
test/                       # unit and integration tests
```

## Next milestones

The detailed, task-by-task list with acceptance criteria is in
[docs/backlog.md](docs/backlog.md).

1. Headless runtime adapters and MCP translation.
2. Worktree lifecycle, task state, `implement` → `verify` → `review`.
3. The task-level `docs` flag and documentation checks.
4. GitHub/GitLab issue intake, comments, labels, and draft PR/MR creation.
5. Workflow materialization for `managed` projects.
