import { Component, type ErrorInfo, type ReactNode } from "react";
import { logger } from "../lib/telemetry";
import { Icon } from "./Icon";

/**
 * 兜底边界：任何一个面板在渲染里抛错，以前会让 React 把整棵树卸掉——用户看到的是**全白窗口**，
 * 连侧栏和「任务中心」都没了，只能杀进程（1.5.2 实机：往「图片序列转视频」拖一个不带编号的图就会这样）。
 * 现在把错误留在边界里：任务队列与后端都还在，给一个说明 + 重载按钮，错误本身照旧进 crashReporter。
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // 落进诊断日志（用户导出诊断时能带出来），不吞错。
    logger.error("ui.crash.boundary", { message: error.message, stack: error.stack, componentStack: info.componentStack });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="crash-panel" role="alert">
        <div className="crash-card">
          <div className="crash-head">
            <Icon name="alert" />
            <h1>界面出错了</h1>
          </div>
          <p className="crash-lead">
            这一步的界面没能画出来，但任务队列和后端都还在。先点下面的按钮把界面重载回来，已经加进队列的任务不会丢。
          </p>
          <p className="crash-reason">{error.message || String(error)}</p>
          <div className="crash-actions">
            <button className="btn primary" onClick={() => window.location.reload()}>
              重新加载界面
            </button>
            <button
              className="btn"
              onClick={() => {
                this.setState({ error: null });
              }}
            >
              回到上一个能用的界面
            </button>
          </div>
          <details className="crash-detail">
            <summary>错误详情（可复制给开发者）</summary>
            <pre>{error.stack || error.message}</pre>
          </details>
        </div>
      </div>
    );
  }
}
