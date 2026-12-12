import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, Cloud, Loader2, RefreshCw } from "lucide-react";
import { useUIStore } from "@/stores/uiStore";
import { saveSyncConfig, loadSyncConfig, type SyncConfig } from "@/lib/webdavSync";
import { testConnection, runSync, type ConflictChoice, type SyncOutcome } from "@/services/webdavClient";
import { openExternalUrl } from "@/lib/friendlyError";
import { registerBackHandler } from "@/lib/androidBack";

const JIANGUOYUN_URL = "https://dav.jianguoyun.com/dav/";
/** 坚果云「账户信息 → 安全选项」页面（应用密码在这里创建） */
const JIANGUOYUN_SECURITY_PAGE = "https://www.jianguoyun.com/dc/SecurityInfo";

type Provider = "jianguoyun" | "other";

interface Props {
  onBack: () => void;
  /** 连接并保存成功（含同步完成后）回到简洁设置 */
  onDone: () => void;
}

/** 云同步向导（规范 UI5-4）：选服务 → 填账号和应用密码 → 测试连接 → 立即同步一次 */
export function SyncWizard({ onBack, onDone }: Props) {
  const notify = useUIStore((s) => s.notify);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [provider, setProvider] = useState<Provider>("jianguoyun");
  const [cfg, setCfg] = useState<SyncConfig>({ url: JIANGUOYUN_URL, username: "", password: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verified, setVerified] = useState(false);
  const [outcomes, setOutcomes] = useState<SyncOutcome[] | null>(null);
  const [conflictOpen, setConflictOpen] = useState(false);
  const conflictResolve = useRef<((c: ConflictChoice) => void) | null>(null);

  // Android 返回手势与左上角返回一致：先退步骤，第 1 步再退回设置主页
  useEffect(() => {
    if (step === 1 && !verified) return;
    return registerBackHandler(() => {
      if (step === 3 || verified) {
        onBack();
        return true;
      }
      setStep((s) => (s === 3 ? 2 : 1));
      return true;
    });
  }, [step, verified, onBack]);

  const pickProvider = async (p: Provider) => {
    setProvider(p);
    if (p === "jianguoyun") {
      setCfg({ url: JIANGUOYUN_URL, username: "", password: "" });
    } else {
      // 其他 WebDAV：带出已填过的地址，减少重复输入
      const saved = await loadSyncConfig().catch(() => null);
      setCfg({ url: saved?.url && !/jianguoyun/i.test(saved.url) ? saved.url : "", username: saved?.username ?? "", password: saved?.password ?? "" });
    }
    setError(null);
  };

  const goStep2 = () => {
    setError(null);
    setStep(2);
  };

  const doTest = async () => {
    if (busy) return;
    if (!cfg.url.trim()) {
      setError("先填一下 WebDAV 地址");
      return;
    }
    if (!cfg.username.trim() || !cfg.password.trim()) {
      setError("账号和应用密码都要填");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await testConnection(cfg);
      await saveSyncConfig(cfg);
      setVerified(true);
      setStep(3);
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      setError(/认证|401|403/.test(raw) ? "账号或应用密码不对，再核对一次" : raw || "连不上云端，检查地址和网络");
    } finally {
      setBusy(false);
    }
  };

  const resolveConflict = (choice: ConflictChoice) => {
    setConflictOpen(false);
    const r = conflictResolve.current;
    conflictResolve.current = null;
    r?.(choice);
  };

  const syncNow = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setOutcomes(null);
    try {
      const result = await runSync(cfg, "upload", async () => {
        setConflictOpen(true);
        return await new Promise<ConflictChoice>((resolve) => {
          conflictResolve.current = resolve;
        });
      });
      setOutcomes(result);
      const errors = result.filter((o) => o.status === "error");
      notify(errors.length > 0 ? "同步有部分失败，稍后再试一次" : "已同步");
    } catch (e) {
      setError(e instanceof Error ? e.message : "同步失败，请检查网络");
    } finally {
      setBusy(false);
    }
  };

  const input = "nx-input";

  return (
    <div className="nx-settings">
      <div className="nx-topbar">
        <button className="nx-iconbtn" onClick={step === 1 || verified ? onBack : () => setStep((s) => (s === 3 ? 2 : 1))} aria-label="返回">
          <ArrowLeft size={20} />
        </button>
        <div className="nx-topbar-title">云同步</div>
      </div>

      <div className="nx-set-scroll">
        <div className="nx-set-wrap nx-sync-wrap">
          <div className="nx-sync-steps">
            <span className={step >= 1 ? "on" : ""}>1 选服务</span>
            <span className={step >= 2 ? "on" : ""}>2 填账号</span>
            <span className={step >= 3 ? "on" : ""}>3 测试连接</span>
          </div>

          {step === 1 && (
            <div className="nx-set-card">
              <button className={"nx-sync-prov" + (provider === "jianguoyun" ? " on" : "")} onClick={() => void pickProvider("jianguoyun")}>
                <span className="nx-sync-prov-n">坚果云<span className="nx-set-custom">推荐</span></span>
                <span className="nx-set-d">国内可用，免费额度一般够用；地址自动填好</span>
              </button>
              <button className={"nx-sync-prov" + (provider === "other" ? " on" : "")} onClick={() => void pickProvider("other")}>
                <span className="nx-sync-prov-n">其他 WebDAV</span>
                <span className="nx-set-d">Nextcloud、群晖、InfiniCLOUD 等，需要自己填地址</span>
              </button>
              <div className="nx-setmodal-ops nx-sync-ops">
                <button className="nx-btn nx-btn--primary" onClick={goStep2}>下一步</button>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="nx-set-card nx-sync-form">
              <label className="nx-sync-field">
                <span>WebDAV 地址</span>
                <input
                  className={input}
                  value={cfg.url}
                  onChange={(e) => setCfg({ ...cfg, url: e.target.value })}
                  placeholder="https://example.com/dav/"
                  spellCheck={false}
                  readOnly={provider === "jianguoyun"}
                />
              </label>
              <label className="nx-sync-field">
                <span>账号（邮箱）</span>
                <input
                  className={input}
                  value={cfg.username}
                  onChange={(e) => setCfg({ ...cfg, username: e.target.value })}
                  placeholder="your@email.com"
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
              <label className="nx-sync-field">
                <span>应用密码</span>
                <input
                  className={input}
                  type="password"
                  value={cfg.password}
                  onChange={(e) => setCfg({ ...cfg, password: e.target.value })}
                  placeholder="不是登录密码，是应用密码"
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
              {provider === "jianguoyun" && (
                <p className="nx-set-d nx-sync-hint">
                  坚果云需要在网页版的「账户信息 → 安全选项」里创建应用密码。
                  <button className="nx-btn nx-btn--text" onClick={() => void openExternalUrl(JIANGUOYUN_SECURITY_PAGE)}>
                    打开这个页面 ›
                  </button>
                </p>
              )}
              {error && <p className="nx-sync-error">{error}</p>}
              <div className="nx-setmodal-ops nx-sync-ops">
                <button className="nx-btn nx-btn--ghost" onClick={() => setStep(1)}>上一步</button>
                <button className="nx-btn nx-btn--primary" disabled={busy} onClick={() => void doTest()}>
                  {busy ? <Loader2 size={15} className="seed-spin" /> : <Cloud size={15} />} 测试连接
                </button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="nx-set-card">
              <div className="nx-sync-ok">
                <Check size={18} />
                <span>连接成功，账号和应用密码已经保存在这台设备上。</span>
              </div>
              {outcomes && (
                <div className="nx-sync-outcomes">
                  {outcomes.map((o) => (
                    <div key={o.group} className={"nx-sync-outcome" + (o.status === "error" ? " err" : "")}>
                      <span>
                        {o.group === "worldbooks" ? "规则书" : o.group === "charactercards" ? "角色卡" : "会话与消息"}
                      </span>
                      <span>{o.detail}</span>
                    </div>
                  ))}
                </div>
              )}
              {error && <p className="nx-sync-error">{error}</p>}
              <div className="nx-setmodal-ops nx-sync-ops">
                <button className="nx-btn nx-btn--ghost" onClick={onDone}>稍后再说</button>
                <button className="nx-btn nx-btn--primary" disabled={busy} onClick={() => void syncNow()}>
                  {busy ? <Loader2 size={15} className="seed-spin" /> : <RefreshCw size={15} />} 立即同步一次
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {conflictOpen && (
        <div className="nx-setmodal-mask">
          <div className="nx-setmodal">
            <div className="nx-setmodal-h">电脑和云端都有新的修改</div>
            <p className="nx-setmodal-p">要保留哪边？合并两边最稳妥，不会丢内容。</p>
            <div className="nx-setmodal-ops">
              <button className="nx-btn nx-btn--ghost" onClick={() => resolveConflict("overwrite")}>以这台电脑为准</button>
              <button className="nx-btn nx-btn--primary" onClick={() => resolveConflict("upload")}>合并两边（推荐）</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
