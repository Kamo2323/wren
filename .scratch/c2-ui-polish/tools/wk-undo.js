const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 100 && !document.querySelector(".pill__action"); i++) await sleep(100);
await sleep(800);
const probe = (el, before) => { const p = document.createElement("span"); p.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline"; before ? el.insertBefore(p, el.firstChild) : el.appendChild(p); const y = p.getBoundingClientRect().top; p.remove(); return y; };
const text = document.querySelector(".pill__text"), btn = document.querySelector(".pill__action");
const r = (el) => { const range = document.createRange(); range.selectNodeContents(el); const b = range.getBoundingClientRect(); return [+b.top.toFixed(2), +b.bottom.toFixed(2)]; };
return JSON.stringify({ learnedBaseline: probe(text, true), undoBaseline: probe(btn, false), learnedText: r(text.firstChild), undoText: r(btn), dpr: devicePixelRatio });
