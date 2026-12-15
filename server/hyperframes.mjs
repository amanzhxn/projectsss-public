import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { copyFile, writeFile } from "node:fs/promises";
import path from "node:path";
const run = promisify(execFile);

export async function hyperframes(
  root,
  dir,
  { text, preset, duration },
  signal,
) {
  const words = text
    .trim()
    .split(/\s+/)
    .map((w) =>
      w
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;"),
    );
  const [bg, fg, accent] = {
    orbit: ["#0d1225", "#f5f4ff", "#a9afff"],
    press: ["#f1ebdd", "#1b1915", "#ee5525"],
    pulse: ["#101610", "#efffe6", "#ccfc66"],
  }[preset];
  const size = Math.min(
    98,
    Math.floor(560 / Math.max(...words.map((w) => w.length), 1)),
    Math.floor(550 / Math.sqrt(text.length * 1.6)),
  );
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
 @font-face{font-family:Manrope;src:url("./Manrope.ttf");font-weight:200 800}
 *{box-sizing:border-box}body{margin:0;background:${bg};color:${fg};font-family:Manrope,sans-serif}
 main{width:720px;height:1280px;overflow:hidden;position:relative;background:${bg}}
 .shape{position:absolute;left:60px;top:332px;width:600px;height:600px;display:flex;align-items:center;justify-content:center;gap:8px}
 .orbit i{position:absolute;border:2px solid ${accent};border-radius:50%;width:850px;height:370px}
 .press i{position:absolute;height:90px;background:${accent};width:900px;top:110px}
 .pulse i{width:22px;height:870px;background:${accent};border-radius:22px}
 h1{font-size:${Math.max(28, size)}px;line-height:1.1;letter-spacing:-.04em;position:absolute;inset:160px 64px;margin:0;display:flex;gap:.05em .23em;align-content:center;justify-content:center;flex-wrap:wrap;text-align:center;font-weight:800}
 span{max-width:100%;overflow-wrap:anywhere}span:last-child{color:${accent}}.press span:last-child{color:${fg}}
 .line{position:absolute;left:64px;right:64px;bottom:146px;height:4px;background:${accent};transform-origin:left}
 </style><script src="./gsap.min.js"></script></head><body>
 <main data-composition-id="titan" data-width="720" data-height="1280" data-start="0" data-duration="${duration}" data-fps="30" class="${preset}">
 <div class="shape">${"<i></i>".repeat(preset === "press" ? 2 : preset === "orbit" ? 7 : 18)}</div>
 <h1>${words.map((w) => "<span>" + w + "</span>").join("")}</h1><div class="line"></div>
 </main><script>
 const tl=gsap.timeline({paused:true}),d=${duration};
 tl.from(".line",{scaleX:0,duration:d,ease:"none"},0);
 tl.from("span",{y:64,opacity:0,duration:d*.19,stagger:{amount:d*.24},ease:"power3.out"},0);
 tl.to("h1",{scale:1.06,duration:d,ease:"sine.inOut"},0);
 if(document.querySelector(".orbit"))tl.fromTo("i",{rotation:i=>i*19,opacity:.09},{rotation:i=>i*19+90,opacity:.32,duration:d,ease:"sine.inOut"},0);
 if(document.querySelector(".press"))tl.fromTo("i",{rotation:-12,y:i=>i?550:-130,x:i=>i?960:-960},{x:0,duration:d*.42,ease:"power3.out"},0);
 if(document.querySelector(".pulse"))tl.fromTo("i",{opacity:.15,scaleY:.07},{scaleY:i=>.26+.73*Math.abs(Math.sin(i*2.41)),stagger:{amount:d*.24},duration:d*.36,ease:"sine.inOut",repeat:1,yoyo:true},0);
 window.__timelines={titan:tl};
 </script></body></html>`;
  return renderHtml(root, dir, html, signal);
}

export async function renderHtml(root, dir, html, signal) {
  signal?.throwIfAborted();
  await Promise.all([
    writeFile(path.join(dir, "index.html"), html),
    copyFile(
      path.join(root, "public/Manrope.ttf"),
      path.join(dir, "Manrope.ttf"),
    ),
    copyFile(
      path.join(root, "node_modules/gsap/dist/gsap.min.js"),
      path.join(dir, "gsap.min.js"),
    ),
  ]);
  const output = path.join(dir, "clip.mp4");
  const env = {
    ...process.env,
    HYPERFRAMES_NO_TELEMETRY: "1",
    ELECTRON_RUN_AS_NODE: "1",
  };
  if (process.env.TITAN_RENDER_BROWSER)
    env.HYPERFRAMES_BROWSER_PATH = process.env.TITAN_RENDER_BROWSER;
  await run(
    process.execPath,
    [
      path.join(root, "node_modules/hyperframes/bin/hyperframes.mjs"),
      "render",
      ".",
      "--fps",
      "30",
      "--workers",
      "1",
      "--output",
      output,
      "--json",
    ],
    {
      cwd: dir,
      env,
      signal,
      timeout: 180000,
      maxBuffer: 2097152,
      windowsHide: true,
    },
  );
  return output;
}
