import path from "node:path";
import os from "node:os";
export const speechRoot = path.resolve(
  process.env.TITAN_SPEECH_DIR || path.join(os.homedir(), ".titan-speech"),
);
export const python = path.join(
  speechRoot,
  "python",
  process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
);
export const model = path.join(speechRoot, "small-int8");
