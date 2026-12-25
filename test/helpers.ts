import { promises as fs } from "node:fs";
import path from "node:path";
import { Effect, Layer } from "effect";
import {
  AgentRuntime,
  RuntimeCommandRunner,
  type CommandOutput,
  type RuntimeRunRequest,
  type RuntimeRunResult,
} from "ai-factory-runtime";
import type {
  DetectedProject,
  InitAnswers,
  InitFlags,
} from "ai-factory";
import { defaultLabels } from "ai-factory";

export const runEffect = <A, E>(
  effect: Effect.Effect<A, E, never>,
): Promise<A> => Effect.runPromise(effect);

export const makeTempDir = async (): Promise<string> =>
  fs.mkdtemp(path.join(process.cwd(), `.test-tmp-${process.pid}-`));

export const writeFile = async (
  root: string,
  relativePath: string,
  content: string,
): Promise<string> => {
  const file = path.join(root, relativePath);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content, "utf8");
  return file;
};

export const removeDir = async (directory: string): Promise<void> => {
  await fs.rm(directory, { recursive: true, force: true });
};

export const fakeRunnerLayer = (
  run: (
    command: string,
    args: ReadonlyArray<string>,
    options?: { readonly cwd?: string; readonly shell?: boolean },
  ) => Effect.Effect<CommandOutput>,
) =>
  Layer.succeed(
    RuntimeCommandRunner,
    RuntimeCommandRunner.of({ run }),
  );

export const staticRunnerLayer = (
  handler: (
    command: string,
    args: ReadonlyArray<string>,
    options?: { readonly cwd?: string; readonly shell?: boolean },
  ) => CommandOutput | undefined,
) =>
  fakeRunnerLayer((command, args, options) =>
    Effect.succeed(
      handler(command, args, options) ?? {
        exitCode: 1,
        stdout: "",
        stderr: `unexpected command: ${command} ${args.join(" ")}`,
      },
    ),
  );

export const fakeRuntimeLayer = (
  run: (
    request: RuntimeRunRequest,
  ) => Effect.Effect<RuntimeRunResult>,
) =>
  Layer.succeed(
    AgentRuntime,
    AgentRuntime.of({ run }),
  );

export const makeDetected = (
  root: string,
  overrides?: Partial<DetectedProject>,
): DetectedProject => {
  const remoteUrl = "https://github.com/acme/example.git";
  return {
    directory: root,
    root,
    projectName: "example",
    git: {
      root,
      remotes: [{ name: "origin", url: remoteUrl }],
      remoteName: "origin",
      remoteUrl,
      currentBranch: "main",
      defaultBranch: "main",
      excludePath: path.join(root, ".git", "info", "exclude"),
      excludeHasAiFactory: false,
    },
    provider: "github",
    projectPath: "acme/example",
    projectType: "backend",
    projectTypeCandidates: ["backend"],
    checks: {
      engineering: ["pytest"],
      documentation: [],
    },
    workflow: {
      agentsMd: true,
      providers: {
        dsh: false,
        opencode: true,
        omp: false,
      },
    },
    runtimes: [
      { provider: "dsh", executable: "dsh", available: false },
      {
        provider: "opencode",
        executable: "opencode",
        available: true,
        version: "1.19.5",
      },
      { provider: "omp", executable: "omp", available: false },
    ],
    tokenEnv: "GITHUB_TOKEN",
    tokenPresent: false,
    ...overrides,
  };
};

export const baseFlags = (
  directory: string,
  overrides?: Partial<InitFlags>,
): InitFlags => ({
  directory,
  yes: true,
  dryRun: false,
  engineeringChecks: [],
  documentationChecks: [],
  ...overrides,
});

export const makeAnswers = (): InitAnswers => ({
  projectName: "example",
  projectType: "backend",
  defaultBranch: "main",
  tracker: {
    provider: "github",
    project: "acme/example",
    tokenEnv: "GITHUB_TOKEN",
    labels: { ...defaultLabels },
  },
  scm: {
    provider: "github",
    project: "acme/example",
    remote: "origin",
    branchPrefix: "ai/",
    pr: { draft: true, autoMerge: false },
  },
  runtime: {
    provider: "opencode",
    timeoutMinutes: 45,
  },
  workflow: {
    mode: "project",
    packs: ["common", "backend"],
  },
  mcpServers: {},
  checks: {
    engineering: ["pytest"],
    documentation: [],
  },
  limits: {
    maxAttempts: 3,
    maxParallel: 2,
  },
});
