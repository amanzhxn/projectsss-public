import { z } from "zod";
import { renderHtml } from "./hyperframes.mjs";
import { referenceMotionHtml } from "./reference-motion.mjs";

export const designs = {
  network: "Сеть",
  chronology: "Хронология",
  duel: "Противопоставление",
  lens: "Объектив",
  ripple: "Импульс",
  cascade: "Каскад",
  spectrum: "Спектр",
  vortex: "Вихрь",
  scanner: "Радар",
  tiles: "Мозаика",
  "terminal-typing": "Терминал с печатью и шагами",
  "edit-timeline": "Монтажная лента с плейхедом",
};
export const graphicSchema = z
  .object({
    kind: z.enum(Object.keys(designs)),
    labels: z.array(z.string().trim().min(1).max(26)).max(4),
    accent: z.string().regex(/^#[0-9a-f]{6}$/i),
  })
  .strict();

const repeat = (n, draw) =>
  Array.from({ length: n }, (_, i) => draw(i)).join("");
const escapeText = (text) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const point = (i, n, r) => [
  360 + Math.cos((2 * Math.PI * i) / n) * r,
  690 + Math.sin((2 * Math.PI * i) / n) * r,
];
const label = (text, x, y, width, size = 42) =>
  text
    ? `<b class="label" style="left:${x - width / 2}px;top:${y}px;width:${width}px;font-size:${Math.min(size, Math.floor((width / Math.max(1, text.length)) * 1.35))}px">${escapeText(text)}</b>`
    : "";
const svg = (content) =>
  `<svg width="720" height="1280" viewBox="0 0 720 1280" fill="none">${content}</svg>`;
const node = (x, y, r) =>
  `<circle class="dot" cx="${x}" cy="${y}" r="${r}" fill="var(--a)"/>`;
const mark = (x, y, d) =>
  `<path class="stroke" d="M${x} ${y} ${d}" stroke="var(--a)" stroke-width="4" pathLength="1"/>`;

// Only local geometry and fixed timelines are executable. Model strings enter text nodes.
function artwork(kind, labels) {
  const legend = () =>
    (labels.length ? '<div class="shade"></div>' : "") +
    label(labels[0], 360, 645, 490, 65) +
    label(labels[1], 360, 732, 486, 39) +
    label(labels[2], 360, 416, 530, 38) +
    label(labels[3], 360, 992, 530, 38);
  switch (kind) {
    case "spectrum":
      return [
        svg(
          repeat(
            32,
            (i) =>
              `<rect class="meter" x="${44 + i * 20}" y="448" width="13" height="490" rx="6" fill="var(--a)" opacity="${0.25 + 0.5 * Math.abs(Math.sin(i * 0.65))}"/>`,
          ),
        ) + legend(),
        'tl.fromTo(".meter",{scaleY:.025,transformOrigin:"center"},{scaleY:i=>.22+.78*Math.abs(Math.sin(1.27*i)),duration:beat*.48,stagger:{amount:beat*.38},ease:"power2.inOut",yoyo:true,repeat:cycles*2-1},0)',
      ];
    case "vortex":
      return [
        svg(
          `<g class="spiral">${repeat(28, (i) => `<path d="M359 552 Q${370 + i * 3} 370 620 332" stroke="var(--a)" transform="rotate(${(i * 360) / 28} 360 690)" stroke-width="${i % 3 ? 3 : 9}" opacity="${i % 3 ? 0.52 : 0.97}" pathLength="1" stroke-dasharray="1" class="stroke"/>`)}</g>`,
        ) + legend(),
        'tl.fromTo(".spiral",{svgOrigin:"360 690",scale:1.6,rotation:-45},{scale:1,rotation:150,duration:d,ease:"power2.out"},0)',
      ];
    case "scanner":
      return [
        svg(
          repeat(
            4,
            (i) =>
              `<circle cx="360" cy="690" r="${(i + 1) * 75}" stroke="var(--a)" stroke-opacity=".44" stroke-width="2"/>`,
          ) +
            mark(60, 690, "h600") +
            mark(360, 390, "v600") +
            '<path class="sweep" d="M360 690 L360 390 A300 300 0 0 1 592 500 Z" fill="var(--a)" opacity=".38"/>' +
            repeat(7, (i) => node(...point(i, 7, 180 + i * 14), 9)),
        ) + legend(),
        'tl.to(".sweep",{rotation:360*cycles,svgOrigin:"360 690",duration:d,ease:"none"},0).from(".dot",{scale:0,transformOrigin:"center",duration:.25,stagger:{amount:d*.6},ease:"back.out(2)"},0)',
      ];
    case "tiles":
      return [
        svg(
          repeat(
            49,
            (i) =>
              `<rect class="tile" x="${71 + (i % 7) * 84}" y="${400 + Math.floor(i / 7) * 84}" width="75" height="75" rx="13" fill="var(--a)" fill-opacity="${0.07 + 0.56 * Math.abs(Math.sin(i * 1.54))}" stroke="var(--a)" stroke-opacity=".35"/>`,
          ),
        ) + legend(),
        'tl.from(".tile",{scale:.05,rotation:90,transformOrigin:"center",opacity:0,duration:d*.2,stagger:{grid:[7,7],from:"center",amount:d*.28},ease:"back.out(1.5)"},0).to(".tile",{scale:.55,transformOrigin:"center",duration:d*.12,stagger:{amount:d*.23},repeat:1,yoyo:true},d*.51)',
      ];
    case "network": {
      const spokes = repeat(18, (i) => {
        const [x, y] = point(i, 18, i % 3 === 0 ? 195 : 265);
        const [u, v] = point(i + 1, 18, (i + 1) % 3 === 0 ? 195 : 265);
        return (
          mark(360, 690, "L" + x + " " + y + " L" + u + " " + v) +
          node(x, y, i % 3 === 0 ? 17 : 8)
        );
      });
      return [
        svg(
          `<g class="hub">${spokes}</g><circle cx="360" cy="690" r="112" fill="#121c2a" stroke="var(--a)" stroke-width="4"/>`,
        ) +
          label(labels[0], 360, 690, 195, 52) +
          label(labels[1], 360, 1010, 550) +
          label(labels[2], 360, 373, 550) +
          label(labels[3], 360, 1100, 550),
        'tl.to(".hub",{rotation:28,svgOrigin:"360 690",duration:d,ease:"sine.inOut"},0)',
      ];
    }
    case "chronology": {
      const count = labels.length || 4;
      const y = (i) => 480 + (i * 520) / Math.max(1, count - 1);
      return [
        svg(
          mark(132, 403, "V1080") +
            repeat(count, (i) => node(132, y(i), 15) + mark(158, y(i), "h46")),
        ) + repeat(count, (i) => label(labels[i], 404, y(i), 390, 57)),
        'tl.from(".dot",{scale:0,transformOrigin:"center",stagger:{amount:d*.44},duration:d*.2,ease:"back.out(2)"},0)',
      ];
    }
    case "duel":
      return [
        `<div class="half cold"></div><div class="half hot"></div><div class="slash">×</div>` +
          label(labels[0], 340, 530, 510, 70) +
          label(labels[1], 385, 862, 510, 70) +
          label(labels[2], 340, 606, 480, 32) +
          label(labels[3], 385, 938, 480, 32),
        'tl.from(".cold",{x:-760,duration:d*.3,ease:"power4.out"},0).from(".hot",{x:760,duration:d*.3,ease:"power4.out"},d*.09).from(".slash",{scale:0,rotation:135,duration:d*.18,ease:"back.out(2)"},d*.24)',
      ];
    case "lens":
      return [
        svg(
          `<g class="iris">${repeat(12, (i) => `<path transform="rotate(${30 * i} 360 690)" d="M360 385 A305 305 0 0 1 512 426 L344 558 L270 555Z" stroke="var(--a)" fill="var(--a)" fill-opacity="${0.09 + i * 0.055}"/>`)}</g><circle cx="360" cy="690" r="122" stroke="var(--a)" stroke-width="2"/>`,
        ) +
          label(labels[0], 360, 690, 220, 57) +
          label(labels[1], 360, 1053, 540) +
          label(labels[2], 360, 350, 540) +
          label(labels[3], 360, 1120, 540),
        'tl.fromTo(".iris",{scale:1.9,rotation:-94,svgOrigin:"360 690"},{scale:1,rotation:0,duration:d*.52,ease:"power3.out"},0).to(".iris",{rotation:39,duration:d*.48,ease:"sine.inOut"},d*.52)',
      ];
    case "ripple":
      return [
        svg(
          repeat(
            10,
            (i) =>
              `<circle class="ring" cx="360" cy="690" r="${140 + i * 38}" stroke="var(--a)" stroke-width="${i % 3 ? 2 : 7}" opacity="${1 - i * 0.09}"/>`,
          ),
        ) +
          label(labels[0], 360, 690, 247, 64) +
          label(labels[1], 360, 420, 521, 45) +
          label(labels[2], 360, 950, 521, 45) +
          label(labels[3], 360, 1050, 520),
        'tl.from(".ring",{svgOrigin:"360 690",scale:.05,opacity:0,stagger:{amount:d*.4},duration:d*.58,ease:"expo.out"},0)',
      ];
    case "cascade": {
      const n = labels.length || 4;
      return [
        repeat(
          n,
          (i) =>
            `<div class="slab" style="top:${640 + (i - (n - 1) / 2) * 145}px;left:${57 + i * 24}px;transform:rotate(${i % 2 ? -3 : 2}deg)"><i>0${i + 1}</i>${label(labels[i], 292, 60, 358, 46)}</div>`,
        ),
        'tl.from(".slab",{x:i=>i%2?680:-680,rotation:i=>i%2?14:-14,stagger:{amount:d*.32},duration:d*.31,ease:"expo.out"},0)',
      ];
    }
  }
}

export function motionHtml(config, duration) {
  const { kind, labels, accent } = graphicSchema.parse(config);
  const frames = Math.round(z.number().min(1).max(10).parse(duration) * 30);
  const d = frames / 30;
  if (kind === "terminal-typing" || kind === "edit-timeline")
    return referenceMotionHtml(kind, labels, accent, d);
  const [art, animation] = artwork(kind, labels);
  return `<!doctype html><html><head><meta charset="utf-8"><style>
 @font-face{font-family:Manrope;src:url('./Manrope.ttf');font-weight:200 800}
 *{box-sizing:border-box}body{margin:0;font:800 34px Manrope,sans-serif;background:#0b0d14;color:white}
 main{position:relative;width:720px;height:1280px;overflow:hidden;--a:${accent};background:radial-gradient(ellipse at 55% 56%,${accent}33,transparent 59%),#090d16}
 .grid{position:absolute;inset:0;background-image:linear-gradient(#ffffff09 1px,transparent 1px),linear-gradient(90deg,#ffffff09 1px,transparent 1px);background-size:54px 54px;mask-image:linear-gradient(transparent 12%,black 53%,transparent)}
 svg{position:absolute;inset:0}.stroke{stroke-dasharray:1;opacity:.61}.dot{filter:drop-shadow(0 0 10px var(--a))}
 b{position:absolute;text-align:center;line-height:1.1;letter-spacing:-.02em;transform:translateY(-50%);overflow-wrap:anywhere;text-shadow:0 2px 12px #0009}
 .half{position:absolute;left:-90px;width:900px;height:308px;transform:rotate(-8deg);border:3px solid var(--a)}
 .cold{top:377px;background:#192334}.hot{top:709px;background:linear-gradient(125deg,${accent}99,#131822)}
 .slash{position:absolute;left:301px;top:638px;width:118px;height:118px;font-size:80px;line-height:108px;text-align:center;border-radius:100%;background:#0b0d15;color:var(--a);border:3px solid var(--a)}
 .slab{position:absolute;width:528px;height:124px;background:#181e2d;border:2px solid var(--a);border-radius:22px;box-shadow:12px 12px 0 ${accent}55}
 i{font-size:34px;font-style:normal;color:var(--a);position:absolute;left:28px;top:38px}
 .burst{position:absolute;left:359px;top:689px;height:4px;width:54px;border-radius:6px;background:var(--a);transform-origin:left;opacity:0}
 .track{position:absolute;top:1150px;left:72px;right:72px;height:5px;background:#ffffff16;border-radius:6px;overflow:hidden}
 .track div{height:100%;background:var(--a);transform-origin:left}
 .stage{position:absolute;inset:0;transform-origin:360px 690px}
 .shade{position:absolute;inset:0;background:radial-gradient(ellipse 315px 120px at 50% 54%,#060914ed,transparent)}
 </style><script src="./gsap.min.js"></script></head><body>
 <main data-composition-id="titan" data-start="0" data-duration="${d}" data-width="720" data-height="1280" data-fps="30"><div class="grid"></div><div class="stage">${art}</div>${repeat(20, () => '<div class="burst"></div>')}<div class="track"><div></div></div></main>
 <script>const tl=gsap.timeline({paused:true}),d=${d},cycles=Math.max(1,Math.round(d/1.35)),beat=d/cycles;
 tl.from(".track div",{scaleX:0,duration:d,ease:"none"},0);
 tl.from(".stage",{scale:.88,y:40,duration:Math.min(.43,d*.32),ease:"back.out(1.45)"},0);
 for(let j=0;j<cycles;j++){
   const hit=beat*(j+.38);
   const tween=Math.min(.38,beat*.43);
   const angle=i=>(i*18+j*13)*Math.PI/180;
   tl.fromTo(".burst",{x:i=>Math.cos(angle(i))*166,y:i=>Math.sin(angle(i))*166,rotation:i=>i*18+j*13,opacity:.88,scaleX:.5},
     {x:i=>Math.cos(angle(i))*(i%2?390:310),y:i=>Math.sin(angle(i))*(i%2?390:310),scaleX:.04,opacity:0,duration:tween,ease:"power2.out",immediateRender:false},hit);
   tl.to(".stage",{scale:1.036,duration:tween*.32,repeat:1,yoyo:true,ease:"sine.inOut"},hit);
 }

 tl.from(".grid",{opacity:0,duration:d*.4},0);
 if(document.querySelector(".stroke"))tl.from(".stroke",{strokeDashoffset:1,stagger:{amount:d*.3},duration:d*.32,ease:"power2.out"},0);
 ${animation};
 if(document.querySelector(".label"))tl.from(".label",{opacity:0,x:-27,duration:d*.16,stagger:{amount:d*.25},ease:"power3.out"},d*.22);
 window.__timelines={titan:tl};</script></body></html>`;
}

export const renderGraphic = (root, dir, graphic, duration, signal) =>
  renderHtml(root, dir, motionHtml(graphic, duration), signal);
