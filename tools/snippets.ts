// Code excerpts for the "Under the hood" view, taken from the real source.
//
// Mark a region in any file listed below:
//
//   // #region snippet:do-save
//   ...code...
//   // #endregion
//
// SQL files use the same markers with -- instead of //.
//
// At build time the Vite plugin reads those regions and serves them as the
// virtual module "virtual:snippets". Only the marked lines reach the browser,
// and because they come from the files that actually run, they can't drift.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";

export interface Snippet {
  file: string;
  /** 1-based line number of the first line of code. */
  line: number;
  code: string;
}

export const SNIPPET_FILES = [
  "wrangler.jsonc",
  "migrations/0001_players_and_history.sql",
  "migrations/0002_email.sql",
  "migrations/0003_ai_usage.sql",
  "migrations/0005_defence.sql",
  "worker/defence.ts",
  "worker/index.ts",
  "worker/match.ts",
  "worker/match-logic.ts",
  "worker/crypto.ts",
  "worker/players.ts",
  "worker/history.ts",
  "worker/maps.ts",
  "worker/sql.ts",
  "worker/limits.ts",
  "worker/addresses.ts",
  "worker/mail.ts",
  "worker/reports.ts",
  "worker/inbox.ts",
  "worker/orders-text.ts",
  "worker/archive.ts",
  "worker/commander.ts",
  "worker/commander-logic.ts",
  "worker/analytics.ts",
  "worker/organiser.ts",
  "worker/tournament-workflow.ts",
  "src/api.ts",
  "src/match-client.ts",
  "src/turnstile.ts",
];

// `//` comments in TypeScript and JSONC, `--` comments in SQL.
const START = /^\s*(?:\/\/|--)\s*#region\s+snippet:([a-z0-9-]+)\s*$/;
const END = /^\s*(?:\/\/|--)\s*#endregion\b/;

export function extractSnippets(file: string, source: string): Record<string, Snippet> {
  const out: Record<string, Snippet> = {};
  const lines = source.split("\n");
  let open: { name: string; line: number; body: string[] } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const text = lines[i]!;
    const start = START.exec(text);
    if (start) {
      if (open) throw new Error(`${file}:${i + 1}: snippet "${start[1]}" starts inside "${open.name}"`);
      open = { name: start[1]!, line: i + 2, body: [] };
    } else if (END.test(text)) {
      if (!open) throw new Error(`${file}:${i + 1}: #endregion without a snippet`);
      if (out[open.name]) throw new Error(`${file}:${i + 1}: snippet "${open.name}" is defined twice`);
      out[open.name] = { file, line: open.line, code: dedent(open.body) };
      open = null;
    } else if (open) {
      open.body.push(text);
    }
  }
  if (open) throw new Error(`${file}: snippet "${open.name}" is never closed`);
  return out;
}

export function loadSnippets(root: string): Record<string, Snippet> {
  const all: Record<string, Snippet> = {};
  for (const file of SNIPPET_FILES) {
    for (const [name, snippet] of Object.entries(extractSnippets(file, readFileSync(resolve(root, file), "utf8")))) {
      if (all[name]) throw new Error(`snippet "${name}" is in both ${all[name].file} and ${file}`);
      all[name] = snippet;
    }
  }
  return all;
}

function dedent(lines: string[]): string {
  const indents = lines.filter((l) => l.trim()).map((l) => l.match(/^ */)![0].length);
  const cut = indents.length ? Math.min(...indents) : 0;
  return lines.map((l) => l.slice(cut)).join("\n").trimEnd();
}

const ID = "virtual:snippets";

export function snippets(): Plugin {
  let root = process.cwd();
  return {
    name: "doe-snippets",
    configResolved(config) {
      root = config.root;
    },
    resolveId(id) {
      return id === ID ? `\0${ID}` : undefined;
    },
    load(id) {
      if (id !== `\0${ID}`) return undefined;
      for (const file of SNIPPET_FILES) this.addWatchFile(resolve(root, file));
      return `export default ${JSON.stringify(loadSnippets(root))};`;
    },
  };
}
