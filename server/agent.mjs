import {
  attachmentInput,
  ownedAttachments,
  claudeContent,
} from "./attachments.mjs";
import { executable, cliError, status } from "./cli.mjs";
import { registerProviders, generateApi } from "./providers.mjs";
import { registerSkills } from "./skills.mjs";
import { instructionsFor } from "./director.mjs";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { InputError } from "./media.mjs";
import { assertSession, requestScope } from "./request-scope.mjs";
import { referenceLimit } from "./reference-analysis.mjs";

import { directionFor, whisperRequest, discardCreated } from "./direction.mjs";
import { draftContext, outputSchema, parseResponse } from "./studio-plan.mjs";
import { runProduction } from "./agent-production.mjs";
import {
  editFence,
  privateSources,
  chooseCanvas,
} from "./production-policy.mjs";
import presets from "../src/video/presets.json" with { type: "json" };
import styles from "../src/video/styles.json" with { type: "json" };
const projectInput = z.string().uuid().nullable();
const chatInput = z.object({
  projectId: projectInput,
  quality: z
    .enum(["fast", "professional", "masterpiece"])
    .default("professional"),
  format: z.enum(["9:16", "16:9", "1:1", "4:5"]).optional(),
  stylePreset: z.enum(Object.keys(presets)).optional(),
  reviewFrames: z.boolean().default(false),
  referenceMode: z.literal("techniques").optional(),
  shareReferenceFrames: z.boolean().default(false),
  autoWhisper: z.boolean().default(true),
  webImages: z.boolean().default(false),
  graphicsMode: z.enum(["auto", "more", "off"]).default("auto"),
  attachments: attachmentInput,
  shareCaptions: z.boolean().optional(),
  captionRevision: z.number().int().optional(),
  projectRevision: z.number().int().positive().optional(),
  message: z.string().trim().min(1).max(3000),
});

export async function generateCli(
  { id, env, model },
  data,
  context,
  signal,
  images = [],
  {
    schema: responseSchema = outputSchema,
    instructions = instructionsFor(context),
  } = {},
) {
  const directory = await mkdtemp(path.join(data, "work", "agent-"));
  try {
    const schema = path.join(directory, "schema.json");
    const output = path.join(directory, "response.json");
    await writeFile(schema, JSON.stringify(responseSchema));
    const files = [];
    if (id === "codex")
      for (const [i, buffer] of images.entries()) {
        const file = path.join(directory, "image-" + i + ".jpg");
        await writeFile(file, buffer);
        files.push(file);
      }
    const stdout = await new Promise((resolve, reject) => {
      const child = execFile(
        executable(id),
        id === "claude"
          ? [
              "-p",
              ...(images.length ? ["--input-format", "stream-json"] : []),
              ...(model ? ["--model", model] : []),
              "--output-format",
              ...(images.length ? ["stream-json", "--verbose"] : ["json"]),
              "--json-schema",
              JSON.stringify(responseSchema),
              "--tools",
              "",
              "--strict-mcp-config",
              "--disable-slash-commands",
              "--no-session-persistence",
              "--restricted",
            ]
          : [
              "--ask-for-approval",
              "never",
              "exec",
              ...(model ? ["--model", model] : []),
              "--sandbox",
              "read-only",
              "--ignore-user-config",
              "--ignore-rules",
              "--skip-git-repo-check",
              "--ephemeral",
              "--disable",
              "shell_tool",
              "--disable",
              "unified_exec",
              "--disable",
              "plugins",
              "--disable",
              "enable_mcp_apps",
              "-c",
              'web_search="disabled"',
              ...files.flatMap((file) => ["--image", file]),
              "--output-schema",
              schema,
              "--output-last-message",
              output,
              "-",
            ],
        {
          env,
          cwd: directory,
          signal,
          windowsHide: true,
          maxBuffer: images.length ? 24 * 1024 * 1024 : 1024 * 1024,
        },
        (error, stdout, stderr) => {
          if (error) return reject(cliError({ ...error, stdout, stderr }));
          resolve(stdout);
        },
      );
      child.stdin.on("error", () => {});
      const prompt =
        instructions + "\n\nВходные данные (JSON):\n" + JSON.stringify(context);
      child.stdin.end(
        id === "claude" && images.length
          ? JSON.stringify({
              type: "user",
              message: { role: "user", content: claudeContent(prompt, images) },
            }) + "\n"
          : prompt,
      );
    });
    if (id === "claude") {
      const result = images.length
        ? stdout
            .trim()
            .split("\n")
            .map((line) => JSON.parse(line))
            .findLast((event) => event.type === "result")
        : JSON.parse(stdout);
      if (!result) throw cliError({ stdout });
      if (result.is_error) throw cliError({ stdout });
      return result.structured_output
        ? JSON.stringify(result.structured_output)
        : result.result;
    }
    return await readFile(output, "utf8");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function checkCli(provider, data, signal) {
  const raw = await generateCli(
    provider,
    data,
    {
      message: "Проверка связи. Ответь словом ОК без предложений монтажа.",
      history: [],
      project: null,
      skill: null,
    },
    AbortSignal.any([AbortSignal.timeout(60000), ...(signal ? [signal] : [])]),
  );
  parseResponse(raw);
}

export function registerAgent(
  app,
  {
    root,
    previewProject,
    withEffect,
    folders,
    db,
    data,
    parseProject,
    validateMedia,
    project,
    assetByUrl,
  },
) {
  const generating = new Set();
  const limit = 3;
  const config = registerProviders(app, db, data, generating);
  const skillFor = registerSkills(app, db, data);
  const queryProject = db.prepare(
    "SELECT * FROM projects WHERE id=? AND owner=?",
  );
  const messageColumns = db
    .prepare("PRAGMA table_info(agent_messages)")
    .all()
    .map((c) => c.name);
  if (!messageColumns.includes("attachments"))
    db.exec("ALTER TABLE agent_messages ADD COLUMN attachments TEXT");
  if (!messageColumns.includes("reference_mode"))
    db.exec("ALTER TABLE agent_messages ADD COLUMN reference_mode TEXT");
  const messages = db.prepare(
    "SELECT id,role,text,proposal,applied_project,attachments,reference_mode FROM agent_messages WHERE scope=? AND owner=? ORDER BY rowid DESC LIMIT ?",
  );
  const insert = db.prepare(
    "INSERT INTO agent_messages (id,scope,role,text,proposal,owner,attachments,reference_mode) VALUES (?,?,?,?,?,?,?,?)",
  );
  const serialize = (row) => ({
    id: row.id,
    role: row.role,
    text: row.text,
    proposal: row.proposal ? JSON.parse(row.proposal) : null,
    appliedProject: row.applied_project,
    attachments: row.attachments ? JSON.parse(row.attachments) : [],
    ...(row.reference_mode === "techniques"
      ? { referenceMode: "techniques" }
      : {}),
  });
  function settings(provider, skill) {
    return provider
      ? JSON.stringify([
          provider.id,
          provider.identity,
          provider.model,
          skill?.id ?? null,
        ])
      : null;
  }
  function scopeFor(provider, projectId) {
    return (projectId ?? "") + ":" + provider.identity;
  }
  app.post("/api/agent/check", async (req, res) => {
    const provider = config(req.owner, true);
    if (!provider?.cli || provider.id !== req.body?.id)
      throw new InputError("Сначала выбери подключение.");
    if (generating.has(req.owner))
      return res.status(429).json({ error: "Дождись ответа агента." });
    if (generating.size >= limit)
      return res
        .status(429)
        .json({ error: "Агенты заняты. Попробуй чуть позже." });
    generating.add(req.owner);
    const lifetime = requestScope(app, req, res);
    try {
      if (!(await status(provider.id, provider.env, lifetime.signal)))
        throw new InputError("Заверши вход в аккаунт провайдера.");
      assertSession(db, req);
      await checkCli(provider, data, lifetime.signal);
      lifetime.signal.throwIfAborted();
      assertSession(db, req);
      res.json({ ok: true });
    } catch (e) {
      if (res.destroyed) return;
      const status =
        e.status === 401 || lifetime.signal.reason?.status === 401 ? 401 : 502;
      res.status(status).json({
        error:
          status === 401
            ? "Войди в Титан заново."
            : e instanceof InputError
              ? e.message
              : "Провайдер не вернул корректный ответ.",
      });
    } finally {
      lifetime.dispose();
      generating.delete(req.owner);
    }
  });
  app.get("/api/agent", (req, res) => {
    const projectId = projectInput.parse(req.query.projectId ?? null);
    const provider = config(req.owner);
    const skill = skillFor(req.owner);
    res.json({
      settings: settings(provider, skill),
      skill: skill?.name ?? null,
      provider: provider?.label ?? null,
      ...(provider
        ? { model: provider.model || "Авто", vision: provider.vision !== false }
        : {}),
      messages: messages
        .all(
          provider ? scopeFor(provider, projectId) : (projectId ?? ""),
          req.owner,
          60,
        )
        .reverse()
        .map(serialize),
    });
  });
  app.post("/api/agent", async (req, res) => {
    const {
      projectId,
      message,
      shareCaptions,
      captionRevision,
      projectRevision,
      attachments,
      graphicsMode,
      autoWhisper,
      webImages: photosEnabled,
      quality,
      format,
      stylePreset,
      reviewFrames,
      referenceMode,
      shareReferenceFrames,
    } = chatInput.parse(req.body);
    const provider = config(req.owner, true);
    if (!provider && req.body.settings)
      return res
        .status(409)
        .json({ error: "Подключение изменилось. Выбери агента." });
    if (!provider)
      return res
        .status(503)
        .json({ error: "Сначала подключите модель в разделе «Агенты»." });
    const skill = skillFor(req.owner);
    if (req.body.settings !== settings(provider, skill))
      return res.status(409).json({
        error: "Агент или скилл изменился. Проверь выбор перед отправкой.",
      });
    if (generating.has(req.owner))
      return res
        .status(429)
        .json({ error: "Агент уже отвечает. Дождитесь результата." });
    if (generating.size >= limit)
      return res
        .status(429)
        .json({ error: "Агенты заняты. Попробуй чуть позже." });
    const row = projectId && queryProject.get(projectId, req.owner);
    if (projectId && !row) return res.sendStatus(404);
    const current = row ? project(row) : null;
    if (projectRevision !== undefined && current?.revision !== projectRevision)
      return res.status(409).json({
        error: "Версия проекта изменилась. Обнови проект перед отправкой.",
      });
    if (
      (shareCaptions && !current) ||
      ((shareCaptions || reviewFrames) &&
        current &&
        captionRevision !== current.revision)
    )
      return res.status(409).json({
        error: "Субтитры могли измениться. Обнови проект перед отправкой.",
      });
    const assets = ownedAttachments(db, req.owner, attachments);
    if (referenceMode) {
      const count = assets.filter(
        (a) => a.reference && a.kind === "video",
      ).length;
      if (!count || count > referenceLimit)
        throw new InputError(
          "Для разбора приёмов прикрепи 1–" +
            referenceLimit +
            " видео как референсы.",
        );
    } else if (shareReferenceFrames) {
      throw new InputError(
        "Передачу кадров референса можно включить только для разбора приёмов.",
      );
    }
    if (
      provider.vision === false &&
      (reviewFrames ||
        shareReferenceFrames ||
        (!referenceMode && assets.some((a) => a.kind !== "audio")))
    )
      throw new InputError(
        "Это текстовое подключение. Для кадров и референсов выбери модель с поддержкой изображений.",
      );
    const webImages = photosEnabled && !privateSources(message);
    const canvas = chooseCanvas(format, message, current);
    const fence = editFence(message, current);
    const scope = scopeFor(provider, projectId);
    const rows = messages.all(scope, req.owner, 12).reverse();
    const direction = directionFor(rows, graphicsMode, skill?.id, message);
    const history = rows.map(({ role, text }) => ({ role, text }));
    const speechRequest = whisperRequest(message);
    const useWhisper = autoWhisper && !speechRequest.disabled;
    const context = {
      quality,
      referenceMode,
      format: canvas ?? "9:16",
      fps: 30,
      stylePreset,
      editScope: fence,
      model: { provider: provider.id, model: provider.model || "auto" },
      previousDraft: !current ? draftContext(rows) : undefined,
      autoWhisper: useWhisper,
      direction,
      webImages,
      skill: skill?.instruction ?? null,
      message,
      history,
      project: current && {
        name: current.name,
        revision: current.revision,
        format: current.format ?? "9:16",
        audio: current.audio && {
          start: current.audio.start,
          duration: current.audio.duration,
          trim: current.audio.trim,
          volume: current.audio.volume,
        },
        hasCaptions: !!current.captions?.length,
        captions: shareCaptions
          ? current.captions?.map(({ startMs, endMs, text }) => [
              startMs,
              endMs,
              text,
            ])
          : undefined,
        scenes: current.scenes.map((scene, index) => ({
          number: index + 1,
          style: scene.style,
          title: scene.title,
          treatment: scene.treatment,
          trim: scene.video?.trim,
          volume: scene.video?.volume,
          text: scene.text,
          color: scene.color,
          media: scene.video ? "video" : scene.image ? "image" : "color",
          motion: scene.motion ?? "still",
          transition: scene.transition ?? "fade",
          duration: scene.duration,
          maxDuration: scene.video
            ? Math.min(
                10,
                (assetByUrl.get(scene.video.url, req.owner)?.duration ??
                  scene.duration) - scene.video.trim,
              )
            : 10,
        })),
      },
    };
    generating.add(req.owner);
    const created = [];
    let committed = false;
    const scopeLifetime = requestScope(app, req, res);
    const signal = AbortSignal.any([
      scopeLifetime.signal,
      AbortSignal.timeout(
        quality === "fast"
          ? 3000000
          : quality === "masterpiece"
            ? 4500000
            : 3900000,
      ),
    ]);
    const streaming = req.get("accept") === "application/x-ndjson";
    const emit = (event) => res.write(JSON.stringify(event) + "\n");
    const report = (stage) => {
      if (streaming && !signal.aborted) emit({ stage });
    };
    const finish = (result, status = 200) =>
      streaming
        ? res.end(JSON.stringify({ ...result, status }) + "\n")
        : res.status(status).json(result);
    if (streaming)
      res.set({
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "X-Accel-Buffering": "no",
      });
    try {
      report(
        skill
          ? "Подключаю скилл «" + skill.name + "»"
          : "Готовлю контекст чата",
      );
      const assertFresh = () => {
        signal.throwIfAborted();
        assertSession(db, req);
        if (
          settings(config(req.owner), skillFor(req.owner)) !==
            req.body.settings ||
          (current &&
            queryProject.get(projectId, req.owner)?.revision !==
              current.revision)
        )
          throw Object.assign(
            new InputError(
              "Настройки или проект изменились. Обнови и повтори запрос.",
            ),
            { status: 409 },
          );
      };
      const generate = ({
        context,
        images,
        signal,
        schema,
        instructions,
        ...opts
      }) =>
        provider.cli
          ? generateCli(provider, data, context, signal, images, {
              schema,
              instructions,
            })
          : generateApi(
              provider,
              context,
              instructions,
              schema,
              signal,
              images,
              opts,
            );
      const {
        plan,
        body,
        review,
        graphics,
        photos,
        warnings,
        references,
        recipe,
      } = await runProduction({
        root,
        data,
        owner: req.owner,
        withEffect,
        previewProject,
        current,
        assets,
        signal,
        report,
        created,
        context,
        provider,
        generate,
        assertFresh,
        validate: (body) =>
          validateMedia(parseProject({ ...current, ...body }), req.owner),
        canvas,
        fence,
        style: Object.hasOwn(styles, skill?.id) ? skill.id : undefined,
        reviewFrames,
        shareReferenceFrames,
        onText: streaming
          ? (delta) => {
              if (!signal.aborted) emit({ delta });
            }
          : undefined,
        speechRequest,
      });
      assertFresh();
      const userId = randomUUID(),
        agentId = randomUUID();
      const proposal = body
        ? JSON.stringify({
            body,
            brief: plan.brief,
            projectId,
            revision: current?.revision ?? null,
            graphics,
            review,
            photos,
            ...(references ? { references, recipe } : {}),
            warnings,
            approach: direction.approach,
          })
        : null;
      report("Сохраняю переписку");
      const stored = assets.length ? JSON.stringify(assets) : null;
      db.exec("BEGIN");
      try {
        for (const a of created) {
          db.prepare(
            "INSERT INTO assets(id,name,url,kind,duration,owner,credit) VALUES(?,?,?,?,?,?,?)",
          ).run(
            a.id,
            a.name,
            a.url,
            a.kind,
            a.duration,
            req.owner,
            a.credit ?? null,
          );
        }
        if (body)
          validateMedia(parseProject({ ...current, ...body }), req.owner);
        insert.run(
          userId,
          scope,
          "user",
          message,
          null,
          req.owner,
          stored,
          referenceMode ?? null,
        );
        insert.run(
          agentId,
          scope,
          "assistant",
          plan.text,
          proposal,
          req.owner,
          null,
          null,
        );
        db.exec("COMMIT");
        committed = true;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      finish({
        assets: created,
        messages: [
          serialize({
            id: userId,
            role: "user",
            text: message,
            attachments: stored,
            reference_mode: referenceMode,
          }),
          serialize({
            id: agentId,
            role: "assistant",
            text: plan.text,
            proposal,
          }),
        ],
      });
    } catch (error) {
      if (scopeLifetime.signal.aborted) {
        if (!res.destroyed && !res.writableEnded)
          finish({ error: "Сессия завершена. Войди в Титан заново." }, 401);
        return;
      }
      finish(
        {
          error:
            signal.aborted || error?.name === "TimeoutError"
              ? "Время ожидания истекло. Попробуйте ещё раз."
              : error instanceof InputError
                ? error.message
                : "Агент не смог подготовить ответ. Проверьте подключение и поддержку изображений моделью.",
        },
        error instanceof InputError && [401, 409].includes(error.status)
          ? error.status
          : 502,
      );
    } finally {
      if (!committed) await discardCreated(data, created);
      scopeLifetime.dispose();
      generating.delete(req.owner);
    }
  });
  app.post("/api/agent/:id/apply", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const message = db
      .prepare("SELECT * FROM agent_messages WHERE id=? AND owner=?")
      .get(id, req.owner);
    if (!message?.proposal) return res.sendStatus(404);
    if (message.applied_project) {
      const applied = queryProject.get(message.applied_project, req.owner);
      return applied ? res.json(project(applied)) : res.sendStatus(404);
    }
    const { body, projectId, revision } = JSON.parse(message.proposal);
    // Existing captions stay on the saved revision. New timings come from local Whisper.
    const original = projectId && queryProject.get(projectId, req.owner);
    const validated = parseProject(
      original ? { ...project(original), ...body } : body,
    );
    validateMedia(validated, req.owner);
    const folderId = projectId
      ? null
      : folders.check(req.owner, req.body?.folderId);
    const target = projectId ?? randomUUID();
    const updated = new Date().toISOString();
    db.exec("BEGIN");
    try {
      if (projectId) {
        const result = db
          .prepare(
            "UPDATE projects SET name=?,body=?,revision=revision+1,updated=? WHERE id=? AND revision=? AND owner=?",
          )
          .run(
            validated.name,
            JSON.stringify(validated),
            updated,
            target,
            revision,
            req.owner,
          );
        if (!result.changes) {
          db.exec("ROLLBACK");
          return res.status(409).json({
            error: "Проект изменился. Попросите агента обновить предложение.",
          });
        }
      } else {
        db.prepare(
          "INSERT INTO projects(id,name,body,revision,updated,owner,folder) VALUES (?,?,?,1,?,?,?)",
        ).run(
          target,
          validated.name,
          JSON.stringify(validated),
          updated,
          req.owner,
          folderId,
        );
      }
      db.prepare("UPDATE agent_messages SET applied_project=? WHERE id=?").run(
        target,
        id,
      );
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    res.json(await folders.saved(req.owner, target));
  });
}
