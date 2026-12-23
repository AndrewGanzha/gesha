import { afterEach, describe, expect, it } from "vitest";
import { Effect } from "effect";
import {
  buildProjectConfig,
  loadConfig,
  serializeConfig,
  writeNewConfigFile,
} from "ai-factory";
import {
  makeAnswers,
  makeTempDir,
  removeDir,
  runEffect,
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

describe("project configuration", () => {
  it("round-trips the generated YAML", async () => {
    const directory = await freshDirectory();
    const config = buildProjectConfig(makeAnswers());
    await writeFile(directory, ".ai-factory.yaml", serializeConfig(config));

    const loaded = await runEffect(loadConfig(directory));

    expect(loaded.config.project).toEqual({
      name: "example",
      type: "backend",
      defaultBranch: "main",
    });
    expect(loaded.config.workflow.packs).toEqual(["common", "backend"]);
    expect(loaded.config.runtime.provider).toBe("opencode");
    expect(loaded.config.scm?.pr).toEqual({ draft: true, autoMerge: false });
  });

  it("rejects an MCP server that defines both command and url", async () => {
    const directory = await freshDirectory();
    const config = buildProjectConfig({
      ...makeAnswers(),
      mcpServers: {
        broken: {
          command: "npx",
          url: "https://example.com/mcp",
        },
      },
    });
    await writeFile(directory, ".ai-factory.yaml", serializeConfig(config));

    const error = await runEffect(Effect.flip(loadConfig(directory)));

    expect(error._tag).toBe("ConfigValidationError");
  });

  it("rejects managed workflow mode without a source", async () => {
    const directory = await freshDirectory();
    const config = buildProjectConfig({
      ...makeAnswers(),
      workflow: {
        mode: "managed",
        packs: ["common", "backend"],
      },
    });
    await writeFile(directory, ".ai-factory.yaml", serializeConfig(config));

    const error = await runEffect(Effect.flip(loadConfig(directory)));

    expect(error._tag).toBe("ConfigValidationError");
    expect(error.message).toContain("workflow.source");
  });

  it("requires the common skill pack", async () => {
    const directory = await freshDirectory();
    const config = buildProjectConfig({
      ...makeAnswers(),
      workflow: {
        mode: "project",
        packs: ["backend"],
      },
    });
    await writeFile(directory, ".ai-factory.yaml", serializeConfig(config));

    const error = await runEffect(Effect.flip(loadConfig(directory)));

    expect(error._tag).toBe("ConfigValidationError");
    expect(error.message).toContain("common");
  });

  it("does not overwrite an existing config file", async () => {
    const directory = await freshDirectory();
    const configPath = `${directory}/.ai-factory.yaml`;
    const config = buildProjectConfig(makeAnswers());

    await runEffect(writeNewConfigFile(configPath, config));
    const error = await runEffect(
      Effect.flip(writeNewConfigFile(configPath, config)),
    );

    expect(error._tag).toBe("ConfigAlreadyExistsError");
  });
});
