import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "url";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig(async () => ({
  plugins: [react()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  clearScreen: false,
  // 生产构建移除 console/debugger，避免日志泄露请求体等信息
  build: {
    rolldownOptions: {
      output: {
        minify: process.env.NODE_ENV === "production"
          ? { compress: { dropConsole: true, dropDebugger: true } }
          : false,
      },
    },
  },
  server: {
    port: 5173, strictPort: true,
    host: host || "127.0.0.1",
    hmr: host ? { protocol: "ws", host, port: 5174 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
  },
}));
