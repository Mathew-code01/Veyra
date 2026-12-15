// client/src/app/ErrorBoundary.tsx

import { Component, type ErrorInfo, type ReactNode } from "react";
import { ChevronDown, CircleAlert, RefreshCw } from "lucide-react";

import brandMark from "@/assets/veyra-mark.svg";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { technicalDetails } from "@/lib/errors";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  detailsOpen: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
    detailsOpen: false,
  };

  public static getDerivedStateFromError(error: Error): Partial<State> {
    return {
      hasError: true,
      error,
    };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("VEYRA renderer error", error, errorInfo);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private toggleDetails = () => {
    this.setState((current) => ({ detailsOpen: !current.detailsOpen }));
  };

  public render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const details = technicalDetails(this.state.error);

    return (
      <div className="grid min-h-screen place-items-center bg-canvas px-5 py-8 text-ink">
        <div className="w-full max-w-lg">
          <div className="flex items-center gap-3">
            <img src={brandMark} alt="" className="h-9 w-9" />
            <div>
              <p className="text-sm font-semibold tracking-[0.12em]">VEYRA</p>
              <p className="text-[10px] tracking-[0.08em] text-ink-faint">INTERVIEW STUDIO</p>
            </div>
          </div>

          <div className="mt-6 rounded-2xl border border-line bg-surface p-6 shadow-[0_18px_50px_-38px_rgba(28,30,54,.5)]">
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-danger-surface text-danger">
              <CircleAlert size={20} />
            </span>
            <h1 className="veyra-title mt-4 text-2xl">This screen hit a problem</h1>
            <p className="veyra-subtitle mt-2">
              VEYRA did not intentionally reset your workspace. Reload the window to return to
              your saved setup. If the same screen fails again, open Settings → About &amp;
              support after reloading and include the technical details below.
            </p>

            <div className="mt-5 flex flex-wrap items-center gap-2">
              <Button onClick={this.handleReload}>
                <RefreshCw size={15} /> Reload window
              </Button>
              {details && (
                <button
                  type="button"
                  onClick={this.toggleDetails}
                  aria-expanded={this.state.detailsOpen}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-ink-soft hover:bg-muted hover:text-ink"
                >
                  <ChevronDown
                    size={14}
                    className={cn(
                      "transition-transform motion-reduce:transition-none",
                      this.state.detailsOpen && "rotate-180",
                    )}
                  />
                  {this.state.detailsOpen ? "Hide technical details" : "Technical details"}
                </button>
              )}
            </div>

            {details && this.state.detailsOpen && (
              <pre className="mt-4 max-h-56 overflow-auto rounded-lg border border-line bg-surface-soft p-3 text-[11px] leading-5 whitespace-pre-wrap break-words text-ink-soft">
                {details}
              </pre>
            )}
          </div>
        </div>
      </div>
    );
  }
}
