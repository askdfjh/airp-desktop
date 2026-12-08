const targets = await (await fetch("http://127.0.0.1:9222/json")).json();
const page = targets.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pend = new Map();
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await new Promise((r) => ws.addEventListener("open", r));
const ev = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }); return r.result?.result?.value; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const snap = () => ev(`JSON.stringify({
  htmlVar: document.documentElement.style.getPropertyValue('--reader-font'),
  computed: getComputedStyle(document.documentElement).getPropertyValue('--reader-font').slice(0,60),
  serifFont: document.querySelector('.nx-msg-text--serif') ? getComputedStyle(document.querySelector('.nx-msg-text--serif')).fontFamily.slice(0,60) : null,
  pFont: document.querySelector('.nx-novel-p') ? getComputedStyle(document.querySelector('.nx-novel-p')).fontFamily.slice(0,60) : null,
  inline: document.querySelector('.nx-msg-text--serif')?.getAttribute('style'),
})`);

await ev(`document.querySelector('.nx-continue')?.click()`);
await sleep(2000);
console.log("in chat:", await snap());

await ev(`document.querySelector('.nx-chat-head-acts button')?.click()`);
await sleep(600);
console.log("sheet open:", await ev(`!!document.querySelector('.nx-readsheet')`));
console.log("click kai:", await ev(`(() => { const s=document.querySelector('.nx-readsheet'); if(!s) return 'no-sheet'; const b=[...s.querySelectorAll('.nx-readsheet-seg button')].find(x=>x.textContent.trim()==='楷体'); if(!b) return 'no-btn'; b.click(); return 'ok'; })()`));
await sleep(900);
console.log("after kai:", await snap());

console.log("click serif:", await ev(`(() => { const s=document.querySelector('.nx-readsheet'); if(!s) return 'no-sheet'; const b=[...s.querySelectorAll('.nx-readsheet-seg button')].find(x=>x.textContent.trim()==='宋体'); if(!b) return 'no-btn'; b.click(); return 'ok'; })()`));
await sleep(900);
console.log("after serif:", await snap());
ws.close();
