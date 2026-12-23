import { afterEach, describe, expect, it } from "vitest";
import { Effect } from "effect";
import {
  buildProjectConfig,
  runDoctor,
  serializeConfig,
  trackerProjectUrl,
} from "ai-factory";
import {
  makeAnswers,
  makeTempDir,
  removeDir,
  runEffect,
  staticRunnerLayer,
  writeFile,
} from "./helpers";
import path from "node:path";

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

describe("tracker URLs", () => {
  it("uses the public API for github.com", () => {
    expect(
      trackerProjectUrl({
        provider: "github",
        project: "acme/example",
      }),
    ).toBe("https://api.github.com/repos/acme/example");
  });

  it("uses the Enterprise API path for a self-hosted GitHub", () => {
    expect(
      trackerProjectUrl({
        provider: "github",
        project: "acme/example",
        baseUrl: "https://github.company.test",
      }),
    ).toBe("https://github.company.test/api/v3/repos/acme/example");
  });

  it("encodes GitLab project paths", () => {
    expect(
      trackerProjectUrl({
        provider: "gitlab",
        project: "group/subgroup/repo",
        baseUrl: "https://gitlab.company.test",
      }),
    ).toBe(
      "https://gitlab.company.test/api/v4/projects/group%2Fsubgroup%2Frepo",
    );
  });
});

describe("doctor", () => {
  it("reports a missing configuration", async () => {
    const directory = await freshDirectory();
    const report = await runEffect(
      runDoctor(directory, { online: false }).pipe(
        Effect.provide(staticRunnerLayer(() => undefined)),
      ),
    );

    expect(report.hasErrors).toBe(true);
    expect(report.items[0]).toMatchObject({
      level: "error",
      title: "Configuration",
    });
  });

  it("validates a reachable project setup without an online request", async () => {
    const directory = await freshDirectory();
    const config = buildProjectConfig(makeAnswers());
    await writeFile(directory, ".ai-factory.yaml", serializeConfig(config));
    await writeFile(directory, "AGENTS.md", "# rules\n");
    await writeFile(directory, ".opencode/command/design.md", "# design\n");
    const excludePath = path.join(directory, ".git", "info", "exclude");

    const runner = staticRunnerLayer((command, args) => {
      if (command === "git") {
        if (args[0] === "rev-parse" && args[1] === "--show-toplevel") {
          return { exitCode: 0, stdout: `${directory}\n`, stderr: "" };
        }
        if (args[0] === "remote" && args.length === 1) {
          return { exitCode: 0, stdout: "", stderr: "" };
        }
        if (args[0] === "branch" && args[1] === "--show-current") {
          return { exitCode: 0, stdout: "main\n", stderr: "" };
        }
        if (args[0] === "rev-parse" && args[1] === "--git-path") {
          return { exitCode: 0, stdout: `${excludePath}\n`, stderr: "" };
        }
      }
      if (command === "opencode" && args.includes("--version")) {
        return { exitCode: 0, stdout: "1.19.5\n", stderr: "" };
      }
      return undefined;
    });

    const report = await runEffect(
      runDoctor(directory, { online: false }).pipe(Effect.provide(runner)),
    );

    expect(report.hasErrors).toBe(false);
    expect(
      report.items.some(
        (item) => item.title === "Runtime opencode" && item.level === "ok",
      ),
    ).toBe(true);
    expect(
      report.items.some(
        (item) => item.title === "Workflow opencode" && item.level === "ok",
      ),
    ).toBe(true);
  });
});
