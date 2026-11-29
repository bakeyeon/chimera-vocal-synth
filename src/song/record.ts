/**
 * A video of the head singing: the face screen's canvas copied each frame into a 9:16 frame (black
 * above and below, which the vector look already is) with the wordmark at the foot, and the voice
 * from the audio graph, through the browser's MediaRecorder. MP4 where the browser records it
 * (Safari, recent Chrome: what Instagram and TikTok take), else WebM. While a clip records, the
 * face screens leave out their measurements (`recording`), so what you see is what you get. A clip
 * can carry captions above the wordmark (Speak's: the words and their IPA), read every frame.
 */
import { label } from "../ui/render/vector.ts";
import { V } from "../ui/colors.ts";

const W = 720, H = 1280;
/** the band at the foot that holds the wordmark */
const FOOT = 150;
/** the band above it for captions, when a clip has them, and their type */
const CAPTION_BAND = 190, CAPTION_PX = 30, CAPTION_LINE = 40, CAPTION_LINES = 4;
/** IPA needs a font that has it (the vector wordmark's doesn't) */
const CAPTION_FONT = `${CAPTION_PX}px "Noto Sans", "Segoe UI", "Arial Unicode MS", system-ui, sans-serif`;

/** `text` wrapped to `max` px at the context's font, at word gaps (or anywhere, for a long word) */
function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= max || !line) line = next;
    else {
      out.push(line);
      line = word;
    }
    while (ctx.measureText(line).width > max && line.length > 1) {
      let cut = line.length - 1;
      while (cut > 1 && ctx.measureText(line.slice(0, cut)).width > max) cut--;
      out.push(line.slice(0, cut));
      line = line.slice(cut);
    }
  }
  if (line) out.push(line);
  return out;
}
const TYPES = ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];

function pickType(): string | null {
  if (typeof MediaRecorder === "undefined" || typeof HTMLCanvasElement === "undefined" || !("captureStream" in HTMLCanvasElement.prototype)) return null;
  return TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? null;
}

/**
 * A clip is recording: the face screens draw the head without readouts or measurements. Owned by
 * the clip that set it, so an earlier clip finishing late can't clear a newer one's.
 */
export const recording = {
  owner: null as Clip | null,
  get on(): boolean {
    return this.owner !== null;
  },
};

/** whether this browser can record a clip at all */
export const canRecord = (): boolean => pickType() !== null;

export class Clip {
  private frame = document.createElement("canvas");
  private rec!: MediaRecorder;
  private chunks: Blob[] = [];
  private raf = 0;
  private type: string;
  /** the frame's capture track: ours to stop (the audio track is the engine's, shared) */
  private video: MediaStreamTrack[] = [];
  /** settles once the recorder has stopped, however it stopped (stop(), cancel(), or a failure) */
  private ended!: Promise<void>;
  /** the recorder reported an error: what it holds isn't a whole clip */
  private failed = false;

  /**
   * Starts recording `source()`, read every frame (the face's canvas changes when 2D/3D is
   * toggled); throws (having let go of everything it took) if the browser can't.
   */
  constructor(source: () => HTMLCanvasElement | null, audio: MediaStream, caption?: () => string[]) {
    this.type = pickType()!;
    recording.owner = this;
    try {
      this.begin(source, audio, caption);
    } catch (e) {
      this.release();
      throw e;
    }
  }

  private begin(source: () => HTMLCanvasElement | null, audio: MediaStream, caption?: () => string[]): void {
    const foot = FOOT + (caption ? CAPTION_BAND : 0);
    this.frame.width = W;
    this.frame.height = H;
    const ctx = this.frame.getContext("2d")!;
    const draw = () => {
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, W, H);
      const src = source();
      const sw = src?.width ?? 0, sh = src?.height ?? 0;
      if (src && sw > 0 && sh > 0) {
        const k = Math.min(W / sw, (H - foot) / sh);
        ctx.drawImage(src, (W - sw * k) / 2, (H - foot - sh * k) / 2, sw * k, sh * k);
      }
      if (caption) {
        // each caption its colour (the words white, the IPA amber), wrapped, at most CAPTION_LINES
        ctx.font = CAPTION_FONT;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const lines = caption()
          .filter(Boolean)
          .flatMap((c, i) => wrap(ctx, c, W - 80).map((l) => ({ l, color: i === 0 ? V.white : V.amber })))
          .slice(0, CAPTION_LINES);
        const top = H - foot + (CAPTION_BAND - lines.length * CAPTION_LINE) / 2 + CAPTION_LINE / 2;
        lines.forEach(({ l, color }, i) => {
          ctx.fillStyle = color;
          ctx.fillText(l, W / 2, top + i * CAPTION_LINE);
        });
      }
      label(ctx, "CHIMERA", W / 2, H - FOOT / 2, { size: 30, color: V.blue, weight: "m", ls: 0.34, align: "center" });
      this.raf = requestAnimationFrame(draw);
    };
    draw();
    this.video = this.frame.captureStream(30).getVideoTracks();
    this.rec = new MediaRecorder(new MediaStream([...this.video, ...audio.getAudioTracks()]), { mimeType: this.type, videoBitsPerSecond: 5_000_000 });
    this.rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    // a recorder can also stop by itself (an encoder or resource failure): it lets go of the
    // capture and shows the measurements again then, not when the song ends
    this.rec.onerror = () => (this.failed = true);
    this.ended = new Promise((resolve) => {
      this.rec.onstop = () => {
        this.release();
        resolve();
      };
    });
    this.rec.start(500);
  }

  /** Finish: the clip as a file named `name` (the extension is added); rejects if the recorder failed. */
  async stop(name: string): Promise<File> {
    cancelAnimationFrame(this.raf);
    // the face screens show their measurements again now, not when the browser hands the file over
    if (recording.owner === this) recording.owner = null;
    if (this.rec.state !== "inactive") this.rec.stop();
    await this.ended;
    if (this.failed || !this.chunks.length) throw new Error("the recording failed");
    const type = this.type.split(";")[0];
    return new File(this.chunks, `${name}.${type === "video/mp4" ? "mp4" : "webm"}`, { type });
  }

  /** Throw it away. */
  cancel(): void {
    if (this.rec.state !== "inactive") this.rec.stop();
    this.release();
  }

  private release(): void {
    if (recording.owner === this) recording.owner = null;
    cancelAnimationFrame(this.raf);
    for (const t of this.video) t.stop();
  }
}
