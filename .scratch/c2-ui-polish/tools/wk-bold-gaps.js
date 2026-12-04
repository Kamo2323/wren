const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const st = document.createElement("style");
st.textContent = "*,*::before,*::after{animation:none!important;transition:none!important}" + "";
document.head.appendChild(st);
for (let i = 0; i < 100 && !document.querySelector(".meeting-card"); i++) await sleep(100);
[...document.querySelectorAll(".meeting-card")].find((c) => c.textContent.includes("Weekly sync with Sarah")).click();
for (let i = 0; i < 100 && !document.querySelector(".mdoc__scroll"); i++) await sleep(100);
await document.fonts.ready;
const text = "The team agreed to move the Q3 launch from the 7th to the ";
const res = {};
for (const [tab, sel, tag] of [["Enhanced", ".enh-body .mdoc__col", "strong"], ["My notes", ".notes-content .ProseMirror", "strong"], ["Transcript", ".tline__text", "span"]]) {
  [...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent.includes(tab)).click();
  for (let i = 0; i < 50 && !document.querySelector(sel); i++) await sleep(100);
  await sleep(300);
  const host = document.querySelector(sel);
  if (!host) { res[tab] = "no " + sel; continue; }
  const p = document.createElement(sel === ".tline__text" ? "span" : "p");
  p.append(text);
  const s = document.createElement(tag); s.textContent = "14th"; if (tag === "span") s.className = "tline__tag";
  p.append(s);
  sel === ".tline__text" ? host.replaceChildren(p) : host.prepend(p);
  const r = document.createRange(); r.setStart(p.firstChild, text.length - 1); r.setEnd(p.firstChild, text.length);
  const sp = r.getBoundingClientRect(); const sr = s.getBoundingClientRect();
  const cs = getComputedStyle(p);
  res[tab] = { space: +(sp.width).toFixed(2), strongFromSpace: +(sr.left - sp.left).toFixed(2), font: cs.fontSize + " " + cs.fontWeight + " ls " + cs.letterSpacing };
  p.remove();
}
return JSON.stringify(res);
