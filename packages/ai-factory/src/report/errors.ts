import { Schema } from "effect";

export const AgentReportInvalidReason = Schema.Literals([
  "unterminated-block",
  "malformed-json",
  "invalid-report",
]);
export type AgentReportInvalidReason = typeof AgentReportInvalidReason.Type;

export class AgentReportMissingError extends Schema.TaggedError<AgentReportMissingError>()(
  "AgentReportMissingError",
  { message: Schema.String },
) {}

export class AgentReportInvalidError extends Schema.TaggedError<AgentReportInvalidError>()(
  "AgentReportInvalidError",
  {
    reason: AgentReportInvalidReason,
    message: Schema.String,
    block: Schema.optional(Schema.String),
  },
) {}

export type AgentReportError =
  | AgentReportMissingError
  | AgentReportInvalidError;
