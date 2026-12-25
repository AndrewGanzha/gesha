import { spawn } from "node:child_process";
import { Context, Effect, Layer, Schema } from "effect";

export const RuntimeProviderId = Schema.Literals(["dsh", "opencode", "omp"]);
export type RuntimeProviderId = typeof RuntimeProviderId.Type;

export interface RuntimeProviderInfo {
  readonly id: RuntimeProviderId;
  readonly label: string;
  readonly executable: string;
  readonly versionArgs: ReadonlyArray<string>;
  readonly capabilities: RuntimeProviderCapabilities;
}

export interface RuntimeProviderCapabilities {
  readonly headlessRun: boolean;
  readonly modelSelection: boolean;
  readonly mcpInjection: boolean;
}

export const runtimeProviders: ReadonlyArray<RuntimeProviderInfo> = [
  {
    id: "dsh",
    label: "DeepSeek Harness",
    executable: "dsh",
    versionArgs: ["--version"],
    capabilities: {
      headlessRun: true,
      modelSelection: false,
      mcpInjection: true,
    },
  },
  {
    id: "opencode",
    label: "OpenCode",
    executable: "opencode",
    versionArgs: ["--version"],
    capabilities: {
      headlessRun: true,
      modelSelection: true,
      mcpInjection: true,
    },
  },
  {
    id: "omp",
    label: "oh-my-pi",
    executable: "omp",
    versionArgs: ["--version"],
    capabilities: {
      headlessRun: true,
      modelSelection: true,
      mcpInjection: true,
    },
  },
];

export const getRuntimeProvider = (
  id: RuntimeProviderId,
): RuntimeProviderInfo => {
  const provider = runtimeProviders.find((item) => item.id === id);
  if (provider === undefined) {
    throw new Error(`Unknown runtime provider: ${id}`);
  }
  return provider;
};

export const RuntimeRole = Schema.Literals(["design", "implement", "review"]);
export type RuntimeRole = typeof RuntimeRole.Type;

export interface RuntimeMcpServer {
  readonly command?: string;
  readonly args?: ReadonlyArray<string>;
  readonly env?: Readonly<Record<string, string>>;
  readonly cwd?: string;
  readonly url?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly enabled?: boolean;
}

export interface RuntimeMcpConfig {
  readonly servers: Readonly<Record<string, RuntimeMcpServer>>;
}

export interface RuntimeRunRequest {
  readonly provider: RuntimeProviderId;
  readonly workspaceDir: string;
  readonly prompt: string;
  readonly role?: RuntimeRole;
  readonly model?: string;
  readonly agent?: string;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly mcp?: RuntimeMcpConfig;
  readonly env?: Readonly<Record<string, string>>;
}

export interface RuntimeRunResult {
  readonly provider: RuntimeProviderId;
  readonly model?: string;
  readonly agent?: string;
  readonly executable?: string;
  readonly exitCode: number;
  readonly finalMessage: string;
  readonly stdout?: string;
  readonly stderr?: string;
  readonly logPath?: string;
  readonly durationMs: number;
  readonly timedOut: boolean;
  readonly cancelled: boolean;
  readonly spawnError?: string;
}

export class AgentRuntime extends Context.Service<
  AgentRuntime,
  {
    readonly run: (
      request: RuntimeRunRequest,
    ) => Effect.Effect<RuntimeRunResult>;
  }
>()("ai-factory-runtime/AgentRuntime") {}

export interface CommandOutput {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly spawnError?: string;
}

export class RuntimeCommandRunner extends Context.Service<
  RuntimeCommandRunner,
  {
    readonly run: (
      command: string,
      args: ReadonlyArray<string>,
      options?: { readonly cwd?: string; readonly shell?: boolean },
    ) => Effect.Effect<CommandOutput>;
  }
>()("ai-factory-runtime/RuntimeCommandRunner") {}

const MAX_OUTPUT_CHARS = 1024 * 1024;

const appendBounded = (current: string, chunk: string): string => {
  if (current.length >= MAX_OUTPUT_CHARS) {
    return current;
  }
  return (current + chunk).slice(0, MAX_OUTPUT_CHARS);
};

const runNodeCommand = (
  command: string,
  args: ReadonlyArray<string>,
  options?: { readonly cwd?: string; readonly shell?: boolean },
): Promise<CommandOutput> =>
  new Promise((resolve) => {
    let settled = false;
    let stdout = "";
    let stderr = "";

    const finish = (result: CommandOutput) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      resolve(result);
    };

    let child: ReturnType<typeof spawn>;
    try {
      if (options?.shell === true) {
        // Keep the script as one command line so Node does not warn about
        // passing unescaped arguments through a shell. Probes use fixed
        // arguments; callers that need a shell pass pre-quoted values.
        child = spawn(`${command} ${args.join(" ")}`.trim(), [], {
          cwd: options?.cwd,
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
          shell: true,
        });
      } else {
        child = spawn(command, [...args], {
          cwd: options?.cwd,
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
          shell: false,
        });
      }
    } catch (error) {
      resolve({
        exitCode: -1,
        stdout: "",
        stderr: "",
        spawnError: String(error),
      });
      return;
    }

    const timeout = setTimeout(() => {
      child.kill();
      finish({
        exitCode: -1,
        stdout,
        stderr,
        spawnError: `Timed out while running ${command}`,
      });
    }, 15_000);

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout = appendBounded(stdout, chunk.toString("utf8"));
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = appendBounded(stderr, chunk.toString("utf8"));
    });
    child.on("error", (error) => {
      finish({
        exitCode: -1,
        stdout,
        stderr,
        spawnError: String(error),
      });
    });
    child.on("close", (code) => {
      finish({
        exitCode: code ?? -1,
        stdout,
        stderr,
      });
    });
  });

export const RuntimeCommandRunnerLive = Layer.succeed(
  RuntimeCommandRunner,
  RuntimeCommandRunner.of({
    run: (command, args, options) =>
      Effect.promise(() => runNodeCommand(command, args, options)),
  }),
);

export interface RuntimeProbeResult {
  readonly provider: RuntimeProviderId;
  readonly executable: string;
  readonly available: boolean;
  readonly version?: string;
  readonly error?: string;
}

const VERSION_PATTERN = /v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)/;

const parseVersion = (output: string): string | undefined => {
  const match = VERSION_PATTERN.exec(output);
  if (match?.[1] !== undefined) {
    return match[1];
  }
  const firstLine = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  return firstLine;
};

export interface RuntimeProbeOptions {
  readonly executable?: string;
  readonly versionArgs?: ReadonlyArray<string>;
}

export const probeRuntime = (
  provider: RuntimeProviderId,
  options?: RuntimeProbeOptions,
): Effect.Effect<RuntimeProbeResult, never, RuntimeCommandRunner> =>
  Effect.gen(function* () {
    const info = getRuntimeProvider(provider);
    const runner = yield* RuntimeCommandRunner;
    const executable = options?.executable ?? info.executable;
    const args = options?.versionArgs ?? info.versionArgs;
    const output = yield* runner.run(executable, args, {
      shell: process.platform === "win32",
    });
    const combined = `${output.stdout}\n${output.stderr}`.trim();
    const version = parseVersion(combined);

    if (output.spawnError !== undefined) {
      return {
        provider,
        executable,
        available: false,
        error: output.spawnError,
      };
    }

    if (output.exitCode !== 0) {
      return {
        provider,
        executable,
        available: false,
        error:
          combined.length > 0
            ? combined
            : `Exited with code ${output.exitCode}`,
      };
    }

    return {
      provider,
      executable,
      available: true,
      ...(version === undefined ? {} : { version }),
    };
  });
