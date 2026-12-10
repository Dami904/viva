import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["node_modules", "contracts", "dist", "web/dist", "site/vendor", "src/abi.ts"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { console: "readonly", process: "readonly", fetch: "readonly", URL: "readonly", TextEncoder: "readonly", TextDecoder: "readonly", setTimeout: "readonly", crypto: "readonly", Buffer: "readonly" } },
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      // Secrets are read in one place (accountFromEnv in src/chain.ts), by name, and never printed.
      "no-restricted-syntax": [
        "error",
        {
          selector: "MemberExpression[object.object.name='process'][object.property.name='env'][property.name=/PRIVATE_KEY|API_KEY|SECRET|MNEMONIC/]",
          message: "Read secrets only through the loader in src/chain.ts.",
        },
        {
          selector: "VariableDeclarator[id.type='ObjectPattern'][init.object.name='process'][init.property.name='env']",
          message: "Destructuring process.env is allowed only in src/chain.ts.",
        },
        {
          selector: "MemberExpression[computed=true][object.object.name='process'][object.property.name='env']",
          message: "Dynamic process.env access is allowed only in src/chain.ts.",
        },
      ],
    },
  },
  { files: ["src/chain.ts"], rules: { "no-restricted-syntax": "off" } },
);
