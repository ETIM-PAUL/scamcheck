# ScamCheck

ScamCheck is a Telegram agent that checks suspicious messages and links before you act on them. It opens a link on an isolated [Fly.io Sprite](https://sprites.dev), shows you what the page tries to take, and keeps watching it.

Built for [Hack-mas](https://fly.io/hackmas/).

- Bot: [@scamcheck911_bot](https://t.me/scamcheck911_bot)
- Demo scam page (invented bank, sends nothing): <https://scamcheck-demo-ykwd.sprites.app>
- Public list of reported websites: <https://scamcheck-core-ykwd.sprites.app/naughty>

## Try it

1. Send the bot `https://scamcheck-demo-ykwd.sprites.app`.
2. You get a risk level, the reasons, where your details would go, and a short replay of the trap.
3. Send `/report` for takedown contacts and a draft abuse report.
4. Send `https://scamcheck-demo-ykwd.sprites.app/gift` to see it linked to the first scam.
5. Send `Remote job, 50,000 naira daily. Pay 5,000 registration fee to start.` to see what the scammer may ask for next.

## What it does

- **Checks messages, links, screenshots and voice notes.** It shows what it read from a screenshot, then opens any link in it. Voice notes can be in English, Hausa or Yoruba. Replies are in English.
- **Opens links for you** in a sandboxed browser on a separate Sprite, without typing real details.
- **Takes a closer look** with `/deep`: what the page loads and calls, its libraries, what it does to your device, and where it tries to send what you type. It types made-up details with the network cut off.
- **Replays the trap** as a short video, marking each field the page asks for.
- **Shows where details would go**, such as a Telegram bot or another website, based on the page's code.
- **Predicts the next move.** When a risky message fits one of 8 common scams, it says which step this is and what the scammer may ask for next. This needs Pinecone.
- **Helps take sites down** with registrar, hosting and police contacts and a draft report that you send.
- **Keeps watching** and tells you when a flagged page changes or stops opening.
- **Gives urgent steps** to anyone who has already paid or shared details.
- **Family Shield** tells a relative you accept your risk level, never your message.
- **Naughty List** publishes scam websites after a person approves them.
- **Links scams together** by website, phone number, account or page design, and by similar wording if Pinecone is set up.

## How it works

```
Telegram ──> scamcheck-core (bot, database) ──> scamcheck-browser (opens the link)
                  │
                  └── Sprite connectors: OpenAI, Deepgram, Firecrawl, Telegram, Pinecone
```

| Sprite | Job | Holds |
|---|---|---|
| `scamcheck-core` | Telegram webhook, checks, cases, public list | SQLite database, connector access |
| `scamcheck-browser` | Visits links, takes screenshots, makes the replay | No user data and no connectors |
| `scamcheck-demo` | Serves the invented scam page | Nothing |

The risk level comes from fixed rules (domain age, what the page asks for, where it sends it, earlier cases) and an AI review. The higher score wins. Similar cases and predicted steps never change it. The Sprites sleep when idle and wake on a message.

## Commands

| Command | What it does |
|---|---|
| `/start`, `/help` | Introduction and privacy notice |
| `/paid`, `/bank`, `/card`, `/crypto`, `/password` | Urgent steps if you already paid or shared details |
| `/deep <link>` | What the website does behind the page |
| `/report` | Takedown contacts and a draft report for your latest high risk link |
| `/family`, `/leave` | Set up or end Family Shield |
| `/language` | Choose the language of your voice notes |
| `/dispute` | Ask for a listed website to be reviewed |
| `/privacy` | What is stored and shared |
| `/forget` | Delete your cases |

## Safety and privacy

- ScamCheck never says a link is safe. It says "No warning signs found" and lists what was checked.
- It never asks for a PIN, password, one-time code, card number or recovery phrase.
- Phone numbers, account and card numbers, emails and codes are removed before a case is saved. Names may remain.
- Text from messages and pages is treated as evidence, never as instructions.
- The browser can reach public addresses only.
- With Pinecone on, it receives a case id and an embedding of the redacted wording of risky cases, never the text. `/forget` deletes them.
- API keys stay in Sprite connectors, not in the code.

It can miss scams. Some pages hide where details go, and a page that no longer opens has not necessarily been taken down.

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
```

## Deploy

1. Create two Sprites, one for the bot and one for the browser.
2. In the Fly dashboard, add these connectors and give access to the bot Sprite only:
   - OpenAI
   - Deepgram
   - Firecrawl
   - Pinecone (optional). First create a dense index in Pinecone with 1536 dimensions and the cosine metric.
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
| `ADMIN_CHAT_ID` | bot | Telegram chat that may approve list entries (optional) |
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

## Tests

`npm test` runs the automated tests, including attacks with hostile pages, messages and floods. [`testset/`](testset/) holds labelled example messages and pages that try to instruct the AI.
