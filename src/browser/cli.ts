import { writeFileSync } from "node:fs";
import { visit } from "./visit.js";

const [url, file] = process.argv.slice(2);
if (!url) {
  console.error("usage: npm run visit -- <url> [screenshot.png]");
  process.exit(2);
}
const { shots, ...result } = await visit(url);
// file.png becomes file-1.png, file-2.png and so on.
if (file) shots.forEach((shot, i) => writeFileSync(file.replace(/(\.png)?$/, `-${i + 1}.png`), shot.image));
console.log(JSON.stringify({ ...result, captions: shots.map((s) => s.caption) }, null, 2));
