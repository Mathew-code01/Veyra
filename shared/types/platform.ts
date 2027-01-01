export type BrowserSignInPhase =
  | "preparing"
  | "opening-browser"
  | "browser-slow"
  | "waiting"
  | "connecting"
  | "completed"
  | "cancelled"
  | "failed";

export interface BrowserSignInStatus {
  readonly phase: BrowserSignInPhase;
  readonly message: string;
  readonly updatedAt: string;
}
