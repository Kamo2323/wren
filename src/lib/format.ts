// Small display helpers. Uses the user's system locale in the real app, and en-GB in deterministic
// C2 mock / unit-test runs so screenshots and unit tests stay identical across machines.

/** Locale passed to Intl / toLocale* formatting: undefined (system locale) in real runs,
 *  "en-GB" in ?mock=c2 screenshots and Node unit tests for deterministic formatting. */
export function displayLocale(): string | undefined {
  if (typeof window === "undefined") return "en-GB";
  try {
    if (new URLSearchParams(window.location.search).get("mock") === "c2") return "en-GB";
  } catch {
    // Ignore malformed search strings.
  }
  return undefined;
}

export interface Part {
  value: string;
  unit: string;
}

/** Time saved in ms from words, speaking duration, and typing WPM (mirrors Rust store/stats.rs). */
export function computeTimeSavedMs(words: number, speakingMs: number, typingWpm: number): number {
  const wpm = typingWpm > 0 ? typingWpm : 52;
  const typingMs = (words * 60_000) / wpm;
  return Math.max(0, Math.round(typingMs - speakingMs));
}

/** One unit of a time-saved figure: 9 "h", 42 "m", 40 "s". */
export interface SavedUnit {
  value: number;
  unit: "h" | "m" | "s";
}

/** Time saved split into the units every time-saved figure shows: seconds under a minute, minutes under an
 *  hour, then hours and minutes (no minutes on the hour). 0 is "0m". */
export function savedUnits(ms: number): SavedUnit[] {
  const totalMin = Math.floor(ms / 60_000);
  if (ms <= 0) return [{ value: 0, unit: "m" }];
  if (totalMin < 1) return [{ value: Math.round(ms / 1000), unit: "s" }];
  if (totalMin < 60) return [{ value: totalMin, unit: "m" }];
  const h: SavedUnit = { value: Math.floor(totalMin / 60), unit: "h" };
  return totalMin % 60 ? [h, { value: totalMin % 60, unit: "m" }] : [h];
}

/** Compact, for captions: "2h 18m", "45m", "1h", "30s". */
export function formatSavedShort(ms: number): string {
  return savedUnits(ms)
    .map((u) => `${formatNumber(u.value)}${u.unit}`)
    .join(" ");
}

/** A "2026-12-02" day (a DayPoint's date) as local midnight. */
export function localDay(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** One day in a dot chart's hover label: "Mon 23 Nov", or "Today, 2 Dec". */
export function chartDay(date: string, isToday: boolean): string {
  const d = localDay(date);
  const loc = displayLocale();
  if (isToday) return `Today, ${d.toLocaleDateString(loc, { day: "numeric", month: "short" })}`;
  return d.toLocaleDateString(loc, { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
}

export function formatClock(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString(displayLocale(), { hour: "2-digit", minute: "2-digit" });
}

/** "Wed 2 Dec, 09:30". Built from its parts, because WebKit would write "Wed 2 Dec at 09:30". */
export function dayAndClock(iso: string): string {
  const day = new Date(iso).toLocaleDateString(displayLocale(), { weekday: "short", day: "numeric", month: "short" });
  return `${day.replace(",", "")}, ${formatClock(iso)}`;
}

/** 72 → "3 days", 36 → "36 hours", 24 → "1 day". */
export function retentionLabel(hours: number): string {
  if (hours > 0 && hours % 24 === 0) {
    const d = hours / 24;
    return d === 1 ? "1 day" : `${d} days`;
  }
  return hours === 1 ? "1 hour" : `${hours} hours`;
}

/** "Today", "Yesterday", or "Mon 2 Nov". */
export function dayLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(now) - start(d)) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return d.toLocaleDateString(displayLocale(), { weekday: "short", day: "numeric", month: "short" });
}

/** "Just now", "4 min ago", "2 h ago", else the clock time with the day. */
export function whenLabel(iso: string, now = Date.now()): string {
  const diff = now - new Date(iso).getTime();
  if (diff < 60_000) return "Just now";
  if (diff < 3600_000) return `${Math.floor(diff / 60_000)} min ago`;
  const day = dayLabel(iso, new Date(now));
  if (day === "Today") return formatClock(iso);
  return `${day}, ${formatClock(iso)}`;
}

/** 15 → "3 pm", 0 → "12 am". */
export function hourLabel(h: number): string {
  const suffix = h < 12 ? "am" : "pm";
  const twelve = h % 12 === 0 ? 12 : h % 12;
  return `${twelve} ${suffix}`;
}

export function formatNumber(n: number): string {
  return n.toLocaleString(displayLocale());
}

/** A count and its noun: "1 word", "1,160 words", "2 matches". */
export function plural(n: number, one: string, many: string): string {
  return `${formatNumber(n)} ${n === 1 ? one : many}`;
}

const APP_NAMES: Record<string, string> = {
  "claude.exe": "Claude",
  claude: "Claude",
  "t3 code (beta).exe": "T3 Code",
  "t3 code (beta)": "T3 Code",
  "t3-code.exe": "T3 Code",
  "t3code.exe": "T3 Code",
  "code.exe": "VS Code",
  "visual studio code": "VS Code",
  "cursor.exe": "Cursor",
  cursor: "Cursor",
  "outlook.exe": "Outlook",
  "olk.exe": "Outlook",
  "microsoft outlook": "Outlook",
  "windowsterminal.exe": "Terminal",
  "wt.exe": "Terminal",
  terminal: "Terminal",
  iterm2: "iTerm2",
  ghostty: "Ghostty",
  warp: "Warp",
  "msedge.exe": "Edge",
  "microsoft edge": "Edge",
  "chrome.exe": "Chrome",
  "google chrome": "Chrome",
  "brave browser": "Brave",
  safari: "Safari",
  arc: "Arc",
  dia: "Dia",
  "firefox.exe": "Firefox",
  firefox: "Firefox",
  "winword.exe": "Word",
  "microsoft word": "Word",
  "excel.exe": "Excel",
  "microsoft excel": "Excel",
  "slack.exe": "Slack",
  slack: "Slack",
  "discord.exe": "Discord",
  discord: "Discord",
  "notepad.exe": "Notepad",
  notes: "Notes",
  mail: "Mail",
  messages: "Messages",
  finder: "Finder",
  xcode: "Xcode",
  notion: "Notion",
  obsidian: "Obsidian",
  telegram: "Telegram",
  "explorer.exe": "File Explorer",
  "teams.exe": "Teams",
  "ms-teams.exe": "Teams",
  "microsoft teams": "Teams",
};

/** Friendly app name from a process name ("claude.exe" → "Claude", "Google Chrome" → "Chrome"). */
export function appName(process: string): string {
  if (!process) return "";
  const key = process.toLowerCase();
  if (APP_NAMES[key]) return APP_NAMES[key];
  const base = process.replace(/\.(exe|app)$/i, "");
  return base.charAt(0).toUpperCase() + base.slice(1);
}

/** "0:42", "12:05". */
export function formatTimer(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** ["Willow"] → "Willow"; ["Willow", "Glaido"] → "Willow and Glaido". */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** 10_485_760 → "10.0 MB", 512_000 → "500 KB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
