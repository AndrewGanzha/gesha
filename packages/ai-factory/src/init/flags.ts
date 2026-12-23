import type {
  RuntimeProviderId,
} from "ai-factory-runtime";
import type {
  ProjectType,
  ProviderKind,
  WorkflowMode,
} from "../config/schema";

export interface InitFlags {
  readonly directory: string;
  readonly yes: boolean;
  readonly dryRun: boolean;
  readonly tracker?: ProviderKind;
  readonly project?: string;
  readonly baseUrl?: string;
  readonly tokenEnv?: string;
  readonly scmProvider?: ProviderKind;
  readonly scmProject?: string;
  readonly scmBaseUrl?: string;
  readonly remote?: string;
  readonly projectName?: string;
  readonly projectType?: ProjectType;
  readonly defaultBranch?: string;
  readonly runtime?: RuntimeProviderId;
  readonly reviewRuntime?: RuntimeProviderId;
  readonly model?: string;
  readonly reviewModel?: string;
  readonly workflowMode?: WorkflowMode;
  readonly workflowSource?: string;
  readonly workflowRef?: string;
  readonly mcpConfig?: string;
  readonly engineeringChecks: ReadonlyArray<string>;
  readonly documentationChecks: ReadonlyArray<string>;
  readonly branchPrefix?: string;
}
