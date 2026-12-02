// Shared fake data for every Home mock-up (directions A to D). Same numbers everywhere so the
// comparison is about design only. Do not edit per direction: read window.WREN_DATA.
window.WREN_DATA = (() => {
  // Words dictated per day, oldest first, the last entry is today. Sums to 23,820.
  const words30 = [
    120, 0, 210, 640, 880, 90, 0, 940, 1010, 760, 1150, 40, 0, 690, 1240, 1310, 980, 1420, 230,
    1580, 0, 1290, 1610, 1330, 1060, 310, 720, 1870, 1180, 1160,
  ];
  // Speaking speed (words per minute) per day where you dictated, for sparklines.
  const wpm30 = [
    128, 0, 131, 133, 130, 126, 0, 135, 137, 134, 139, 129, 0, 136, 140, 138, 141, 143, 137, 142,
    0, 140, 144, 139, 141, 138, 140, 146, 142, 141,
  ];
  // Minutes saved per day versus typing, for sparklines.
  const minutesSaved30 = words30.map((w) => Math.round((w / 52 - w / 141) * 10) / 10);
  // Dictations per hour of day over the last 30 days (0 = midnight). Peak at 15:00.
  const byHour = [0, 0, 0, 0, 0, 0, 1, 4, 11, 19, 23, 21, 14, 17, 26, 31, 27, 18, 9, 7, 6, 4, 2, 1];

  return {
    user: { name: "Maximilian" },
    app: { name: "Wren", version: "0.1.14", status: "Ready", engine: "large-v3-turbo on GPU" },
    nav: [
      { id: "home", label: "Home", icon: "home" },
      { id: "meetings", label: "Meetings", icon: "users", count: 4 },
      { id: "history", label: "History", icon: "history", count: 12 },
      { id: "dictionary", label: "Dictionary", icon: "book", count: 38 },
      { id: "stats", label: "Stats", icon: "chart" },
    ],
    navFooter: [{ id: "settings", label: "Settings", icon: "settings" }],
    hotkey: { windows: ["Ctrl", "Win"], mac: ["fn", "Control"] },
    stats: {
      timeSaved: { hours: 9, minutes: 42, thisWeek: "2h 18m this week" },
      speed: { wpm: 141, context: "2.7× your typing speed", deltaVsLastWeek: "+6 wpm vs last week" },
      streak: { days: 9, best: 14, context: "Best is 14 days" },
      busiestHour: { label: "3 pm", hour: 15, context: "Last 30 days" },
      today: { words: 1160, dictations: 23, minutesSaved: 13.9 },
      totalWords30: 23820,
      dictations30: 412,
    },
    words30,
    wpm30,
    minutesSaved30,
    byHour,
    // Dates for the 30-day series: 3 Nov 2026 to 2 Dec 2026 (today).
    days30: Array.from({ length: 30 }, (_, i) => {
      const d = new Date(2026, 10, 3 + i);
      return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
    }),
    recentDictations: [
      {
        app: "Claude",
        ago: "3 min ago",
        day: "Today",
        words: 32,
        text: "Can you look at the settings loader and make it keep a backup when the file won't parse? At the moment it just falls back to the defaults and I lose everything.",
      },
      {
        app: "VS Code",
        ago: "11 min ago",
        day: "Today",
        words: 12,
        text: "Rename this function to normaliseEngineStatus and add a short comment explaining why.",
      },
      {
        app: "Claude",
        ago: "26 min ago",
        day: "Today",
        words: 55,
        handsFree: true,
        text: "Right, so the popup flickers when I press Control Windows and the right arrow together. I think the delay before we show it is too short. Could you check the hotkey timings against what Willow does and tell me what you'd change?",
      },
      {
        app: "Slack",
        ago: "1 h ago",
        day: "Today",
        words: 21,
        text: "Running ten minutes late for the design review, start without me and I'll catch up on the notes.",
      },
      {
        app: "Outlook",
        ago: "2 h ago",
        day: "Today",
        words: 47,
        text: "Hi Sarah, thanks for sending the Q3 plan over. The launch date moving to the 14th works for us. I'll confirm owners for each workstream by Friday.",
      },
      {
        app: "Notion",
        ago: "Yesterday, 18:40",
        day: "Yesterday",
        words: 38,
        text: "Ideas for the redesign: dark by default, one accent colour, dot charts for the stats, and a load-in when the window opens.",
      },
    ],
    recentMeetings: [
      {
        title: "Weekly sync with Sarah",
        when: "Today, 09:30",
        duration: "32 min",
        people: ["Sarah Lee", "Tom Ng", "Me"],
        notes: "Enhanced notes ready",
        summary: "Q3 launch moves to the 14th so the Kraków team gets one more week.",
      },
      {
        title: "Design review: Wren Home",
        when: "Yesterday, 16:00",
        duration: "47 min",
        people: ["Priya Shah", "Me"],
        notes: "Enhanced notes ready",
        summary: "Picked dark as the default theme. Dot charts for Stats.",
      },
      {
        title: "Call with the Mac beta testers",
        when: "Mon 30 Nov, 19:15",
        duration: "58 min",
        people: ["Laura", "Lord", "Ben", "Me"],
        notes: "Transcript only",
        summary: "Keychain prompt after updates is fixed in 0.1.14.",
      },
      {
        title: "1:1 with Tom",
        when: "Fri 27 Nov, 11:00",
        duration: "24 min",
        people: ["Tom Ng", "Me"],
        notes: "Enhanced notes ready",
        summary: "Tom takes over the release checklist from next week.",
      },
    ],
  };
})();
