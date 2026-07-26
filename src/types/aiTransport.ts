import type { AskAiDataUse } from "./auditEvidence.js";

export interface ChatHistoryMessage {
  role: "user" | "assistant" | "system";
  content: string;
  ts?: number;
  dataUse?: AskAiDataUse;
}

export interface GeminiHistoryPart {
  text: string;
}

export interface GeminiHistoryMessage {
  role: "user" | "model";
  parts: [GeminiHistoryPart, ...GeminiHistoryPart[]];
}
