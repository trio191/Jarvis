import type { LLMClient } from "./llm";

/** Media forwarded by the gateway. Video arrives already split into an audio track and a few frames. */
export interface IncomingMedia {
  type: "voice" | "audio" | "image" | "video";
  caption?: string;
  attachments: { kind: "audio" | "image"; mimeType: string; data: string }[];
}

const LABEL: Record<IncomingMedia["type"], string> = {
  voice: "[Voice message]",
  audio: "[Audio]",
  image: "[Image]",
  video: "[Video]",
};

/**
 * Turn a voice note, audio, image or video into text the assistant can answer:
 * Whisper for speech, a vision model for pictures and video frames.
 */
export async function mediaToText(media: IncomingMedia, llm: LLMClient): Promise<string> {
  const audio = media.attachments.find((a) => a.kind === "audio");
  const images = media.attachments.filter((a) => a.kind === "image").map(({ mimeType, data }) => ({ mimeType, data }));
  const caption = media.caption?.trim() ?? "";

  let transcript = "";
  if (audio) {
    if (!llm.transcribeAudio) transcript = "(voice messages can't be understood right now)";
    else {
      try {
        transcript = (await llm.transcribeAudio(Buffer.from(audio.data, "base64"), audio.mimeType)) || "(no speech detected)";
      } catch (err) {
        console.error("[jarvis] transcription failed", err);
        transcript = "(couldn't understand the audio)";
      }
    }
  }

  let description = "";
  if (images.length) {
    if (!llm.describeImages) description = "(images can't be viewed right now)";
    else {
      try {
        description = (await llm.describeImages(images, caption)) || "(couldn't see the image clearly)";
      } catch (err) {
        console.error("[jarvis] image description failed", err);
        description = "(couldn't open the image)";
      }
    }
  }

  const parts = [LABEL[media.type]];
  if (media.type === "video") {
    if (description) parts.push(`What it shows: ${description}`);
    if (audio) parts.push(`What is said: ${transcript}`);
  } else if (transcript) parts.push(transcript);
  else if (description) parts.push(description);
  if (caption) parts.push(`Caption: ${caption}`);
  return parts.join("\n");
}
