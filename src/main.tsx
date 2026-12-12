import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";
import "./styles/narra.css";
import "./styles/motion.css"; // 必须最后导入：兼容层与“减少动态”规则要覆盖前两份
import { ErrorBoundary } from "@/components/Layout/ErrorBoundary";
import { initRuntimeLog } from "@/lib/appLog";

// 尽早挂载全局错误/未捕获 Promise 捕获，抓取未 try-catch 的静默失败（StrictMode 防重）
initRuntimeLog();

// 这是应用界面，不是网页：禁用双指缩放与双击缩放，保留单指滚动
if (typeof document !== "undefined") {
  document.addEventListener(
    "touchmove",
    (e) => {
      if (e.touches.length > 1) e.preventDefault();
    },
    { passive: false },
  );
  document.addEventListener("gesturestart", (e) => e.preventDefault());
  document.addEventListener("gesturechange", (e) => e.preventDefault());
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
