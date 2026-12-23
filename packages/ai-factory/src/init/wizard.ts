import { Effect } from "effect";
import { Prompt } from "effect/cli";
import {
  RuntimeCommandRunner,
  type RuntimeProviderId,
} from "ai-factory-runtime";
import {
  defaultTokenEnv,
  type McpServerConfig,
  type ProjectType,
  type ProviderKind,
} from "../config/schema";
import {
  DEFAULT_WORKFLOW_SOURCE_URL,
  finalizeAnswers,
  workflowAvailableFor,
  type AnswerInputs,
} from "./answers";
import { InitAbortedError, type InitError } from "./errors";
import type { InitFlags } from "./flags";
import {
  isValidMcpName,
  loadMcpServersFile,
  mcpCatalog,
} from "./mcp";
import type { DetectedProject, InitAnswers } from "./types";

const providerChoices = (
  detected: ProviderKind | undefined,
): ReadonlyArray<{
  readonly title: string;
  readonly value: ProviderKind;
  readonly description: string;
}> => {
  const choices = [
    {
      title: "GitHub",
      value: "github" as const,
      description: "GitHub issues and pull requests",
    },
    {
      title: "GitLab",
      value: "gitlab" as const,
      description: "GitLab issues and merge requests",
    },
  ];
  if (detected === "gitlab") {
    return [...choices].reverse();
  }
  return choices;
};

const projectTypeChoices = (
  detected: ProjectType | undefined,
): ReadonlyArray<{
  readonly title: string;
  readonly value: ProjectType;
  readonly description: string;
}> => {
  const choices = [
    {
      title: "Backend",
      value: "backend" as const,
      description: "common + backend skill packs",
    },
    {
      title: "Frontend",
      value: "frontend" as const,
      description: "common + frontend skill packs",
    },
  ];
  if (detected === "frontend") {
    return [...choices].reverse();
  }
  return choices;
};

const runtimeChoices = (
  detected: DetectedProject,
): ReadonlyArray<{
  readonly title: string;
  readonly value: RuntimeProviderId;
  readonly description: string;
}> => {
  return [...detected.runtimes]
    .sort((left, right) => Number(right.available) - Number(left.available))
    .map((runtime) => ({
      title: `${runtime.provider}${
        runtime.version === undefined ? "" : ` ${runtime.version}`
      }${runtime.available ? "" : " (not found)"}`,
      value: runtime.provider,
      description: runtime.available
        ? `installed at ${runtime.executable}`
        : (runtime.error ?? "not available on PATH"),
    }));
};

const validateJsonStringArray = (value: string): Effect.Effect<string, string> => {
  try {
    const parsed = JSON.parse(value) as unknown;
    if (
      Array.isArray(parsed) &&
      parsed.every((item) => typeof item === "string")
    ) {
      return Effect.succeed(value);
    }
  } catch {
    // fall through
  }
  return Effect.fail("Enter a JSON array of strings, for example [\"-y\", \"pkg\"]");
};

const validateJsonStringRecord = (
  value: string,
): Effect.Effect<string, string> => {
  try {
    const parsed = JSON.parse(value) as unknown;
    if (
      parsed !== null &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      Object.values(parsed).every((item) => typeof item === "string")
    ) {
      return Effect.succeed(value);
    }
  } catch {
    // fall through
  }
  return Effect.fail("Enter a JSON object with string values, for example {\"KEY\": \"value\"}");
};

const parseStringArray = (value: string): ReadonlyArray<string> => {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
};

const parseStringRecord = (value: string): Readonly<Record<string, string>> => {
  try {
    const parsed = JSON.parse(value) as unknown;
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<string, string> = {};
    for (const [key, entry] of Object.entries(parsed)) {
      if (typeof entry === "string") {
        result[key] = entry;
      }
    }
    return result;
  } catch {
    return {};
  }
};

const promptChecks = (
  label: string,
  defaults: ReadonlyArray<string>,
) =>
  Effect.gen(function* () {
    if (defaults.length > 0) {
      const accept = yield* Prompt.run(
        Prompt.Confirm({
          message: `Use these ${label} checks? ${defaults.join(" | ")}`,
          initial: true,
        }),
      );
      if (accept) {
        return defaults;
      }
    } else {
      const add = yield* Prompt.run(
        Prompt.Confirm({
          message: `No ${label} checks were detected. Add one?`,
          initial: false,
        }),
      );
      if (!add) {
        return [];
      }
    }

    const commands: Array<string> = [];
    for (;;) {
      const command = yield* Prompt.run(
        Prompt.String({
          message: `${label} check command (empty to finish)`,
          default: "",
        }),
      );
      const trimmed = command.trim();
      if (trimmed.length === 0) {
        break;
      }
      commands.push(trimmed);
    }
    return commands;
  });

const promptCustomMcp = (
  existing: Readonly<Record<string, McpServerConfig>>,
) =>
  Effect.gen(function* () {
    const name = yield* Prompt.run(
      Prompt.String({
        message: "MCP server name",
        validate: (value) => {
          const trimmed = value.trim();
          if (!isValidMcpName(trimmed)) {
            return Effect.fail(
              "Use 1-32 letters, digits, \"_\" or \"-\" (for example: playwright)",
            );
          }
          if (existing[trimmed] !== undefined) {
            return Effect.fail(`MCP server "${trimmed}" already exists`);
          }
          return Effect.succeed(trimmed);
        },
      }),
    );
    const transport = yield* Prompt.run(
      Prompt.Select({
        message: "Transport",
        choices: [
          { title: "HTTP (remote)", value: "http" as const },
          { title: "stdio (local command)", value: "stdio" as const },
        ],
      }),
    );

    if (transport === "http") {
      const url = yield* Prompt.run(
        Prompt.String({
          message: "MCP server URL",
          validate: (value) =>
            /^https?:\/\//.test(value.trim())
              ? Effect.succeed(value.trim())
              : Effect.fail("URL must start with http:// or https://"),
        }),
      );
      const headersText = yield* Prompt.run(
        Prompt.String({
          message: "Headers as JSON object (optional)",
          default: "{}",
          validate: validateJsonStringRecord,
        }),
      );
      const headers = parseStringRecord(headersText);
      return {
        name,
        config: {
          url,
          ...(Object.keys(headers).length === 0 ? {} : { headers }),
        },
      };
    }

    const command = yield* Prompt.run(
      Prompt.String({
        message: "Command",
        validate: (value) =>
          value.trim().length > 0
            ? Effect.succeed(value.trim())
            : Effect.fail("Command must not be empty"),
      }),
    );
    const argsText = yield* Prompt.run(
      Prompt.String({
        message: "Arguments as JSON array (optional)",
        default: "[]",
        validate: validateJsonStringArray,
      }),
    );
    const envText = yield* Prompt.run(
      Prompt.String({
        message: "Environment variables as JSON object (optional)",
        default: "{}",
        validate: validateJsonStringRecord,
      }),
    );
    const args = parseStringArray(argsText);
    const env = parseStringRecord(envText);
    return {
      name,
      config: {
        command,
        ...(args.length === 0 ? {} : { args: [...args] }),
        ...(Object.keys(env).length === 0 ? {} : { env }),
      },
    };
  });

const promptMcpServers = (
  flags: InitFlags,
) =>
  Effect.gen(function* () {
    if (flags.mcpConfig !== undefined) {
      return yield* loadMcpServersFile(flags.mcpConfig);
    }

    const configure = yield* Prompt.run(
      Prompt.Confirm({
        message: "Configure MCP servers for this project?",
        initial: false,
      }),
    );
    if (!configure) {
      return {};
    }

    const selected = yield* Prompt.run(
      Prompt.MultiSelect({
        message: "Select MCP servers to add",
        choices: mcpCatalog.map((entry) => ({
          title: entry.title,
          value: entry.id,
          description: entry.description,
        })),
      }),
    );

    const servers: Record<string, McpServerConfig> = {};
    for (const id of selected) {
      const entry = mcpCatalog.find((candidate) => candidate.id === id);
      if (entry !== undefined) {
        servers[id] = { ...entry.config };
      }
    }

    for (;;) {
      const addCustom = yield* Prompt.run(
        Prompt.Confirm({
          message: "Add a custom MCP server?",
          initial: false,
        }),
      );
      if (!addCustom) {
        break;
      }
      const custom = yield* promptCustomMcp(servers);
      servers[custom.name] = custom.config;
    }

    return servers;
  });

export const runInteractiveWizard = (
  detected: DetectedProject,
  flags: InitFlags,
): Effect.Effect<
  InitAnswers,
  InitError,
  RuntimeCommandRunner | Prompt.Environment
> => {
  const program = Effect.gen(function* () {
    const trackerProvider: ProviderKind =
      flags.tracker ??
      (yield* Prompt.run(
        Prompt.Select({
          message: "Tracker and SCM provider",
          choices: providerChoices(detected.provider),
        }),
      ));

    const projectPath =
      flags.project ??
      (yield* Prompt.run(
        Prompt.String({
          message: "Repository (owner/repo)",
          default: detected.projectPath ?? "",
        }),
      ));

    const baseUrl =
      flags.baseUrl ??
      (detected.baseUrl === undefined
        ? undefined
        : yield* Prompt.run(
            Prompt.String({
              message: "Tracker base URL",
              default: detected.baseUrl,
            }),
          ));

    const projectType: ProjectType =
      flags.projectType ??
      (yield* Prompt.run(
        Prompt.Select({
          message: "Project type",
          choices: projectTypeChoices(detected.projectType),
        }),
      ));

    const defaultBranch =
      flags.defaultBranch ??
      (yield* Prompt.run(
        Prompt.String({
          message: "Default branch",
          default: detected.git.defaultBranch ?? "main",
        }),
      ));

    const runtimeProvider: RuntimeProviderId =
      flags.runtime ??
      (yield* Prompt.run(
        Prompt.Select({
          message: "Default runtime",
          choices: runtimeChoices(detected),
        }),
      ));

    const reviewRuntime =
      flags.reviewRuntime ??
      ((yield* Prompt.run(
        Prompt.Confirm({
          message: "Use a different runtime for review?",
          initial: false,
        }),
      ))
        ? yield* Prompt.run(
            Prompt.Select({
              message: "Review runtime",
              choices: runtimeChoices(detected),
            }),
          )
        : undefined);

    const providersUsed: Array<RuntimeProviderId> = [runtimeProvider];
    if (reviewRuntime !== undefined) {
      providersUsed.push(reviewRuntime);
    }

    let workflowMode = flags.workflowMode;
    if (workflowMode === undefined) {
      if (workflowAvailableFor(detected, providersUsed)) {
        workflowMode = yield* Prompt.run(
          Prompt.Select({
            message: "Workflow mode",
            choices: [
              {
                title: "Use the workflow already installed in this repository",
                value: "project" as const,
                description: "project mode",
              },
              {
                title: "Use a pinned basic-skills checkout managed by ai-factory",
                value: "managed" as const,
                description: "managed mode",
              },
            ],
          }),
        );
      } else {
        workflowMode = "managed";
      }
    }

    const workflowSource =
      workflowMode === "managed"
        ? (flags.workflowSource ??
          (yield* Prompt.run(
            Prompt.String({
              message:
                "basic-skills source (git URL or local directory)",
              default: DEFAULT_WORKFLOW_SOURCE_URL,
            }),
          )))
        : undefined;
    const workflowRef =
      workflowMode === "managed"
        ? (flags.workflowRef ??
          (yield* Prompt.run(
            Prompt.String({
              message: "basic-skills ref (branch, tag, or commit SHA)",
              default: "main",
            }),
          )))
        : undefined;

    const engineeringChecks =
      flags.engineeringChecks.length > 0
        ? flags.engineeringChecks
        : yield* promptChecks("engineering", detected.checks.engineering);
    const documentationChecks =
      flags.documentationChecks.length > 0
        ? flags.documentationChecks
        : yield* promptChecks(
            "documentation",
            detected.checks.documentation,
          );

    const mcpServers = yield* promptMcpServers(flags);

    let scmProvider = flags.scmProvider;
    let scmProject = flags.scmProject;
    if (scmProvider === undefined || scmProject === undefined) {
      const sameScm = yield* Prompt.run(
        Prompt.Confirm({
          message: `Use ${trackerProvider} (${projectPath}) for branches and PRs?`,
          initial: true,
        }),
      );
      if (sameScm) {
        scmProvider = trackerProvider;
        scmProject = projectPath;
      } else {
        scmProvider =
          scmProvider ??
          (yield* Prompt.run(
            Prompt.Select({
              message: "SCM provider",
              choices: providerChoices(undefined),
            }),
          ));
        scmProject =
          scmProject ??
          (yield* Prompt.run(
            Prompt.String({
              message: "SCM repository (owner/repo)",
              default: projectPath,
            }),
          ));
      }
    }

    const projectName =
      flags.projectName ??
      (yield* Prompt.run(
        Prompt.String({
          message: "Project name",
          default: detected.projectName,
        }),
      ));

    const inputs: AnswerInputs = {
      projectName: projectName.trim(),
      projectType,
      defaultBranch: defaultBranch.trim(),
      trackerProvider,
      projectPath: projectPath.trim(),
      ...(baseUrl === undefined ? {} : { baseUrl: baseUrl.trim() }),
      tokenEnv: flags.tokenEnv ?? defaultTokenEnv(trackerProvider),
      scmProvider,
      scmProject: scmProject.trim(),
      ...(flags.scmBaseUrl === undefined
        ? {}
        : { scmBaseUrl: flags.scmBaseUrl }),
      ...(flags.remote === undefined ? {} : { remote: flags.remote }),
      ...(flags.branchPrefix === undefined
        ? {}
        : { branchPrefix: flags.branchPrefix }),
      runtimeProvider,
      ...(flags.model === undefined ? {} : { model: flags.model }),
      ...(reviewRuntime === undefined
        ? {}
        : { reviewRuntime }),
      ...(flags.reviewModel === undefined
        ? {}
        : { reviewModel: flags.reviewModel }),
      workflowMode,
      ...(workflowSource === undefined ? {} : { workflowSource }),
      ...(workflowRef === undefined ? {} : { workflowRef }),
      mcpServers,
      engineeringChecks,
      documentationChecks,
    };

    return yield* finalizeAnswers(detected, inputs);
  });

  return program.pipe(
    Effect.catchTag("QuitError", () =>
      Effect.fail(new InitAbortedError()),
    ),
  );
};
