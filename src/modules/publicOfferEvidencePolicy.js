/**
 * Public-offer records cannot become current from a URL, review date, or
 * self-declared status. The typed record adapter will replace this fail-closed
 * result only after it can mint an exact receipt-bound runtime capability.
 */
export function isPublicOfferEvidenceCurrent(offer, referenceDate) {
  void offer;
  void referenceDate;
  return false;
}
