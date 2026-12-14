/**
 * Construction discount notices.
 *
 * Buyers who build get a conditional discount in 5 stages (start house, 1st lintel, plaster /
 * boundary / elevation, doors / windows / kitchen, liveable). Each stage has a deadline counted
 * from the possession date. The office sends letters per stage: notice -> reminder -> termination
 * of that stage's discount. Every letter is kept (letter no, date, sent / received, receiving scan).
 *
 *  ConstructionDiscounts: one row per plot (owner, marla, discount per marla per stage, stage done dates).
 *  Notices:               one row per letter per plot.
 */
var Notices = (function () {

  var KINDS = ['notice', 'reminder', 'termination'];
  var STATUS = ['pending', 'sent', 'received'];

  var DEFAULT_STAGES = [
    { no: 1, name: 'Start House', name_ur: 'تعمیرات کا آغاز', months: 2, deadline: '2026-08-20' },
    { no: 2, name: '1st Lintel', name_ur: 'پہلا لینٹر', months: 5, deadline: '2026-11-20' },
    { no: 3, name: 'Plaster, Boundary & Front Elevation', name_ur: 'پلستر، باؤنڈری وال اور فرنٹ ایلیویشن', months: 9, deadline: '2027-03-20' },
    { no: 4, name: 'Doors, Windows & Kitchen', name_ur: 'دروازے، کھڑکیاں اور کچن', months: 12, deadline: '2027-06-20' },
    { no: 5, name: 'Liveable', name_ur: 'رہائش کے قابل گھر', months: 16, deadline: '2027-10-20' },
  ];

  var NOT_NEW = 'واضح رہے کہ یہ کوئی نئی رعایت نہیں، بلکہ خریداری کے وقت دی گئی مشروط رعایت ہے؛ کام مقررہ تاریخ تک مکمل نہ ہونے پر یہ رقم آپ کے ذمے واجب الادا ہوگی۔\n';
  var OLD_NOT_NEW = 'واضح رہے کہ یہ کوئی نئی رعایت نہیں، بلکہ خریداری کے وقت دی گئی مشروط رعایت ہے؛ کام مقررہ تاریخ تک مکمل نہ ہونے پر یہ رقم آپ سے وصول کی جائے گی۔\n';
  var SIGN = '\n\nرفیق بلڈرز اینڈ ڈیولپرز';
  var OLD_SIGN = 'عرفان بیگ\nمینیجنگ ڈائریکٹر\n';
  /** Letter text. {placeholders} are filled per plot; see the list in the UI. */
  var DEFAULT_TEMPLATES = {
    notice: 'محترم کسٹمر\nالسلام علیکم، امید ہے آپ خیریت سے ہوں گے۔\n{history}' +
      'ایگریمنٹ کے مطابق آپ کو مندرجہ بالا مشروط رعایت اس شرط پر دی گئی ہے کہ آپ قبضہ کی تاریخ {possession} سے {months} ماہ کے اندر یعنی {deadline} تک {stage} کا مرحلہ مکمل کر لیں گے۔\n' +
      'اگر آپ اس مرحلے کی رعایت برقرار رکھنا چاہتے ہیں تو {deadline} تک اپنا گھر {stage} کے مرحلے تک لے جائیں۔ واضح رہے کہ اگر {deadline} تک {stage} کا مرحلہ مکمل نہ ہوا تو آپ اس مرحلے کی رعایت -/{disc_total} کے حقدار نہیں رہیں گے۔\n' + NOT_NEW +
      'کسی بھی قسم کی رہنمائی یا مزید معلومات کے لیے آپ ہمارے آفس سے رابطہ کر سکتے ہیں۔\n\nآپ کے تعاون کا بہت شکریہ' + SIGN,
    reminder: 'محترم کسٹمر\nالسلام علیکم، امید ہے آپ خیریت سے ہوں گے۔\n{history}' +
      'یہ خط آپ کو یاد دہانی کے طور پر بھیجا جا رہا ہے۔ جیسا کہ آپ کو پہلے خط کے ذریعے اطلاع دی گئی تھی، آپ مندرجہ بالا رعایت کے حقدار ہیں۔ اس رعایت کو برقرار رکھنے کے لیے ضروری ہے کہ آپ {deadline} تک {stage} کا مرحلہ مکمل کریں۔\n' +
      'واضح رہے کہ اگر مقررہ وقت یعنی {deadline} تک یہ مرحلہ مکمل نہ ہوا تو آپ طے شدہ ڈسکاؤنٹ -/{disc_total} کے حقدار نہیں رہیں گے۔\n' +
      'کسی بھی قسم کی رہنمائی یا مزید معلومات کے لیے آپ ہمارے آفس سے رابطہ کر سکتے ہیں۔\n\nآپ کے تعاون کا بہت شکریہ' + SIGN,
    termination: 'محترم کسٹمر\nالسلام علیکم، امید ہے آپ خیریت سے ہوں گے۔\n{history}' +
      'ایگریمنٹ کے مطابق آپ نے قبضہ کی تاریخ {possession} سے {months} ماہ کے اندر یعنی {deadline} تک {stage} کا مرحلہ مکمل کرنا تھا اور اسی بنیاد پر آپ کو مندرجہ بالا مشروط رعایت دی گئی تھی۔ اس بارے میں آپ کو {prev_letters} کے ذریعے باضابطہ اطلاع بھی دی گئی تھی۔\n' +
      'لہٰذا ہمیں آپ کو یہ اطلاع دیتے ہوئے نہایت افسوس ہو رہا ہے کہ مقررہ مدت میں یہ مرحلہ مکمل نہ ہونے کی وجہ سے آپ کو ملنے والا ڈسکاؤنٹ -/{disc_total} ختم کر دیا گیا ہے اور اب یہ رقم آپ کے ذمہ واجب الادا ہے۔\n' +
      '{next_line}\n' +
      'کسی بھی قسم کی رہنمائی یا مزید معلومات کے لیے آپ ہمارے آفس سے رابطہ کر سکتے ہیں۔\n\nآپ کے تعاون کا بہت شکریہ' + SIGN,
    next_line: 'یاد رہے کہ اب اگلا مرحلہ ({next_stage}) {next_deadline} تک (قبضہ کی تاریخ سے {next_months} ماہ کے اندر) مکمل کر کے آپ اس مرحلے کا ڈسکاؤنٹ -/{next_disc_total} برقرار رکھ سکتے ہیں۔ ہم امید کرتے ہیں کہ آپ یہ موقع ضائع نہیں کریں گے۔',
  };

  function json(key, fallback) { try { var v = JSON.parse(setting(key, '') || 'null'); return v || fallback; } catch (e) { return fallback; } }
  function stages() { return json('cn_stages', DEFAULT_STAGES); }
  function templates() {
    var saved = json('cn_templates', {});
    // the notice says this is not a new discount (user, 12 Dec 2026), also in a saved copy of the template
    if (saved.notice) saved.notice = String(saved.notice).split(OLD_NOT_NEW).join(NOT_NEW);
    if (saved.notice && String(saved.notice).indexOf(NOT_NEW.trim()) < 0) { var nl = String(saved.notice), at = nl.lastIndexOf('\n\n'), cut = at > 0 ? nl.lastIndexOf('\n', at - 1) + 1 : 0; if (cut > 0) saved.notice = nl.slice(0, cut) + NOT_NEW + nl.slice(cut); }
    // letters are signed by the company only (user, 12 Dec 2026)
    Object.keys(saved).forEach(function (k) { saved[k] = String(saved[k]).split(OLD_SIGN).join(''); });
    return Object.assign({}, DEFAULT_TEMPLATES, saved);
  }
  /** Envelope print: page size and where the address box sits, in mm from the top-left corner (user, 12 Dec 2026). */
  var ENV_DEFAULT = { size: 'DL', w: 220, h: 110, x: 95, y: 42, bw: 115, font: 16 };
  function envelope() { var e = Object.assign({}, ENV_DEFAULT, json('cn_envelope', {})); return e; }
  function saveEnvelope(u, p) {
    var e = {}; Object.keys(ENV_DEFAULT).forEach(function (k) { e[k] = k === 'size' ? str(p[k]) || 'custom' : Math.max(0, Math.min(500, num(p[k]) || ENV_DEFAULT[k])); });
    Db.setSetting('cn_envelope', JSON.stringify(e));
    audit(u, 'cn.envelope_saved', 'Settings', '', e);
    return e;
  }

  function config() {
    return { stages: stages(), templates: templates(), defaults: DEFAULT_TEMPLATES, possession: setting('cn_possession', '2026-06-20'),
      prefix: setting('cn_prefix', 'R2'), letterhead: setting('cn_letterhead', 'blank'), envelope: envelope() };
  }

  function rowsOf(projectId) { return Db.where('ConstructionDiscounts', 'project_id', String(projectId)); }

  function list(u, projectId) {
    var pid = String(required(projectId, 'project'));
    var notices = Db.where('Notices', 'project_id', pid), byCd = {};
    notices.forEach(function (n) { (byCd[n.cd_id] = byCd[n.cd_id] || []).push(n); });
    var plots = {}, cust = {};
    Db.where('Plots', 'project_id', pid).forEach(function (p) { plots[p.plot_no] = p; });
    Db.all('Customers').forEach(function (c) { cust[c.id] = c; });
    var rows = rowsOf(pid).map(function (r) {
      var p = plots[r.plot_no], c = p ? cust[p.current_customer_id] || {} : {};
      // phone for the envelope: the row's own, else the plot owner's from Customers
      return Object.assign({}, r, { plot_id: p ? p.id : '', construction_status: p ? p.construction_status : '', phone: str(r.phone) || str(c.phone), notices: byCd[r.id] || [] });
    }).sort(function (a, b) { return num(a.plot_no) - num(b.plot_no); });
    // no notice until the plot is reconciled with its agreement (user, 14 Dec 2026)
    var rc = reconRows(pid), rcBy = {};
    rc.forEach(function (x) { rcBy[x.plot_no] = x; });
    rows.forEach(function (r) { var x = rcBy[r.plot_no] || {}; r.rc_state = x.state || 'open'; r.rc_ok = !!x.ok; });
    return { config: config(), rows: rows, recon: rc, today: today(), next_no: nextNumbers(notices) };
  }

  /** Next letter no per stage: PREFIX/0S/NNN, where NNN counts distinct letter numbers already used in that stage. */
  function nextNumbers(notices) {
    var prefix = setting('cn_prefix', 'R2'), out = {};
    stages().forEach(function (s) {
      var used = {}, max = 0, pre = prefix + '/' + ('0' + s.no).slice(-2) + '/';
      notices.forEach(function (n) {
        if (String(n.stage) !== String(s.no)) return;
        used[n.letter_no] = true;
        if (String(n.letter_no).indexOf(pre) === 0) max = Math.max(max, int(String(n.letter_no).slice(pre.length)));
      });
      out[s.no] = pre + ('00' + (max + 1)).slice(-3);
    });
    return out;
  }

  var CD_FIELDS = ['plot_no', 'marla', 'owner_name', 'cnic', 'phone', 'address', 'agreement_date', 'possession_date',
    'disc_1', 'disc_2', 'disc_3', 'disc_4', 'disc_5', 'done_1', 'done_2', 'done_3', 'done_4', 'done_5', 'possession_applied', 'excluded', 'notes'];

  function clean(p) {
    var o = {};
    CD_FIELDS.forEach(function (f) { if (p[f] !== undefined) o[f] = str(p[f]); });
    ['disc_1', 'disc_2', 'disc_3', 'disc_4', 'disc_5'].forEach(function (f) { if (o[f] !== undefined) o[f] = String(num(String(o[f]).replace(/,/g, ''))); });
    if (o.marla !== undefined) o.marla = String(num(o.marla));
    ['possession_applied', 'excluded'].forEach(function (f) { if (o[f] !== undefined) o[f] = bool(o[f]) || o[f] === 'on' ? 'TRUE' : 'FALSE'; });
    ['agreement_date', 'possession_date', 'done_1', 'done_2', 'done_3', 'done_4', 'done_5'].forEach(function (f) {
      if (o[f] && !/^\d{4}-\d{2}-\d{2}$/.test(o[f])) fail('err.date', { field: f });
    });
    return o;
  }

  function save(u, p) {
    var data = clean(p), pid = String(required(p.project_id, 'project'));
    if (p.id) {
      var rec = Db.get('ConstructionDiscounts', p.id);
      if (data.plot_no && data.plot_no !== rec.plot_no && rowsOf(pid).some(function (r) { return r.plot_no === data.plot_no; })) fail('err.duplicate', { field: data.plot_no });
      Db.update('ConstructionDiscounts', rec.id, Object.assign(data, { updated_at: nowIso() }));
      audit(u, 'cn.saved', 'ConstructionDiscounts', rec.id, data);
      return rec.id;
    }
    required(data.plot_no, 'plot');
    if (rowsOf(pid).some(function (r) { return r.plot_no === data.plot_no; })) fail('err.duplicate', { field: data.plot_no });
    var ins = Db.insert('ConstructionDiscounts', Object.assign({ project_id: pid, possession_date: setting('cn_possession', '2026-06-20') }, data, { updated_at: nowIso() }));
    audit(u, 'cn.added', 'ConstructionDiscounts', ins.id, data);
    return ins.id;
  }

  /** Stage done (date) or undone (''), for one or many plots. */
  function done(u, p) {
    var st = int(p.stage); if (st < 1 || st > 5) fail('err.required', { field: 'stage' });
    var date = str(p.date); if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) fail('err.date', { field: 'date' });
    (p.ids || [p.id]).forEach(function (id) {
      var patch = { updated_at: nowIso() }; patch['done_' + st] = date;
      var rec = Db.get('ConstructionDiscounts', id);
      Db.update('ConstructionDiscounts', rec.id, patch);
      syncPlotStage(u, Db.get('ConstructionDiscounts', rec.id), date || today());
    });
    audit(u, 'cn.stage_done', 'ConstructionDiscounts', '', { ids: p.ids || [p.id], stage: st, date: date });
    return true;
  }

  /** Stage reached = the highest stage with every stage before it done. */
  function reached(r) { var n = 0; for (var i = 1; i <= 5; i++) { if (str(r['done_' + i])) n = i; else break; } return n; }
  function plotOf(r) { return Db.where('Plots', 'project_id', String(r.project_id)).filter(function (x) { return x.plot_no === r.plot_no; })[0]; }
  /** Stage marked in Notices: the plot's site stage and construction status follow it (one place for the stage, user 14 Dec 2026). */
  function syncPlotStage(u, r, date) {
    var pl = plotOf(r); if (!pl || typeof Plots === 'undefined') return;
    var n = reached(r);
    if (String(n) !== str(pl.site_stage)) Plots.applySiteStage(u, pl, n, date, 'Notices');
  }
  function cdOf(plot) { return rowsOf(String(plot.project_id)).filter(function (r) { return r.plot_no === plot.plot_no; })[0]; }
  /** Site stage entered on the plot page: stages up to it are done (first date kept), later ones cleared. */
  function onSiteStage(u, plot, st, date) {
    var r = cdOf(plot); if (!r) return;
    var patch = { updated_at: nowIso() };
    for (var i = 1; i <= 5; i++) patch['done_' + i] = i <= st ? (str(r['done_' + i]) || date) : '';
    Db.update('ConstructionDiscounts', r.id, patch);
  }
  function onPossession(u, plot, date) {
    var r = cdOf(plot); if (r) Db.update('ConstructionDiscounts', r.id, { possession_applied: 'TRUE', updated_at: nowIso() });
  }
  /** Plot moved to a new owner: the Notices row follows (letters go to the new owner). */
  function onTransfer(u, plot, c) {
    var r = cdOf(plot); if (!r) return;
    Db.update('ConstructionDiscounts', r.id, { owner_name: str(c.name), cnic: str(c.cnic), phone: str(c.phone), address: str(c.address) || str(r.address), updated_at: nowIso() });
    audit(u, 'cn.owner_changed', 'ConstructionDiscounts', r.id, { from: r.owner_name, to: c.name });
  }
  /** Sale cancelled or plot taken back: the plot is kept apart in Reconciliation, so no letter goes. */
  function onBackToCompany(u, plot, ev, date) {
    if (!cdOf(plot)) return;
    var pid = String(plot.project_id), rec = Db.where('Reconcile', 'project_id', pid).filter(function (r) { return r.plot_no === plot.plot_no; })[0];
    var patch = { status: 'separate', reason: 'cancelled', remark: ev + ' ' + date, authority: 'App', decided_by: u.name || u.email || u.id, decided_at: nowIso(), snapshot: '', updated_at: nowIso() };
    if (rec) Db.update('Reconcile', rec.id, patch); else Db.insert('Reconcile', Object.assign({ project_id: pid, plot_no: plot.plot_no }, patch));
  }

  /** Make one letter (same no + date) for many plots. Plots that already have this stage + kind are skipped unless again=true. */
  function create(u, p) {
    var st = int(p.stage), kind = str(p.kind);
    if (st < 1 || st > 5) fail('err.required', { field: 'stage' });
    if (KINDS.indexOf(kind) < 0) fail('err.required', { field: 'kind' });
    var letterNo = required(p.letter_no, 'letter_no'), date = validDate(p.letter_date, 'letter_date');
    var made = [], skipped = [], blocked = [], okBy = {}, sepBy = {};
    if ((p.ids || []).length) reconRows(String(Db.get('ConstructionDiscounts', p.ids[0]).project_id)).forEach(function (x) { okBy[x.plot_no] = x.ok; sepBy[x.plot_no] = x.state === 'separate'; });
    (p.ids || []).forEach(function (id) {
      var r = Db.get('ConstructionDiscounts', id);
      if (sepBy[r.plot_no]) { skipped.push(r.plot_no); return; }
      if (!okBy[r.plot_no]) { blocked.push(r.plot_no); return; }
      var has = Db.where('Notices', 'cd_id', r.id).some(function (n) { return String(n.stage) === String(st) && n.kind === kind; });
      if (has && !bool(p.again)) { skipped.push(r.plot_no); return; }
      var rec = Db.insert('Notices', { project_id: r.project_id, cd_id: r.id, plot_no: r.plot_no, stage: String(st), kind: kind, letter_no: letterNo,
        letter_date: date, amount: String(Math.round(num(r['disc_' + st]) * num(r.marla))), status: 'pending', created_by: u.id });
      made.push(rec.id);
    });
    audit(u, 'cn.letters_made', 'Notices', '', { stage: st, kind: kind, letter_no: letterNo, count: made.length });
    return { made: made, skipped: skipped, blocked: blocked };
  }

  /** Mark letters pending / sent / received, with how they went, the date and the receiving scan link. */
  function mark(u, p) {
    var status = str(p.status);
    if (STATUS.indexOf(status) < 0) fail('err.required', { field: 'status' });
    var date = str(p.date); if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) fail('err.date', { field: 'date' });
    (p.notice_ids || []).forEach(function (id) {
      var n = Db.get('Notices', id), patch = { status: status };
      if (status === 'pending') { patch.sent_on = ''; patch.received_on = ''; }
      if (status === 'sent') { patch.sent_on = date || today(); patch.received_on = ''; if (p.sent_via !== undefined) patch.sent_via = str(p.sent_via); }
      if (status === 'received') { patch.received_on = date || today(); if (!n.sent_on) patch.sent_on = patch.received_on; if (p.sent_via) patch.sent_via = str(p.sent_via); }
      if (p.scan_url !== undefined) patch.scan_url = str(p.scan_url);
      if (p.notes !== undefined) patch.notes = str(p.notes);
      Db.update('Notices', n.id, patch);
    });
    audit(u, 'cn.letters_marked', 'Notices', '', { ids: p.notice_ids, status: status });
    return true;
  }

  /** Take a plot off the Notices list (admin), only when it is not sold in Plots, e.g. a sale that was returned (user, 14 Dec 2026).
   *  Its letters and its reconciliation row go too; the audit log keeps a full copy. */
  function removePlot(u, p) {
    var r = Db.get('ConstructionDiscounts', p.id), pl = Db.where('Plots', 'project_id', String(r.project_id)).filter(function (x) { return x.plot_no === r.plot_no; })[0];
    if (!str(p.reason)) fail('err.required', { field: 'remark' });
    if (pl && pl.sale_status !== 'available') fail('err.cn_sold');
    var letters = Db.where('Notices', 'cd_id', r.id), recs = Db.where('Reconcile', 'project_id', String(r.project_id)).filter(function (x) { return x.plot_no === r.plot_no; });
    [['Notices', letters], ['Reconcile', recs], ['ConstructionDiscounts', [r]]].forEach(function (t) {
      var sh = SpreadsheetApp.getActive().getSheetByName(t[0]);
      t[1].map(function (x) { return x._row; }).sort(function (a, b) { return b - a; }).forEach(function (n) { sh.deleteRow(n); });
      Db.clearCache();
    });
    audit(u, 'cn.plot_removed', 'ConstructionDiscounts', r.id, { row: r, letters: letters, recon: recs, reason: str(p.reason) });
    return { letters: letters.length };
  }

  function removeNotice(u, p) {
    var n = Db.get('Notices', p.id);
    if (n.status !== 'pending' && u.role !== 'admin') fail('err.not_allowed');
    var sh = SpreadsheetApp.getActive().getSheetByName('Notices');
    sh.deleteRow(n._row); Db.clearCache();
    audit(u, 'cn.letter_deleted', 'Notices', n.id, n);
    return true;
  }

  function saveConfig(u, p) {
    if (p.stages) {
      var st = (p.stages || []).slice(0, 5).map(function (s, i) {
        var d = str(s.deadline); if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) fail('err.date', { field: 'deadline' });
        return { no: i + 1, name: str(s.name), name_ur: str(s.name_ur), months: num(s.months), deadline: d };
      });
      Db.setSetting('cn_stages', JSON.stringify(st));
    }
    if (p.templates) {
      var tp = {};
      Object.keys(DEFAULT_TEMPLATES).forEach(function (k) { if (p.templates[k] !== undefined && str(p.templates[k]) !== str(DEFAULT_TEMPLATES[k])) tp[k] = String(p.templates[k]); });
      Db.setSetting('cn_templates', JSON.stringify(tp));
    }
    if (p.possession !== undefined) { if (p.possession && !/^\d{4}-\d{2}-\d{2}$/.test(p.possession)) fail('err.date', { field: 'possession' }); Db.setSetting('cn_possession', str(p.possession)); }
    if (p.prefix !== undefined) Db.setSetting('cn_prefix', str(p.prefix) || 'R2');
    if (p.letterhead !== undefined) Db.setSetting('cn_letterhead', str(p.letterhead) === 'print' ? 'print' : 'blank');
    audit(u, 'cn.config_saved', 'Settings', '', { stages: !!p.stages, templates: !!p.templates });
    return config();
  }

  /**
   * Bring in the old tracker. rows: [{plot_no, marla, owner_name, address, agreement_date, possession_date,
   * disc:[5 per-marla], done:[5 dates], possession_applied, notices:[{stage, kind, letter_no, letter_date, status, sent_on, scan_url, sent_via, notes}]}]
   * A plot already in the list is updated; its letters are added only when that stage + kind is not there yet.
   */
  function importRows(u, p) {
    var pid = String(required(p.project_id, 'project')), added = 0, updated = 0, letters = 0, errors = [];
    var byNo = {}; rowsOf(pid).forEach(function (r) { byNo[r.plot_no] = r; });
    (p.rows || []).forEach(function (x, i) {
      try {
        var d = { plot_no: str(x.plot_no), marla: x.marla, owner_name: x.owner_name, cnic: x.cnic, phone: x.phone, address: x.address,
          agreement_date: x.agreement_date, possession_date: x.possession_date || setting('cn_possession', '2026-06-20'),
          possession_applied: x.possession_applied, excluded: x.excluded, notes: x.notes };
        (x.disc || []).forEach(function (v, k) { d['disc_' + (k + 1)] = v; });
        (x.done || []).forEach(function (v, k) { if (v) d['done_' + (k + 1)] = v; });
        Object.keys(d).forEach(function (k) { if (d[k] === undefined || d[k] === null) delete d[k]; });
        required(d.plot_no, 'plot');
        var c = clean(d), rec = byNo[d.plot_no];
        if (rec) { Db.update('ConstructionDiscounts', rec.id, Object.assign(c, { updated_at: nowIso() })); updated++; }
        else { rec = Db.insert('ConstructionDiscounts', Object.assign({ project_id: pid }, c, { updated_at: nowIso() })); byNo[d.plot_no] = rec; added++; }
        var have = Db.where('Notices', 'cd_id', rec.id);
        (x.notices || []).forEach(function (n) {
          var st = String(int(n.stage)), kind = str(n.kind);
          if (KINDS.indexOf(kind) < 0 || !(int(st) >= 1 && int(st) <= 5)) return;
          if (have.some(function (h) { return String(h.stage) === st && h.kind === kind; })) return;
          var status = STATUS.indexOf(str(n.status)) >= 0 ? str(n.status) : 'sent';
          var disc = num((x.disc || [])[int(st) - 1]);
          have.push(Db.insert('Notices', { project_id: pid, cd_id: rec.id, plot_no: rec.plot_no, stage: st, kind: kind, letter_no: str(n.letter_no),
            letter_date: str(n.letter_date), amount: String(Math.round(disc * num(c.marla || rec.marla))), status: status,
            sent_on: status === 'pending' ? '' : str(n.sent_on || n.letter_date), received_on: status === 'received' ? str(n.received_on || n.letter_date) : '',
            sent_via: str(n.sent_via), scan_url: str(n.scan_url), notes: str(n.notes), created_by: u.id }));
          letters++;
        });
      } catch (e) {
        if (!(e instanceof AppError)) throw e;
        errors.push({ row: i + 1, plot_no: x && x.plot_no, code: e.code, params: e.params });
      }
    });
    audit(u, 'cn.imported', 'ConstructionDiscounts', '', { added: added, updated: updated, letters: letters, errors: errors.length });
    return { added: added, updated: updated, letters: letters, errors: errors };
  }

  /** Add every sold plot of the project that is not in the list yet (owner from Customers, discount 0 until filled in). */
  function addSold(u, p) {
    var pid = String(required(p.project_id, 'project')), have = {}, rows = [];
    rowsOf(pid).forEach(function (r) { have[r.plot_no] = true; });
    var cust = {}; Db.all('Customers').forEach(function (c) { cust[c.id] = c; });
    Db.where('Plots', 'project_id', pid).forEach(function (pl) {
      if (have[pl.plot_no] || ['sold', 'payment_cleared', 'registry_in_process', 'registered'].indexOf(pl.sale_status) < 0) return;
      var c = cust[pl.current_customer_id] || {};
      rows.push({ project_id: pid, plot_no: pl.plot_no, marla: str(pl.size_marla) || String(Math.round(num(pl.area_sqft) / 272.25 * 100) / 100),
        owner_name: str(c.name), cnic: str(c.cnic), phone: str(c.phone), address: str(c.address), agreement_date: str(pl.sold_on).slice(0, 10),
        possession_date: setting('cn_possession', '2026-06-20'), updated_at: nowIso() });
    });
    if (rows.length) Db.insertMany('ConstructionDiscounts', rows);
    audit(u, 'cn.added_sold', 'ConstructionDiscounts', '', { count: rows.length });
    return rows.length;
  }

  /** A plot was sold: put it in the Notices list with the discount details given on the sale form (user, 12 Dec 2026). */
  function onSale(u, plot, cust, p) {
    var pid = String(plot.project_id), c = cust || {};
    var data = clean({ plot_no: plot.plot_no, marla: num(plot.size_marla) > 0 ? str(plot.size_marla) : (num(plot.area_sqft) > 0 ? String(Math.round(num(plot.area_sqft) / 272.25 * 100) / 100) : ''),
      owner_name: str(c.name), cnic: str(c.cnic), phone: str(c.phone), address: str(p.cn_address) || str(c.address),
      agreement_date: str(p.cn_agreement) || str(p.date).slice(0, 10), possession_date: str(p.cn_possession) || setting('cn_possession', '2026-06-20') });
    [1, 2, 3, 4, 5].forEach(function (i) { var v = p['cn_disc_' + i]; if (v !== undefined && str(v) !== '') data['disc_' + i] = String(num(String(v).replace(/,/g, ''))); });
    // the sale agreement goes to Reconciliation; notices wait until it matches (user, 14 Dec 2026)
    // a new sale = a new agreement: link and discount as typed now (empty = still to be entered)
    reconSave(u, { plot_no: plot.plot_no, project_id: pid, agr_date: data.agreement_date, agr_buyer: data.owner_name, agr_marla: data.marla,
      agr_url: str(p.rc_url), agr_disc: str(p.rc_disc), agr_stages: '', agr_note: '' });
    // a new sale needs a fresh agreement check: the old decision does not carry over
    var rcRec = Db.where('Reconcile', 'project_id', pid).filter(function (r) { return r.plot_no === plot.plot_no; })[0];
    if (rcRec && rcRec.status) Db.update('Reconcile', rcRec.id, { status: '', reason: '', remark: '', authority: '', decided_by: '', decided_at: '', snapshot: '', updated_at: nowIso() });
    var old = rowsOf(pid).filter(function (r) { return r.plot_no === plot.plot_no; })[0];
    if (old) {
      // a resale: new owner and dates; discounts change only when typed on the form
      Db.update('ConstructionDiscounts', old.id, Object.assign(data, { excluded: 'FALSE', updated_at: nowIso() }));
      audit(u, 'cn.saved', 'ConstructionDiscounts', old.id, { from: 'sale' });
      return old.id;
    }
    var ins = Db.insert('ConstructionDiscounts', Object.assign({ project_id: pid }, data, { updated_at: nowIso() }));
    audit(u, 'cn.added', 'ConstructionDiscounts', ins.id, { from: 'sale' });
    return ins.id;
  }

  // ------------------------------------------------------------------ reconciliation (user, 14 Dec 2026)
  // Every sold plot is checked against its sale agreement before any notice goes: sold in Plots, in the Notices list,
  // the agreement's construction discount = the 5 stage discounts, same marla, owner and agreement date, PDF linked.
  // A plot with any difference waits until an admin approves it with a remark and the authority who allowed it,
  // or puts it on hold. If the data changes after the approval, the plot waits again.
  var SOLD = ['sold', 'payment_cleared', 'registry_in_process', 'registered'];
  var REC_FIELDS = ['agr_url', 'agr_date', 'agr_buyer', 'agr_marla', 'agr_disc', 'agr_stages', 'agr_note'];
  var NAME_SKIP = { muhammad: 1, mian: 1, haji: 1, hafiz: 1, rana: 1, sheikh: 1, malik: 1, sb: 1, dr: 1, mr: 1, ch: 1, s: 1, o: 1, w: 1, d: 1, c: 1, m: 1, and: 1 };
  function nameWords(v) {
    return String(v || '').toLowerCase().replace(/\b[sdwc]\/o\b.*$/, '').split(/[^a-z]+/).filter(function (w) { return w.length > 2 && !NAME_SKIP[w]; });
  }
  /** Two names are the same person when they share a word (titles left out); an empty name never differs. */
  function sameName(a, b) {
    var x = nameWords(a), y = nameWords(b);
    if (!x.length || !y.length) return true;
    return x.some(function (w) { return y.indexOf(w) >= 0 || y.some(function (z) { return z.indexOf(w) === 0 || w.indexOf(z) === 0; }); });
  }
  function marlaOfPlot(pl) { return num(pl.size_marla) > 0 ? num(pl.size_marla) : Math.round(num(pl.area_sqft) / 272.25 * 100) / 100; }
  function stageList(v) { return String(v || '').split(/[\/,\s]+/).filter(String).map(function (x) { return Math.round(num(String(x).replace(/,/g, ''))); }); }
  function fingerprint(x) { return JSON.stringify([x.issues, x.agr_disc, x.cd_total, x.cd_stages, x.marla, x.owner, x.agr_date, x.cd_date, x.sale_status]); }

  function reconRows(pid) {
    var plots = {}, cust = {}, cds = {}, recs = {}, keys = {};
    Db.all('Customers').forEach(function (c) { cust[c.id] = c; });
    Db.where('Plots', 'project_id', pid).forEach(function (pl) { plots[pl.plot_no] = pl; if (SOLD.indexOf(pl.sale_status) >= 0) keys[pl.plot_no] = 1; });
    rowsOf(pid).forEach(function (r) { cds[r.plot_no] = r; keys[r.plot_no] = 1; });
    Db.where('Reconcile', 'project_id', pid).forEach(function (r) { recs[r.plot_no] = r; keys[r.plot_no] = 1; });
    return Object.keys(keys).sort(function (a, b) { return num(a) - num(b) || (a < b ? -1 : 1); }).map(function (no) {
      var pl = plots[no], cd = cds[no], rec = recs[no] || {}, c = pl ? cust[pl.current_customer_id] || {} : {};
      var sold = !!pl && SOLD.indexOf(pl.sale_status) >= 0, issues = [];
      var cdSt = cd ? [1, 2, 3, 4, 5].map(function (i) { return Math.round(num(cd['disc_' + i])); }) : [];
      var cdTotal = cdSt.reduce(function (a, v) { return a + v; }, 0), hasAgr = str(rec.agr_disc) !== '';
      if (!sold) issues.push(pl ? 'not_sold' : 'no_plot');
      if (sold && !cd) issues.push('no_notice');
      if (!hasAgr) issues.push('no_agr');
      if (!str(rec.agr_url)) issues.push('no_pdf');
      if (cd && hasAgr && Math.round(num(rec.agr_disc)) !== cdTotal) issues.push('disc_diff');
      var ag = stageList(rec.agr_stages);
      if (cd && ag.length === 5 && ag.join('/') !== cdSt.join('/')) issues.push('stage_diff');
      var pm = pl ? marlaOfPlot(pl) : 0;
      if (cd && pm && Math.abs(num(cd.marla) - pm) > 0.05) issues.push('marla_diff');
      else if (cd && num(rec.agr_marla) && Math.abs(num(cd.marla) - num(rec.agr_marla)) > 0.05) issues.push('marla_diff');
      if (cd && c.name && !sameName(cd.owner_name, c.name)) issues.push('owner_diff');
      else if (cd && rec.agr_buyer && !sameName(cd.owner_name, rec.agr_buyer)) issues.push('owner_diff');
      if (cd && rec.agr_date && cd.agreement_date && String(cd.agreement_date).slice(0, 10) !== String(rec.agr_date).slice(0, 10)) issues.push('date_diff');
      var x = { plot_no: no, plot_id: pl ? pl.id : '', cd_id: cd ? cd.id : '', rec_id: rec.id || '', sale_status: pl ? pl.sale_status : '',
        customer: str(c.name), owner: cd ? str(cd.owner_name) : '', marla: cd ? str(cd.marla) : (pm ? String(pm) : ''), plot_marla: pm ? String(pm) : '',
        cd_date: cd ? str(cd.agreement_date).slice(0, 10) : '', cd_total: cdTotal, cd_stages: cdSt.join('/'),
        agr_url: str(rec.agr_url), agr_date: str(rec.agr_date).slice(0, 10), agr_buyer: str(rec.agr_buyer), agr_marla: str(rec.agr_marla),
        agr_disc: str(rec.agr_disc), agr_stages: str(rec.agr_stages), agr_note: str(rec.agr_note),
        status: str(rec.status), reason: str(rec.reason), remark: str(rec.remark), authority: str(rec.authority), decided_by: str(rec.decided_by), decided_at: str(rec.decided_at), issues: issues };
      var fp = fingerprint(x);
      // 'separate': booked for an owner, no proper sale entry, no construction discount: stays listed, never gets a notice (user, 14 Dec 2026)
      // the old "do not send letters" tick on the Notices row now counts as kept apart
      if (!rec.status && cd && bool(cd.excluded)) { x.status = 'separate'; x.reason = 'old_tick'; }
      x.state = x.status === 'separate' ? 'separate' : rec.status === 'hold' ? 'hold' : !issues.length ? 'clear' : rec.status === 'ok' && rec.snapshot === fp ? 'approved' : rec.status === 'ok' ? 'changed' : 'open';
      x.ok = x.state === 'clear' || x.state === 'approved';
      return x;
    });
  }

  function recon(u, projectId) { return reconRows(String(required(projectId, 'project'))); }

  /** Agreement details of one plot, as read from its sale agreement. */
  function reconSave(u, p) {
    var pid = String(required(p.project_id, 'project')), no = required(p.plot_no, 'plot'), d = {};
    REC_FIELDS.forEach(function (f) { if (p[f] !== undefined) d[f] = str(p[f]); });
    if (d.agr_disc !== undefined && d.agr_disc !== '') d.agr_disc = String(Math.round(num(d.agr_disc.replace(/,/g, ''))));
    if (d.agr_marla !== undefined && d.agr_marla !== '') d.agr_marla = String(num(d.agr_marla));
    if (d.agr_stages) { var a = stageList(d.agr_stages); if (a.length !== 5) fail('err.required', { field: 'agr_stages' }); d.agr_stages = a.join('/'); }
    if (d.agr_date && !/^\d{4}-\d{2}-\d{2}$/.test(d.agr_date)) fail('err.date', { field: 'agr_date' });
    var rec = Db.where('Reconcile', 'project_id', pid).filter(function (r) { return r.plot_no === no; })[0];
    if (rec) Db.update('Reconcile', rec.id, Object.assign(d, { updated_at: nowIso() }));
    else rec = Db.insert('Reconcile', Object.assign({ project_id: pid, plot_no: no }, d, { updated_at: nowIso() }));
    audit(u, 'rc.saved', 'Reconcile', rec.id, Object.assign({ plot_no: no }, d));
    return rec.id;
  }

  /** OK (notices may go), hold (stop notices) or reopen, with a remark and the authority who allowed it. */
  function reconDecide(u, p) {
    var pid = String(required(p.project_id, 'project')), status = str(p.status);
    if (['ok', 'hold', 'separate', ''].indexOf(status) < 0) fail('err.required', { field: 'status' });
    var remark = status ? required(p.remark, 'remark') : str(p.remark), authority = status ? required(p.authority, 'authority') : '';
    var reason = status === 'separate' ? required(p.reason, 'reason') : '';
    var rows = reconRows(pid), recs = {};
    Db.where('Reconcile', 'project_id', pid).forEach(function (r) { recs[r.plot_no] = r; });
    (p.plot_nos || []).forEach(function (no) {
      var x = rows.filter(function (r) { return r.plot_no === no; })[0]; if (!x) return;
      var patch = { status: status, reason: reason, remark: remark, authority: authority, decided_by: u.name || u.email || u.id, decided_at: nowIso(), snapshot: status === 'ok' ? fingerprint(x) : '', updated_at: nowIso() };
      if (status !== 'separate' && x.cd_id && bool(Db.get('ConstructionDiscounts', x.cd_id).excluded)) Db.update('ConstructionDiscounts', x.cd_id, { excluded: 'FALSE', updated_at: nowIso() });
      if (recs[no]) Db.update('Reconcile', recs[no].id, patch);
      else Db.insert('Reconcile', Object.assign({ project_id: pid, plot_no: no }, patch));
    });
    audit(u, 'rc.decided', 'Reconcile', '', { plot_nos: p.plot_nos, status: status, reason: reason, remark: remark, authority: authority });
    return true;
  }

  /** The agreement check done on 13 Dec 2026 (every agreement linked in the sale sheet): plot, Drive file, date, buyer, marla, construction discount /M ('' = not written), stages, note. */
  var AGR_SEED = [["22.03","1jxNYf8letWoR5uRJ9g6YhbeyaWQZ-P6z","2024-07-16","Imran C/O Adnan Aslam","8.5","","","agr 16-Jul-2024 Imran c/o Adnan Aslam; combined agr 22.03+22.05 17 marla; \"Special Discount /M 2,40,000\" (not split), note: special discount for construction on BOTH plots, one house in time + second after. Sale sheet constr=0, tracker=0"],["22.05","18_nOjbXHlZ8hM_cjH0GitLEI_cfQqYvk","2024-07-16","Imran C/O Adnan Aslam","8.5","","","same agr as 22.03"],["22.07","17iLx_-zLMbumUIOOyH95INCaD734hFwv","2024-08-20","Ammar ali Raza","8.5","300000","",""],["22.09","1KeJBTnhAujcYBDoa8GBB7HO7nzdA-SxM","2024-11-19","Ghazanfar SB","8.5","250000","",""],["22.11","1DapIxY6QXgk5jLIwI5VhxZSGYhWptZjj","2024-11-19","Ghazanfar SB","8.5","250000","",""],["22.13","1-FIZ2laEGQ4mCSRXJikWHfMp_C7VrPR8","2025-09-25","Rana M Saeed & Rana Danyal Saeed","8.5","175000","","agr 25-Sep-2025 Rana M Saeed & Danyal Saeed for 22.13,23.10,23.12,23.14; constr 1,75,000 OK. Sale sheet shows 22.13 RT/available with no buyer; tracker+sheet date 20-Sep-2025 vs agr 25-Sep-2025"],["23.03","1Xk2wlEmo47MlZ8pgd-0bEoHJI3Nb3rws","2024-10-29","Ahamd Raza","7","250000","70000/30000/30000/30000/90000",""],["23.04","11Zvu767etV0f8zPzd_WERyRgjdGYohop","2025-01-06","Haji Umer Hayat","8.5","225000","",""],["23.05","1r6VopOL1NlCiIWWDaZTD40cvI6gFi9Bl","2024-10-24","Ayehsa Siddiqa tarar","7","0","","agr 24-Oct-2024 Ayesha Siddiqa Tarar; agreement has NO construction discount, only \"Discount for Cash Payment /M 2,40,000\". Sheet + tracker treat 2,40,000 as construction (64/32/32/32/80)"],["23.06","1NncRyYUcGPUthOTCZ1u9qbBtVJ_IG3Xj","2025-09-04","Muhammad Rizwan","8.5","175000","",""],["23.08","1CGBmMIVLwLEz0K4mjChWkVXsyyJ2M0bT","2024-09-26","Zahid Husain S/O Ali akbar","8.5","300000","",""],["23.10","1MWMS5JR60HbRshVh3A2y08hMtOO5ZV10","2025-09-25","M Saeed & danyal Saeed","8.5","175000","","same agr as 22.13 (25-Sep-2025), constr 1,75,000 OK; date 20-Sep vs 25-Sep"],["23.12","1pMMefUIPfKLnEzMAHf0Co7_jEq2R7ksu","2025-09-25","M Saeed & danyal Saeed","8.5","175000","","same agr as 22.13, constr 1,75,000 OK; date 20-Sep vs 25-Sep"],["23.14","1J9kZBGEqQdxP2sNQYqdGHjq2-BYlBkhh","2025-09-25","Rana M Saeed & Rana Danyal Saeed","8.5","175000","","same agr as 22.13; sale sheet shows 23.14 RT/available, tracker has M Saeed"],["24.03","1QkjcRuDDIQ-Lqq3e1fr22b2BsW_AWDDI","2024-11-09","Nabeela Sajid","5.5","250000","",""],["24.04","1XAsMwXOPXd01NbN4JQApyONxJyKGSiAO","2024-07-30","Usman Aslam","7","300000","","linked PDF is agr 24-Jul-2024 Usman Aslam for 29.04,29.12,24.06,28.06,28.12,25.04 - does NOT list 24.04 (constr 3,00,000). 24.04 is listed in the 24.06 PDF (30-Jul-2024). Amount 3,00,000 OK either way"],["24.05","17iPLRk5xXe1VBmE_UiRGtRD65YnvSqdu","2025-12-07","Sanam Tufail w/o Imran Safdar","5.5","175000","",""],["24.06","1IJfRjpoUseGmSd-H7YLyz_fBwwRgVxgr","2024-07-30","Usman Aslam","7","300000","",""],["24.07","1KhIYa0_Zht4pxWLqKam8O-sKn4xYIl49","2026-04-14","Shahzaib ur Rehman","5.5","0","",""],["24.08","1aY7DpJ62OiMy8qdY7JyrgOc8nuSlOg-K","2025-02-15","Usman Aslam","7","","","linked PDF is 15-Feb-2025 exchange note: Usman Aslam returns 28.06, takes 24.08 (+1.5 marla @1,25,000). No construction discount written; tracker has 3,00,000 (from original 30-Jul-2024 deal)"],["24.09","1kEB04xBGvGnlzV0qmM-eOulIgv9zj3Mc","2026-06-29","Ch Yahya S/O M Ashfaq kako","5.5","0","",""],["24.10","1rL2CyrpbSTDcdCmPOVjzPyNKXmqv1nsP","2025-04-23","Usman Aslam","7","225000","",""],["24.11","1CYjQtQjNsmfCWmuzYwPb6J_sQOz-05Kt","2026-06-29","","5.5","","","linked PDF is blank / could not be read. Sale sheet buyer Ch Yahya (29-Jun-2026); tracker still shows \"Fahim\" 7-Apr-2024 with 0"],["24.13","1vq0LqgHGW8Xq3tmCmFM-0AJBIMDKO3Ac","2026-06-29","Ch Yahya S/O M Ashfaq kako","5.5","0","",""],["24.15","1j4z22DMH-SJCLG4kU9sfANbntiQqLv7C","2026-06-29","Ch Yahya S/O M Ashfaq kako","5.5","0","",""],["25.02","1aC8ttQd843-2ase-YgMMAHr_PBNL7Vlb","2025-12-10","Sheikh M Tanveer","11.38","200000","","agr 10-Dec-2025 Sheikh M Tanveer, plot written \"26.02 25.02\", 11.38M; constr 2,00,000 OK. Note: tracker also has 26.02 for Zubair Green Town (24-Jul-2024, 3,00,000) but sale sheet shows 26.02 available"],["25.03","1TH6iYDr72pI_83AWe1y6zXQNi4rkctUt","2024-10-16","M Shahid Iqbal","5.5","300000","","agr 16-Oct-2024 Muhammad Shahid Iqbal Mirza for 25.03+25.05; constr 3,00,000. NOT in tracker/Notices"],["25.04","16rPDHQxYwQJj6_TbyOKWA2X-mkwgBpmU","2024-07-31","Eshaal Usman","5.5","300000","",""],["25.05","1_0Ikw50wl615sJIYCtoFSxliZQ-4C6pH","2024-10-16","M Shahid Iqbal","5.5","300000","","same as 25.03"],["25.06","1_Ulov7JGLyBJ9iD3iEKmM64KA0tHYt7S","2024-07-31","Aleena Arslan","5.5","300000","",""],["25.07","1ldGUalxG7YvyIMfjL9uGOiNevxX0_xC8","2024-12-04","Haji Muhammad SB","5.5","250000","","agr date reads Wednesday 4-Dec-2024 (sheet+tracker 24-Dec-2024) Haji Muhammad; constr 2,50,000 OK"],["25.08","1Lj0VFXCg9qcVep1iR5nqgOYfUyWWmnJt","2026-08-08","Mian Aziz ur Rehman","5.5","0","",""],["25.10","1DeMxwjqsBBLSzHv-aEXEqCTL3gRlJOPx","2026-08-08","Mian Aziz ur Rehman","5.5","0","",""],["25.12","1m9bLT8dMTQm0FNGg15UkqFIgpQFVE0H1","2026-08-08","Mian Aziz ur Rehman","5.5","0","",""],["25.14","18SB7w20hUfbLyWysuanuOUnYHQDH2-X9","2026-08-08","Mian Aziz ur Rehman","5.5","0","",""],["26.04","1SUfavFeoKD9IewmqaGxPemfqFMDJSMW8","2024-10-19","M Umair Naveed","5.5","300000","80000/40000/40000/40000/100000",""],["28.04","1Oh9v5Wf7GZ3gilcMQRSXcOmI4MzN65_G","2024-07-18","Abdul Raheed","5.5","300000","",""],["28.05","1RmMqKfezjm_2XBLQxGkYWsM0jMHwVYDJ","2024-12-21","Muhammad Saeed Tariq","5.5","250000","",""],["28.06","1D2Wit4ZU5rDI1D5boqEETmXrp7JzdBdL","2026-06-09","Dr Kashif Shahzad","5.5","0","",""],["28.07","1VTI19DSbIjWhZ_NFY8B_MQgj2mLK9VFk","2024-12-21","Muhammad Saeed Tariq","5.5","250000","",""],["28.08","1DMl99eSERbWNZKSBTr-lWJiUJ0VmUjnN","2024-07-25","Zubair Green Town","5.5","300000","","PDF has 3 pages: (1) 25-Jul-2024 Zubair Ahmad Green Town 28.08+28.10 constr 3,00,000; (2) same deal marked \"Return\"; (3) Zubair takes a corner plot written 25.02 (11.33M) constr 3,00,000. Sale sheet shows 28.08/28.10 sold to Zubair on 07-Jul-2026 with 3,00,000; tracker has no 28.08/28.10 but has 26.02 Zubair 11.33M"],["28.09","1ma2f2JkFcJBYLQlakZkxV4e1uJCjULfB","2025-02-24","Hafiz Muhammad Irfan Saeed","5.5","225000","","agr 24-Feb-2025 Hafiz M Irfan Saeed (2nd page with Muhammad Saeed Tariq); constr 2,25,000. Tracker has 60/40/40/40/100 = 2,80,000"],["28.10","17weJQhEJGa-lm1SXUNypK3ckehpIQGTe","2024-07-25","","5.5","","","linked PDF is blank / could not be read"],["28.12","1drbfHgcRMTa7ZaZKMzwf8vXtRxbKebLj","2024-07-06","M Sarfraz","5.5","300000","",""],["28.14","1T27iYM1lq4qR3UlNqhVMWCRZ8-IWlZ4G","2025-02-27","Mian Asim Bashir(Fahad Aizaz)","5.5","0","",""],["28.16","10nJ3V8XzKzxWEC3rV1Up5yxhUG2XbLCX","2025-02-27","Mian Asim Bashir(Fahad Aizaz)","5.5","0","",""],["28.18","1mh4AdQEciioJnuH3hV6Riz-k6P6YDmFy","2025-02-27","Mian Asim Bashir","5.5","0","","linked PDF is the Mian Asim deal 27-Feb-2025 (no discount). Sale sheet 0, but tracker has 3,00,000 under \"Sajid Javed\""],["28.20","1_zN3lbYrDA3tdk9INybFM3H9lDU3jdKs","2025-09-04","Asad Mahmood C/O Usman Aslam","5.5","","","linked PDF is a handwritten note + 2 cheques (Sajid Javed): Asad Mahmood / Usman Aslam, 28.20, 5.5M @13,50,000, \"Replace plot 28.06 / 28.18\". No construction discount written; sheet+tracker have 1,75,000"],["28.22","1eDQmEBe5cAF01mwEufftnGL4CdoAL67J","2025-02-27","Mian Asim Bashir","5.5","0","",""],["28.03","1V2yOQMU5Bto-UNrw0zGse-AJM6n2c5vu","2024-12-21","Muhammad Saeed Tariq","5.5","250000","",""],["29.02","1fTkffbNEoZSkPB3hLRwZxPk5veqfH-jD","2025-09-30","M Usaman Aslam","9.75","175000","",""],["29.03","1Dgb1LCim_MQS_ImprxxNrlndX8m3J47I","2025-03-25","Khalid Mahmmod","5.5","225000","70000/30000/30000/30000/65000","agr 25-Mar-2025 Khalid Mahmood; constr 2,25,000 with written stage split 70/30/30/30/65. Tracker split 60/30/30/30/75 (same total)"],["29.04","1KhymWhrHs8b2EmbCeBSyBxtiBcKmchAi","2025-02-27","Mian Asim Bashir","7","0","",""],["29.06","121h4PwzQ-vGEB8D2YJKBzgLE3UIQn0I-","2025-02-27","Mian Asim Bashir","7","0","",""],["29.08","1noTALaoUxo3yzPHUGzmaWh5Vhgu-vTzP","2025-02-27","Mian Asim Bashir","7","0","",""],["29.09","1zQXiSDfqcBkzMKzbUqSXCB2OYuRcJxTK","2025-02-27","Mian Asim Bashir","5.5","0","",""],["29.11","1jVB5HvLZzyT_vWnLV4vX6h7KcxFNsx0h","2024-07-04","Muhammad Imran","5.5","0","","agr 4-Jul-2024 Muhammad Imran: lump sum 58,00,000 (10,54,545/M); NO construction discount written. Sheet + tracker have 3,00,000"],["29.13","1z81_GxapZwZxqEIS30WcS8vzhoT66C5V","2024-08-19","Ghuzala W/O Arif Javed","5.5","300000","",""],["29.15","1bohOpiyJrmIccLELYXpLWhw15dQUfZet","2025-02-27","Mian Asim Bashir(Shahzad Qamar)","5.5","0","",""],["30.01","1-c0uUVbEVg-0N6aQ8ve51Th9rkIrolem","2025-09-30","M Usaman Aslam","9.75","175000","",""],["30.03","1rSmLqjyMAaQA3MAjZRa6-MbZ6XJv8X1l","2024-08-26","M Mudassar Saadat","7","300000","80000/40000/40000/40000/100000",""],["30.05","17UvUAVj26iK9ioN68sHHLmBZrJCHtuKP","2025-01-06","M Mokal Khaliq Khan","7","","","agr 6-Jan-2025 M Mokal Khaliq Khan 7M: only ONE discount line of 2,25,000/M (total discount 15,75,000 = 7 x 2,25,000), and the text reads it as \"Discount for Cash Payment\". Sheet + tracker treat it as construction 2,25,000"],["30.07","16Y3qnlPRno8y1LLYf4Z9k3WVO7pkTXLC","2026-01-08","Asif Javed","7","0","",""],["30.09","1NF1SY7zXAnV4E0ec8tfJ3JfaoHweto5B","2024-12-01","Dr Abbas Shahid c/o Rasheed Sb","7","250000","","agr 1-Dec-2024 Dr Abbas Shahid c/o Rasheed Sb; constr 2,50,000 OK amount; tracker owner name \"Ayesha Idrees\""],["30.10","1N2uYrchiaheqjs_-zCbVw4Ftdmhi3pP7","2024-07-18","Abdul Rasheed","8.5","300000","","agr 18-Jul-2024 buyer Abdul Rasheed; constr 3,00,000 OK amount; sheet+tracker owner \"Umar Hayat\""],["30.11","1aq7F4IWyhtDVH9RfHTeSp2pWBMgRVCqr","2026-02-01","Shahid latif","7","0","",""],["30.12","1PW4OujI23aCbycVibGkyQ7QIZifNMPL0","2025-09-04","Umar Hayat","8.5","175000","","agr 4-Sep-2025 buyer Umar Hayat; constr 1,75,000 OK amount; sheet+tracker owner \"Abdul Raheed\""],["30.14","1yVmNd58dYDbXeaw6p415iTnwDv6P7T_E","2025-10-26","M Junaid C/o Rasheed","8.5","175000","",""],["30.16","1FS9Z7ev2lr8W0nZbHGJ9ayDmvCSc7CXa","2025-11-17","Kamran Sabir","8.5","0","",""],["31.08","1cFB0rlLNDvgBdqxLx_5rnVNTMlY247m2","2026-02-24","Muhammad Arshad Ansari","14.29","125000","",""],["31.09","18LGwXQgJXvNG8shK-S1M548bCBCmM-_N","2024-08-11","Husnain Ikram","8.5","300000","80000/40000/40000/40000/100000",""],["31.11","1SoclzsglN5ZuaYEVrDuIh0e-iFSPfi8t","2024-10-17","Haji Abdullah Malhi","8.5","300000","","agr dated Thursday 17-Oct-2024 (sheet+tracker 14-Oct-2024) Haji Abdullah Malhi; constr 3,00,000 OK"],["31.13","1ZILZyeipd4c0qKSgTHrlsam_Om6joSE2","2025-05-25","Usman Aslam","8.5","","","linked PDF is 25-May-2025 exchange: Usman returns 25.10,25.08,24.09,24.07 and takes 31.13,31.15,31.17 (difference 3.5M @12,74,000). No construction discount written; sale sheet discount blank; tracker 3,00,000 (from 30-Jul-2024 deal)"],["31.15","1IQb4oehUsARlAgMsBJAEEah9HeXIJthB","2025-05-25","Usman Aslam","8.5","","","same exchange note as 31.13"],["31.17","1X083q52CT_iU6i5uwpb78RD12D7F9CEt","2025-05-25","Usman Aslam","8.5","","","same exchange note as 31.13"],["32.07","1G_92LtexcYXmrJS9T_GQ6MuyIT3PSO14","2025-12-15","Umair Bin Tariq","4.5","","","agr 15-Dec-2025 Umair Bin Tariq for 32.07+33.03 @14,50,000, \"balance in makan sale\"; NO construction discount written. Sheet + tracker have 1,75,000"],["32.30","1xOrJfo31HBKdB35HBfXn1ytegVMZ7yX9","2025-12-15","Umair Bin Tariq","4.5","","","agr 15-Dec-2025 Umair Bin Tariq @14,00,000; NO construction discount written. Sheet + tracker 1,75,000"],["33.03","1mr5yVdgIoif3WYyXkGHPBSa0n-Kh1KyI","2025-12-15","Umair Bin Tariq","4.5","","","same as 32.07"]];
  function reconSeed(u, p) {
    var pid = String(required(p.project_id, 'project')), have = {}, rows = [];
    Db.where('Reconcile', 'project_id', pid).forEach(function (r) { have[r.plot_no] = true; });
    AGR_SEED.forEach(function (a) {
      if (have[a[0]]) return;
      rows.push({ project_id: pid, plot_no: a[0], agr_url: ['https:', '', 'drive.google.com', 'file', 'd', a[1], 'view'].join('/'), agr_date: a[2], agr_buyer: a[3], agr_marla: a[4],
        agr_disc: a[5], agr_stages: a[6], agr_note: a[7], created_at: nowIso(), updated_at: nowIso() });
    });
    if (rows.length) Db.insertMany('Reconcile', rows);
    audit(u, 'rc.seeded', 'Reconcile', '', { count: rows.length });
    return rows.length;
  }

  return { onSiteStage: onSiteStage, onPossession: onPossession, onTransfer: onTransfer, onBackToCompany: onBackToCompany, recon: recon, reconRows: reconRows, reconSave: reconSave, reconDecide: reconDecide, reconSeed: reconSeed, KINDS: KINDS, onSale: onSale, saveEnvelope: saveEnvelope, DEFAULT_STAGES: DEFAULT_STAGES, DEFAULT_TEMPLATES: DEFAULT_TEMPLATES, list: list, save: save, done: done, create: create, mark: mark,
    removeNotice: removeNotice, removePlot: removePlot, saveConfig: saveConfig, importRows: importRows, addSold: addSold, config: config };
})();

if (typeof module !== 'undefined') module.exports = Notices;
