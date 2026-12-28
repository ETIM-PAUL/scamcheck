import { writeFileSync } from "node:fs";
import { visit } from "./visit.js";

const [url, file] = process.argv.slice(2);
if (!url) {
  console.error("usage: npm run visit -- <url> [screenshot.png]");
  process.exit(2);
}
const { screenshot, ...result } = await visit(url);
if (file && screenshot) writeFileSync(file, screenshot);
console.log(JSON.stringify(result, null, 2));
