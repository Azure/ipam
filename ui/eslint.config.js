import js from "@eslint/js";
import globals from "globals";

import eslintReact from "@eslint-react/eslint-plugin";
import reactHooks from "eslint-plugin-react-hooks";

export default [
  // Ignore build output
  { ignores: ["dist/"] },

  // Base ESLint recommended rules
  js.configs.recommended,

  // Configuration for root-level JS files (config files, etc.)
  {
    files: ["*.js", "*.mjs", "*.cjs"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        ...globals.node,
      },
    },
    rules: {
      "no-unused-vars": "off",
      "no-prototype-builtins": "off",
      "no-constant-binary-expression": "off",
    },
  },

  // Configuration for source JS files (non-JSX)
  {
    files: ["src/**/*.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        ...globals.node,
        ...globals.browser,
      },
    },
    rules: {
      "no-unused-vars": "off",
      "no-prototype-builtins": "off",
      "no-constant-binary-expression": "off",
    },
  },

  // React recommended rules, for components in .jsx files and custom hooks in .js files
  {
    ...eslintReact.configs.recommended,
    files: ["src/**/*.{js,jsx}"],
  },

  // The React config above turns on JSX parsing. Turn it back off for .js files, so JSX in a .js file
  // stays a parsing error and components keep to .jsx.
  {
    files: ["src/**/*.js"],
    languageOptions: {
      parserOptions: {
        ecmaFeatures: {
          jsx: false,
        },
      },
    },
  },

  // Import React APIs by name, as React's documentation does. Restricting the default export also
  // rejects a namespace import, and a leftover React.X then fails no-undef.
  {
    files: ["src/**/*.{js,jsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "react",
              importNames: ["default"],
              message: "Import React APIs by name, such as import { useState } from \"react\". JSX doesn't need React in scope.",
            },
          ],
        },
      ],
    },
  },

  // Disable RSC rules (Vite SPA, not using React Server Components)
  // Disable rules-of-hooks and exhaustive-deps (covered by react-hooks)
  // Disable set-state-in-effect (widespread pattern, to be addressed incrementally)
  {
    files: ["src/**/*.{js,jsx}"],
    rules: {
      "@eslint-react/rsc-function-definition": "off",
      "@eslint-react/no-nested-component-definitions": "warn",
      "@eslint-react/rules-of-hooks": "off",
      "@eslint-react/exhaustive-deps": "off",
      "@eslint-react/set-state-in-effect": "off",
    },
  },

  // React Hooks + React Compiler rules (consolidated in eslint-plugin-react-hooks v7). Custom
  // hooks have no JSX, so they're .js files and need these rules as much as components do.
  {
    ...reactHooks.configs.flat["recommended-latest"],
    files: ["src/**/*.{js,jsx}"],
  },

  // React Compiler rule overrides
  // - set-state-in-effect: widespread pattern, to be addressed incrementally
  {
    files: ["src/**/*.{js,jsx}"],
    rules: {
      "react-hooks/set-state-in-effect": "off",
    },
  },

  // Configuration for React JSX files
  {
    files: ["src/**/*.jsx"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      parserOptions: {
        ecmaFeatures: {
          jsx: true,
        },
      },
      globals: {
        ...globals.node,
        ...globals.browser,
      },
    },
    rules: {
      "no-unused-vars": "off",
      "no-prototype-builtins": "off",
      "no-constant-binary-expression": "off",
    },
  },
];
