// node test/bridge.test.js – checks assets/bridge.js in Chromium with the frame layout Apps Script uses.
const { chromium } = require('playwright'), fs = require('fs'), path = require('path'), assert = require('assert');
const js = fs.readFileSync(path.join(__dirname, '../assets/bridge.js'), 'utf8');
(async () => {
  const b = await chromium.launch(), c = await b.newContext(), calls = [];
  await c.exposeFunction('__call', (...a) => { calls.push(a); });
  await c.addInitScript(`if (location.protocol === 'https:') { window.LMApp = {}; for (const k of ['save','saveFailed','printPopup','printHtml']) LMApp[k] = (...a) => { window.__call(k, ...a); }; ${js} }`);
  await c.route('**/*', r => {
    const u = r.request().url();
    const html = u.startsWith('https://script.google.com') ? '<iframe src="https://n-x-script.googleusercontent.com/panel" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads"></iframe>'
      : u.endsWith('/panel') ? '<iframe id="u" src="about:blank"></iframe><script>const d=document.getElementById("u").contentWindow.document;d.open();d.write("<body><h1>Report</h1><input id=q><script>1<\\/script></body>");d.close()</script>' : '';
    r.fulfill({ contentType: 'text/html', body: html });
  });
  const p = await c.newPage(); await p.goto('https://script.google.com/exec'); await p.waitForTimeout(1200);
  const f = p.frames().find(x => x.parentFrame() && x.parentFrame().parentFrame());
  const wait = async k => { for (let i = 0; i < 40; i++) { const x = calls.find(y => y[0] === k); if (x) return x; await p.waitForTimeout(50); } throw new Error('no ' + k + ' ' + JSON.stringify(calls)); };
  await f.evaluate(() => { document.getElementById('q').value = 'typed'; window.print(); });
  const h = (await wait('printHtml'))[1];
  assert(h.includes('Report') && h.includes('value="typed"') && !h.includes('<script'));
  await f.evaluate(() => { const w = window.open('', '_blank'); w.document.open(); w.document.write('<p>letter</p>'); w.document.close(); setTimeout(() => w.print(), 100); });
  await wait('printPopup');
  await f.evaluate(() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['hello'])); a.download = 'x.csv'; document.body.appendChild(a); a.click(); a.remove(); });
  assert.deepEqual((await wait('save')).slice(1), ['x.csv', 'aGVsbG8=']);
  console.log('bridge ok'); await b.close();
})().catch(e => { console.error(e); process.exit(1); });
