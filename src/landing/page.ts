// The public front page. It uses no scripts, outside fonts or trackers.
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const STYLE = `
:root{color-scheme:light;--cheese:#ffcf33;--ink:#1d1611;--red:#d92b21;--wood:#c88a4a;--paper:#fff}
*{box-sizing:border-box;min-width:0}
html{scroll-behavior:smooth;scroll-padding-top:24px}
body{margin:0;background:var(--cheese);color:var(--ink);font:17px/1.55 "Avenir Next","Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;overflow-x:clip}
.band{padding:clamp(44px,6vw,88px) max(5vw,20px)}
.in{max-width:1200px;margin:0 auto}
h1,h2,h3{line-height:1.08;margin:0;font-weight:800;letter-spacing:-.02em;text-wrap:balance}
h1{font-size:clamp(38px,5.2vw,64px)}
h2{font-size:clamp(30px,3.6vw,46px)}
h3{font-size:21px;letter-spacing:-.01em}
p{margin:0;max-width:62ch}
a{color:inherit}
a:focus-visible{outline:3px solid var(--red);outline-offset:3px}
nav{display:flex;flex-wrap:wrap;align-items:center;gap:4px 26px;padding:16px max(5vw,20px)}
nav b{font-size:22px;letter-spacing:-.02em;margin-right:auto}
nav a{display:inline-flex;align-items:center;min-height:44px;text-decoration:none;font-weight:600}
nav a:hover{text-decoration:underline}
.go{display:inline-flex;align-items:center;min-height:56px;padding:0 28px;border-radius:14px;background:var(--ink);color:#fff;font-weight:700;font-size:18px;text-decoration:none}
.go:hover{background:#000}
.hero{padding:clamp(8px,2vw,24px) max(5vw,20px) 0;overflow:hidden}
.hero .in{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.05fr);gap:24px 48px;align-items:center}
.hero p{font-size:20px;margin:22px 0 30px}
.hero .in>div{padding-bottom:36px}
.hero small{display:block;margin-top:16px;font-size:15px}
.hero svg{display:block;width:100%;height:auto;margin-bottom:-60px}
.white{background:var(--paper)}
.dark{background:var(--ink);color:#fff}
.red{background:var(--red);color:#fff}
.two{display:grid;grid-template-columns:minmax(0,.85fr) minmax(0,1fr);gap:36px 72px;align-items:center}
.two>div>p{margin-top:18px}
.chat{background:#dbe7ee;border-radius:24px;padding:22px;display:grid;gap:12px;font-size:16px;line-height:1.45}
.chat div{background:#fff;border-radius:16px 16px 16px 4px;padding:14px 16px;max-width:92%}
.chat .me{justify-self:end;background:#d6f5c6;border-radius:16px 16px 4px 16px}
.chat p+p{margin-top:10px}
.cap{font-size:14px;margin-top:12px}
ol{list-style:none;margin:40px 0 0;padding:0;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:0}
ol li{border-top:6px solid var(--ink);padding:30px 24px 0 0;position:relative}
ol li::before{content:"";position:absolute;top:-15px;left:0;width:24px;height:24px;border-radius:50%;background:var(--red);border:5px solid #fff;outline:3px solid var(--ink)}
ol p{margin-top:8px;font-size:16px}
.send{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:18px;margin-top:36px}
.send div{background:#fff;border-radius:20px;padding:22px;display:grid;align-content:space-between;gap:26px}
.send q{quotes:none;font-size:16px}
.cmds{display:flex;flex-wrap:wrap;gap:12px;margin-top:26px}
.cmds span{background:#fff;color:var(--ink);border-radius:12px;padding:10px 16px;font-weight:700}
.cols{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:32px 48px;margin-top:36px}
.cols p{margin-top:8px}
.cols a{font-weight:700}
.pair{grid-template-columns:repeat(2,minmax(0,1fr))}
.mail{background:#fff;border-radius:20px;padding:26px;font-size:16px;line-height:1.5;overflow-wrap:anywhere}
.mail p+p,.mail ul,.mail ul+p{margin:12px 0 0}
.mail ul{padding-left:20px}
.mail .subject{font-weight:700;border-bottom:3px solid var(--cheese);padding-bottom:12px}
dl{margin:0;display:grid;gap:22px}
dt{font-weight:800;font-size:19px}
dd{margin:4px 0 0}
.end{text-align:center}
.end p{margin:16px auto 28px}
footer{background:var(--ink);color:#fff;padding:28px max(5vw,20px);display:flex;flex-wrap:wrap;gap:8px 28px;font-size:15px}
footer span{margin-right:auto}
footer a{min-height:44px;display:inline-flex;align-items:center}
@media(max-width:900px){
nav a[href="#takedown"]{display:none}
.hero .in,.two{grid-template-columns:minmax(0,1fr)}
.hero svg{max-width:520px;margin-inline:auto}
ol,.send{grid-template-columns:repeat(2,minmax(0,1fr));row-gap:40px}.send{row-gap:18px}
.cols,.pair{grid-template-columns:minmax(0,1fr)}}
@media(max-width:560px){
nav a:not(.keep){display:none}
ol{grid-template-columns:minmax(0,1fr);border-left:6px solid var(--ink);gap:28px}
ol li{border:0;padding:0 0 0 26px}ol li::before{left:-15px;top:1px}
.send{grid-template-columns:minmax(0,1fr)}.send div{gap:12px}
.go{width:100%;justify-content:center}}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
`;

const coil = (x: number) => Array.from({ length: 7 }, (_, i) => `<ellipse cx="${x + i * 13}" cy="330" rx="8" ry="27" fill="none" stroke="#59616a" stroke-width="8"/><path d="M${x - 6 + i * 13} 314q5-10 11-3" fill="none" stroke="#dfe5ea" stroke-width="3"/>`).join("");
const field = (y: number, label: string) => `<text x="252" y="${y}" font-size="13" fill="#4a5568">${label}</text><rect x="252" y="${y + 7}" width="156" height="31" rx="6" fill="#fff" stroke="#d92b21" stroke-width="5"/>`;

// A mousetrap with a scam page as the bait, its boxes marked in red as the bot's replay marks them.
const TRAP = `<svg viewBox="0 0 660 660" role="img" aria-label="A mousetrap. The bait is a phone showing a fake bank page that asks for a card number, PIN and one-time code.">
<defs><linearGradient id="w" x2="1" y2="1"><stop stop-color="#e0a867"/><stop offset="1" stop-color="#bd7c3c"/></linearGradient><linearGradient id="m" x2="0" y2="1"><stop stop-color="#e7ecef"/><stop offset="1" stop-color="#8b959e"/></linearGradient></defs>
<g transform="rotate(7 330 330)" font-family="Avenir Next,Segoe UI,Roboto,Arial,sans-serif">
<rect x="112" y="52" width="464" height="640" rx="16" fill="#d9a512"/>
<rect x="88" y="28" width="464" height="640" rx="16" fill="url(#w)"/>
<path d="M88 44q0-16 16-16h432q16 0 16 16v8H88z" fill="#f0c48b"/>
<g fill="none" stroke="#a9692e" stroke-width="3" opacity=".55"><path d="M112 70c60 90-10 210 20 330s-20 170 4 262M524 80c-40 120 18 220-8 330s22 160-4 252M170 60c30 60 8 120 22 170M470 60c-24 70 6 120-12 180"/></g>
<path d="M150 344V112q0-34 34-34h272q34 0 34 34v232" fill="none" stroke="#8a5424" stroke-width="18" transform="translate(9 11)" opacity=".5"/>
<path d="M150 330V112q0-34 34-34h272q34 0 34 34v218" fill="none" stroke="#6d757d" stroke-width="18"/>
<path d="M146 326V112q0-38 38-38h272" fill="none" stroke="#eef2f4" stroke-width="5"/>
<path d="M108 330H532" stroke="#59616a" stroke-width="12" stroke-linecap="round"/>
${coil(124)}${coil(438)}
<rect x="104" y="306" width="14" height="48" rx="5" fill="url(#m)"/><rect x="522" y="306" width="14" height="48" rx="5" fill="url(#m)"/>
<path d="M320 52V180" stroke="#59616a" stroke-width="9" stroke-linecap="round"/><circle cx="320" cy="50" r="13" fill="url(#m)" stroke="#59616a" stroke-width="4"/>
<rect x="236" y="176" width="210" height="402" rx="30" fill="#8a5424" opacity=".55"/>
<rect x="224" y="162" width="210" height="402" rx="30" fill="#1d1611"/>
<rect x="234" y="172" width="190" height="382" rx="21" fill="#f4f6fb"/>
<path d="M234 193q0-21 21-21h148q21 0 21 21v41H234z" fill="#1d3557"/>
<rect x="302" y="180" width="54" height="9" rx="4.500" fill="#1d1611"/>
<text x="252" y="220" font-size="17" font-weight="700" fill="#fff">Jollypenny Bank</text>
<text x="252" y="264" font-size="17" font-weight="700" fill="#14213d">Confirm it is you</text>
${field(292, "Card number")}${field(354, "Card PIN")}${field(416, "One-time code")}
<rect x="252" y="482" width="156" height="42" rx="8" fill="#c1121f"/><text x="330" y="509" text-anchor="middle" font-size="16" font-weight="700" fill="#fff">Verify</text>
</g></svg>`;

const STEPS = [
  ["It opens the link for you", "A separate computer visits the page, so your phone never does. It types in none of your details."],
  ["It replays the trap", "You get a short video of the page, with the boxes it wants you to fill marked in red."],
  ["It shows where details go", "If the page's code sends what you type to a private Telegram bot or another website, you are told."],
  ["It keeps watching", "Risky links are checked daily until they go 14 days without a change. You hear from it if the page changes or stops opening."],
];

const SENDS = [
  ["A message", "You have been shortlisted. Pay 5,000 to start."],
  ["A link", "Is this really my bank's website?"],
  ["A screenshot", "My aunt posted this in the family group."],
  ["A voice note", "In English, Hausa or Yoruba. Replies are in English."],
];

export function landingPage(botName: string): string {
  const bot = `https://t.me/${escape(botName || "scamcheck911_bot")}`;
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ScamCheck</title>
<meta name="description" content="Forward a suspicious message, link, screenshot or voice note to ScamCheck on Telegram. It opens the link for you and shows you the trap.">
<meta property="og:title" content="ScamCheck: check a suspicious message before you tap">
<meta property="og:description" content="A Telegram bot that opens suspicious links for you and shows you the trap.">
<style>${STYLE}</style></head>
<body>
<nav><b>ScamCheck</b><a href="#how">How it works</a><a href="#paid">Already paid?</a><a href="#takedown">Takedowns</a><a href="#privacy">Privacy</a><a class="keep" href="/naughty">Naughty List</a></nav>
<header class="hero"><div class="in">
<div><h1>Check a suspicious message before you tap</h1>
<p>Forward it to ScamCheck on Telegram. It opens the link for you, shows you what the page is after, and tells you what to do next.</p>
<a class="go" href="${bot}">Open ScamCheck in Telegram</a>
<small>No sign-up. Nothing to install beyond Telegram.</small></div>
${TRAP}
</div></header>
<main>
<section class="band white"><div class="in two">
<div><h2>It tells you what the scammer will try next</h2>
<p>Most scams follow a script. ScamCheck knows the steps of eight common ones, including fake jobs, bank alerts, parcels, romance and investments.</p>
<p>When a risky message fits one, you see which step you are at and what may come after it, before anyone asks.</p></div>
<div><div class="chat"><div class="me">Remote job, 50,000 naira daily. Pay 5,000 registration fee to start.</div>
<div><p><strong>🔴 High risk</strong></p><p>Why:<br>• It asks for money before you get anything.</p>
<p><strong>🔮 What usually comes next</strong><br>This reads like step 2 of 4 in a fake job scam.</p>
<p>• Next, they may ask for your BVN, card or ID details, saying it is for your salary.<br>• After that, they may invent another fee, then stop replying.</p></div></div>
<p class="cap">A made-up message and the bot's reply, shortened.</p></div>
</div></section>
<section class="band white" id="how" style="padding-top:0"><div class="in">
<h2>What happens when you send a link</h2>
<ol>${STEPS.map(([title, text]) => `<li><h3>${title}</h3><p>${text}</p></li>`).join("")}</ol>
</div></section>
<section class="band"><div class="in">
<h2>Send it whatever you received</h2>
<div class="send">${SENDS.map(([title, text]) => `<div><q>${text}</q><h3>${title}</h3></div>`).join("")}</div>
</div></section>
<section class="band red" id="paid"><div class="in">
<h2>Already paid or shared your details?</h2>
<p style="margin-top:16px;font-size:20px">Act now. Send <strong>/paid</strong> for urgent steps and a message you can send to your bank, or go straight to what you shared:</p>
<div class="cmds"><span>/bank</span><span>/card</span><span>/crypto</span><span>/password</span></div>
</div></section>
<section class="band" id="takedown"><div class="in two">
<div><h2>It can email the companies behind the site</h2>
<p>Send <strong>/request</strong> after a high risk result. ScamCheck looks up the web host and domain company, and writes the report.</p>
<p>A person checks it before anything is sent, and you are told when it goes out. The email says nothing about you. The companies decide whether to take the site down.</p>
<p>Prefer to send it yourself? <strong>/report</strong> gives you the draft and the contacts.</p></div>
<div><div class="mail"><p class="subject">Abuse report: suspected phishing on jollypenny[.]example</p>
<p>Hello,</p>
<p>I am reporting a suspected scam page: hxxps://jollypenny[.]example/verify</p>
<p>What was found:</p><ul><li>The page asks for a PIN.</li><li>The page's code is set to send what you type to a private Telegram bot.</li></ul>
<p>Please review it and take it down if you agree.</p></div>
<p class="cap">A sample report about an invented bank, shortened.</p></div>
</div></section>
<section class="band white"><div class="in">
<h2>It looks out for other people too</h2>
<div class="cols pair">
<div><h3>Family Shield</h3><p>Pair with a relative and each of you is warned when the other receives something risky. They see the risk level, never the message.</p></div>
<div><h3>The Naughty List</h3><p>Suspected scam websites, published only after a person approves each one. <a href="/naughty">See the list</a></p></div>
</div></div></section>
<section class="band dark" id="privacy"><div class="in two">
<h2>What it keeps, and what it never asks for</h2>
<dl>
<div><dt>It never asks for your secrets</dt><dd>No PIN, password, one-time code, card number or recovery phrase. Anyone who asks for those in its name is not ScamCheck.</dd></div>
<div><dt>It removes personal details before saving</dt><dd>Phone, account and card numbers, emails and codes are taken out. Names may remain.</dd></div>
<div><dt>It uses outside services to check</dt><dd>Messages, pictures and voice notes may be sent to AI and search services. Send /privacy for the full list.</dd></div>
<div><dt>You can delete your cases</dt><dd>Send /forget at any time.</dd></div>
<div><dt>It never says a link is safe</dt><dd>It can miss scams. When nothing looks wrong, it says "No warning signs found" and lists what it checked.</dd></div>
</dl></div></section>
<section class="band end"><div class="in">
<h2>Got a message you are not sure about?</h2>
<p>Send it to ScamCheck before you pay, sign in or share a code.</p>
<a class="go" href="${bot}">Open ScamCheck in Telegram</a>
</div></section>
</main>
<footer><span>ScamCheck, built for Hack-mas on Fly.io Sprites</span><a href="/naughty">Naughty List</a><a href="https://github.com/ETIM-PAUL/scamcheck">Source code</a></footer>
</body>
</html>`;
}
