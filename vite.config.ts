import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// 版本只有一个源：package.json。构建期注入成常量，源码里不再出现写死的版本字面量
// （之前 telemetry 写死 "0.1.0"，发到 1.5.x 之后埋点里还是 0.1.0，排查时会被误导）。
import { version as appVersion } from "./package.json";

// Tauri 要求固定端口且不清屏，便于 Rust 侧等待前端就绪。
export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(appVersion) },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**", "**/tests/**"] },
  },
  envPrefix: ["VITE_", "TAURI_"],
  build: {
    target: "es2021",
    minify: "esbuild",
    sourcemap: false,
  },
});
