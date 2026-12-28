import { test } from "node:test";
import assert from "node:assert/strict";
import { name } from "../src/index.js";

test("package loads", () => {
  assert.equal(name, "scamcheck");
});
