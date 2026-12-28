import { readFileSync } from "node:fs";
import { explain } from "./explain.js";

const [input, symbol, decimals] = process.argv.slice(2);
if (!input) {
  console.error("usage: npm run wallet -- <calldata | request.json> [symbol decimals]");
  process.exit(2);
}
const text = input.endsWith(".json") ? readFileSync(input, "utf8") : input;
console.log(explain(text, { symbol, decimals: decimals ? Number(decimals) : undefined }));
