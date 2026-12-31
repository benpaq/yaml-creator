// Run by the build on Windows. Finds the update pop-up in an old copy of the app and clicks "Update now", like a person would.
//   node test/app/update-check.mjs ask 12     waits for the pop-up offering build 12, then clicks
//   node test/app/update-check.mjs none       waits for the page, then checks there's no pop-up
const [want, build] = process.argv.slice(2), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function run(js) {
  const page = (await (await fetch('http://127.0.0.1:9333/json')).json()).find((p) => p.url.startsWith('https://app.yaml-creator.example/'));
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, no) => { socket.onopen = ok; socket.onerror = no; });
  const answer = new Promise((ok) => { socket.onmessage = (m) => ok(JSON.parse(m.data).result?.result?.value); });
  socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: js } }));
  const value = await answer; socket.close(); return value;
}
const until = async (js, seconds) => { let last; for (let i = 0; i < seconds; i++) { try { last = await run(js); if (last) return last; } catch (e) { last = e.message ?? 'no page'; } await sleep(1000); } throw new Error(`Gave up waiting: ${last}`); };
if (want === 'ask') {
  let text = await until(`document.querySelector('.update')?.innerText`, 60);
  // GitHub can go on naming the release before this one for a little while, so look again before calling it wrong.
  for (let i = 0; i < 12 && !text.includes(`Build ${build} `); i++) {
    console.log(`Offered something else, looking again: ${text.replace(/\s+/g, ' ').slice(0, 60)}`);
    await sleep(5000);
    await run(`[...document.querySelectorAll('.update button')].find((b) => b.textContent === 'Later')?.click()`);
    await run(`location.reload()`); await sleep(2000);
    text = await until(`document.querySelector('.update')?.innerText`, 60);
  }
  console.log(text);
  if (!text.includes(`Build ${build} `)) throw new Error(`It should offer build ${build}`);
  if (process.argv[4] === 'click') { await run(`document.querySelector('.update .main').click()`); console.log('Clicked Update now'); }
} else {
  await until(`document.querySelector('header')?.innerText`, 60); await sleep(8000);
  const text = await run(`document.querySelector('.update')?.innerText ?? ''`);
  if (text) throw new Error(`There shouldn't be a pop-up: ${text}`);
  console.log('Up to date, no pop-up');
}
process.exit(0);
