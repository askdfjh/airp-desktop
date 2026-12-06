import type { PromptInjectionConfig, PromptRole, WorldInjectionAnchor } from "@/types";

const ROLES = new Set<PromptRole>(["system", "user", "assistant"]);
const ANCHORS = new Set<WorldInjectionAnchor>([
  "before",
  "after",
  "author_top",
  "author_bottom",
  "examples_top",
  "examples_bottom",
  "depth",
  "outlet",
]);

export function normalizePromptRole(value: unknown): PromptRole | null {
  if (typeof value !== "string") return null;
  const role = value.toLowerCase();
  return ROLES.has(role as PromptRole) ? (role as PromptRole) : null;
}

export function normalizePromptInjection(value: unknown): PromptInjectionConfig | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  if (raw.position !== "relative" && raw.position !== "absolute") return undefined;
  const depth = Number(raw.depth);
  const order = Number(raw.order);
  const role = normalizePromptRole(raw.role);
  if (!Number.isInteger(depth) || depth < 0 || depth > 1000) return undefined;
  if (!Number.isFinite(order) || order < -10000 || order > 10000) return undefined;
  if (!role) return undefined;
  const anchor = typeof raw.anchor === "string" && ANCHORS.has(raw.anchor as WorldInjectionAnchor)
    ? (raw.anchor as WorldInjectionAnchor)
    : undefined;
  return { position: raw.position, depth, order, role, anchor };
}

export function defaultPromptInjection(role: PromptRole = "system"): PromptInjectionConfig {
  return { position: "relative", depth: 0, order: 100, role };
}
