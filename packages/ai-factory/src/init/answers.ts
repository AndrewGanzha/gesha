import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { Effect } from "effect";
import {
  RuntimeCommandRunner,
  type RuntimeProviderId,
} from "ai-factory-runtime";
import {
  defaultLabels,
  defaultTokenEnv,
  packsForProjectType,
  type McpServerConfig,
  type ProjectType,
  type ProviderKind,
  type WorkflowMode,
  type WorkflowSource,
} from "../config/schema";
import { InitInputError, type InitError } from "./errors";
import type { InitFlags } from "./flags";
import { loadMcpServersFile } from "./mcp";
import type {
  DetectedProject,
  InitAnswers,
} from "./types";
import { defaultLimits } from "./types";

export const DEFAULT_WORKFLOW_SOURCE_URL =
  "https://github.com/AndrewGanzha/basic-skills.git";

const isSha = (ref: string): boolean => /^[0-9a-f]{40}$/i.test(ref);

export const workflowAvailableFor = (
  detected: DetectedProject,
  providers: ReadonlyArray<RuntimeProviderId>,
): boolean =>
  detected.workflow.agentsMd &&
  providers.every((provider) => detected.workflow.providers[provider]);

const resolveGitRef = (
  runner: RuntimeCommandRunner["Service"],
  root: string,
  url: string,
  ref: string,
): Effect.Effect<string | undefined> =>
  Effect.gen(function* () {
    if (isSha(ref)) {
      return ref;
    }
    const patterns =
      ref === "HEAD"
        ? ["HEAD"]
        : ref.startsWith("refs/")
          ? [ref]
          : [`refs/heads/${ref}`, `refs/tags/${ref}`];
    const output = yield* runner.run(
      "git",
      ["ls-remote", url, ...patterns],
      { cwd: root },
    );
    if (output.exitCode !== 0) {
      return undefined;
    }
    for (const line of output.stdout.split(/\r?\n/)) {
      const match = /^([0-9a-f]{40})\s+(.+)$/i.exec(line.trim());
      if (match?.[1] !== undefined) {
        return match[1];
      }
    }
    return undefined;
  });

export const resolveWorkflowSource = (
  sourceText: string,
  ref: string,
  detected: DetectedProject,
  runner: RuntimeCommandRunner["Service"],
): Effect.Effect<WorkflowSource> =>
  Effect.gen(function* () {
    const candidatePath = path.resolve(detected.root, sourceText);
    if (
      existsSync(candidatePath) &&
      statSync(candidatePath).isDirectory()
    ) {
      return { type: "path", path: candidatePath } as const;
    }

    const resolved = yield* resolveGitRef(
      runner,
      detected.root,
      sourceText,
      ref,
    );
    return {
      type: "git",
      url: sourceText,
      ref: resolved ?? ref,
    } as const;
  });

export interface AnswerInputs {
  readonly projectName: string;
  readonly projectType: ProjectType;
  readonly defaultBranch: string;
  readonly trackerProvider: ProviderKind;
  readonly projectPath: string;
  readonly baseUrl?: string;
  readonly tokenEnv: string;
  readonly scmProvider?: ProviderKind;
  readonly scmProject?: string;
  readonly scmBaseUrl?: string;
  readonly remote?: string;
  readonly branchPrefix?: string;
  readonly prDraft?: boolean;
  readonly prAutoMerge?: boolean;
  readonly runtimeProvider: RuntimeProviderId;
  readonly model?: string;
  readonly reviewRuntime?: RuntimeProviderId;
  readonly reviewModel?: string;
  readonly workflowMode: WorkflowMode;
  readonly workflowSource?: string;
  readonly workflowRef?: string;
  readonly mcpServers: Readonly<Record<string, McpServerConfig>>;
  readonly engineeringChecks: ReadonlyArray<string>;
  readonly documentationChecks: ReadonlyArray<string>;
  readonly timeoutMinutes?: number;
}

export const finalizeAnswers = (
  detected: DetectedProject,
  inputs: AnswerInputs,
): Effect.Effect<InitAnswers, InitError, RuntimeCommandRunner> =>
  Effect.gen(function* () {
    const runner = yield* RuntimeCommandRunner;
    const runtimeRoles =
      inputs.reviewRuntime !== undefined || inputs.reviewModel !== undefined
        ? {
            review: {
              provider: inputs.reviewRuntime ?? inputs.runtimeProvider,
              ...(inputs.reviewModel === undefined
                ? {}
                : { model: inputs.reviewModel }),
            },
          }
        : undefined;

    const workflow: InitAnswers["workflow"] =
      inputs.workflowMode === "project"
        ? {
            mode: "project",
            packs: [...packsForProjectType(inputs.projectType)],
          }
        : {
            mode: "managed",
            source: yield* resolveWorkflowSource(
              inputs.workflowSource ?? DEFAULT_WORKFLOW_SOURCE_URL,
              inputs.workflowRef ?? "main",
              detected,
              runner,
            ),
            packs: [...packsForProjectType(inputs.projectType)],
          };

    const scmProvider = inputs.scmProvider ?? inputs.trackerProvider;
    const scmBaseUrl =
      inputs.scmBaseUrl ??
      (scmProvider === inputs.trackerProvider ? inputs.baseUrl : undefined);

    return {
      projectName: inputs.projectName,
      projectType: inputs.projectType,
      defaultBranch: inputs.defaultBranch,
      tracker: {
        provider: inputs.trackerProvider,
        project: inputs.projectPath,
        ...(inputs.baseUrl === undefined ? {} : { baseUrl: inputs.baseUrl }),
        tokenEnv: inputs.tokenEnv,
        labels: { ...defaultLabels },
      },
      scm: {
        provider: scmProvider,
        project: inputs.scmProject ?? inputs.projectPath,
        ...(scmBaseUrl === undefined ? {} : { baseUrl: scmBaseUrl }),
        remote: inputs.remote ?? detected.git.remoteName ?? "origin",
        branchPrefix: inputs.branchPrefix ?? "ai/",
        pr: {
          draft: inputs.prDraft ?? true,
          autoMerge: inputs.prAutoMerge ?? false,
        },
      },
      runtime: {
        provider: inputs.runtimeProvider,
        ...(inputs.model === undefined ? {} : { model: inputs.model }),
        ...(runtimeRoles === undefined ? {} : { roles: runtimeRoles }),
        timeoutMinutes: inputs.timeoutMinutes ?? 45,
      },
      workflow,
      mcpServers: inputs.mcpServers,
      checks: {
        engineering: [...inputs.engineeringChecks],
        documentation: [...inputs.documentationChecks],
      },
      limits: { ...defaultLimits },
    };
  });

const firstAvailableRuntime = (
  detected: DetectedProject,
): RuntimeProviderId | undefined =>
  detected.runtimes.find((runtime) => runtime.available)?.provider;

export const answersFromFlags = (
  detected: DetectedProject,
  flags: InitFlags,
): Effect.Effect<InitAnswers, InitError, RuntimeCommandRunner> =>
  Effect.gen(function* () {
    const trackerProvider = flags.tracker ?? detected.provider;
    if (trackerProvider === undefined) {
      return yield* new InitInputError({
        message:
          "Tracker provider could not be detected from the git remote. Pass --tracker github|gitlab.",
      });
    }
    const projectPath = flags.project ?? detected.projectPath;
    if (projectPath === undefined) {
      return yield* new InitInputError({
        message:
          "Repository path could not be detected from the git remote. Pass --project owner/repo.",
      });
    }
    const projectType = flags.projectType ?? detected.projectType;
    if (projectType === undefined) {
      return yield* new InitInputError({
        message:
          "Project type could not be detected. Pass --project-type backend|frontend.",
      });
    }
    const runtimeProvider = flags.runtime ?? firstAvailableRuntime(detected);
    if (runtimeProvider === undefined) {
      return yield* new InitInputError({
        message:
          "No runtime provider was found on PATH. Install dsh, opencode, or omp, or pass --runtime.",
      });
    }

    const providersUsed: Array<RuntimeProviderId> = [runtimeProvider];
    if (flags.reviewRuntime !== undefined) {
      providersUsed.push(flags.reviewRuntime);
    }
    const workflowMode =
      flags.workflowMode ??
      (workflowAvailableFor(detected, providersUsed) ? "project" : "managed");

    const mcpServers =
      flags.mcpConfig === undefined
        ? {}
        : yield* loadMcpServersFile(flags.mcpConfig);

    const engineeringChecks =
      flags.engineeringChecks.length > 0
        ? flags.engineeringChecks
        : detected.checks.engineering;
    const documentationChecks =
      flags.documentationChecks.length > 0
        ? flags.documentationChecks
        : detected.checks.documentation;

    return yield* finalizeAnswers(detected, {
      projectName: flags.projectName ?? detected.projectName,
      projectType,
      defaultBranch:
        flags.defaultBranch ?? detected.git.defaultBranch ?? "main",
      trackerProvider,
      projectPath,
      ...(flags.baseUrl ?? detected.baseUrl) === undefined
        ? {}
        : { baseUrl: flags.baseUrl ?? detected.baseUrl },
      tokenEnv: flags.tokenEnv ?? defaultTokenEnv(trackerProvider),
      scmProvider: flags.scmProvider,
      scmProject: flags.scmProject,
      scmBaseUrl: flags.scmBaseUrl,
      remote: flags.remote,
      branchPrefix: flags.branchPrefix,
      runtimeProvider,
      model: flags.model,
      reviewRuntime: flags.reviewRuntime,
      reviewModel: flags.reviewModel,
      workflowMode,
      workflowSource: flags.workflowSource,
      workflowRef: flags.workflowRef,
      mcpServers,
      engineeringChecks,
      documentationChecks,
    });
  });
