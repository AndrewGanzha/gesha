import { existsSync } from "node:fs";
import { Effect } from "effect";
import {
  probeRuntime,
  RuntimeCommandRunner,
  type RuntimeProviderId,
} from "ai-factory-runtime";
import {
  resolveChecks,
  resolveLabels,
  resolveLimits,
  resolveScm,
  resolveTokenEnv,
  runtimeProvidersInConfig,
  type ProjectConfig,
  type TrackerConfig,
} from "../config/schema";
import { loadConfig, type ConfigError, type LoadedConfig } from "../config/store";
import {
  detectGit,
  detectWorkflow,
} from "../init/detect";
import { formatError } from "../format";

export type DoctorLevel = "ok" | "warn" | "error";

export interface DoctorItem {
  readonly level: DoctorLevel;
  readonly title: string;
  readonly detail?: string;
}

export interface DoctorReport {
  readonly items: ReadonlyArray<DoctorItem>;
  readonly hasErrors: boolean;
}

export const trackerProjectUrl = (tracker: TrackerConfig): string => {
  const base = (
    tracker.baseUrl ??
    (tracker.provider === "github"
      ? "https://github.com"
      : "https://gitlab.com")
  ).replace(/\/+$/, "");
  if (tracker.provider === "github") {
    const apiBase =
      base === "https://github.com"
        ? "https://api.github.com"
        : `${base}/api/v3`;
    return `${apiBase}/repos/${tracker.project}`;
  }
  return `${base}/api/v4/projects/${encodeURIComponent(tracker.project)}`;
};

const checkTrackerAccess = (
  config: ProjectConfig,
): Effect.Effect<DoctorItem> =>
  Effect.gen(function* () {
    const tokenEnv = resolveTokenEnv(config.tracker);
    const token = process.env[tokenEnv];
    if (token === undefined || token.length === 0) {
      return {
        level: "warn",
        title: "Tracker access",
        detail: `$${tokenEnv} is not set`,
      };
    }
    const url = trackerProjectUrl(config.tracker);
    const headers: Record<string, string> =
      config.tracker.provider === "github"
        ? {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
          }
        : { "PRIVATE-TOKEN": token };
    const result = yield* Effect.promise(async () => {
      try {
        const response = await fetch(url, {
          headers,
          signal: AbortSignal.timeout(10_000),
        });
        return { status: response.status, ok: response.ok };
      } catch {
        return { status: -1, ok: false };
      }
    });

    if (result.ok) {
      return {
        level: "ok",
        title: "Tracker access",
        detail: `${config.tracker.provider} project is reachable`,
      };
    }
    if (result.status === 401 || result.status === 403) {
      return {
        level: "error",
        title: "Tracker access",
        detail: `${config.tracker.provider} rejected the token in $${tokenEnv}`,
      };
    }
    if (result.status === 404) {
      return {
        level: "error",
        title: "Tracker access",
        detail: `Project ${config.tracker.project} was not found or is not accessible`,
      };
    }
    if (result.status === -1) {
      return {
        level: "warn",
        title: "Tracker access",
        detail: "Could not reach the tracker; offline or network blocked",
      };
    }
    return {
      level: "warn",
      title: "Tracker access",
      detail: `Tracker returned HTTP ${result.status}`,
    };
  });

const secretLike = /(token|secret|password|api[_-]?key|pat)/i;

const mcpSecretWarnings = (
  config: ProjectConfig,
): ReadonlyArray<DoctorItem> => {
  const items: Array<DoctorItem> = [];
  for (const [name, server] of Object.entries(config.mcp?.servers ?? {})) {
    for (const [key, value] of Object.entries(server.env ?? {})) {
      if (secretLike.test(key) && !value.includes("{env:")) {
        items.push({
          level: "warn",
          title: `MCP ${name}`,
          detail: `env ${key} looks like a literal secret; prefer {env:VAR}`,
        });
      }
    }
    for (const [key, value] of Object.entries(server.headers ?? {})) {
      if (secretLike.test(key) && !value.includes("{env:")) {
        items.push({
          level: "warn",
          title: `MCP ${name}`,
          detail: `header ${key} looks like a literal secret; prefer {env:VAR}`,
        });
      }
    }
  }
  return items;
};

const runtimeItems = (
  providers: ReadonlyArray<RuntimeProviderId>,
): Effect.Effect<ReadonlyArray<DoctorItem>, never, RuntimeCommandRunner> =>
  Effect.gen(function* () {
    const items: Array<DoctorItem> = [];
    for (const provider of providers) {
      const probe = yield* probeRuntime(provider);
      if (probe.available) {
        items.push({
          level: "ok",
          title: `Runtime ${provider}`,
          detail: `${probe.version ?? "version unknown"} at ${probe.executable}`,
        });
      } else {
        items.push({
          level: "error",
          title: `Runtime ${provider}`,
          detail: probe.error ?? "not available",
        });
      }
    }
    return items;
  });

const workflowItems = (
  config: ProjectConfig,
  root: string,
): ReadonlyArray<DoctorItem> => {
  const items: Array<DoctorItem> = [];
  const providers = runtimeProvidersInConfig(config);

  if (config.workflow.mode === "managed") {
    if (config.workflow.source === undefined) {
      items.push({
        level: "error",
        title: "Workflow",
        detail: "managed mode requires workflow.source",
      });
    } else if (config.workflow.source.type === "path") {
      const exists = existsSync(config.workflow.source.path);
      items.push({
        level: exists ? "ok" : "error",
        title: "Workflow",
        detail: exists
          ? `uses local basic-skills checkout ${config.workflow.source.path}`
          : `local basic-skills checkout ${config.workflow.source.path} does not exist`,
      });
    } else {
      const pinned = /^[0-9a-f]{40}$/i.test(config.workflow.source.ref);
      items.push({
        level: pinned ? "ok" : "warn",
        title: "Workflow",
        detail: pinned
          ? `pinned to ${config.workflow.source.ref}`
          : `ref "${config.workflow.source.ref}" is not a commit SHA; pinning makes runs reproducible`,
      });
    }
    return items;
  }

  const detection = detectWorkflow(root);
  items.push({
    level: detection.agentsMd ? "ok" : "warn",
    title: "Workflow",
    detail: detection.agentsMd
      ? "AGENTS.md is present"
      : "AGENTS.md was not found",
  });
  for (const provider of providers) {
    const present = detection.providers[provider];
    items.push({
      level: present ? "ok" : "error",
      title: `Workflow ${provider}`,
      detail: present
        ? "runtime workflow assets found"
        : `install basic-skills for ${provider} or switch workflow.mode to "managed"`,
    });
  }
  return items;
};

type LoadedResult =
  | { readonly ok: true; readonly loaded: LoadedConfig }
  | { readonly ok: false; readonly error: ConfigError };

export const runDoctor = (
  directory: string,
  options?: { readonly online?: boolean },
): Effect.Effect<DoctorReport, never, RuntimeCommandRunner> =>
  Effect.gen(function* () {
    const items: Array<DoctorItem> = [];
    const loaded = yield* loadConfig(directory).pipe(
      Effect.map((value): LoadedResult => ({ ok: true, loaded: value })),
      Effect.catch(
        (error): Effect.Effect<LoadedResult> =>
          Effect.succeed({ ok: false, error }),
      ),
    );

    if (!loaded.ok) {
      items.push({
        level: "error",
        title: "Configuration",
        detail: formatError(loaded.error),
      });
      return {
        items,
        hasErrors: true,
      };
    }

    const config = loaded.loaded.config;
    items.push({
      level: "ok",
      title: "Configuration",
      detail: `valid at ${loaded.loaded.path}`,
    });

    const runner = yield* RuntimeCommandRunner;
    const gitResult = yield* detectGit(runner, directory).pipe(
      Effect.map((git) => ({ ok: true as const, git })),
      Effect.catch((error) =>
        Effect.succeed({ ok: false as const, error }),
      ),
    );
    if (gitResult.ok) {
      items.push({
        level: "ok",
        title: "Git repository",
        detail: gitResult.git.root,
      });
      items.push({
        level: gitResult.git.excludeHasAiFactory ? "ok" : "warn",
        title: "Local state",
        detail: gitResult.git.excludeHasAiFactory
          ? ".ai-factory/ is listed in the git exclude file"
          : ".ai-factory/ is not excluded locally; add it to git exclude or .gitignore",
      });
    } else {
      items.push({
        level: "error",
        title: "Git repository",
        detail: formatError(gitResult.error),
      });
    }

    items.push(...workflowItems(config, gitResult.ok ? gitResult.git.root : directory));

    const providers = runtimeProvidersInConfig(config);
    items.push(...(yield* runtimeItems(providers)));

    const tokenEnv = resolveTokenEnv(config.tracker);
    const tokenPresent = (process.env[tokenEnv] ?? "").length > 0;
    items.push({
      level: tokenPresent ? "ok" : "warn",
      title: "Tracker token",
      detail: tokenPresent
        ? `$${tokenEnv} is set`
        : `$${tokenEnv} is not set`,
    });

    if (tokenPresent && options?.online !== false) {
      items.push(yield* checkTrackerAccess(config));
    }

    const checks = resolveChecks(config);
    items.push({
      level: checks.engineering.length > 0 ? "ok" : "warn",
      title: "Engineering checks",
      detail:
        checks.engineering.length > 0
          ? checks.engineering.join(" | ")
          : "no engineering checks configured",
    });
    items.push({
      level: checks.documentation.length > 0 ? "ok" : "warn",
      title: "Documentation checks",
      detail:
        checks.documentation.length > 0
          ? checks.documentation.join(" | ")
          : "no documentation checks configured; docs tasks will rely on review",
    });

    const labels = resolveLabels(config.tracker.labels);
    items.push({
      level: "ok",
      title: "Workflow labels",
      detail: Object.entries(labels)
        .map(([key, value]) => `${key}=${value}`)
        .join(", "),
    });
    const scm = resolveScm(config);
    items.push({
      level: scm.pr.autoMerge ? "warn" : "ok",
      title: "Delivery",
      detail: scm.pr.autoMerge
        ? "autoMerge is true; ai-factory is designed for human merges"
        : "draft PRs, human merge",
    });
    const limits = resolveLimits(config);
    items.push({
      level: "ok",
      title: "Limits",
      detail: `maxAttempts=${limits.maxAttempts}, maxParallel=${limits.maxParallel}`,
    });

    if (config.mcp !== undefined) {
      items.push({
        level: "ok",
        title: "MCP configuration",
        detail: `${Object.keys(config.mcp.servers).length} server(s) configured`,
      });
      items.push(...mcpSecretWarnings(config));
    }

    return {
      items,
      hasErrors: items.some((item) => item.level === "error"),
    };
  });
