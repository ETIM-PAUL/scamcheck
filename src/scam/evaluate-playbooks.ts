// Messages that are not among the examples, matched to scam steps with the real embedding model.
// Nothing is written to Pinecone. Run on scamcheck-core.
import { readFileSync } from "node:fs";
import { pinecone } from "../family/similar.js";
import { FITS, PLAYBOOKS } from "./playbook.js";

const tests: { text: string; playbook: string | null; step: number | null }[] = JSON.parse(readFileSync(process.argv[2] ?? "testset/playbooks.json", "utf8"));
const examples = PLAYBOOKS.flatMap((p) => p.steps.flatMap((s, step) => s.like.map((text) => ({ playbook: p.id, step, text }))));
const { embed } = pinecone("unused");
const known = await embed(examples.map((e) => e.text));
const asked = await embed(tests.map((t) => t.text));
// These vectors have length 1, so this is their cosine similarity.
const likeness = (a: number[], b: number[]) => a.reduce((sum, x, i) => sum + x * b[i]!, 0);

const count = { scams: 0, playbook: 0, step: 0, silent: 0, others: 0, quiet: 0 };
tests.forEach((t, i) => {
  const best = examples.map((e, n) => ({ ...e, score: likeness(asked[i]!, known[n]!) })).sort((a, b) => b.score - a.score)[0]!;
  const shown = best.score >= FITS;
  if (t.playbook === null) {
    count.others++;
    if (!shown) count.quiet++;
  } else {
    count.scams++;
    if (!shown) count.silent++;
    else if (best.playbook === t.playbook) count.playbook++, best.step === t.step && count.step++;
  }
  const right = t.playbook === null ? !shown : shown && best.playbook === t.playbook && best.step === t.step;
  console.log(`${right ? "ok     " : "MISTAKE"} ${best.score.toFixed(2)} ${best.playbook}:${best.step} wanted ${t.playbook}:${t.step} ${t.text.slice(0, 60)}`);
});
console.log(`At ${FITS}: right scam ${count.playbook}/${count.scams}, right step ${count.step}/${count.scams}, nothing said ${count.silent}/${count.scams}; ordinary messages left alone ${count.quiet}/${count.others}`);
