import { useState } from "react";
import { Plus, Trash2, Play, Square, RefreshCw, ChevronDown, ChevronRight } from "lucide-react";
import { useMcpStore } from "@/stores/mcpStore";
import { useUIStore } from "@/stores/uiStore";
import { healthCheck, listTools } from "@/lib/mcpClient";
import type { McpTool } from "@/types";

interface McpPanelProps {
  onClose?: () => void;
}

export function McpPanel(_props: McpPanelProps) {
  const { servers, activeServerIds, toolErrors, addServer, removeServer, setServerStatus, setActiveServers, resolveTool } = useMcpStore();
  const { setMcpActive } = useUIStore();
  const [showForm, setShowForm] = useState(false);
  const [expandedServer, setExpandedServer] = useState<string | null>(null);
  const [serverTools, setServerTools] = useState<Record<string, McpTool[]>>({});
  const [testing, setTesting] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, boolean>>({});

  const [formName, setFormName] = useState("");
  const [formUrl, setFormUrl] = useState("");
  const [formTransport, setFormTransport] = useState<"http" | "sse" | "stdio">("http");
  const [formHeaders, setFormHeaders] = useState("");

  const handleAdd = async () => {
    if (!formName.trim() || !formUrl.trim()) return;
    let parsedConfig: Record<string, unknown> = {};
    if (formHeaders.trim()) {
      try {
        parsedConfig = JSON.parse(formHeaders.trim());
      } catch {
        parsedConfig = { headers: formHeaders.trim() };
      }
    }
    await addServer({
      id: crypto.randomUUID(),
      name: formName.trim(),
      url: formUrl.trim(),
      transportType: formTransport,
      config: parsedConfig,
    });
    setFormName("");
    setFormUrl("");
    setFormTransport("http");
    setFormHeaders("");
    setShowForm(false);
  };

  const handleTest = async (id: string) => {
    const server = servers.find((s) => s.id === id);
    if (!server) return;
    setTesting(id);
    setTestResults((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    let ok = false;
    try {
      // Primary: listTools endpoint
      await listTools(server.url);
      ok = true;
    } catch {
      // Fallback: server health check
      ok = await healthCheck(server.url).catch(() => false);
    }
    setTestResults((prev) => ({ ...prev, [id]: ok }));
    if (activeServerIds.includes(id)) {
      setServerStatus(id, ok ? "connected" : "error");
    }
    setTimeout(() => setTestResults((prev) => {
      const n = { ...prev };
      delete n[id];
      return n;
    }), 5000);
    setTesting(null);
  };

  const handleFetchTools = async (id: string) => {
    // 走 store.fetchTools：统一 Rust http_fetch，失败时记录原因并把服务器标记为 error
    const tools = await useMcpStore.getState().fetchTools(id);
    setServerTools((prev) => ({ ...prev, [id]: tools }));
    setExpandedServer(id);
  };

  const toggleActive = async (id: string) => {
    const server = servers.find((s) => s.id === id);
    if (!server) return;
    const isActive = activeServerIds.includes(id);
    let nextIds: string[];
    if (isActive) {
      nextIds = activeServerIds.filter((x) => x !== id);
      setActiveServers(nextIds);
      setServerStatus(id, "disconnected");
    } else {
      nextIds = [...activeServerIds, id];
      setActiveServers(nextIds);
      // 拉取工具：成功即 connected，失败由 store 标记 error 并记录原因
      const tools = await useMcpStore.getState().fetchTools(id);
      setServerTools((prev) => ({ ...prev, [id]: tools }));
    }
    setMcpActive(nextIds.length > 0);
    const { setAppSetting } = await import("@/lib/db");
    await setAppSetting("mcp_active_server_ids", JSON.stringify(nextIds));
  };

  const toggleServerExpand = (id: string) => {
    if (expandedServer === id) {
      setExpandedServer(null);
    } else {
      setExpandedServer(id);
      if (!serverTools[id]) {
        handleFetchTools(id);
      }
    }
  };

  return (
    <div className="nx-set-card">
      <div className="nx-set-row">
        <span className="nx-set-row-b">
          <span className="nx-set-t">
            HTTP 工具服务器
            {servers.length > 0 && <span className="nx-set-custom">{servers.length}</span>}
          </span>
          <span className="nx-set-d">添加后 AI 可在对话中调用外部工具与数据服务（自定义 REST 接口，非标准 MCP 协议）。</span>
        </span>
        <div className="nx-set-btns">
          <button className="nx-btn nx-btn--ghost" onClick={() => setShowForm(!showForm)}>
            <Plus size={13} /> 添加
          </button>
        </div>
      </div>

      {showForm && (
        <div className="nx-set-body" style={{ paddingTop: 12 }}>
          <div className="nx-set-field" style={{ marginBottom: 8 }}>
            <input
              className="nx-input"
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              placeholder="服务器名称（如：文件管理）"
              aria-label="服务器名称"
            />
            <select
              className="nx-input"
              value={formTransport}
              onChange={(e) => setFormTransport(e.target.value as "http" | "sse" | "stdio")}
              aria-label="传输方式"
            >
              <option value="http">HTTP</option>
              <option value="sse">SSE</option>
              <option value="stdio">Stdio</option>
            </select>
          </div>
          <input
            className="nx-input"
            value={formUrl}
            onChange={(e) => setFormUrl(e.target.value)}
            placeholder="服务器地址（如：http://localhost:3000）"
            aria-label="服务器地址"
            style={{ width: "100%", marginBottom: 8 }}
          />
          <textarea
            className="nx-input"
            value={formHeaders}
            onChange={(e) => setFormHeaders(e.target.value)}
            placeholder="Headers（JSON 格式，可选）"
            aria-label="Headers"
            style={{ width: "100%", minHeight: 56, padding: 10, resize: "vertical", fontFamily: "ui-monospace, monospace", marginBottom: 8 }}
          />
          <div className="nx-set-btns" style={{ justifyContent: "flex-end" }}>
            <button
              className="nx-btn nx-btn--ghost"
              onClick={() => { setShowForm(false); setFormName(""); setFormUrl(""); setFormHeaders(""); }}
            >
              取消
            </button>
            <button className="nx-btn nx-btn--primary" onClick={() => void handleAdd()} disabled={!formName.trim() || !formUrl.trim()}>
              添加
            </button>
          </div>
        </div>
      )}

      {servers.length === 0 && (
        <div className="nx-set-row nx-set-row--static">
          <span className="nx-set-row-b">
            <span className="nx-set-d">还没有工具服务器。连接外部工具服务可以扩展 AI 能做的事。</span>
          </span>
        </div>
      )}

      {servers.map((server) => {
        const isActive = activeServerIds.includes(server.id);
        const isExpanded = expandedServer === server.id;
        const tools = serverTools[server.id] || [];
        const testingThis = testing === server.id;
        const testOk = testResults[server.id];

        return (
          <div key={server.id}>
            <div className="nx-set-row">
              <span className="nx-set-row-b">
                <span className="nx-set-t">
                  <button
                    className="nx-iconbtn"
                    style={{ width: 20, height: 20 }}
                    onClick={() => toggleServerExpand(server.id)}
                    aria-label={isExpanded ? "收起工具" : "查看工具"}
                  >
                    {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  </button>
                  {server.name}
                  <span className="nx-set-custom">{server.transportType.toUpperCase()}</span>
                  {server.status === "connected" && <span className="nx-set-dot on" />}
                  {server.status === "error" && <span className="nx-set-dot" style={{ background: "#ef4444" }} />}
                </span>
                <span className="nx-set-d" style={{ fontFamily: "ui-monospace, monospace", wordBreak: "break-all" }}>{server.url}</span>
                {testResults[server.id] !== undefined && (
                  <span className="nx-set-d" style={{ color: testOk ? "#22c55e" : "#ef4444" }}>
                    {testOk ? "连接成功" : "连接失败"}
                  </span>
                )}
                {server.status === "error" && toolErrors[server.id] && (
                  <span className="nx-set-d" style={{ color: "#ef4444", wordBreak: "break-all" }}>拉取工具失败：{toolErrors[server.id]}</span>
                )}
              </span>
              <div className="nx-set-btns">
                <button className="nx-btn nx-btn--ghost" onClick={() => void toggleActive(server.id)}>
                  {isActive ? <Square size={12} /> : <Play size={12} />}
                  {isActive ? "已启用" : "启用"}
                </button>
                <button className="nx-btn nx-btn--ghost" onClick={() => void handleTest(server.id)} aria-label="测试连接" style={{ width: 38, padding: 0, justifyContent: "center" }}>
                  <RefreshCw data-motion-essential size={13} style={{ animation: testingThis ? "mo-spin 1s linear infinite" : "none" }} />
                </button>
                <button className="nx-btn nx-btn--ghost" onClick={() => void removeServer(server.id)} aria-label="删除" style={{ width: 38, padding: 0, justifyContent: "center" }}>
                  <Trash2 size={13} />
                </button>
              </div>
            </div>

            {isExpanded && (
              <div className="nx-set-body">
                <div className="nx-set-d" style={{ marginBottom: 6 }}>可用工具（{tools.length}）</div>
                {tools.length === 0 ? (
                  <div className="nx-set-d">{testingThis ? "加载中…" : "暂无可用工具"}</div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {tools.map((tool) => (
                      <div key={tool.name} className="nx-set-d">
                        <div style={{ fontFamily: "ui-monospace, monospace", color: "var(--nr-ink-2)" }}>
                          {resolveTool(tool.name)?.toolName ?? tool.name}
                        </div>
                        {tool.description && <div>{tool.description}</div>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}

      <p className="nx-set-note">
        只连接可信服务器：工具可能读写文件、访问网络或调用本机与远程能力，请确认用途符合法律法规与第三方服务规则。需要模型支持 Function Calling。
      </p>
    </div>
  );
}
