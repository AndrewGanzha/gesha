import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Effect } from "effect";
import {
  detectChecks,
  detectProject,
  detectProjectType,
  detectWorkflow,
  parseRemoteUrl,
} from "ai-factory";
import {
  makeTempDir,
  removeDir,
  runEffect,
  staticRunnerLayer,
  writeFile,
} from "./helpers";

const directories: Array<string> = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await removeDir(directory);
  }
});

const freshDirectory = async (): Promise<string> => {
  const directory = await makeTempDir();
  directories.push(directory);
  return directory;
};

describe("remote URL parsing", () => {
  it("parses GitHub HTTPS and SSH remotes", () => {
    expect(parseRemoteUrl("https://github.com/acme/example.git")).toEqual({
      host: "github.com",
      provider: "github",
      projectPath: "acme/example",
    });
    expect(parseRemoteUrl("git@github.com:acme/example.git")).toEqual({
      host: "github.com",
      provider: "github",
      projectPath: "acme/example",
    });
  });

  it("keeps GitLab subgroups and self-hosted base URLs", () => {
    expect(
      parseRemoteUrl("https://gitlab.example.com/group/subgroup/repo.git"),
    ).toEqual({
      host: "gitlab.example.com",
      provider: "gitlab",
      projectPath: "group/subgroup/repo",
      baseUrl: "https://gitlab.example.com",
    });
  });

  it("leaves an unknown self-hosted provider undecided", () => {
    expect(parseRemoteUrl("git@git.company.test:team/repo.git")).toEqual({
      host: "git.company.test",
      projectPath: "team/repo",
      baseUrl: "https://git.company.test",
    });
  });

  it("ignores file remotes", () => {
    expect(parseRemoteUrl("file:///tmp/repo")).toBeUndefined();
  });
});

describe("project type detection", () => {
  it("detects a frontend package", async () => {
    const directory = await freshDirectory();
    await writeFile(
      directory,
      "package.json",
      JSON.stringify({ dependencies: { vue: "^3.0.0" }, scripts: {} }),
    );

    expect(detectProjectType(directory)).toEqual({
      type: "frontend",
      candidates: ["frontend"],
    });
  });

  it("detects a Python backend and leaves ambiguous repositories open", async () => {
    const directory = await freshDirectory();
    await writeFile(directory, "pyproject.toml", "[project]\nname='api'\n");
    await writeFile(
      directory,
      "package.json",
      JSON.stringify({ dependencies: { react: "^19.0.0" } }),
    );

    expect(detectProjectType(directory)).toEqual({
      type: undefined,
      candidates: ["frontend", "backend"],
    });
  });
});

describe("check detection", () => {
  it("suggests package manager commands and markdownlint", async () => {
    const directory = await freshDirectory();
    await writeFile(directory, "pnpm-lock.yaml", "lockfileVersion: 9\n");
    await writeFile(
      directory,
      "package.json",
      JSON.stringify({
        scripts: { test: "vitest", lint: "eslint ." },
        devDependencies: { "markdownlint-cli2": "^0.17.0" },
      }),
    );

    expect(detectChecks(directory)).toEqual({
      engineering: ["pnpm run test", "pnpm run lint"],
      documentation: ['pnpm exec markdownlint-cli2 "**/*.md"'],
    });
  });

  it("tolerates a UTF-8 BOM in package.json", async () => {
    const directory = await freshDirectory();
    await writeFile(
      directory,
      "package.json",
      `\uFEFF${JSON.stringify({
        scripts: { test: "vitest" },
        dependencies: { vue: "^3.5.0" },
      })}`,
    );

    expect(detectProjectType(directory)).toEqual({
      type: "frontend",
      candidates: ["frontend"],
    });
    expect(detectChecks(directory)).toEqual({
      engineering: ["npm run test"],
      documentation: [],
    });
  });
});

describe("workflow detection", () => {
  it("detects a DSH project workflow", async () => {
    const directory = await freshDirectory();
    await writeFile(directory, "AGENTS.md", "# rules\n");
    await writeFile(directory, ".dsh/skills/tdd/SKILL.md", "# tdd\n");

    expect(detectWorkflow(directory)).toEqual({
      agentsMd: true,
      providers: {
        dsh: true,
        opencode: false,
        omp: false,
      },
    });
  });
});

describe("project detection", () => {
  it("combines git metadata, project files, workflow, and runtime probes", async () => {
    const directory = await freshDirectory();
    await writeFile(
      directory,
      "package.json",
      JSON.stringify({
        scripts: { test: "vitest" },
        dependencies: { vue: "^3.0.0" },
      }),
    );
    await writeFile(directory, "AGENTS.md", "# rules\n");
    await writeFile(directory, ".opencode/command/design.md", "# design\n");
    const excludePath = path.join(directory, ".git", "info", "exclude");
    const remote = "git@github.com:acme/example.git";

    const runnerLayer = staticRunnerLayer((command, args) => {
      if (command === "git") {
        if (args[0] === "rev-parse" && args[1] === "--show-toplevel") {
          return { exitCode: 0, stdout: `${directory}\n`, stderr: "" };
        }
        if (args[0] === "remote" && args.length === 1) {
          return { exitCode: 0, stdout: "origin\n", stderr: "" };
        }
        if (args[0] === "remote" && args[1] === "get-url") {
          return { exitCode: 0, stdout: `${remote}\n`, stderr: "" };
        }
        if (args[0] === "branch" && args[1] === "--show-current") {
          return { exitCode: 0, stdout: "main\n", stderr: "" };
        }
        if (args[0] === "symbolic-ref") {
          return { exitCode: 0, stdout: "origin/main\n", stderr: "" };
        }
        if (args[0] === "rev-parse" && args[1] === "--git-path") {
          return { exitCode: 0, stdout: `${excludePath}\n`, stderr: "" };
        }
      }
      if (args.includes("--version")) {
        return {
          exitCode: 0,
          stdout: `${command} 1.2.3\n`,
          stderr: "",
        };
      }
      return undefined;
    });

    const detected = await runEffect(
      detectProject(directory).pipe(Effect.provide(runnerLayer)),
    );

    expect(detected.root).toBe(directory);
    expect(detected.provider).toBe("github");
    expect(detected.projectPath).toBe("acme/example");
    expect(detected.git.defaultBranch).toBe("main");
    expect(detected.projectType).toBe("frontend");
    expect(detected.workflow.providers.opencode).toBe(true);
    expect(detected.runtimes.every((runtime) => runtime.available)).toBe(true);
  });
});
