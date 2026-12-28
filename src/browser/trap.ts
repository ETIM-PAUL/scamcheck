// "Show the Trap": walk the visible steps and photograph what each one asks for.
// Nothing is typed, and the visit's own guards stop anything being sent.
// Captions are fixed wording; no text from the page goes into them.
import type { BrowserContext, Page } from "playwright";
import { askedFor, type Asks } from "../scam/rules.js";
import type { Field } from "./visit.js";

export type Shot = { image: Buffer; asks: Asks[]; caption: string };

const MAX_SHOTS = 4;
const NEXT = "\\b(continue|next|proceed|verify|claim|confirm|get started|start now|apply|buy now|order now|check ?out|log ?in|sign ?in|update now|revalidate|restore|connect wallet|unlock)\\b";
const CLICKABLE = "a[href], button, input[type=button], input[type=submit], [role=button]";
const INPUTS = "input, textarea, select";
const WORDS: Record<Asks, string> = {
  pin: "PIN", otp: "one-time code", password: "password", card: "card details", seed_phrase: "wallet recovery phrase",
};

const list = (asks: Asks[]) => asks.map((a) => WORDS[a]).join(" and ");

async function read(page: Page) {
  const fields: Field[] = await page.locator(INPUTS).evaluateAll((elements) =>
    elements.slice(0, 100).map((element) => {
      const input = element as HTMLInputElement;
      const cut = (value: string | null | undefined) => (value ?? "").trim().slice(0, 100);
      return {
        type: cut(input.type),
        name: cut(input.name),
        placeholder: cut(input.getAttribute("placeholder")),
        autocomplete: cut(input.getAttribute("autocomplete")),
        label: cut(input.labels?.[0]?.innerText ?? input.getAttribute("aria-label")),
      };
    }),
  );
  const text = (await page.locator("body").innerText({ timeout: 3000 })).slice(0, 20_000);
  const marked = fields.flatMap((field, i) => (askedFor([field]).length ? [i] : []));
  return { fields, text, marked, asks: askedFor(fields) };
}

async function photograph(page: Page, marked: number[]): Promise<Buffer> {
  await page.locator(INPUTS).evaluateAll((elements, indexes) => {
    for (const i of indexes) {
      const style = (elements[i] as HTMLElement).style;
      style.setProperty("outline", "5px solid #e00000", "important");
      style.setProperty("outline-offset", "2px", "important");
    }
  }, marked);
  return page.screenshot({ timeout: 5000 });
}

// Clicks the first visible control that moves the story on. False if there is none.
async function advance(page: Page): Promise<boolean> {
  const index = await page.locator(CLICKABLE).evaluateAll((elements, pattern) => {
    const next = new RegExp(pattern, "i");
    return elements.findIndex((element) => {
      const el = element as HTMLInputElement & HTMLAnchorElement;
      if (el.tagName === "A" && !/^https?:$/.test(el.protocol)) return false;
      // A button on a form with boxes to fill in is for sending details, which is as far as we go.
      if (el.tagName !== "A" && el.closest("form")?.querySelector("input:not([type=hidden], [type=submit], [type=button], [type=checkbox], [type=radio]), textarea")) return false;
      const label = el.innerText || el.value || el.getAttribute("aria-label") || "";
      // "Continue with Google" leads to another company, not to the next step of this page.
      return next.test(label) && !/\b(continue|sign ?(in|up)|log ?in) (with|using)\b/i.test(label) && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
    });
  }, NEXT);
  if (index < 0) return false;
  await page.locator(CLICKABLE).nth(index).click({ timeout: 3000 });
  await page.waitForLoadState("load", { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(1000);
  return true;
}

// Adds to `shots` as it goes, so a visit that runs out of time keeps what it has.
export async function showTheTrap(context: BrowserContext, first: Page, shots: Shot[], seen: { fields: Field[]; text: string }) {
  let page = first;
  let state = await read(page);
  const keep = () => {
    seen.fields.push(...state.fields.slice(0, 100 - seen.fields.length));
    seen.text = `${seen.text}\n${state.text}`.trim().slice(0, 20_000);
  };
  keep();
  shots.push({
    image: await photograph(page, state.marked),
    asks: state.asks,
    caption: state.asks.length ? `The link opens a page that asks for your ${list(state.asks)}, marked in red.` : "This is the page the link opens.",
  });

  try {
    while (shots.length < MAX_SHOTS) {
      const before = `${page.url()}\n${state.text}\n${state.fields.length}`;
      if (!(await advance(page))) break;
      page = context.pages().at(-1)!; // the step may have opened a new tab
      state = await read(page);
      if (`${page.url()}\n${state.text}\n${state.fields.length}` === before) break;
      keep();
      shots.push({
        image: await photograph(page, state.marked),
        asks: state.asks,
        caption: state.asks.length ? `The next step asks for your ${list(state.asks)}, marked in red.` : "This is what the next step shows.",
      });
    }
  } catch {
    // A step that will not load ends the walk; the pictures so far still stand.
  }

  // A one-page trap: show the boxes close up as well.
  if (shots.length === 1 && state.marked.length) {
    const box = await page.locator(INPUTS).nth(state.marked[0]!).evaluateHandle((el) => el.closest("form") ?? el.parentElement!);
    const image = await box.asElement()?.screenshot({ timeout: 3000 }).catch(() => null);
    if (image) shots.push({ image, asks: state.asks, caption: `Close up: the boxes marked in red are where it wants your ${list(state.asks)}.` });
  }
}
