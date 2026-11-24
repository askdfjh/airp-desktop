import { useState } from "react";
import { ChevronDown, ChevronRight, ExternalLink, Gift, Scale, ShieldAlert } from "lucide-react";
import { ComplianceNotice } from "./ComplianceNotice";
import { RuntimeLogPanel } from "./RuntimeLogPanel";
import { useUIStore, type UIMode } from "@/stores/uiStore";

const legalRiskItems = [
  "违法或违规内容：不要生成、传播、协助制作违法信息，或用本软件规避平台、安全与内容治理规则。",
  "个人信息与隐私：导入、同步、发送他人个人信息前，应确认有合法来源、必要目的和相应授权。",
  "著作权与知识产权：上传、改写、生成、导出作品时，应避免侵犯他人著作权、商标权、肖像权或其他权益。",
  "数据与云同步：启用 WebDAV、第三方模型、联网搜索或 MCP 后，相关内容可能离开本机并由外部服务处理。",
  "外部工具调用：MCP 与搜索工具可能访问网络、读取外部数据或调用第三方服务，请只连接可信服务。",
  "专业建议边界：涉及法律、医疗、金融、未成年人保护等高风险事项时，请以专业机构或主管部门意见为准。",
];

const references = [
  { label: "《生成式人工智能服务管理暂行办法》", href: "https://www.cac.gov.cn/2023-07/13/c_1690898327029107.htm" },
  { label: "《中华人民共和国个人信息保护法》", href: "https://www.npc.gov.cn/npc/c30834/202108/a8c4e3672c74491a80b53a172bb753fe.shtml" },
  { label: "《中华人民共和国著作权法》", href: "https://www.npc.gov.cn/npc/c2/c30834/202011/t20201111_308842.html" },
  { label: "《中华人民共和国网络安全法》", href: "https://www.npc.gov.cn/zgrdw/npc/xinwen/2016-11/07/content_2001605.htm" },
];

export function AboutPanel() {
  const [showLogs, setShowLogs] = useState(false);
  // 规范 UI2-1：界面模式临时开关（正式设置入口在第 5 批）
  const uiMode = useUIStore((s) => s.uiMode);
  const setUiMode = useUIStore((s) => s.setUiMode);
  const modeOptions: Array<{ value: UIMode; label: string }> = [
    { value: "simple", label: "简洁" },
    { value: "classic", label: "经典" },
  ];
  return (
    <div style={{ maxWidth: 760, width: "100%", margin: "0 auto", display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ padding: 22, borderRadius: 22, background: "var(--seed-surface)", border: "1px solid var(--seed-border)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div style={{ width: 46, height: 46, borderRadius: 18, background: "var(--seed-accent-bg)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--seed-accent)", flexShrink: 0 }}>
            <Scale size={22} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 18, fontWeight: 700, color: "var(--seed-fg)", marginBottom: 3 }}>关于灵叙 Narra</div>
            <div style={{ fontSize: 12, lineHeight: 1.7, color: "var(--seed-muted)" }}>
              本软件是本地运行的文字创作与排版优化工具，支持桌面端与移动端共用数据结构与界面能力。
            </div>
          </div>
        </div>
      </div>

      {/* 界面模式临时开关（规范 UI2-1，正式入口第 5 批补） */}
      <div style={{ padding: "12px 14px", borderRadius: 16, background: "var(--seed-surface)", border: "1px dashed var(--seed-accent-border)", display: "flex", alignItems: "center", gap: 12 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: "var(--seed-fg)" }}>界面模式</div>
          <div style={{ fontSize: 11, lineHeight: 1.6, color: "var(--seed-muted)", marginTop: 2 }}>
            简洁=新界面（首次连接引导等）；经典=原有界面。开发期临时开关，正式设置入口后续批次提供。
          </div>
        </div>
        <div style={{ display: "inline-flex", borderRadius: 10, border: "1px solid var(--seed-border)", overflow: "hidden", flexShrink: 0 }}>
          {modeOptions.map((opt) => {
            const active = uiMode === opt.value;
            return (
              <button
                key={opt.value}
                onClick={() => setUiMode(opt.value)}
                style={{
                  width: 64,
                  height: 44,
                  border: "none",
                  cursor: "pointer",
                  fontSize: 13,
                  fontWeight: active ? 600 : 400,
                  color: active ? "#fff" : "var(--seed-fg)",
                  background: active ? "var(--seed-accent)" : "transparent",
                  fontFamily: "inherit",
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
        <div style={{ padding: 16, borderRadius: 18, background: "var(--seed-surface)", border: "1px solid var(--seed-border)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8, color: "var(--info)" }}>
            <Scale size={15} />
            <span style={{ fontSize: 13, fontWeight: 650, color: "var(--seed-fg)" }}>内置内容说明</span>
          </div>
          <div style={{ fontSize: 12, lineHeight: 1.7, color: "var(--seed-muted)" }}>
            软件内置的预设内容（设定模板、角色示例、提示模板等）仅供演示与功能参考，不代表任何现实立场或专业意见；具体使用与创作内容由使用者自行负责。
          </div>
        </div>

        <div style={{ padding: 16, borderRadius: 18, background: "var(--seed-surface)", border: "1px solid var(--seed-border)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8, color: "var(--success)" }}>
            <Gift size={15} />
            <span style={{ fontSize: 13, fontWeight: 650, color: "var(--seed-fg)" }}>软件本体免费</span>
          </div>
          <div style={{ fontSize: 12, lineHeight: 1.7, color: "var(--seed-muted)" }}>
            本软件本体供免费使用；你自行配置的模型 API、搜索 API、WebDAV 云盘、MCP 服务或网络流量，可能由对应第三方服务按其规则收费。
          </div>
        </div>

        <div style={{ padding: 16, borderRadius: 18, background: "var(--seed-surface)", border: "1px solid var(--seed-border)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8, color: "var(--warning)" }}>
            <ShieldAlert size={15} />
            <span style={{ fontSize: 13, fontWeight: 650, color: "var(--seed-fg)" }}>外联能力需留意</span>
          </div>
          <div style={{ fontSize: 12, lineHeight: 1.7, color: "var(--seed-muted)" }}>
            不启用第三方模型、搜索、云同步或 MCP 时，主要数据保存在本机；启用后，请按外部服务的隐私政策、服务条款和计费规则判断是否适合使用。
          </div>
        </div>
      </div>

      <div style={{ marginTop: 6, padding: "12px 14px", borderRadius: 16, background: "color-mix(in srgb, var(--seed-surface) 54%, transparent)", border: "1px solid color-mix(in srgb, var(--seed-border) 58%, transparent)", opacity: 0.86 }}>
        <div style={{ fontSize: "var(--fs-11)", fontWeight: 550, color: "color-mix(in srgb, var(--seed-muted) 86%, transparent)", marginBottom: 10 }}>使用时需要特别注意</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {legalRiskItems.map((item, idx) => (
            <div key={item} style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
              <span style={{ width: 16, height: 16, borderRadius: 999, background: "transparent", border: "1px solid color-mix(in srgb, var(--seed-border) 50%, transparent)", color: "color-mix(in srgb, var(--seed-muted) 72%, transparent)", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: "var(--fs-9)", flexShrink: 0 }}>
                {idx + 1}
              </span>
              <span style={{ fontSize: "var(--fs-10)", lineHeight: 1.65, color: "color-mix(in srgb, var(--seed-muted) 80%, transparent)" }}>{item}</span>
            </div>
          ))}
        </div>
      </div>

      <div style={{ padding: "10px 12px", borderRadius: 16, background: "transparent", border: "1px solid color-mix(in srgb, var(--seed-border) 45%, transparent)", opacity: 0.72 }}>
        <div style={{ fontSize: "var(--fs-10)", fontWeight: 520, color: "color-mix(in srgb, var(--seed-muted) 86%, transparent)", marginBottom: 8 }}>参考法规</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {references.map((ref) => (
            <a
              key={ref.href}
              href={ref.href}
              target="_blank"
              rel="noreferrer"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "4px 8px",
                borderRadius: 999,
                border: "1px solid var(--seed-border)",
                background: "transparent",
                color: "color-mix(in srgb, var(--seed-muted) 82%, transparent)",
                textDecoration: "none",
                fontSize: "var(--fs-9)",
              }}
            >
              {ref.label}
              <ExternalLink size={10} />
            </a>
          ))}
        </div>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
        <button
          onClick={() => setShowLogs((v) => !v)}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            padding: "6px 12px",
            borderRadius: 12,
            border: "1px solid var(--seed-border)",
            background: "var(--seed-surface)",
            color: "var(--seed-fg)",
            fontSize: 13,
            fontWeight: 550,
            cursor: "pointer",
          }}
        >
          {showLogs ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          运行日志
        </button>
      </div>

      {showLogs && <RuntimeLogPanel />}

      <ComplianceNotice title="中国法律风险提示">
        下列内容仅作使用提醒，不构成法律意见；如果用途涉及经营、公开发布、收费服务或处理敏感数据，请先自行核验合规要求。
      </ComplianceNotice>
    </div>
  );
}
