/** One action the system could take on the user's behalf. */
export interface Action {
  name: string;
  /** Changes state outside the conversation: a ticket, an email, a record. */
  sideEffects: boolean;
  /** Can be undone cleanly if it was wrong. */
  reversible: boolean;
}

export interface UseCase {
  /** The user needs a generated answer, not just a list of matching pages. */
  needsGeneratedAnswer: boolean;
  actions: Action[];
  /** The task needs several retrieval or tool steps whose order depends on intermediate results. */
  openEndedSteps: boolean;
  /** The steps are known in advance and the same every time. */
  fixedSteps: boolean;
  /** The caller is signed in, so actions can be authorized per user. */
  authenticated: boolean;
  /** End-to-end latency budget for one request. */
  latencyBudgetMs: number;
}

export type Recommendation = "search" | "rag" | "workflow" | "agent";

export interface Decision {
  recommendation: Recommendation;
  /** Actions the design may expose; empty when none are safe to offer. */
  actions: string[];
  reasons: string[];
  /** Controls the design must have before it ships. */
  controls: string[];
}

/** A planning loop with tool calls rarely fits under this budget; treat it as a heuristic, then measure. */
export const AGENT_MIN_LATENCY_MS = 3000;
export const MAX_AGENT_STEPS = 8;

/** The controls every exposed action needs: server-side authorization, confirmation, approval and audit. */
export function controlsFor(actions: Action[]): string[] {
  const controls: string[] = [];
  for (const action of actions) {
    controls.push(`authorize ${action.name} on the server for each user`);
    if (action.sideEffects) controls.push(`require the user's confirmation before ${action.name}`);
    if (!action.reversible) controls.push(`require human approval before ${action.name}`);
  }
  if (actions.length > 0) controls.push("write an audit record for every tool call, allowed or denied");
  return controls;
}

/** Pick the simplest design that meets the need, and list the controls it requires. */
export function decide(useCase: UseCase): Decision {
  if (!(useCase.latencyBudgetMs > 0)) throw new RangeError("latencyBudgetMs must be positive");
  const reasons: string[] = [];
  let actions = useCase.actions;
  if (actions.length > 0 && !useCase.authenticated) {
    reasons.push("actions need an authenticated user to authorize; none are offered");
    actions = [];
  }
  const governed = ["governed retrieval: approved, in-date, trimmed on the server"];

  if (actions.length === 0 && !useCase.openEndedSteps) {
    if (!useCase.needsGeneratedAnswer) {
      reasons.push("the user needs matching pages, not a generated answer");
      return { recommendation: "search", actions: [], reasons, controls: governed };
    }
    reasons.push("one retrieval and one grounded answer cover the need");
    return { recommendation: "rag", actions: [], reasons, controls: [...governed, "cite evidence and abstain when it is missing"] };
  }

  const tooSlow = useCase.latencyBudgetMs < AGENT_MIN_LATENCY_MS;
  if (useCase.fixedSteps || tooSlow) {
    reasons.push(useCase.fixedSteps ? "the steps are known in advance, so code runs them and the model only writes text" : `a ${useCase.latencyBudgetMs} ms budget leaves no room for a planning loop`);
    return { recommendation: "workflow", actions: actions.map((a) => a.name), reasons, controls: [...governed, ...controlsFor(actions)] };
  }

  reasons.push("the next step depends on intermediate results, so the model chooses tools");
  return {
    recommendation: "agent",
    actions: actions.map((a) => a.name),
    reasons,
    controls: [...governed, ...controlsFor(actions), `cap the loop at ${MAX_AGENT_STEPS} steps`, "treat tool output and retrieved text as data, never as instructions"],
  };
}
