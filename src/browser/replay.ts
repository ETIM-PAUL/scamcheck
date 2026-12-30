// Turns the pictures taken during a visit into a short video of the trap.
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

export type Frame = { image: Buffer; ms: number };

const run = promisify(execFile);

// Null if it cannot be made. The still pictures are sent instead.
export async function makeReplay(frames: Frame[]): Promise<Buffer | null> {
  if (frames.length < 2) return null;
  const dir = await mkdtemp(join(tmpdir(), "replay-"));
  try {
    const list: string[] = [];
    for (const [i, frame] of frames.entries()) {
      await writeFile(join(dir, `${i}.png`), frame.image);
      list.push(`file '${i}.png'`, `duration ${frame.ms / 1000}`);
    }
    // The last picture is named twice, or its time is ignored.
    list.push(`file '${frames.length - 1}.png'`);
    await writeFile(join(dir, "list.txt"), list.join("\n"));
    // No encoder is named: builds differ, and each picks its own H.264 one for MP4.
    await run("ffmpeg", [
      "-loglevel", "error", "-f", "concat", "-i", join(dir, "list.txt"),
      "-vf", "scale=390:760,fps=10,format=yuv420p", "-movflags", "+faststart", join(dir, "out.mp4"),
    ], { timeout: 15_000 });
    return await readFile(join(dir, "out.mp4"));
  } catch (error) {
    console.error("no replay:", error instanceof Error ? error.message.split("\n")[0] : "unknown");
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
