import { Component, type ErrorInfo, type ReactNode } from 'react';

/**
 * Keeps one screen's failure inside that screen. Without it, an error while drawing any screen
 * empties the whole window, sidebar included. The data comes from files that other programs
 * write, so a value nobody expected has to end in a plain message, not in a blank window.
 */
export class ScreenBoundary extends Component<{ children: ReactNode }, { message: string | null }> {
  state: { message: string | null } = { message: null };

  static getDerivedStateFromError(error: unknown): { message: string } {
    return { message: error instanceof Error && error.message ? error.message : 'An unexpected value in the data.' };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('HQ could not draw this screen', error, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.message === null) return this.props.children;
    return (
      <div className="page">
        <div className="load-error" role="alert">
          <div>
            <p className="load-error-title">HQ could not draw this screen</p>
            <p className="load-error-text">Cause: {this.state.message} The other screens still work.</p>
          </div>
          <button type="button" className="btn" onClick={() => this.setState({ message: null })}>
            Try again
          </button>
        </div>
      </div>
    );
  }
}
