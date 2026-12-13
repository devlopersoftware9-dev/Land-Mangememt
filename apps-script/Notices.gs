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
    return { config: config(), rows: rows, today: today(), next_no: nextNumbers(notices) };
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
      Db.update('ConstructionDiscounts', Db.get('ConstructionDiscounts', id).id, patch);
    });
    audit(u, 'cn.stage_done', 'ConstructionDiscounts', '', { ids: p.ids || [p.id], stage: st, date: date });
    return true;
  }

  /** Make one letter (same no + date) for many plots. Plots that already have this stage + kind are skipped unless again=true. */
  function create(u, p) {
    var st = int(p.stage), kind = str(p.kind);
    if (st < 1 || st > 5) fail('err.required', { field: 'stage' });
    if (KINDS.indexOf(kind) < 0) fail('err.required', { field: 'kind' });
    var letterNo = required(p.letter_no, 'letter_no'), date = validDate(p.letter_date, 'letter_date');
    var made = [], skipped = [];
    (p.ids || []).forEach(function (id) {
      var r = Db.get('ConstructionDiscounts', id);
      var has = Db.where('Notices', 'cd_id', r.id).some(function (n) { return String(n.stage) === String(st) && n.kind === kind; });
      if (has && !bool(p.again)) { skipped.push(r.plot_no); return; }
      var rec = Db.insert('Notices', { project_id: r.project_id, cd_id: r.id, plot_no: r.plot_no, stage: String(st), kind: kind, letter_no: letterNo,
        letter_date: date, amount: String(Math.round(num(r['disc_' + st]) * num(r.marla))), status: 'pending', created_by: u.id });
      made.push(rec.id);
    });
    audit(u, 'cn.letters_made', 'Notices', '', { stage: st, kind: kind, letter_no: letterNo, count: made.length });
    return { made: made, skipped: skipped };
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
    var old = rowsOf(pid).filter(function (r) { return r.plot_no === plot.plot_no; })[0];
    if (old) {
      // a resale: new owner and dates; discounts change only when typed on the form
      Db.update('ConstructionDiscounts', old.id, Object.assign(data, { updated_at: nowIso() }));
      audit(u, 'cn.saved', 'ConstructionDiscounts', old.id, { from: 'sale' });
      return old.id;
    }
    var ins = Db.insert('ConstructionDiscounts', Object.assign({ project_id: pid }, data, { updated_at: nowIso() }));
    audit(u, 'cn.added', 'ConstructionDiscounts', ins.id, { from: 'sale' });
    return ins.id;
  }

  return { KINDS: KINDS, onSale: onSale, saveEnvelope: saveEnvelope, DEFAULT_STAGES: DEFAULT_STAGES, DEFAULT_TEMPLATES: DEFAULT_TEMPLATES, list: list, save: save, done: done, create: create, mark: mark,
    removeNotice: removeNotice, saveConfig: saveConfig, importRows: importRows, addSold: addSold, config: config };
})();

if (typeof module !== 'undefined') module.exports = Notices;
