import { randomUUID } from "node:crypto";
import { writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { inspect, prepareAsset } from "./media.mjs";

const agent = "TitanVideoStudio/1.0 (https://github.com/amanzhxn/projectsss)";
const maxBytes = 8 * 1024 * 1024;
async function read(response, limit) {
  if (!response.ok || Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw Error("HTTP " + response.status);
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > limit) throw Error("Response too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const clean = (value) =>
  String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 220);
function candidate(page, query) {
  const info = page.imageinfo?.[0];
  if (!info || !["image/jpeg", "image/png", "image/webp"].includes(info.mime))
    return;
  const meta = info.extmetadata;
  const license = clean(meta?.LicenseShortName?.value);
  const author = clean(meta?.Artist?.value);
  const pd = /^(public domain|cc0(?: 1.0)?)$/i.test(license);
  if (!pd && (!/^CC BY(?:-SA)? [1-4]\.[05]$/i.test(license) || !author)) return;
  const title = clean(page.title).replace(/^File:/i, "");
  if (!title || !Number.isSafeInteger(page.pageid)) return;
  let url;
  try {
    url = new URL(info.thumburl || info.url);
  } catch {
    return;
  }
  if (
    url.origin !== "https://upload.wikimedia.org" ||
    url.username ||
    url.password ||
    !url.pathname.startsWith("/wikipedia/commons/")
  )
    return;
  const width = info.thumbwidth ?? info.width,
    height = info.thumbheight ?? info.height;
  if (
    !width ||
    !height ||
    Math.min(width, height) < 320 ||
    Math.max(width, height) / Math.min(width, height) > 3.2
  )
    return;
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 2);
  const matches = words.filter((w) => title.toLowerCase().includes(w)).length;
  const score =
    matches * 3 + Math.min(1, height / width) - Number(page.index ?? 10) * 0.24;
  const source = "https://commons.wikimedia.org/?curid=" + page.pageid;
  const licenseLink = String(meta?.LicenseUrl?.value ?? "").replace(
    /^(?:http:)?\/\//,
    "https://",
  );
  if (
    !pd &&
    !/^https:\/\/creativecommons\.org\/licenses\/(by|by-sa)\/[1-4]\.[05]\//.test(
      licenseLink,
    )
  )
    return;
  const credit = [title, author, license, pd ? "" : licenseLink, source]
    .filter(Boolean)
    .join(" · ");
  return { url: url.href, score, source, credit, title };
}

async function search(query, signal) {
  const url = new URL("https://commons.wikimedia.org/w/api.php");
  url.search = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    generator: "search",
    gsrnamespace: "6",
    gsrsearch: query + " filetype:bitmap",
    gsrlimit: "10",
    prop: "imageinfo",
    iiprop: "url|mime|size|extmetadata",
    iiurlwidth: "960",
    iiextmetadatafilter: "Artist|LicenseShortName|LicenseUrl",
  });
  const response = await fetch(url, {
    redirect: "error",
    headers: { "User-Agent": agent },
    signal,
  });
  const result = JSON.parse(
    (await read(response, 2 * 1024 * 1024)).toString("utf8"),
  );
  if (result.error) throw Error("Wikimedia search unavailable");
  return (result.query?.pages ?? [])
    .map((p) => candidate(p, query))
    .filter(Boolean)
    .sort((a, b) => b.score - a.score);
}

async function download(data, item, signal) {
  const response = await fetch(item.url, {
    headers: { "User-Agent": agent },
    signal,
    redirect: "error",
  });
  const type = response.headers.get("content-type")?.split(";")[0];
  if (!["image/jpeg", "image/png", "image/webp"].includes(type)) {
    await response.body?.cancel();
    throw Error("Unsupported image");
  }
  const bytes = await read(response, maxBytes);
  const temp = path.join(data, "work", "web-" + randomUUID());
  try {
    await writeFile(temp, bytes, { flag: "wx" });
    const info = await inspect(temp);
    if (
      !["jpeg_pipe", "png_pipe", "webp_pipe"].includes(info.format?.format_name)
    )
      throw Error("Not a photo");
    const asset = await prepareAsset(
      { path: temp, originalname: "Commons · " + item.title },
      data,
      { signal },
    );
    return { ...asset, credit: item.credit };
  } finally {
    await rm(temp, { force: true }).catch(() => {});
  }
}

export function photoQueries(query) {
  const variants = [query];
  const core = query
    .replace(/\b(?:19|20)\d{2}\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const short = core
    .replace(
      /(?:^|\s)(?:camera|portrait|photograph|photo|closeup|landscape|портрет|фото|камера)$/iu,
      "",
    )
    .trim();
  for (const term of [core, short]) {
    if (term.split(" ").length >= 2 && !variants.includes(term))
      variants.push(term);
  }
  return variants;
}

export async function findPhotos({
  plan,
  current,
  body,
  data,
  created,
  report,
  signal,
  enabled,
}) {
  const photos = [];
  if (!body || !enabled) return photos;
  const used = new Set();
  let offline = false;
  const budget = AbortSignal.any([signal, AbortSignal.timeout(60000)]);
  for (const [i, spec] of (current ? plan.edits : plan.scenes).entries()) {
    const index = current ? spec.scene - 1 : i,
      scene = body.scenes[index];
    const query = spec.imageQuery?.trim().replace(/\s+/g, " ");
    if (!query || !scene || scene.image || scene.video || spec.graphic)
      continue;

    const result = { index, query };
    photos.push(result);
    if (photos.length > 6) {
      result.warning = "Лимит поиска фото на один план";
      continue;
    }
    if (!/^[\p{L}\p{N} ,.’'()–-]{2,96}$/u.test(query) || /\d{7,}/.test(query)) {
      result.warning = "Пропущен запрос с адресом или недопустимыми символами";
      continue;
    }
    if (offline || budget.aborted) {
      result.warning = "Поиск недоступен";
      continue;
    }
    signal.throwIfAborted();
    report("Ищу фото · " + query + " · сцена " + (index + 1));
    try {
      for (const term of photoQueries(query)) {
        signal.throwIfAborted();
        if (budget.aborted) break;
        if (term !== query)
          report("Уточняю поиск · " + term + " · сцена " + (index + 1));
        const items = await search(
          term,
          AbortSignal.any([budget, AbortSignal.timeout(10000)]),
        );
        for (const item of items
          .filter((item) => !used.has(item.source))
          .slice(0, 4)) {
          signal.throwIfAborted();
          if (budget.aborted) break;
          try {
            const asset = await download(
              data,
              item,
              AbortSignal.any([budget, AbortSignal.timeout(8000)]),
            );
            created.push(asset);
            scene.image = asset.url;
            used.add(item.source);
            result.credit = asset.credit;
            result.url = asset.url;
            if (term !== query) result.broadened = term;
            report("Фото добавлено · " + item.title);
            break;
          } catch {
            signal.throwIfAborted();
          }
        }
        if (result.url) break;
      }
      if (!result.url)
        result.warning = "Не удалось подобрать и загрузить подходящий снимок";
    } catch {
      signal.throwIfAborted();
      offline = true;
      result.warning = "Нет доступа к Wikimedia Commons";
    }
  }
  return photos;
}
