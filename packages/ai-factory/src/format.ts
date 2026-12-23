export const formatError = (error: unknown): string => {
  if (error !== null && typeof error === "object") {
    const record = error as {
      readonly _tag?: unknown;
      readonly message?: unknown;
      readonly directory?: unknown;
      readonly path?: unknown;
      readonly source?: unknown;
      readonly ref?: unknown;
      readonly name?: unknown;
    };
    switch (record._tag) {
      case "ConfigNotFoundError":
        return `No .ai-factory.yaml found in ${
          typeof record.directory === "string" ? record.directory : "this directory"
        }. Run "ai-factory init" first.`;
      case "ConfigAlreadyExistsError":
        return `${
          typeof record.path === "string" ? record.path : ".ai-factory.yaml"
        } already exists; refusing to overwrite it.`;
      case "ConfigReadError":
        return `Could not read ${
          typeof record.path === "string" ? record.path : "the configuration"
        }: ${typeof record.message === "string" ? record.message : "unknown error"}`;
      case "ConfigParseError":
        return `Could not parse ${
          typeof record.path === "string" ? record.path : "the configuration"
        }: ${typeof record.message === "string" ? record.message : "unknown error"}`;
      case "ConfigValidationError":
        return `Invalid configuration in ${
          typeof record.path === "string" ? record.path : ".ai-factory.yaml"
        }: ${typeof record.message === "string" ? record.message : "unknown error"}`;
      case "ConfigWriteError":
        return `Could not write ${
          typeof record.path === "string" ? record.path : "the configuration"
        }: ${typeof record.message === "string" ? record.message : "unknown error"}`;
      case "NotAGitRepositoryError":
        return `${
          typeof record.directory === "string" ? record.directory : "This directory"
        } is not inside a git repository.`;
      case "InitInputError":
        return typeof record.message === "string"
          ? record.message
          : "Missing input for initialization.";
      case "InitAbortedError":
        return "Initialization cancelled.";
      case "McpInputError":
        return `MCP config ${
          typeof record.path === "string" ? record.path : ""
        }: ${typeof record.message === "string" ? record.message : "unknown error"}`;
      case "InvalidMcpServerNameError":
        return `Invalid MCP server name: ${
          typeof record.name === "string" ? record.name : "unknown"
        }`;
      case "WorkflowResolutionError":
        return `Could not resolve workflow source ${
          typeof record.source === "string" ? record.source : ""
        } at ${typeof record.ref === "string" ? record.ref : "unknown ref"}: ${
          typeof record.message === "string" ? record.message : "unknown error"
        }`;
      default:
        break;
    }
    if (typeof record.message === "string" && record.message.length > 0) {
      return record.message;
    }
  }
  return String(error);
};
