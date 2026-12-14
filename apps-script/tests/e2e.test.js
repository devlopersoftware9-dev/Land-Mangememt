// End-to-end test of the Apps Script backend in Node with in-memory mocks of
// Run:  node apps-script/tests/e2e.test.js apps-script
// SpreadsheetApp / Gmail / Cache / Lock / Utilities.
const fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto');
const dir = process.argv[2];

// ---------------- mocks
class Range {
  constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
  setValues(v) { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) this.sh.set(this.r + i, this.c + j, v[i][j]); return this; }
  setValue(v) { this.sh.set(this.r, this.c, v); return this; }
  getValue() { const row = this.sh.rows[this.r - 1] || []; return row[this.c - 1] === undefined ? '' : row[this.c - 1]; }
  getValues() { const out = []; for (let i = 0; i < this.nr; i++) { const row = this.sh.rows[this.r - 1 + i] || []; out.push(Array.from({ length: this.nc }, (_, j) => row[this.c - 1 + j] === undefined ? '' : row[this.c - 1 + j])); } return out; }
  getDisplayValues() { return this.getValues().map(r => r.map(String)); }
  setNumberFormat() { return this; } setFontWeight() { return this; } setBackground() { return this; } setFontColor() { return this; }
}
class Sheet {
  constructor(name) { this.name = name; this.rows = []; }
  set(r, c, v) { while (this.rows.length < r) this.rows.push([]); this.rows[r - 1][c - 1] = v; }
  getDataRange() { const w = Math.max(1, ...this.rows.map(r => r.length)); return { getValues: () => this.rows.map(r => Array.from({ length: w }, (_, i) => r[i] === undefined ? '' : r[i])) }; }
  getRange(r, c, nr, nc) { return new Range(this, r, c, nr || 1, nc || 1); }
  getLastRow() { return this.rows.length; }
  appendRow(v) { this.rows.push(v.slice()); }
  deleteRow(r) { this.rows.splice(r - 1, 1); }
  getMaxColumns() { return 50; } getMaxRows() { return 1000; } setFrozenRows() {} clearContents() { this.rows = []; }
  clear() { this.rows = []; } getSheetId() { return this.name.length; } getLastColumn() { return Math.max(0, ...this.rows.map(r => r.length)); } insertColumnsAfter() {} insertRowsAfter() {}
}
const sheets = {};
const ss = {
  getSheetByName: n => sheets[n] || null,
  insertSheet: n => (sheets[n] = new Sheet(n)),
  getSheets: () => Object.values(sheets), setSpreadsheetTimeZone() {}, getName: () => 'Land Management RG2', getUrl: () => 'https://docs.google.com/spreadsheets/d/APP/edit',
};
const sent = [];
const cache = {};
const pad = n => String(n).padStart(2, '0');
const ctx = {
  console,
  SpreadsheetApp: { getActive: () => ss, flush() {}, ProtectionType: { SHEET: 'S' } },
  Utilities: {
    formatDate: (d, tz, f) => { const x = new Date(d.getTime() + 5 * 3600e3); return f.replace('yyyy', x.getUTCFullYear()).replace('MM', pad(x.getUTCMonth() + 1)).replace('dd', pad(x.getUTCDate())).replace('HH', pad(x.getUTCHours())).replace('mm', pad(x.getUTCMinutes())).replace('ss', pad(x.getUTCSeconds())); },
    computeDigest: (a, s) => Array.from(crypto.createHash('sha256').update(s, 'utf8').digest()).map(b => b > 127 ? b - 256 : b),
    DigestAlgorithm: { SHA_256: 1 }, Charset: { UTF_8: 1 },
    getUuid: () => crypto.randomUUID(), sleep() {},
    newBlob: (data, type, name) => ({ data: typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data), type, name, getBytes() { return this.data; }, getName() { return this.name; } }),
    zip: (blobs, name) => {
      const d = fs.mkdtempSync(path.join(require('os').tmpdir(), 'xz-'));
      blobs.forEach(b => { const f = path.join(d, b.name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b.data); });
      require('child_process').execSync('zip -qrX out.zip ' + blobs.map(b => JSON.stringify(b.name)).join(' '), { cwd: d });
      return { data: fs.readFileSync(path.join(d, 'out.zip')), name, getBytes() { return this.data; }, getName() { return this.name; } };
    },
  },
  CacheService: { getScriptCache: () => ({ put: (k, v) => cache[k] = v, get: k => cache[k] || null, remove: k => delete cache[k] }) },
  LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  GmailApp: { sendEmail: (to, subject, body, opts) => sent.push({ to, subject, body, opts }) },
  ScriptApp: { getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/X/exec' }),
    _t: [], getProjectTriggers() { return this._t; }, deleteTrigger(t) { this._t = this._t.filter(x => x !== t); },
    newTrigger(h) { const self = this, spec = { h }; const b = { timeBased: () => b, atHour: x => (spec.hour = x, b), nearMinute: () => b, everyDays: () => b, inTimezone: () => b,
      everyMinutes: () => b, everyHours: () => b, create: () => { const t = { getHandlerFunction: () => h, spec }; self._t.push(t); return t; } }; return b; } },
  Session: { getEffectiveUser: () => ({ getEmail: () => 'office@gmail.com' }), getScriptTimeZone: () => 'Asia/Karachi' },
  HtmlService: {},
};
vm.createContext(ctx);
for (const f of ['Core.gs', 'Db.gs', 'Auth.gs', 'Expense.gs', 'Parser.gs', 'Plots.gs', 'Registry.gs', 'Approval.gs', 'Views.gs', 'Setup.gs', 'Import.gs', 'AutoBackup.gs', 'MapContext.gs', 'MapData.gs', 'SiteMap.gs', 'Notices.gs', 'DbView.gs']) {
  vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), ctx, { filename: f });
}

// ---------------- setup (without UI / protections / triggers)
vm.runInContext(`
  Object.keys(SCHEMA).forEach(function (n) { var sh = SpreadsheetApp.getActive().insertSheet(n); sh.getRange(1,1,1,SCHEMA[n].length).setValues([SCHEMA[n]]); });
  Db.setSetting('director_email','irfanbayg@gmail.com'); Db.setSetting('approval_cc','RGOFFICER1@gmail.com');
  Db.insertMany('Rates', DEFAULT_RATES.map(function (r) { return { code:r.code,label:r.label,label_ur:r.label_ur,payer:r.payer,calc_type:r.calc_type,
    rate:r.rate!==undefined?r.rate:'', non_filer_rate:r.non_filer_rate!==undefined?r.non_filer_rate:'', fixed_amount:r.fixed_amount||0,
    params:r.params?JSON.stringify(r.params):'', receipt:r.receipt!==false, default_on:r.default_on!==false, sort:r.sort, is_active:true }; }));
  var seeded = seedRg2();
  var adminMsg = ensureAdmin();
`, ctx);
let failures = 0;
const ok = (cond, msg) => { if (!cond) { failures++; console.log('FAIL', msg); } else console.log('ok  ', msg); };
ok(/RG2: 297 new plots/.test(ctx.seeded), ctx.seeded);
const pw = /password: (\S+)/.exec(ctx.adminMsg)[1];

const api = (tok, a, p) => { const r = ctx.api(tok, a, p); if (!r.ok) throw new Error(a + ' -> ' + r.code + ' ' + JSON.stringify(r.params)); return r.data; };
const apiErr = (tok, a, p) => ctx.api(tok, a, p);

// login + users
ok(!apiErr(null, 'login', { email: 'office@gmail.com', password: 'wrong' }).ok, 'wrong password rejected');
const admin = api(null, 'login', { email: 'office@gmail.com', password: pw }).token;
api(admin, 'saveUser', { name: 'M Ilyas', email: 'ilyas@x.com', role: 'accounts', department: 'Accounts', password: 'password123' });
api(admin, 'saveUser', { name: 'Land Mgr', email: 'land@x.com', role: 'land_management', password: 'password123' });
api(admin, 'saveUser', { name: 'RG Officer', email: 'officer@x.com', role: 'registry_officer', password: 'password123' });
const acc = api(null, 'login', { email: 'ilyas@x.com', password: 'password123' }).token;
const lm = api(null, 'login', { email: 'land@x.com', password: 'password123' }).token;
const ro = api(null, 'login', { email: 'officer@x.com', password: 'password123' }).token;

// front desk: enters sales and demands; only accounts clears payment
api(admin, 'saveUser', { name: 'Front Desk', email: 'desk@x.com', role: 'front_desk', password: 'password123' });
const fd = api(null, 'login', { email: 'desk@x.com', password: 'password123' }).token;
{
  const pm = api(admin, 'getPermissions', {}).map, rm = api(fd, 'roleMap', {});
  ok(pm.sell.join() === 'front_desk' && pm.fard_demand.join() === 'front_desk' && pm.payment_clear.join() === 'accounts', 'default: front desk sells + demands, accounts clears payment');
  ok(rm.roles.includes('front_desk') && rm.map.sell.includes('front_desk'), 'role chart readable by staff');
  const pb = api(admin, 'plots', { project_id: api(admin, 'bootstrap', {}).projects[0].id }).rows.find(p => p.sale_status === 'available' && p.plot_no === '21.30');
  const cx = api(fd, 'saveCustomer', { name: 'Desk Buyer', cnic: '33100-9999999-1' });
  ok(!apiErr(api(null, 'login', { email: 'ilyas@x.com', password: 'password123' }).token, 'sell', { plot_id: pb.id, customer_id: cx, date: '2026-01-05' }).ok, 'accounts cannot enter a sale (front desk does)');
  api(fd, 'sell', { plot_id: pb.id, customer_id: cx, date: '2026-01-05' });
  ok(!apiErr(fd, 'clearPayment', { plot_id: pb.id, date: '2026-01-06' }).ok, 'front desk cannot clear payment');
  const cs = api(admin, 'plotAction', { op: 'cancelSale', plot_ids: [pb.id], date: '2026-01-07' });
  { const k = api(admin, 'rcList', { project_id: api(admin, 'bootstrap', {}).projects[0].id }).find(x => x.plot_no === '21.30');
    ok(k && k.state === 'separate' && k.reason === 'cancelled', 'cancelled sale: kept apart in reconciliation, no letter: ' + JSON.stringify(k && [k.state, k.reason])); }
  ok(api(admin, 'plots', { project_id: api(admin, 'bootstrap', {}).projects[0].id }).rows.find(p => p.id === pb.id).sale_status === 'available', 'test sale undone: ' + JSON.stringify(cs).slice(0, 120));
}
// the rest of this test runs the whole flow with one accounts login, so give accounts the front-desk steps too
{ const pm = api(admin, 'getPermissions', {}).map;
  ok(['fard_received', 'hand_over_fard', 'client_registry', 'registry_done'].every(k => pm[k].join() === 'land_management') && pm.record_in_office.join() === 'accounts' && pm.hand_over.join() === 'accounts' && pm.customers.join() === 'front_desk'
    && !Object.keys(pm).some(k => !['map', 'see_name', 'see_phone', 'see_cnic', 'see_amount'].includes(k) && pm[k].includes('registry_officer')), 'default: 3 designations, one owner per step, no registry officer steps');
  ['sell', 'fard_demand', 'transfer', 'construction', 'customers'].forEach(k => pm[k] = pm[k].concat('accounts'));
  // the old registry-officer flow below still runs with the officer login
  Object.assign(pm, { fard_received: ['registry_officer'], hand_over_fard: ['registry_officer', 'accounts'], client_registry: ['accounts', 'registry_officer'], registry_done: ['registry_officer'], record_in_office: ['accounts', 'registry_officer'], hand_over: ['accounts', 'registry_officer'] });
  api(admin, 'savePermissions', { map: pm }); }

const boot = api(acc, 'bootstrap', {});
const pid = boot.projects[0].id;
const plots = api(acc, 'plots', { project_id: pid }).rows;
ok(plots.length === 297 && plots[0].plot_no === '21.03' && plots.some(p => p.plot_no === '21.20') && plots.some(p => p.plot_no === 'P.01'), 'plots listed, natural order, "21.20" kept as text');
const plot = plots.find(p => p.plot_no === '21.24');
ok(!apiErr(acc, 'savePlot', { id: plot.id, size_marla: 5 }).ok, 'accounts cannot edit plot details (admin only)');
api(admin, 'savePlot', { id: plot.id, size_marla: '6.25', category: 'residential' });

// customers + sale
const c1 = api(acc, 'saveCustomer', { name: 'Shakeel Ahmad', father_name: 'Ahmad Din', cnic: '33100-1234567-1', is_filer: 'TRUE' });
const c2 = api(acc, 'saveCustomer', { name: 'Bilal', cnic: '33100-7654321-1' });
ok(!apiErr(acc, 'saveCustomer', { name: 'X', cnic: '33100-1234567-1' }).ok, 'duplicate CNIC blocked');
api(acc, 'sell', { plot_id: plot.id, customer_id: c2, date: '2026-01-10' });
api(acc, 'transfer', { plot_id: plot.id, customer_id: c1, date: '2026-03-01', reference: 'TR-1' });
ok(!apiErr(acc, 'createDemand', { plot_id: plot.id, mode: 'company_managed', demand_date: '2026-11-21', maliyat: 3100000 }).ok, 'demand blocked before payment clear');
api(acc, 'clearPayment', { plot_id: plot.id, date: '2026-11-01' });

// land + intiqals (two intiqals combined)
api(lm, 'savePurchase', { project_id: pid, seller_name: 'Qamar Uz Zaman', kanal: 10 });
api(lm, 'saveIntiqal', { project_id: pid, intiqal_no: '1001', holder_name: 'Qamar Uz Zaman', holder_is_filer: 'TRUE', marla: 4 });
api(lm, 'saveIntiqal', { project_id: pid, intiqal_no: '1002', holder_name: 'Qamar Uz Zaman', holder_is_filer: 'TRUE', marla: 10 });

// registry: company managed
const caseId = api(acc, 'createDemand', { plot_id: plot.id, mode: 'company_managed', demand_date: '2026-11-21', maliyat: 3100000 });
api(acc, 'registryStep', { case_id: caseId, step: 'send_fard_approval' });
let mail = sent[sent.length - 1];
ok(mail.to === 'irfanbayg@gmail.com' && /Fard Approval Request--Plot_21.24 RG2 6.25 Marla Maliyat Rs.3100000\/- \[APR-0001\]/.test(mail.subject), 'fard email: ' + mail.subject);
const link = /href="([^"]+d=approve[^"]+)"/.exec(mail.opts.htmlBody)[1];
const q = new URL(link).searchParams;
ok(!ctx.confirmDecision(q.get('a'), 'approve', 'badtoken').ok, 'bad token rejected');
ok(ctx.confirmDecision(q.get('a'), 'approve', q.get('t')).ok, 'director approved by link');
ok(!ctx.confirmDecision(q.get('a'), 'approve', q.get('t')).ok, 'link is single use');
ok(/Check & Review: Plot 21.24/.test(sent[sent.length - 1].subject), 'reviewers notified: ' + sent[sent.length - 1].subject);
let cs = api(acc, 'registryCase', { id: caseId });
ok(cs.case.status === 'fard_approval_review', 'case waits for our verify');
ok(!apiErr(lm, 'verifyApproval', { id: cs.approvals[0].id }).ok, 'land mgmt cannot verify');
api(acc, 'verifyApproval', { id: cs.approvals[0].id });

const ints = api(lm, 'land', { project_id: pid }).intiqals;
ok(!apiErr(lm, 'registryStep', { case_id: caseId, step: 'fard_jari', message: 'm', allocations: { [ints[0].id]: 1687.5 } }).ok, 'intiqal over-balance blocked');
api(lm, 'registryStep', { case_id: caseId, step: 'fard_jari', message: 'Fard jari karwayen', allocations: { [ints[0].id]: 1080, [ints[1].id]: 607.5 } });
api(ro, 'registryStep', { case_id: caseId, step: 'fard_received', fard_no: 'F-77', date: '2026-11-22' });

const prev = api(acc, 'expensePreview', { kind: 'registry_expense', maliyat: 3100000, area_marla: 6.25, buyer_is_filer: 'TRUE', seller_is_filer: 'TRUE' });
ok(prev.buyer_total === 127950 && prev.seller_total === 85250 && prev.grand_total === 213200, 'expense matches sheet: ' + prev.grand_total);
api(acc, 'registryStep', { case_id: caseId, step: 'expense_save', kind: 'registry_expense', maliyat: 3100000, area_marla: 6.25, buyer_is_filer: 'TRUE', seller_is_filer: 'TRUE' });
mail = sent[sent.length - 1];
ok(/Request Approval--Registery Exp Rs.213200\/- Plot_21.24 \[APR-0002\]/.test(mail.subject), 'expense email: ' + mail.subject);

// director replies by email
const auth = 'mx.google.com; dkim=pass header.i=@gmail.com; spf=pass smtp.mailfrom=irfanbayg@gmail.com; dmarc=pass';
ok(ctx.Approval.handleMessage({ message_id: 'm0', from_email: 'someone@x.com', subject: 'Re: ' + mail.subject, body: 'Approved', auth }) === 'unknown_sender', 'reply from other email ignored');
ok(ctx.Approval.handleMessage({ message_id: 'm1', from_email: 'irfanbayg@gmail.com', subject: 'Re: ' + mail.subject, body: 'Approved', auth: 'spf=fail' }) === 'not_authenticated', 'spoofed reply not trusted');
cs = api(acc, 'registryCase', { id: caseId });
ok(cs.approvals[0].status === 'needs_review', 'needs review after unverified reply');
ok(ctx.Approval.handleMessage({ message_id: 'm2', from_email: 'irfanbayg@gmail.com', subject: 'Re: ' + mail.subject, body: 'Approved\n\nOn Sat wrote:\n> Reject', auth }) === 'approved', 'clear director reply approved');
cs = api(acc, 'registryCase', { id: caseId });
ok(cs.case.status === 'expense_approval_review', 'case waits for verify');
api(acc, 'verifyApproval', { id: cs.approvals[0].id, remarks: 'ok' });
api(acc, 'registryStep', { case_id: caseId, step: 'expense_paid' });
api(ro, 'registryStep', { case_id: caseId, step: 'registry_done', registry_no: 'R-5521', registry_date: '2026-11-25', registry_office: 'Gojra' });
api(acc, 'registryStep', { case_id: caseId, step: 'record_in_office', date: '2026-11-26' });
api(acc, 'registryStep', { case_id: caseId, step: 'hand_over', date: '2026-11-28' });
cs = api(acc, 'registryCase', { id: caseId });
ok(cs.case.status === 'handed_over' && cs.case.seller_name === 'Qamar Uz Zaman', 'registry handed over');

let pv = api(acc, 'plot', { id: plot.id });
ok(pv.plot.sale_status === 'registered', 'plot registered');
api(acc, 'repurchase', { plot_id: plot.id, date: '2026-12-01', reference: 'BB-1' });
pv = api(acc, 'plot', { id: plot.id });
ok(pv.plot.sale_status === 'available' && !pv.plot.current_customer_id, 'repurchased -> available');
ok(pv.ownerships.map(o => o.holder || 'Company').join(' > ') === 'Company > Bilal > Shakeel Ahmad s/o Ahmad Din > Company', 'chain: ' + pv.ownerships.map(o => o.holder || 'Company').join(' > '));
ok(pv.events.map(e => e.event).join(',') === 'sold,transferred,payment_cleared,registry_started,registered,repurchased', 'events: ' + pv.events.map(e => e.event).join(','));
const land = api(lm, 'land', { project_id: pid });
ok(land.intiqals[0].balance === 0 && land.intiqals[1].balance === 2092.5, 'intiqal balances updated');
// edit / delete land records
const pur = land.purchases[0];
api(lm, 'savePurchase', { id: pur.id, project_id: pid, seller_name: 'Qamar Zaman', kanal: 12 });
let land2 = api(lm, 'land', { project_id: pid });
ok(land2.purchases.length === 1 && land2.purchases[0].seller_name === 'Qamar Zaman' && Number(land2.purchases[0].area_sqft) === 12 * 20 * 270, 'purchase edited: ' + JSON.stringify(land2.purchases[0].area_sqft));
ok(apiErr(lm, 'saveIntiqal', { id: land.intiqals[0].id, project_id: pid, intiqal_no: '1001', holder_name: 'Q', marla: 1 }).code === 'err.area_below_issued', 'intiqal area below issued blocked');
ok(apiErr(lm, 'deleteLand', { kind: 'intiqal', id: land.intiqals[0].id }).code === 'err.in_use', 'used intiqal cannot be deleted');
api(lm, 'saveIntiqal', { project_id: pid, intiqal_no: '1003', holder_name: 'Temp', land_purchase_id: pur.id, marla: 2 });
ok(apiErr(lm, 'deleteLand', { kind: 'purchase', id: pur.id }).code === 'err.in_use', 'linked purchase cannot be deleted');
const tmp = api(lm, 'land', { project_id: pid }).intiqals.find(i => i.intiqal_no === '1003');
api(lm, 'saveIntiqal', { id: tmp.id, project_id: pid, intiqal_no: '1003', holder_name: 'Temp2', marla: 3 });
ok(api(lm, 'land', { project_id: pid }).intiqals.find(i => i.id === tmp.id).holder_name === 'Temp2', 'intiqal edited');
api(lm, 'deleteLand', { kind: 'intiqal', id: tmp.id });
ok(!api(lm, 'land', { project_id: pid }).intiqals.some(i => i.id === tmp.id), 'unused intiqal deleted');
api(lm, 'saveParcel', { project_id: pid, type: 'road', name: 'Raasta X', marla: 5 });
const par = api(lm, 'land', { project_id: pid }).parcels.find(x => x.name === 'Raasta X');
api(lm, 'saveParcel', { id: par.id, project_id: pid, type: 'park', name: 'Park X', marla: 6 });
ok(api(lm, 'land', { project_id: pid }).parcels.find(x => x.id === par.id).name === 'Park X', 'parcel edited');
api(lm, 'deleteLand', { kind: 'parcel', id: par.id });
ok(!api(lm, 'land', { project_id: pid }).parcels.some(x => x.id === par.id), 'parcel deleted');
const dash = api(acc, 'dashboard', { project_id: pid });
ok(dash.byStatus.available === 297, 'dashboard counts');
{ const x = dash.sold, st = Object.keys(x.steps).reduce((a, k) => a + x.steps[k], 0), who = x.customers + x.via + x.stock.reduce((a, i) => a + i.n, 0);
  const sold = Object.keys(dash.byStatus).filter(k => k !== 'available' && k !== 'blocked').reduce((a, k) => a + dash.byStatus[k], 0);
  ok(x.total === sold && st === x.total && who === x.total, `dashboard total sold adds up both ways (${x.total}/${st}/${who})`); }
ok(!JSON.stringify(api(acc, 'approval', { id: cs.approvals[0].id })).includes('token_hash'), 'token hashes never sent to browser');
ok(api(acc, 'bootstrap', {}).unread > 0, 'in-app notifications recorded');

// Raasta A quick path + cancel
const p2 = plots.find(p => p.plot_no === '23.05');
api(admin, 'savePlot', { id: p2.id, size_marla: '5' });
api(acc, 'sell', { plot_id: p2.id, customer_id: c2, date: '2026-02-01' });
api(acc, 'clearPayment', { plot_id: p2.id, date: '2026-11-01' });
const case2 = api(acc, 'createDemand', { plot_id: p2.id, mode: 'client_self', demand_date: '2026-11-21', maliyat: 2500000 });
ok(!apiErr(acc, 'registryStep', { case_id: case2, step: 'cancel', reason: 'x' }).ok, 'only admin can cancel');
api(admin, 'registryStep', { case_id: case2, step: 'cancel', reason: 'client changed mind' });
ok(api(acc, 'plot', { id: p2.id }).plot.sale_status === 'payment_cleared', 'cancel returns plot to payment_cleared');

// payment pending: registry proceeds with director approval
const p3 = plots.find(p => p.plot_no === '23.06');
api(admin, 'savePlot', { id: p3.id, size_marla: '5' });
api(acc, 'sell', { plot_id: p3.id, customer_id: c2, date: '2026-02-01' });
ok(apiErr(acc, 'createDemand', { plot_id: p3.id, mode: 'company_managed', demand_date: '2026-11-22', maliyat: 2500000 }).code === 'err.payment_not_cleared', 'no pending tick -> blocked');
ok(apiErr(acc, 'createDemand', { plot_id: p3.id, mode: 'company_managed', demand_date: '2026-11-22', maliyat: 2500000, payment_pending: 'TRUE' }).code === 'err.pending_amount', 'pending amount required');
const case3 = api(acc, 'createDemand', { plot_id: p3.id, mode: 'company_managed', demand_date: '2026-11-22', maliyat: 2500000, payment_pending: 'TRUE', pending_amount: '500000', pending_remarks: 'balance by 30 Dec' });
let g3 = api(acc, 'plotGrid', { project_id: pid }).rows.find(r => r.id === p3.id);
ok(g3.sale_status === 'registry_in_process' && g3.pay_pending === true, 'pending plot in registry: ' + JSON.stringify(g3));
api(acc, 'registryStep', { case_id: case3, step: 'send_fard_approval' });
mail = sent[sent.length - 1];
ok(/^PAYMENT PENDING Rs.500000\/- -- Fard Approval Request--Plot_23.06/.test(mail.subject), 'pending subject: ' + mail.subject);
ok(/Payment Pending: Rs. 500,000\/-/.test(mail.opts.htmlBody) && /proceeding with its registry/.test(mail.opts.htmlBody) && /balance by 30 Dec/.test(mail.opts.htmlBody), 'pending box in email');
api(acc, 'clearPayment', { plot_id: p3.id, date: '2026-12-15' });
g3 = api(acc, 'plotGrid', { project_id: pid }).rows.find(r => r.id === p3.id);
ok(g3.sale_status === 'registry_in_process' && g3.pay_pending === false, 'payment cleared later, registry continues');
const cv3 = api(acc, 'registryCase', { id: case3 });
ok(cv3.case.pending_amount === '500000', 'case keeps pending record');

// partial registry: 5 M plot, fard jari for 3 M only -> 2 M pending -> second registry for the rest
const p4 = plots.find(p => p.plot_no === '23.07');
api(admin, 'savePlot', { id: p4.id, size_marla: '5' });
api(acc, 'sell', { plot_id: p4.id, customer_id: c2, date: '2026-02-01' });
api(acc, 'clearPayment', { plot_id: p4.id, date: '2026-03-01' });
ok(apiErr(acc, 'createDemand', { plot_id: p4.id, mode: 'client_self', demand_date: '2026-11-22', maliyat: 1000000, area_marla: 6 }).code === 'err.area_more_than_pending', 'demand area > plot blocked');
const case4 = api(acc, 'createDemand', { plot_id: p4.id, mode: 'client_self', demand_date: '2026-11-22', maliyat: 1000000 });
vm.runInContext(`Db.update('RegistryCases', '${case4}', { status: 'fard_approved' })`, ctx);
api(lm, 'saveIntiqal', { project_id: pid, intiqal_no: '2001', holder_name: 'Big Holder', kanal: 5 });
const big = api(lm, 'land', { project_id: pid }).intiqals.find(i => i.intiqal_no === '2001');
api(lm, 'registryStep', { case_id: case4, step: 'fard_jari', allocations: { [big.id]: 810 }, message: 'fard 3 M' });
let cv4 = api(acc, 'registryCase', { id: case4 }).case;
ok(Number(cv4.area_sqft) === 810 && Number(cv4.area_marla) === 3, 'partial fard jari saves 3 M: ' + cv4.area_marla);
api(admin, 'registryStep', { case_id: case4, step: 'fard_received', fard_no: 'F1', date: '2026-11-23' });
api(admin, 'registryStep', { case_id: case4, step: 'hand_over_fard', date: '2026-11-23' });
api(admin, 'registryStep', { case_id: case4, step: 'client_registry', registry_no: 'R-9', registry_date: '2026-11-23' });
let g4 = api(acc, 'plotGrid', { project_id: pid }).rows.find(r => r.id === p4.id);
ok(g4.sale_status === 'registered' && g4.reg_m === 3 && g4.pend_m === 2, 'partly registered: ' + g4.reg_m + ' / pending ' + g4.pend_m);
ok(api(acc, 'plot', { id: p4.id }).areas.pending === 540, 'plot view pending area');
const case4b = api(acc, 'createDemand', { plot_id: p4.id, mode: 'client_self', demand_date: '2026-11-25', maliyat: 700000 });
ok(Number(api(acc, 'registryCase', { id: case4b }).case.area_marla) === 2, 'second demand defaults to pending 2 M');
ok(apiErr(acc, 'createDemand', { plot_id: p4.id, mode: 'client_self', demand_date: '2026-11-25', maliyat: 1 }).code === 'err.case_open', 'one open file per plot');
api(admin, 'registryStep', { case_id: case4b, step: 'cancel', reason: 'later' });
ok(api(acc, 'plot', { id: p4.id }).plot.sale_status === 'registered', 'cancel of 2nd part keeps plot registered');

// old registries import + export
const p5 = plots.find(p => p.plot_no === '23.08'), p6 = plots.find(p => p.plot_no === '23.09');
api(admin, 'savePlot', { id: p5.id, size_marla: '5' }); api(admin, 'savePlot', { id: p6.id, size_marla: '10' });
const imp = api(admin, 'importRegistries', { project_id: pid, rows: [
  { plot_no: '23.08', buyer_name: 'Old Buyer', father_name: 'Old Father', cnic: '3520212345671', registry_no: 'OR-1', registry_date: '15-03-2025', maliyat: '2000000', mode: 'Client' },
  { plot_no: '23.09', area_marla: '6', buyer_name: 'Part Buyer', registry_no: 'OR-2', registry_date: '2025-04-01', mode: 'Company', seller_intiqal_no: '9999' },
  { plot_no: '99.99', buyer_name: 'X', registry_no: '1', registry_date: '01-01-2025' },
  { plot_no: '23.08', buyer_name: 'Again', registry_no: '2', registry_date: '01-01-2025' },
] });
ok(imp[0].ok && imp[1].ok && !imp[2].ok && imp[2].code === 'err.not_found' && !imp[3].ok && imp[3].code === 'err.nothing_pending', 'import results: ' + JSON.stringify(imp));
ok(/pending 4 M/.test(imp[1].msg) && /not found/.test(imp[1].msg), 'partial import msg: ' + imp[1].msg);
const g56 = api(acc, 'plotGrid', { project_id: pid }).rows.filter(r => r.id === p5.id || r.id === p6.id);
ok(g56.every(r => r.sale_status === 'registered') && g56.find(r => r.id === p6.id).pend_m === 4, 'imported plots registered');
ok(apiErr(acc, 'importRegistries', { project_id: pid, rows: [] }).code === 'err.not_allowed', 'import admin only');
const ex1 = api(acc, 'exportData', { project_id: pid, kind: 'plots' }), ex2 = api(acc, 'exportData', { project_id: pid, kind: 'registries' });
ok(ex1.rows.length === 297 && ex1.rows[0].length === ex1.head.length && ex2.rows.some(r => r[0] === 'OLD-0001') && ex2.rows[0].length === ex2.head.length, 'export plots + registries');

// generic Excel import + backup + register tabs
const ik = (kind, rows) => api(admin, 'importKind', { project_id: pid, kind, rows });
let r1 = ik('customers', [{ name: 'Excel Person', relation: 's/o', father_name: 'Dad', cnic: '35202-7777777-1', phone: '0300', is_filer: 'Yes' }, { name: 'Excel Person 2', cnic: '123' }]);
ok(r1[0].ok && r1[0].msg === 'added' && !r1[1].ok && r1[1].code === 'err.cnic', 'customers import: ' + JSON.stringify(r1));
r1 = ik('customers', [{ name: 'Excel Person', cnic: '3520277777771', phone: '0311' }]);
ok(r1[0].msg === 'updated', 'customer matched by CNIC');
r1 = ik('intiqals', [{ intiqal_no: '3001', holder_name: 'Excel Holder', holder_is_filer: 'No', kanal: '2', intiqal_date: '01-02-2024' }, { intiqal_no: '3002', holder_name: 'No Area' }]);
ok(r1[0].ok && !r1[1].ok && r1[1].code === 'err.area_required', 'intiqal import: ' + JSON.stringify(r1));
ok(Number(api(lm, 'land', { project_id: pid }).intiqals.find(i => i.intiqal_no === '3001').area_sqft) === 10800, 'intiqal area from kanal');
r1 = ik('intiqals', [{ intiqal_no: '3001', holder_name: 'Excel Holder', marla: '30' }]);
ok(r1[0].msg === 'updated' && Number(api(lm, 'land', { project_id: pid }).intiqals.find(i => i.intiqal_no === '3001').area_sqft) === 8100, 'intiqal updated');
r1 = ik('purchases', [{ seller_name: 'Excel Seller', khasra_nos: '77', kanal: '4', payment_cleared: 'Yes' }]);
ok(r1[0].ok && api(lm, 'land', { project_id: pid }).purchases.find(x => x.seller_name === 'Excel Seller').payment_cleared === 'TRUE', 'purchase import with tick');
r1 = ik('parcels', [{ type: 'Green Belt', name: 'GB-1', marla: '12' }, { type: 'xyz', name: 'bad' }]);
ok(r1[0].ok && !r1[1].ok, 'parcel import: ' + JSON.stringify(r1));
const p7 = plots.find(p => p.plot_no === '23.10');
r1 = ik('plots', [{ plot_no: '23.1', size_marla: '6', facing: 'west', customer_name: 'Excel Buyer', cnic: '35202-8888888-1', sold_on: '05-05-2025', payment_clear: 'yes' }, { plot_no: '77.77' }]);
ok(r1[0].ok && /sold, payment clear/.test(r1[0].msg) && !r1[1].ok, 'plot import: ' + JSON.stringify(r1));
const g7 = api(acc, 'plot', { id: p7.id }).plot;
ok(g7.sale_status === 'payment_cleared' && g7.size_marla === '6' && g7.facing === 'West' && g7.sold_on === '2025-05-05', 'plot imported: ' + JSON.stringify([g7.sale_status, g7.size_marla, g7.facing]));
ok(apiErr(acc, 'importKind', { project_id: pid, kind: 'customers', rows: [] }).code === 'err.not_allowed', 'generic import admin only');
const bk = api(admin, 'backup', {});
ok(bk.length === Object.keys(ctx.SCHEMA).length && !JSON.stringify(bk).includes('password_hash') && bk.find(t => t.name === 'Plots').rows.length >= 297, 'backup: all tables, no secrets');
ok(apiErr(acc, 'backup', {}).code === 'err.not_allowed', 'backup admin only');
vm.runInContext('refreshRegisters()', ctx);
ok(sheets['Plot Register'] && sheets['Plot Register'].rows.length >= 298 && sheets['Registry Register'].rows[0][0] === 'Ref', 'register tabs written');

// joint intiqal (same number, two holders) + TMA transfer
api(lm, 'saveIntiqal', { project_id: pid, intiqal_no: '5000', holder_name: 'Irfan Baig', kanal: 10 });
api(lm, 'saveIntiqal', { project_id: pid, intiqal_no: '5000', holder_name: 'Qamar-uz-Zaman', kanal: 10 });
ok(apiErr(lm, 'saveIntiqal', { project_id: pid, intiqal_no: '5000', holder_name: 'Irfan Baig', kanal: 1 }).code === 'err.duplicate', 'same no + same holder blocked');
let j5 = api(lm, 'land', { project_id: pid }).intiqals.filter(i => i.intiqal_no === '5000');
ok(j5.length === 2, 'joint intiqal stored twice');
const irf = j5.find(i => /Irfan/.test(i.holder_name));
ok(apiErr(lm, 'saveTma', { intiqal_id: irf.id, kanal: 11 }).code === 'err.intiqal_low', 'TMA more than balance blocked');
api(lm, 'saveTma', { intiqal_id: irf.id, marla: 63.5, registry_no: '581', registry_date: '2025-02-18', tma_intiqal_no: '18796' });
let l5 = api(lm, 'land', { project_id: pid });
ok(l5.tma.length === 1 && l5.intiqals.find(i => i.id === irf.id).balance === (200 - 63.5) * 270, 'TMA reduces balance');
ok(apiErr(lm, 'deleteLand', { kind: 'intiqal', id: irf.id }).code === 'err.in_use', 'intiqal with TMA cannot be deleted');
api(admin, 'savePlot', { id: plots.find(p => p.plot_no === '23.11').id, size_marla: '5' });
const r5 = api(admin, 'importRegistries', { project_id: pid, rows: [{ plot_no: '23.11', buyer_name: 'Joint Buyer', registry_no: 'J1', registry_date: '2025-05-05', seller_intiqal_no: '5000', seller_name: 'Qamar' }] });
ok(r5[0].ok && !/not found|low/.test(r5[0].msg), 'registry from joint intiqal: ' + JSON.stringify(r5));
ok(api(lm, 'land', { project_id: pid }).intiqals.find(i => /Qamar-uz/.test(i.holder_name) && i.intiqal_no === '5000').issued > 0, 'issued from the named holder');
api(lm, 'deleteLand', { kind: 'tma', id: l5.tma[0].id });
ok(api(lm, 'land', { project_id: pid }).tma.length === 0, 'TMA deleted');

// intiqal detail (where the area went)
{
  const L = api(lm, 'land', { project_id: pid });
  const j = L.intiqals.find(i => i.intiqal_no === '5000' && /Qamar-uz/.test(i.holder_name));
  const det = api(acc, 'intiqalDetail', { id: j.id });
  ok(det.cases.length === 1 && det.cases[0].plot_no === '23.11' && det.cases[0].done && det.cases[0].registry_no === 'J1' && j.registered === det.cases[0].area_sqft, 'intiqal detail lists the registry: ' + JSON.stringify(det.cases));
}

// history protected
ok(!apiErr(admin, 'savePlot', { id: p2.id, size_marla: '5' }).ok === false, 'admin edit still fine');
let threw = false; try { vm.runInContext("Db.update('PlotEvents','1',{notes:'x'})", ctx); } catch (e) { threw = true; } ok(threw, 'PlotEvents cannot be updated');



// permissions: admin removes 'sell' from accounts -> accounts blocked, then restore
api(admin, 'savePermissions', { map: { sell: ['registry_officer'] } });
ok(!apiErr(acc, 'plotAction', { op: 'sell', plot_ids: [plots.find(p => p.plot_no === '24.01').id], customer_id: c1, date: '2026-11-22' }).ok, 'permission removed -> accounts cannot sell');
ok(api(acc, 'bootstrap', {}).perms.indexOf('sell') < 0, 'bootstrap perms reflect settings');
ok(api(ro, 'plotAction', { op: 'sell', plot_ids: [plots.find(p => p.plot_no === '24.01').id], customer_id: c1, date: '2026-11-22' }).done.length === 1, 'registry officer now allowed to sell');
api(admin, 'savePermissions', { map: {} });
ok(api(acc, 'bootstrap', {}).perms.indexOf('sell') < 0, 'empty map = nobody but admin');
api(admin, 'savePermissions', { map: { sell: ['accounts'], payment_clear: ['accounts'], fard_demand: ['accounts'], cancel_sale: ['accounts'], repurchase: ['accounts'], transfer: ['accounts'], construction: ['accounts'], customers: ['accounts'], land: ['land_management'], send_approval: ['accounts'], verify_approval: ['accounts'], fard_jari: ['land_management'], fard_received: ['registry_officer'], hand_over_fard: ['registry_officer', 'accounts'], client_registry: ['accounts', 'registry_officer'], expense: ['accounts'], expense_paid: ['accounts'], registry_done: ['registry_officer'], record_in_office: ['accounts', 'registry_officer'], hand_over: ['accounts', 'registry_officer'] } });
// settings calculator with unsaved rate edit
const rr = api(admin, 'rates', {}); const tma = rr.find(r => r.code === 'tma_sale_tax');
const pv1 = api(admin, 'expensePreview', { kind: 'registry_expense', maliyat: 3100000, area_marla: 6.25, buyer_is_filer: true, seller_is_filer: true });
const pv2 = api(admin, 'expensePreview', { kind: 'registry_expense', maliyat: 3100000, area_marla: 6.25, buyer_is_filer: true, seller_is_filer: true, rates: [{ id: tma.id, rate: '2', fixed_amount: '0' }] });
ok(pv1.grand_total === 213200 && pv2.grand_total === 213200 + 31000, 'settings calculator uses unsaved edits: ' + pv2.grand_total);

// Apps Script strips "//..." from served pages even inside strings: page JS must never contain a double slash in code
{
  const page = fs.readFileSync(path.join(dir, 'Index.html'), 'utf8').split('<body')[1];
  const bad = page.split('\n').filter(l => { const i = l.indexOf('//'); return i >= 0 && /['"`]/.test(l.slice(0, i)) && /['"`]/.test(l.slice(i)); }).filter(l => !/^\s*\/\//.test(l) && /['"`][^'"`]*\/\//.test(l));
  ok(!bad.length, 'no // inside strings in Index.html: ' + bad.map(l => l.trim().slice(0, 80)).join(' | '));
}

// ---------------- automatic e-mail backup (xlsx built by hand, twice a day)
{
  ok(api(admin, 'backupStatus', {}).hours.join(',') === '14,18', 'backup: default times 14 & 18');
  api(admin, 'saveSettings', { backup_on: 'TRUE', backup_emails: 'boss@x.com, office@y.com', backup_times: '10,20' });
  const trg = ctx.ScriptApp._t.filter(t => t.getHandlerFunction() === 'sendScheduledBackup');
  ok(trg.length === 2 && trg.map(t => t.spec.hour).join(',') === '10,20', 'backup: two daily triggers at 10 & 20');
  const n0 = sent.length, r = api(admin, 'emailBackupNow', {}), m = sent[n0];
  ok(m && m.to === 'boss@x.com,office@y.com' && m.opts.attachments.length === 1 && /\.xlsx$/.test(m.opts.attachments[0].getName()), 'backup: e-mailed with .xlsx to both');
  const f = path.join(require('os').tmpdir(), 'bk-test.xlsx'); fs.writeFileSync(f, m.opts.attachments[0].getBytes());
  const py = `import openpyxl,sys\nwb=openpyxl.load_workbook(sys.argv[1])\nu=wb['Users']\nh=[c.value for c in u[1]]\nprint(len(wb.sheetnames), wb.sheetnames[0], 'password_hash' in h, 'salt' in h, wb['Plots'].max_row, wb['Summary']['A1'].value)`;
  const out = require('child_process').execFileSync('python3', ['-c', py, f]).toString().trim().split(' ');
  ok(out[1] === 'Summary' && out[2] === 'False' && out[3] === 'False' && +out[4] > 1, 'backup: real Excel file opens, no passwords, plots inside (' + out.join(' ') + ')');
  ok(JSON.parse(ctx.setting('backup_last', '{}')).rows === r.rows, 'backup: last result stored');
  api(admin, 'saveSettings', { backup_on: 'FALSE' });
  ok(ctx.ScriptApp._t.filter(t => t.getHandlerFunction() === 'sendScheduledBackup').length === 0, 'backup: switched off removes triggers');
  api(admin, 'saveSettings', { backup_on: 'TRUE', backup_times: '14,18', backup_emails: '' });
  let denied = false; try { api(acc, 'emailBackupNow', {}); } catch (e) { denied = true; }
  ok(denied, 'backup: only admin can send');
}

// ---------------- new browser tab: one-use code swaps for the same session
{
  const code = api(acc, 'tabCode', {});
  const r = ctx.api(null, 'tabLogin', { code }); ok(r.ok && r.data.token === acc && r.data.user.role === 'accounts', 'new tab: code logs in with the same session');
  ok(!ctx.api(null, 'tabLogin', { code }).ok, 'new tab: code works only once');
  ok(!ctx.api(null, 'tabLogin', { code: 'nope' }).ok && !ctx.api(null, 'tabCode', {}).ok, 'new tab: bad code / no login refused');
}

// ---------------- society map + privacy permissions
{
  const seed = JSON.parse(fs.readFileSync(path.join(dir, 'tests/fixtures/rg2_map.json'), 'utf8'));
  const r1 = ctx.SiteMap.importSeed(seed, 'RG2'); ok(r1.added === seed.items.length, 'map: shapes imported (' + r1.added + ')');
  ok(ctx.SiteMap.importSeed(seed, 'RG2').kept === seed.items.length, 'map: import runs only once');
  const all = { map: ['accounts', 'land_management', 'registry_officer', 'viewer'], see_name: ['accounts', 'land_management'], see_phone: ['accounts'], see_cnic: ['accounts'], see_amount: ['accounts'] };
  const keep = ctx.Auth.permMap(); api(admin, 'savePermissions', { map: Object.assign({}, keep, all) });
  const ma = api(admin, 'mapView', { project_id: pid }), sold = Object.keys(ma.plots).find(k => ma.plots[k].cust);
  ok(ma.shapes.length > 300 && ma.base.length > 1000 && sold, 'map: admin gets shapes, drawing and a sold plot ' + sold);
  const tg = n => (ma.shapes.find(x => x.no === n) || {}).tags || [];
  ok(tg('22.01').includes('corner') && tg('22.01').includes('park') && tg('21.30').includes('main') && !tg('24.10').length && ma.kerb.length > 1000 && ma.ctx && ma.ctx.labels, 'map: revised plan with corner / park-facing / main-road tags (+10%)');
  ok(ma.plots[sold].cust.name && ma.plots[sold].cust.phone !== undefined && ma.see.phone && ma.see.cnic, 'map: admin sees name / phone / cnic');
  const mc = api(acc, 'mapView', { project_id: pid }); ok(mc.plots[sold].cust.name && mc.see.phone, 'map: accounts sees name + phone');
  const ml = api(lm, 'mapView', { project_id: pid });
  ok(ml.plots[sold].cust.name && ml.plots[sold].cust.phone === '' && ml.plots[sold].cust.cnic === '' && !ml.see.phone, 'map: land mgmt sees name, phone + cnic hidden');
  const gl = api(lm, 'plotGrid', { project_id: pid }).rows.find(r => r.customer);
  ok(gl && gl.phone === '' && gl.cnic === '', 'privacy: plots grid hides phone / cnic too');
  api(admin, 'savePermissions', { map: Object.assign({}, keep, all, { see_name: ['accounts'] }) });
  const gl2 = api(lm, 'plotGrid', { project_id: pid }).rows.find(r => r.customer);
  ok(gl2.customer === '•••' && api(lm, 'mapView', { project_id: pid }).plots[sold].cust.name === '', 'privacy: name hidden when not allowed');
  api(admin, 'savePermissions', { map: Object.assign({}, keep, all, { map: [] }) });
  ok(!apiErr(lm, 'mapView', { project_id: pid }).ok, 'map: page blocked without the map permission');
  api(admin, 'savePermissions', { map: Object.assign({}, keep, all) });
}

// ---------------- investor plots: shown as "investor – for sale"; "Investor(Buyer)" or a transfer from an investor = sold through them
{
  const free = api(admin, 'mapView', { project_id: pid }), nos = Object.keys(free.plots).filter(n => free.plots[n].s === 'available').slice(0, 3);
  const inv = api(acc, 'saveCustomer', { name: 'Mian Asim Bashir', cnic: '33100-1111111-1' }), via = api(acc, 'saveCustomer', { name: 'Mian Asim Bashir(Fahad Aziz)', cnic: '33100-2222222-1' });
  const buyer = api(acc, 'saveCustomer', { name: 'Nadeem', cnic: '33100-3333333-1' });
  api(acc, 'sell', { plot_id: free.plots[nos[0]].id, customer_id: inv, date: '2026-03-01' });
  api(acc, 'sell', { plot_id: free.plots[nos[1]].id, customer_id: via, date: '2026-03-02' });
  api(acc, 'sell', { plot_id: free.plots[nos[2]].id, customer_id: inv, date: '2026-03-03' });
  api(acc, 'transfer', { plot_id: free.plots[nos[2]].id, customer_id: buyer, date: '2026-03-04' });
  const m = api(admin, 'mapView', { project_id: pid }), a = m.plots[nos[0]].inv, b = m.plots[nos[1]].inv, c = m.plots[nos[2]].inv;
  ok(a && a.stock && a.by === 'Mian Asim Bashir', 'investor stock: ' + JSON.stringify(a));
  ok(b && !b.stock && b.buyer === 'Fahad Aziz', 'sold via investor (bracket): ' + JSON.stringify(b));
  ok(c && !c.stock && c.buyer === 'Nadeem' && c.by === 'Mian Asim Bashir', 'sold via investor (transfer): ' + JSON.stringify(c));
  ok(api(admin, 'getSettings', {}).map_investors === 'Mian Asim Bashir, Fahim Rafiq', 'investor list default');
  const ds = api(acc, 'dashboard', { project_id: pid }).sold, st = ds.stock.find(i => i.by === 'Mian Asim Bashir');
  const stepN = Object.keys(ds.steps).reduce((x, k) => x + ds.steps[k], 0), whoN = ds.customers + ds.via + ds.stock.reduce((x, i) => x + i.n, 0);
  ok(ds.total > 0 && stepN === ds.total && whoN === ds.total && st && st.n >= 1 && ds.via >= 2, 'dashboard total sold: investor stock + sold via investor counted, both lists add up ' + JSON.stringify(ds));
}

// ---------------- resale: a sold plot the owner asked us to sell shows as "for sale" with the owner's name; never on an unsold plot
{
  const m0 = api(admin, 'mapView', { project_id: pid }), nos = Object.keys(m0.plots).filter(n => m0.plots[n].s === 'available').slice(0, 2);
  const own = api(acc, 'saveCustomer', { name: 'Resale Owner', cnic: '33100-4444444-1' }), nb = api(acc, 'saveCustomer', { name: 'New Buyer', cnic: '33100-5555555-1' });
  const id = m0.plots[nos[0]].id;
  api(acc, 'sell', { plot_id: id, customer_id: own, date: '2026-04-01' });
  ok(!apiErr(admin, 'mapResale', { plot_id: m0.plots[nos[1]].id, on: true }).ok, 'resale refused on an unsold plot');
  ok(m0.can_resale === true, 'admin can mark resale');
  api(admin, 'mapResale', { plot_id: id, on: true });
  let r = api(admin, 'mapView', { project_id: pid }).plots[nos[0]].inv;
  ok(r && r.resale && r.stock && r.by === 'Resale Owner', 'resale shows owner: ' + JSON.stringify(r));
  api(acc, 'transfer', { plot_id: id, customer_id: nb, date: '2026-04-05' });
  r = api(admin, 'mapView', { project_id: pid }).plots[nos[0]].inv;
  ok(r && r.resale && !r.stock && r.buyer === 'New Buyer' && r.by === 'Resale Owner', 'resold: ' + JSON.stringify(r));
  api(admin, 'mapResale', { plot_id: id, on: false });
  ok(!api(admin, 'mapView', { project_id: pid }).plots[nos[0]].inv, 'resale removed');
}


// ---------------- construction discount notices
let cnData;
{
  api(admin, 'savePermissions', { map: Object.assign({}, ctx.Auth.permMap(), { notices: ['front_desk'] }) });
  ok(!apiErr(acc, 'cnList', { project_id: pid }).ok, 'accounts cannot open notices by default');
  ok(apiErr(fd, 'cnList', { project_id: pid }).ok, 'front desk can open notices');
  const tsv = [
    ['', '', '', '', '', '', '1st Stage Start House Construction'].join('\t'),
    ['Plot No', 'Marla', 'Sale Agreement Date', 'Owner Name', 'CNIC', 'Address', 'Possession Date', '1stStage', '1stStageDisAmount/Marla', '1stStageDisAmountTotal', '1stStageDeadline', '1stStageNotice', '1stNoticeEligible', '1stNoticeStatus', '1stNoticeRegNo', 'Possession file Start Y/N', '1stNoticeReminderEligible', '1stNoticeReminderStatus', '1NoticeRegScan', 'Construction Start Y/N', 'x', 'y', 'z', '1stStageNoticeTerminationDiscReceivingScan', '2ndStage', '2ndStageDisAmount/Marla', '3rdStageDisAmount/Marla'].join('\t'),
    ['21.30', '8.5', 'Sep 20, 2025', 'M Saeed', '', 'House 23, St 2', '20-Jun-2026', 'Start House', '50,000', '425,000', '20-Aug-2026', '16-Jun-2026', 'NO', 'Sent', 'Receiving', '', 'YES', 'Pending', 'Reminder Receiving', 'N', '', '', '', 'https://drive.google.com/file/d/X/view', '1st Lintel', '30,000', '20,000'].join('\t'),
    ['22.05', '5.5', 'Feb 27, 2025', 'Investor', '', 'Not Send', '20-Jun-2026', 'Start House', '0', '0', '20-Aug-2026', '16-Jun-2026', 'NO', 'N/A', '', '', 'NO', 'N/A', '', 'Y', '', '', '', '', '', '0', '0'].join('\t'),
  ].join('\n');
  // parse with the UI parser, import with the API
  const ux = { document: { documentElement: {}, getElementById: () => ({ innerHTML: '' }), querySelectorAll: () => [], addEventListener() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} }, localStorage: { getItem: () => null, setItem() {} },
    google: { script: { run: {}, history: { setChangeHandler() {}, push() {} }, url: { getLocation() {} } } }, console, setTimeout, clearTimeout, URL };
  vm.createContext(ux);
  vm.runInContext(fs.readFileSync(path.join(dir, 'Index.html'), 'utf8').split('<script>').pop().split('</script>')[0] + ';this.cnParseTracker=cnParseTracker;this.cnLetterHtml=cnLetterHtml;this.cnState=cnState;this.rcView=rcView;this.msView=msView;this.cnF=cnF;this.rcF=rcF;this.mrF=mrF;', ux);
  const rows = ux.cnParseTracker(tsv);
  ok(rows.length === 2 && rows[0].plot_no === '21.30' && rows[0].agreement_date === '2025-09-20' && rows[0].possession_date === '2026-06-20' && rows[0].disc[1] === '30000', 'tracker parsed: ' + JSON.stringify(rows[0]).slice(0, 160));
  ok(rows[0].notices.length === 3 && rows[0].notices[2].kind === 'termination' && rows[0].notices[1].letter_no === 'R2/01/002', 'stage 1 letters parsed');
  ok(rows[0].notices[2].scan_url === 'https://drive.google.com/file/d/X/view' && rows[0].notices[2].status === 'received', 'scan link taken from the cell');
  ok(!apiErr(fd, 'cnImport', { project_id: pid, rows }).ok, 'only admin imports');
  let r = api(admin, 'cnImport', { project_id: pid, rows });
  ok(r.added + r.updated === 2 && r.letters === 3 && !r.errors.length, 'imported: ' + JSON.stringify(r));
  r = api(admin, 'cnImport', { project_id: pid, rows });
  ok(r.added === 0 && r.updated === 2 && r.letters === 0, 'import again updates, no double letters');
  api(admin, 'rcDecide', { project_id: pid, plot_nos: ['21.30'], status: '', remark: 'imported again' });
  let L = api(fd, 'cnList', { project_id: pid });
  let a = L.rows.find(x => x.plot_no === '21.30'), b = L.rows.find(x => x.plot_no === '22.05');
  ok(a.plot_id && a.disc_2 === '30000' && a.notices.length === 3, 'row linked to plot 21.30, disc kept as text: ' + JSON.stringify(a).slice(0,300));
  ok(L.next_no['1'] === 'R2/01/004' && L.next_no['2'] === 'R2/02/001', 'next letter numbers: ' + JSON.stringify(L.next_no));
  // reconciliation: no notice until the plot matches its sale agreement or an admin approves it (user, 14 Dec 2026)
  let R = api(fd, 'rcList', { project_id: pid }), ra = R.find(x => x.plot_no === '21.30');
  ok(ra && !ra.ok && ra.state === 'open' && ra.issues.includes('no_agr') && ra.issues.includes('no_pdf'), 'reconciliation: agreement not entered yet: ' + JSON.stringify(ra && ra.issues));
  ok(a.rc_ok === false && ux.cnState(a, 2, Object.assign({}, L, { today: '2026-12-12' })).state === 'recon', 'notices row waits for reconciliation');
  let bl = api(fd, 'cnCreate', { stage: 2, kind: 'termination', letter_no: 'Z', letter_date: '2026-12-12', ids: [a.id] });
  ok(bl.blocked[0] === '21.30' && !bl.made.length, 'server makes no letter for a plot not reconciled');
  api(fd, 'rcSave', { project_id: pid, plot_no: '21.30', agr_disc: '90,000', agr_url: 'drive/x', agr_date: '2025-09-20' });
  ra = api(fd, 'rcList', { project_id: pid }).find(x => x.plot_no === '21.30');
  ok(ra.issues.includes('disc_diff') && !ra.issues.includes('no_agr') && ra.cd_total === 100000, 'discount differs from the 5 stages: ' + JSON.stringify(ra.issues));
  ok(!apiErr(fd, 'rcDecide', { project_id: pid, plot_nos: ['21.30'], status: 'ok', remark: 'x', authority: 'Director' }).ok, 'only admin approves');
  ok(!apiErr(admin, 'rcDecide', { project_id: pid, plot_nos: ['21.30'], status: 'ok', authority: 'Director' }).ok, 'remark required');
  ok(!apiErr(admin, 'rcDecide', { project_id: pid, plot_nos: ['21.30'], status: 'ok', remark: 'x' }).ok, 'authority required');
  api(admin, 'rcDecide', { project_id: pid, plot_nos: ['21.30', '22.05'], status: 'ok', remark: 'Director allowed', authority: 'Director' });
  R = api(fd, 'rcList', { project_id: pid }); ra = R.find(x => x.plot_no === '21.30');
  ok(ra.ok && ra.state === 'approved' && ra.authority === 'Director' && ra.remark === 'Director allowed', 'approved with remark and authority');
  api(fd, 'rcSave', { project_id: pid, plot_no: '21.30', agr_disc: '80000' });
  ra = api(fd, 'rcList', { project_id: pid }).find(x => x.plot_no === '21.30');
  ok(!ra.ok && ra.state === 'changed', 'data changed after OK: blocked again');
  api(fd, 'rcSave', { project_id: pid, plot_no: '21.30', agr_disc: '90000' });
  ok(api(fd, 'rcList', { project_id: pid }).find(x => x.plot_no === '21.30').state === 'approved', 'back to the approved data: approved again');
  api(admin, 'rcDecide', { project_id: pid, plot_nos: ['22.05'], status: 'hold', remark: 'pending by director', authority: 'Director' });
  ok(api(fd, 'rcList', { project_id: pid }).find(x => x.plot_no === '22.05').state === 'hold', 'hold');
  // owner booking: kept apart, stays listed, never a notice, not counted as to clear (user, 14 Dec 2026)
  api(admin, 'rcDecide', { project_id: pid, plot_nos: ['22.05'], status: 'separate', reason: 'owner_booking', remark: 'booked for owner', authority: 'Director' });
  { const rs = api(fd, 'rcList', { project_id: pid }).find(x => x.plot_no === '22.05'); ok(rs && rs.state === 'separate' && !rs.ok, 'kept apart, still listed');
    const Ls = api(fd, 'cnList', { project_id: pid }), bs = Ls.rows.find(x => x.plot_no === '22.05');
    ok(ux.cnState(bs, 2, Object.assign({}, Ls, { today: '2026-12-12' })).state === 'separate', 'notices row shows kept apart');
    const cs = api(fd, 'cnCreate', { stage: 2, kind: 'termination', letter_no: 'Z', letter_date: '2026-12-12', ids: [bs.id] });
    ok(!cs.made.length && !cs.blocked.length && cs.skipped[0] === '22.05', 'no letter for a plot kept apart: ' + JSON.stringify(cs)); }
  api(admin, 'rcDecide', { project_id: pid, plot_nos: ['22.05'], status: 'ok', remark: 'released', authority: 'Director' });
  const sd = api(admin, 'rcSeed', { project_id: pid });
  ok(sd > 70 && api(admin, 'rcSeed', { project_id: pid }) === 0, 'agreement check loads once: ' + sd);
  L = api(fd, 'cnList', { project_id: pid }); a = L.rows.find(x => x.plot_no === '21.30'); b = L.rows.find(x => x.plot_no === '22.05');
  ok(a.rc_ok && b.rc_ok, 'approved plots open for notices');
  { let ui = ''; try { ux.rcF().filter = 'all'; ui = ux.rcView(L); } catch (e) { ui = 'ERR ' + e.stack; } ok(/Reconciliation/.test(ui) && /21\.30/.test(ui), 'reconciliation view renders: ' + ui.slice(0, 300)); }
  { let ui = ''; try { ui = ux.msView(Object.assign({}, L, { today: '2026-12-12' })); } catch (e) { ui = 'ERR ' + e.stack; } ok(/Master summary/.test(ui) && /Stage by stage/.test(ui) && /21\.30|reason/i.test(ui) && !/undefined|NaN/.test(ui), 'master summary renders: ' + ui.slice(0, 300)); }
  { let ui = ''; try { ux.mrF().stage = 1; ui = ux.msView(Object.assign({}, L, { today: '2026-12-12' })); ux.mrF().stage = 0; } catch (e) { ui = 'ERR ' + e.stack; }
    ok(/Master report/.test(ui) && /Discount withdrawn/.test(ui) && /Reminder/.test(ui) && !/undefined|NaN|ERR/.test(ui), 'master report renders (stage 1): ' + ui.slice(0, 300)); }
  // remove a plot that is not sold from Notices (returned sale, user 14 Dec 2026); a sold plot is refused
  { const Lr = api(fd, 'cnList', { project_id: pid }), soldNo = Lr.recon.find(x => x.cd_id && !x.issues.includes('not_sold') && !x.issues.includes('no_plot')).plot_no, sold = Lr.rows.find(x => x.plot_no === soldNo);
    ok(!apiErr(admin, 'cnRemovePlot', { id: sold.id, reason: 'x' }).ok, 'sold plot cannot be removed from Notices');
    const extra = api(admin, 'cnSave', { project_id: pid, plot_no: '99.99', owner_name: 'Returned buyer', marla: '5', disc_1: '1000' });
    ok(!apiErr(fd, 'cnRemovePlot', { id: extra, reason: 'x' }).ok, 'only admin removes a plot from Notices');
    ok(!apiErr(admin, 'cnRemovePlot', { id: extra }).ok, 'remark needed to remove');
    const rm = api(admin, 'cnRemovePlot', { id: extra, reason: 'sale returned' });
    const L2 = api(fd, 'cnList', { project_id: pid });
    ok(rm && !L2.rows.some(x => x.plot_no === '99.99') && !L2.recon.some(x => x.plot_no === '99.99') && L2.rows.find(x => x.plot_no === '21.30'), 'returned plot removed from Notices and Reconciliation: ' + JSON.stringify(rm)); }
  // stage 2 deadline (20 Nov 2026) has passed: withdrawal letter is due for 21.30, none for the investor plot
  ok(ux.cnState(a, 2, Object.assign({}, L, { today: '2026-12-12' })).state === 'need_termination', 'stage 2: withdrawal due');
  ok(ux.cnState(b, 2, Object.assign({}, L, { today: '2026-12-12' })).state === 'na', 'no discount: no letter');
  ok(ux.cnState(a, 1, Object.assign({}, L, { today: '2026-12-12' })).state === 'lost', 'stage 1 withdrawn');
  const mk = api(fd, 'cnCreate', { stage: 2, kind: 'termination', letter_no: L.next_no['2'], letter_date: '2026-12-12', ids: [a.id, b.id] });
  ok(mk.made.length === 2, 'letters made');
  ok(api(fd, 'cnCreate', { stage: 2, kind: 'termination', letter_no: 'X', letter_date: '2026-12-12', ids: [a.id] }).skipped[0] === '21.30', 'same letter not made twice');
  api(fd, 'cnMark', { notice_ids: [mk.made[0]], status: 'received', date: '2026-12-15', sent_via: 'hand', scan_url: 'https://drive.google.com/x' });
  L = api(fd, 'cnList', { project_id: pid });
  const n = L.rows.find(x => x.plot_no === '21.30').notices.find(x => x.id === mk.made[0]);
  ok(n.status === 'received' && n.sent_on === '2026-12-15' && n.amount === String(30000 * 8.5) && n.scan_url, 'letter received: ' + JSON.stringify(n));
  const html = ux.cnLetterHtml(n, L.rows.find(x => x.plot_no === '21.30'), L);
  ok(/پہلا لینٹر/.test(html) && /20 نومبر 2026/.test(html) && /255,000/.test(html) && /R2\/02\/001/.test(html), 'withdrawal letter text filled');
  ok(/پلستر/.test(html), 'withdrawal letter names the next stage (3rd)');
  ok(!/\{[a-z_]+\}/.test(html), 'no unfilled placeholders');
  ok(!/عرفان|مینیجنگ/.test(html) && /رفیق بلڈرز اینڈ ڈیولپرز/.test(html), 'signed by the company only');
  ok(/R2\/01\/00\d/.test(html) && /تعمیرات کا آغاز کے مرحلے کے سلسلے میں/.test(html), 'withdrawal letter lists the stage 1 letters: ' + html.slice(0, 0));
  const n3 = api(fd, 'cnCreate', { stage: 3, kind: 'notice', letter_no: 'R2/03/001', letter_date: '2026-12-12', ids: [a.id] });
  L = api(fd, 'cnList', { project_id: pid });
  const r3 = L.rows.find(x => x.plot_no === '21.30'), html3 = ux.cnLetterHtml(r3.notices.find(x => x.id === n3.made[0]), r3, L);
  ok(/R2\/02\/001/.test(html3) && /R2\/01\/00\d/.test(html3), 'stage 3 notice cites stage 1 and 2 letters');
  ok(/پہلا لینٹر/.test(html3) && /رعایت ختم ہو چکی ہے/.test(html3) && /برقرار رکھنا چاہتے ہیں تو 20 مارچ 2027 تک/.test(html3), 'stage 3 notice: earlier discounts lost, keep this one by the date');
  ok(!/\{[a-z_]+\}/.test(html3), 'stage 3: no unfilled placeholders');
  // envelopes: settings saved by notices staff, address box html has name, house no, address, phone
  const env = api(fd, 'cnSaveEnvelope', { size: 'DL', w: 220, h: 110, x: 100, y: 40, bw: 110, font: 17 });
  ok(env.x === 100 && api(fd, 'cnList', { project_id: pid }).config.envelope.font === 17, 'envelope settings saved');
  const eh = ux.cnEnvHtml(Object.assign({}, r3, { phone: '0300-1112223' }), env);
  ok(/width:220mm;height:110mm/.test(eh) && /left:100mm;top:40mm/.test(eh) && /0300-1112223/.test(eh) && eh.indexOf(r3.address) > 0, 'envelope html');
  if (process.env.CN_ENV) fs.writeFileSync(process.env.CN_ENV, '<!DOCTYPE html><html dir="rtl"><head><meta charset="utf-8"><style>' + vm.runInContext('CN_PRINT_CSS', ux) + '@page env { size: 220mm 110mm; margin: 0; } .env { page: env; }</style></head><body>' + eh + eh + '</body></html>');
  ok(/مشروط رعایت؛/.test(html3) && !/مشروط رعایت؛/.test(html), 'notice says it is not a new discount (not in the withdrawal letter)');
  ok(/واجب الادا ہوگی/.test(html3) && !/وصول کی جائے گی/.test(html3), 'stage 3 line says the amount is payable by you');
  ok(html3.indexOf('class="note"') > 0 && html3.indexOf('class="note"') < html3.indexOf('<h2>') && (html3.match(/<li>/g) || []).length >= 5 && !/کوئی نئی رعایت/.test(html3) && /class="note">خریداری کے وقت/.test(html3), 'stage 3: line under the address, body point-wise');
  ok(!/<li>/.test(html), 'other letters not point-wise');
  ok(!/کوئی نئی رعایت نہیں/.test(ux.cnLetterHtml(Object.assign({}, r3.notices.find(x => x.id === n3.made[0]), { stage: 2 }), r3, L)), 'other stages\' notices do not get the line');
  if (process.env.CN_DUMP3) fs.writeFileSync(process.env.CN_DUMP3, '<!DOCTYPE html><html dir="rtl"><head><meta charset="utf-8"><style>' + vm.runInContext('CN_PRINT_CSS', ux) + '</style></head><body>' + html3 + '</body></html>');
  const pd = r3.plot_id ? api(fd, 'plot', { id: r3.plot_id }) : null;
  ok(pd && pd.events.length, 'plot 21.30 has sale events');
  const hs = ux.cnHistoryHtml(r3, L, false, pd);
  ok(/Sale details/.test(hs) && hs.indexOf('Sale details') < hs.indexOf('Construction discount') && /Sold on/.test(hs), 'history starts with the sale details');
  ok(/Mian Asim/.test(ux.cnSaleHtml(r3, { plot: { sold_on: '2025-12-15', sale_status: 'sold' }, customer: { name: 'Mian Asim Bashir(Fahad Aziz)' }, events: [] })), 'sold through investor read from the name');
  const hh = ux.cnHistoryHtml(r3, L);
  ok(/R2\/01\/00\d/.test(hh) && /R2\/02\/001/.test(hh) && /R2\/03\/001/.test(hh) && /drive\.google\.com\/x/.test(hh) && /15-12-2026|15\/12\/2026|2026-12-15|15 Dec/.test(hh), 'plot history lists every letter with receiving');
  if (process.env.CN_HIST) fs.writeFileSync(process.env.CN_HIST, '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>' + hh + '</body></html>');
  api(admin, 'cnDeleteNotice', { id: n3.made[0] });
  if (process.env.CN_DUMP) fs.writeFileSync(process.env.CN_DUMP, '<!DOCTYPE html><html dir="rtl"><head><meta charset="utf-8"><style>' + vm.runInContext('CN_PRINT_CSS', ux) + '</style></head><body>' + html + '</body></html>');
  api(fd, 'cnDeleteNotice', { id: mk.made[1] });
  ok(!apiErr(fd, 'cnDeleteNotice', { id: mk.made[0] }).ok, 'front desk cannot delete a sent letter');
  api(fd, 'cnDone', { stage: 3, ids: [a.id], date: '2027-01-10' });
  ok(api(fd, 'cnList', { project_id: pid }).rows.find(x => x.plot_no === '21.30').done_3 === '2027-01-10', 'stage marked done');
  const cfg = api(admin, 'cnSaveConfig', { prefix: 'RG', templates: { notice: 'Custom {owner}' } });
  ok(cfg.prefix === 'RG' && cfg.templates.notice === 'Custom {owner}' && cfg.templates.reminder.length > 50, 'config saved');
  api(admin, 'cnSaveConfig', { prefix: 'R2', templates: { notice: cfg.defaults.notice } });
  const added = api(fd, 'cnAddSold', { project_id: pid });
  ok(added >= 0, 'sold plots added: ' + added);
  // the sale form carries the discount details: a sale makes the Notices row (user, 12 Dec 2026)
  {
    const free = api(admin, 'plots', { project_id: pid }).rows.find(p => p.sale_status === 'available');
    if (free) {
      const cs = api(admin, 'saveCustomer', { name: 'Cn Buyer', cnic: '35202-1111111-1', phone: '0300-1', address: 'Gojra' });
      const cid = typeof cs === 'object' ? (cs.id || (cs.customer && cs.customer.id)) : cs;
      api(admin, 'sell', { plot_id: free.id, customer_id: cid, date: '2026-12-10', cn_agreement: '2026-12-11', cn_address: 'House 5, Gojra', cn_disc_1: '10,000', cn_disc_2: '20000', cn_disc_3: '', cn_disc_5: '5000' });
      const row = api(fd, 'cnList', { project_id: pid }).rows.find(x => x.plot_no === free.plot_no);
      ok(row && row.owner_name === 'Cn Buyer' && row.agreement_date === '2026-12-11' && row.address === 'House 5, Gojra' && row.disc_1 === '10000' && row.disc_2 === '20000' && !row.disc_3 && row.disc_5 === '5000' && row.possession_date, 'sale made the notices row: ' + JSON.stringify(row).slice(0, 300));
    } else ok(false, 'no free plot for the sale-form test');
  }
  cnData = api(admin, 'cnList', { project_id: pid });
}

// ---------------- new flow, sale to notices (user, 14 Dec 2026)
let flowPlot;
{
  { const m = {}; ctx.PERMISSIONS.forEach(d => m[d.key] = d.roles.slice()); api(admin, 'savePermissions', { map: m }); }   // back to the default roles
  const P = () => api(admin, 'plots', { project_id: pid }).rows;
  const pl = P().find(x => x.sale_status === 'available' && !['21.30', '22.05'].includes(x.plot_no));
  flowPlot = pl.id;
  const buyer = api(fd, 'saveCustomer', { name: 'Flow Buyer', cnic: '33100-1111222-3' });
  api(fd, 'sell', { plot_id: pl.id, customer_id: buyer, date: '2026-12-20', cn_disc_1: '50000', cn_disc_2: '50000', cn_disc_3: '50000', cn_disc_4: '50000', cn_disc_5: '50000', rc_disc: '200000', rc_url: 'drive/f' });
  let e = apiErr(acc, 'clearPayment', { plot_id: pl.id, date: '2026-12-21' });
  ok(!e.ok && e.code === 'err.agreement_not_ok', 'new sale: payment clear waits for the agreement check: ' + e.code);
  let v = api(admin, 'plot', { id: pl.id });
  ok(v.flow && !v.flow.rc_ok && v.flow.rc_state === 'open', 'plot page knows the agreement check is pending');
  // possession before payment: needs who allowed it and a remark
  e = apiErr(fd, 'possession', { plot_id: pl.id, date: '2026-12-22' });
  ok(!e.ok && e.code === 'err.required', 'possession without payment needs approval: ' + e.code);
  ok(!apiErr(lm, 'possession', { plot_id: pl.id, date: '2026-12-22', allowed_by: 'Director', notes: 'x' }).ok, 'land management cannot give possession');
  api(fd, 'possession', { plot_id: pl.id, date: '2026-12-22', allowed_by: 'Director', notes: 'balance by Jan' });
  v = api(admin, 'plot', { id: pl.id });
  ok(v.plot.possession_on === '2026-12-22' && v.plot.possession_allowed_by === 'Director' && v.events.some(x => x.event === 'possession'), 'possession saved with approval');
  // agreement 2,00,000 vs stages 2,50,000: admin OK, then payment clears
  api(admin, 'rcDecide', { project_id: pid, plot_nos: [pl.plot_no], status: 'ok', remark: 'stage 5 extra allowed', authority: 'Director' });
  api(acc, 'clearPayment', { plot_id: pl.id, date: '2026-12-23' });
  ok(api(admin, 'plot', { id: pl.id }).plot.sale_status === 'payment_cleared', 'payment cleared after the agreement check');
  // site stage: one place, fills the notices stage dates and the construction status
  api(fd, 'siteStage', { plot_id: pl.id, stage: 2, date: '2026-12-24' });
  let L = api(fd, 'cnList', { project_id: pid }), r = L.rows.find(x => x.plot_no === pl.plot_no);
  v = api(admin, 'plot', { id: pl.id });
  ok(r.done_1 === '2026-12-24' && r.done_2 === '2026-12-24' && !r.done_3 && v.plot.construction_status === 'started' && String(v.plot.site_stage) === '2', 'site stage 2 marks stages 1-2 done: ' + [r.done_1, r.done_2, r.done_3, v.plot.construction_status, v.plot.site_stage]);
  api(fd, 'cnDone', { stage: 3, ids: [r.id], date: '2026-12-30' });
  ok(String(api(admin, 'plot', { id: pl.id }).plot.site_stage) === '3', 'stage done in Notices moves the plot site stage');
  api(fd, 'siteStage', { plot_id: pl.id, stage: 1, date: '2026-12-31' });
  r = api(fd, 'cnList', { project_id: pid }).rows.find(x => x.plot_no === pl.plot_no);
  ok(r.done_1 === '2026-12-24' && !r.done_2 && !r.done_3, 'lower site stage clears later stages, keeps first date');
  // transfer: notices follow the new owner
  const nb2 = api(fd, 'saveCustomer', { name: 'Second Owner', cnic: '33100-1111222-4' });
  api(fd, 'transfer', { plot_id: pl.id, customer_id: nb2, date: '2027-01-02' });
  r = api(fd, 'cnList', { project_id: pid }).rows.find(x => x.plot_no === pl.plot_no);
  ok(r.owner_name === 'Second Owner', 'transfer updates the Notices owner: ' + r.owner_name);
  // kept apart needs a reason; reopening clears the old tick
  ok(!apiErr(admin, 'rcDecide', { project_id: pid, plot_nos: [pl.plot_no], status: 'separate', remark: 'x', authority: 'Director' }).ok, 'kept apart needs a reason');
  api(admin, 'rcDecide', { project_id: pid, plot_nos: [pl.plot_no], status: '', remark: '' });
  api(fd, 'cnSave', { id: r.id, project_id: pid, excluded: 'TRUE' });
  let k = api(fd, 'rcList', { project_id: pid }).find(x => x.plot_no === pl.plot_no);
  ok(k.state === 'separate' && k.reason === 'old_tick', 'old "do not send" tick shows as kept apart: ' + JSON.stringify([k.state, k.reason, k.status, api(fd, 'cnList', { project_id: pid }).rows.find(x => x.plot_no === pl.plot_no).excluded]));
  api(admin, 'rcDecide', { project_id: pid, plot_nos: [pl.plot_no], status: '', remark: '' });
  ok(api(fd, 'rcList', { project_id: pid }).find(x => x.plot_no === pl.plot_no).state !== 'separate', 'reopen clears the old tick');
}

// ---------------- render every screen with real data (EN + UR)
{
  const ui = { document: { documentElement: {}, getElementById: () => ({ innerHTML: '' }), querySelectorAll: () => [], addEventListener() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} }, localStorage: { getItem: () => null, setItem() {} },
    google: { script: { run: {}, history: { setChangeHandler() {}, push() {} }, url: { getLocation() {} } } }, console, setTimeout, clearTimeout, URL };
  vm.createContext(ui);
  vm.runInContext(fs.readFileSync(path.join(dir, 'Index.html'), 'utf8').split('<script>').pop().split('</script>')[0] + ';this.VIEWS=VIEWS;this.S=S;', ui);
  ui.S.enums = api(admin, 'bootstrap', {}).enums; ui.S.user = { role: 'admin', name: 'A' }; ui.S.projectId = pid;
  const screens = {
    dashboard: api(admin, 'dashboard', { project_id: pid }), plots: api(admin, 'plots', { project_id: pid }), plot: api(admin, 'plot', { id: plot.id }),
    registry: api(admin, 'registryList', { project_id: pid }), case: api(admin, 'registryCase', { id: caseId }), approvals: api(admin, 'approvals', { project_id: pid }),
    approval: api(admin, 'approval', { id: cs.approvals[0].id }), customers: api(admin, 'customers', {}), customer: api(admin, 'customer', { id: c1 }),
    land: api(admin, 'land', { project_id: pid }), map: api(admin, 'mapView', { project_id: pid }), roles: api(lm, 'roleMap', {}), notices: cnData, settings: [api(admin, 'rates', {}), api(admin, 'getSettings', {}), api(admin, 'users', {}), api(admin, 'getPermissions', {})],
  };
  for (const lang of ['en', 'ur']) {
    ui.S.lang = lang;
    for (const [name, data] of Object.entries(screens)) {
      try { const html = ui.VIEWS[name](data); if (process.env.CN_DUMP && name === 'notices' && lang === 'en') fs.writeFileSync(process.env.CN_DUMP + '.page', html); ok(html.length > 200 && !/undefined|\[object Object\]/.test(html.replace(/=== undefined|!== undefined/g, '')), `render ${lang} ${name} (${html.length} chars)`); }
      catch (e) { ok(false, `render ${lang} ${name}: ${e.message}`); }
    }
  }
  for (const lang of ['en', 'ur']) { ui.S.lang = lang;
    try { const html = ui.VIEWS.plot(api(admin, 'plot', { id: flowPlot })); ok(/fl\.|undefined/.test(html.replace(/=== undefined|!== undefined/g, '')) === false && (lang === 'ur' || /Possession \(qabza\)/.test(html)) && /Site stage|سائٹ مرحلہ/.test(html), 'plot page shows the 7 steps ' + lang); }
    catch (e) { ok(false, 'plot flow render ' + lang + ': ' + e.stack); } }
  // dashboard boxes render in every format A-H (both languages)
  for (const lang of ['en', 'ur']) for (const f of ['A','B','C','D','E','F','G','H']) {
    ui.S.lang = lang; ui.S.theme = { tileFmt: f };
    try { const html = ui.VIEWS.dashboard(screens.dashboard); ok(!/undefined|NaN|\[object Object\]/.test(html.replace(/=== undefined|!== undefined/g, '')) && /S\.gf=\{status:/.test(html), `dashboard tiles ${lang} ${f}`); }
    catch (e) { ok(false, `dashboard tiles ${lang} ${f}: ${e.message}`); }
  }
  for (const lang of ['en', 'ur']) for (let f = 1; f <= 12; f++) {
    ui.S.lang = lang; ui.S.theme = { tileFmt: 'E', legendFmt: String(f) };
    try { const html = ui.VIEWS.dashboard(screens.dashboard); ok(!/undefined|NaN|\[object Object\]/.test(html.replace(/=== undefined|!== undefined/g, '')) && /S\.gf=\{status:/.test(html), `donut legend ${lang} ${f}`); }
    catch (e) { ok(false, `donut legend ${lang} ${f}: ${e.message}`); }
  }
  ui.S.theme = {};
  // case screen at every step type renders
  const c2 = api(admin, 'registryCase', { id: case2 });
  for (const st of ['demand','fard_approval_pending','fard_approval_review','fard_approved','fard_jari_issued','fard_received','fard_handed_over','expense_approved','expense_paid','registry_done','registry_recorded']) {
    for (const mode of ['client_self','company_managed']) {
      const d = JSON.parse(JSON.stringify(c2)); d.case.status = st; d.case.mode = mode;
      try { ui.VIEWS.case(d); } catch (e) { ok(false, `case view ${st}/${mode}: ${e.message}`); }
    }
  }
  ok(true, 'case view renders for every step');

  // ---- Database page (admin only): tables, rows without secrets, old sheet copies
  {
    const dt = api(admin, 'dbTables', {});
    ok(dt.sheet.name === 'Land Management RG2' && dt.groups[0].key === 'sale' && dt.groups[0].tables[0].name === 'Plots' && dt.groups[0].tables[0].rows > 0, 'db: tables grouped with row counts');
    const listed = [].concat(...dt.groups.map(g => g.tables.map(x => x.name)));
    ok(vm.runInContext('Object.keys(SCHEMA)', ctx).every(n => listed.includes(n)), 'db: every table is listed');
    const us = api(admin, 'dbRows', { table: 'Users' });
    ok(!us.head.includes('password_hash') && !us.head.includes('salt') && us.rows.length >= 1, 'db: user passwords never shown');
    let refused = false; try { api(lm, 'dbTables', {}); } catch (e) { refused = true; } ok(refused, 'db: only admin');
    const vals = [['', '', '1st Stage Start House', ''], ['Plot No', 'Marla', '1stStage', '1stStageDeadline'], ['21.45', '6.86', 'Start House', '20-Aug-2026'], ['23.05', '5', 'Start House', '20-Aug-2026'], ['', '', '', '']];
    const sv = api(admin, 'dbSaveSource', { key: 'house', values: vals });
    ok(sv.rows === 2 && sv.cols === 4, 'db: house tracker copy saved, empty rows dropped');
    const sr = api(admin, 'dbRows', { table: 'SRC_House_Construction_Tracker' });
    ok(sr.head[2] === '1st Stage Start House › 1stStage' && sr.head[3] === '1st Stage Start House › 1stStageDeadline' && sr.head[0] === 'Plot No' && sr.rows[0][0] === '21.45', 'db: two header rows joined into one heading');
    const dt2 = api(admin, 'dbTables', {});
    ok(dt2.sources.find(x => x.key === 'house').rows === 2 && dt2.sources.find(x => x.key === 'house').copied_at, 'db: copy shows rows and when it was made');
    for (const lang of ['en', 'ur']) { ui.S.lang = lang;
      try { let html = ui.VIEWS.database(dt2); ok(!/undefined|NaN|db\.|\[object Object\]/.test(html.replace(/=== undefined|!== undefined/g, '')) && /Notice|نوٹس/.test(html), 'db page renders ' + lang); }
      catch (e) { ok(false, 'db page ' + lang + ': ' + e.stack); } }
  }
}

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
