import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { buildMediaPayload, detectMedia, hasFfmpeg, MAX_BYTES, splitVideo } from "../src/media.js";
import { handleUpsert } from "../src/message-handler.js";
import { FakeSocket, FakeWeb, silentLogger, waMessage } from "./fakes.js";

const BIZ = "0b6f6a0e-8a52-4a41-9c1f-1d2b3c4d5e6f";
const voice = waMessage({ message: { audioMessage: { ptt: true, mimetype: "audio/ogg; codecs=opus", fileLength: 9000, seconds: 4 } } });
const image = waMessage({ message: { imageMessage: { mimetype: "image/jpeg", caption: "price?", fileLength: 50_000 } } });
const video = waMessage({ message: { videoMessage: { mimetype: "video/mp4", caption: "dekho", fileLength: 900_000, seconds: 9, jpegThumbnail: new Uint8Array([1, 2, 3]) } } });

describe("detectMedia", () => {
  it("recognises voice notes, audio, images and videos", () => {
    expect(detectMedia(voice.message)).toMatchObject({ type: "voice", seconds: 4, bytes: 9000 });
    expect(detectMedia({ audioMessage: { ptt: false } })?.type).toBe("audio");
    expect(detectMedia(image.message)).toMatchObject({ type: "image", caption: "price?" });
    expect(detectMedia(video.message)).toMatchObject({ type: "video", seconds: 9, caption: "dekho" });
    expect(detectMedia({ ephemeralMessage: { message: { imageMessage: {} } } })?.type).toBe("image");
    expect(detectMedia({ conversation: "hi" })).toBeNull();
    expect(detectMedia({ stickerMessage: {} })).toBeNull();
  });
});

describe("buildMediaPayload", () => {
  const download = vi.fn(async () => Buffer.from("media-bytes"));

  it("sends voice notes as audio to transcribe (codec suffix removed)", async () => {
    const p = await buildMediaPayload(voice, detectMedia(voice.message)!, { download });
    expect(p).toEqual({ type: "voice", caption: undefined, attachments: [{ kind: "audio", mimeType: "audio/ogg", data: Buffer.from("media-bytes").toString("base64") }] });
  });

  it("sends images with their caption", async () => {
    const p = await buildMediaPayload(image, detectMedia(image.message)!, { download });
    expect(p).toMatchObject({ type: "image", caption: "price?", attachments: [{ kind: "image", mimeType: "image/jpeg" }] });
  });

  it("refuses files over the limit without downloading", async () => {
    const big = { ...detectMedia(video.message)!, bytes: MAX_BYTES.video + 1 };
    const dl = vi.fn();
    expect(await buildMediaPayload(video, big, { download: dl })).toEqual({ tooLarge: true });
    expect(dl).not.toHaveBeenCalled();
  });

  it("splits a video into frames + audio when ffmpeg is available", async () => {
    const p = await buildMediaPayload(video, detectMedia(video.message)!, {
      download,
      hasFfmpeg: async () => true,
      splitVideo: async () => ({ audio: Buffer.from("mp3"), frames: [Buffer.from("f1"), Buffer.from("f2")] }),
    });
    expect(p).toMatchObject({ type: "video", caption: "dekho" });
    if (!("tooLarge" in p)) expect(p.attachments.map((a) => a.kind)).toEqual(["image", "image", "audio"]);
  });

  it("falls back to the video thumbnail without ffmpeg", async () => {
    const p = await buildMediaPayload(video, detectMedia(video.message)!, { download, hasFfmpeg: async () => false });
    expect(p).toEqual({ type: "video", caption: "dekho", attachments: [{ kind: "image", mimeType: "image/jpeg", data: Buffer.from([1, 2, 3]).toString("base64") }] });
  });
});

describe("splitVideo (real ffmpeg)", async () => {
  const available = await hasFfmpeg();
  it.skipIf(!available)("extracts 3 frames and the soundtrack", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "jarvis-vt-"));
    const file = path.join(dir, "t.mp4");
    execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "testsrc=duration=6:size=320x240:rate=10", "-f", "lavfi", "-i", "sine=frequency=440:duration=6", "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", file], { stdio: "ignore" });
    const parts = await splitVideo(readFileSync(file), 6);
    expect(parts.frames).toHaveLength(3);
    expect(parts.frames[0].subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8])); // JPEG
    expect(parts.audio?.length).toBeGreaterThan(1000);
  });

  it.skipIf(!available)("handles a silent video", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "jarvis-vt-"));
    const file = path.join(dir, "s.mp4");
    execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "testsrc=duration=3:size=320x240:rate=10", "-c:v", "libx264", "-pix_fmt", "yuv420p", file], { stdio: "ignore" });
    const parts = await splitVideo(readFileSync(file), 3);
    expect(parts.audio).toBeNull();
    expect(parts.frames.length).toBeGreaterThan(0);
  });
});

describe("handler with media", () => {
  it("forwards a voice note to the web app and replies in text", async () => {
    const web = new FakeWeb({ reply: "Ji, 20kg bag Rs 2400 ka hai", status: "replied", notify: null });
    const sock = new FakeSocket();
    await handleUpsert(
      { type: "notify", messages: [voice] },
      { businessId: BIZ, sock, web, sentByBot: new Set(), logger: silentLogger, media: { download: async () => Buffer.from("ogg") } },
    );
    expect(web.incomingCalls[0]).toMatchObject({ text: "", media: { type: "voice", attachments: [{ kind: "audio" }] } });
    expect(sock.sent[0].text).toBe("Ji, 20kg bag Rs 2400 ka hai");
  });

  it("tells the customer when a file is too large", async () => {
    const web = new FakeWeb();
    const sock = new FakeSocket();
    const huge = waMessage({ message: { videoMessage: { fileLength: 500 * 1024 * 1024, seconds: 600 } } });
    await handleUpsert({ type: "notify", messages: [huge] }, { businessId: BIZ, sock, web, sentByBot: new Set(), logger: silentLogger, media: { download: async () => Buffer.alloc(0) } });
    expect(web.incomingCalls).toHaveLength(0);
    expect(sock.sent[0].text).toMatch(/too large/);
  });

  it("ignores media when no downloader is configured (a caption still goes through as text)", async () => {
    const web = new FakeWeb();
    const noCaption = waMessage({ message: { imageMessage: { mimetype: "image/jpeg" } } });
    await handleUpsert({ type: "notify", messages: [noCaption] }, { businessId: BIZ, sock: new FakeSocket(), web, sentByBot: new Set(), logger: silentLogger });
    expect(web.incomingCalls).toHaveLength(0);
  });
});
