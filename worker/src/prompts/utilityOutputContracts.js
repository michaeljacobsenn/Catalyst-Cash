const REWARD_CATEGORY_VALUES = [
  "dining",
  "groceries",
  "gas",
  "travel",
  "transit",
  "online_shopping",
  "wholesale_clubs",
  "streaming",
  "drugstores",
  "catch-all",
];

const TRANSACTION_CATEGORY_VALUES = [
  "Groceries",
  "Dining",
  "Gas & Auto",
  "Housing",
  "Utilities",
  "Subscriptions",
  "Shopping",
  "Health",
  "Transportation",
  "Entertainment",
  "Education",
  "Personal Care",
  "Travel",
  "Transfer",
  "ATM Withdrawal",
  "Other",
];

const LOCATION_CATEGORIZATION_CONTRACT = {
  name: "catalyst_merchant_category",
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      category: { type: "string", enum: REWARD_CATEGORY_VALUES },
    },
    required: ["category"],
  },
};

const BATCH_CATEGORIZATION_CONTRACT = {
  name: "catalyst_transaction_categories",
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      results: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            input: { type: "string" },
            category: { type: "string", enum: TRANSACTION_CATEGORY_VALUES },
          },
          required: ["input", "category"],
        },
      },
    },
    required: ["results"],
  },
};

export function getUtilityOutputContract(variant) {
  if (variant === "location-categorization") return LOCATION_CATEGORIZATION_CONTRACT;
  if (variant === "batch-categorization") return BATCH_CATEGORIZATION_CONTRACT;
  return null;
}
