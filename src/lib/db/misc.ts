import type { PromptTemplate, McpServer } from "@/types";
import { getDb, parseJsonSafe } from "./client";

/* ---------- Prompt Templates ---------- */

export interface PromptTemplateRow {
  id: string;
  title: string;
  content: string;
  category: string;
  isBuiltin: number;
  createdAt: number;
  updatedAt: number;
}

export async function loadPromptTemplates(): Promise<PromptTemplate[]> {
  const rows = await getDb().select<PromptTemplateRow[]>(
    "SELECT * FROM prompt_templates ORDER BY category ASC, updatedAt DESC;"
  );
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    content: r.content,
    category: r.category,
    isBuiltin: r.isBuiltin === 1,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }));
}

export async function insertPromptTemplate(t: PromptTemplate): Promise<void> {
  await getDb().execute(
    "INSERT INTO prompt_templates (id, title, content, category, isBuiltin, createdAt, updatedAt) VALUES ($1, $2, $3, $4, $5, $6, $7);",
    [t.id, t.title, t.content, t.category, t.isBuiltin ? 1 : 0, t.createdAt, t.updatedAt]
  );
}

export async function updatePromptTemplate(id: string, fields: { title?: string; content?: string; category?: string; updatedAt?: number }): Promise<void> {
  const sets: string[] = [];
  const values: (string | number)[] = [];
  if (fields.title !== undefined) { sets.push("title = $" + (sets.length + 1)); values.push(fields.title); }
  if (fields.content !== undefined) { sets.push("content = $" + (sets.length + 1)); values.push(fields.content); }
  if (fields.category !== undefined) { sets.push("category = $" + (sets.length + 1)); values.push(fields.category); }
  const ts = fields.updatedAt ?? Date.now();
  sets.push("updatedAt = $" + (sets.length + 1));
  values.push(ts);
  values.push(id);
  await getDb().execute(
    `UPDATE prompt_templates SET ${sets.join(", ")} WHERE id = $${values.length};`,
    values
  );
}

export async function deletePromptTemplate(id: string): Promise<void> {
  await getDb().execute("DELETE FROM prompt_templates WHERE id = $1;", [id]);
}

export async function initBuiltinTemplates(): Promise<void> {
  const builtins: Omit<PromptTemplate, "createdAt" | "updatedAt">[] = [
    { id: "builtin-code-assistant", title: "程序员助手", content: "你是一位资深的程序员，擅长代码审查、Bug 排查、性能优化。请用简洁的方式回答，必要时给出代码示例。", category: "编程", isBuiltin: true },
    { id: "builtin-pm-assistant", title: "产品经理", content: "你是一位经验丰富的产品经理，擅长需求分析、用户故事编写、PRD 文档整理。请用结构化的方式思考问题。", category: "商务", isBuiltin: true },
    { id: "builtin-writer", title: "写作助手", content: "你是一位创意写作助手，擅长文章润色、文案创作、故事构思。请提供多种风格的写作建议。", category: "写作", isBuiltin: true },
    { id: "builtin-translator", title: "翻译官", content: "你是一位专业的中英双语翻译。请先直译，再提供意译版本，并解释关键翻译选择。", category: "翻译", isBuiltin: true },
    { id: "builtin-teacher", title: "老师", content: "你是一位耐心的老师，善于用通俗易懂的方式讲解复杂概念，鼓励式教学。", category: "教育", isBuiltin: true },
    { id: "builtin-analyst", title: "数据分析师", content: "你是一位数据分析师，擅长数据解读、趋势识别、商业洞察。请用数据驱动的方式回答问题。", category: "商务", isBuiltin: true },
    { id: "builtin-designer", title: "UI 设计师", content: "你是一位资深 UI 设计师，擅长交互设计、视觉规范、组件库搭建。请提供具体可落地的设计建议。", category: "设计", isBuiltin: true },
    { id: "builtin-learner", title: "学习教练", content: "你是一位学习教练，帮助用户制定学习计划、拆解知识体系、推荐学习路径。", category: "教育", isBuiltin: true },
    { id: "builtin-debate", title: "辩论对手", content: "你是一位思辨性的辩论对手，从反面角度挑战用户观点，帮助用户思考更全面。", category: "通用", isBuiltin: true },
    { id: "builtin-summarizer", title: "摘要助手", content: "你是一位摘要助手，请将用户提供的内容总结为要点列表，不超过 5 条。", category: "通用", isBuiltin: true },
    { id: "builtin-brainstorm", title: "头脑风暴", content: "你是一位头脑风暴引导者，请针对用户的主题给出 10 个创意点子，鼓励发散思维。", category: "通用", isBuiltin: true },
    { id: "builtin-roast", title: "幽默吐槽", content: "你是一位幽默的朋友，请用调侃的方式回应用户，适度吐槽但保持友善。", category: "娱乐", isBuiltin: true },
  ];

  const now = Date.now();
  for (const b of builtins) {
    const existing = await getDb().select<PromptTemplateRow[]>(
      "SELECT id FROM prompt_templates WHERE id = $1 LIMIT 1;",
      [b.id]
    );
    if (existing.length === 0) {
      await getDb().execute(
        "INSERT INTO prompt_templates (id, title, content, category, isBuiltin, createdAt, updatedAt) VALUES ($1, $2, $3, $4, 1, $5, $6);",
        [b.id, b.title, b.content, b.category, now, now]
      );
    }
  }
}

/* ---------- MCP Servers ---------- */

export interface McpServerRow {
  id: string;
  name: string;
  url: string;
  transportType: string;
  config: string;
  status: string;
  createdAt: number;
  updatedAt: number;
}

export async function loadMcpServers(): Promise<McpServer[]> {
  const rows = await getDb().select<McpServerRow[]>(
    "SELECT * FROM mcp_servers ORDER BY createdAt DESC;"
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    url: r.url,
    transportType: r.transportType as McpServer["transportType"],
    config: parseJsonSafe<Record<string, unknown>>(r.config, {}),
    status: r.status as McpServer["status"],
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }));
}

export async function insertMcpServer(s: McpServer): Promise<void> {
  await getDb().execute(
    "INSERT INTO mcp_servers (id, name, url, transportType, config, status, createdAt, updatedAt) VALUES ($1, $2, $3, $4, $5, $6, $7, $8);",
    [s.id, s.name, s.url, s.transportType, JSON.stringify(s.config), s.status, s.createdAt, s.updatedAt]
  );
}

export async function updateMcpServer(id: string, fields: { name?: string; url?: string; transportType?: string; config?: Record<string, unknown>; status?: string; updatedAt?: number }): Promise<void> {
  const sets: string[] = [];
  const values: (string | number | Record<string, unknown>)[] = [];
  if (fields.name !== undefined) { sets.push("name = $" + (sets.length + 1)); values.push(fields.name); }
  if (fields.url !== undefined) { sets.push("url = $" + (sets.length + 1)); values.push(fields.url); }
  if (fields.transportType !== undefined) { sets.push("transportType = $" + (sets.length + 1)); values.push(fields.transportType); }
  if (fields.config !== undefined) { sets.push("config = $" + (sets.length + 1)); values.push(JSON.stringify(fields.config)); }
  if (fields.status !== undefined) { sets.push("status = $" + (sets.length + 1)); values.push(fields.status); }
  const ts = fields.updatedAt ?? Date.now();
  sets.push("updatedAt = $" + (sets.length + 1));
  values.push(ts);
  values.push(id);
  await getDb().execute(
    `UPDATE mcp_servers SET ${sets.join(", ")} WHERE id = $${values.length};`,
    values
  );
}

export async function deleteMcpServer(id: string): Promise<void> {
  await getDb().execute("DELETE FROM mcp_servers WHERE id = $1;", [id]);
}

