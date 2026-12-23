import { existsSync } from "node:fs";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Effect, Schema } from "effect";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { ProjectConfig } from "./schema";

export const CONFIG_FILE = ".ai-factory.yaml";
export const ALT_CONFIG_FILE = ".ai-factory.yml";
export const MCP_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

export class ConfigNotFoundError extends Schema.TaggedError<ConfigNotFoundError>()(
  "ConfigNotFoundError",
  { directory: Schema.String },
) {}

export class ConfigReadError extends Schema.TaggedError<ConfigReadError>()(
  "ConfigReadError",
  { path: Schema.String, message: Schema.String },
) {}

export class ConfigParseError extends Schema.TaggedError<ConfigParseError>()(
  "ConfigParseError",
  { path: Schema.String, message: Schema.String },
) {}

export class ConfigValidationError extends Schema.TaggedError<ConfigValidationError>()(
  "ConfigValidationError",
  { path: Schema.String, message: Schema.String },
) {}

export class ConfigAlreadyExistsError extends Schema.TaggedError<ConfigAlreadyExistsError>()(
  "ConfigAlreadyExistsError",
  { path: Schema.String },
) {}

export class ConfigWriteError extends Schema.TaggedError<ConfigWriteError>()(
  "ConfigWriteError",
  { path: Schema.String, message: Schema.String },
) {}

export type ConfigError =
  | ConfigNotFoundError
  | ConfigReadError
  | ConfigParseError
  | ConfigValidationError
  | ConfigAlreadyExistsError
  | ConfigWriteError;

export const findConfigFile = (directory: string): string | undefined => {
  for (const name of [CONFIG_FILE, ALT_CONFIG_FILE]) {
    const candidate = path.join(directory, name);
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
};

export interface LoadedConfig {
  readonly config: ProjectConfig;
  readonly path: string;
}

const validateConfigSemantics = (
  config: ProjectConfig,
  configPath: string,
): Effect.Effect<void, ConfigValidationError> => {
  const problems: Array<string> = [];

  if (
    config.workflow.mode === "managed" &&
    config.workflow.source === undefined
  ) {
    problems.push(
      "workflow.source is required when workflow.mode is \"managed\"",
    );
  }

  if (config.workflow.packs.length === 0) {
    problems.push("workflow.packs must contain at least one pack");
  }

  if (!config.workflow.packs.includes("common")) {
    problems.push(
      "workflow.packs must include \"common\" so the shared workflow skills are available",
    );
  }

  for (const name of Object.keys(config.mcp?.servers ?? {})) {
    if (!MCP_NAME_PATTERN.test(name)) {
      problems.push(
        `mcp.servers.${name}: names must match ${MCP_NAME_PATTERN.source}`,
      );
    }
  }

  if (problems.length === 0) {
    return Effect.void;
  }
  return Effect.fail(
    new ConfigValidationError({
      path: configPath,
      message: problems.join("; "),
    }),
  );
};

export const loadConfig = (
  directory: string,
): Effect.Effect<LoadedConfig, ConfigError> =>
  Effect.gen(function* () {
    const resolvedDirectory = path.resolve(directory);
    const configPath = findConfigFile(resolvedDirectory);
    if (configPath === undefined) {
      return yield* new ConfigNotFoundError({
        directory: resolvedDirectory,
      });
    }

    const content = yield* Effect.tryPromise({
      try: () => fs.readFile(configPath, "utf8"),
      catch: (cause) =>
        new ConfigReadError({
          path: configPath,
          message: String(cause),
        }),
    });

    const raw = yield* Effect.try({
      try: () => parseYaml(content) as unknown,
      catch: (cause) =>
        new ConfigParseError({
          path: configPath,
          message: String(cause),
        }),
    });

    const config = yield* Schema.decodeUnknownEffect(ProjectConfig)(raw).pipe(
      Effect.mapError(
        (error) =>
          new ConfigValidationError({
            path: configPath,
            message: error.message,
          }),
      ),
    );

    yield* validateConfigSemantics(config, configPath);
    return { config, path: configPath };
  });

const stripUndefined = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(stripUndefined);
  }
  if (value !== null && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry !== undefined) {
        result[key] = stripUndefined(entry);
      }
    }
    return result;
  }
  return value;
};

export const serializeConfig = (config: ProjectConfig): string => {
  const yaml = stringifyYaml(stripUndefined(config), { lineWidth: 0 });
  return [
    "# ai-factory project configuration.",
    "# Secrets are referenced by environment variable names and are never stored here.",
    "",
    yaml,
  ].join("\n");
};

export const writeNewConfigFile = (
  configPath: string,
  config: ProjectConfig,
): Effect.Effect<void, ConfigError> =>
  Effect.gen(function* () {
    const resolved = path.resolve(configPath);
    const exists = yield* Effect.sync(() => existsSync(resolved));
    if (exists) {
      return yield* new ConfigAlreadyExistsError({ path: resolved });
    }

    const validated = yield* Schema.decodeUnknownEffect(ProjectConfig)(
      stripUndefined(config),
    ).pipe(
      Effect.mapError(
        (error) =>
          new ConfigValidationError({
            path: resolved,
            message: error.message,
          }),
      ),
    );

    yield* validateConfigSemantics(validated, resolved).pipe(
      Effect.mapError(
        (error) =>
          new ConfigValidationError({
            path: resolved,
            message: error.message,
          }),
      ),
    );

    const content = serializeConfig(validated);
    const temporary = `${resolved}.tmp-${process.pid}-${Date.now()}`;
    yield* Effect.tryPromise({
      try: async () => {
        await fs.writeFile(temporary, content, "utf8");
        await fs.rename(temporary, resolved);
      },
      catch: (cause) =>
        new ConfigWriteError({
          path: resolved,
          message: String(cause),
        }),
    }).pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          yield* Effect.tryPromise({
            try: () => fs.rm(temporary, { force: true }),
            catch: () => undefined,
          }).pipe(Effect.ignore);
          return yield* error;
        }),
      ),
    );
  });
