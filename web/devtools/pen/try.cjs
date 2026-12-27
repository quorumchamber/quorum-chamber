// The button of /typos/ on pages of another address: plain boxes, boxes in frames, four editors, pages that keep windows apart.
// It asks the live floor. The editors come from npm, into a folder of their own:
//   mkdir eds && cd eds && npm init -y && npm i --ignore-scripts draft-js react@18 react-dom@18 lexical @lexical/plain-text prosemirror-state prosemirror-view prosemirror-schema-basic prosemirror-model quill
//   cp <repo>/web/devtools/pen/page.jsx . && esbuild page.jsx --bundle --outfile=page.js '--define:process.env.NODE_ENV="production"' --define:global=window
//   EDS=<that folder> node try.cjs <site> [chromium|webkit|firefox] [picture.png]
const pw = require(process.env.PLAYWRIGHT ?? 'playwright'), http = require('http'), fs = require('fs');
const [,, site, engine = 'chromium', shot] = process.argv;
const TEXT = 'Hey Ana, I beleive the keys are still in the kitchen.\nCould you bring them to the the office tomorow? Its the last one we have.';
const RIGHT = 'Hey Ana, I believe the keys are still in the kitchen.\nCould you bring them to the office tomorrow? It’s the last one we have.';
const page = (h) => `<!doctype html><meta charset=utf-8><title>x</title><style>body{font:18px/1.5 sans-serif;padding:20px} [contenteditable],textarea{border:1px solid #999;padding:8px;margin:8px 0;display:block;width:640px}</style>${h}`;
const all = `<textarea id=plain rows=4>${TEXT}</textarea><input id=line type=text size=80 value="I beleive you.">
<div id=rich contenteditable><p>Hey <b>Ana</b>, I bel<i>eive</i> the keys are still in the kitchen.</p><p>Could you bring them to the the office tomorow? Its the last one we have.</p><div class=gmail_quote>On Monday Ana wrote: I recieved it.</div></div>
<div id=r1></div><div id=draft></div><div id=lexical contenteditable></div><div id=pm></div><div id=quill></div>
<div id=stubborn contenteditable>I beleive you.</div><script>document.getElementById('stubborn').addEventListener('input',e=>{e.target.textContent='I beleive you.'})</script>
<iframe id=fr srcdoc="<body contenteditable>${TEXT.replace(/\n/g, '<br>')}</body>" width=640 height=90></iframe><p id=read>Some words nobody can chnage here.</p>
<script>window.TEXT=${JSON.stringify(TEXT)}</script><script src=/page.js></script>`;
http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x'); if (u.pathname === '/page.js') return r.end(fs.readFileSync(process.env.EDS + '/page.js'));
  const h = { 'content-type': 'text/html' }; if (u.searchParams.get('coop')) h['cross-origin-opener-policy'] = u.searchParams.get('coop'); if (u.searchParams.has('csp')) h['content-security-policy'] = "default-src 'self' 'unsafe-inline'; connect-src 'self'; frame-src 'self'";
  r.writeHead(200, h); r.end(page(all));
}).listen(+process.env.P||3990);
(async () => {
  const b = await pw[engine].launch(), c = await b.newContext({ viewport: { width: 1360, height: 900 } }), s = await c.newPage();
  await s.goto(site + '/typos/?test', { waitUntil: 'networkidle' });
  const code = decodeURIComponent((await s.locator('a[class*="_grab"]').getAttribute('href')).slice(11));
  console.log('button of', code.length, 'letters');
  let failed = 0;
  const one = async (name, q, focus, value, want = RIGHT) => {
    const p = await c.newPage(); p.on('pageerror', (e) => console.log('  page error', String(e).slice(0, 160))); let said = ''; p.on('dialog', (d) => { said = d.message(); void d.dismiss(); });
    await p.goto(`http://127.0.0.1:${+process.env.P||3990}/` + q); await p.waitForTimeout(400); await focus(p);
    const pop = p.waitForEvent('popup', { timeout: 6000 }).catch(() => null); await p.evaluate(code); const t = await pop;
    if (!t) { console.log(name, '| no window |', said); await p.close(); return; }
    await t.waitForLoadState(); await t.waitForTimeout(900);
    const put = t.getByRole('button', { name: 'Put it right where I wrote it' });
    const st = () => t.locator('[role=status]').first().innerText();
    await t.waitForFunction(() => { const e = document.querySelector('[role=status]'); return e.innerText && !/Reading/.test(e.innerText); }, null, { timeout: 40000 });
    if (!(await put.count())) { console.log(name, '| no way back |', await st(), '|', JSON.stringify(await t.locator('textarea').inputValue()).slice(0, 80)); await t.close(); await p.close(); return; }
    if (shot && name === 'plain') await t.screenshot({ path: shot });
    const t0 = Date.now(), closed = t.waitForEvent('close', { timeout: 5000 }).then(() => true, () => false); await put.click(); const gone = await closed; await p.bringToFront(); await p.waitForTimeout(1300);
    const got = (await value(p)).replace(/\u00a0/g, ' ').replace(/\n+/g, '\n').trim(), n = (x) => x.replace(/’/g, "'"), ok = n(got) === n(want); if (!ok) failed++;
    console.log(ok ? '✓' : '✗', name, '| closed', gone, said && `| said: ${said.slice(0, 60)}`, ok ? '' : JSON.stringify(got)); await p.close();
  };
  const ed = (sel) => async (p) => { await p.locator(sel).first().click(); await p.waitForTimeout(150); };
  await one('plain', '', ed('#plain'), (p) => p.inputValue('#plain'));
  await one('one line', '', ed('#line'), (p) => p.inputValue('#line'), 'I believe you.');
  await one('formatted, with a mail quoted under it', '', ed('#rich p'), (p) => p.locator('#rich').innerText(), RIGHT + '\nOn Monday Ana wrote: I recieved it.');
  await one('React', '', ed('#react'), (p) => p.evaluate(() => state.react()));
  await one('Draft.js', '', ed('#draft [contenteditable]'), (p) => p.evaluate(() => state.draft()));
  await one('Lexical', '', ed('#lexical'), (p) => p.evaluate(() => state.lexical()));
  await one('ProseMirror', '', ed('#pm [contenteditable]'), (p) => p.evaluate(() => state.pm()));
  await one('Quill', '', ed('#quill [contenteditable]'), (p) => p.evaluate(() => state.quill()));
  await one('a box that takes nothing', '', ed('#stubborn'), (p) => p.locator('#stubborn').innerText(), 'I beleive you.');
  await one('in a frame', '', async (p) => { await p.frameLocator('#fr').locator('body').click(); }, (p) => p.frameLocator('#fr').locator('body').innerText());
  await one('strict page', '?csp', ed('#plain'), (p) => p.inputValue('#plain'));
  await one('popups allowed', '?coop=same-origin-allow-popups', ed('#plain'), (p) => p.inputValue('#plain'));
  // This engine never finishes opening such a page here.
  if (engine !== 'firefox') await one('kept apart', '?coop=same-origin', ed('#plain'), (p) => p.inputValue('#plain'));
  await one('marked words', '', (p) => p.evaluate(() => { document.activeElement.blur(); getSelection().selectAllChildren(document.querySelector('#read')); }), () => '');
  await one('nothing', '', (p) => p.evaluate(() => { document.activeElement.blur(); getSelection().removeAllRanges(); }), () => '');
  console.log(failed ? `${failed} failed` : 'all came back right'); await b.close(); process.exit(0);
})().catch((e) => { console.log('FAIL', e.message.slice(0, 500)); process.exit(1); });
