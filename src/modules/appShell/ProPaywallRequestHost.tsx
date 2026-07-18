import { useEffect, useState } from "react";

import {
  normalizeProPaywallSource,
  PRO_PAYWALL_REQUEST_EVENT,
  type ProPaywallRequestDetail,
  type ProPaywallSource,
} from "../paywallRequest.js";
import DashboardProPaywall from "../dashboard/DashboardProPaywall.js";

interface ActivePaywallRequest {
  id: number;
  source: ProPaywallSource;
}

let nextPaywallRequestId = 0;

export default function ProPaywallRequestHost() {
  const [request, setRequest] = useState<ActivePaywallRequest | null>(null);

  useEffect(() => {
    const handleRequest = (event: Event) => {
      const requestEvent = event as CustomEvent<ProPaywallRequestDetail>;
      event.preventDefault();
      setRequest({
        id: ++nextPaywallRequestId,
        source: normalizeProPaywallSource(requestEvent.detail?.source),
      });
    };
    window.addEventListener(PRO_PAYWALL_REQUEST_EVENT, handleRequest);
    return () => window.removeEventListener(PRO_PAYWALL_REQUEST_EVENT, handleRequest);
  }, []);

  if (!request) return null;
  const requestId = request.id;
  return (
    <DashboardProPaywall
      key={requestId}
      source={request.source}
      onClose={() => {
        setRequest((current) => current?.id === requestId ? null : current);
      }}
    />
  );
}
