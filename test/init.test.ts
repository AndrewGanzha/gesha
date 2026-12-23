import { promises as fs } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Effect } from "effect";
import {
  answersFromFlags,
  applyInit,
  findConfigFile,
  formatError,
  loadConfig,
  planInit,
} from "ai-factory";
import {
  baseFlags,
  makeAnswers,
  makeDetected,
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

const noOpRunner = staticRunnerLayer(() => undefined);

describe("answers from flags", () => {
  it("uses the detected project workflow and selected skill packs", async () => {
    const directory = await freshDirectory();
    const detected = makeDetected(directory);
    const answers = await runEffect(
      answersFromFlags(
        detected,
        baseFlags(directory, { runtime: "opencode" }),
      ).pipe(Effect.provide(noOpRunner)),
    );

    expect(answers.projectType).toBe("backend");
    expect(answers.workflow).toEqual({
      mode: "project",
      packs: ["common", "backend"],
    });
    expect(answers.tracker).toMatchObject({
      provider: "github",
      project: "acme/example",
      tokenEnv: "GITHUB_TOKEN",
      labels: {
        ready: "ai-ready",
        done: "ai-done",
      },
    });
    expect(answers.runtime).toEqual({
      provider: "opencode",
      timeoutMinutes: 45,
    });
  });

  it("selects common + frontend packs from the project type", async () => {
    const directory = await freshDirectory();
    const detected = makeDetected(directory, {
      projectType: "frontend",
      projectTypeCandidates: ["frontend"],
    });
    const answers = await runEffect(
      answersFromFlags(
        detected,
        baseFlags(directory, { runtime: "opencode" }),
      ).pipe(Effect.provide(noOpRunner)),
    );

    expect(answers.workflow.packs).toEqual(["common", "frontend"]);
  });

  it("lets a command-line project type resolve an ambiguous repository", async () => {
    const directory = await freshDirectory();
    const detected = makeDetected(directory, {
      projectType: undefined,
      projectTypeCandidates: ["frontend", "backend"],
    });
    const answers = await runEffect(
      answersFromFlags(
        detected,
        baseFlags(directory, {
          runtime: "opencode",
          projectType: "frontend",
        }),
      ).pipe(Effect.provide(noOpRunner)),
    );

    expect(answers.projectType).toBe("frontend");
    expect(answers.workflow.packs).toEqual(["common", "frontend"]);
  });

  it("fails with a clear input error when the project type is unknown", async () => {
    const directory = await freshDirectory();
    const detected = makeDetected(directory, {
      projectType: undefined,
      projectTypeCandidates: [],
    });
    const error = await runEffect(
      Effect.flip(
        answersFromFlags(
          detected,
          baseFlags(directory, { runtime: "opencode" }),
        ),
      ).pipe(Effect.provide(noOpRunner)),
    );

    expect(error._tag).toBe("InitInputError");
    expect(formatError(error)).toContain("--project-type");
  });

  it("adds an independent review target", async () => {
    const directory = await freshDirectory();
    const detected = makeDetected(directory);
    const answers = await runEffect(
      answersFromFlags(
        detected,
        baseFlags(directory, {
          runtime: "opencode",
          reviewRuntime: "dsh",
          workflowMode: "project",
        }),
      ).pipe(Effect.provide(noOpRunner)),
    );

    expect(answers.runtime.provider).toBe("opencode");
    expect(answers.runtime.roles?.review?.provider).toBe("dsh");
  });

  it("pins a managed basic-skills source to a commit SHA", async () => {
    const directory = await freshDirectory();
    const detected = makeDetected(directory);
    const sha = "0123456789abcdef0123456789abcdef01234567";
    const runner = staticRunnerLayer((command, args) => {
      if (command === "git" && args[0] === "ls-remote") {
        return {
          exitCode: 0,
          stdout: `${sha}\trefs/heads/main\n`,
          stderr: "",
        };
      }
      return undefined;
    });

    const answers = await runEffect(
      answersFromFlags(
        detected,
        baseFlags(directory, {
          runtime: "opencode",
          workflowMode: "managed",
        }),
      ).pipe(Effect.provide(runner)),
    );

    expect(answers.workflow.mode).toBe("managed");
    expect(answers.workflow.source).toEqual({
      type: "git",
      url: "https://github.com/AndrewGanzha/basic-skills.git",
      ref: sha,
    });
  });

  it("loads MCP servers from a file", async () => {
    const directory = await freshDirectory();
    const mcpFile = await writeFile(
      directory,
      "mcp.yaml",
      [
        "servers:",
        "  context7:",
        "    url: https://mcp.context7.com/mcp",
        "  local:",
        "    command: npx",
        "    args: [\"-y\", \"some-mcp\"]",
        "",
      ].join("\n"),
    );
    const detected = makeDetected(directory);
    const answers = await runEffect(
      answersFromFlags(
        detected,
        baseFlags(directory, {
          runtime: "opencode",
          mcpConfig: mcpFile,
        }),
      ).pipe(Effect.provide(noOpRunner)),
    );

    expect(answers.mcpServers).toEqual({
      context7: { url: "https://mcp.context7.com/mcp" },
      local: { command: "npx", args: ["-y", "some-mcp"] },
    });
  });
});

describe("init planning and application", () => {
  it("writes a valid config and updates the local git exclude", async () => {
    const directory = await freshDirectory();
    const detected = makeDetected(directory);
    const plan = planInit(detected, makeAnswers());

    expect(plan.actions.some((action) => action.includes(".ai-factory.yaml"))).toBe(
      true,
    );
    const first = await runEffect(applyInit(plan));
    expect(first.warnings).toBeDefined();

    expect(findConfigFile(directory)).toBe(plan.configPath);
    const loaded = await runEffect(loadConfig(directory));
    expect(loaded.config.project.name).toBe("example");
    expect(await fs.readFile(detected.git.excludePath, "utf8")).toContain(
      ".ai-factory/",
    );
  });

  it("refuses to overwrite an already initialized project", async () => {
    const directory = await freshDirectory();
    const detected = makeDetected(directory);
    const plan = planInit(detected, makeAnswers());

    await runEffect(applyInit(plan));
    const error = await runEffect(Effect.flip(applyInit(plan)));

    expect(error._tag).toBe("ConfigAlreadyExistsError");
  });

  it("marks a non-pinned managed ref as a warning", async () => {
    const directory = await freshDirectory();
    const detected = makeDetected(directory);
    const plan = planInit(detected, {
      ...makeAnswers(),
      workflow: {
        mode: "managed",
        source: {
          type: "git",
          url: "https://github.com/AndrewGanzha/basic-skills.git",
          ref: "main",
        },
        packs: ["common", "backend"],
      },
    });

    expect(
      plan.warnings.some((warning) => warning.includes("not a commit SHA")),
    ).toBe(true);
  });
});
