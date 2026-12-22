export interface SummaryInput {
  url: string;
  title: string | null;
  siteName: string | null;
  description: string | null;
  content: string | null;
  /** Tags the user already has, so the model can reuse them instead of inventing near-duplicates. */
  existingTags: string[];
}

export interface SummaryResult {
  summary: string;
  keyPoints: string[];
  tags: string[];
  model: string;
}

export interface Summarizer {
  readonly name: string;
  summarize(input: SummaryInput): Promise<SummaryResult>;
}

export class AiError extends Error {
  constructor(
    message: string,
    readonly permanent = false,
  ) {
    super(message);
  }
}
