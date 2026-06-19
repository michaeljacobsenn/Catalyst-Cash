const DEFAULT_EXTERNAL_FLOW_GRACE_MS = 4_000;

let nextExternalFlowId = 0;
const activeExternalFlows = new Set<number>();
let externalFlowGraceUntil = 0;

export function beginExternalFlow(graceMs = DEFAULT_EXTERNAL_FLOW_GRACE_MS): () => void {
  const flowId = nextExternalFlowId + 1;
  nextExternalFlowId = flowId;
  activeExternalFlows.add(flowId);
  externalFlowGraceUntil = 0;

  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    activeExternalFlows.delete(flowId);
    if (activeExternalFlows.size === 0) {
      externalFlowGraceUntil = Date.now() + Math.max(0, graceMs);
    }
  };
}

export function isExternalFlowActive(now = Date.now()): boolean {
  return activeExternalFlows.size > 0 || externalFlowGraceUntil > now;
}

export function resetExternalFlowGuardsForTest(): void {
  activeExternalFlows.clear();
  externalFlowGraceUntil = 0;
  nextExternalFlowId = 0;
}
