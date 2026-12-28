import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { Case, Risk } from "../src/schema.js";

const cases = readdirSync("samples").map((file) => Case.parse(JSON.parse(readFileSync(`samples/${file}`, "utf8"))));

test("5 samples cover all four results", () => {
  assert.equal(cases.length, 5);
  assert.deepEqual(new Set(cases.map((c) => c.verdict?.risk)), new Set(Risk.options));
});

test("every reason points at evidence in its case", () => {
  for (const c of cases) {
    const ids = new Set(c.evidence.map((e) => e.id));
    for (const reason of c.verdict?.reasons ?? []) {
      for (const id of reason.evidenceIds) assert.ok(ids.has(id), `${c.id} is missing ${id}`);
    }
  }
});
