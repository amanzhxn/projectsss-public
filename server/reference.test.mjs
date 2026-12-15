import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { analyzeAttachments } from "./attachments.mjs";
import { runProduction } from "./agent-production.mjs";
import { directionFor } from "./direction.mjs";
import { fitTreatment, emptyTreatment } from "./treatments.mjs";

const draft = {
  text: "Новый разбор",
  review: "Сменили состояние панели, не скопировали видео.",
  name: "Как устроен монтаж",
  techniqueFamily: "mint-terminal",
  brief: null,
  soundtrack: null,
  edits: [],
  scenes: [
    {
      text: "Где узкое место?",
      duration: 3.5,
      color: "#203729",
      motion: "rise",
      transition: "cut",
      imageQuery: null,
      graphic: null,
      layout: null,
      source: null,
      trim: null,
      treatment: null,
    },
    {
      text: "Проверяем ответ",
      duration: 3.5,
      color: "#203729",
      motion: "reveal",
      transition: "cut",
      imageQuery: null,
      graphic: null,
      layout: null,
      source: null,
      trim: null,
      treatment: null,
    },
  ],
};

async function setup() {
  const data = await mkdtemp(path.join(tmpdir(), "titan-reference-"));
  await mkdir(path.join(data, "uploads"));
  // Real encoded synthetic fixture: one known hard cut plus three tone onsets.
  const pcm = Buffer.alloc(3 * 8000 * 2);
  for (const start of [4800, 11200, 17600])
    for (let i = 0; i < 420; i++)
      pcm.writeInt16LE(
        Math.round(18000 * Math.sin((2 * Math.PI * 400 * i) / 8000)),
        (start + i) * 2,
      );
  const file = path.join(data, "uploads", "sample-reference.mp4");
  execFileSync(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=black:size=108x192:duration=1:rate=30",
      "-f",
      "lavfi",
      "-i",
      "color=white:size=108x192:duration=2:rate=30",
      "-f",
      "s16le",
      "-ar",
      "8000",
      "-ac",
      "1",
      "-i",
      "pipe:0",
      "-filter_complex",
      "[0:v][1:v]concat=n=2:v=1:a=0[v]",
      "-map",
      "[v]",
      "-map",
      "2:a",
      "-c:v",
      "libx264",
      "-c:a",
      "aac",
      "-threads",
      "2",
      file,
    ],
    { input: pcm },
  );
  return {
    data,
    file,
    asset: {
      id: "test",
      kind: "video",
      duration: 3,
      url: "/files/uploads/sample-reference.mp4",
      reference: true,
    },
    clean: () => rm(data, { recursive: true, force: true }),
  };
}

test(
  "FFmpeg identifies bounded reference changes and audio onsets; JPEGs only on opt-in",
  { timeout: 15000 },
  async () => {
    const fixture = await setup();
    try {
      const signal = new AbortController().signal;
      const options = { technique: true };
      const local = await analyzeAttachments(
        fixture.data,
        [fixture.asset],
        signal,
        () => {},
        options,
      );
      assert.equal(local.images.length, 0);
      assert.equal(local.descriptions[0].visualIndex, undefined);
      const [facts] = local.references;
      assert.equal(facts.status, "measured", JSON.stringify(facts));
      assert.equal(facts.analyzedSeconds, 3);
      assert.deepEqual(facts.cutSeconds, [1]);
      assert.equal(facts.medianShotSeconds, 1.5);
      assert.equal(facts.width, 108);
      assert.equal(facts.audio.status, "measured");
      assert.ok(
        facts.audio.accentSeconds.some((x) => Math.abs(0.6 - x) <= 0.08),
      );
      assert.deepEqual(facts.zoomCandidates, []);
      const visual = await analyzeAttachments(
        fixture.data,
        [fixture.asset],
        signal,
        () => {},
        { ...options, shareReferenceFrames: true },
      );
      assert.equal(
        visual.images.length,
        1,
        JSON.stringify(visual.references[0].warnings),
      );
      assert.equal(visual.referenceImages.length, 1);
      assert.equal(visual.images[0][0], 255);
      assert.equal(visual.images[0][1], 216);
      assert.equal(visual.descriptions[0].visualIndex, 1);
    } finally {
      await fixture.clean();
    }
  },
);

test(
  "quality workflow revisits measured cadence on an original treatment without sharing reference data",
  { timeout: 15000 },
  async () => {
    const fixture = await setup();
    try {
      const context = {
        referenceMode: "techniques",
        quality: "masterpiece",
        autoWhisper: false,
        webImages: false,
        format: "9:16",
        message: "Собери оригинальное объяснение по приёмам референса",
        direction: directionFor([], "off"),
      };
      let modelCalls = 0,
        previewCalls = 0;
      const result = await runProduction({
        data: fixture.data,
        root: process.cwd(),
        owner: "fixture",
        created: [],
        current: null,
        assets: [fixture.asset],
        context,
        provider: { label: "Fixture", vision: false },
        fence: {},
        report: () => {},
        assertFresh: () => {},
        validate: () => {},
        signal: new AbortController().signal,
        speechRequest: { requested: false },
        generate: async ({ tool, context: input, images }) => {
          modelCalls++;
          assert.equal(images.length, 0);
          if (tool === "titan_edit_plan") {
            assert.equal(input.references[0].cutSeconds[0], 1);
            assert.ok(!JSON.stringify(input).includes(fixture.asset.url));
            return JSON.stringify(draft);
          }
          assert.ok(input.referenceRubric.some((f) => f.axis === "cadence"));
          return JSON.stringify({
            summary: "Сверка по измерениям; без кадра.",
            patches: [],
          });
        },
        // Test seam: the engine's separate Player/export tests exercise real pixels.
        // Here we isolate the loop and its acceptance/repairs from platform rendering.
        previewProject: async ({ snapshot }) => {
          previewCalls++;
          assert.ok(
            snapshot.scenes.every((s) => s.treatment?.panel && !s.video),
          );
          return {
            metrics: {
              samples: snapshot.scenes.map(() => ({ luma: 0.32 })),
              layoutFrames: snapshot.scenes.length,
            },
            issues: [],
            warnings: [],
            frames: [],
          };
        },
      });
      assert.equal(result.references.framesShared, 0);
      assert.ok(
        result.recipe.operations.some(
          (o) => o.kind === "panel" && o.effect === "terminal",
        ),
      );
      assert.ok(previewCalls > 1 && previewCalls <= 3);
      assert.ok(modelCalls <= 4);
      assert.equal(
        result.review.production.passes[0].referenceRubric.find(
          (x) => x.axis === "cadence",
        ).status,
        "different",
      );
      assert.equal(
        result.recipe.rubric.find((x) => x.axis === "cadence").status,
        "match",
      );
      assert.ok(result.body.scenes.every((s) => s.duration < 3.5));
      assert.ok(!JSON.stringify(result.body).includes(fixture.asset.url));
      assert.equal(result.body.audio, undefined);
    } finally {
      await fixture.clean();
    }
  },
);

test("unconfirmed numbers and out-of-scene overlays never enter the treatment", () => {
  const input = {
    ...emptyTreatment(),
    panel: { kind: "counter", label: "Итог", items: [], value: 123 },
    overlays: [
      { kind: "callout", start: 0.95, duration: 0.4, text: "Ответ" },
      { kind: "impact", start: 1, duration: 0.4, text: null },
    ],
  };
  const output = fitTreatment(input, 1, "Последовательность без данных");
  assert.equal(output.panel.kind, "stack");
  assert.equal(output.panel.value, null);
  assert.equal(output.overlays.length, 1);
  assert.ok(
    Math.round((output.overlays[0].start + output.overlays[0].duration) * 30) <=
      30,
  );
  assert.deepEqual(fitTreatment(input, 1, "123", "без вспышек").overlays, [
    output.overlays[0],
  ]);
});

test(
  "live chat API stores and applies reference technique, only approved sheets go to the provider",
  { timeout: 25000 },
  async () => {
    const fixture = await setup();
    const mock = path.join(fixture.data, "boundary.mjs");
    const code = JSON.stringify(draft);
    await writeFile(
      mock,
      String.raw`
    globalThis.fetch=async(url,opts)=>{
      const host=new URL(url).hostname;
      const body=JSON.parse(opts.body);
      const vision=host==="api.openai.com";
      if(!vision && host!=="api.deepseek.com")throw Error("unexpected external host");
      const content=body.input?.[0]?.content;
      const context=JSON.parse(vision?(Array.isArray(content)?content.find(x=>x.type==="input_text").text:body.input):body.messages[1].content);
      if(!context.references?.[0]?.cutsMeasured || context.references[0].cutSeconds[0]!==1 || !context.attachments[0].reference)throw Error("missing measured context");
      if(JSON.stringify(body).includes("sample-reference")||JSON.stringify(body).includes("/files/uploads/"))throw Error("private filename or URL");
      const count=Array.isArray(content)?content.filter(x=>x.type==="input_image").length:0;
      if(count !== (context.message.includes("с кадрами")?1:0))throw Error("wrong frame sharing");
      const plan=DRAFT;
      if(context.message.includes("вставленный референс"))plan.scenes[0].source=1;
      const text=JSON.stringify(plan);
      return Response.json(vision?{output:[{content:[{type:"output_text",text}]}]}:{choices:[{message:{content:text}}]});
    };
  `.replace("DRAFT", code),
    );
    const server = spawn(
      process.execPath,
      ["--import", mock, "server/index.mjs"],
      {
        env: {
          ...process.env,
          PORT: "0",
          TITAN_TEST: "1",
          TITAN_DATA_DIR: fixture.data,
        },
        stdio: ["ignore", "pipe", "inherit"],
      },
    );
    try {
      const [line] = await once(server.stdout, "data", {
        signal: AbortSignal.timeout(5000),
      });
      const base =
        "http://127.0.0.1:" + line.toString().match(/порт (\d+)/)[1] + "/api";
      let cookie = "";
      async function request(url, method = "GET", payload) {
        const form = payload instanceof FormData;
        const res = await fetch(base + url, {
          method,
          headers: form
            ? { cookie }
            : { cookie, "content-type": "application/json" },
          body: form ? payload : JSON.stringify(payload),
        });
        if (res.headers.has("set-cookie"))
          cookie = res.headers.get("set-cookie").split(";")[0];
        return res;
      }
      assert.equal(
        (
          await request("/register", "POST", {
            login: "local-reference",
            password: "disposable-example",
          })
        ).status,
        200,
      );
      const form = new FormData();
      form.append(
        "file",
        new Blob([await readFile(fixture.file)], { type: "video/mp4" }),
        "sample-reference.mp4",
      );
      const upload = await (await request("/assets", "POST", form)).json();
      assert.equal(upload.kind, "video");
      let settings;
      async function connect(id) {
        assert.equal(
          (
            await request("/providers/" + id, "PUT", {
              key: "fake-fixture-key",
              model: "fixture-model",
            })
          ).status,
          200,
        );
        settings = (await (await request("/agent")).json()).settings;
      }
      await connect("deepseek");
      const payload = {
        settings,
        projectId: null,
        graphicsMode: "off",
        quality: "fast",
        referenceMode: "techniques",
        attachments: [{ id: upload.id, reference: true }],
        message: "Разбор без кадров",
      };
      assert.equal(
        (
          await request("/agent", "POST", {
            ...payload,
            shareReferenceFrames: true,
          })
        ).status,
        400,
      );
      const local = await request("/agent", "POST", payload);
      const info = await local.json();
      assert.equal(local.status, 200, info.error);
      assert.equal(info.messages[0].referenceMode, "techniques");
      assert.equal(info.messages[1].proposal.references.framesShared, 0);
      const id = info.messages[1].id;
      const project = await (
        await request("/agent/" + id + "/apply", "POST")
      ).json();
      assert.equal(project.scenes[0].treatment.panel.kind, "terminal");
      assert.ok(!JSON.stringify(project).includes(upload.url));
      const history = await (await request("/agent")).json();
      assert.equal(history.messages[0].referenceMode, "techniques");
      assert.equal(
        (
          await request("/agent", "POST", {
            ...payload,
            message: "вставленный референс",
          })
        ).status,
        502,
      );
      await connect("openai");
      const image = await request("/agent", "POST", {
        ...payload,
        settings,
        shareReferenceFrames: true,
        message: "Разбор с кадрами",
      });
      const result = await image.json();
      assert.equal(image.status, 200, result.error);
      assert.equal(result.messages[1].proposal.references.framesShared, 1);
      assert.equal(result.messages[0].shareReferenceFrames, undefined);
      assert.ok(!JSON.stringify(result).includes("base64"));
    } finally {
      if (server.exitCode === null && server.signalCode === null) {
        const stopped = once(server, "exit");
        server.kill();
        await stopped;
      }
      await fixture.clean();
    }
  },
);
