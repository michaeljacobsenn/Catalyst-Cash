export interface AskAiDataUse {
  intent: string;
  includedSections: string[];
  omittedSections: string[];
  disclosure: string;
  requiresClarification: boolean;
}

export interface DecisionEvidencePacket {
  evidenceRefs: string[];
  confidence: "high" | "medium" | "low";
  expectedImpact: string | null;
  keyAssumption: string | null;
  blocker: string | null;
  alternative: string | null;
  confirmationRequired: boolean;
  expiresAt: string | null;
}

export interface MoveOutcome {
  status: "pending" | "accepted" | "completed" | "deferred" | "rejected";
  reason?: string | null;
  expectedImpact?: string | null;
  observedResult?: string | null;
  updatedAt?: string | null;
}
