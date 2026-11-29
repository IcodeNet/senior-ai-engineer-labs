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
  // TODO: for each action: authorize it on the server for each user; confirmation when it has side effects; human approval when it
  // TODO: isn't reversible. With any actions, add the audit control last. Use the exact strings the tests expect.
  throw new Error("Not implemented: controlsFor");
}

/** Pick the simplest design that meets the need, and list the controls it requires. */
export function decide(useCase: UseCase): Decision {
  // TODO: RangeError unless latencyBudgetMs > 0. Unauthenticated: drop every action, with a reason. No actions and no open-ended steps:
  // TODO: search when no generated answer is needed, else rag. Fixed steps or a budget under AGENT_MIN_LATENCY_MS: workflow.
  // TODO: Otherwise agent, with the step cap and the data-not-instructions control after the action controls.
  throw new Error("Not implemented: decide");
}
