const targets = await (await fetch("http://127.0.0.1:9222/json")).json();
const page = targets.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pend = new Map();
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await new Promise((r) => ws.addEventListener("open", r));
const ev = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }); return r.result?.result?.value; };
console.log(await ev(`(() => {
  const btns=[...document.querySelectorAll('button')].filter(b=>b.textContent.trim().length<6 && b.textContent.trim().length>0);
  return JSON.stringify({ rail: !!document.querySelector('.nr-rail-nav'), tabbar: !!document.querySelector('.nx-tabbar'), labels: btns.map(b=>b.textContent.trim()).slice(0,30), w: innerWidth });
})()`));
ws.close();
