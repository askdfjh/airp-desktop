import { create } from "zustand";
import type { McpServer, McpTool, ToolDefinition } from "@/types";
import {
  loadMcpServers,
  insertMcpServer,
  updateMcpServer,
  deleteMcpServer,
} from "@/lib/db";
import { listTools } from "@/lib/mcpClient";

/** 对外暴露的工具名 → 真实服务器/工具名（OpenAI 函数名不允许冒号，且长度 ≤ 64） */
export interface McpToolBinding {
  serverId: string;
  toolName: string;
}

const toolBindings = new Map<string, McpToolBinding>();

const INVALID_TOOL_NAME = /[^a-zA-Z0-9_-]/g;

function shortHash(input: string): string {
  let h = 5381;
  for (let i = 0; i < input.length; i++) h = ((h << 5) + h + input.charCodeAt(i)) >>> 0;
  return h.toString(36).slice(-4).padStart(4, "0");
}

/** 生成符合 ^[a-zA-Z0-9_-]{1,64}$ 的对外工具名 */
export function toExposedToolName(serverId: string, toolName: string): string {
  const shortId = serverId.replace(INVALID_TOOL_NAME, "").slice(0, 6);
  const safeName = toolName.replace(INVALID_TOOL_NAME, "_");
  const full = `mcp_${shortId}__${safeName}`;
  if (full.length <= 64) return full;
  return `${full.slice(0, 59)}_${shortHash(`${serverId}:${toolName}`)}`.slice(0, 64);
}

interface McpState {
  servers: McpServer[];
  tools: McpTool[];
  /** 拉取工具失败原因（serverId → 错误文案） */
  toolErrors: Record<string, string>;
  loaded: boolean;
  activeServerIds: string[];
  loadFromDb: () => Promise<void>;
  addServer: (s: Omit<McpServer, "createdAt" | "updatedAt" | "status">) => Promise<void>;
  updateServer: (id: string, fields: Partial<Pick<McpServer, "name" | "url" | "transportType" | "config">>) => Promise<void>;
  removeServer: (id: string) => Promise<void>;
  setServerStatus: (id: string, status: McpServer["status"]) => Promise<void>;
  setActiveServers: (ids: string[]) => void;
  fetchTools: (serverId: string) => Promise<McpTool[]>;
  hasToolsForServer: (serverId: string) => boolean;
  resolveTool: (exposedName: string) => McpToolBinding | undefined;
  getActiveToolDefs: () => ToolDefinition[];
}

export const useMcpStore = create<McpState>((set, get) => ({
  servers: [],
  tools: [],
  toolErrors: {},
  loaded: false,
  activeServerIds: [],

  loadFromDb: async () => {
    try {
      const servers = await loadMcpServers();
      set({ servers, loaded: true });
    } catch (e) {
      console.error("[db] loadMcpServers failed:", e);
      set({ loaded: true });
    }
  },

  addServer: async (s) => {
    const now = Date.now();
    const newS: McpServer = { ...s, status: "disconnected", createdAt: now, updatedAt: now };
    await insertMcpServer(newS);
    set((st) => ({ servers: [newS, ...st.servers] }));
  },

  updateServer: async (id, fields) => {
    const now = Date.now();
    await updateMcpServer(id, { ...fields, updatedAt: now });
    set((st) => ({
      servers: st.servers.map((s) =>
        s.id === id ? { ...s, ...fields, updatedAt: now } : s
      ),
    }));
  },

  removeServer: async (id) => {
    await deleteMcpServer(id);
    const staleNames = new Set<string>();
    for (const [exposed, binding] of toolBindings) {
      if (binding.serverId === id) {
        staleNames.add(exposed);
        toolBindings.delete(exposed);
      }
    }
    set((st) => {
      const { [id]: _dropped, ...toolErrors } = st.toolErrors;
      return {
        servers: st.servers.filter((s) => s.id !== id),
        activeServerIds: st.activeServerIds.filter((sid) => sid !== id),
        tools: st.tools.filter((t) => !staleNames.has(t.name)),
        toolErrors,
      };
    });
  },

  setServerStatus: async (id, status) => {
    const now = Date.now();
    await updateMcpServer(id, { status, updatedAt: now });
    set((st) => ({
      servers: st.servers.map((s) =>
        s.id === id ? { ...s, status, updatedAt: now } : s
      ),
    }));
  },

  setActiveServers: (ids) => {
    set({ activeServerIds: ids });
  },

  fetchTools: async (serverId) => {
    const server = get().servers.find((s) => s.id === serverId);
    if (!server) return [];

    let rawTools: McpTool[];
    try {
      // 统一走 Rust http_fetch，避免 WebView CORS / CSP 拦截
      rawTools = await listTools(server.url);
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      set((st) => ({ toolErrors: { ...st.toolErrors, [serverId]: reason } }));
      await get().setServerStatus(serverId, "error");
      return [];
    }

    // 只替换当前服务器的工具，其他服务器的工具原样保留
    const staleNames = new Set<string>();
    for (const [exposed, binding] of toolBindings) {
      if (binding.serverId === serverId) {
        staleNames.add(exposed);
        toolBindings.delete(exposed);
      }
    }
    const exposedTools = rawTools.map((t) => {
      const exposed = toExposedToolName(serverId, t.name);
      toolBindings.set(exposed, { serverId, toolName: t.name });
      return { ...t, name: exposed };
    });

    set((st) => ({
      tools: [...st.tools.filter((t) => !staleNames.has(t.name)), ...exposedTools],
      toolErrors: { ...st.toolErrors, [serverId]: "" },
    }));
    await get().setServerStatus(serverId, "connected");
    return exposedTools;
  },

  hasToolsForServer: (serverId) =>
    get().tools.some((t) => toolBindings.get(t.name)?.serverId === serverId),

  resolveTool: (exposedName) => toolBindings.get(exposedName),

  getActiveToolDefs: () => {
    const { activeServerIds, tools } = get();
    const defs: ToolDefinition[] = [];
    for (const t of tools) {
      const binding = toolBindings.get(t.name);
      if (!binding || !activeServerIds.includes(binding.serverId)) continue;
      defs.push({
        type: "function",
        function: {
          name: t.name,
          description: t.description,
          parameters: t.inputSchema as Record<string, unknown>,
        },
      });
    }
    return defs;
  },
}));
