import { promises as fs } from "node:fs";
import path from "node:path";
import { Effect, Schema } from "effect";
import { parse as parseYaml } from "yaml";
import {
  McpConfig,
  type McpServerConfig,
} from "../config/schema";
import { MCP_NAME_PATTERN } from "../config/store";
import { McpInputError } from "./errors";

export interface McpCatalogEntry {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly config: McpServerConfig;
}

export const mcpCatalog: ReadonlyArray<McpCatalogEntry> = [
  {
    id: "context7",
    title: "Context7",
    description: "Library documentation lookup over HTTP",
    config: {
      url: "https://mcp.context7.com/mcp",
    },
  },
  {
    id: "playwright",
    title: "Playwright",
    description: "Browser automation via Playwright MCP (stdio)",
    config: {
      command: "npx",
      args: ["-y", "@playwright/mcp@latest"],
    },
  },
  {
    id: "filesystem",
    title: "Filesystem",
    description: "Read and write files under the project (stdio)",
    config: {
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
    },
  },
  {
    id: "github",
    title: "GitHub",
    description: "GitHub API tools; reads GITHUB_TOKEN from the environment",
    config: {
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-github"],
      env: {
        GITHUB_PERSONAL_ACCESS_TOKEN: "{env:GITHUB_TOKEN}",
      },
    },
  },
];

export const isValidMcpName = (name: string): boolean =>
  MCP_NAME_PATTERN.test(name);

export const loadMcpServersFile = (
  filePath: string,
): Effect.Effect<Readonly<Record<string, McpServerConfig>>, McpInputError> =>
  Effect.gen(function* () {
    const resolved = path.resolve(filePath);
    const content = yield* Effect.tryPromise({
      try: () => fs.readFile(resolved, "utf8"),
      catch: (cause) =>
        new McpInputError({
          path: resolved,
          message: `Could not read MCP config: ${String(cause)}`,
        }),
    });

    const parsed = yield* Effect.try({
      try: () => parseYaml(content) as unknown,
      catch: (cause) =>
        new McpInputError({
          path: resolved,
          message: `Could not parse MCP config: ${String(cause)}`,
        }),
    });

    let input: unknown = parsed;
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      if (record.mcp !== undefined) {
        input = record.mcp;
      } else if (record.servers !== undefined) {
        input = record;
      } else {
        input = { servers: record };
      }
    }

    const decoded = yield* Schema.decodeUnknownEffect(McpConfig)(input).pipe(
      Effect.mapError(
        (error) =>
          new McpInputError({
            path: resolved,
            message: error.message,
          }),
      ),
    );

    for (const name of Object.keys(decoded.servers)) {
      if (!isValidMcpName(name)) {
        return yield* new McpInputError({
          path: resolved,
          message: `Invalid MCP server name "${name}": use letters, digits, "_" and "-", up to 32 characters`,
        });
      }
    }

    return decoded.servers;
  });
