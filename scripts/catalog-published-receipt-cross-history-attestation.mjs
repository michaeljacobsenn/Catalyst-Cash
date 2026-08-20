export const PUBLISHED_RECEIPT_CROSS_HISTORY_DISPOSITION =
  "audit-only-not-deployment-proof";

export const PUBLISHED_RECEIPT_CROSS_HISTORY_ATTESTATION = Object.freeze({
  schemaVersion: 1,
  type: "catalog-published-receipt-cross-history-attestation",
  origin: Object.freeze({
    receiptToolingCommit: "5f5536b9ff763d2fa9505f03bdea62ee96a58964",
    deploymentSourceCommit: "4db542efda611018b0ee0a6d1352daa4e1bd27ff",
    deploymentSourceTree: "08fd67d698e9742f05b6f0b06daa1141e3c2d0b2",
    projectionModuleSha256:
      "599f7940cabaaa4e0d643a5bd42ffb7e321c22f835f92c60a424a120c92d967b",
    projectionCanonicalHash:
      "d7acf12eae64198150dcc440a2601dc4a05bcec974909fde4349f6f61f60474b",
    contentProjectionCanonicalHash:
      "84b51660e6711457aec7c8291d1b2acc8ab47645f463c4cea1960d1a9544e1df",
  }),
  intake: Object.freeze({
    targetCommit: "da15f6b832c7a4c56f22af2dcf7e5c40a74a41b8",
    targetTree: "385f9616716ae67f8923bfef733a49157a8541ba",
    contentProjectionCanonicalHash:
      "84b51660e6711457aec7c8291d1b2acc8ab47645f463c4cea1960d1a9544e1df",
    consumerActivation: "none",
  }),
});
