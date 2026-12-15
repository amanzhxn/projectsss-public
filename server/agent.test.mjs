import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

test(
  "Agent providers use the selected account and skill, and proposals stay private",
  { timeout: 30000 },
  async () => {
    const workspace = mkdtempSync(path.join(tmpdir(), "titan-agent-"));
    const data = path.join(workspace, ".appdata", "projects");
    mkdirSync(data, { recursive: true });
    const mock = path.join(data, "mock.mjs");
    writeFileSync(
      mock,
      `
 import {readFileSync} from "node:fs";
 import {setTimeout as delay} from "node:timers/promises";
 globalThis.fetch=async(url,opts)=>{
 const u=new URL(url);
 if(u.hostname==="commons.wikimedia.org"){
 if(!u.searchParams.get("gsrsearch").includes("Moon"))throw Error("wrong query");
 if(u.searchParams.get("gsrsearch").includes("2006"))return Response.json({query:{pages:[]}});
 if(u.searchParams.get("gsrsearch").includes("offline"))return new Response(null,{status:503});
 const photo=(id,host,license)=>({pageid:id,title:"File:Moon "+id+".jpg",imageinfo:[{mime:"image/jpeg",thumburl:"https://"+host+"/wikipedia/commons/0/0c/moon.jpg",thumbwidth:950,thumbheight:960,extmetadata:{LicenseShortName:{value:license},Artist:{value:"<b>NASA</b>"}}}]});
 return Response.json({query:{pages:[photo(1,"invalid.example","Public domain"),photo(2,"upload.wikimedia.org","All rights reserved"),photo(3,"upload.wikimedia.org","Public domain")]}});
 }
 if(u.hostname==="upload.wikimedia.org"&&opts.redirect==="error")return new Response(readFileSync("public/media/moon.jpg"),{headers:{"Content-Type":"image/jpeg"}});
 if(u.hostname==="invalid.example")throw Error("invalid host");

 const {headers}=opts;
 if(!opts.body){
 if(![headers["x-api-key"],headers["x-goog-api-key"],headers.Authorization].some(v=>v?.includes("fake-example-")))throw Error("missing key");
 return Response.json({data:[{id:"gpt-test"},{id:"tts-test"}],models:[{name:"models/gpt-test",supportedGenerationMethods:["generateContent"]}]});
 }
 const body=JSON.parse(opts.body);
 if(!JSON.stringify(body).includes("Обязательная режиссура и ревью Титана"))throw Error("Missing system instruction");
 const plan={review:"Проверены длительность и акценты.",text:"Готово",name:"Сценарий",edits:[],scenes:[{text:"Новый кадр",duration:2,color:"#123456",motion:"rise",transition:"cut",imageQuery:null,graphic:null,layout:"full",source:null,trim:null}]};
 const key=headers["x-api-key"]||headers["x-goog-api-key"]||headers.Authorization.slice(7);
 if(u.hostname==="api.deepseek.com") {
   const context=JSON.parse(body.messages[1].content);
   if(context.message==="Отменяемая генерация") {
     await delay(10000,undefined,{signal:opts.signal});
     throw Error("test generation should have cancelled");
   }
   const audio=context.attachments?.[0];
   if(!body.stream||!body.stream_options.include_usage||key!=="fake-example-deepseek"||body.response_format.type!=="json_object"||audio?.kind!=="audio"||!(audio.peakDb<0)||!Array.isArray(audio.accentSeconds)||JSON.stringify(body).includes("/files/uploads/")) throw Error("invalid audio contract");
   plan.soundtrack={source:1,trim:0,start:0,volume:.25};
   const str=JSON.stringify({text:"Готово",...plan});
   const events=[{choices:[{delta:{reasoning_content:"hidden"}}]},{choices:[{delta:{content:str.slice(0,11)}}]},{choices:[{delta:{content:str.slice(11)},finish_reason:"stop"}],usage:{prompt_tokens:5,completion_tokens:7}}];
   return new Response(events.map(e=>"data: "+JSON.stringify(e)+"\\n\\n").join(""),{headers:{"content-type":"text/event-stream"}});
 }
 const input=body.input?.[0]?.content||body.input||body.messages?.[0].content||body.contents[0].parts;
 const context=JSON.parse(Array.isArray(input)?input.find(part=>part.text).text:input);
 if(context.attachments){
 if(!JSON.stringify(input).includes("/9j/")||context.attachments[0].kind!=="image") throw Error("missing photo");
 plan.scenes[0].source=1;plan.scenes[0].layout=null;
 }
 if(context.message.startsWith("Moon")){
 plan.scenes[0].imageQuery=context.message;
 return Response.json({candidates:[{content:{parts:[{text:JSON.stringify(plan)}]}}]});
 }
 if(context.project){
 if(context.message==="private"&&context.project.captions)throw Error("Unexpected captions");
 if(context.message==="share"&&context.project.captions?.[0][2]!=="Тест")throw Error("Missing captions");
 plan.scenes=null;
 plan.edits=[{applyStyle:null,layout:null,imageQuery:null,graphic:null,scene:1,color:null,text:null,duration:null,motion:"pop",transition:"wipe",source:null,trim:null}];
 }
 if((!context.project&&context.history.length&&!context.attachments)||context.skill?.length<7000||(!context.skill?.includes("удар")&&!context.skill?.includes("Стикеры"))||key!=="fake-"+(body.model||url.split("/models/")[1].split(":")[0])) return new Response(null,{status:403});
 switch(new URL(url).hostname){
 case "api.anthropic.com":return Response.json({content:[{type:"tool_use",name:"titan_edit_plan",input:plan}]});
 case "generativelanguage.googleapis.com":return Response.json({candidates:[{content:{parts:[{text:JSON.stringify(plan)}]}}]});
 case "api.openai.com":return Response.json({output:[{content:[{type:"output_text",text:JSON.stringify(plan)}]}]});
 default:throw new Error("unexpected provider");
 }
 };`,
    );
    const server = spawn(
      process.execPath,
      ["--import", mock, "server/index.mjs"],
      {
        env: { ...process.env, PORT: "0", TITAN_DATA_DIR: data },
        stdio: ["ignore", "pipe", "inherit"],
      },
    );
    try {
      const [message] = await once(server.stdout, "data");
      const port = message.toString().match(/порт (\d+)/)[1];
      let cookie = "";
      const mediaResponse = (url) =>
        fetch("http://127.0.0.1:" + port + url, { headers: { cookie } });
      const request = (url, method = "GET", body, headers = {}) =>
        fetch("http://127.0.0.1:" + port + "/api" + url, {
          method,
          headers:
            body instanceof FormData
              ? { cookie }
              : { cookie, "Content-Type": "application/json", ...headers },
          body:
            body instanceof FormData
              ? body
              : JSON.stringify(
                  url === "/agent" && body
                    ? { graphicsMode: "off", quality: "fast", ...body }
                    : body,
                ),
        });
      const login = async (name, action = "register") => {
        const res = await request("/" + action, "POST", {
          login: name,
          password: "testing-only",
        });
        assert.equal(res.status, 200);
        cookie = res.headers.get("set-cookie").split(";")[0];
      };
      await login("first");
      assert.equal(
        (await request("/skills/active", "PUT", { id: "beat" })).status,
        200,
      );
      assert.equal(
        (await request("/providers/codex", "PUT", { login: true })).status,
        400,
      );
      const form = new FormData();
      form.append(
        "file",
        new Blob([readFileSync("public/media/moon.jpg")], {
          type: "image/jpeg",
        }),
        "moon.jpg",
      );
      const photo = await (await request("/assets", "POST", form)).json();
      const image = await mediaResponse(photo.url);
      assert.equal(image.status, 200);
      assert.match(image.headers.get("content-type"), /^image\/jpeg/);
      assert.ok((await image.arrayBuffer()).byteLength > 0);
      const folder = await (
        await request("/folders", "POST", { name: "Монтаж" })
      ).json();
      let proposal, lastSettings;
      for (const id of ["openai", "anthropic", "gemini"]) {
        const model = "example-" + id;
        assert.equal(
          (
            await request("/providers/" + id, "PUT", {
              model,
              key: "fake-" + model,
            })
          ).status,
          200,
        );
        assert.ok(
          !(await (await request("/providers")).text()).includes("fake-"),
        );
        assert.deepEqual(
          await (await request("/providers/" + id + "/models")).json(),
          { models: ["gpt-test"] },
        );
        if (lastSettings)
          assert.equal(
            (
              await request("/agent", "POST", {
                message: "Устаревший чат",
                projectId: null,
                settings: lastSettings,
              })
            ).status,
            409,
          );
        lastSettings = (await (await request("/agent")).json()).settings;
        const reply = await request("/agent", "POST", {
          settings: lastSettings,
          message: "Ролик",
          projectId: null,
        });
        assert.equal(reply.status, 200, id);
        proposal = (await reply.json()).messages[1];
        await request("/skills/active", "PUT", { id: "sticker" });
        const active = (await (await request("/agent")).json()).settings;
        const input = {
          settings: active,
          projectId: null,
          message: "монтаж",
          attachments: [{ id: photo.id }],
        };
        const stream = await request("/agent", "POST", input, {
          Accept: "application/x-ndjson",
        });
        const events = (await stream.text())
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line));
        assert.match(events[1].stage, /фотографию/);
        assert.ok(events.some((e) => e.stage?.includes("таймкоды")));
        const messages = events.at(-1).messages;
        assert.equal(messages[0].attachments[0].url, photo.url);
        const scene = messages[1].proposal.body.scenes[0];
        assert.equal(scene.image, photo.url);
        assert.equal(scene.style, "sticker");
        const placed = await (
          await request("/agent/" + messages[1].id + "/apply", "POST", {
            folderId: folder.id,
          })
        ).json();
        assert.equal(placed.folderId, folder.id);
        const rejected = await request("/agent", "POST", {
          ...input,
          attachments: [{ id: photo.id, reference: true }],
        });
        assert.equal(rejected.status, 502);
        await request("/skills/active", "PUT", { id: "beat" });
      }
      const db = new DatabaseSync(path.join(data, "titan.sqlite"), {
        readOnly: true,
      });
      try {
        for (const row of db.prepare("SELECT secret FROM connections").all())
          assert.ok(!Buffer.from(row.secret).includes("fake-"));
      } finally {
        db.close();
      }
      const apply = "/agent/" + proposal.id + "/apply";
      const result = await (await request(apply, "POST")).json();
      assert.equal(result.name, "Сценарий");
      assert.equal(result.scenes[0].motion, "rise");
      const captions = [
        {
          text: "Тест",
          startMs: 0,
          endMs: 800,
          timestampMs: null,
          confidence: null,
        },
      ];
      const draft = { ...result, captions, captionStyle: "plain" };
      const saved = await (
        await request("/projects/" + result.id, "PUT", draft)
      ).json();
      const args = { projectId: result.id, settings: lastSettings };
      assert.equal(
        (
          await request("/agent", "POST", {
            ...args,
            message: "Старая ревизия",
            projectRevision: result.revision,
          })
        ).status,
        409,
      );
      assert.equal(
        (
          await request("/agent", "POST", {
            ...args,
            message: "share",
            shareCaptions: true,
            captionRevision: 1,
          })
        ).status,
        409,
      );
      for (const message of ["private", "share"]) {
        const reply = await request("/agent", "POST", {
          ...args,
          message,
          shareCaptions: message === "share",
          captionRevision: saved.revision,
        });
        assert.equal(reply.status, 200);
        const edit = (await reply.json()).messages[1];
        assert.equal(edit.proposal.body.captions, undefined);
        if (message === "share") {
          const changed = await (
            await request("/agent/" + edit.id + "/apply", "POST")
          ).json();
          assert.equal(changed.scenes[0].transition, "wipe");
          assert.deepEqual(changed.captions, captions);
          assert.equal(changed.captionStyle, "plain");
        }
      }
      assert.equal((await (await request(apply, "POST")).json()).id, result.id);
      const photoRequest = async (message, webImages) =>
        (
          await request("/agent", "POST", {
            message,
            webImages,
            projectId: null,
            settings: lastSettings,
          })
        ).json();
      const found = await photoRequest("Moon landscape 2006", true);
      assert.equal(
        found.messages[1].proposal.photos[0].broadened,
        "Moon landscape",
      );
      assert.ok(found.messages[1].proposal.review.editor);
      assert.equal(found.assets.length, 1);
      assert.match(found.assets[0].credit, /NASA.*Public domain.*curid=3/);
      const assistant = found.messages[1];
      assert.equal(
        assistant.proposal.body.scenes[0].image,
        found.assets[0].url,
      );
      assert.equal(
        (
          await (
            await request("/agent/" + assistant.id + "/apply", "POST")
          ).json()
        ).scenes[0].image,
        found.assets[0].url,
      );
      assert.ok(
        (await (await request("/assets")).json()).some(
          (a) => a.credit === found.assets[0].credit,
        ),
      );
      const offline = await photoRequest("Moon offline", true);
      assert.equal(offline.assets.length, 0);
      assert.match(
        offline.messages[1].proposal.photos[0].warning,
        /Нет доступа/,
      );
      const disabled = await photoRequest("Moon landscape");
      assert.deepEqual(disabled.messages[1].proposal.photos, []);
      assert.equal(disabled.assets.length, 0);
      assert.equal((await request("/logout", "POST")).status, 200);
      assert.equal((await request("/agent")).status, 401);
      await login("second");
      assert.equal((await mediaResponse(photo.url)).status, 404);
      assert.equal((await request(apply, "POST")).status, 404);
      assert.deepEqual(await (await request("/agent")).json(), {
        messages: [],
        settings: null,
        provider: null,
        skill: null,
      });
      await login("first", "login");
      const restored = await (await request("/agent")).json();
      assert.equal(restored.provider, "Gemini");
      assert.equal(restored.messages.length, 10);
      assert.equal(restored.skill, "Монтаж в ритм");
      assert.equal(
        (
          await request("/providers/deepseek", "PUT", {
            key: "fake-example-deepseek",
            model: "example-deepseek",
          })
        ).status,
        200,
      );
      const textOnly = await (await request("/agent")).json();
      assert.equal(textOnly.vision, false);
      const cmd = {
        message: "Собери ролик под музыку",
        projectId: null,
        settings: textOnly.settings,
        autoWhisper: false,
      };
      assert.equal(
        (
          await request("/agent", "POST", {
            ...cmd,
            attachments: [{ id: photo.id }],
          })
        ).status,
        400,
      );
      assert.equal(
        (await request("/agent", "POST", { ...cmd, reviewFrames: true }))
          .status,
        400,
      );
      const wav = execFileSync("ffmpeg", [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "sine=d=2:f=440",
        "-f",
        "wav",
        "pipe:1",
      ]);
      const audioForm = new FormData();
      audioForm.append(
        "file",
        new Blob([wav], { type: "audio/wav" }),
        "tone.wav",
      );
      const audio = await (await request("/assets", "POST", audioForm)).json();
      const stream = await request(
        "/agent",
        "POST",
        { ...cmd, attachments: [{ id: audio.id }] },
        { Accept: "application/x-ndjson" },
      );
      const events = (await stream.text())
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      assert.equal(
        events.at(-1).status,
        200,
        JSON.stringify(events.at(-1).error),
      );
      assert.equal(events.map((e) => e.delta).join(""), "Готово");
      assert.ok(!JSON.stringify(events).includes("hidden"));
      const response = events.at(-1).messages[1];
      assert.deepEqual(response.proposal.review.production.usage, {
        input: 5,
        output: 7,
      });
      const applied = await (
        await request("/agent/" + response.id + "/apply", "POST")
      ).json();
      assert.equal(applied.audio.url, audio.url);
      assert.equal(applied.audio.volume, 0.25);
      const pendingStream = await request(
        "/agent",
        "POST",
        { ...cmd, message: "Отменяемая генерация" },
        { Accept: "application/x-ndjson" },
      );
      const reader = pendingStream.body
        .pipeThrough(new TextDecoderStream())
        .getReader();
      let received = "";
      try {
        while (!received.includes("Жду ответ")) {
          const item = await reader.read();
          assert.equal(item.done, false);
          received += item.value;
        }
        assert.equal((await request("/logout", "POST")).status, 200);
        for (;;) {
          const item = await reader.read();
          if (item.done) break;
          received += item.value;
        }
      } finally {
        reader.releaseLock();
      }
      const cancelled = JSON.parse(received.trim().split("\n").at(-1));
      assert.equal(cancelled.status, 401);
      assert.equal(cancelled.messages, undefined);
      await login("first", "login");
      assert.equal((await (await request("/agent")).json()).messages.length, 2);
    } finally {
      server.kill();
      await once(server, "exit");
      rmSync(workspace, { recursive: true, force: true });
    }
  },
);
