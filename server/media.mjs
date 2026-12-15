import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

const exec = promisify(execFile);

export class InputError extends Error {}

let capabilities;
async function hasBinary(name) {
  try {
    await exec(name, ["-version"], {
      timeout: 3500,
      maxBuffer: 65536,
      windowsHide: true,
    });
    return true;
  } catch {
    return false;
  }
}

export function mediaCapabilities() {
  if (!capabilities || Date.now() > capabilities.expires) {
    capabilities = {
      expires: Date.now() + 30000,
      promise: Promise.all([hasBinary("ffmpeg"), hasBinary("ffprobe")]).then(
        ([ffmpeg, ffprobe]) => ({ ffmpeg, ffprobe }),
      ),
    };
  }
  return capabilities.promise;
}

export async function inspect(file, { signal } = {}) {
  const result = await exec(
    "ffprobe",
    [
      "-v",
      "error",
      "-protocol_whitelist",
      "file",
      "-format_whitelist",
      "jpeg_pipe,png_pipe,webp_pipe,mov,matroska,mp3,wav",
      "-show_entries",
      "format=format_name,duration:stream=codec_type,codec_name,width,height,duration:stream_disposition=attached_pic",
      "-of",
      "json",
      file,
    ],
    { timeout: 10000, maxBuffer: 256 * 1024, signal, windowsHide: true },
  );
  return JSON.parse(result.stdout);
}

const imageExtensions = {
  jpeg_pipe: "jpg",
  png_pipe: "png",
  webp_pipe: "webp",
};

export async function prepareAsset(file, data, { signal } = {}) {
  signal?.throwIfAborted();
  let info;
  try {
    info = await inspect(file.path, { signal });
  } catch {
    signal?.throwIfAborted();
    throw new InputError("Формат не поддерживается или файл повреждён.");
  }
  const id = randomUUID();
  const name = file.originalname.slice(0, 160);
  const format = info.format?.format_name;
  const imageExtension = imageExtensions[format];
  const video = info.streams?.find(
    (stream) =>
      stream.codec_type === "video" && !stream.disposition?.attached_pic,
  );
  const audio = info.streams?.find((stream) => stream.codec_type === "audio");
  if (imageExtension) {
    if (
      !video?.width ||
      !video.height ||
      video.width * video.height > 40_000_000
    ) {
      throw new InputError("Максимальный размер изображения — 40 Мп.");
    }
    const filename = `${id}.${imageExtension}`;
    signal?.throwIfAborted();
    await rename(file.path, path.join(data, "uploads", filename));
    return {
      id,
      name,
      url: `/files/uploads/${filename}`,
      kind: "image",
      duration: null,
    };
  }

  const kind = video ? "video" : "audio";
  const inputDuration = Number(
    (video || audio)?.duration || info.format?.duration,
  );
  if (
    (!video && !audio) ||
    !Number.isFinite(inputDuration) ||
    inputDuration < 1 ||
    inputDuration > 300
  ) {
    throw new InputError(
      video
        ? "Видео должно длиться от 1 до 300 секунд."
        : "Аудио должно длиться от 1 до 300 секунд.",
    );
  }
  if (video && (video.width > 4096 || video.height > 4096)) {
    throw new InputError(
      "Максимальная ширина или высота видео — 4096 пикселей.",
    );
  }
  const filename = `${id}.${video ? "mp4" : "m4a"}`;
  const temporary = path.join(data, "work", filename);
  const originals = path.join(data, "originals");
  await mkdir(originals, { recursive: true });
  try {
    await exec(
      "ffmpeg",
      [
        "-nostdin",
        "-v",
        "error",
        "-y",
        "-protocol_whitelist",
        "file",
        "-format_whitelist",
        "mov,matroska,mp3,wav",
        "-threads",
        "2",
        "-i",
        file.path,
        "-t",
        "300",
        ...(video
          ? [
              "-map",
              "0:V:0",
              "-map",
              "0:a:0?",
              "-vf",
              "scale=720:1280:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,fps=30",
              "-c:v",
              "libx264",
              "-pix_fmt",
              "yuv420p",
              "-preset",
              "veryfast",
            ]
          : ["-map", "0:a:0", "-vn"]),
        "-filter_threads",
        "2",
        "-threads",
        "2",
        "-c:a",
        "aac",
        "-ar",
        "48000",
        "-ac",
        "2",
        "-map_metadata",
        "-1",
        "-map_chapters",
        "-1",
        "-movflags",
        "+faststart",
        temporary,
      ],
      { timeout: 300000, maxBuffer: 64 * 1024, signal, windowsHide: true },
    );
    const output = await inspect(temporary, { signal });
    const stream = output.streams.find((item) => item.codec_type === kind);
    const duration = Math.min(
      300,
      Math.floor(Number(stream?.duration) * 30 + 0.001) / 30,
    );
    if (!Number.isFinite(duration) || duration < 1)
      throw new Error("Invalid duration");
    signal?.throwIfAborted();
    await rename(file.path, path.join(originals, id));
    try {
      await rename(temporary, path.join(data, "uploads", filename));
    } catch (error) {
      await rm(path.join(originals, id), { force: true });
      throw error;
    }
    return { id, name, url: `/files/uploads/${filename}`, kind, duration };
  } catch (error) {
    signal?.throwIfAborted();
    console.error("Media import:", error.name, error.code);
    throw new InputError(
      "Не удалось подготовить медиа. Проверьте, что файл воспроизводится.",
    );
  } finally {
    await rm(temporary, { force: true }).catch(() => {});
  }
}
