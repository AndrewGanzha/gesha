import { Schema } from "effect";

export class NotAGitRepositoryError extends Schema.TaggedError<NotAGitRepositoryError>()(
  "NotAGitRepositoryError",
  { directory: Schema.String },
) {}

export class WorkflowResolutionError extends Schema.TaggedError<WorkflowResolutionError>()(
  "WorkflowResolutionError",
  { source: Schema.String, ref: Schema.String, message: Schema.String },
) {}

export class McpInputError extends Schema.TaggedError<McpInputError>()(
  "McpInputError",
  { path: Schema.String, message: Schema.String },
) {}

export class InvalidMcpServerNameError extends Schema.TaggedError<InvalidMcpServerNameError>()(
  "InvalidMcpServerNameError",
  { name: Schema.String },
) {}

export class InitInputError extends Schema.TaggedError<InitInputError>()(
  "InitInputError",
  { message: Schema.String },
) {}

export class InitAbortedError extends Schema.TaggedError<InitAbortedError>()(
  "InitAbortedError",
  {},
) {}

export type InitError =
  | NotAGitRepositoryError
  | WorkflowResolutionError
  | McpInputError
  | InvalidMcpServerNameError
  | InitInputError
  | InitAbortedError;
