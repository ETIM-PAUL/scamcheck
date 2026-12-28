import { defang, type Entry } from "./entry.js";

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const STYLE = `
body{margin:0;font-family:"Comic Sans MS","Chalkboard SE",cursive;color:#fff;background:#0b5d1e radial-gradient(#fff 2px,transparent 3px) 0 0/48px 48px;animation:snow 6s linear infinite}
@keyframes snow{to{background-position:48px 480px}}
.cane{height:18px;background:repeating-linear-gradient(45deg,#c8102e 0 18px,#fff 18px 36px)}
.lights{font-size:26px;letter-spacing:10px;text-align:center;overflow:hidden;white-space:nowrap;animation:blink 1s steps(2) infinite}
@keyframes blink{50%{filter:hue-rotate(120deg) brightness(1.5)}}
main{max-width:640px;margin:0 auto;padding:0 16px 40px}
h1{text-align:center;font-size:2.4rem;color:#ffd700;text-shadow:3px 3px 0 #c8102e}
article{background:#c8102e;border:6px dashed #ffd700;border-radius:18px;padding:16px;margin:24px 0}
h2{margin:0;word-break:break-all}
img{max-width:100%;border:4px solid #fff;border-radius:8px}
a{color:#ffd700}
p.note{background:#063;padding:12px;border-radius:10px}
@media (prefers-reduced-motion:reduce){body,.lights{animation:none}}
`;

export function naughtyPage(entries: Entry[], bot: string): string {
  const cards = entries.map((e) => `
<article>
<h2>🎅 ${escape(defang(e.domain))}</h2>
<p><strong>Suspected</strong> scam website. Listed ${escape(e.approvedAt.slice(0, 10))}, first reported ${escape(e.firstSeen.slice(0, 10))}.</p>
<ul>${e.signs.map((s) => `<li>${escape(s)}</li>`).join("")}</ul>
${e.image ? `<img src="/naughty/img/${escape(e.id)}.png" alt="What the website showed when it was checked">` : ""}
<p><a href="https://t.me/${escape(bot)}?start=dispute_${escape(e.id)}">Think this is wrong? Dispute it</a></p>
</article>`);
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>The Naughty List</title><style>${STYLE}</style></head>
<body>
<div class="cane"></div><div class="lights">🔴🟢🟡🔵🔴🟢🟡🔵🔴🟢🟡🔵🔴🟢</div>
<main>
<h1>🎄 The Naughty List 🎄</h1>
<p class="note">Websites ScamCheck suspects of scamming people. A person approved each one. "Suspected" is not proof. Do not visit them, pay them or sign in.</p>
${cards.join("") || "<p>Nobody is on the list yet. Santa is still checking it twice. 🎁</p>"}
</main>
<div class="cane"></div>
</body>
</html>`;
}
