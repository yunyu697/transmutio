import { createRoot } from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import "./styles/design-system-tokens.css";
import "./styles.css";
import { allThemeCss } from "@transmutio/design-tokens";

// 设计令牌以 CSS 变量注入：data-theme 管明暗，data-palette 管色板，两者正交。
const tokens = document.createElement("style");
tokens.textContent = allThemeCss();
document.head.appendChild(tokens);

createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
