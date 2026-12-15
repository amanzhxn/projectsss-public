import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { model, python } from "./speech-paths.mjs";
import { hyperframes } from "./hyperframes.mjs";
import { InputError, inspect } from "./media.mjs";
import { assertSession, requestScope } from "./request-scope.mjs";

const run = promisify(execFile);
const frames = (s) => Math.round(30 * s);
const bytes = (f) => 2 * Math.round((f * 16000) / 30);
export const captionSchema = z
  .array(
    z
      .object({
        pageBreakAfter: z.boolean().optional(),
        text: z.string().max(300),
        startMs: z.number().min(0).max(120000),
        endMs: z.number().positive().max(120000),
        timestampMs: z.number().nullable(),
        confidence: z.number().nullable(),
      })
      .refine((c) => c.endMs > c.startMs),
  )
  .max(1000)
  .refine((lines) =>
    lines.every((line, i) => !i || line.startMs >= lines[i - 1].startMs),
  );

export async function speech(
  root,
  data,
  dir,
  { project, source, language, signal },
) {
  if (!existsSync(python) || !existsSync(path.join(model, "model.bin")))
    throw new InputError(
      "Установите локальный Whisper командой npm run whisper:setup.",
    );
  const total = project.scenes.reduce((sum, s) => sum + frames(s.duration), 0);
  const buffer = Buffer.alloc(bytes(total));
  async function append(clip, start, length) {
    const count = Math.min(total - start, length);
    if (!clip?.volume || count <= 0) return;
    const file = path.join(data, "uploads", path.basename(clip.url));
    if (
      !(await inspect(file, { signal })).streams.some(
        (s) => s.codec_type === "audio",
      )
    )
      return;
    const { stdout } = await run(
      "ffmpeg",
      [
        "-nostdin",
        "-v",
        "error",
        "-protocol_whitelist",
        "file",
        "-ss",
        String(frames(clip.trim) / 30),
        "-i",
        file,
        "-t",
        String(count / 30),
        "-map",
        "0:a:0",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-f",
        "s16le",
        "pipe:1",
      ],
      {
        signal,
        encoding: "buffer",
        timeout: 30000,
        maxBuffer: 4194304,
        windowsHide: true,
      },
    );
    stdout.copy(buffer, bytes(start), 0, bytes(count));
  }
  if (source === "audio") {
    const a = project.audio;
    if (a) await append(a, frames(a.start), frames(a.duration));
  } else {
    let start = 0;
    for (const scene of project.scenes) {
      await append(scene.video, start, frames(scene.duration));
      start += frames(scene.duration);
    }
  }
  if (!buffer.some(Boolean))
    throw new InputError(
      "На выбранной дорожке нет звука. Проверьте источник и громкость.",
    );
  const file = path.join(dir, "speech.pcm");
  const output = path.join(dir, "words.json");
  await writeFile(file, buffer, { signal });
  await run(
    python,
    [path.join(root, "server/transcribe.py"), model, file, language, output],
    {
      signal,
      timeout: 240000,
      windowsHide: true,
      env: { ...process.env, HF_HUB_OFFLINE: "1", PYTHONUTF8: "1" },
    },
  );
  // Native inference libraries can write diagnostics to stdout. Read only
  // the dedicated result file; never parse or forward those logs.
  const result = JSON.parse(await readFile(output,{encoding:"utf8",signal}));
  const captions = captionSchema.safeParse(result?.captions);
  if (!captions.success)
    throw new InputError(
      "Whisper вернул некорректные таймкоды. Проверьте дорожку и повторите распознавание.",
    );
  if (!captions.data.length)
    throw new InputError(
      "Whisper не нашёл речь. Попробуйте другую дорожку или язык.",
    );
  return { ...result, captions: captions.data };
}

export function registerEffects(
  app,
  { root, data, db, bodySchema, validateMedia },
) {
  const active = new Set();
  const busy = (owner) => active.has(owner) || active.size >= 2;
  async function withEffect(owner, label, run) {
    if (busy(owner))
      throw new InputError("Идёт обработка видео. Повторите позже.");
    active.add(owner);
    let dir;
    try {
      dir = await mkdtemp(path.join(data, "work", "fx-"));
      return await run(dir);
    } catch (e) {
      if (
        e instanceof InputError ||
        e instanceof z.ZodError ||
        e.name === "AbortError"
      )
        throw e;
      console.error(label, e.code, e.signal);
      throw new InputError(
        "Ошибка " + label + ". Проверьте установку и повторите попытку.",
      );
    } finally {
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
      active.delete(owner);
    }
  }
  const task = (label, handler) => async (req, res) => {
    if (busy(req.owner))
      return res
        .status(429)
        .json({ error: "Идёт обработка видео. Повторите позже." });
    const lifetime = requestScope(app, req, res);
    try {
      const result = await withEffect(req.owner, label, (dir) =>
        handler(req, dir, lifetime.signal),
      );
      lifetime.signal.throwIfAborted();
      assertSession(db, req);
      res.json(result);
    } catch (error) {
      lifetime.signal.throwIfAborted();
      throw error;
    } finally {
      lifetime.dispose();
    }
  };
  app.post(
    "/api/transcribe",
    task("Whisper", async (req, dir, signal) => {
      const input = z
        .object({
          project: bodySchema,
          language: z.enum([
            "auto",
            "ru",
            "kk",
            "en",
            "uk",
            "de",
            "fr",
            "es",
            "zh",
          ]),
          source: z.enum(["video", "audio"]),
        })
        .parse(req.body);
      validateMedia(input.project, req.owner);
      return speech(root, data, dir, { ...input, signal });
    }),
  );
  app.post(
    "/api/hyperframes",
    task("HyperFrames", async (req, dir, signal) => {
      const input = z
        .object({
          text: z.string().trim().min(1).max(80),
          preset: z.enum(["orbit", "press", "pulse"]),
          duration: z.number().int().min(1).max(10),
        })
        .parse(req.body);
      const file = await hyperframes(root, dir, input, signal);
      const duration = Number(
        (await inspect(file, { signal })).format.duration,
      );
      if (frames(duration) !== frames(input.duration))
        throw new InputError("Не удалось создать заставку заданной длины.");
      const id = randomUUID(),
        name = "HyperFrames · " + input.text,
        url = "/files/uploads/" + id + ".mp4";
      const target = path.join(data, "uploads", id + ".mp4");
      await rename(file, target);
      try {
        signal.throwIfAborted();
        assertSession(db, req);
        db.prepare(
          "INSERT INTO assets(id,name,url,kind,duration,owner) VALUES (?,?,?,?,?,?)",
        ).run(id, name, url, "video", duration, req.owner);
      } catch (error) {
        await rm(target, { force: true });
        throw error;
      }
      return { id, name, url, kind: "video", duration: input.duration };
    }),
  );
  return withEffect;
}
