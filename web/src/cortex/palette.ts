export const TYPE_COLORS: Record<string, string> = {
  objective: "#ffffff",
  intention: "#8fe3ff",
  message: "#8fe3ff",
  memory: "#5c9dff",
  fact: "#7fb2ff",
  concept: "#7fb2ff",
  experience: "#5c9dff",
  hypothesis: "#b49bff",
  solution: "#b49bff",
  decision: "#ffd36b",
  plan: "#6bffd0",
  task: "#6bffd0",
  tool_invocation: "#3dffa0",
  execution_result: "#3dffa0",
  verification: "#ffae6b",
  failure: "#ff5c6b",
  lesson: "#ff7be0",
  skill: "#ff7be0",
  attachment: "#c9e9ff",
};

export function webglAvailable() {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}
