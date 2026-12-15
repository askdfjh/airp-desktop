import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { ChevronDown, ChevronRight, ExternalLink } from "lucide-react";
import { RuntimeLogPanel } from "./RuntimeLogPanel";
import { openExternalUrl } from "@/lib/friendlyError";
import { useUIStore } from "@/stores/uiStore";

const legalRiskItems = [
  "违法或违规内容：不要生成、传播、协助制作违法信息，或用本软件规避平台、安全与内容治理规则。",
  "个人信息与隐私：导入、同步、发送他人个人信息前，应确认有合法来源、必要目的和相应授权。",
  "著作权与知识产权：上传、改写、生成、导出作品时，应避免侵犯他人著作权、商标权、肖像权或其他权益。",
  "数据与云同步：启用 WebDAV、第三方模型、联网搜索或 MCP 后，相关内容可能离开本机并由外部服务处理。",
  "外部工具调用：MCP 与搜索工具可能访问网络、读取外部数据或调用第三方服务，请只连接可信服务。",
  "专业建议边界：涉及法律、医疗、金融、未成年人保护等高风险事项时，请以专业机构或主管部门意见为准。",
];

const references = [
  { label: "生成式人工智能服务管理暂行办法", href: "https://www.cac.gov.cn/2023-07/13/c_1690898327029107.htm" },
  { label: "个人信息保护法", href: "https://www.npc.gov.cn/npc/c30834/202108/a8c4e3672c74491a80b53a172bb753fe.shtml" },
  { label: "著作权法", href: "https://www.npc.gov.cn/npc/c2/c30834/202011/t20201111_308842.html" },
  { label: "网络安全法", href: "https://www.npc.gov.cn/zgrdw/npc/xinwen/2016-11/07/content_2001605.htm" },
];

/**
 * 关于：说明性内容按行排，不再一屏三块同款卡片；
 * 法条与日志收在行内，展开才出现。
 */
export function AboutPanel() {
  const [showLogs, setShowLogs] = useState(false);
  const [appVersion, setAppVersion] = useState("");
  const uiMode = useUIStore((s) => s.uiMode);
  const setUiMode = useUIStore((s) => s.setUiMode);
  const closeSettings = useUIStore((s) => s.closeSettings);
  const setSimpleRoute = useUIStore((s) => s.setSimpleRoute);

  useEffect(() => {
    getVersion().then(setAppVersion).catch(() => setAppVersion(""));
  }, []);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="nx-set-card">
        <div className="nx-set-row">
          <span className="nx-set-row-b">
            <span className="nx-set-t">关于灵叙 Narra · v{appVersion || "1.0.0"}</span>
            <span className="nx-set-d">本地运行的文字创作与排版工具，桌面端与移动端共用一套数据结构和界面。</span>
          </span>
        </div>

        {uiMode === "classic" && (
          <div className="nx-set-row">
            <span className="nx-set-row-b">
              <span className="nx-set-t">简洁界面</span>
              <span className="nx-set-d">常用操作收进书架、新故事与简洁设置，原有功能都在高级设置里。</span>
            </span>
            <div className="nx-set-btns">
              <button
                className="nx-btn nx-btn--ghost"
                onClick={() => {
                  setUiMode("simple");
                  setSimpleRoute("home");
                  closeSettings();
                }}
              >
                切到简洁界面
              </button>
            </div>
          </div>
        )}

        <div className="nx-set-row">
          <span className="nx-set-row-b">
            <span className="nx-set-t">内置内容说明</span>
            <span className="nx-set-d">内置预设（设定模板、角色示例、提示模板）仅供演示与参考，不代表现实立场；创作内容由你自行负责。</span>
          </span>
        </div>

        <div className="nx-set-row">
          <span className="nx-set-row-b">
            <span className="nx-set-t">软件本体免费</span>
            <span className="nx-set-d">软件本体免费使用；你自行配置的模型 API、搜索 API、WebDAV、MCP 与流量由对应第三方按其规则收费。</span>
          </span>
        </div>

        <div className="nx-set-row">
          <span className="nx-set-row-b">
            <span className="nx-set-t">外联能力需留意</span>
            <span className="nx-set-d">不启用第三方模型、搜索、云同步或 MCP 时数据保存在本机；启用后按外部服务的隐私政策与计费规则判断。</span>
          </span>
        </div>

        <div className="nx-set-row">
          <span className="nx-set-row-b">
            <span className="nx-set-t">运行日志</span>
            <span className="nx-set-d">出问题时把日志导出给开发者，文件保存在本机。</span>
          </span>
          <div className="nx-set-btns">
            <button className="nx-btn nx-btn--ghost" onClick={() => setShowLogs((v) => !v)}>
              {showLogs ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              {showLogs ? "收起" : "查看"}
            </button>
          </div>
        </div>
      </div>

      {showLogs && <RuntimeLogPanel />}

      <div className="nx-set-card">
        <div className="nx-set-row nx-set-row--static">
          <span className="nx-set-row-b">
            <span className="nx-set-t">使用时需要特别注意</span>
          </span>
        </div>
        {legalRiskItems.map((item, idx) => (
          <div key={item} className="nx-set-row nx-set-row--static">
            <span className="nx-set-d" style={{ lineHeight: 1.75 }}>
              <span style={{ color: "var(--nr-ink-2)", marginRight: 8 }}>{idx + 1}</span>
              {item}
            </span>
          </div>
        ))}
      </div>

      <div className="nx-set-card">
        <div className="nx-set-row nx-set-row--wrap">
          <span className="nx-set-label">参考法规</span>
          <div className="nx-set-btns">
            {references.map((ref) => (
              <a
                key={ref.href}
                className="nx-btn nx-btn--ghost"
                href={ref.href}
                onClick={(e) => {
                  e.preventDefault();
                  void openExternalUrl(ref.href);
                }}
              >
                {ref.label}
                <ExternalLink size={12} />
              </a>
            ))}
          </div>
        </div>
        <p className="nx-set-note">以上仅作使用提醒，不构成法律意见；涉及经营、公开发布或敏感数据时请先自行核验合规要求。</p>
      </div>
    </div>
  );
}
