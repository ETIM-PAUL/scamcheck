// Writes the closer look as a message.
import type { DeepReport } from "../browser/deep.js";

// Written so that nothing can be tapped.
const dot = (text: string) => text.replaceAll(".", "[.]");

export function formatDeep(r: DeepReport): string {
  if (r.error) return `🔬 I could not open ${dot(r.host) || "that link"} for a closer look. That does not make it safe.`;
  const section = (title: string, lines: string[], none: string) => `${title}\n${(lines.length ? lines : [none]).map((l) => `• ${l}`).join("\n")}`;
  const sends = r.sends.map((s) => {
    const what = s.carries.length ? `your ${s.carries.join(", ")}` : "something";
    return `${s.when === "typing" ? "As you type" : "When you press the button"}, it tries to send ${what} to ${s.own ? "its own site" : dot(s.host)}${dot(s.path)}`;
  });
  const parts = [
    `🔬 Closer look at ${dot(r.host)}`,
    r.asks.length
      ? `${section("⌨️ Typing test (made-up details, network cut off, nothing was sent)", sends, "It did not try to send anything while I watched.")}\nThe page asked for: ${r.asks.join(", ")}.`
      : "⌨️ Typing test\n• I found nothing to type into on the first page.",
    section("📱 What it does to your device", [...r.behaviour, ...r.code, ...(r.downloads ? ["It tries to download a file to your device."] : [])], "I saw no downloads, permission requests or pop-ups."),
    section("🌐 What it talks to", [
      `${r.requests} request${r.requests === 1 ? "" : "s"} while loading.`,
      ...(r.others.length ? [`Other websites: ${r.others.map((o) => `${dot(o.host)} (${o.count})`).join(", ")}`] : []),
      ...r.calls.map((c) => `${c.method} ${c.own ? "its own site" : dot(c.host)}${dot(c.path)}`),
    ], ""),
    section("📚 Libraries", r.libraries.map((l) => `${l.name} ${l.version}${l.flaw ? `: ${l.flaw}. This weakens the website itself.` : ""}`), "None that I recognise."),
    "This is what the page did in one visit. It can behave differently for a real person, and I cannot see what its server does. It is not proof that the link is safe.",
  ];
  return parts.join("\n\n").slice(0, 4000);
}
