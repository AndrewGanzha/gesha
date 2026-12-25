import { describe, expect, it } from "vitest";
import { Effect } from "effect";
import {
  AgentReportMissingError,
  AgentReportInvalidError,
  parseAgentReport,
} from "ai-factory";
import { runEffect } from "./helpers";

const baseReport = {
  status: "done",
  summary: "Implemented the runtime contract.",
  questions: [],
  verification: [
    { command: "pnpm test", result: "passed" },
    { command: "pnpm typecheck", result: "passed" },
  ],
  findings: [],
} as const;

const fence = (json: string, marker = "ai-factory"): string =>
  ["```" + marker, json, "```"].join("\n");

const parse = (message: string) => runEffect(parseAgentReport(message));
const parseError = (message: string) =>
  runEffect(Effect.flip(parseAgentReport(message)));

describe("agent report parsing", () => {
  it("parses a valid done report", async () => {
    const report = await parse(
      ["Finished the work.", "", fence(JSON.stringify(baseReport))].join("\n"),
    );

    expect(report).toEqual(baseReport);
  });

  it("parses a needs-info report with questions", async () => {
    const report = await parse(
      fence(
        JSON.stringify({
          ...baseReport,
          status: "needs-info",
          questions: ["Which branch should the task target?"],
        }),
      ),
    );

    expect(report.status).toBe("needs-info");
    expect(report.questions).toEqual([
      "Which branch should the task target?",
    ]);
  });

  it("parses a blocked report with a blocking finding", async () => {
    const report = await parse(
      fence(
        JSON.stringify({
          ...baseReport,
          status: "blocked",
          summary: "Cannot continue.",
          findings: [
            {
              severity: "blocking",
              message: "Required secret is missing.",
              file: "src/config.ts",
              line: 10,
            },
          ],
        }),
      ),
    );

    expect(report.status).toBe("blocked");
    expect(report.findings[0]).toMatchObject({
      severity: "blocking",
      line: 10,
    });
  });

  it("uses the last ai-factory block", async () => {
    const earlier = { ...baseReport, summary: "Earlier draft." };
    const later = { ...baseReport, summary: "Final answer." };

    const report = await parse(
      [fence(JSON.stringify(earlier)), "More text.", fence(JSON.stringify(later))].join(
        "\n",
      ),
    );

    expect(report.summary).toBe("Final answer.");
  });

  it("ignores quoted examples and nested blocks", async () => {
    const example = JSON.stringify({ ...baseReport, summary: "Example only." });
    const actual = JSON.stringify({ ...baseReport, summary: "Actual." });
    const quoted = example
      .split("\n")
      .map((line) => `> ${line}`)
      .join("\n");
    const message = [
      "> ```ai-factory",
      quoted,
      "> ```",
      "",
      "````markdown",
      "```ai-factory",
      example,
      "```",
      "````",
      "",
      fence(actual),
    ].join("\n");

    const report = await parse(message);

    expect(report.summary).toBe("Actual.");
  });

  it("ignores unrelated JSON fences", async () => {
    const message = [
      "```json",
      JSON.stringify(baseReport),
      "```",
    ].join("\n");

    const error = await parseError(message);

    expect(error).toBeInstanceOf(AgentReportMissingError);
  });

  it("fails when no report block exists", async () => {
    const error = await parseError("I finished the task.");

    expect(error._tag).toBe("AgentReportMissingError");
    expect((error as AgentReportMissingError).message).toContain("ai-factory");
  });

  it("fails on malformed JSON", async () => {
    const error = await parseError(fence("{ not json"));

    expect(error).toBeInstanceOf(AgentReportInvalidError);
    expect((error as AgentReportInvalidError).reason).toBe("malformed-json");
  });

  it("fails on an unterminated block", async () => {
    const error = await parseError(
      ["```ai-factory", JSON.stringify(baseReport)].join("\n"),
    );

    expect(error).toBeInstanceOf(AgentReportInvalidError);
    expect((error as AgentReportInvalidError).reason).toBe(
      "unterminated-block",
    );
  });

  it("fails when required fields are missing or invalid", async () => {
    const cases = [
      { ...baseReport, status: "maybe" },
      { ...baseReport, summary: "   " },
      { ...baseReport, questions: undefined },
      { ...baseReport, verification: [{ command: "", result: "passed" }] },
      { ...baseReport, findings: [{ severity: "critical", message: "x" }] },
    ];

    for (const report of cases) {
      const error = await parseError(fence(JSON.stringify(report)));
      expect(error).toBeInstanceOf(AgentReportInvalidError);
      expect((error as AgentReportInvalidError).reason).toBe("invalid-report");
    }
  });

  it("rejects needs-info without questions", async () => {
    const error = await parseError(
      fence(JSON.stringify({ ...baseReport, status: "needs-info" })),
    );

    expect(error).toBeInstanceOf(AgentReportInvalidError);
    expect((error as AgentReportInvalidError).reason).toBe("invalid-report");
  });

  it("does not fall back to an earlier valid report", async () => {
    const message = [
      fence(JSON.stringify(baseReport)),
      fence("{ not json"),
    ].join("\n");

    const error = await parseError(message);

    expect(error).toBeInstanceOf(AgentReportInvalidError);
    expect((error as AgentReportInvalidError).reason).toBe("malformed-json");
  });

  it("handles Windows line endings", async () => {
    const report = await parse(
      ["Done.", fence(JSON.stringify(baseReport))].join("\r\n"),
    );

    expect(report.status).toBe("done");
  });
});
