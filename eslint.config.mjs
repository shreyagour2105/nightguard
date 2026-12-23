import js from "@eslint/js"
import globals from "globals"
import ts from "typescript-eslint"
export default [
  { ignores: ["**/dist/**", "coverage/**", "runs/**"] },
  js.configs.recommended,
  { languageOptions: { globals: { ...globals.node, ...globals.browser } } },
  ...ts.configs.recommendedTypeChecked.map((config) => ({
    ...config,
    files: ["**/*.ts", "**/*.tsx"],
  })),
  {
    files: ["**/*.ts", "**/*.tsx"],
    languageOptions: { parserOptions: { projectService: true } },
  },
]
