import { Component, type ErrorInfo, type ReactNode } from "react";

/**
 * Keeps one failing panel from blanking the whole app. Shows a small notice with a
 * retry button; resets automatically when `resetKey` changes (e.g. a new selection).
 */
export class ErrorBoundary extends Component<{ name: string; resetKey?: string; children: ReactNode }, { error: Error | null; key?: string }> {
  state: { error: Error | null; key?: string } = { error: null, key: this.props.resetKey };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  static getDerivedStateFromProps(props: { resetKey?: string }, state: { error: Error | null; key?: string }) {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null;
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[ABI] ${this.props.name} panel crashed:`, error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <section className="panel panel-error" role="alert" data-testid="panel-error">
        <p>{this.props.name} couldn't be shown.</p>
        <p className="hint">{this.state.error.message}</p>
        <button className="btn" onClick={() => this.setState({ error: null })}>
          Try again
        </button>
      </section>
    );
  }
}
