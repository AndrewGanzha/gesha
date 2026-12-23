#!/usr/bin/env node
import path from "node:path";
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Console, Effect, Option } from "effect";
import { CliError, Command, Flag, Prompt } from "effect/cli";
import { RuntimeCommandRunnerLive } from "ai-factory-runtime";
import {
  findConfigFile,
  loadConfig,
} from "./config/store";
import { runDoctor } from "./doctor/doctor";
import { formatError } from "./format";
import { answersFromFlags } from "./init/answers";
import { detectProject } from "./init/detect";
import type { InitFlags } from "./init/flags";
import { applyInit, planInit } from "./init/planner";
import { runInteractiveWizard } from "./init/wizard";

const opt = <A>(value: Option.Option<A>): A | undefined =>
  Option.getOrUndefined(value);

const directoryFlag = Flag.String("dir").pipe(
  Flag.withAlias("d"),
  Flag.withDescription("Directory inside the target git repository"),
  Flag.withDefault(process.cwd()),
);

const initFlags = {
  directory: directoryFlag,
  yes: Flag.Boolean("yes").pipe(
    Flag.withAlias("y"),
    Flag.withDescription("Use detected values and flags; do not ask questions"),
    Flag.withDefault(false),
  ),
  dryRun: Flag.Boolean("dry-run").pipe(
    Flag.withDescription("Show the config and planned changes without writing"),
    Flag.withDefault(false),
  ),
  tracker: Flag.Literals("tracker", ["github", "gitlab"]).pipe(
    Flag.withDescription("Tracker provider"),
    Flag.optional,
  ),
  project: Flag.String("project").pipe(
    Flag.withDescription("Tracker project (owner/repo or group/subgroup/repo)"),
    Flag.optional,
  ),
  baseUrl: Flag.String("base-url").pipe(
    Flag.withDescription("Self-hosted GitHub/GitLab base URL"),
    Flag.optional,
  ),
  tokenEnv: Flag.String("token-env").pipe(
    Flag.withDescription("Name of the environment variable holding the token"),
    Flag.optional,
  ),
  scmProvider: Flag.Literals("scm-provider", ["github", "gitlab"]).pipe(
    Flag.withDescription("SCM provider when it differs from the tracker"),
    Flag.optional,
  ),
  scmProject: Flag.String("scm-project").pipe(
    Flag.withDescription("SCM project when it differs from the tracker"),
    Flag.optional,
  ),
  scmBaseUrl: Flag.String("scm-base-url").pipe(
    Flag.withDescription("Self-hosted SCM base URL"),
    Flag.optional,
  ),
  remote: Flag.String("remote").pipe(
    Flag.withDescription("Git remote used for push"),
    Flag.optional,
  ),
  branchPrefix: Flag.String("branch-prefix").pipe(
    Flag.withDescription("Branch prefix for factory branches"),
    Flag.optional,
  ),
  projectName: Flag.String("project-name").pipe(
    Flag.withDescription("Display name for the project"),
    Flag.optional,
  ),
  projectType: Flag.Literals("project-type", ["backend", "frontend"]).pipe(
    Flag.withDescription("Project type; selects common + backend/frontend packs"),
    Flag.optional,
  ),
  defaultBranch: Flag.String("default-branch").pipe(
    Flag.withDescription("Default git branch"),
    Flag.optional,
  ),
  runtime: Flag.Literals("runtime", ["dsh", "opencode", "omp"]).pipe(
    Flag.withDescription("Default agent runtime provider"),
    Flag.optional,
  ),
  reviewRuntime: Flag.Literals("review-runtime", ["dsh", "opencode", "omp"]).pipe(
    Flag.withDescription("Runtime provider for review (defaults to the default one)"),
    Flag.optional,
  ),
  model: Flag.String("model").pipe(
    Flag.withDescription("Model for the default runtime target"),
    Flag.optional,
  ),
  reviewModel: Flag.String("review-model").pipe(
    Flag.withDescription("Model for the review role"),
    Flag.optional,
  ),
  workflowMode: Flag.Literals("workflow-mode", ["project", "managed"]).pipe(
    Flag.withDescription("Where basic-skills workflow assets come from"),
    Flag.optional,
  ),
  workflowSource: Flag.String("workflow-source").pipe(
    Flag.withDescription("basic-skills git URL or local checkout path"),
    Flag.optional,
  ),
  workflowRef: Flag.String("workflow-ref").pipe(
    Flag.withDescription("basic-skills branch, tag, or commit SHA"),
    Flag.optional,
  ),
  mcpConfig: Flag.String("mcp-config").pipe(
    Flag.withDescription("YAML/JSON file with MCP servers to add"),
    Flag.optional,
  ),
  engineeringChecks: Flag.String("engineering-check").pipe(
    Flag.withDescription("Engineering check command (repeatable)"),
    Flag.atLeast(0),
  ),
  documentationChecks: Flag.String("documentation-check").pipe(
    Flag.withDescription("Documentation check command (repeatable)"),
    Flag.atLeast(0),
  ),
} as const;

const flagsFromOptions = (options: {
  readonly directory: string;
  readonly yes: boolean;
  readonly dryRun: boolean;
  readonly tracker: Option.Option<"github" | "gitlab">;
  readonly project: Option.Option<string>;
  readonly baseUrl: Option.Option<string>;
  readonly tokenEnv: Option.Option<string>;
  readonly scmProvider: Option.Option<"github" | "gitlab">;
  readonly scmProject: Option.Option<string>;
  readonly scmBaseUrl: Option.Option<string>;
  readonly remote: Option.Option<string>;
  readonly branchPrefix: Option.Option<string>;
  readonly projectName: Option.Option<string>;
  readonly projectType: Option.Option<"backend" | "frontend">;
  readonly defaultBranch: Option.Option<string>;
  readonly runtime: Option.Option<"dsh" | "opencode" | "omp">;
  readonly reviewRuntime: Option.Option<"dsh" | "opencode" | "omp">;
  readonly model: Option.Option<string>;
  readonly reviewModel: Option.Option<string>;
  readonly workflowMode: Option.Option<"project" | "managed">;
  readonly workflowSource: Option.Option<string>;
  readonly workflowRef: Option.Option<string>;
  readonly mcpConfig: Option.Option<string>;
  readonly engineeringChecks: ReadonlyArray<string>;
  readonly documentationChecks: ReadonlyArray<string>;
}): InitFlags => ({
  directory: options.directory,
  yes: options.yes,
  dryRun: options.dryRun,
  tracker: opt(options.tracker),
  project: opt(options.project),
  baseUrl: opt(options.baseUrl),
  tokenEnv: opt(options.tokenEnv),
  scmProvider: opt(options.scmProvider),
  scmProject: opt(options.scmProject),
  scmBaseUrl: opt(options.scmBaseUrl),
  remote: opt(options.remote),
  branchPrefix: opt(options.branchPrefix),
  projectName: opt(options.projectName),
  projectType: opt(options.projectType),
  defaultBranch: opt(options.defaultBranch),
  runtime: opt(options.runtime),
  reviewRuntime: opt(options.reviewRuntime),
  model: opt(options.model),
  reviewModel: opt(options.reviewModel),
  workflowMode: opt(options.workflowMode),
  workflowSource: opt(options.workflowSource),
  workflowRef: opt(options.workflowRef),
  mcpConfig: opt(options.mcpConfig),
  engineeringChecks: options.engineeringChecks,
  documentationChecks: options.documentationChecks,
});

const printPlan = (
  plan: ReturnType<typeof planInit>,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    for (const action of plan.actions) {
      yield* Console.log(`- ${action}`);
    }
    for (const warning of plan.warnings) {
      yield* Console.log(`warning: ${warning}`);
    }
    yield* Console.log("");
    yield* Console.log(plan.configYaml);
  });

const initCommand = Command.make(
  "init",
  initFlags,
  Effect.fn("ai-factory.init")(function* (options) {
    const flags = flagsFromOptions(options);
    const directory = path.resolve(flags.directory);

    if (findConfigFile(directory) !== undefined) {
      const loaded = yield* loadConfig(directory);
      yield* Console.log(
        `ai-factory is already initialized at ${loaded.path}`,
      );
      return;
    }

    const detected = yield* detectProject(directory);
    const answers = flags.yes
      ? yield* answersFromFlags(detected, flags)
      : yield* runInteractiveWizard(detected, flags);
    const plan = planInit(detected, answers);

    if (flags.dryRun) {
      yield* Console.log("Dry run: no files were written.");
      yield* printPlan(plan);
      return;
    }

    if (!flags.yes) {
      yield* Console.log("Planned changes:");
      yield* printPlan(plan);
      const confirmed = yield* Prompt.run(
        Prompt.Confirm({
          message: "Write .ai-factory.yaml and update the git exclude file?",
          initial: true,
        }),
      );
      if (!confirmed) {
        yield* Console.log("Cancelled; no files were written.");
        return;
      }
    }

    const result = yield* applyInit(plan);
    yield* Console.log(`Created ${plan.configPath}`);

    const planWarnings = new Set(plan.warnings);
    for (const warning of result.warnings) {
      if (!planWarnings.has(warning)) {
        yield* Console.log(`warning: ${warning}`);
      }
    }
    if (flags.yes) {
      for (const warning of plan.warnings) {
        yield* Console.log(`warning: ${warning}`);
      }
    }
    yield* Console.log("Next: run \"ai-factory doctor\", then review .ai-factory.yaml.");
  }),
).pipe(
  Command.withDescription("Initialize ai-factory in a git repository"),
  Command.withExamples([
    {
      command: "ai-factory init",
      description: "Answer the wizard and write .ai-factory.yaml",
    },
    {
      command:
        "ai-factory init --yes --tracker github --project owner/repo --project-type backend --runtime opencode",
      description: "Non-interactive initialization",
    },
    {
      command: "ai-factory init --dry-run",
      description: "Show the planned config without writing",
    },
  ]),
);

const doctorFlags = {
  directory: directoryFlag,
  offline: Flag.Boolean("offline").pipe(
    Flag.withDescription("Skip the tracker API request"),
    Flag.withDefault(false),
  ),
} as const;

const doctorCommand = Command.make(
  "doctor",
  doctorFlags,
  Effect.fn("ai-factory.doctor")(function* (options) {
    const report = yield* runDoctor(path.resolve(options.directory), {
      online: !options.offline,
    });
    for (const item of report.items) {
      const label =
        item.level === "ok"
          ? "OK"
          : item.level === "warn"
            ? "WARN"
            : "ERROR";
      yield* Console.log(
        `[${label}] ${item.title}${
          item.detail === undefined ? "" : `: ${item.detail}`
        }`,
      );
    }
    if (report.hasErrors) {
      yield* Effect.sync(() => {
        process.exitCode = 1;
      });
    }
  }),
).pipe(
  Command.withDescription(
    "Validate the project config, workflow, runtimes, tokens, and MCP setup",
  ),
);

const rootCommand = Command.make("ai-factory").pipe(
  Command.withDescription("ai-factory - agent workflow orchestration"),
  Command.withSubcommands([initCommand, doctorCommand]),
);

const withUserErrors = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, CliError.UserError, R> =>
  effect.pipe(
    Effect.catch((error) =>
      Effect.fail(
        new CliError.UserError({
          cause: error,
          userMessage: formatError(error),
        }),
      ),
    ),
  );

rootCommand.pipe(
  Command.run({ version: "0.1.0" }),
  withUserErrors,
  Effect.provide(RuntimeCommandRunnerLive),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain,
);
