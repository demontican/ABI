import { describe, expect, it, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadDotEnv, parseEnvValue } from "../server/config.js";

describe(".env parsing", () => {
  it("strips inline comments from unquoted values", () => {
    expect(parseEnvValue("3   # autonomy level")).toBe("3");
    expect(parseEnvValue("claude-opus-5-5 # deep model")).toBe("claude-opus-5-5");
    expect(parseEnvValue("")).toBe("");
  });
  it("keeps # that is part of a value", () => {
    expect(parseEnvValue("abc#def")).toBe("abc#def");
  });
  it("handles quoted values with comments after them", () => {
    expect(parseEnvValue('"a # not a comment" # comment')).toBe("a # not a comment");
    expect(parseEnvValue("'x y' #c")).toBe("x y");
  });

  const keys = ["ABI_T_A", "ABI_T_B", "ABI_T_C", "ABI_T_D"];
  afterEach(() => keys.forEach((k) => delete process.env[k]));
  it("loads a file with comments, CRLF, BOM and export prefixes; existing env wins", () => {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "abi-env-")), ".env");
    fs.writeFileSync(f, "﻿# header\r\nABI_T_A=1 # one\r\nexport ABI_T_B=\"two\"\r\nABI_T_C= # empty\r\nABI_T_D=keep\r\n");
    process.env.ABI_T_D = "preset";
    loadDotEnv(f);
    expect(process.env.ABI_T_A).toBe("1");
    expect(process.env.ABI_T_B).toBe("two");
    expect(process.env.ABI_T_C).toBe("");
    expect(process.env.ABI_T_D).toBe("preset");
  });
});
