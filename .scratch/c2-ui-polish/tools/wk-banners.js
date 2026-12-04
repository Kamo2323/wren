const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 100 && !document.querySelector(".meeting-card"); i++) await sleep(100);
const card = [...document.querySelectorAll(".meeting-card")].find((c) => c.textContent.includes("Weekly sync with Sarah"));
card.click();
for (let i = 0; i < 100 && !document.querySelector(".mdoc__scroll"); i++) await sleep(100);
await sleep(1500);
const s = document.querySelector(".main-scroll");
const mv = document.querySelector(".meeting-view");
return JSON.stringify({ inner: [innerWidth, innerHeight], banners: [...document.querySelectorAll(".main-scroll > .banner-wrap")].map((b) => Math.round(b.getBoundingClientRect().height)), overflow: s.scrollHeight - s.clientHeight, meeting: Math.round(mv.getBoundingClientRect().height), scrollbarW: s.offsetWidth - s.clientWidth });
