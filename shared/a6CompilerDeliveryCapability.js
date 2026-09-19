const capabilities = new WeakMap();

export function issueVerifiedCompilerDeliveryCapability(envelope, attestationHash) {
  const capability = Object.freeze({ type: "a6-verified-compiler-delivery" });
  capabilities.set(capability, { envelope, attestationHash });
  return capability;
}

export function acceptsVerifiedCompilerDeliveryCapability(capability, envelope) {
  return capabilities.get(capability)?.envelope === envelope;
}
