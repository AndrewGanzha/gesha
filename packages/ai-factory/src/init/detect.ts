import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { Effect } from "effect";
import {
  probeRuntime,
  runtimeProviders,
  RuntimeCommandRunner,
  type RuntimeProbeResult,
  type RuntimeProviderId,
} from "ai-factory-runtime";
import {
  defaultTokenEnv,
  type ProjectType,
  type ProviderKind,
} from "../config/schema";
import { NotAGitRepositoryError } from "./errors";
import type {
  DetectedProject,
  GitInfo,
  WorkflowDetection,
} from "./types";

const readTextIfFile = (file: string): string | undefined => {
  try {
    if (!existsSync(file) || !statSync(file).isFile()) {
      return undefined;
    }
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
};

const isDirectory = (directory: string): boolean => {
  try {
    return existsSync(directory) && statSync(directory).isDirectory();
  } catch {
    return false;
  }
};

const directoryHasEntries = (directory: string): boolean => {
  try {
    return isDirectory(directory) && readdirSync(directory).length > 0;
  } catch {
    return false;
  }
};

interface PackageJsonShape {
  readonly scripts?: Record<string, string>;
  readonly dependencies?: Record<string, string>;
  readonly devDependencies?: Record<string, string>;
  readonly optionalDependencies?: Record<string, string>;
  readonly peerDependencies?: Record<string, string>;
  readonly packageManager?: string;
}

const readPackageJson = (root: string): PackageJsonShape | undefined => {
  const content = readTextIfFile(path.join(root, "package.json"));
  if (content === undefined) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(content.replace(/^\uFEFF/, "")) as unknown;
    if (parsed !== null && typeof parsed === "object") {
      return parsed as PackageJsonShape;
    }
  } catch {
    // A broken package.json is reported by the project's own tooling. Init only
    // uses it for suggestions, so a parse failure degrades to "no hints".
  }
  return undefined;
};

const dependencyNames = (pkg: PackageJsonShape | undefined): Set<string> => {
  const names = new Set<string>();
  for (const group of [
    pkg?.dependencies,
    pkg?.devDependencies,
    pkg?.optionalDependencies,
    pkg?.peerDependencies,
  ]) {
    for (const name of Object.keys(group ?? {})) {
      names.add(name);
    }
  }
  return names;
};

const FRONTEND_DEPENDENCIES = new Set([
  "vue",
  "nuxt",
  "react",
  "react-dom",
  "next",
  "vite",
  "svelte",
  "solid-js",
  "astro",
  "@angular/core",
  "preact",
]);

const NODE_BACKEND_DEPENDENCIES = new Set([
  "express",
  "fastify",
  "koa",
  "@nestjs/core",
  "hono",
  "@hapi/hapi",
  "elysia",
]);

const BACKEND_MARKERS = [
  "pyproject.toml",
  "requirements.txt",
  "go.mod",
  "Cargo.toml",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "manage.py",
];

export interface ProjectTypeDetection {
  readonly type?: ProjectType;
  readonly candidates: ReadonlyArray<ProjectType>;
}

export const detectProjectType = (root: string): ProjectTypeDetection => {
  const pkg = readPackageJson(root);
  const dependencies = dependencyNames(pkg);
  const candidates: Array<ProjectType> = [];

  const frontend =
    [...FRONTEND_DEPENDENCIES].some((name) => dependencies.has(name)) ||
    ["src/App.vue", "src/main.tsx", "src/App.tsx", "index.html"].some((file) =>
      existsSync(path.join(root, file)),
    );
  const backend =
    BACKEND_MARKERS.some((file) => existsSync(path.join(root, file))) ||
    [...NODE_BACKEND_DEPENDENCIES].some((name) => dependencies.has(name));

  if (frontend) {
    candidates.push("frontend");
  }
  if (backend) {
    candidates.push("backend");
  }

  return {
    type: candidates.length === 1 ? candidates[0] : undefined,
    candidates,
  };
};

const detectPackageManager = (root: string, pkg: PackageJsonShape | undefined) => {
  if (existsSync(path.join(root, "pnpm-lock.yaml"))) {
    return "pnpm";
  }
  if (existsSync(path.join(root, "yarn.lock"))) {
    return "yarn";
  }
  if (
    existsSync(path.join(root, "bun.lockb")) ||
    existsSync(path.join(root, "bun.lock"))
  ) {
    return "bun";
  }
  if (existsSync(path.join(root, "package-lock.json"))) {
    return "npm";
  }
  if (pkg?.packageManager !== undefined) {
    const [manager] = pkg.packageManager.split("@");
    if (
      manager === "pnpm" ||
      manager === "yarn" ||
      manager === "bun" ||
      manager === "npm"
    ) {
      return manager;
    }
  }
  return pkg === undefined ? undefined : "npm";
};

const execCommand = (
  packageManager: string,
  binary: string,
  args: string,
): string => {
  if (packageManager === "pnpm") {
    return `pnpm exec ${binary} ${args}`.trim();
  }
  if (packageManager === "npm") {
    return `npx ${binary} ${args}`.trim();
  }
  if (packageManager === "bun") {
    return `bun x ${binary} ${args}`.trim();
  }
  return `yarn exec ${binary} ${args}`.trim();
};

export interface DetectedChecks {
  readonly engineering: ReadonlyArray<string>;
  readonly documentation: ReadonlyArray<string>;
}

export const detectChecks = (root: string): DetectedChecks => {
  const pkg = readPackageJson(root);
  const dependencies = dependencyNames(pkg);
  const packageManager = detectPackageManager(root, pkg);
  const engineering: Array<string> = [];
  const documentation: Array<string> = [];
  const seen = new Set<string>();
  const add = (target: Array<string>, command: string) => {
    if (!seen.has(command)) {
      seen.add(command);
      target.push(command);
    }
  };

  if (packageManager !== undefined && pkg?.scripts !== undefined) {
    for (const script of ["test", "lint", "typecheck", "type-check", "check"]) {
      if (pkg.scripts[script] !== undefined) {
        add(engineering, `${packageManager} run ${script}`);
      }
    }
  }

  const pyproject = readTextIfFile(path.join(root, "pyproject.toml"));
  const requirements = readTextIfFile(path.join(root, "requirements.txt"));
  const pythonText = `${pyproject ?? ""}\n${requirements ?? ""}`;
  const hasPythonProject =
    pyproject !== undefined ||
    requirements !== undefined ||
    existsSync(path.join(root, "pytest.ini")) ||
    existsSync(path.join(root, "setup.py"));

  if (hasPythonProject) {
    const hasTests =
      directoryHasEntries(path.join(root, "tests")) ||
      existsSync(path.join(root, "pytest.ini")) ||
      existsSync(path.join(root, "conftest.py")) ||
      /pytest/i.test(pythonText);
    if (hasTests) {
      add(engineering, "pytest");
    }
    if (
      /ruff/i.test(pythonText) ||
      existsSync(path.join(root, "ruff.toml")) ||
      existsSync(path.join(root, ".ruff.toml"))
    ) {
      add(engineering, "ruff check .");
    }
    if (
      /mypy/i.test(pythonText) ||
      existsSync(path.join(root, "mypy.ini"))
    ) {
      add(engineering, "mypy .");
    }
  }

  if (packageManager !== undefined) {
    if (dependencies.has("markdownlint-cli2")) {
      add(
        documentation,
        execCommand(packageManager, "markdownlint-cli2", '"**/*.md"'),
      );
    } else if (dependencies.has("markdownlint")) {
      add(
        documentation,
        execCommand(packageManager, "markdownlint", '"**/*.md"'),
      );
    }
    if (pkg?.scripts?.["docs:build"] !== undefined) {
      add(documentation, `${packageManager} run docs:build`);
    }
  }

  if (existsSync(path.join(root, "mkdocs.yml"))) {
    add(documentation, "mkdocs build --strict");
  }

  return {
    engineering: [...new Set(engineering)],
    documentation: [...new Set(documentation)],
  };
};

const readOpencodeConfig = (root: string): string | undefined => {
  for (const file of ["opencode.json", "opencode.jsonc"]) {
    const content = readTextIfFile(path.join(root, file));
    if (content !== undefined) {
      return content;
    }
  }
  return undefined;
};

export const detectWorkflow = (root: string): WorkflowDetection => {
  const agentsMd = readTextIfFile(path.join(root, "AGENTS.md")) !== undefined;
  const opencodeConfig = readOpencodeConfig(root);
  const opencode =
    directoryHasEntries(path.join(root, ".opencode", "command")) ||
    directoryHasEntries(path.join(root, ".opencode", "skills")) ||
    (opencodeConfig !== undefined && /"skills"|skills\s*:/i.test(opencodeConfig));

  return {
    agentsMd,
    providers: {
      dsh: directoryHasEntries(path.join(root, ".dsh", "skills")),
      opencode,
      omp:
        directoryHasEntries(path.join(root, ".omp", "commands")) &&
        directoryHasEntries(path.join(root, ".omp", "skills")),
    },
  };
};

export interface ParsedRemote {
  readonly host: string;
  readonly provider?: ProviderKind;
  readonly projectPath: string;
  readonly baseUrl?: string;
}

export const parseRemoteUrl = (remoteUrl: string): ParsedRemote | undefined => {
  const trimmed = remoteUrl.trim();
  if (trimmed.length === 0) {
    return undefined;
  }

  let host: string | undefined;
  let pathname: string | undefined;
  let protocol = "https:";

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "file:") {
        return undefined;
      }
      host = parsed.host;
      pathname = parsed.pathname;
      protocol = parsed.protocol;
    } catch {
      return undefined;
    }
  } else {
    const match = /^(?:[^@/\s]+@)?([^:/\s]+):([^/\s].+)$/.exec(trimmed);
    if (match === null) {
      return undefined;
    }
    host = match[1];
    pathname = match[2];
  }

  if (host === undefined || pathname === undefined) {
    return undefined;
  }

  pathname = pathname.replace(/^\/+/, "").replace(/\/+$/, "");
  if (pathname.endsWith(".git")) {
    pathname = pathname.slice(0, -4);
  }
  if (pathname.length === 0) {
    return undefined;
  }

  const normalizedHost = host.toLowerCase();
  const isGithub = normalizedHost.includes("github");
  const isGitlab = normalizedHost.includes("gitlab");
  const provider: ProviderKind | undefined = isGithub
    ? "github"
    : isGitlab
      ? "gitlab"
      : undefined;

  let projectPath = pathname;
  if (isGithub) {
    const parts = pathname.split("/").filter((part) => part.length > 0);
    if (parts.length < 2) {
      return undefined;
    }
    projectPath = `${parts[0]}/${parts[1]}`;
  }

  const standardHost =
    normalizedHost === "github.com" || normalizedHost === "gitlab.com";
  const baseUrl = standardHost
    ? undefined
    : `${protocol}//${normalizedHost}`;

  return {
    host: normalizedHost,
    ...(provider === undefined ? {} : { provider }),
    projectPath,
    ...(baseUrl === undefined ? {} : { baseUrl }),
  };
};

const runGit = (
  runner: RuntimeCommandRunner["Service"],
  cwd: string,
  args: ReadonlyArray<string>,
) => runner.run("git", args, { cwd });

export const detectGit = (
  runner: RuntimeCommandRunner["Service"],
  directory: string,
): Effect.Effect<GitInfo, NotAGitRepositoryError> =>
  Effect.gen(function* () {
    const rootRun = yield* runGit(runner, directory, [
      "rev-parse",
      "--show-toplevel",
    ]);
    if (rootRun.exitCode !== 0) {
      return yield* new NotAGitRepositoryError({ directory });
    }

    const root = path.resolve(rootRun.stdout.trim());
    const remoteNamesRun = yield* runGit(runner, root, ["remote"]);
    const remoteNames =
      remoteNamesRun.exitCode === 0
        ? remoteNamesRun.stdout
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter((line) => line.length > 0)
        : [];

    const remotes: Array<{ name: string; url: string }> = [];
    for (const name of remoteNames) {
      const urlRun = yield* runGit(runner, root, ["remote", "get-url", name]);
      if (urlRun.exitCode === 0 && urlRun.stdout.trim().length > 0) {
        remotes.push({ name, url: urlRun.stdout.trim() });
      }
    }

    const preferredRemote =
      remotes.find((remote) => remote.name === "origin") ?? remotes[0];
    const currentBranchRun = yield* runGit(runner, root, [
      "branch",
      "--show-current",
    ]);
    const currentBranch =
      currentBranchRun.exitCode === 0 &&
      currentBranchRun.stdout.trim().length > 0
        ? currentBranchRun.stdout.trim()
        : undefined;

    let defaultBranch = currentBranch;
    if (preferredRemote !== undefined) {
      const headRun = yield* runGit(runner, root, [
        "symbolic-ref",
        "--short",
        `refs/remotes/${preferredRemote.name}/HEAD`,
      ]);
      if (headRun.exitCode === 0) {
        const value = headRun.stdout.trim();
        const prefix = `${preferredRemote.name}/`;
        defaultBranch = value.startsWith(prefix)
          ? value.slice(prefix.length)
          : value;
      }
    }

    const excludeRun = yield* runGit(runner, root, [
      "rev-parse",
      "--git-path",
      "info/exclude",
    ]);
    const excludePath =
      excludeRun.exitCode === 0 && excludeRun.stdout.trim().length > 0
        ? path.resolve(root, excludeRun.stdout.trim())
        : path.join(root, ".git", "info", "exclude");
    const excludeContent = readTextIfFile(excludePath) ?? "";
    const excludeHasAiFactory = excludeContent
      .split(/\r?\n/)
      .map((line) => line.trim())
      .includes(".ai-factory/");

    return {
      root,
      remotes,
      ...(preferredRemote === undefined
        ? {}
        : {
            remoteName: preferredRemote.name,
            remoteUrl: preferredRemote.url,
          }),
      ...(currentBranch === undefined ? {} : { currentBranch }),
      ...(defaultBranch === undefined ? {} : { defaultBranch }),
      excludePath,
      excludeHasAiFactory,
    };
  });

export const detectProject = (
  directory: string,
): Effect.Effect<DetectedProject, NotAGitRepositoryError, RuntimeCommandRunner> =>
  Effect.gen(function* () {
    const runner = yield* RuntimeCommandRunner;
    const resolvedDirectory = path.resolve(directory);
    const git = yield* detectGit(runner, resolvedDirectory);
    const parsedRemote =
      git.remoteUrl === undefined ? undefined : parseRemoteUrl(git.remoteUrl);
    const projectType = detectProjectType(git.root);
    const checks = detectChecks(git.root);
    const workflow = detectWorkflow(git.root);

    const runtimes: Array<RuntimeProbeResult> = [];
    for (const provider of runtimeProviders) {
      runtimes.push(yield* probeRuntime(provider.id));
    }

    const tokenEnv =
      parsedRemote?.provider === undefined
        ? undefined
        : defaultTokenEnv(parsedRemote.provider);
    const tokenPresent =
      tokenEnv !== undefined && (process.env[tokenEnv] ?? "").length > 0;

    const remoteProjectName = parsedRemote?.projectPath.split("/").at(-1);
    return {
      directory: resolvedDirectory,
      root: git.root,
      projectName:
        remoteProjectName !== undefined && remoteProjectName.length > 0
          ? remoteProjectName
          : path.basename(git.root),
      git,
      ...(parsedRemote?.provider === undefined
        ? {}
        : { provider: parsedRemote.provider }),
      ...(parsedRemote === undefined
        ? {}
        : { projectPath: parsedRemote.projectPath }),
      ...(parsedRemote?.baseUrl === undefined
        ? {}
        : { baseUrl: parsedRemote.baseUrl }),
      ...(projectType.type === undefined
        ? {}
        : { projectType: projectType.type }),
      projectTypeCandidates: projectType.candidates,
      checks,
      workflow,
      runtimes,
      ...(tokenEnv === undefined ? {} : { tokenEnv }),
      tokenPresent,
    };
  });
