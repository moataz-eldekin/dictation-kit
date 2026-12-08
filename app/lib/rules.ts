/**
 * Plain-code configuration the clinic can edit: templates, check settings, medicine names.
 * Pure parsing lives in lib/templates-core.ts so the browser can use it too.
 */
import { readFileSync } from "node:fs";
import { CHECK_RULES_FILE, MEDICINES_FILE, TEMPLATES_FILE } from "./config";
import type { CheckRules, Templates } from "./templates-core";

export function getTemplates(): Templates {
  const raw = JSON.parse(readFileSync(TEMPLATES_FILE, "utf8")) as { templates: Templates };
  return raw.templates;
}

export function getCheckRules(): CheckRules {
  const raw = JSON.parse(readFileSync(CHECK_RULES_FILE, "utf8")) as Omit<CheckRules, "medicines">;
  const medicines = readFileSync(MEDICINES_FILE, "utf8")
    .split("\n")
    .map((l) => l.trim().toLowerCase())
    .filter((l) => l && !l.startsWith("#"));
  return { ...raw, medicines };
}
