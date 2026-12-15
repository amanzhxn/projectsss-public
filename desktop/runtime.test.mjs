import test from "node:test";
import assert from "node:assert/strict";
import { backendEnvironment } from "./runtime.mjs";

test("packaged Windows uses only trusted media path first and finds Chromium", () => {
  const resources = "C:\\Users\\Example\\Programs\\Titan\\resources";
  const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
  const env = backendEnvironment({
    platform: "win32",
    packaged: true,
    resources,
    data: "test-profile",
    env: {
      Path: "C:\\Windows\\System32",
      PATH: "C:\\wrong",
      PORT: "80",
      TITAN_HOST: "0.0.0.0",
      "ProgramFiles(x86)": "C:\\Program Files (x86)",
    },
    has: (file) => file.startsWith(resources + "\\bin\\") || file === edge,
  });
  assert.equal(env.Path, resources + "\\bin;C:\\Windows\\System32");
  assert.equal(env.PATH, undefined);
  assert.equal(env.PORT, "0");
  assert.equal(env.TITAN_HOST, "127.0.0.1");
  assert.equal(env.TITAN_DESKTOP, "1");
  assert.equal(env.TITAN_RENDER_BROWSER, edge);
  assert.equal(env.TITAN_RENDER_CHROME_MODE, "chrome-for-testing");
});

test("packaged Windows detects missing media and preserves an explicit browser", () => {
  const params = {
    platform: "win32",
    packaged: true,
    resources: "C:\\Titan\\resources",
    data: "test-profile",
    env: { TITAN_RENDER_BROWSER: "C:\\custom\\chromium.exe" },
  };
  assert.throws(() => backendEnvironment({ ...params, has: () => false }), /Медиаинструменты/);
  const env = backendEnvironment({ ...params, has: () => true });
  assert.equal(env.TITAN_RENDER_BROWSER, params.env.TITAN_RENDER_BROWSER);
  assert.equal(env.TITAN_RENDER_CHROME_MODE, undefined);
});

test("developer/non-Windows launch keeps the system media tools", () => {
  const env = { PATH: "/usr/bin" };
  const result = backendEnvironment({
    platform: "linux",
    packaged: false,
    resources: "/usr/lib",
    data: "test-profile",
    env,
    has: () => { throw new Error("should not probe Windows resources"); },
  });
  assert.equal(result.PATH, env.PATH);
  assert.equal(result.TITAN_RENDER_BROWSER, undefined);
});
