const res = await fetch("http://127.0.0.1:9222/json");
const page = (await res.json()).find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
ws.addEventListener("message", (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (expr) => (await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await new Promise((r) => ws.addEventListener("open", r));

const open = await evaluate(`(() => {
  const btns = [...document.querySelectorAll('.nx-iconbtn')].filter(b => (b.getAttribute('aria-label')||'') === '更多');
  if (!btns.length) return 'none';
  btns[0].click();
  return btns.length + ':clicked';
})()`);
await wait(900);
const state = await evaluate(`(() => {
  const sheet = document.querySelector('.nx-actionsheet');
  const mask = document.querySelector('.nx-sheetmask');
  return {
    sheet: !!sheet,
    mask: !!mask,
    rows: [...document.querySelectorAll('.nx-actionsheet-row')].map(b => b.textContent.trim()),
    html: document.querySelector('.nx-sheetmask')?.innerHTML.slice(0, 200) || '',
  };
})()`);
console.log(open, JSON.stringify(state, null, 2));
const shot = await send("Page.captureScreenshot", { format: "png" });
const fs = await import("node:fs");
fs.writeFileSync("docs/ui/screens/android-safe/14-ui-batch7-actionsheet.png", Buffer.from(shot.result.data, "base64"));
ws.close();
