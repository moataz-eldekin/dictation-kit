/** Template and check-rule shapes. No Node imports: used by the server and the browser. */
import type { TemplateKey } from "./types";

export type TemplateSection = { key: string; title: string; say: string[] };
export type Template = { label: string; titles: string[]; sections: TemplateSection[] };
export type Templates = Record<TemplateKey, Template>;

export type CheckRules = {
  lowConfidence: number;
  coverage: number;
  allowedAddedWords: string[];
  soundAlikes: [string, string][];
  medicines: string[];
};

export const TEMPLATE_KEYS: TemplateKey[] = ["radiology", "op_note", "consult_letter", "progress_note"];

export function isTemplateKey(v: unknown): v is TemplateKey {
  return typeof v === "string" && (TEMPLATE_KEYS as string[]).includes(v);
}
