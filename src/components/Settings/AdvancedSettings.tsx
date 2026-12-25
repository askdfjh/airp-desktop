import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronRight, Search } from "lucide-react";
import { useUIStore } from "@/stores/uiStore";
import { registerBackHandler } from "@/lib/androidBack";
import { ProviderConfigPanel } from "./ProviderConfig";
import { TabIndicator } from "@/components/motion";

/** 高级设置里的标签页键（与 ProviderConfig 的 NavKey 一致） */
type AdvTab = "models" | "character" | "world" | "generation" | "tools" | "plugins" | "data" | "about";

/** 简洁模式下隐藏了角色 / 规则书，顶部标签只留真实可调的入口 */
const ADV_TABS: Array<{ key: AdvTab; label: string }> = [
  { key: "models", label: "AI 服务" },
  { key: "generation", label: "文风与输出" },
  { key: "tools", label: "联网与工具" },
  { key: "plugins", label: "增强功能" },
  { key: "data", label: "数据与备份" },
  { key: "about", label: "关于" },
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
  { label: "回复长度 / 创作自由度", tab: "generation", keywords: "回复长度 创作自由度 创作风格 放开 发散 字数 稳定 平衡 天马行空" },
  { label: "默认思考档位", tab: "generation", keywords: "默认 思考 档位 低 中 高 自动 关闭 thinking level" },
  { label: "文风预设 / 新建文风预设", tab: "generation", keywords: "预设 文风 输出 风格" },
  { label: "温度 / Top P / Top K / Min P / 惩罚", tab: "generation", keywords: "温度 temperature top p k min 惩罚 penalty" },
  { label: "最大输出 / 文风指令", tab: "generation", keywords: "最大输出 max tokens 文风指令 输出风格指令 风格指令" },
  { label: "联网搜索服务商与密钥", tab: "tools", keywords: "联网 搜索 search 服务商 密钥" },
  { label: "HTTP 工具服务器（原 MCP）", tab: "tools", keywords: "工具 服务器 mcp http" },
  { label: "叙事节奏 / 人物与关系 / 场景暗线", tab: "plugins", keywords: "剧情 助手 叙事 节奏 人物 关系 交流意愿 暗线 幕后 后台" },
  { label: "整理提示（长故事提醒整理成新卷）", tab: "plugins", keywords: "长故事 整理 提示 压缩 新卷" },
  { label: "场景与推荐执行模型", tab: "plugins", keywords: "场景 推荐 模型 快速" },
  { label: "导出所选数据 / 加密密码", tab: "data", keywords: "导出 数据 加密 密码" },
  { label: "导入备份 / 选择分组", tab: "data", keywords: "导入 备份 恢复 分组" },
  { label: "WebDAV 地址 / 账号 / 云端备份 / 保留策略", tab: "data", keywords: "webdav 坚果云 云 同步 保留 备份" },
  { label: "导出诊断信息", tab: "data", keywords: "诊断 反馈 导出 debug" },
  { label: "版本 / 合规说明", tab: "about", keywords: "版本 合规 关于" },
  { label: "运行日志", tab: "about", keywords: "日志 运行 log" },
];

/**
 * 高级设置外壳。顶部只有两层：标题栏（返回 + 搜索入口）和标签栏。
 * 搜索框点放大镜才展开；说明文字只在首次进入时出现。
 */
export function AdvancedSettings({ onBack }: { onBack: () => void }) {
  const [tab, setTab] = useState<AdvTab>("models");
  const uiMode = useUIStore((s) => s.uiMode);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const advNoteSeen = useUIStore((s) => s.advNoteSeen);
  const setAdvNoteSeen = useUIStore((s) => s.setAdvNoteSeen);

  const closeSearch = () => {
    setSearchOpen(false);
    setQuery("");
  };
  // 搜索展开时，返回键先收起搜索
  const back = useCallback(() => {
    if (searchOpen) closeSearch();
    else onBack();
  }, [searchOpen, onBack]);

  // Android 返回手势：高级设置退回设置主页
  useEffect(() => registerBackHandler(() => {
    back();
    return true;
  }), [back]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return SEARCH_INDEX.filter((e) => (e.label + " " + e.keywords).toLowerCase().includes(q)).slice(0, 8);
  }, [query]);

  return (
    <div className="nx-settings">
      <div className="nx-topbar">
        <button className="nx-iconbtn" onClick={back} aria-label="返回设置">
          <ArrowLeft size={20} />
        </button>
        <div className="nx-topbar-title">高级设置</div>
        <div className="nx-topbar-sp" />
        <button
          className="nx-iconbtn"
          onClick={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
          aria-label={searchOpen ? "收起搜索" : "搜索设置项"}
          aria-expanded={searchOpen}
        >
          <Search size={18} />
        </button>
      </div>

      {searchOpen && (
        <div className="nx-adv-head nx-adv-head--search">
          <div className="nx-adv-search">
            <Search size={15} />
            <input
              value={query}
              autoFocus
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
                      closeSearch();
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
      )}

      {!advNoteSeen && (
        <div className="nx-adv-note-once">
          <span>这里的参数会影响 AI 的输出效果，不确定时保持默认就好。</span>
          <button className="nx-adv-note-ok" onClick={() => setAdvNoteSeen(true)}>
            知道了
          </button>
        </div>
      )}

      <div className="nx-adv-toolbar">
        <div className="nx-adv-tabs" role="tablist" aria-label="高级设置分区" ref={tabsRef} data-tabind>
          <TabIndicator listRef={tabsRef} activeKey={tab} variant={uiMode === "classic" ? "pill" : "underline"}
            className={uiMode === "classic" ? "nx-tab-ind--classic" : undefined} />
          {ADV_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              className={"nx-adv-tab" + (tab === t.key ? " on" : "")}
              data-tab-key={t.key}
              onClick={() => setTab(t.key)}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="nx-adv-panel">
        <ProviderConfigPanel
          embedded
          chromeless
          initialTab={tab}
          onTabChange={(t) => setTab(t as AdvTab)}
          hiddenTabs={["character", "world"]}
          onClose={onBack}
        />
      </div>
    </div>
  );
}
