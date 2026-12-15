// Disposable accounts with mocked model and Commons responses. Real HyperFrames and Remotion.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { tmpdir } from "node:os";
import path from "node:path";
import { mkdtemp, writeFile, rm, readFile, copyFile } from "node:fs/promises";
import assert from "node:assert/strict";
const data = await mkdtemp(path.join(tmpdir(), "titan-graphics-"));
const mock = path.join(data, "model.mjs");
await writeFile(
  mock,
  `
import {readFileSync} from "node:fs";
globalThis.fetch=async(url,opts)=>{
 if(new URL(url).hostname==="commons.wikimedia.org"){
  const ok=url.searchParams.get("gsrsearch").startsWith("Moon");
  return Response.json({query:{pages:ok?[{pageid:42,title:"File:Moon.jpg",imageinfo:[{mime:"image/jpeg",thumburl:"https://upload.wikimedia.org/wikipedia/commons/a/ab/moon.jpg",thumbwidth:960,thumbheight:640,extmetadata:{LicenseShortName:{value:"Public domain"}}}]}]:[]}});
 }
 if(new URL(url).hostname==="upload.wikimedia.org")return new Response(readFileSync("public/media/moon.jpg"),{headers:{"Content-Type":"image/jpeg"}});
 const {input}=JSON.parse(opts.body);
 const ctx=JSON.parse(input);
 const previous=ctx.direction.recent[0];
 if(previous&&previous.approach===ctx.direction.approach)throw Error("repeated brief");
 const scene={color:"#183143",text:"Первая версия",duration:1.6,motion:"rise",transition:"cut",layout:null,imageQuery:null,graphic:null,source:null,trim:null};
 const plan={review:"Сверены две стороны сравнения.",name:"Монтаж",text:"План готов",edits:[],scenes:[
 {...scene,text:"Два решения",graphic:{kind:"duel",labels:["Скорость","Точность"],accent:"#ff8651"}},
 {...scene,text:"Что важнее?",layout:"poster",motion:"reveal",duration:1.3}
 ]};
 if(ctx.message.includes("HyperFrames")){
   if(ctx.direction.mode!=="more")throw Error("full mode missing");
   plan.name="Поиск сигнала";
   plan.review="Сверены семь сцен и две стадии сигнала.";
   plan.scenes=[
   {...scene,text:"Где сигнал?",layout:"full",motion:"still"},
   {...scene,text:"Начинаем поиск",imageQuery:"Satellite 2006",layout:"full"},
   {...scene,text:"За орбитой Луны",imageQuery:"Moon surface",layout:"full"},
   {...scene,text:"Две стадии",graphic:{kind:"chronology",labels:["Приём","Обработка"],accent:"#66ffdd"}},
   {...scene,text:"Слышим ритм",imageQuery:"Signal 4 camera",layout:"full"},
   {...scene,text:"Выбираем канал",graphic:{kind:"duel",labels:["Шум","Сигнал"],accent:"#ff8651"}},
   {...scene,text:"Собираем кадр",imageQuery:"Receiver 2012",layout:"full"}
   ];
 }
 return Response.json({output:[{content:[{type:"output_text",text:JSON.stringify(plan)}]}]});
};`,
);
const server = spawn(process.execPath, ["--import", mock, "server/index.mjs"], {
  env: { ...process.env, TITAN_TEST: "1", PORT: "0", TITAN_DATA_DIR: data },
  stdio: ["ignore", "pipe", "inherit"],
});
try {
  const [line] = await once(server.stdout, "data");
  const port = line.toString().match(/порт (\d+)/)[1];
  let cookie = "";
  async function request(route, payload, stream = false) {
    const res = await fetch("http://127.0.0.1:" + port + "/api" + route, {
      headers: {
        cookie,
        "Content-Type": "application/json",
        Accept: stream ? "application/x-ndjson" : "application/json",
      },
      method: payload ? "POST" : "GET",
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(900000),
    });
    if (res.headers.has("set-cookie"))
      cookie = res.headers.get("set-cookie").split(";")[0];
    assert.ok(res.ok, route + " " + res.status);
    if (!stream) return res.json();
    const events = (await res.text())
      .trim()
      .split("\n")
      .map((s) => JSON.parse(s));
    const last = events.pop();
    assert.ok(!last.error, last.error);
    assert.equal(
      events.some((event) => event.stage?.includes("HyperFrames")),
      payload.graphicsMode !== "off",
    );
    return last;
  }
  await request("/register", {
    login: "test-titan",
    password: "test-password",
  });
  const saved = await fetch(
    "http://127.0.0.1:" + port + "/api/providers/openai",
    {
      headers: { cookie, "Content-Type": "application/json" },
      method: "PUT",
      body: JSON.stringify({ model: "gpt-test", key: "fake-key-here" }),
    },
  );
  assert.equal(saved.status, 200);
  const { settings } = await request("/agent");
  const results = [];
  const full = process.argv.includes("--full");
  for (const mode of full ? ["auto"] : ["auto", "auto", "off"]) {
    const result = await request(
      "/agent",
      {
        projectId: null,
        message: full
          ? "Используй HyperFrames в ролике о поиске сигнала"
          : "Сравни скорость и точность",
        settings,
        webImages: full,
        graphicsMode: mode,
      },
      true,
    );
    const { id, proposal } = result.messages[1];
    if (mode === "off") {
      assert.equal(proposal.graphics.length, 0);
      assert.equal(result.assets.length, 0);
      continue;
    }
    if (full) {
      assert.equal(
        proposal.graphics.length,
        6,
        JSON.stringify(proposal.warnings),
      );
      assert.equal(proposal.review.animated, 7);
      assert.equal(proposal.review.mode, "more");
      assert.equal(proposal.review.fixes.length, 3);
      assert.equal(proposal.photos.filter((p) => p.url).length, 1);
      const project = await request("/agent/" + id + "/apply", {});
      assert.ok(project.scenes.every((s) => s.video || s.image));
      console.log(
        "Seven shots",
        proposal.review,
        proposal.graphics.map((g) => g.kind),
      );
      results.push({ project });
      continue;
    }
    assert.equal(proposal.graphics.length, 1);
    assert.equal(result.assets[0].url, proposal.body.scenes[0].video.url);
    assert.equal(proposal.body.scenes[1].style, "poster");
    const project = await request("/agent/" + id + "/apply", {});
    assert.equal(project.scenes[0].video.volume, 0);
    const info = proposal.graphics[0];
    console.log("Rendered", info.label, "for", project.scenes[0].text);
    const file = path.join(data, "uploads", result.assets[0].id + ".mp4");
    results.push({ kind: info.kind, bytes: await readFile(file), project });
  }
  if (!full) {
    assert.notEqual(results[0].kind, results[1].kind);
    assert.ok(!results[0].bytes.equals(results[1].bytes));
    assert.equal((await request("/assets")).length, 2);
  }
  if (process.argv[2] && !process.argv[2].startsWith("--")) {
    for (const [i, { project }] of results.entries()) {
      let job = await request("/projects/" + project.id + "/render", {
        revision: project.revision,
      });
      for (
        let n = 0;
        n < 240 && ["queued", "running"].includes(job.status);
        n++
      ) {
        await new Promise((r) => setTimeout(r, 500));
        job = await request("/jobs/" + job.id);
      }
      assert.equal(job.status, "done", job.error);
      await copyFile(
        path.join(data, "renders", job.id + ".mp4"),
        path.join(
          process.argv[2],
          full ? "titan-seven.mp4" : "titan-variant-" + i + ".mp4",
        ),
      );
    }
  }
  console.log(
    full
      ? "Seven-scene workflow passed"
      : "Repeated agent requests, real HyperFrames, opt-out and apply passed",
  );
} finally {
  server.kill();
  if (server.exitCode === null && server.signalCode === null)
    await once(server, "exit");
  await rm(data, { recursive: true, force: true });
}
