import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { inspectCli, profile } from "./cli.mjs";

test(
  "bundled CLIs can check separate, empty desktop profiles without inheriting terminal authorization",
  { timeout: 45000 },
  async () => {
    const data = mkdtempSync(path.join(tmpdir(), "titan-cli-test-"));
    try {
      for (const id of ["codex", "claude"]) {
        const key = id === "codex" ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR";
        const a = profile(data, "alice", id),
          b = profile(data, "bob", id);
        assert.notEqual(a[key], b[key]);
        assert.notEqual(a[key], process.env[key]);
        for (const k of [
          "OPENAI_API_KEY",
          "ANTHROPIC_API_KEY",
          "CLAUDE_CODE_OAUTH_TOKEN",
        ])
          assert.equal(a[k], undefined);
        const result = await inspectCli(id, a);
        assert.equal(result.error, undefined, id);
        assert.match(result.version, /^\d+\.\d+\.\d+$/);
        assert.equal(result.authorized, false, id);
      }
    } finally {
      rmSync(data, { recursive: true, force: true });
    }
  },
);
