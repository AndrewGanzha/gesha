import { Effect, Schema } from "effect";
import {
  AgentReportInvalidError,
  AgentReportMissingError,
  type AgentReportError,
} from "./errors";
import { AgentReport } from "./schema";

interface AgentReportBlock {
  readonly content: string;
  readonly terminated: boolean;
}

interface OpenFence {
  readonly marker: "`" | "~";
  readonly length: number;
  readonly report: boolean;
  readonly lines: Array<string>;
}

const OPENING_FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const CLOSING_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const MAX_ERROR_BLOCK_CHARS = 2_000;

const findLastAgentReportBlock = (
  message: string,
): AgentReportBlock | undefined => {
  const blocks: Array<AgentReportBlock> = [];
  let open: OpenFence | undefined;

  for (const line of message.split(/\r\n|\n|\r/)) {
    if (open === undefined) {
      const match = OPENING_FENCE.exec(line);
      const markerText = match?.[1];
      if (markerText === undefined) {
        continue;
      }
      const marker = markerText.startsWith("`") ? "`" : "~";
      const info = (match?.[2] ?? "").trim();
      if (marker === "`" && info.includes("`")) {
        continue;
      }
      open = {
        marker,
        length: markerText.length,
        report: info === "ai-factory",
        lines: [],
      };
      continue;
    }

    const closingText = CLOSING_FENCE.exec(line)?.[1];
    if (
      closingText !== undefined &&
      closingText.startsWith(open.marker) &&
      closingText.length >= open.length
    ) {
      if (open.report) {
        blocks.push({ content: open.lines.join("\n"), terminated: true });
      }
      open = undefined;
      continue;
    }

    if (open.report) {
      open.lines.push(line);
    }
  }

  if (open?.report === true) {
    blocks.push({ content: open.lines.join("\n"), terminated: false });
  }
  return blocks.at(-1);
};

const excerpt = (block: string): string =>
  block.length <= MAX_ERROR_BLOCK_CHARS
    ? block
    : `${block.slice(0, MAX_ERROR_BLOCK_CHARS)}…`;

const describe = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

export const parseAgentReport = (
  message: string,
): Effect.Effect<AgentReport, AgentReportError> =>
  Effect.gen(function* () {
    const block = findLastAgentReportBlock(message);
    if (block === undefined) {
      return yield* new AgentReportMissingError({
        message:
          "Agent output did not contain a fenced ```ai-factory report block.",
      });
    }

    if (!block.terminated) {
      return yield* new AgentReportInvalidError({
        reason: "unterminated-block",
        message: "The fenced ```ai-factory report block is not closed.",
        block: excerpt(block.content),
      });
    }

    let raw: unknown;
    try {
      raw = JSON.parse(block.content);
    } catch (cause) {
      return yield* new AgentReportInvalidError({
        reason: "malformed-json",
        message: `The ai-factory report block is not valid JSON: ${describe(cause)}`,
        block: excerpt(block.content),
      });
    }

    return yield* Schema.decodeUnknownEffect(AgentReport)(raw).pipe(
      Effect.mapError(
        (error) =>
          new AgentReportInvalidError({
            reason: "invalid-report",
            message: `The ai-factory report does not match the expected schema: ${error.message}`,
            block: excerpt(block.content),
          }),
      ),
    );
  });
