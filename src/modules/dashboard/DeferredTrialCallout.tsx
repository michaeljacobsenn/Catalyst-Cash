import useComplimentaryTrialOffer from "../subscription/useComplimentaryTrialOffer.js";
import ProBanner from "../tabs/ProBanner.js";

interface DeferredTrialCalloutProps {
  onOpenPro: () => void;
}

export default function DeferredTrialCallout({ onOpenPro }: DeferredTrialCalloutProps) {
  const visible = useComplimentaryTrialOffer();
  if (visible !== true) return null;

  return (
    <section
      aria-label="Deferred Pro trial"
      data-home-complimentary-trial="true"
      style={{
        margin: "4px 16px 14px",
      }}
    >
      <ProBanner compact offerVariant="trial" paywallSource="dashboard" onUpgrade={onOpenPro} />
    </section>
  );
}
