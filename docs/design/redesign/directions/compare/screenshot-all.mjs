import { launchEdge } from "file:///C:/Wren/scripts/lib/browser.mjs";
const out = process.argv[2] ?? "C:/Wren/docs/design/redesign/directions/compare"; // node docs/design/redesign/directions/compare/screenshot-all.mjs
const b = await launchEdge();
for (const d of ["a","b","c","d"]) for (const theme of ["dark","light"]) {
  const p = await b.newPage({ viewport: { width: 1200, height: 800 } });
  const errs = []; p.on("pageerror", e => errs.push(String(e))); p.on("console", m => { if (m.type()==="error") errs.push(m.text()); });
  await p.goto(`file:///C:/Wren/docs/design/redesign/directions/${d}/home.html?noanim=1&bar=0&theme=${theme}&os=mac&size=1200`);
  await p.waitForTimeout(1800);
  await p.screenshot({ path: `${out}/${d}-${theme}.png` });
  console.log(d, theme, errs.length ? errs : "ok");
  await p.close();
}
await b.close();
