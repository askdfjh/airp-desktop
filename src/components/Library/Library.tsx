import { useEffect } from "react";
import { ArrowLeft, Sparkles, Upload } from "lucide-react";
import { useUIStore } from "@/stores/uiStore";
import { useCreateStore } from "@/stores/createStore";
import { registerBackHandler } from "@/lib/androidBack";
import { CharacterPanel } from "@/components/Settings/CharacterPanel";
import { WorldPanel } from "@/components/Settings/WorldPanel";

/**
 * 素材库外壳（规范 UI3-7）：两个标签页分别嵌入现有的角色面板与世界（规则书）面板，内容不改。
 * 顶部：让 AI 帮我写一个（打开现有 CreateModeView）/ 导入。
 * 从书架的“素材库”链接与快速开始页的“我的世界”卡片进入。
 */
export function Library() {
  const setSimpleRoute = useUIStore((s) => s.setSimpleRoute);
  const setCreateMode = useUIStore((s) => s.setCreateMode);
  const notify = useUIStore((s) => s.notify);
  const tab = useUIStore((s) => s.libraryTab);
  const setTab = useUIStore((s) => s.setLibraryTab);

  const openCreate = () => {
    useCreateStore.getState().open(tab === "character" ? "character" : "world");
    setCreateMode(tab === "character" ? "character" : "world");
  };

  // Android 返回手势：素材库回到书架（创建模式等上层弹层先由各自 handler 消费）
  useEffect(() => registerBackHandler(() => {
    const ui = useUIStore.getState();
    if (ui.createMode || ui.needConnectOpen) return false;
    ui.setSimpleRoute("home");
    return true;
  }), []);

  return (
    <div className="nx-page nx-lib">
      <div className="nx-topbar">
        <button className="nx-iconbtn" onClick={() => setSimpleRoute("home")} aria-label="返回书架" autoFocus>
          <ArrowLeft size={18} />
        </button>
        <span className="nx-topbar-title">素材库</span>
      </div>

      <div className="nx-tabs">
        <button className={`nx-tab ${tab === "character" ? "on" : ""}`} onClick={() => setTab("character")}>
          我的角色
        </button>
        <button className={`nx-tab ${tab === "world" ? "on" : ""}`} onClick={() => setTab("world")}>
          我的世界
        </button>
      </div>

      <div className="nx-lib-acts">
        <button className="nx-btn nx-btn--primary" onClick={openCreate}>
          <Sparkles size={16} /> 让 AI 帮我写一个{tab === "character" ? "角色" : "世界"}
        </button>
        <button
          className="nx-btn nx-btn--ghost"
          onClick={() => notify("导入功能还在开发中，可以先用「让 AI 帮我写一个」")}
        >
          <Upload size={16} /> 导入
        </button>
      </div>

      <div className="nx-page-scroll nx-lib-scroll">
        {tab === "character" ? <CharacterPanel simple /> : <WorldPanel simple />}
      </div>
    </div>
  );
}
