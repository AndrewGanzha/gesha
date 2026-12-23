import type {
  RuntimeProbeResult,
  RuntimeProviderId,
} from "ai-factory-runtime";
import type {
  LimitsConfig,
  McpServerConfig,
  ProjectConfig,
  ProjectType,
  ProviderKind,
  RuntimeConfig,
  ScmConfig,
  TrackerConfig,
  WorkflowConfig,
} from "../config/schema.ts";

export interface GitInfo {
  readonly root: string;
  readonly remotes: ReadonlyArray<{ readonly name: string; readonly url: string }>;
  readonly remoteName?: string;
  readonly remoteUrl?: string;
  readonly currentBranch?: string;
  readonly defaultBranch?: string;
  readonly excludePath: string;
  readonly excludeHasAiFactory: boolean;
}

export interface WorkflowDetection {
  readonly agentsMd: boolean;
  readonly providers: Readonly<Record<RuntimeProviderId, boolean>>;
}

export interface DetectedProject {
  readonly directory: string;
  readonly root: string;
  readonly projectName: string;
  readonly git: GitInfo;
  readonly provider?: ProviderKind;
  readonly projectPath?: string;
  readonly baseUrl?: string;
  readonly projectType?: ProjectType;
  readonly projectTypeCandidates: ReadonlyArray<ProjectType>;
  readonly checks: {
    readonly engineering: ReadonlyArray<string>;
    readonly documentation: ReadonlyArray<string>;
  };
  readonly workflow: WorkflowDetection;
  readonly runtimes: ReadonlyArray<RuntimeProbeResult>;
  readonly tokenEnv?: string;
  readonly tokenPresent: boolean;
}

export interface InitAnswers {
  readonly projectName: string;
  readonly projectType: ProjectType;
  readonly defaultBranch: string;
  readonly tracker: TrackerConfig;
  readonly scm: ScmConfig;
  readonly runtime: RuntimeConfig;
  readonly workflow: WorkflowConfig;
  readonly mcpServers: Readonly<Record<string, McpServerConfig>>;
  readonly checks: {
    readonly engineering: ReadonlyArray<string>;
    readonly documentation: ReadonlyArray<string>;
  };
  readonly limits: LimitsConfig;
}

export interface InitPlan {
  readonly config: ProjectConfig;
  readonly configPath: string;
  readonly configYaml: string;
  readonly excludePath: string;
  readonly addExcludePattern: boolean;
  readonly warnings: ReadonlyArray<string>;
  readonly actions: ReadonlyArray<string>;
}

export const defaultLimits: LimitsConfig = {
  maxAttempts: 3,
  maxParallel: 2,
};
