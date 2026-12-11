import { describe, expect, it } from "vitest";
import { extractSnippets, loadSnippets } from "../snippets";
import { LESSONS } from "../../src/lessons";

describe("code snippets", () => {
  const all = loadSnippets(process.cwd());

  it("has every snippet a lesson refers to", () => {
    const missing = Object.entries(LESSONS).flatMap(([key, lesson]) =>
      lesson.snippets.filter((s) => !all[s]).map((s) => `${key}: ${s}`),
    );
    expect(missing).toEqual([]);
  });

  it("never ships the account ID or region markers", () => {
    for (const [name, s] of Object.entries(all)) {
      expect(s.code, name).not.toMatch(/account_id|#region|#endregion/);
      expect(s.code.trim(), name).not.toBe("");
    }
  });

  it("dedents and reports the first line of code", () => {
    const src = ["class A {", "  // #region snippet:x", "  run() {", "    go();", "  }", "  // #endregion", "}"].join("\n");
    expect(extractSnippets("a.ts", src)).toEqual({ x: { file: "a.ts", line: 3, code: "run() {\n  go();\n}" } });
  });

  it("rejects broken markers", () => {
    expect(() => extractSnippets("a.ts", "// #region snippet:x\ncode")).toThrow(/never closed/);
    expect(() => extractSnippets("a.ts", "code\n// #endregion")).toThrow(/without a snippet/);
    expect(() =>
      extractSnippets("a.ts", "// #region snippet:x\n// #endregion\n// #region snippet:x\n// #endregion"),
    ).toThrow(/twice/);
  });
});
