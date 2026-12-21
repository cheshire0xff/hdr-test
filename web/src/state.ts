/** The viewer's state in the address: #view=<subject>&a=<variant>&b=<variant>&mode=a|b. */

export type Mode = "split" | "a" | "b";

export interface ViewState {
  readonly subject: string;
  /** A variant id, or "" to let the viewer choose. */
  readonly a: string;
  /** A variant id, or "" to let the viewer choose. */
  readonly b: string;
  readonly mode: Mode;
}

export function parseHash(hash: string): ViewState | null {
  const params = new URLSearchParams(hash.slice(1));
  const subject = params.get("view");
  if (subject === null) return null;
  const mode = params.get("mode");
  return {
    subject,
    a: params.get("a") ?? "",
    b: params.get("b") ?? "",
    mode: mode === "a" || mode === "b" ? mode : "split",
  };
}

export function stateHash(state: ViewState): string {
  const params = new URLSearchParams({ view: state.subject });
  if (state.a) params.set("a", state.a);
  if (state.b) params.set("b", state.b);
  if (state.mode !== "split") params.set("mode", state.mode);
  return `#${params.toString()}`;
}
