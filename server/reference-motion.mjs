import { renderHtml } from "./hyperframes.mjs";

// Local, brand-free HyperFrames components. The model supplies labels only.
// HyperFrames owns the paused GSAP playhead; even typing can seek backwards.
const escapeHtml = (text) => text
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;");
const segments = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const glyphs = (line) => Array.from(segments.segment(line), ({ segment }) =>
  '<span class="glyph">' + escapeHtml(segment) + "</span>"
).join("");
const caption = (text) => text ? escapeHtml(text) : "";
const chrome = '<div class="chrome"><i></i><i></i><i></i><span>ЛОКАЛЬНЫЙ ПРОСМОТР</span></div>';
const code = (line) =>
  '<div class="command"><b>›</b> ' + glyphs(line) + '<span class="caret" aria-hidden="true"></span></div>';

const baseCss = `
   @font-face{font-family:Manrope;src:url("./Manrope.ttf");font-weight:200 800}
   *{box-sizing:border-box}html,body{margin:0;height:100%;overflow:hidden}
   main{width:720px;height:1280px;overflow:hidden;position:relative;font-family:Manrope,Arial,sans-serif}
   .dust{position:absolute;inset:0;pointer-events:none;background:radial-gradient(currentColor .53px,transparent 1px) 0 0/4px 4px;opacity:.095}
   .rail{position:absolute;top:82px;left:69px;right:69px;height:4px;border-radius:5px;background:#80867c44}
   .rail s{display:block;height:100%;background:var(--accent);transform-origin:left;border-radius:5px}
   h1{position:absolute;top:189px;left:72px;right:72px;margin:0;font-size:65px;line-height:1.02;letter-spacing:-.064em;text-wrap:balance;max-height:150px;overflow:hidden}
   .window{position:absolute;left:74px;width:574px;overflow:hidden;border:1px solid #9aaf9f;border-radius:16px;transform-origin:center center}
   .chrome{height:36px;border-bottom:1px solid #9aaf9f55;display:flex;align-items:center;gap:7px;padding:0 14px;color:#b3c6bc;font-size:10px;font-weight:800;letter-spacing:.11em}
   .chrome i{width:7px;height:7px;border-radius:100%;background:#859f8c}
   .chrome i:first-child{background:var(--accent)}
   .chrome span{margin-left:auto}
   .command{padding:32px 23px;font:600 24px/1.35 ui-monospace,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#e3ede2}
   .command b{color:#afedc4}
   .glyph{display:none}
   .caret{display:inline-block;width:6px;height:.92em;vertical-align:-.10em;background:#bff0cd;margin-left:2px}
   .terminal-typing{color:#2b221a;background:radial-gradient(ellipse at 8% 8%,#efcbbb,transparent 54%),radial-gradient(ellipse at 95% 52%,#cbd9b3,transparent 56%),#f5e9d7}
   .terminal-typing h1{top:206px;font-size:73px;font-weight:800;transform:scaleX(.82);transform-origin:left top;text-transform:uppercase}
   .terminal-typing .window{top:468px;height:218px;background:#212622;box-shadow:0 18px 31px #2e39282a}
   .steps{position:absolute;left:75px;right:70px;top:722px;display:flex;flex-wrap:wrap;align-items:center;gap:12px}
   .step{padding:8px 13px;border-radius:99px;font-weight:800;font-size:20px;background:#d8e6c2;color:#29341f;line-height:1.15;border:1px solid #91a47791}
   .step:nth-child(even){background:#f1d8b4;color:#54362d;border-color:#bc8c6c6b}
   .step::before{content:"↳";padding-right:7px}
   .edit-timeline{color:#f6f6f3;background:radial-gradient(ellipse at 50% 49%,#29453688,transparent 54%),#17171c}
   .edit-timeline .window{top:379px;height:238px;background:#1a2220;box-shadow:7px 8px 0 var(--accent),0 18px 36px #080b0985}
   .edit-timeline .command{padding-top:27px}
   .tracks{position:absolute;left:83px;right:82px;top:687px;height:195px;display:grid;gap:12px;background:repeating-linear-gradient(90deg,transparent,transparent 53px,#a4dcca32 54px,#a4dcca32 56px)}
   .track-row{height:42px;position:relative}
   .timeline-bar{height:100%;position:relative;border-radius:6px;transform-origin:left;background:var(--accent);padding:8px 10px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:#1c2920;font-size:18px;font-weight:800}
   .timeline-bar.second{background:#eada8f}
   .playhead{position:absolute;bottom:0;top:-7px;left:0;width:3px;background:#f5fff6;box-shadow:0 0 13px #b5fade;opacity:0}
   .embed{width:960px;height:540px}
   .embed h1,.embed .rail{display:none}
   .embed .window{left:49px;width:859px}
   .embed .command{font-size:31px;padding:40px 29px}
   .embed.terminal-typing .window{top:56px;height:280px}
   .embed .steps{top:371px;left:54px;right:52px}
   .embed .step{font-size:24px;line-height:1.2}
   .embed.edit-timeline .window{top:34px;height:212px}
   .embed.edit-timeline .command{padding-top:33px}
   .embed .tracks{top:300px;left:59px;right:59px;height:188px}
   .embed .timeline-bar{font-size:21px}
`;

function terminal(labels) {
  return '<div class="window">' + chrome + code(labels[1] ?? "") +
    '</div><div class="steps">' + labels.slice(2, 5)
      .map((step) => '<span class="step">' + caption(step) + '</span>').join("") +
    '</div>';
}

function timeline(labels) {
  const rows = labels.slice(1, 4);
  const command = rows[0] ? "// " + rows[0] : "";
  return '<div class="window">' + chrome + code(command) +
    '</div><div class="tracks">' + Array.from({ length: 3 }, (_, index) =>
      '<div class="track-row"><div class="timeline-bar ' + (index % 2 ? "second" : "") +
      '" style="margin-left:' + (8 + index * 12) + '%;width:' + (72 - index * 8) + '%">' +
      caption(rows[index]) + '</div></div>'
    ).join("") + '<i class="playhead"></i></div>';
}

// Parameters were already schema-checked by motionHtml. No supplied value is
// interpolated as JavaScript; both variants have entirely fixed executables.
export function referenceMotionHtml(kind, labels, accent, duration, embedded = false) {
  const warm = kind === "terminal-typing";
  const markup = warm ? terminal(labels) : timeline(labels);
  const motion = warm ? `
    tl.fromTo(".window",{opacity:0.72,y:20,scale:.982},{opacity:1,y:0,scale:1,duration:sec(.12,.37),ease:"power3.out"},0);
    if(document.querySelector(".step")) {
      tl.from(".step",{opacity:0,x:-20,y:7,duration:sec(.11,.29),stagger:sec(.18,.72),ease:"back.out(1.18)"},q(d*.43));
    }
  ` : `
    tl.fromTo(".window",{y:35,opacity:0,scale:.95,rotation:-4},{y:0,opacity:1,scale:1,rotation:-1.55,duration:sec(.23,.52),ease:"power3.out"},0);
    const cue=q(d*.43), reveal=sec(.12,.34), spread=sec(.11,.28);
    tl.fromTo(".timeline-bar",{scaleX:0,opacity:0.25},{scaleX:1,opacity:1,duration:reveal,stagger:spread,ease:"power3.out"},cue);
    const lead=Math.min(q(d*.80),cue+reveal+2*spread);
    tl.set(".playhead",{opacity:1},lead);
    tl.fromTo(".playhead",{x:12},{x:${embedded ? 815 : 525},duration:Math.max(1/30,q(d-lead)),ease:"none",immediateRender:false},lead);
  `;
  return `<!doctype html><html><head><meta charset="utf-8"><style>${baseCss}</style>
 <script src="./gsap.min.js"></script></head><body>
 <main class="${kind}${embedded ? " embed" : ""}" data-composition-id="titan" data-start="0" data-duration="${duration}" data-width="${embedded ? 960 : 720}" data-height="${embedded ? 540 : 1280}" data-fps="30" style="--accent:${accent}">
 <div class="dust"></div><div class="rail"><s></s></div><h1>${caption(labels[0])}</h1>${markup}</main>
 <script>
 const tl=gsap.timeline({paused:true}),d=${duration},q=s=>Math.round(s*30)/30;
 const sec=(fraction,cap)=>Math.max(1/30,q(Math.min(cap,d*fraction)));
 tl.fromTo(".rail s",{scaleX:0},{scaleX:1,duration:d,ease:"none"},0);
 const chars=[...document.querySelectorAll(".glyph")],start=q(d*.14);
 const speed=sec(.43,1.25);
 for(let i=0;i<chars.length;i++)tl.set(chars[i],{display:"inline"},start+q(speed*(i+1)/chars.length));
 tl.set(".caret",{opacity:.38},Math.max(start+speed,q(d*.59)));
 ${motion}
 window.__timelines={titan:tl};
 </script></body></html>`;
}


const accents = { ink: "#8aefcc", paper: "#7bd3a3", cream: "#ab6240", acid: "#dced7a" };

export function renderReferenceGraphic(root, dir, { panel, palette, duration }, signal) {
  const kind = panel?.kind === "terminal"
    ? "terminal-typing"
    : panel?.kind === "timeline" ? "edit-timeline" : null;
  if (!kind || !Number.isFinite(duration) || duration < 1 || duration > 10 ||
      !Array.isArray(panel.items) || panel.items.length > 4 || panel.items.some(
        (item) => typeof item !== "string" || !item.trim() || item.length > 44
      )) {
    throw new TypeError("Invalid reference graphic request");
  }
  const accent = typeof palette === "string" && Object.hasOwn(accents, palette)
    ? accents[palette] : accents[kind === "terminal-typing" ? "cream" : "ink"];
  const labels = ["", ...panel.items];
  const html = referenceMotionHtml(kind, labels, accent, Math.round(duration * 30) / 30, true);
  return renderHtml(root, dir, html, signal);
}
