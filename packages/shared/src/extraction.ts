export type ExtractionIssueCode =
  | "candidate"
  | "source-span"
  | "content"
  | "schema"
  | "duration"
  | "bias"
  | "empty";

export type ExtractionIssue = {
  code: ExtractionIssueCode;
  message: string;
  competencyId?: string;
};

export type ExtractionDrop = {
  name: string;
  reason: string;
};

export type ExtractionProgressUpdate = {
  phase: "finding-competencies" | "writing-competencies";
  completed: number;
  total: number;
  state: "waiting" | "generating";
};

/** The request id is added only at the main-process IPC boundary. */
export type ExtractionProgress = ExtractionProgressUpdate & {
  requestId: string;
};

export type CompetencyCandidate = {
  id: string;
  name: string;
  required: boolean;
  sourceSpan?: string;
  inferred: boolean;
};
