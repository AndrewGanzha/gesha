import { Schema } from "effect";

const NonEmptyString = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value: string) =>
      value.trim().length > 0 ? undefined : "must not be empty",
    ),
  ),
);

export const AgentReportStatus = Schema.Literals([
  "done",
  "needs-info",
  "blocked",
]);
export type AgentReportStatus = typeof AgentReportStatus.Type;

export const ReportVerificationResult = Schema.Literals([
  "passed",
  "failed",
  "skipped",
]);
export type ReportVerificationResult = typeof ReportVerificationResult.Type;

export const ReportVerification = Schema.Struct({
  command: NonEmptyString,
  result: ReportVerificationResult,
  details: Schema.optional(Schema.String),
});
export type ReportVerification = typeof ReportVerification.Type;

export const ReportFindingSeverity = Schema.Literals(["blocking", "advisory"]);
export type ReportFindingSeverity = typeof ReportFindingSeverity.Type;

export const ReportFinding = Schema.Struct({
  severity: ReportFindingSeverity,
  message: NonEmptyString,
  file: Schema.optional(NonEmptyString),
  line: Schema.optional(
    Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1))),
  ),
});
export type ReportFinding = typeof ReportFinding.Type;

const AgentReportShape = Schema.Struct({
  status: AgentReportStatus,
  summary: NonEmptyString,
  questions: Schema.Array(NonEmptyString),
  verification: Schema.Array(ReportVerification),
  findings: Schema.Array(ReportFinding),
});

export const AgentReport = AgentReportShape.pipe(
  Schema.check(
    Schema.makeFilter((report: typeof AgentReportShape.Type) => {
      if (report.status === "needs-info" && report.questions.length === 0) {
        return 'questions must contain at least one question when status is "needs-info"';
      }
      return undefined;
    }),
  ),
);
export type AgentReport = typeof AgentReport.Type;
