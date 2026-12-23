import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { Effect } from "effect";
import {
  defaultLabels,
  type ProjectConfig,
  type ScmConfig,
  type TrackerConfig,
} from "../config/schema";
import {
  ConfigAlreadyExistsError,
  serializeConfig,
  writeNewConfigFile,
  type ConfigError,
} from "../config/store";
import type {
  DetectedProject,
  InitAnswers,
  InitPlan,
} from "./types";

const normalizeTracker = (tracker: TrackerConfig): TrackerConfig => ({
  ...tracker,
  labels: tracker.labels ?? { ...defaultLabels },
});

const normalizeScm = (
  scm: ScmConfig,
  tracker: TrackerConfig,
): ScmConfig => {
  const provider = scm.provider ?? tracker.provider;
  const project = scm.project ?? tracker.project;
  return {
    provider,
    project,
    ...(scm.baseUrl ?? tracker.baseUrl) !== undefined
      ? { baseUrl: scm.baseUrl ?? tracker.baseUrl }
      : {},
    remote: scm.remote ?? "origin",
    branchPrefix: scm.branchPrefix ?? "ai/",
    pr: {
      draft: scm.pr?.draft ?? true,
      autoMerge: scm.pr?.autoMerge ?? false,
    },
  };
};

export const buildProjectConfig = (answers: InitAnswers): ProjectConfig => {
  const tracker = normalizeTracker(answers.tracker);
  const scm = normalizeScm(answers.scm, tracker);
  const mcpServers = answers.mcpServers;
  const config: ProjectConfig = {
    version: 1,
    project: {
      name: answers.projectName,
      type: answers.projectType,
      defaultBranch: answers.defaultBranch,
    },
    workflow: answers.workflow,
    tracker,
    scm,
    runtime: {
      ...answers.runtime,
      timeoutMinutes: answers.runtime.timeoutMinutes ?? 45,
    },
    ...(Object.keys(mcpServers).length > 0
      ? { mcp: { servers: mcpServers } }
      : {}),
    checks: {
      engineering: [...answers.checks.engineering],
      documentation: [...answers.checks.documentation],
    },
    limits: {
      maxAttempts: answers.limits.maxAttempts ?? 3,
      maxParallel: answers.limits.maxParallel ?? 2,
    },
  };
  return config;
};

const isPinnedRef = (ref: string): boolean => /^[0-9a-f]{40}$/i.test(ref);

export const planInit = (
  detected: DetectedProject,
  answers: InitAnswers,
): InitPlan => {
  const config = buildProjectConfig(answers);
  const configPath = path.join(detected.root, ".ai-factory.yaml");
  const warnings: Array<string> = [];
  const actions: Array<string> = [];

  actions.push(`Create ${configPath}`);
  if (!detected.git.excludeHasAiFactory) {
    actions.push(`Add .ai-factory/ to ${detected.git.excludePath}`);
  }

  if (config.workflow.mode === "managed") {
    if (
      config.workflow.source?.type === "git" &&
      !isPinnedRef(config.workflow.source.ref)
    ) {
      warnings.push(
        `workflow.source.ref is "${config.workflow.source.ref}", not a commit SHA; repinning later will make runs reproducible`,
      );
    }
  } else {
    if (!detected.workflow.agentsMd) {
      warnings.push(
        "AGENTS.md was not found; the project workflow rules for headless agents may be incomplete",
      );
    }
    for (const provider of new Set([
      config.runtime.provider,
      ...Object.values(config.runtime.roles ?? {})
        .filter((role) => role !== undefined)
        .map((role) => role.provider),
    ])) {
      if (!detected.workflow.providers[provider]) {
        warnings.push(
          `Workflow assets for ${provider} were not found; install basic-skills or use workflow.mode "managed"`,
        );
      }
    }
  }

  for (const provider of new Set([
    config.runtime.provider,
    ...Object.values(config.runtime.roles ?? {})
      .filter((role) => role !== undefined)
      .map((role) => role.provider),
  ])) {
    const probe = detected.runtimes.find((item) => item.provider === provider);
    if (probe?.available !== true) {
      warnings.push(
        `Runtime provider ${provider} was not found on PATH; install it before running tasks`,
      );
    }
  }

  const tokenEnv =
    config.tracker.tokenEnv ??
    (config.tracker.provider === "github" ? "GITHUB_TOKEN" : "GITLAB_TOKEN");
  if (!process.env[tokenEnv]) {
    warnings.push(
      `$${tokenEnv} is not set; tracker access and PR creation will be unavailable until it is exported`,
    );
  }

  const configYaml = serializeConfig(config);
  return {
    config,
    configPath,
    configYaml,
    excludePath: detected.git.excludePath,
    addExcludePattern: !detected.git.excludeHasAiFactory,
    warnings,
    actions,
  };
};

const updateExclude = (
  excludePath: string,
  pattern: string,
): Effect.Effect<string | undefined> =>
  Effect.tryPromise({
    try: async () => {
      let content = "";
      try {
        content = await fs.readFile(excludePath, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          throw error;
        }
      }
      const lines = content.split(/\r?\n/).map((line) => line.trim());
      if (lines.includes(pattern)) {
        return undefined;
      }
      await fs.mkdir(path.dirname(excludePath), { recursive: true });
      const suffix =
        content.length === 0
          ? ""
          : content.endsWith("\n")
            ? ""
            : "\n";
      await fs.writeFile(
        excludePath,
        `${content}${suffix}${pattern}\n`,
        "utf8",
      );
      return undefined;
    },
    catch: (cause) =>
      `Could not update ${excludePath}: ${String(cause)}; add .ai-factory/ to your local git excludes manually`,
  }).pipe(Effect.catch((message) => Effect.succeed(message)));

export const applyInit = (
  plan: InitPlan,
): Effect.Effect<
  { readonly warnings: ReadonlyArray<string> },
  ConfigError
> =>
  Effect.gen(function* () {
    if (existsSync(plan.configPath)) {
      return yield* new ConfigAlreadyExistsError({ path: plan.configPath });
    }

    const warnings = [...plan.warnings];
    if (plan.addExcludePattern) {
      const warning = yield* updateExclude(plan.excludePath, ".ai-factory/");
      if (warning !== undefined) {
        warnings.push(warning);
      }
    }

    yield* writeNewConfigFile(plan.configPath, plan.config);
    return { warnings };
  });
