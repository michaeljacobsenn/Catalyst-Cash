import js from "@eslint/js";
import globals from "globals";
import tsParser from "@typescript-eslint/parser";
import tsPlugin from "@typescript-eslint/eslint-plugin";
import unusedImports from "eslint-plugin-unused-imports";

const sharedUnusedImportRules = {
  "no-useless-assignment": "off",
  "no-unused-vars": "off",
  "@typescript-eslint/no-unused-vars": "off",
  "unused-imports/no-unused-imports": "error",
  "unused-imports/no-unused-vars": [
    "error",
    {
      vars: "all",
      varsIgnorePattern: "^_",
      args: "after-used",
      argsIgnorePattern: "^_",
      ignoreRestSiblings: true,
    },
  ],
};

const vitestGlobals = {
  describe: "readonly",
  it: "readonly",
  test: "readonly",
  expect: "readonly",
  vi: "readonly",
  beforeEach: "readonly",
  afterEach: "readonly",
  beforeAll: "readonly",
  afterAll: "readonly",
};

export default [
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      "ios/**",
      "android/**",
      "site/**",
      "public/**",
      "test-results/**",
      "playwright-report/**",
      "coverage/**",
      ".eslintcache",
    ],
  },
  js.configs.recommended,
  {
    files: ["src/**/*.{js,jsx,ts,tsx}", "worker/src/**/*.js", "scripts/**/*.{js,cjs,mjs}", "playwright.config.{js,ts}", "eslint.config.js"],
    plugins: {
      "@typescript-eslint": tsPlugin,
      "unused-imports": unusedImports,
    },
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
      parserOptions: {
        ecmaVersion: "latest",
        sourceType: "module",
      },
    },
    rules: {
      ...sharedUnusedImportRules,
    },
  },
  {
    files: ["src/**/*.{ts,tsx}", "playwright.config.ts"],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaFeatures: {
          jsx: true,
        },
        ecmaVersion: "latest",
        sourceType: "module",
      },
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    rules: {
      "@typescript-eslint/no-non-null-assertion": "error",
      "no-undef": "off",
    },
  },
  {
    files: ["worker/src/**/*.js"],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
        ...globals.serviceworker,
      },
    },
  },
  {
    files: ["scripts/**/*.{js,cjs,mjs}", "playwright.config.js", "eslint.config.js"],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
  {
    // shared/ is imported by the app, the Worker and the scripts lane, so it is held to the
    // union of those globals. Without a block here it resolves none of them and every
    // platform builtin reads as undefined.
    files: ["shared/**/*.js"],
    plugins: { "unused-imports": unusedImports },
    rules: { ...sharedUnusedImportRules },
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
        ...globals.serviceworker,
      },
    },
  },
  {
    files: [
      "src/**/*.test.{js,ts,tsx}",
      "worker/src/**/*.test.js",
      "tests/**/*.ts",
    ],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
        ...vitestGlobals,
      },
    },
  },
];
