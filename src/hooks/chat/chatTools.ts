import type { ToolCall, ToolDefinition } from "@/types";
import type { LoadedExtractedCard } from "@/lib/characterExtract";
import { logError } from "@/lib/appLog";
import { enqueueSerialWrite } from "@/lib/writeQueue";
import { getBuiltinTools, executeBuiltinTool } from "@/tools/builtinTools";
import { useMcpStore } from "@/stores/mcpStore";
import { callTool as callMcpTool } from "@/lib/mcpClient";
import { useProviderStore } from "@/stores/providerStore";
import { useSessionStore } from "@/stores/sessionStore";
import { useUIStore, surfaceAiBlocker } from "@/stores/uiStore";

/** 人名兜底身份：角色卡描述的第一句（人物表里当 identity 用） */
export function cardIdentity(card: LoadedExtractedCard): string {
  return (card.description || "").split(/[。！？!?\n]/)[0]?.trim().slice(0, 30) ?? "";
}

/** 关键写入（消息落库）失败：记日志并提示用户，避免静默丢消息。 */
export async function persistMessageWrite(key: string, run: () => Promise<void>, tag: string): Promise<boolean> {
  try {
    await enqueueSerialWrite(key, run);
    return true;
  } catch (e) {
    logError(tag, e instanceof Error ? e.message : String(e), e);
    useUIStore.getState().notify("消息保存失败，请检查运行日志");
    return false;
  }
}

// 检查当前是否配置了可用的模型服务；未配置时返回提示文案，配置正常返回 null
export function getSendBlocker(): string | null {
  const ps = useProviderStore.getState();
  // 压缩续集锁定：原会话只读，禁止继续写（分支不受限）
  const ss = useSessionStore.getState();
  const cur = ss.activeId ? ss.sessions.find((x) => x.id === ss.activeId) : null;
  if (cur?.locked) {
    return `该会话已整理锁定（第 ${cur.chainIndex ?? 1} 卷），请从续集会话继续，或创建分支独立发展`;
  }
  const provider = ps.providers.find((p) => p.id === ps.activeProviderId);
  if (!provider) return "未配置模型服务，请先在设置中配置";
  if (ps.enabledProviders[provider.id] === false) return "当前模型服务已停用，请在设置中启用";
  if (!provider.baseUrl) return "模型服务缺少 API 地址，请在设置中补充";
  if (!provider.apiKey || !provider.apiKey.trim()) return "模型服务缺少 API Key，请在设置中填写";
  if (!ps.activeModel) return "未选择模型，请在设置中选择";
  return null;
}

export function blockSend(reason: string) {
  // 规范 UI2-4：简洁模式下“未配置服务”不再弹 toast，改弹底部引导；其余维持 toast
  surfaceAiBlocker(reason);
}

export async function collectTools(includeBuiltin: boolean): Promise<ToolDefinition[]> {
  const defs: ToolDefinition[] = [];
  if (includeBuiltin) {
    defs.push(...getBuiltinTools(["web_search"]));
  }
  try {
    const state = useMcpStore.getState();
    for (const sid of state.activeServerIds) {
      if (!state.hasToolsForServer(sid)) {
        await state.fetchTools(sid);
      }
    }
    defs.push(...state.getActiveToolDefs());
  } catch {}
  return defs;
}

function safeParseArgs(raw: string): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  try {
    return { ok: true, value: raw?.trim() ? JSON.parse(raw) : {} };
  } catch (e) {
    return { ok: false, error: `工具参数不是合法 JSON：${(e as Error).message}；原始参数：${String(raw).slice(0, 200)}` };
  }
}

/** 当前模型是否已被标记为不支持 tools（降级成功后写入配置） */
export function modelToolsUnsupported(model: string): boolean {
  const ps = useProviderStore.getState();
  const provider = ps.providers.find((p) => p.id === ps.activeProviderId);
  return !!provider?.toolsUnsupportedModels?.includes(model);
}

/** 工具结果统一上限，避免大段正文/JSON 撑爆上下文 */
const TOOL_RESULT_LIMIT = 6000;

function truncateToolResult(result: string): string {
  if (result.length <= TOOL_RESULT_LIMIT) return result;
  return result.slice(0, TOOL_RESULT_LIMIT) + "\n…（已截断）";
}

async function executeToolRaw(tc: ToolCall): Promise<string> {
  const parsed = safeParseArgs(tc.function.arguments);
  // Built-in tools
  if (tc.function.name === "web_search") {
    if (!parsed.ok) return parsed.error;
    try {
      return await executeBuiltinTool(tc.function.name, parsed.value);
    } catch (e) {
      return "工具执行失败: " + (e instanceof Error ? e.message : String(e));
    }
  }
  // MCP tools（通过暴露名映射表定位真实服务器与工具名，不再按冒号拆分）
  const binding = useMcpStore.getState().resolveTool(tc.function.name);
  if (!binding) return "未知工具: " + tc.function.name;
  if (!parsed.ok) return parsed.error;
  try {
    const { servers } = useMcpStore.getState();
    const server = servers.find(s => s.id === binding.serverId);
    if (!server) return "工具服务器未找到";
    const result = await callMcpTool(server.url, binding.toolName, parsed.value);
    return typeof result === "string" ? result : JSON.stringify(result, null, 2);
  } catch (e) {
    return "工具调用失败: " + (e instanceof Error ? e.message : String(e));
  }
}

/** 统一出口：所有工具结果截断到 6000 字符（含内置搜索与 MCP）。 */
export async function executeTool(tc: ToolCall): Promise<string> {
  return truncateToolResult(await executeToolRaw(tc));
}

