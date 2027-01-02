# ScamCheck

**A Telegram agent that opens suspicious links so you don't have to, shows you the trap, and tells you what the scammer will try next.**

> 💬 **[Try the bot](https://t.me/scamcheck911_bot)** · 🌐 **[Front page](https://scamcheck-core-ykwd.sprites.app)** · 🎅 **[The Naughty List](https://scamcheck-core-ykwd.sprites.app/naughty)**
· ▶ **[Watch the demo](https://drive.google.com/file/d/1ixs0muC5Uxo4gE4jvuePWF7aBA2j-LHc/view?usp=sharing)**

Forward a message, link, screenshot or voice note. ScamCheck opens the link in a disposable browser on its own [Fly.io Sprite](https://sprites.dev), which holds **no API keys and no user data**. A second Sprite, which never opens the page, decides how risky it is and replies. Then it keeps watching and warns you if the page changes.

It is made for people in Nigeria first: local banks and police contacts, and voice notes in English, Hausa and Yoruba.

About 4,400 lines of TypeScript with four dependencies, and 124 tests. Built for [Fly.io Hack-mas 2026](https://fly.io/hackmas/).

<table>
<tr>
<td width="310"><img src="assets/trap.gif" width="290" alt="Replay of a fake bank page. ScamCheck taps through it and marks the password, card number, PIN and one-time code boxes in red."></td>
<td>

**What you get back**

A replay of the trap, recorded by ScamCheck on our invented bank, and a reply. This one is for a job message, shortened:

> 🔴 **High risk**
>
> Why:
> • It asks for money before you get anything.
>
> 🔮 **What usually comes next**
> This reads like step 2 of 4 in a fake job scam.
> • Next, they may ask for your BVN, card or ID details, saying it is for your salary.
> • After that, they may invent another fee, then stop replying.

</td>
</tr>
</table>

## Try it in two minutes

Send these to [@scamcheck911_bot](https://t.me/scamcheck911_bot). Both websites are ours, invented, and send nothing you type.

| Send | See |
|---|---|
| `https://scamcheck-demo-ykwd.sprites.app` | The risk level, where your details would go, and the replay |
| `/deep` | What that page does behind the scenes |
| `/report` | Who can take it down, and a draft report |
| `https://scamcheck-demo-2-ykwd.sprites.app` | A different-looking scam, linked to the first by its phone number |
| `Remote job, 50,000 naira daily. Pay 5,000 registration fee to start.` | What the scammer may ask for next |

## Why this needs Sprites

A scam link is hostile input. It should not be opened on your phone, or on the machine that holds your API keys.

| Sprites feature | How ScamCheck uses it |
|---|---|
| **A separate machine** | `scamcheck-browser` opens the page. It has no connectors and no database, so a page that broke out of the browser would find no provider keys and no cases. |
| **Connectors** | Only `scamcheck-core` can use them. OpenAI, Deepgram, Firecrawl, Pinecone, Box, Resend and Telegram keys stay in the gateway, never in the code or on a Sprite. |
| **Sprite URLs** | Telegram's message wakes the bot. The bot calls the browser at its own address with a shared secret. |
| **Sleep** | Both Sprites sleep when idle and wake on a message. |
| **Storage that stays** | Cases live in SQLite on the Sprite, with no database server to run. |

## What happens to a link

```
 you ──► Telegram ──► scamcheck-core                     scamcheck-browser
                      bot, rules, cases                  no keys, no user data
                      ──────────────────                 ─────────────────────
                      removes personal details
                      link ────────────────────────────► opens it in Chromium
                                                         public addresses only
                      evidence ◄──────────────────────── screenshots, replay,
                      rules ─┐                           what it asks for
                             ├─► the higher score wins
                      AI ────┘
 you ◄── reply ◄───── verdict, next steps
                      daily recheck ───────────────────► opens it again
```

1. **Redact.** Phone numbers, account and card numbers, emails and codes are removed before a case is saved.
2. **Open.** The browser taps through up to the page that asks for details. It never types real ones. A proxy blocks private addresses, including after redirects.
3. **Judge.** Fixed rules look at the domain's age, what the page asks for and where its code sends it. An AI model reviews the same evidence. The higher score wins, so a page that fools the model cannot lower the rules' score.
4. **Connect.** Cases are linked by phone number, account, website and page design. Pinecone adds similar wording and the step of the scam. Neither Pinecone match changes the risk level.
5. **Watch.** Risky links are opened again every day. You are told if the page changes, moves or stops opening. It stops after 14 days without a change.

## What it does

**For you**
- Reads **screenshots** and **voice notes**, and shows you what it read or heard so you can correct it.
- **`/deep`** types made-up details with the network cut off, to see where a page tries to send them. It also lists what the page loads and does to your device.
- **`/paid`** gives urgent steps and a message for your bank if you have already paid or shared details.

**For your family**
- **Family Shield** warns a relative you accept when you receive something risky. They see the risk level, never the message.

**Against the scammers**
- **`/report`** finds the web host, domain company and police contacts, and drafts the report. Send it yourself, or use **`/request`** and ScamCheck emails it to the web host and domain company after a person approves it.
- **The Naughty List** publishes suspected scam websites after a person approves each one.
- **Campaign packs** group listed websites that share a phone number, wallet or collection point, draft one report per company, and save the evidence with file hashes to **Box**.

## How well it works

| Test | Result |
|---|---|
| 60 labelled messages with the live AI model: scams flagged | 30 of 30 |
| The same test: genuine messages wrongly flagged | 0 of 30 |
| The same scams with rules alone, no AI | 24 of 30 |
| Pages that try to give the AI instructions | 10 of 10 rated high risk |
| Scam step prediction on 32 new messages | Right scam 31, right step 29 |

We wrote these tests ourselves, so expect lower results on real messages. In the 60-message test, page contents were simulated, and one genuine shop came back as "Not enough information" when the model did not answer. The cut-off for step prediction was chosen using the same 32 messages. The examples are in [`testset/`](testset/).

`npm test` also attacks the bot with hostile pages, redirect floods, crafted text and message spam.

## Safety and privacy

- It never says a link is safe. It says "No warning signs found" and lists what it checked.
- It never asks for a PIN, password, one-time code, card number or recovery phrase.
- Text from messages and pages is treated as evidence, never as instructions.
- Pinecone receives a case id and numbers made from the redacted wording of risky cases, never the text. `/forget` deletes them.
- Box receives evidence from our own visits to approved websites, never a user's message.
- Nothing is published or reported without a person deciding to. Emailed reports say nothing about who asked, and our demo sites can never be reported.

## Known limits

- It can miss scams. A page can hide where details go, or behave differently for a real person.
- Names can remain in saved text, and so can numbers spoken as words in a voice note.
- It does not tap buttons labelled only "Pay", so it can stop before the card page.
- A page that freezes or floods the browser is not inspected. The reply is then "Not enough information", unless other signs flag it.
- There is a limit of 500 checks a day across everyone, which a few busy accounts could use up.
- Box's connector cannot share or delete files, so a person does both.
- Abuse contacts come from a public registry that does not always answer, and the companies decide what happens to a report.

## Commands

| Command | What it does |
|---|---|
| `/start`, `/help` | Introduction and privacy notice |
| `/paid`, `/bank`, `/card`, `/crypto`, `/password` | Urgent steps if you already paid or shared details |
| `/deep <link>` | What the website does behind the page |
| `/report` | Takedown contacts and a draft report for your latest high risk link |
| `/request` | Ask ScamCheck to email that report for you, after a person checks it |
| `/family`, `/leave` | Set up or end Family Shield |
| `/language` | Choose the language of your voice notes |
| `/dispute` | Ask for a listed website to be reviewed |
| `/privacy` | What is stored and shared |
| `/forget` | Delete your cases |

The reviewer also has `/review`, `/approve`, `/reject` and `/remove` for the Naughty List, `/send`, `/skip` and `/testsend` for emailed reports, and `/campaigns`, `/campaign <id>` and `/pack <id>` for campaign packs.

## Run it locally

You need Node 22 or later and `ffmpeg`.

```sh
npm ci
npx playwright install chromium
npm test
```

Try parts of it without any keys:

```sh
npm run visit -- https://example.com page.png   # open a link in the sandboxed browser
npm run evaluate                                # score the test set with rules only
npm run wallet -- <calldata>                    # explain a wallet request
node dist/src/demo/site.js                      # the invented bank. SITE=parcel for the courier
```

## Deploy

1. Create two Sprites, one for the bot and one for the browser.
2. In the Fly dashboard, add these connectors and give access to the bot Sprite only:
   - OpenAI
   - Deepgram
   - Firecrawl
   - Pinecone (optional). First create a dense index in Pinecone with 1536 dimensions and the cosine metric.
   - Box (optional), for `/pack`. Use a separate Box account, as the connector can reach all of it.
   - Resend (optional), to email reports. Use a key with sending access only.
   - Custom API `https://api.telegram.org`, with the token in the path as `bot{token}`
   - Custom API `https://api.telegram.org/file`, with the token in the path as `bot{token}`
3. Copy `src`, `test`, `package.json`, `package-lock.json` and `tsconfig.json` to `/home/sprite/scamcheck` on each, then run `npm ci && npx tsc` there. On the browser Sprite, also install `ffmpeg` and Chromium (`npx playwright install --with-deps chromium`).
4. Create a `.env` file on each Sprite.

| Variable | Sprite | Meaning |
|---|---|---|
| `WEBHOOK_SECRET` | bot | 32+ random characters, checks that requests come from Telegram |
| `IDENTIFIER_KEY` | bot | 32+ random characters, used to hash identifiers |
| `BROWSER_URL` | bot | Public address of the browser Sprite |
| `BROWSER_SECRET` | both | 32+ random characters shared by the two |
| `RECHECK_SECRET` | bot | 32+ random characters for the daily recheck (optional) |
| `ADMIN_CHAT_ID` | bot | Telegram chat of the reviewer (optional) |
| `REPORT_FROM` | bot | Sender of reports, on a domain verified in Resend, such as `ScamCheck <reports@your-domain>` (optional) |
| `REPORT_REPLY_TO` | bot | Inbox that gets replies and `/testsend` emails (optional) |
| `PINECONE_INDEX` | bot | Name of the Pinecone index, to link similarly worded cases (optional) |
| `BOT_NAME` | bot | Bot username, for invitation and dispute links |

5. Start the services and make both URLs public:

```sh
# on the bot Sprite
sprite-env services create bot --cmd bash --args "-lc,cd /home/sprite/scamcheck && exec node --env-file=.env dist/src/bot/main.js" --restart always
# on the browser Sprite
sprite-env services create browser --cmd bash --args "-lc,cd /home/sprite/scamcheck && exec node --env-file=.env dist/src/browser/server.js" --restart always
```

6. Point Telegram at the bot, on the bot Sprite:

```sh
node --env-file=.env dist/src/bot/main.js set-webhook https://<bot sprite address>
```

7. If you use Pinecone, load the scam steps into the index, on the bot Sprite. Run it again whenever `src/scam/playbook.ts` changes:

```sh
node --env-file=.env dist/src/bot/main.js seed-playbooks
```

8. For the daily recheck, set the GitHub variable `RECHECK_URL` (`https://<bot sprite address>/recheck`) and the secret `RECHECK_SECRET`.
