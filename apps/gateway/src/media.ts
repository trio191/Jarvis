import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { WAMessage } from "baileys";
import type { IncomingMedia } from "./web-client.js";

const run = promisify(execFile);

export type MediaKind = IncomingMedia["type"];

export interface MediaInfo {
  type: MediaKind;
  mimeType: string;
  caption: string;
  bytes: number;
  seconds: number;
  thumbnail: Uint8Array | null;
}

/** Size limits before we even download (WhatsApp tells us the file size). */
export const MAX_BYTES: Record<MediaKind, number> = {
  voice: 16 * 1024 * 1024,
  audio: 16 * 1024 * 1024,
  image: 8 * 1024 * 1024,
  video: 40 * 1024 * 1024,
};

/** Which media a message carries, if any (stickers and documents are ignored). */
export function detectMedia(message: WAMessage["message"]): MediaInfo | null {
  if (!message) return null;
  const m =
    message.ephemeralMessage?.message ?? message.viewOnceMessage?.message ?? message.viewOnceMessageV2?.message ?? message;
  const n = (v: unknown) => Number(v ?? 0) || 0;
  if (m.audioMessage) {
    return {
      type: m.audioMessage.ptt ? "voice" : "audio",
      mimeType: m.audioMessage.mimetype ?? "audio/ogg; codecs=opus",
      caption: "",
      bytes: n(m.audioMessage.fileLength),
      seconds: n(m.audioMessage.seconds),
      thumbnail: null,
    };
  }
  if (m.imageMessage) {
    return {
      type: "image",
      mimeType: m.imageMessage.mimetype ?? "image/jpeg",
      caption: m.imageMessage.caption ?? "",
      bytes: n(m.imageMessage.fileLength),
      seconds: 0,
      thumbnail: m.imageMessage.jpegThumbnail ?? null,
    };
  }
  if (m.videoMessage) {
    return {
      type: "video",
      mimeType: m.videoMessage.mimetype ?? "video/mp4",
      caption: m.videoMessage.caption ?? "",
      bytes: n(m.videoMessage.fileLength),
      seconds: n(m.videoMessage.seconds),
      thumbnail: m.videoMessage.jpegThumbnail ?? null,
    };
  }
  return null;
}

// ---------- Video: split into an audio track and a few frames with ffmpeg ----------

let ffmpegAvailable: Promise<boolean> | undefined;
const ffmpegBin = () => process.env.FFMPEG_PATH || "ffmpeg";

export function hasFfmpeg(): Promise<boolean> {
  ffmpegAvailable ??= run(ffmpegBin(), ["-version"], { timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  return ffmpegAvailable;
}

export interface VideoParts {
  audio: Buffer | null;
  frames: Buffer[];
}

/** Extract a small mono MP3 of the soundtrack and up to 3 evenly spaced JPEG frames. */
export async function splitVideo(video: Buffer, seconds: number): Promise<VideoParts> {
  const dir = await mkdtemp(path.join(tmpdir(), "jarvis-video-"));
  try {
    const input = path.join(dir, "in.mp4");
    await writeFile(input, video);
    const audioOut = path.join(dir, "audio.mp3");
    const duration = Math.max(1, seconds || 3);
    const every = Math.max(1, duration / 3);

    const [audioResult] = await Promise.allSettled([
      run(ffmpegBin(), ["-y", "-i", input, "-vn", "-ac", "1", "-ar", "16000", "-b:a", "32k", audioOut], { timeout: 60_000 }),
      run(ffmpegBin(), ["-y", "-i", input, "-vf", `fps=1/${every.toFixed(2)},scale=768:-2`, "-frames:v", "3", "-q:v", "4", path.join(dir, "frame_%d.jpg")], {
        timeout: 60_000,
      }),
    ]);

    const frameFiles = (await readdir(dir)).filter((f) => f.startsWith("frame_")).sort();
    const frames = await Promise.all(frameFiles.map((f) => readFile(path.join(dir, f))));
    // A video without sound makes ffmpeg fail the audio step — that's fine.
    const audio = audioResult.status === "fulfilled" ? await readFile(audioOut).catch(() => null) : null;
    return { audio: audio && audio.length > 1000 ? audio : null, frames };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// ---------- Build the payload for the web app ----------

export interface MediaDeps {
  download: (msg: WAMessage) => Promise<Buffer>;
  splitVideo?: (video: Buffer, seconds: number) => Promise<VideoParts>;
  hasFfmpeg?: () => Promise<boolean>;
}

const b64 = (buf: Uint8Array) => Buffer.from(buf).toString("base64");

/** Download the media and shape it for the AI: audio to transcribe and/or images to describe. */
export async function buildMediaPayload(msg: WAMessage, info: MediaInfo, deps: MediaDeps): Promise<IncomingMedia | { tooLarge: true }> {
  if (info.bytes > MAX_BYTES[info.type]) return { tooLarge: true };
  const caption = info.caption || undefined;

  if (info.type === "voice" || info.type === "audio") {
    const data = await deps.download(msg);
    return { type: info.type, caption, attachments: [{ kind: "audio", mimeType: info.mimeType.split(";")[0], data: b64(data) }] };
  }

  if (info.type === "image") {
    const data = await deps.download(msg);
    return { type: "image", caption, attachments: [{ kind: "image", mimeType: info.mimeType, data: b64(data) }] };
  }

  // Video
  const canSplit = await (deps.hasFfmpeg ?? hasFfmpeg)();
  if (canSplit) {
    const parts = await (deps.splitVideo ?? splitVideo)(await deps.download(msg), info.seconds);
    const attachments: IncomingMedia["attachments"] = parts.frames.map((f) => ({ kind: "image" as const, mimeType: "image/jpeg", data: b64(f) }));
    if (parts.audio) attachments.push({ kind: "audio", mimeType: "audio/mpeg", data: b64(parts.audio) });
    if (attachments.length) return { type: "video", caption, attachments };
  }
  // No ffmpeg (or nothing extracted): fall back to WhatsApp's small preview image.
  if (info.thumbnail?.length) {
    return { type: "video", caption, attachments: [{ kind: "image", mimeType: "image/jpeg", data: b64(info.thumbnail) }] };
  }
  return { tooLarge: true };
}
