import { useEffect, useState } from "react";
import { ArrowLeft, ChevronDown, ChevronRight, Download, Loader2 } from "lucide-react";
import { getVersion } from "@tauri-apps/api/app";
import { useUIStore } from "@/stores/uiStore";
import { exportDiagnosticFile } from "@/services/diagnosticExport";
import { registerBackHandler } from "@/lib/androidBack";

/** 使用指南（规范 UI5-5）：应用内 6 个问答 + 一键反馈问题 */
const QA: Array<{ q: string; a: string }> = [
  {
    q: "怎么开始一个故事？",
    a: "在书架上点「开始新故事」，选一个题材，再填主角名字，点开始就行。题材拿不准就选「随便来一个」，我们会帮你挑。",
  },
  {
    q: "AI 写得不满意怎么办？",
    a: "在回复下面点「重写」让它再写一遍；也可以长按/点消息里的「编辑」，把不满意的那段改掉；想调整 AI 的发散程度，去设置里的「创作自由度」；想管理文风预设，去「高级设置 → 文风与输出」（新开故事可在开局页选定文风，自由聊天可在右上角面板切换）。",
  },
  {
    q: "故事很长了会怎样？",
    a: "写得久了，AI 会开始忘记前面的细节。我们在快满的时候提醒你，可以一键整理成新的一卷，角色和剧情都会记住。整理提醒可在「高级设置 → 增强功能 → 整理提示」里开关。",
  },
  {
    q: "怎么在电脑和手机之间同步？",
    a: "设置 →「云同步」，用坚果云（或其他网盘）的 WebDAV 账号连一次。之后在另一台设备上也连同一个账号，点同步就能带过去。",
  },
  {
    q: "提示密钥不对或余额不足怎么办？",
    a: "密钥不对：去设置 → AI 服务 → 当前服务那一行的「更换」下面点「重新填写密钥」，重新粘贴一次。余额不足：打开你所用的服务官网充值，充值后不用重新设置。",
  },
  {
    q: "我的数据存在哪里？",
    a: "故事、角色和设置都保存在这台设备本地，不会自动上传。想换电脑或重装前，用设置里的「备份到文件」导出一份；云同步只在你主动点同步时才会上传。",
  },
];

export function HelpPage({ onBack }: { onBack: () => void }) {
  const notify = useUIStore((s) => s.notify);
  const [openIdx, setOpenIdx] = useState<number | null>(0);
  const [version, setVersion] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getVersion().then(setVersion).catch(() => setVersion(""));
  }, []);

  // Android 返回手势：使用指南退回设置主页
  useEffect(() => registerBackHandler(() => {
    onBack();
    return true;
  }), [onBack]);

  const exportDiagnostic = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const wrote = await exportDiagnosticFile();
      if (wrote) notify("已导出诊断信息（不包含密钥），可以发给开发者");
    } catch (e) {
      console.error("[help] export debug failed:", e);
      notify("导出失败，请重试");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="nx-settings">
      <div className="nx-topbar">
        <button className="nx-iconbtn" onClick={onBack} aria-label="返回设置">
          <ArrowLeft size={20} />
        </button>
        <div className="nx-topbar-title">使用指南</div>
      </div>

      <div className="nx-set-scroll">
        <div className="nx-set-wrap">
          <div className="nx-set-card nx-help-list">
            {QA.map((item, i) => {
              const open = openIdx === i;
              return (
                <button
                  key={item.q}
                  className="nx-help-item"
                  onClick={() => setOpenIdx(open ? null : i)}
                  aria-expanded={open}
                >
                  <span className="nx-help-q">
                    {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                    {item.q}
                  </span>
                  {open && <span className="nx-help-a">{item.a}</span>}
                </button>
              );
            })}
          </div>

          <div className="nx-set-card nx-help-foot">
            <div className="nx-set-row nx-set-row--static">
              <span className="nx-set-row-b">
                <span className="nx-set-t">遇到问题？</span>
                <span className="nx-set-d">导出一份诊断信息（不含密钥）发给开发者，能更快定位</span>
              </span>
              <button className="nx-btn nx-btn--ghost" disabled={busy} onClick={() => void exportDiagnostic()}>
                {busy ? <Loader2 size={15} className="seed-spin" /> : <Download size={15} />} 导出诊断
              </button>
            </div>
            <div className="nx-set-row nx-set-row--static">
              <span className="nx-set-row-b">
                <span className="nx-set-t">版本</span>
                <span className="nx-set-d">灵叙 Narra</span>
              </span>
              <span className="nx-set-d">{version || "—"}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
