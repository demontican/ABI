import fs from "node:fs";
import path from "node:path";

/**
 * Deterministic permission enforcement. Runs OUTSIDE the language model: the model can
 * request any tool call, but only this module decides whether it executes.
 */

export type AutonomyLevel = 1 | 2 | 3 | 4;
export type Risk = "internal" | "read" | "write" | "execute" | "delete" | "network" | "external";
export type Verdict = { decision: "allow" } | { decision: "require_approval"; reason: string } | { decision: "deny"; reason: string };

export interface PolicyConfig {
  workspaceRoot: string;
  autonomy: AutonomyLevel;
  allowShell: boolean;
  networkAllowlist: string[];
}

const SENSITIVE_NAME = [
  /(^|[\\/])\.env(\.|$)/i,
  /(^|[\\/])\.ssh([\\/]|$)/i,
  /(^|[\\/])\.aws([\\/]|$)/i,
  /(^|[\\/])\.gnupg([\\/]|$)/i,
  /(^|[\\/])\.git[\\/]config$/i,
  /id_(rsa|ed25519|ecdsa|dsa)(\.pub)?$/i,
  /\.(pem|key|p12|pfx|keystore)$/i,
  /credentials?(\.json)?$/i,
  /(^|[\\/])\.npmrc$/i,
  /(^|[\\/])\.netrc$/i,
];

export function isSensitivePath(p: string) {
  return SENSITIVE_NAME.some((r) => r.test(p));
}

/**
 * Resolve a model-supplied path and confine it to the workspace root.
 * Resolves symlinks of the deepest existing ancestor so a symlink cannot escape.
 */
export function confinePath(root: string, requested: string): { ok: true; abs: string; rel: string } | { ok: false; reason: string } {
  if (typeof requested !== "string" || !requested.trim()) return { ok: false, reason: "empty path" };
  if (requested.includes("\0")) return { ok: false, reason: "invalid path" };
  const realRoot = fs.realpathSync(root);
  const abs = path.resolve(realRoot, requested);
  // find deepest existing ancestor and resolve symlinks there
  let probe = abs;
  const tail: string[] = [];
  while (!fs.existsSync(probe)) {
    tail.unshift(path.basename(probe));
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  let real: string;
  try {
    real = path.join(fs.realpathSync(probe), ...tail);
  } catch {
    return { ok: false, reason: "path could not be resolved" };
  }
  const rel = path.relative(realRoot, real);
  if (rel.startsWith("..") || path.isAbsolute(rel)) return { ok: false, reason: `path escapes the authorized workspace: ${requested}` };
  if (isSensitivePath(rel)) return { ok: false, reason: `access to credential/sensitive files is blocked: ${rel}` };
  return { ok: true, abs: real, rel: rel || "." };
}

/** Commands that are never executed, at any autonomy level. */
const SHELL_DENY: [RegExp, string][] = [
  [/\bsudo\b|\bsu\s+-?\w*\s*$|\bdoas\b/, "privilege escalation"],
  [/\brm\s+(-[a-z]*\s+)*-[a-z]*[rf][a-z]*\s+(\/|~|\$HOME|\*)(\s|$)/i, "recursive deletion of root/home"],
  [/\bmkfs\b|\bdd\s+.*of=\/dev\//, "disk-level write"],
  [/\b(shutdown|reboot|halt|poweroff)\b/, "system power control"],
  [/:\(\)\s*\{\s*:\|:&\s*\};:/, "fork bomb"],
  [/\b(curl|wget)\b[^|]*\|\s*(ba|z)?sh\b/, "piping remote code into a shell"],
  [/\bchmod\s+(-R\s+)?[0-7]*7{2}\s+\//, "system-wide permission change"],
  [/\b(printenv|env)\s*$|\becho\s+\$\{?[A-Z_]*(KEY|TOKEN|SECRET|PASSWORD)/i, "credential exposure"],
  [/(^|[\s;&|])\.env\b|id_rsa|\.ssh\//, "credential file access"],
  [/\bcrontab\b|\bsystemctl\b|\blaunchctl\b|\breg\s+add\b/, "system-wide configuration change"],
];

/** Commands that need explicit approval at autonomy ≤ 3. */
const SHELL_APPROVAL: [RegExp, string][] = [
  [/\b(curl|wget|ssh|scp|rsync|nc|ncat|telnet|ftp)\b/, "network access"],
  [/\bgit\s+(push|remote\s+add)\b|\bnpm\s+publish\b|\bdocker\s+push\b/, "publication to an external system"],
  [/\b(rm|rmdir|del|shred|unlink)\b/, "file deletion"],
  [/\bgit\s+(reset\s+--hard|clean\s+-[a-z]*f)/, "irreversible repository change"],
  [/\b(npm|pnpm|yarn|pip|pip3|brew|apt|apt-get)\s+(i|install|add|uninstall|remove)\b/, "package installation (network + system change)"],
  [/(^|\s)(\/|~\/|\.\.\/)[^\s]*/, "path outside the workspace"],
];

export function classifyShell(cmd: string): Verdict {
  for (const [re, why] of SHELL_DENY) if (re.test(cmd)) return { decision: "deny", reason: `blocked shell command (${why})` };
  for (const [re, why] of SHELL_APPROVAL) if (re.test(cmd)) return { decision: "require_approval", reason: why };
  return { decision: "allow" };
}

export class PermissionPolicy {
  paused = false;
  constructor(public cfg: PolicyConfig) {}

  /**
   * Final verdict for a tool call. `toolVerdict` is the tool's own deterministic
   * classification of this specific input (e.g. shell command analysis).
   */
  evaluate(p: { tool: string; risk: Risk; toolVerdict?: Verdict; approved?: boolean }): Verdict {
    if (this.paused) return { decision: "deny", reason: "ABI is paused (emergency stop). Resume from the Control Center." };
    if (p.toolVerdict?.decision === "deny") return p.toolVerdict;
    if (p.risk === "internal" || p.risk === "read") return p.toolVerdict ?? { decision: "allow" };

    const lvl = this.cfg.autonomy;
    if (lvl === 1) return { decision: "deny", reason: "Autonomy level 1 (advisory): side-effecting tools are disabled" };
    if (p.approved) return { decision: "allow" };
    if (lvl === 2) return { decision: "require_approval", reason: `Autonomy level 2 (supervised): ${p.risk} actions need approval` };

    if (p.risk === "execute" && !this.cfg.allowShell) return { decision: "deny", reason: "shell execution is disabled (ABI_ALLOW_SHELL=false)" };
    if (p.risk === "delete") return { decision: "require_approval", reason: "irreversible deletion" };
    if (p.risk === "external") return { decision: "require_approval", reason: "external communication / publication" };
    if (p.risk === "network" && lvl < 4) return { decision: "require_approval", reason: "network access" };
    if (p.toolVerdict?.decision === "require_approval" && lvl < 4) return p.toolVerdict;
    if (p.toolVerdict?.decision === "require_approval" && lvl === 4 && /deletion|publication|irreversible/.test(p.toolVerdict.reason)) return p.toolVerdict;
    return { decision: "allow" };
  }
}
