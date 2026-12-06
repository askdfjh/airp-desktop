import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ChevronRight, Search } from "lucide-react";
import { useUIStore } from "@/stores/uiStore";
import { READER_FONT_OPTIONS } from "@/lib/simpleSettingsMap";
import { registerBackHandler } from "@/lib/androidBack";
import { ProviderConfigPanel } from "./ProviderConfig";

/** 高级设置里的标签页键（与 ProviderConfig 的 NavKey 一致） */
type AdvTab = "models" | "character" | "world" | "generation" | "tools" | "plugins" | "data" | "about";

/** 简洁模式下隐藏了角色 / 规则书，顶部标签只留真实可调的入口 */
const ADV_TABS: Array<{ key: AdvTab; label: string; hint: string }> = [
  { key: "models", label: "AI 服务", hint: "密钥、模型、提示词" },
  { key: "generation", label: "文风与输出", hint: "预设、温度、长度" },
  { key: "tools", label: "联网与工具", hint: "搜索、MCP" },
  { key: "plugins", label: "增强功能", hint: "剧情防护、长故事" },
  { key: "data", label: "数据与备份", hint: "导出、导入、云同步" },
  { key: "about", label: "关于", hint: "版本与合规" },
];

/** 搜索索引：只做「标签页名称 + 设置项名称」的简单匹配（规范 UI5-6） */
const SEARCH_INDEX: Array<{ label: string; tab: AdvTab; keywords: string }> = [
  { label: "服务列表 / 添加服务 / 编辑名称", tab: "models", keywords: "服务 服务商 模型 添加 删除 名称 provider" },
  { label: "密钥与接口地址", tab: "models", keywords: "密钥 key api 地址 baseurl 中转" },
  { label: "思考参数（自动 / 始终 / 不发送）", tab: "models", keywords: "思考 thinking 推理" },
  { label: "上下文窗口", tab: "models", keywords: "上下文 窗口 context 长度" },
  { label: "模型列表 / 获取模型 / 手动添加", tab: "models", keywords: "模型 列表 获取 手动 搜索" },
  { label: "视觉标记", tab: "models", keywords: "视觉 看图 图片 vision" },
  { label: "提示词注入", tab: "models", keywords: "提示词 注入 prompt 模板" },
  { label: "预设选择 / 新建预设", tab: "generation", keywords: "预设 文风 输出 风格" },
  { label: "温度 / Top P / Top K / Min P / 惩罚", tab: "generation", keywords: "温度 temperature top p k min 惩罚 penalty" },
  { label: "最大输出 / 输出风格指令", tab: "generation", keywords: "最大输出 max tokens 风格指令" },
  { label: "联网搜索服务商与密钥", tab: "tools", keywords: "联网 搜索 search 服务商 密钥" },
  { label: "HTTP 工具服务器（原 MCP）", tab: "tools", keywords: "工具 服务器 mcp http" },
  { label: "叙事防护 / 剧情推进 / 角色后台进展", tab: "plugins", keywords: "剧情 插件 防护 推进 后台" },
  { label: "随机世界事件", tab: "plugins", keywords: "随机 世界 事件" },
  { label: "长故事自动整理（自动 / 询问 / 关闭）", tab: "plugins", keywords: "长故事 整理 压缩 自动" },
  { label: "场景与推荐执行模型", tab: "plugins", keywords: "场景 推荐 模型 快速" },
  { label: "酒馆兼容 / 预设导入导出 / 世界书转规则书", tab: "plugins", keywords: "酒馆 SillyTavern 预设 世界书 规则书 导入 导出 兼容" },
  { label: "导出所选数据 / 加密密码", tab: "data", keywords: "导出 数据 加密 密码" },
  { label: "导入备份 / 选择分组", tab: "data", keywords: "导入 备份 恢复 分组" },
  { label: "WebDAV 地址 / 账号 / 云端备份 / 保留策略", tab: "data", keywords: "webdav 坚果云 云 同步 保留 备份" },
  { label: "导出诊断信息 / 运行日志", tab: "data", keywords: "诊断 日志 反馈" },
  { label: "版本 / 合规说明", tab: "about", keywords: "版本 合规 关于" },
];

export function AdvancedSettings({ onBack }: { onBack: () => void }) {
  const setUiMode = useUIStore((s) => s.setUiMode);
  const closeSettings = useUIStore((s) => s.closeSettings);
  const setSimpleRoute = useUIStore((s) => s.setSimpleRoute);
  const readerFont = useUIStore((s) => s.readerFont);
  const setReaderFont = useUIStore((s) => s.setReaderFont);
  const [tab, setTab] = useState<AdvTab>("models");
  const [query, setQuery] = useState("");

  // Android 返回手势：高级设置退回设置主页
  useEffect(() => registerBackHandler(() => {
    onBack();
    return true;
  }), [onBack]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return SEARCH_INDEX.filter((e) => (e.label + " " + e.keywords).toLowerCase().includes(q)).slice(0, 8);
  }, [query]);

  return (
    <div className="nx-settings">
      <div className="nx-topbar">
        <button className="nx-iconbtn" onClick={onBack} aria-label="返回设置">
          <ArrowLeft size={20} />
        </button>
        <div className="nx-topbar-title">高级设置</div>
      </div>

      <div className="nx-adv-head">
        <div className="nx-setadv-note">这里的参数会影响 AI 的输出效果，不确定时保持默认就好。</div>
        <div className="nx-adv-search">
          <Search size={15} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜设置项，比如“温度”“提示词”“日志”"
            aria-label="搜索设置项"
          />
        </div>
        {query.trim() !== "" && (
          <div className="nx-adv-results">
            {matches.length === 0 ? (
              <div className="nx-adv-result nx-adv-result--empty">没有找到，换个词试试</div>
            ) : (
              matches.map((m) => (
                <button
                  key={m.label}
                  className="nx-adv-result"
                  onClick={() => {
                    setTab(m.tab);
                    setQuery("");
                  }}
                >
                  <span>{m.label}</span>
                  <ChevronRight size={14} />
                </button>
              ))
            )}
          </div>
        )}
      </div>

      <div className="nx-adv-toolbar">
        <div className="nx-adv-fontrow">
          <span className="nx-adv-fontlabel">正文字体</span>
          <div className="nx-set-seg">
            {READER_FONT_OPTIONS.map((o) => (
              <button key={o.id} className={readerFont === o.id ? "on" : ""} onClick={() => setReaderFont(o.id)} title={o.hint}>
                {o.label}
              </button>
            ))}
          </div>
        </div>
        <div className="nx-adv-tabs" role="tablist" aria-label="高级设置分区">
          {ADV_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              className={"nx-adv-tab" + (tab === t.key ? " on" : "")}
              onClick={() => setTab(t.key)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="nx-adv-tabhint">{ADV_TABS.find((t) => t.key === tab)?.hint}</div>
      </div>

      <div className="nx-adv-panel">
        <ProviderConfigPanel
          embedded
          chromeless
          phase="in"
          initialTab={tab}
          onTabChange={(t) => setTab(t as AdvTab)}
          hiddenTabs={["character", "world"]}
          onClose={onBack}
        />
      </div>

      <div className="nx-adv-foot">
        <button
          className="nx-btn nx-btn--text"
          onClick={() => {
            setUiMode("classic");
            setSimpleRoute("home");
            closeSettings();
          }}
        >
          切回经典界面
        </button>
      </div>
    </div>
  );
}
