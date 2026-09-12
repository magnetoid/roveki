import { appLocale, appTimeZone } from "@/lib/format";
/**
 * A warm, rotating greeting for the My Day header — personalized with the user's
 * first name and aware of the time of day, changing on each visit (the dashboard
 * is force-dynamic, so a fresh one is picked every load) the way a friendly
 * welcome screen does. `rand` is injectable so the choice is deterministic in
 * tests.
 */

/** Current hour (0–23) in UK local time — the app is Europe/London throughout. */
function londonHour(now: Date): number {
  try {
    const h = new Intl.DateTimeFormat(appLocale(), {
      timeZone: appTimeZone(),
      hour: "numeric",
      hour12: false,
    }).format(now);
    const n = parseInt(h, 10);
    if (Number.isFinite(n)) return n % 24; // some ICU builds render midnight as "24"
  } catch {
    /* fall through to UTC */
  }
  return now.getUTCHours();
}

export function greeting(firstName: string, now: Date, rand: () => number = Math.random): string {
  const trimmed = firstName.trim();
  const name = trimmed && trimmed.toLowerCase() !== "there" ? trimmed : "";
  const comma = name ? `, ${name}` : "";
  const hour = londonHour(now);
  const daypart =
    hour >= 5 && hour < 12 ? "morning" : hour >= 12 && hour < 17 ? "afternoon" : hour >= 17 && hour < 22 ? "evening" : "night";

  const byDaypart: Record<string, string[]> = {
    morning: [`Good morning${comma}`, `Morning${comma} — fresh start`, `Rise and shine${comma}`],
    afternoon: [`Good afternoon${comma}`, `Afternoon${comma}`, name ? `Hope your day's going well, ${name}` : `Hope your day's going well`],
    evening: [`Good evening${comma}`, `Evening${comma}`, name ? `Winding down, ${name}?` : `Winding down?`],
    night: [name ? `Working late, ${name}?` : `Working late?`, name ? `Still here, ${name}?` : `Still here?`, `Good evening${comma}`],
  };
  const neutral = [
    name ? `Ready when you are, ${name}` : `Ready when you are`,
    `Welcome back${comma}`,
    name ? `What's first today, ${name}?` : `What's first today?`,
    `Here's your day${comma}`,
    name ? `Let's make today count, ${name}` : `Let's make today count`,
    `Good to see you${comma}`,
  ];

  const pool = [...byDaypart[daypart], ...neutral];
  const idx = Math.floor(rand() * pool.length);
  return pool[Math.min(Math.max(idx, 0), pool.length - 1)] ?? `Welcome back${comma}`;
}
