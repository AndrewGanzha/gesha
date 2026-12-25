import { describe, expect, it } from "vitest";
import { Effect } from "effect";
import {
  AgentRuntime,
  getRuntimeProvider,
  runtimeProviders,
  type RuntimeRunRequest,
  type RuntimeRunResult,
} from "ai-factory-runtime";
import { fakeRuntimeLayer, runEffect } from "./helpers";

describe("runtime run contract", () => {
  it("exposes explicit provider capabilities", () => {
    for (const provider of runtimeProviders) {
      expect(provider.capabilities.headlessRun).toBe(true);
      expect(typeof provider.capabilities.modelSelection).toBe("boolean");
      expect(typeof provider.capabilities.mcpInjection).toBe("boolean");
    }
    expect(getRuntimeProvider("dsh").capabilities.modelSelection).toBe(false);
    expect(getRuntimeProvider("opencode").capabilities.modelSelection).toBe(
      true,
    );
    expect(getRuntimeProvider("omp").capabilities.modelSelection).toBe(true);
  });

  it("runs through a provider-independent fake runtime", async () => {
    const request: RuntimeRunRequest = {
      provider: "opencode",
      workspaceDir: "/tmp/workspace",
      prompt: "Implement the task",
      role: "implement",
      model: "test-model",
      agent: "build",
      timeoutMs: 5_000,
      signal: new AbortController().signal,
      mcp: {
        servers: {
          docs: {
            url: "https://example.test/mcp",
            headers: { Authorization: "{env:DOCS_TOKEN}" },
          },
        },
      },
      env: { AI_FACTORY_TASK: "task-1" },
    };
    let received: RuntimeRunRequest | undefined;
    const result: RuntimeRunResult = {
      provider: request.provider,
      model: request.model,
      agent: request.agent,
      executable: "opencode",
      exitCode: 0,
      finalMessage: "Done",
      stdout: "Done\n",
      stderr: "",
      durationMs: 42,
      timedOut: false,
      cancelled: false,
    };
    const layer = fakeRuntimeLayer((value) => {
      received = value;
      return Effect.succeed(result);
    });

    const actual = await runEffect(
      Effect.gen(function* () {
        const runtime = yield* AgentRuntime;
        return yield* runtime.run(request);
      }).pipe(Effect.provide(layer)),
    );

    expect(received).toBe(request);
    expect(actual).toEqual(result);
  });

  it("represents timeout and cancellation in the result", async () => {
    const layer = fakeRuntimeLayer(() =>
      Effect.succeed({
        provider: "omp",
        exitCode: -1,
        finalMessage: "",
        logPath: ".ai-factory/logs/task-1/implement.log",
        durationMs: 100,
        timedOut: false,
        cancelled: true,
      }),
    );

    const result = await runEffect(
      Effect.gen(function* () {
        const runtime = yield* AgentRuntime;
        return yield* runtime.run({
          provider: "omp",
          workspaceDir: "/tmp/workspace",
          prompt: "Review the task",
          role: "review",
        });
      }).pipe(Effect.provide(layer)),
    );

    expect(result.cancelled).toBe(true);
    expect(result.logPath).toBe(".ai-factory/logs/task-1/implement.log");
  });
});
