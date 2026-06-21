import { useCallback, useState } from "react";

export interface PendingAuditSubmission<TFormData> {
  message: string;
  formData: TFormData;
  testMode: boolean;
}

export function usePendingAuditConsent<TFormData>() {
  const [pendingSubmission, setPendingSubmission] = useState<PendingAuditSubmission<TFormData> | null>(null);

  const queuePendingSubmission = useCallback((submission: PendingAuditSubmission<TFormData>) => {
    setPendingSubmission(submission);
  }, []);

  const clearPendingSubmission = useCallback(() => {
    setPendingSubmission(null);
  }, []);

  const resumePendingSubmission = useCallback(
    async (submit: (submission: PendingAuditSubmission<TFormData>) => Promise<void>) => {
      if (!pendingSubmission) return false;
      const submission = pendingSubmission;
      setPendingSubmission(null);
      await submit(submission);
      return true;
    },
    [pendingSubmission]
  );

  return {
    hasPendingSubmission: pendingSubmission !== null,
    queuePendingSubmission,
    clearPendingSubmission,
    resumePendingSubmission,
  };
}
