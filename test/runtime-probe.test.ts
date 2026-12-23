import { describe, expect, it } from "vitest";
import { Effect } from "effect";
import { probeRuntime } from "ai-factory-runtime";
import {
  fakeRunnerLayer,
  runEffect,
} from "./helpers";

describe("runtime probing", () => {
  it("reports version and availability", async () => {
    const layer = fakeRunnerLayer(() =>
      Effect.succeed({ exitCode: 0, stdout: "1.19.5\n", stderr: "" }),
    );
    const result = await runEffect(
      probeRuntime("opencode").pipe(Effect.provide(layer)),
    );

    expect(result.available).toBe(true);
    expect(result.version).toBe("1.19.5");
  });

  it("extracts a prefixed version", async () => {
    const layer = fakeRunnerLayer(() =>
      Effect.succeed({ exitCode: 0, stdout: "omp v18.13.2\n", stderr: "" }),
    );
    const result = await runEffect(
      probeRuntime("omp").pipe(Effect.provide(layer)),
    );

    expect(result.version).toBe("18.13.2");
  });

  it("turns a missing binary into an unavailable result", async () => {
    const layer = fakeRunnerLayer(() =>
      Effect.succeed({
        exitCode: -1,
        stdout: "",
        stderr: "",
        spawnError: "spawn dsh ENOENT",
      }),
    );
    const result = await runEffect(
      probeRuntime("dsh").pipe(Effect.provide(layer)),
    );

    expect(result.available).toBe(false);
    expect(result.error).toContain("ENOENT");
  });

  it("turns a non-zero exit into an unavailable result", async () => {
    const layer = fakeRunnerLayer(() =>
      Effect.succeed({
        exitCode: 1,
        stdout: "",
        stderr: "not recognised",
      }),
    );
    const result = await runEffect(
      probeRuntime("opencode").pipe(Effect.provide(layer)),
    );

    expect(result.available).toBe(false);
    expect(result.error).toContain("not recognised");
  });
});
