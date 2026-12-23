import { Schema } from "effect";
import { RuntimeProviderId } from "ai-factory-runtime";

export const ProjectType = Schema.Literals(["backend", "frontend"]);
export type ProjectType = typeof ProjectType.Type;

export const ProviderKind = Schema.Literals(["github", "gitlab"]);
export type ProviderKind = typeof ProviderKind.Type;

export const WorkflowMode = Schema.Literals(["project", "managed"]);
export type WorkflowMode = typeof WorkflowMode.Type;

export const WorkflowSource = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("git"),
    url: Schema.String,
    ref: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("path"),
    path: Schema.String,
  }),
]);
export type WorkflowSource = typeof WorkflowSource.Type;

export const LabelConfig = Schema.Struct({
  ready: Schema.optional(Schema.String),
  running: Schema.optional(Schema.String),
  needsInfo: Schema.optional(Schema.String),
  review: Schema.optional(Schema.String),
  done: Schema.optional(Schema.String),
});
export type LabelConfig = typeof LabelConfig.Type;

export const defaultLabels = {
  ready: "ai-ready",
  running: "ai-running",
  needsInfo: "ai-needs-info",
  review: "ai-review",
  done: "ai-done",
} as const;

export const resolveLabels = (labels: LabelConfig | undefined) => ({
  ready: labels?.ready ?? defaultLabels.ready,
  running: labels?.running ?? defaultLabels.running,
  needsInfo: labels?.needsInfo ?? defaultLabels.needsInfo,
  review: labels?.review ?? defaultLabels.review,
  done: labels?.done ?? defaultLabels.done,
});

export const TrackerConfig = Schema.Struct({
  provider: ProviderKind,
  project: Schema.String,
  baseUrl: Schema.optional(Schema.String),
  tokenEnv: Schema.optional(Schema.String),
  labels: Schema.optional(LabelConfig),
});
export type TrackerConfig = typeof TrackerConfig.Type;

export const PrConfig = Schema.Struct({
  draft: Schema.Boolean,
  autoMerge: Schema.Boolean,
});
export type PrConfig = typeof PrConfig.Type;

export const ScmConfig = Schema.Struct({
  provider: Schema.optional(ProviderKind),
  project: Schema.optional(Schema.String),
  baseUrl: Schema.optional(Schema.String),
  remote: Schema.optional(Schema.String),
  branchPrefix: Schema.optional(Schema.String),
  pr: Schema.optional(PrConfig),
});
export type ScmConfig = typeof ScmConfig.Type;

export const RuntimeTarget = Schema.Struct({
  provider: RuntimeProviderId,
  model: Schema.optional(Schema.String),
  agent: Schema.optional(Schema.String),
});
export type RuntimeTarget = typeof RuntimeTarget.Type;

export const RuntimeRoles = Schema.Struct({
  design: Schema.optional(RuntimeTarget),
  implement: Schema.optional(RuntimeTarget),
  review: Schema.optional(RuntimeTarget),
});
export type RuntimeRoles = typeof RuntimeRoles.Type;

export const RuntimeConfig = Schema.Struct({
  provider: RuntimeProviderId,
  model: Schema.optional(Schema.String),
  agent: Schema.optional(Schema.String),
  timeoutMinutes: Schema.optional(Schema.Number),
  roles: Schema.optional(RuntimeRoles),
});
export type RuntimeConfig = typeof RuntimeConfig.Type;

const McpServerShape = Schema.Struct({
  command: Schema.optional(Schema.String),
  args: Schema.optional(Schema.Array(Schema.String)),
  env: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  cwd: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
  headers: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  enabled: Schema.optional(Schema.Boolean),
});

export const McpServerConfig = McpServerShape.pipe(
  Schema.check(
    Schema.makeFilter((server: typeof McpServerShape.Type) => {
      const hasCommand = server.command !== undefined;
      const hasUrl = server.url !== undefined;
      if (hasCommand === hasUrl) {
        return "An MCP server must define exactly one of `command` or `url`";
      }
      if (
        server.url !== undefined &&
        !/^https?:\/\//.test(server.url)
      ) {
        return "An MCP server `url` must start with http:// or https://";
      }
      if (
        server.command !== undefined &&
        server.command.trim().length === 0
      ) {
        return "An MCP server `command` must not be empty";
      }
      return undefined;
    }),
  ),
);
export type McpServerConfig = typeof McpServerConfig.Type;

export const McpConfig = Schema.Struct({
  servers: Schema.Record(Schema.String, McpServerConfig),
});
export type McpConfig = typeof McpConfig.Type;

export const ChecksConfig = Schema.Struct({
  engineering: Schema.optional(Schema.Array(Schema.String)),
  documentation: Schema.optional(Schema.Array(Schema.String)),
});
export type ChecksConfig = typeof ChecksConfig.Type;

export const LimitsConfig = Schema.Struct({
  maxAttempts: Schema.optional(Schema.Number),
  maxParallel: Schema.optional(Schema.Number),
});
export type LimitsConfig = typeof LimitsConfig.Type;

export const WorkflowConfig = Schema.Struct({
  mode: WorkflowMode,
  source: Schema.optional(WorkflowSource),
  packs: Schema.Array(Schema.String),
});
export type WorkflowConfig = typeof WorkflowConfig.Type;

export const ProjectConfig = Schema.Struct({
  version: Schema.Literal(1),
  project: Schema.Struct({
    name: Schema.String,
    type: ProjectType,
    defaultBranch: Schema.String,
  }),
  workflow: WorkflowConfig,
  tracker: TrackerConfig,
  scm: Schema.optional(ScmConfig),
  runtime: RuntimeConfig,
  mcp: Schema.optional(McpConfig),
  checks: Schema.optional(ChecksConfig),
  limits: Schema.optional(LimitsConfig),
});
export type ProjectConfig = typeof ProjectConfig.Type;

export const defaultTokenEnv = (provider: ProviderKind): string =>
  provider === "github" ? "GITHUB_TOKEN" : "GITLAB_TOKEN";

export const resolveTokenEnv = (tracker: TrackerConfig): string =>
  tracker.tokenEnv ?? defaultTokenEnv(tracker.provider);

export const resolveScm = (config: ProjectConfig) => ({
  provider: config.scm?.provider ?? config.tracker.provider,
  project: config.scm?.project ?? config.tracker.project,
  baseUrl: config.scm?.baseUrl ?? config.tracker.baseUrl,
  remote: config.scm?.remote ?? "origin",
  branchPrefix: config.scm?.branchPrefix ?? "ai/",
  pr: {
    draft: config.scm?.pr?.draft ?? true,
    autoMerge: config.scm?.pr?.autoMerge ?? false,
  },
});

export const resolveLimits = (config: ProjectConfig) => ({
  maxAttempts: config.limits?.maxAttempts ?? 3,
  maxParallel: config.limits?.maxParallel ?? 2,
});

export const resolveChecks = (config: ProjectConfig) => ({
  engineering: config.checks?.engineering ?? [],
  documentation: config.checks?.documentation ?? [],
});

export const resolveRuntimeTarget = (
  config: ProjectConfig,
  role: "design" | "implement" | "review",
): RuntimeTarget => {
  const roleTarget = config.runtime.roles?.[role];
  return {
    provider: roleTarget?.provider ?? config.runtime.provider,
    ...(roleTarget?.model ?? config.runtime.model) !== undefined
      ? { model: roleTarget?.model ?? config.runtime.model }
      : {},
    ...(roleTarget?.agent ?? config.runtime.agent) !== undefined
      ? { agent: roleTarget?.agent ?? config.runtime.agent }
      : {},
  };
};

export const packsForProjectType = (
  type: ProjectType,
): ReadonlyArray<string> => ["common", type];

export const runtimeProvidersInConfig = (
  config: ProjectConfig,
): ReadonlyArray<RuntimeProviderId> => {
  const values = new Set<RuntimeProviderId>([config.runtime.provider]);
  for (const role of Object.values(config.runtime.roles ?? {})) {
    if (role !== undefined) {
      values.add(role.provider);
    }
  }
  return [...values];
};
