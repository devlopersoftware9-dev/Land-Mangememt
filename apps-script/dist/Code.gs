/* Land Management System – single-file build (generated from apps-script/*.gs on 2026-12-08). Paste this as Code.gs. */

// ======================================================================== Core.gs
/**
 * Land Management System – Google Sheets + Apps Script edition.
 *
 * The Google Sheet is the database (one tab per table). The web app runs as the
 * sheet owner, so office users never need edit access to the sheet itself and
 * the history tabs can be protected.
 *
 * Core: enums, small helpers, errors, the web entry points and the API dispatcher.
 */

var ENUM = {
  roles: ['admin', 'accounts', 'land_management', 'registry_officer', 'viewer'],
  plotStatus: ['available', 'sold', 'payment_cleared', 'registry_in_process', 'registered', 'blocked'],
  construction: ['empty', 'started', 'residence'],
  category: ['residential', 'commercial'],
  parcelType: ['road', 'park', 'masjid', 'green_belt', 'graveyard', 'public_building', 'solid_waste', 'water_course', 'other'],
  registryMode: ['client_self', 'company_managed'],
  finalCase: ['client_registry_recorded', 'handed_over', 'cancelled'],
};

/** Who holds the file at each registry step (for the dashboard). */
var CASE_ACTOR = {
  demand: 'accounts', fard_approval_pending: 'accounts', fard_approval_review: 'accounts',
  fard_approved: 'land_management', fard_jari_issued: 'registry_officer', fard_received: 'registry_officer',
  fard_handed_over: 'accounts', expense_approval_pending: 'accounts', expense_approval_review: 'accounts',
  expense_approved: 'accounts', expense_paid: 'registry_officer', registry_done: 'registry_officer',
  registry_recorded: 'registry_officer',
};


/**
 * Role permissions. Admin can change who may do what in Settings > Permissions
 * (stored in the Settings tab as JSON). Admin is always allowed.
 */
var PERMISSIONS = [
  { key: 'sell', group: 'plots', roles: ['accounts'] },
  { key: 'payment_clear', group: 'plots', roles: ['accounts'] },
  { key: 'fard_demand', group: 'plots', roles: ['accounts'] },
  { key: 'cancel_sale', group: 'plots', roles: ['accounts'] },
  { key: 'repurchase', group: 'plots', roles: ['accounts'] },
  { key: 'transfer', group: 'plots', roles: ['accounts'] },
  { key: 'construction', group: 'plots', roles: ['accounts'] },
  { key: 'edit_plot', group: 'plots', roles: [] },
  { key: 'customers', group: 'plots', roles: ['accounts'] },
  { key: 'land', group: 'land', roles: ['land_management'] },
  { key: 'send_approval', group: 'registry', roles: ['accounts'] },
  { key: 'verify_approval', group: 'registry', roles: ['accounts'] },
  { key: 'fard_jari', group: 'registry', roles: ['land_management'] },
  { key: 'fard_received', group: 'registry', roles: ['registry_officer'] },
  { key: 'hand_over_fard', group: 'registry', roles: ['registry_officer', 'accounts'] },
  { key: 'client_registry', group: 'registry', roles: ['accounts', 'registry_officer'] },
  { key: 'expense', group: 'registry', roles: ['accounts'] },
  { key: 'expense_paid', group: 'registry', roles: ['accounts'] },
  { key: 'registry_done', group: 'registry', roles: ['registry_officer'] },
  { key: 'record_in_office', group: 'registry', roles: ['accounts', 'registry_officer'] },
  { key: 'hand_over', group: 'registry', roles: ['accounts', 'registry_officer'] },
  { key: 'cancel_case', group: 'registry', roles: [] },
  { key: 'map', group: 'privacy', roles: ['accounts', 'land_management', 'registry_officer', 'viewer'] },
  { key: 'see_name', group: 'privacy', roles: ['accounts', 'land_management', 'registry_officer', 'viewer'] },
  { key: 'see_phone', group: 'privacy', roles: ['accounts', 'land_management', 'registry_officer'] },
  { key: 'see_cnic', group: 'privacy', roles: ['accounts'] },
  { key: 'see_amount', group: 'privacy', roles: ['accounts'] },
];

/** Error with a translation code; the UI shows t(code, params). */
function AppError(code, params) {
  this.name = 'AppError';
  this.code = code;
  this.params = params || {};
  this.message = code;
}
AppError.prototype = Object.create(Error.prototype);

function fail(code, params) { throw new AppError(code, params); }

// ---------------------------------------------------------------- helpers
function nowIso() { return Utilities.formatDate(new Date(), 'Asia/Karachi', "yyyy-MM-dd HH:mm:ss"); }
function today() { return Utilities.formatDate(new Date(), 'Asia/Karachi', 'yyyy-MM-dd'); }
function num(v) { var n = parseFloat(v); return isNaN(n) ? 0 : n; }
function int(v) { return Math.round(num(v)); }
function bool(v) { return v === true || v === 'TRUE' || v === 'true' || v === 1 || v === '1'; }
function str(v) { return v === null || v === undefined ? '' : String(v).trim(); }
function required(v, field) { if (str(v) === '') fail('err.required', { field: field }); return str(v); }
function validDate(v, field) {
  var s = required(v, field);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) fail('err.date', { field: field });
  return s;
}
function sha256(s) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}
function randomToken() { return Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''); }

function setting(key, fallback) {
  var row = Db.all('Settings').filter(function (r) { return r.key === key; })[0];
  return row && str(row.value) !== '' ? row.value : fallback;
}

function webAppUrl() { return setting('web_app_url', '') || ScriptApp.getService().getUrl(); }

// ---------------------------------------------------------------- web entry points
/** Office app, or the director's one-click Approve/Reject page (?a=REF&d=approve&t=TOKEN). */
function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.a) {
    var tpl = HtmlService.createTemplateFromFile('Decide');
    tpl.view = Approval.decidePage(p.a, p.d, p.t);
    return tpl.evaluate().setTitle('Approval').addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
  return HtmlService.createTemplateFromFile('Index').evaluate()
    .setTitle('Land Management')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

/** Director pressed "Confirm" on the decide page. Called with google.script.run. */
function confirmDecision(ref, decision, token) {
  return withLock(function () { return Approval.decideByLink(ref, decision, token); }, true);
}

/**
 * Single API entry used by the UI:  google.script.run.api(token, action, payload)
 * Returns {ok:true, data} or {ok:false, code, params}.
 */
function api(token, action, payload) {
  try {
    if (action === 'login') return { ok: true, data: Auth.login(payload.email, payload.password) };
    if (action === 'tabLogin') return { ok: true, data: Auth.tabLogin(payload && payload.code) };
    var user = Auth.userFromToken(token);
    var handler = API[action];
    if (!handler) fail('err.unknown_action');
    var data = handler.write
      ? withLock(function () { return handler.fn(user, payload || {}); })
      : handler.fn(user, payload || {});
    return { ok: true, data: data };
  } catch (e) {
    if (e instanceof AppError) return { ok: false, code: e.code, params: e.params };
    console.error(e && e.stack ? e.stack : e);
    return { ok: false, code: 'err.server', params: { msg: String(e && e.message || e) } };
  }
}

function withLock(fn, rethrowAppError) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) fail('err.busy');
  try {
    var out = fn();
    SpreadsheetApp.flush();
    return out;
  } catch (e) {
    if (rethrowAppError && e instanceof AppError) return { ok: false, code: e.code, params: e.params };
    throw e;
  } finally {
    lock.releaseLock();
  }
}

/** Include another HTML file (used by templates). */
/** Diagnostics: the browser sends the script it received; we report where it differs from Index.html. */
function debugClientScript(text) {
  var src = HtmlService.createHtmlOutputFromFile('Index').getContent();
  var start = src.lastIndexOf('<script>') + 8, orig = src.slice(start, src.indexOf('</script>', start));
  text = String(text || '');
  for (var i = 0; i < Math.max(orig.length, text.length); i++) if (orig[i] !== text[i])
    return { at: i, line: orig.slice(0, i).split('\n').length, expected: orig.slice(i - 60, i + 60), got: text.slice(i - 60, i + 60), lens: [orig.length, text.length] };
  return { same: true, lens: [orig.length, text.length] };
}
function include(name) { return HtmlService.createHtmlOutputFromFile(name).getContent(); }

/** Action table. write:true runs under the script lock. */
var API = {
  logout: { fn: function (u) { Auth.logout(u); return true; } },
  tabCode: { fn: function (u) { return Auth.tabCode(u); } },
  me: { fn: function (u) { return Auth.publicUser(u); } },
  setLocale: { write: true, fn: function (u, p) { Db.update('Users', u.id, { locale: p.locale === 'ur' ? 'ur' : 'en' }); return true; } },
  changePassword: { write: true, fn: function (u, p) { return Auth.changePassword(u, p.current, p.password); } },

  bootstrap: { fn: function (u) { return Views.bootstrap(u); } },
  readNotifications: { write: true, fn: function (u) {
    Db.where('Notifications', 'user_id', u.id).filter(function (n) { return !n.read_at; })
      .forEach(function (n) { Db.update('Notifications', n.id, { read_at: nowIso() }); });
    return true;
  } },
  dashboard: { fn: function (u, p) { return Views.dashboard(p.project_id); } },
  plots: { fn: function (u, p) { return SiteMap.maskRows(u, Views.plots(p)); } },
  mapView: { fn: function (u, p) { return SiteMap.view(u, p.project_id); } },
  plotGrid: { fn: function (u, p) {
    return { rows: SiteMap.maskRows(u, Views.plotRows(p.project_id)), streets: Db.where('Streets', 'project_id', p.project_id).sort(function (a, b) { return num(a.number) - num(b.number); }),
      customers: Db.all('Customers').map(function (c) { return { id: c.id, label: c.name + (c.father_name ? ' ' + c.relation + ' ' + c.father_name : '') + (c.cnic ? ' (' + c.cnic + ')' : '') + (c.phone ? ' ' + c.phone : '') }; }) };
  } },
  /** Grid actions on one or many plots: op = sell | clearPayment | cancelSale | repurchase | demand. Returns fresh rows. */
  plotAction: { write: true, fn: function (u, p) {
    var ids = (p.plot_ids || []).map(String), done = [], errors = [], extra = null;
    Auth.need(u, { sell: 'sell', clearPayment: 'payment_clear', cancelSale: 'cancel_sale', repurchase: 'repurchase', demand: 'fard_demand' }[p.op] || 'none');
    var customerId = p.customer_id;
    if (p.op === 'sell' && !customerId && p.new_customer && str(p.new_customer.name)) customerId = Plots.saveCustomer(u, p.new_customer);
    ids.forEach(function (id) {
      var plot = Db.find('Plots', id);
      try {
        var a = Object.assign({}, p, { plot_id: id, customer_id: customerId });
        if (p.op === 'sell') Plots.sell(u, a);
        else if (p.op === 'clearPayment') Plots.clearPayment(u, a);
        else if (p.op === 'cancelSale') Plots.cancelSale(u, a);
        else if (p.op === 'repurchase') Plots.repurchase(u, a);
        else if (p.op === 'demand') extra = Registry.createDemand(u, a);
        else fail('err.unknown_action');
        done.push(id);
      } catch (e) {
        if (!(e instanceof AppError)) throw e;
        errors.push({ plot_no: plot ? plot.plot_no : id, code: e.code, params: e.params });
      }
    });
    var projectId = ids.length ? (Db.find('Plots', ids[0]) || {}).project_id : '';
    return { done: done, errors: errors, case_id: extra, customer_id: customerId || '', rows: projectId ? SiteMap.maskRows(u, Views.plotRows(projectId, ids)) : [] };
  } },
  plot: { fn: function (u, p) { return Views.plot(p.id); } },
  customers: { fn: function (u, p) { return Views.customers(p.q); } },
  customer: { fn: function (u, p) { return Views.customer(p.id); } },
  land: { fn: function (u, p) { return Views.land(p.project_id); } },
  intiqalDetail: { fn: function (u, p) { return Views.intiqalDetail(required(p.id, 'intiqal')); } },
  registryList: { fn: function (u, p) { return Views.registryList(p.project_id, p.status); } },
  registryCase: { fn: function (u, p) { return Views.registryCase(p.id); } },
  approvals: { fn: function (u, p) { return Views.approvals(p.project_id, p.status); } },
  approval: { fn: function (u, p) { return Views.approval(p.id); } },
  rates: { fn: function () { return Db.all('Rates'); } },
  users: { fn: function (u) { Auth.require(u, 'admin'); return Db.all('Users').map(Auth.publicUser); } },

  // plots
  sell: { write: true, fn: function (u, p) { Auth.need(u, 'sell'); return Plots.sell(u, p); } },
  clearPayment: { write: true, fn: function (u, p) { Auth.need(u, 'payment_clear'); return Plots.clearPayment(u, p); } },
  transfer: { write: true, fn: function (u, p) { Auth.need(u, 'transfer'); return Plots.transfer(u, p); } },
  cancelSale: { write: true, fn: function (u, p) { Auth.need(u, 'cancel_sale'); return Plots.cancelSale(u, p); } },
  repurchase: { write: true, fn: function (u, p) { Auth.need(u, 'repurchase'); return Plots.repurchase(u, p); } },
  construction: { write: true, fn: function (u, p) { Auth.need(u, 'construction'); return Plots.construction(u, p); } },
  savePlot: { write: true, fn: function (u, p) { Auth.need(u, 'edit_plot'); return Plots.savePlot(u, p); } },
  saveCustomer: { write: true, fn: function (u, p) { Auth.need(u, 'customers'); return Plots.saveCustomer(u, p); } },

  // land
  savePurchase: { write: true, fn: function (u, p) { Auth.need(u, 'land'); return Land.savePurchase(u, p); } },
  tickPurchase: { write: true, fn: function (u, p) { Auth.need(u, 'land'); return Land.tickPurchase(u, p); } },
  saveIntiqal: { write: true, fn: function (u, p) { Auth.need(u, 'land'); return Land.saveIntiqal(u, p); } },
  saveParcel: { write: true, fn: function (u, p) { Auth.need(u, 'land'); return Land.saveParcel(u, p); } },
  exportData: { fn: function (u, p) { return DataIO.exportData(u, p); } },
  importRegistries: { write: true, fn: function (u, p) { return DataIO.importRegistries(u, p); } },
  importKind: { write: true, fn: function (u, p) { return DataIO.importKind(u, p); } },
  backup: { fn: function (u) { return DataIO.backup(u); } },
  backupStatus: { fn: function (u) { Auth.require(u, 'admin'); return AutoBackup.status(); } },
  emailBackupNow: { write: true, fn: function (u) { Auth.require(u, 'admin'); var r = AutoBackup.send('manual'); audit(u, 'backup.emailed', 'Settings', '', r); return r; } },
  saveTma: { write: true, fn: function (u, p) { Auth.need(u, 'land'); return Land.saveTma(u, p); } },
  deleteLand: { write: true, fn: function (u, p) { Auth.need(u, 'land'); return Land.remove(u, p); } },

  // registry
  createDemand: { write: true, fn: function (u, p) { return Registry.createDemand(u, p); } },
  registryStep: { write: true, fn: function (u, p) { return Registry.step(u, p); } },
  expensePreview: { fn: function (u, p) { return Registry.expensePreview(p); } },

  // approvals
  verifyApproval: { write: true, fn: function (u, p) { return Registry.verifyApproval(u, p.id, p.remarks); } },
  resolveApproval: { write: true, fn: function (u, p) { return Registry.resolveManually(u, p.id, p.decision, p.remarks); } },

  // settings
  saveRates: { write: true, fn: function (u, p) { Auth.require(u, 'admin'); return Settings.saveRates(u, p.rates); } },
  saveUser: { write: true, fn: function (u, p) { Auth.require(u, 'admin'); return Auth.saveUser(u, p); } },
  saveTheme: { write: true, fn: function (u, p) { Auth.require(u, 'admin'); Db.setSetting('theme', JSON.stringify(p.theme || {})); audit(u, 'theme.saved', 'Settings', '', p.theme); return true; } },
  saveSettings: { write: true, fn: function (u, p) { Auth.require(u, 'admin'); return Settings.save(u, p); } },
  getSettings: { fn: function (u) { Auth.require(u, 'admin'); return Settings.get(); } },
  getPermissions: { fn: function (u) { Auth.require(u, 'admin'); return { defs: PERMISSIONS, map: Auth.permMap() }; } },
  savePermissions: { write: true, fn: function (u, p) {
    Auth.require(u, 'admin');
    var clean = {};
    PERMISSIONS.forEach(function (d) { clean[d.key] = (p.map && p.map[d.key] || []).filter(function (r) { return ENUM.roles.indexOf(r) >= 0 && r !== 'admin'; }); });
    Db.setSetting('permissions', JSON.stringify(clean));
    audit(u, 'permissions.saved', 'Settings', '', clean);
    return true;
  } },
};

function audit(user, action, table, id, details) {
  Db.insert('Audit', {
    at: nowIso(), user_id: user ? user.id : '', action: action, table: table || '', record_id: id || '',
    details: details ? JSON.stringify(details) : '',
  });
}

// ======================================================================== Db.gs
/**
 * Tiny table layer over sheet tabs. Row 1 = headers, column A = id.
 * Every cell is stored as plain text (tabs are formatted "@") so values like
 * plot no "21.10" or CNIC never get changed by Sheets. Use num()/bool() when reading.
 */
var SCHEMA = {
  Settings: ['key', 'value'],
  Projects: ['id', 'code', 'name', 'name_ur', 'developer', 'location', 'marla_sqft', 'is_active', 'created_at'],
  Users: ['id', 'name', 'email', 'role', 'department', 'locale', 'is_active', 'salt', 'password_hash', 'created_at'],
  Customers: ['id', 'name', 'name_ur', 'relation', 'father_name', 'cnic', 'phone', 'email', 'address', 'is_filer', 'nominee_name', 'nominee_cnic', 'nominee_relation', 'created_at'],
  Streets: ['id', 'project_id', 'number', 'width_ft'],
  Plots: ['id', 'project_id', 'street_id', 'plot_no', 'category', 'size_marla', 'area_sqft', 'width_ft', 'depth_ft', 'is_corner', 'is_park_facing', 'sale_status', 'construction_status', 'current_customer_id', 'sold_on', 'payment_cleared_at', 'payment_cleared_by', 'notes', 'created_at', 'updated_at', 'facing', 'payment_pending'],
  PlotEvents: ['id', 'plot_id', 'event', 'from_customer_id', 'to_customer_id', 'event_date', 'reference', 'notes', 'meta', 'created_by', 'created_at'],
  Ownerships: ['id', 'plot_id', 'customer_id', 'started_on', 'ended_on', 'start_event', 'end_event'],
  LandPurchases: ['id', 'project_id', 'seller_name', 'seller_father_name', 'seller_cnic', 'seller_phone', 'mauza', 'khewat_no', 'khatooni_no', 'khasra_nos', 'area_sqft', 'agreement_date', 'payment_cleared', 'payment_cleared_at', 'intiqal_done', 'intiqal_done_at', 'notes', 'created_at'],
  Intiqals: ['id', 'project_id', 'land_purchase_id', 'intiqal_no', 'intiqal_date', 'holder_name', 'holder_cnic', 'holder_is_filer', 'holder_acquired_on', 'khasra_nos', 'area_sqft', 'notes', 'created_at'],
  Parcels: ['id', 'project_id', 'type', 'name', 'area_sqft', 'width_ft', 'notes'],
  RegistryCases: ['id', 'reference', 'plot_id', 'customer_id', 'mode', 'status', 'demand_date', 'area_marla', 'area_sqft', 'maliyat', 'seller_name', 'fard_jari_at', 'fard_jari_by', 'fard_jari_message', 'fard_no', 'fard_received_on', 'fard_handed_over_on', 'registry_no', 'registry_date', 'registry_office', 'buyer_intiqal_no', 'registry_recorded_on', 'registry_copy_url', 'handed_over_on', 'expense_paid', 'expense_paid_at', 'expense_paid_by', 'notes', 'created_by', 'created_at', 'updated_at', 'payment_pending', 'pending_amount', 'pending_remarks'],
  CaseIntiqals: ['id', 'case_id', 'intiqal_id', 'area_sqft'],
  TmaTransfers: ['id', 'project_id', 'intiqal_id', 'area_sqft', 'registry_no', 'registry_date', 'tma_intiqal_no', 'notes', 'created_by', 'created_at'],
  Approvals: ['id', 'reference', 'case_id', 'expense_id', 'type', 'status', 'to_email', 'cc', 'subject', 'sent_at', 'sent_by', 'approve_token_hash', 'reject_token_hash', 'tokens_expire_at', 'decision', 'decision_channel', 'decided_at', 'decided_from_email', 'director_remarks', 'verified_by', 'verified_at', 'verify_remarks', 'created_at'],
  InboundEmails: ['id', 'message_id', 'from_email', 'subject', 'body_text', 'auth_results', 'received_at', 'approval_id', 'result', 'processed_at'],
  Expenses: ['id', 'case_id', 'kind', 'maliyat', 'area_marla', 'buyer_is_filer', 'seller_is_filer', 'land_value', 'buyer_total', 'seller_total', 'grand_total', 'seller_name', 'buyer_name', 'created_by', 'created_at'],
  ExpenseLines: ['id', 'expense_id', 'code', 'label', 'payer', 'rate', 'amount', 'receipt', 'is_manual', 'sort'],
  Rates: ['id', 'code', 'label', 'label_ur', 'payer', 'calc_type', 'rate', 'non_filer_rate', 'fixed_amount', 'params', 'receipt', 'default_on', 'sort', 'is_active'],
  Notifications: ['id', 'user_id', 'approval_id', 'reason', 'detail', 'read_at', 'created_at'],
  Audit: ['id', 'at', 'user_id', 'action', 'table', 'record_id', 'details'],
  MapShapes: ['id', 'project_id', 'plot_no', 'kind', 'd', 'cx', 'cy', 'w', 'h', 'note', 'created_at'],
};

/** Tabs nobody may edit by hand (history / evidence). */
var PROTECTED_TABS = ['PlotEvents', 'Ownerships', 'Audit', 'InboundEmails', 'Approvals'];

var Db = (function () {
  var cache = {};

  function sheet(table) {
    var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(table);
    if (!sh && SCHEMA[table]) {   // a table added in a newer version: create its tab on first use
      sh = ss.insertSheet(table);
      sh.getRange(1, 1, 1, SCHEMA[table].length).setValues([SCHEMA[table]]).setFontWeight('bold');
      sh.setFrozenRows(1);
    }
    if (!sh) fail('err.setup_missing', { table: table });
    return sh;
  }

  /** New columns added to SCHEMA after setup: add them to the sheet on the first write. */
  var widened = {};
  function wsheet(table) {
    var sh = sheet(table);
    if (widened[table]) return sh;
    var cols = SCHEMA[table], have = sh.getMaxColumns();
    if (have < cols.length) sh.insertColumnsAfter(have, cols.length - have);
    var head = sh.getRange(1, 1, 1, cols.length).getValues()[0];
    if (String(head[cols.length - 1]) !== cols[cols.length - 1]) sh.getRange(1, 1, 1, cols.length).setValues([cols]);
    widened[table] = true;
    return sh;
  }

  function toCell(v) {
    if (v === null || v === undefined) return '';
    if (v === true) return 'TRUE';
    if (v === false) return 'FALSE';
    if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Karachi', 'yyyy-MM-dd HH:mm:ss');
    if (typeof v === 'object') return JSON.stringify(v);
    return String(v);
  }

  function fromCell(v) {
    if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Karachi', 'yyyy-MM-dd');
    return v === null || v === undefined ? '' : String(v);
  }

  function all(table) {
    if (cache[table]) return cache[table];
    var cols = SCHEMA[table];
    var values = sheet(table).getDataRange().getValues();
    var rows = [];
    for (var i = 1; i < values.length; i++) {
      if (values[i][0] === '' && table !== 'Settings') continue;
      if (table === 'Settings' && values[i][0] === '') continue;
      var o = { _row: i + 1 };
      for (var c = 0; c < cols.length; c++) o[cols[c]] = fromCell(values[i][c]);
      rows.push(o);
    }
    cache[table] = rows;
    return rows;
  }

  function find(table, id) {
    id = String(id);
    for (var i = 0, rows = all(table); i < rows.length; i++) if (rows[i].id === id) return rows[i];
    return null;
  }

  function get(table, id) {
    var r = find(table, id);
    if (!r) fail('err.not_found', { table: table, id: id });
    return r;
  }

  function where(table, field, value) {
    value = String(value);
    return all(table).filter(function (r) { return r[field] === value; });
  }

  /** Rows are appended in id order, so the last row holds the highest id (no full read needed). */
  function nextId(table) {
    var max = 0;
    if (!cache[table]) {
      var sh = sheet(table), last = sh.getLastRow();
      if (last <= 1) return '1';
      var v = parseInt(sh.getRange(last, 1).getValue(), 10);
      if (!isNaN(v)) return String(v + 1);
    }
    all(table).forEach(function (r) { var n = parseInt(r.id, 10); if (n > max) max = n; });
    return String(max + 1);
  }

  function insert(table, obj) {
    var cols = SCHEMA[table];
    var rec = {};
    if (cols[0] === 'id') rec.id = nextId(table);
    if (cols.indexOf('created_at') >= 0 && !obj.created_at) rec.created_at = nowIso();
    Object.keys(obj).forEach(function (k) { rec[k] = obj[k]; });
    var row = cols.map(function (c) { return toCell(rec[c]); });
    var sh = wsheet(table);
    // format as text BEFORE writing, so "21.10" / dates are never converted
    sh.getRange(sh.getLastRow() + 1, 1, 1, cols.length).setNumberFormat('@').setValues([row]);
    delete cache[table];
    var out = {};
    cols.forEach(function (c, i) { out[c] = row[i]; });
    return out;
  }

  /** Insert many rows in one write (setup / seeding). */
  function insertMany(table, objs) {
    if (!objs.length) return;
    var cols = SCHEMA[table];
    var start = parseInt(nextId(table), 10);
    var rows = objs.map(function (o, i) {
      var rec = {};
      if (cols[0] === 'id') rec.id = String(start + i);
      if (cols.indexOf('created_at') >= 0) rec.created_at = nowIso();
      Object.keys(o).forEach(function (k) { rec[k] = o[k]; });
      return cols.map(function (c) { return toCell(rec[c]); });
    });
    var sh = wsheet(table);
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, cols.length).setNumberFormat('@').setValues(rows);
    delete cache[table];
  }

  function update(table, id, patch) {
    if (PROTECTED_TABS.indexOf(table) >= 0 && table !== 'Approvals') fail('err.history_locked');
    var rec = get(table, id);
    var cols = SCHEMA[table];
    if (cols.indexOf('updated_at') >= 0) patch.updated_at = nowIso();
    Object.keys(patch).forEach(function (k) { rec[k] = patch[k]; });
    var row = cols.map(function (c) { return toCell(rec[c]); });
    wsheet(table).getRange(rec._row, 1, 1, cols.length).setValues([row]);
    delete cache[table];
    return rec;
  }

  /** Only for Ownerships: close the open holding period. */
  function closeOwnership(id, endedOn, endEvent) {
    var rec = get('Ownerships', id);
    var cols = SCHEMA.Ownerships;
    sheet('Ownerships').getRange(rec._row, cols.indexOf('ended_on') + 1, 1, 2).setValues([[endedOn, endEvent]]);
    delete cache.Ownerships;
  }

  function setSetting(key, value) {
    var row = all('Settings').filter(function (r) { return r.key === key; })[0];
    if (row) sheet('Settings').getRange(row._row, 2).setValue(toCell(value));
    else {
      var sh = sheet('Settings');
      sh.getRange(sh.getLastRow() + 1, 1, 1, 2).setNumberFormat('@').setValues([[key, toCell(value)]]);
    }
    delete cache.Settings;
  }

  return {
    all: all, find: find, get: get, where: where, insert: insert, insertMany: insertMany, update: update,
    closeOwnership: closeOwnership, setSetting: setSetting, clearCache: function () { cache = {}; },
  };
})();

// ======================================================================== Auth.gs
/**
 * App login (the web app runs as the owner, so users log in with email + password
 * stored hashed in the Users tab). Sessions live 12 hours in the script cache.
 */
var Auth = (function () {
  var TTL = 12 * 60 * 60;

  function hash(password, salt) { return sha256(salt + '|' + password); }

  function login(email, password) {
    email = str(email).toLowerCase();
    var u = Db.all('Users').filter(function (r) { return r.email.toLowerCase() === email && bool(r.is_active); })[0];
    if (!u || hash(str(password), u.salt) !== u.password_hash) {
      Utilities.sleep(800);
      fail('err.login');
    }
    var token = randomToken();
    CacheService.getScriptCache().put('s_' + token, u.id, TTL);
    return { token: token, user: publicUser(u) };
  }

  function userFromToken(token) {
    var id = token && CacheService.getScriptCache().get('s_' + token);
    if (!id) fail('err.session');
    var u = Db.find('Users', id);
    if (!u || !bool(u.is_active)) fail('err.session');
    u._token = token;
    return u;
  }

  function logout(u) { CacheService.getScriptCache().remove('s_' + u._token); }

  /** New browser tab: a one-use code (2 min) that the new tab swaps for the same session. */
  function tabCode(u) {
    var code = randomToken();
    CacheService.getScriptCache().put('t_' + code, u._token, 120);
    return code;
  }
  function tabLogin(code) {
    var c = CacheService.getScriptCache(), tok = code && c.get('t_' + str(code));
    if (!tok) fail('err.session');
    c.remove('t_' + str(code));
    var u = userFromToken(tok);
    return { token: tok, user: publicUser(u) };
  }

  function hasRole(u, role) { return u.role === 'admin' || u.role === role; }

  /** require(user, 'accounts', 'registry_officer') – admin always passes. */
  function require(u) {
    var roles = Array.prototype.slice.call(arguments, 1);
    for (var i = 0; i < roles.length; i++) if (hasRole(u, roles[i])) return;
    fail('err.not_allowed');
  }

  /** {permission: [roles]} – defaults merged with admin's saved choices. */
  function permMap() {
    var saved = {};
    try { saved = JSON.parse(setting('permissions', '{}') || '{}'); } catch (e) {}
    var out = {};
    PERMISSIONS.forEach(function (d) { out[d.key] = saved.hasOwnProperty(d.key) ? saved[d.key] : d.roles; });
    return out;
  }
  function allowed(u, key) {
    if (u.role === 'admin') return true;
    return (permMap()[key] || []).indexOf(u.role) >= 0;
  }
  function need(u, key) { if (!allowed(u, key)) fail('err.not_allowed'); }
  function myPerms(u) {
    var m = permMap();
    return PERMISSIONS.map(function (d) { return d.key; }).filter(function (k) { return u.role === 'admin' || (m[k] || []).indexOf(u.role) >= 0; });
  }

  function publicUser(u) {
    return { id: u.id, name: u.name, email: u.email, role: u.role, department: u.department, locale: u.locale || 'en', is_active: bool(u.is_active) };
  }

  function setPassword(id, password) {
    if (str(password).length < 8) fail('err.password_short');
    var salt = Utilities.getUuid();
    Db.update('Users', id, { salt: salt, password_hash: hash(password, salt) });
  }

  function changePassword(u, current, password) {
    if (hash(str(current), u.salt) !== u.password_hash) fail('err.login');
    setPassword(u.id, password);
    return true;
  }

  function saveUser(admin, p) {
    var email = required(p.email, 'email').toLowerCase();
    if (ENUM.roles.indexOf(p.role) < 0) fail('err.required', { field: 'role' });
    var dup = Db.all('Users').filter(function (r) { return r.email.toLowerCase() === email && r.id !== String(p.id || ''); })[0];
    if (dup) fail('err.duplicate', { field: 'email' });
    var data = { name: required(p.name, 'name'), email: email, role: p.role, department: str(p.department), is_active: p.is_active !== false };
    var id;
    if (p.id) { Db.update('Users', p.id, data); id = p.id; }
    else { id = Db.insert('Users', Object.assign(data, { locale: 'en' })).id; }
    if (str(p.password)) setPassword(id, p.password);
    else if (!p.id) fail('err.required', { field: 'password' });
    audit(admin, 'user.saved', 'Users', id, { email: email, role: p.role });
    return true;
  }

  return {
    login: login, userFromToken: userFromToken, logout: logout, hasRole: hasRole, require: require,
    tabCode: tabCode, tabLogin: tabLogin, permMap: permMap, allowed: allowed, need: need, myPerms: myPerms,
    publicUser: publicUser, setPassword: setPassword, changePassword: changePassword, saveUser: saveUser,
  };
})();

// ======================================================================== Expense.gs
/**
 * Registry expense calculator – same as the Google Sheet "Registery Exp".
 * Pure JavaScript (no Apps Script services) so it is unit-tested with Node.
 *
 * rate / non_filer_rate are percents (1 = 1%).
 */
var DEFAULT_RATES = [
  { code: 'stamp_paper', label: 'Stamp Paper', label_ur: 'اسٹامپ پیپر', payer: 'buyer', calc_type: 'percent', rate: 1, fixed_amount: 1100, receipt: true, sort: 10 },
  { code: 'map_fee', label: 'Map Fee', label_ur: 'میپ فیس', payer: 'buyer', calc_type: 'fixed', fixed_amount: 0, receipt: true, sort: 20 },
  { code: 'tma_sale_tax', label: 'TMA - Sale Tax', label_ur: 'ٹی ایم اے سیل ٹیکس', payer: 'buyer', calc_type: 'percent', rate: 1, receipt: true, sort: 30 },
  { code: 'naksha_fee', label: 'Naksha Fee', label_ur: 'نقشہ فیس', payer: 'buyer', calc_type: 'fixed', fixed_amount: 0, receipt: true, sort: 40 },
  { code: 'intiqal_fee', label: 'Intiqal Fee', label_ur: 'انتقال فیس', payer: 'buyer', calc_type: 'fixed', fixed_amount: 1500, receipt: false, sort: 50 },
  { code: 'mix_exp', label: 'Mix Expense', label_ur: 'متفرق اخراجات', payer: 'buyer', calc_type: 'fixed', fixed_amount: 5000, receipt: false, sort: 60 },
  { code: 'excise_tax', label: 'Excise Tax (upto 5 marla free)', label_ur: 'ایکسائز ٹیکس (5 مرلہ تک فری)', payer: 'buyer', calc_type: 'excise', fixed_amount: 0, params: { free_upto_marla: 5 }, receipt: true, sort: 70 },
  { code: 'fbr_7e', label: '7E FBR (paid by seller)', label_ur: '7E ایف بی آر', payer: 'seller', calc_type: 'percent', rate: 1, receipt: true, default_on: false, sort: 80 },
  { code: 'tax_236c', label: '236-C Tax (held < 3 years)', label_ur: '236-C ٹیکس', payer: 'seller', calc_type: 'percent_filer', rate: 2.75, non_filer_rate: 11.5, receipt: true, sort: 90 },
  { code: 'cg_verification', label: 'CG Verification', label_ur: 'سی جی ویریفیکیشن', payer: 'buyer', calc_type: 'fixed', fixed_amount: 500, receipt: true, sort: 100 },
  { code: 'tax_236k', label: '236-K Tax', label_ur: '236-K ٹیکس', payer: 'buyer', calc_type: 'percent_filer', rate: 1.25, non_filer_rate: 10.5, receipt: true, sort: 110 },
  { code: 'la_commission', label: 'LA Commission', label_ur: 'ایل اے کمیشن', payer: 'buyer', calc_type: 'fixed', fixed_amount: 0, receipt: false, sort: 120 },
  { code: 'makaan', label: 'In case Makaan (2% of land value)', label_ur: 'مکان کی صورت میں (2٪)', payer: 'seller', calc_type: 'percent_land', rate: 2, receipt: true, default_on: false, sort: 130 },
  { code: 'plra', label: 'PLRA (3,600 upto 31 lac, +100 per lac)', label_ur: 'پی ایل آر اے فیس', payer: 'buyer', calc_type: 'plra', params: { base: 3600, upto: 3100000, step: 100, per: 100000 }, receipt: true, sort: 140 },
  { code: 'registration_fee', label: 'Registration Fee', label_ur: 'رجسٹریشن فیس', payer: 'buyer', calc_type: 'percent', rate: 0.5, receipt: false, sort: 150 },
];

var ExpenseCalc = (function () {
  function n(v) { var x = parseFloat(v); return isNaN(x) ? 0 : x; }
  function yes(v, dflt) {
    if (v === undefined || v === null || v === '') return dflt;
    return v === true || v === 'TRUE' || v === 'true' || v === 1 || v === '1';
  }
  /** round half up to whole rupees, avoiding float noise */
  function rupees(v) { return Math.floor(v + 0.5 + 1e-6); }
  function params(r) {
    if (!r.params) return {};
    return typeof r.params === 'string' ? JSON.parse(r.params || '{}') : r.params;
  }

  function lineAmount(r, input) {
    var m = n(input.maliyat);
    var p = params(r);
    switch (r.calc_type) {
      case 'percent':
        return { rate: n(r.rate), amount: rupees(m * n(r.rate) / 100) + n(r.fixed_amount) };
      case 'percent_filer':
        var filer = r.payer === 'buyer' ? yes(input.buyer_is_filer, false) : yes(input.seller_is_filer, false);
        var rate = filer ? n(r.rate) : (r.non_filer_rate !== '' && r.non_filer_rate !== undefined ? n(r.non_filer_rate) : n(r.rate));
        return { rate: rate, amount: rupees(m * rate / 100) };
      case 'fixed':
        return { rate: null, amount: n(r.fixed_amount) };
      case 'plra':
        var base = n(p.base || 3600), upto = n(p.upto || 3100000), step = n(p.step || 100), per = Math.max(1, n(p.per || 100000));
        var extra = m > upto ? Math.ceil((m - upto) / per) : 0;
        return { rate: null, amount: base + extra * step };
      case 'excise':
        var free = p.free_upto_marla !== undefined ? n(p.free_upto_marla) : 5;
        return { rate: null, amount: n(input.area_marla) <= free ? 0 : n(r.fixed_amount) };
      case 'percent_land':
        return { rate: n(r.rate), amount: rupees(n(input.land_value) * n(r.rate) / 100) };
    }
    return { rate: null, amount: 0 };
  }

  /**
   * input: { maliyat, area_marla, buyer_is_filer, seller_is_filer, land_value,
   *          kind: 'registry_expense'|'seller_expense', enabled: {code:bool}, manual: {code:int} }
   */
  function calculate(rates, input) {
    var enabled = input.enabled || {}, manual = input.manual || {};
    var list = rates.filter(function (r) { return yes(r.is_active, true); })
      .slice().sort(function (a, b) { return n(a.sort) - n(b.sort); });
    var lines = [];
    list.forEach(function (r) {
      if (input.kind === 'seller_expense' && r.payer !== 'seller') return;
      var on = enabled.hasOwnProperty(r.code) ? yes(enabled[r.code], false) : yes(r.default_on, true);
      if (!on) return;
      var calc = lineAmount(r, input);
      var isManual = manual.hasOwnProperty(r.code) && manual[r.code] !== '' && manual[r.code] !== null;
      lines.push({
        code: r.code, label: r.label, label_ur: r.label_ur || '', payer: r.payer, rate: calc.rate,
        amount: isManual ? Math.max(0, Math.round(n(manual[r.code]))) : calc.amount,
        receipt: yes(r.receipt, true), is_manual: isManual, sort: n(r.sort),
      });
    });
    var buyer = 0, seller = 0;
    lines.forEach(function (l) { if (l.payer === 'buyer') buyer += l.amount; else seller += l.amount; });
    return { lines: lines, buyer_total: buyer, seller_total: seller, grand_total: buyer + seller };
  }

  return { calculate: calculate };
})();


// ======================================================================== Parser.gs
/**
 * Reads a director's email reply: approved / rejected / unclear.
 * Only the newly typed lines are read (quoted original is cut), and
 * "not approved" is checked before "approved". Pure JS, Node-tested.
 */
var ReplyParser = (function () {
  var REJECT = ['not approved', 'not approve', 'disapproved', 'rejected', 'reject', 'declined', 'decline', 'no',
    'na manzoor', 'namanzoor', 'نامنظور', 'منظور نہیں', 'مسترد'];
  var APPROVE = ['approved', 'approve', 'ok', 'okay', 'yes', 'go ahead', 'done', 'proceed',
    'manzoor', 'منظور', 'ٹھیک ہے', 'theek hai', 'thik hai'];

  function reference(subject) {
    var m = /\[(APR-\d{3,})\]/i.exec(subject || '');
    return m ? m[1].toUpperCase() : null;
  }

  function newText(body) {
    var lines = String(body || '').split(/\r\n|\r|\n/), kept = [];
    for (var i = 0; i < lines.length; i++) {
      var t = lines[i].trim();
      if (t.charAt(0) === '>') break;
      if (/^On .+wrote:?$/i.test(t) || /^-{2,}\s*Original Message/i.test(t) || /^From:\s/i.test(t) || /^Sent from my /i.test(t)) break;
      if (t !== '') kept.push(t);
      if (kept.length >= 3) break;
    }
    return kept.join(' ').trim();
  }

  function has(hay, words) {
    for (var i = 0; i < words.length; i++) if (hay.indexOf(' ' + words[i].toLowerCase() + ' ') >= 0) return true;
    return false;
  }

  function decision(body) {
    var text = newText(body);
    if (!text) return 'unclear';
    // keep letters (any script) and digits, everything else -> space
    var norm = (' ' + text.toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, ' ') + ' ').replace(/\s+/g, ' ');
    var reject = has(norm, REJECT);
    var stripped = norm;
    REJECT.forEach(function (w) { stripped = stripped.split(' ' + w + ' ').join(' '); });
    var approve = has(stripped, APPROVE);
    if (approve && !reject) return 'approved';
    if (reject && !approve) return 'rejected';
    return 'unclear';
  }

  /** Gmail's Authentication-Results must show the sender passed DMARC (or SPF + DKIM). */
  function authenticated(header) {
    if (!header) return false;
    var h = String(header).toLowerCase();
    if (h.indexOf('dmarc=fail') >= 0 || h.indexOf('spf=fail') >= 0) return false;
    return h.indexOf('dmarc=pass') >= 0 || (h.indexOf('dkim=pass') >= 0 && h.indexOf('spf=pass') >= 0);
  }

  return { reference: reference, newText: newText, decision: decision, authenticated: authenticated };
})();


// ======================================================================== Plots.gs
/**
 * Plots: sell, payment clear, transfer, cancel, repurchase, construction.
 * Every change writes PlotEvents (timeline) + Ownerships (who held it, from–to).
 * No sale price / repurchase amount is stored anywhere.
 */
var Plots = (function () {

  function expect(plot, allowed, action) {
    if (allowed.indexOf(plot.sale_status) < 0) fail('err.plot_status', { plot: plot.plot_no, status: plot.sale_status, action: action });
  }

  function event(user, plot, ev, from, to, date, ref, notes, meta) {
    Db.insert('PlotEvents', {
      plot_id: plot.id, event: ev, from_customer_id: from || '', to_customer_id: to || '', event_date: date,
      reference: ref || '', notes: notes || '', meta: meta || '', created_by: user ? user.id : '',
    });
    audit(user, 'plot.' + ev, 'Plots', plot.id, { to: to, ref: ref });
  }

  /** Close the open holding period and open a new one (customerId '' = company). */
  function changeHolder(plot, customerId, date, ev) {
    var periods = Db.where('Ownerships', 'plot_id', plot.id);
    var open = periods.filter(function (o) { return !o.ended_on; }).pop();
    if (open) {
      Db.closeOwnership(open.id, date, ev);
    } else if (!periods.length) {
      Db.insert('Ownerships', { plot_id: plot.id, customer_id: '', started_on: (plot.created_at || date).slice(0, 10), ended_on: date, start_event: 'note', end_event: ev });
    }
    Db.insert('Ownerships', { plot_id: plot.id, customer_id: customerId || '', started_on: date, ended_on: '', start_event: ev, end_event: '' });
  }

  function load(p) { return Db.get('Plots', required(p.plot_id, 'plot')); }
  function customer(id) { return Db.get('Customers', required(id, 'customer')); }

  function sell(u, p) {
    var plot = load(p), c = customer(p.customer_id), date = validDate(p.date, 'date');
    expect(plot, ['available'], 'sell');
    changeHolder(plot, c.id, date, 'sold');
    Db.update('Plots', plot.id, { sale_status: 'sold', current_customer_id: c.id, sold_on: date, payment_cleared_at: '', payment_cleared_by: '' });
    event(u, plot, 'sold', '', c.id, date, p.reference, p.notes);
    return true;
  }

  function clearPayment(u, p) {
    var plot = load(p), date = validDate(p.date, 'date');
    if (bool(plot.payment_pending)) {
      // registry already moving with director approval: only record that the money came in
      Db.update('Plots', plot.id, { payment_pending: false, payment_cleared_at: nowIso(), payment_cleared_by: u.id });
      event(u, plot, 'payment_cleared', plot.current_customer_id, plot.current_customer_id, date, '', p.notes);
      return true;
    }
    expect(plot, ['sold'], 'payment_clear');
    Db.update('Plots', plot.id, { sale_status: 'payment_cleared', payment_cleared_at: nowIso(), payment_cleared_by: u.id });
    event(u, plot, 'payment_cleared', plot.current_customer_id, plot.current_customer_id, date, '', p.notes);
    return true;
  }

  function transfer(u, p) {
    var plot = load(p), c = customer(p.customer_id), date = validDate(p.date, 'date');
    expect(plot, ['sold', 'payment_cleared'], 'transfer');
    if (plot.current_customer_id === c.id) fail('err.same_customer');
    var from = plot.current_customer_id;
    changeHolder(plot, c.id, date, 'transferred');
    Db.update('Plots', plot.id, { current_customer_id: c.id });
    event(u, plot, 'transferred', from, c.id, date, p.reference, p.notes);
    return true;
  }

  function backToCompany(u, plot, date, ev, ref, notes) {
    var from = plot.current_customer_id;
    changeHolder(plot, '', date, ev);
    Db.update('Plots', plot.id, { sale_status: 'available', current_customer_id: '', sold_on: '', payment_cleared_at: '', payment_cleared_by: '' });
    event(u, plot, ev, from, '', date, ref, notes);
    return true;
  }

  function cancelSale(u, p) {
    var plot = load(p);
    expect(plot, ['sold', 'payment_cleared'], 'cancel');
    return backToCompany(u, plot, validDate(p.date, 'date'), 'cancelled', '', p.notes);
  }

  /** Company takes the plot back ("wapas liya"). Not allowed while a registry file is open. */
  function repurchase(u, p) {
    var plot = load(p);
    expect(plot, ['sold', 'payment_cleared', 'registered'], 'repurchase');
    return backToCompany(u, plot, validDate(p.date, 'date'), 'repurchased', p.reference, p.notes);
  }

  function construction(u, p) {
    var plot = load(p);
    if (ENUM.construction.indexOf(p.status) < 0) fail('err.required', { field: 'status' });
    var old = plot.construction_status;
    Db.update('Plots', plot.id, { construction_status: p.status });
    event(u, plot, 'construction_changed', '', '', validDate(p.date, 'date'), '', p.notes, JSON.stringify({ from: old, to: p.status }));
    return true;
  }

  // ---- called by Registry
  function markRegistryStarted(u, plot, date, ref, pending) {
    expect(plot, pending ? ['sold'] : ['payment_cleared', 'registered'], 'registry');
    Db.update('Plots', plot.id, { sale_status: 'registry_in_process', payment_pending: !!pending });
    event(u, plot, 'registry_started', plot.current_customer_id, plot.current_customer_id, date, ref, pending ? 'Payment pending – proceeding with director approval' : '');
  }
  function markRegistered(u, plot, date, registryNo) {
    expect(plot, ['registry_in_process'], 'register');
    Db.update('Plots', plot.id, { sale_status: 'registered' });
    event(u, plot, 'registered', plot.current_customer_id, plot.current_customer_id, date, registryNo);
  }
  function revertRegistry(u, plot, ref, reason) {
    if (plot.sale_status !== 'registry_in_process') return;
    var back = Registry.plotAreas(plot).registered > 0 ? 'registered' : bool(plot.payment_pending) ? 'sold' : 'payment_cleared';
    Db.update('Plots', plot.id, { sale_status: back, payment_pending: false });
    event(u, plot, 'note', '', '', today(), ref, 'Registry file cancelled: ' + reason);
  }

  /** Admin: plot details (size, corner …) – not status. */
  function savePlot(u, p) {
    var data = {
      size_marla: str(p.size_marla), area_sqft: str(p.area_sqft), width_ft: str(p.width_ft), depth_ft: str(p.depth_ft),
      category: ENUM.category.indexOf(p.category) >= 0 ? p.category : 'residential',
      is_corner: bool(p.is_corner), is_park_facing: bool(p.is_park_facing), notes: str(p.notes),
      facing: ['East', 'West', ''].indexOf(str(p.facing)) >= 0 ? str(p.facing) : '',
    };
    if (data.size_marla && !data.area_sqft) {
      var plot0 = Db.get('Plots', p.id), proj = Db.get('Projects', plot0.project_id);
      data.area_sqft = String(num(data.size_marla) * num(proj.marla_sqft || 270));
    }
    if (p.id) { Db.update('Plots', p.id, data); audit(u, 'plot.edited', 'Plots', p.id, data); return true; }
    var projectId = required(p.project_id, 'project');
    var plotNo = required(p.plot_no, 'plot_no');
    if (Db.where('Plots', 'project_id', projectId).some(function (x) { return x.plot_no === plotNo; })) fail('err.duplicate', { field: 'plot_no' });
    var rec = Db.insert('Plots', Object.assign(data, { project_id: projectId, plot_no: plotNo, street_id: str(p.street_id), sale_status: 'available', construction_status: 'empty' }));
    audit(u, 'plot.created', 'Plots', rec.id, { plot_no: plotNo });
    return rec.id;
  }

  function saveCustomer(u, p) {
    var cnic = str(p.cnic);
    if (cnic && !/^\d{5}-\d{7}-\d$/.test(cnic)) fail('err.cnic');
    if (cnic && Db.all('Customers').some(function (c) { return c.cnic === cnic && c.id !== String(p.id || ''); })) fail('err.duplicate', { field: 'cnic' });
    var data = {
      name: required(p.name, 'name'), name_ur: str(p.name_ur), relation: ['s/o', 'd/o', 'w/o'].indexOf(p.relation) >= 0 ? p.relation : 's/o',
      father_name: str(p.father_name), cnic: cnic, phone: str(p.phone), email: str(p.email), address: str(p.address),
      is_filer: bool(p.is_filer), nominee_name: str(p.nominee_name), nominee_cnic: str(p.nominee_cnic), nominee_relation: str(p.nominee_relation),
    };
    var id = p.id ? Db.update('Customers', p.id, data).id : Db.insert('Customers', data).id;
    audit(u, 'customer.saved', 'Customers', id);
    return id;
  }

  return {
    sell: sell, clearPayment: clearPayment, transfer: transfer, cancelSale: cancelSale, repurchase: repurchase,
    construction: construction, markRegistryStarted: markRegistryStarted, markRegistered: markRegistered,
    revertRegistry: revertRegistry, savePlot: savePlot, saveCustomer: saveCustomer,
  };
})();

/** Land purchase (ticks only), intiqals (with balance), non-saleable parcels. */
var Land = (function () {
  function sqft(projectId, p) {
    var marla = num(Db.get('Projects', projectId).marla_sqft || 270);
    return (num(p.kanal) * 20 + num(p.marla)) * marla + num(p.sqft);
  }

  function savePurchase(u, p) {
    var pid = required(p.project_id, 'project');
    var data = {
      project_id: pid, seller_name: required(p.seller_name, 'seller'), seller_father_name: str(p.seller_father_name),
      seller_cnic: str(p.seller_cnic), seller_phone: str(p.seller_phone), mauza: str(p.mauza), khewat_no: str(p.khewat_no),
      khatooni_no: str(p.khatooni_no), khasra_nos: str(p.khasra_nos), area_sqft: sqft(pid, p), agreement_date: str(p.agreement_date),
      notes: str(p.notes),
    };
    if (p.id) {
      var old = Db.get('LandPurchases', p.id);
      Db.update('LandPurchases', p.id, data);
      audit(u, 'land.purchase.edited', 'LandPurchases', p.id, { before: { seller: old.seller_name, area_sqft: old.area_sqft, khasra: old.khasra_nos }, after: { seller: data.seller_name, area_sqft: data.area_sqft, khasra: data.khasra_nos } });
      return true;
    }
    var rec = Db.insert('LandPurchases', Object.assign(data, { payment_cleared: false, intiqal_done: false }));
    audit(u, 'land.purchase', 'LandPurchases', rec.id);
    return true;
  }

  function tickPurchase(u, p) {
    var rec = Db.get('LandPurchases', p.id);
    var field = p.field === 'intiqal_done' ? 'intiqal_done' : 'payment_cleared';
    var on = !bool(rec[field]);
    var patch = {}; patch[field] = on; patch[field + '_at'] = on ? nowIso() : '';
    Db.update('LandPurchases', rec.id, patch);
    audit(u, 'land.' + field, 'LandPurchases', rec.id, { on: on });
    return true;
  }

  function saveIntiqal(u, p) {
    var pid = required(p.project_id, 'project');
    var no = required(p.intiqal_no, 'intiqal_no');
    var holderKey = str(p.holder_name).toLowerCase();   // one intiqal no can be in the names of 2-3 holders (joint)
    if (Db.where('Intiqals', 'project_id', pid).some(function (i) { return i.intiqal_no === no && i.holder_name.toLowerCase() === holderKey && i.id !== String(p.id || ''); })) fail('err.duplicate', { field: 'intiqal_no' });
    var data = {
      project_id: pid, land_purchase_id: str(p.land_purchase_id), intiqal_no: no, intiqal_date: str(p.intiqal_date),
      holder_name: required(p.holder_name, 'holder'), holder_cnic: str(p.holder_cnic), holder_is_filer: bool(p.holder_is_filer),
      holder_acquired_on: str(p.holder_acquired_on), khasra_nos: str(p.khasra_nos), area_sqft: sqft(pid, p), notes: str(p.notes),
    };
    if (data.area_sqft <= 0) fail('err.area_required');
    if (p.id) {
      var used = issued(p.id);
      if (data.area_sqft + 0.01 < used) fail('err.area_below_issued', { issued: Math.round(used / num(Db.get('Projects', pid).marla_sqft || 270) * 100) / 100 });
      Db.update('Intiqals', p.id, data);
      audit(u, 'land.intiqal.edited', 'Intiqals', p.id, data);
      return true;
    }
    var rec = Db.insert('Intiqals', data);
    audit(u, 'land.intiqal', 'Intiqals', rec.id);
    return true;
  }

  function saveParcel(u, p) {
    var pid = required(p.project_id, 'project');
    if (ENUM.parcelType.indexOf(p.type) < 0) fail('err.required', { field: 'type' });
    var data = { project_id: pid, type: p.type, name: required(p.name, 'name'), area_sqft: sqft(pid, p), width_ft: str(p.width_ft), notes: str(p.notes) };
    if (p.id) { Db.update('Parcels', p.id, data); audit(u, 'land.parcel.edited', 'Parcels', p.id, data); return true; }
    Db.insert('Parcels', data);
    return true;
  }

  /** Delete a wrong entry. Blocked when other records depend on it (intiqal used for a fard, purchase linked to an intiqal). */
  function remove(u, p) {
    var table = { purchase: 'LandPurchases', intiqal: 'Intiqals', parcel: 'Parcels', tma: 'TmaTransfers' }[p.kind];
    if (!table) fail('err.unknown_action');
    var rec = Db.get(table, p.id);
    if (table === 'Intiqals' && (Db.where('CaseIntiqals', 'intiqal_id', rec.id).length || Db.where('TmaTransfers', 'intiqal_id', rec.id).length)) fail('err.in_use');
    if (table === 'LandPurchases' && Db.where('Intiqals', 'land_purchase_id', rec.id).length) fail('err.in_use');
    var sh = SpreadsheetApp.getActive().getSheetByName(table);
    sh.deleteRow(rec._row);
    Db.clearCache();
    audit(u, 'land.' + p.kind + '.deleted', table, rec.id, rec);
    return true;
  }

  /** Area already issued (fard jari) from an intiqal, excluding cancelled files. */
  function issued(intiqalId) {
    var total = 0;
    Db.where('CaseIntiqals', 'intiqal_id', intiqalId).forEach(function (ci) {
      var c = Db.find('RegistryCases', ci.case_id);
      if (c && c.status !== 'cancelled') total += num(ci.area_sqft);
    });
    Db.where('TmaTransfers', 'intiqal_id', intiqalId).forEach(function (t) { total += num(t.area_sqft); });
    return total;
  }

  function balance(intiqal) { return num(intiqal.area_sqft) - issued(intiqal.id); }

  /** Land transferred to TMA (roads / parks): taken out of an intiqal's balance. */
  function saveTma(u, p) {
    var i = Db.get('Intiqals', required(p.intiqal_id, 'intiqal'));
    var area = sqft(i.project_id, p);
    if (area <= 0) fail('err.area_required');
    var old = p.id ? Db.get('TmaTransfers', p.id) : null;
    var bal = balance(i) + (old && old.intiqal_id === i.id ? num(old.area_sqft) : 0);
    if (area > bal + 0.5) fail('err.intiqal_low', { no: i.intiqal_no, balance: Math.round(bal * 100) / 100 });
    var data = { project_id: i.project_id, intiqal_id: i.id, area_sqft: Math.round(area * 100) / 100, registry_no: str(p.registry_no),
      registry_date: p.registry_date ? validDate(p.registry_date, 'date') : '', tma_intiqal_no: str(p.tma_intiqal_no), notes: str(p.notes) };
    if (old) { Db.update('TmaTransfers', old.id, data); audit(u, 'land.tma.edited', 'TmaTransfers', old.id, data); return true; }
    var rec = Db.insert('TmaTransfers', Object.assign(data, { created_by: u.id }));
    audit(u, 'land.tma', 'TmaTransfers', rec.id, data);
    return true;
  }

  return { savePurchase: savePurchase, tickPurchase: tickPurchase, saveIntiqal: saveIntiqal, saveParcel: saveParcel, saveTma: saveTma, remove: remove, issued: issued, balance: balance };
})();

/** Settings: rates and approval emails. */
var Settings = (function () {
  var KEYS = ['director_email', 'approval_cc', 'sender_name', 'sender_department', 'link_valid_days', 'web_app_url', 'require_authenticated_reply', 'backup_emails', 'backup_times', 'backup_on', 'map_watermark'];

  function get() {
    var out = {};
    KEYS.forEach(function (k) { out[k] = setting(k, k === 'map_watermark' ? 'Royal City' : ''); });
    return out;
  }

  function save(u, p) {
    KEYS.forEach(function (k) { if (p.hasOwnProperty(k)) Db.setSetting(k, str(p[k])); });
    audit(u, 'settings.saved', 'Settings', '', p);
    if (['backup_emails', 'backup_times', 'backup_on'].some(function (k) { return p.hasOwnProperty(k); })) AutoBackup.install();
    return true;
  }

  function saveRates(u, rows) {
    (rows || []).forEach(function (r) {
      var rec = Db.get('Rates', r.id);
      var patch = {};
      ['rate', 'non_filer_rate', 'fixed_amount'].forEach(function (k) { if (r.hasOwnProperty(k)) patch[k] = str(r[k]); });
      ['default_on', 'receipt', 'is_active'].forEach(function (k) { if (r.hasOwnProperty(k)) patch[k] = bool(r[k]); });
      if (r.params) patch.params = JSON.stringify(r.params);
      Db.update('Rates', rec.id, patch);
    });
    audit(u, 'rates.saved', 'Rates', '', rows);
    return true;
  }

  return { get: get, save: save, saveRates: saveRates };
})();

// ======================================================================== Registry.gs
/**
 * Registry procedure:
 *  demand -> [email director: Fard] -> director answers -> we Check & Verify -> fard_approved
 *  -> Land Management selects 1-3 intiqals + "Fard Jari" message -> fard_jari_issued
 *  -> Registry Officer brings fard -> fard_received
 *     A client_self:      fard_handed_over -> client_registry_recorded (final)
 *     B company_managed:  expense sheet -> [email director] -> verify -> expense_approved
 *                         -> expense_paid -> registry_done -> registry_recorded -> handed_over (final)
 */
var Registry = (function () {

  function load(id) { return Db.get('RegistryCases', required(id, 'case')); }

  function move(u, c, to) {
    var from = c.status;
    Db.update('RegistryCases', c.id, { status: to });
    audit(u, 'registry.status', 'RegistryCases', c.id, { from: from, to: to });
  }

  function expect(c, allowed) {
    if (allowed.indexOf(c.status) < 0) fail('err.case_status', { ref: c.reference, status: c.status });
  }

  function mode(c, m) { if (c.mode !== m) fail('err.wrong_mode', { mode: c.mode }); }

  function nextRef(table, prefix) {
    var max = 0;
    Db.all(table).forEach(function (r) { var n = parseInt(String(r.reference).replace(prefix, ''), 10); if (n > max) max = n; });
    return prefix + ('000' + (max + 1)).slice(-4);
  }

  // ------------------------------------------------------------ plot area: registered / in process / pending
  var REG_DONE = ['client_registry_recorded', 'registry_recorded', 'handed_over'];
  function plotSqft(plot) {
    var ms = num(Db.get('Projects', plot.project_id).marla_sqft || 270);
    return { sqft: num(plot.area_sqft) || num(plot.size_marla) * ms, ms: ms };
  }
  /** Areas of one plot (sq ft): total, registered, in_process, pending. exceptCaseId is left out of the sums. */
  function plotAreas(plot, exceptCaseId, cases) {
    var p = plotSqft(plot), reg = 0, open = 0, openCase = null;
    (cases || Db.where('RegistryCases', 'plot_id', plot.id)).forEach(function (c) {
      if (c.status === 'cancelled' || c.id === exceptCaseId) return;
      if (REG_DONE.indexOf(c.status) >= 0) reg += num(c.area_sqft); else { open += num(c.area_sqft); openCase = c; }
    });
    var r2 = function (v) { return Math.round(v * 100) / 100; };
    return { total: r2(p.sqft), registered: r2(reg), in_process: r2(open), pending: r2(Math.max(0, p.sqft - reg - open)), marla_sqft: p.ms, open_case_id: openCase ? openCase.id : '' };
  }

  // ------------------------------------------------------------ 1. demand
  function createDemand(u, p) {
    Auth.need(u, 'fard_demand');
    var plot = Db.get('Plots', required(p.plot_id, 'plot'));
    var pending = bool(p.payment_pending) && plot.sale_status === 'sold';
    var areas = plotAreas(plot);
    var partialNext = plot.sale_status === 'registered' && areas.pending > 0.5;   // next part of a partly registered plot
    if (areas.open_case_id) fail('err.case_open', { plot: plot.plot_no });
    if (plot.sale_status !== 'payment_cleared' && !pending && !partialNext) fail('err.payment_not_cleared', { plot: plot.plot_no });
    var pendingAmount = pending ? int(p.pending_amount) : 0;
    if (pending && pendingAmount <= 0) fail('err.pending_amount');
    if (ENUM.registryMode.indexOf(p.mode) < 0) fail('err.required', { field: 'mode' });
    var maliyat = int(p.maliyat);
    if (maliyat <= 0) fail('err.maliyat');
    var date = validDate(p.demand_date, 'date');
    var proj = Db.get('Projects', plot.project_id);
    var marlaSqft = num(proj.marla_sqft || 270);
    var sqft = areas.pending;
    if (areas.total <= 0) fail('err.plot_size_missing', { plot: plot.plot_no });
    if (num(p.area_marla) > 0) {   // registry of part of the plot
      var want = Math.round(num(p.area_marla) * marlaSqft * 100) / 100;
      if (want > sqft + 0.5) fail('err.area_more_than_pending', { pending: Math.round(sqft / marlaSqft * 100) / 100 });
      sqft = want;
    }
    if (sqft <= 0.5) fail('err.nothing_pending', { plot: plot.plot_no });

    var c = Db.insert('RegistryCases', {
      reference: nextRef('RegistryCases', 'REQ-'), plot_id: plot.id, customer_id: plot.current_customer_id, mode: p.mode,
      status: 'demand', demand_date: date, area_sqft: sqft, area_marla: Math.round(sqft / marlaSqft * 100) / 100,
      maliyat: maliyat, expense_paid: false, notes: str(p.notes), created_by: u.id,
      payment_pending: pending, pending_amount: pending ? pendingAmount : '', pending_remarks: pending ? str(p.pending_remarks) : '',
    });
    Plots.markRegistryStarted(u, plot, date, c.reference, pending);
    audit(u, 'registry.demand', 'RegistryCases', c.id);
    return c.id;
  }

  // ------------------------------------------------------------ steps
  function step(u, p) {
    var c = load(p.case_id);
    switch (p.step) {
      case 'send_fard_approval':
        Auth.need(u, 'send_approval'); expect(c, ['demand']);
        Approval.createAndSend(u, c, 'fard', null);
        move(u, c, 'fard_approval_pending');
        return true;

      case 'fard_jari':
        Auth.need(u, 'fard_jari'); expect(c, ['fard_approved']);
        return fardJari(u, c, p.allocations || {}, required(p.message, 'message'));

      case 'fard_received':
        Auth.need(u, 'fard_received'); expect(c, ['fard_jari_issued']);
        Db.update('RegistryCases', c.id, { fard_no: str(p.fard_no), fard_received_on: validDate(p.date, 'date') });
        move(u, c, 'fard_received');
        return true;

      case 'hand_over_fard':
        Auth.need(u, 'hand_over_fard'); mode(c, 'client_self'); expect(c, ['fard_received']);
        Db.update('RegistryCases', c.id, { fard_handed_over_on: validDate(p.date, 'date') });
        move(u, c, 'fard_handed_over');
        return true;

      case 'client_registry':
        Auth.need(u, 'client_registry'); mode(c, 'client_self'); expect(c, ['fard_handed_over']);
        var d1 = validDate(p.registry_date, 'registry_date');
        Db.update('RegistryCases', c.id, { registry_no: required(p.registry_no, 'registry_no'), registry_date: d1, registry_office: str(p.registry_office), registry_copy_url: str(p.registry_copy_url) });
        move(u, c, 'client_registry_recorded');
        Plots.markRegistered(u, Db.get('Plots', c.plot_id), d1, str(p.registry_no));
        return true;

      case 'expense_save':
        return saveAndSendExpense(u, c, p);

      case 'expense_paid':
        Auth.need(u, 'expense_paid'); expect(c, ['expense_approved']);
        Db.update('RegistryCases', c.id, { expense_paid: true, expense_paid_at: nowIso(), expense_paid_by: u.id });
        move(u, c, 'expense_paid');
        return true;

      case 'registry_done':
        Auth.need(u, 'registry_done'); expect(c, ['expense_paid']);
        Db.update('RegistryCases', c.id, { registry_no: required(p.registry_no, 'registry_no'), registry_date: validDate(p.registry_date, 'registry_date'), registry_office: str(p.registry_office) });
        move(u, c, 'registry_done');
        return true;

      case 'record_in_office':
        Auth.need(u, 'record_in_office'); expect(c, ['registry_done']);
        var d2 = validDate(p.date, 'date');
        Db.update('RegistryCases', c.id, { registry_recorded_on: d2, buyer_intiqal_no: str(p.buyer_intiqal_no), registry_copy_url: str(p.registry_copy_url) });
        move(u, c, 'registry_recorded');
        Plots.markRegistered(u, Db.get('Plots', c.plot_id), c.registry_date || d2, c.registry_no);
        return true;

      case 'hand_over':
        Auth.need(u, 'hand_over'); expect(c, ['registry_recorded']);
        Db.update('RegistryCases', c.id, { handed_over_on: validDate(p.date, 'date') });
        move(u, c, 'handed_over');
        return true;

      case 'cancel':
        Auth.need(u, 'cancel_case');
        if (ENUM.finalCase.indexOf(c.status) >= 0) fail('err.case_closed');
        var reason = required(p.reason, 'reason');
        Db.update('RegistryCases', c.id, { notes: (c.notes ? c.notes + '\n' : '') + 'Cancelled: ' + reason });
        move(u, c, 'cancelled');
        Plots.revertRegistry(u, Db.get('Plots', c.plot_id), c.reference, reason);
        return true;
    }
    fail('err.unknown_action');
  }

  /** allocations: {intiqal_id: sqft}. 1-3 intiqals; total must equal the plot area. */
  function fardJari(u, c, allocations, message) {
    var plot = Db.get('Plots', c.plot_id);
    var ids = Object.keys(allocations).filter(function (k) { return num(allocations[k]) > 0; });
    if (!ids.length) fail('err.select_intiqal');
    var total = 0, holders = [];
    ids.forEach(function (id) {
      var i = Db.get('Intiqals', id);
      if (i.project_id !== plot.project_id) fail('err.not_found', { table: 'Intiqals', id: id });
      var take = num(allocations[id]), bal = Land.balance(i);
      if (take > bal + 0.01) fail('err.intiqal_low', { no: i.intiqal_no, balance: Math.round(bal * 100) / 100 });
      total += take;
      if (holders.indexOf(i.holder_name) < 0) holders.push(i.holder_name);
    });
    // less than the plot needs = registry of part of the plot; the rest stays pending for a later file
    if (total > num(c.area_sqft) + 0.5) fail('err.allocation_mismatch', { total: total, needed: num(c.area_sqft) });
    var patch = { seller_name: holders.join(', '), fard_jari_at: nowIso(), fard_jari_by: u.id, fard_jari_message: message };
    if (total < num(c.area_sqft) - 0.5) {
      var ms = plotSqft(plot).ms;
      patch.area_sqft = Math.round(total * 100) / 100; patch.area_marla = Math.round(total / ms * 100) / 100;
      patch.notes = (c.notes ? c.notes + '\n' : '') + 'Partial registry: ' + patch.area_marla + ' M of ' + c.area_marla + ' M';
    }
    ids.forEach(function (id) { Db.insert('CaseIntiqals', { case_id: c.id, intiqal_id: id, area_sqft: num(allocations[id]) }); });
    Db.update('RegistryCases', c.id, patch);
    move(u, c, 'fard_jari_issued');
    return true;
  }

  // ------------------------------------------------------------ expense
  function expenseInput(p) {
    return {
      kind: p.kind === 'seller_expense' ? 'seller_expense' : 'registry_expense',
      maliyat: int(p.maliyat), area_marla: num(p.area_marla), land_value: int(p.land_value),
      buyer_is_filer: bool(p.buyer_is_filer), seller_is_filer: bool(p.seller_is_filer),
      enabled: p.enabled || {}, manual: p.manual || {},
    };
  }

  /** Live calculation. p.rates (optional) = unsaved edits from the Settings page, merged over saved rates. */
  function expensePreview(p) {
    var rates = Db.all('Rates');
    if (p.rates && p.rates.length) {
      var edits = {};
      p.rates.forEach(function (r) { edits[String(r.id)] = r; });
      rates = rates.map(function (r) {
        var e = edits[r.id]; if (!e) return r;
        return Object.assign({}, r, {
          rate: e.rate !== undefined ? e.rate : r.rate, non_filer_rate: e.non_filer_rate !== undefined ? e.non_filer_rate : r.non_filer_rate,
          fixed_amount: e.fixed_amount !== undefined ? e.fixed_amount : r.fixed_amount, params: e.params ? JSON.stringify(e.params) : r.params,
        });
      });
    }
    return ExpenseCalc.calculate(rates, expenseInput(p));
  }

  /** Save the expense sheet and email it to the director (same as the Google Sheet button). */
  function saveAndSendExpense(u, c, p) {
    Auth.need(u, 'expense');
    var input = expenseInput(p);
    if (input.maliyat <= 0) fail('err.maliyat');
    if (input.kind === 'registry_expense') { mode(c, 'company_managed'); expect(c, ['fard_received']); }
    else expect(c, ['fard_received', 'fard_handed_over', 'expense_approved', 'expense_paid']);

    var r = ExpenseCalc.calculate(Db.all('Rates'), input);
    var cust = c.customer_id ? Db.find('Customers', c.customer_id) : null;
    var exp = Db.insert('Expenses', {
      case_id: c.id, kind: input.kind, maliyat: input.maliyat, area_marla: input.area_marla,
      buyer_is_filer: input.buyer_is_filer, seller_is_filer: input.seller_is_filer, land_value: input.land_value || '',
      buyer_total: r.buyer_total, seller_total: r.seller_total, grand_total: r.grand_total,
      seller_name: c.seller_name, buyer_name: cust ? cust.name : '', created_by: u.id,
    });
    Db.insertMany('ExpenseLines', r.lines.map(function (l) {
      return { expense_id: exp.id, code: l.code, label: l.label, payer: l.payer, rate: l.rate === null ? '' : l.rate, amount: l.amount, receipt: l.receipt, is_manual: l.is_manual, sort: l.sort };
    }));

    if (input.kind === 'seller_expense') {
      Approval.createAndSend(u, c, 'seller_expense', exp);
    } else {
      Approval.createAndSend(u, c, 'registry_expense', exp);
      move(u, c, 'expense_approval_pending');
    }
    return exp.id;
  }

  // ------------------------------------------------------------ approvals → workflow
  function onDirectorDecision(a) {
    var c = Db.get('RegistryCases', a.case_id);
    if (a.type === 'fard' && c.status === 'fard_approval_pending') move(null, c, 'fard_approval_review');
    if (a.type === 'registry_expense' && c.status === 'expense_approval_pending') move(null, c, 'expense_approval_review');
  }

  function onApprovalExpired(a) {
    var c = Db.get('RegistryCases', a.case_id);
    if (a.type === 'fard' && c.status === 'fard_approval_pending') move(null, c, 'demand');
    if (a.type === 'registry_expense' && c.status === 'expense_approval_pending') move(null, c, 'fard_received');
  }

  /** "Check & Review": our user confirms the director's decision; only then the file moves. */
  function verifyApproval(u, id, remarks) {
    Auth.need(u, 'verify_approval');
    var a = Db.get('Approvals', id);
    if (a.status === 'needs_review') fail('err.needs_manual');
    if (['director_approved', 'director_rejected'].indexOf(a.status) < 0) fail('err.nothing_to_verify');
    var approved = a.status === 'director_approved';
    Db.update('Approvals', a.id, { status: approved ? 'verified' : 'closed', verified_by: u.id, verified_at: nowIso(), verify_remarks: str(remarks) });
    var c = Db.get('RegistryCases', a.case_id);
    if (a.type === 'fard') move(u, c, approved ? 'fard_approved' : 'demand');
    if (a.type === 'registry_expense') move(u, c, approved ? 'expense_approved' : 'fard_received');
    audit(u, 'approval.verified', 'Approvals', a.id, { approved: approved });
    return true;
  }

  /** Unclear reply: user confirmed with the director (phone etc.) and records it by hand. */
  function resolveManually(u, id, decision, remarks) {
    Auth.need(u, 'verify_approval');
    var a = Db.get('Approvals', id);
    if (['sent', 'needs_review'].indexOf(a.status) < 0) fail('err.nothing_to_verify');
    Approval.recordDecision(a, decision === 'approved' ? 'approved' : 'rejected', 'manual', u.email, required(remarks, 'remarks'), true);
    return verifyApproval(u, id, remarks);
  }

  return {
    createDemand: createDemand, step: step, plotAreas: plotAreas, REG_DONE: REG_DONE, expensePreview: expensePreview,
    onDirectorDecision: onDirectorDecision, onApprovalExpired: onApprovalExpired,
    verifyApproval: verifyApproval, resolveManually: resolveManually,
  };
})();

// ======================================================================== Approval.gs
/**
 * Director approval by email (the director never logs in).
 *  - Email has Approve / Reject buttons -> a confirm page (so Gmail's link scanner can't approve),
 *    tokens are random, stored hashed, single use, expire after N days.
 *  - Or the director replies "Approved" / "Rejected": pollInbox() (time trigger) reads Gmail.
 *  - Either way our users get a "Check & Review" email + in-app notice and must Verify.
 */
var Approval = (function () {

  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  function money(n) { return Number(n || 0).toLocaleString('en-US'); }
  function fmtMarla(v) { return String(Math.round(num(v) * 100) / 100); }

  function nextRef() {
    var max = 0;
    Db.all('Approvals').forEach(function (r) { var n = parseInt(String(r.reference).replace('APR-', ''), 10); if (n > max) max = n; });
    return 'APR-' + ('000' + (max + 1)).slice(-4);
  }

  function typeLabel(t) {
    return { fard: 'Fard Approval', registry_expense: 'Registry Expense Approval', seller_expense: 'Seller Expense Approval' }[t] || t;
  }

  /** Same subject style as the Google Sheet, plus [APR-xxxx] to match replies. */
  function subject(type, ref, c, plot, project, exp) {
    if (type === 'fard') return (bool(c.payment_pending) && bool(plot.payment_pending) ? 'PAYMENT PENDING Rs.' + int(c.pending_amount) + '/- -- ' : '') + 'Fard Approval Request--Plot_' + plot.plot_no + ' ' + project.code + ' ' + fmtMarla(c.area_marla) + ' Marla Maliyat Rs.' + int(c.maliyat) + '/- [' + ref + ']';
    if (type === 'registry_expense') return 'Request Approval--Registery Exp Rs.' + int(exp.grand_total) + '/- Plot_' + plot.plot_no + ' [' + ref + ']';
    return 'Rs.' + int(exp.seller_total) + '/- Request Approval--Seller Exp (236-C) Plot_' + plot.plot_no + ' [' + ref + ']';
  }

  function body(type, ref, c, plot, project, cust, exp, sender, approveUrl, rejectUrl) {
    var row = function (k, v) { return '<tr><td style="color:#64748b;width:160px;padding:4px">' + k + '</td><td style="padding:4px"><b>' + v + '</b></td></tr>'; };
    var h = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#1e293b;max-width:640px">';
    h += '<p>Dear Sir,</p><p>I need approval for <b>' + (type === 'fard' ? 'Fard' : 'Registry Expense') + '</b>. Details below.</p>';
    h += '<table style="border-collapse:collapse;width:100%;margin:12px 0">';
    h += row('Location', esc(project.name)) + row('Plot No', esc(plot.plot_no)) + row('Area', fmtMarla(c.area_marla) + ' Marla');
    h += row('Registry Maliyat', 'Rs. ' + money(c.maliyat) + '/-');
    h += row('Buyer', esc(cust ? cust.name + (cust.father_name ? ' ' + cust.relation + ' ' + cust.father_name : '') + (cust.cnic ? ' (' + cust.cnic + ')' : '') : ''));
    if (c.seller_name) h += row('Seller', esc(c.seller_name));
    h += row('Registry by', c.mode === 'company_managed' ? 'Company' : 'Client himself');
    h += '</table>';
    if (bool(c.payment_pending) && bool(plot.payment_pending)) {
      h += '<div style="background:#fef3c7;border:1px solid #f59e0b;border-radius:6px;padding:10px 12px;margin:12px 0">' +
        '<b style="color:#b45309">&#9888; Payment Pending: Rs. ' + money(c.pending_amount) + '/-</b><br>' +
        'The full payment of this plot has not been received yet. With your approval, we are proceeding with its registry.' +
        (c.pending_remarks ? '<br><span style="color:#64748b">Remarks: ' + esc(c.pending_remarks) + '</span>' : '') + '</div>';
    }

    if (exp) {
      var lines = Db.where('ExpenseLines', 'expense_id', exp.id).sort(function (a, b) { return num(a.sort) - num(b.sort); });
      h += '<table style="border-collapse:collapse;width:100%;font-size:13px"><tr style="background:#f1f5f9"><th align="left" style="padding:4px">Item</th><th align="right">Buyer Exp</th><th align="right">Seller Exp</th><th align="right">Rate</th><th></th></tr>';
      lines.forEach(function (l) {
        h += '<tr style="border-bottom:1px solid #e2e8f0"><td style="padding:4px">' + esc(l.label) + '</td><td align="right">' + (l.payer === 'buyer' ? money(l.amount) : '') +
          '</td><td align="right">' + (l.payer === 'seller' ? money(l.amount) : '') + '</td><td align="right">' + (l.rate !== '' ? esc(l.rate) + '%' : '') +
          '</td><td style="padding-left:6px">' + (bool(l.receipt) ? 'Receipt' : 'No Receipt') + '</td></tr>';
      });
      h += '<tr><td style="padding:4px"><b>Total</b></td><td align="right"><b>' + money(exp.buyer_total) + '</b></td><td align="right"><b>' + money(exp.seller_total) + '</b></td><td></td><td></td></tr>';
      h += '<tr><td style="padding:4px"><b>Grand Total</b></td><td colspan="2" align="right"><b>Rs. ' + money(exp.grand_total) + '/-</b></td><td></td><td></td></tr></table>';
      h += '<p style="font-size:12px;color:#64748b">Buyer: ' + (bool(exp.buyer_is_filer) ? 'Filer' : 'Non-Filer') + ' · Seller: ' + (bool(exp.seller_is_filer) ? 'Filer' : 'Non-Filer') + '</p>';
    }

    var btn = function (url, bg, text) { return '<a href="' + url + '" style="background:' + bg + ';color:#fff;padding:12px 28px;border-radius:6px;text-decoration:none;font-weight:bold;display:inline-block">' + text + '</a>'; };
    h += '<p style="margin:20px 0">' + btn(approveUrl, '#047857', '&#10004; Approve') + ' &nbsp; ' + btn(rejectUrl, '#b91c1c', '&#10006; Reject') + '</p>';
    h += '<p style="font-size:12px;color:#64748b">Or simply reply to this email with <b>Approved</b> or <b>Rejected</b> (keep the subject as it is).</p>';
    h += '<p>Regards,<br>' + esc(sender.name) + '<br>' + esc(sender.department || setting('sender_department', 'Accounts')) + '</p>';
    h += '<p style="font-size:11px;color:#94a3b8">Ref: ' + ref + ' / ' + esc(c.reference) + '</p></div>';
    return h;
  }

  function createAndSend(u, c, type, exp) {
    var director = str(setting('director_email', ''));
    if (!director) fail('err.director_email');
    var cc = str(setting('approval_cc', ''));
    var plot = Db.get('Plots', c.plot_id), project = Db.get('Projects', plot.project_id);
    var cust = c.customer_id ? Db.find('Customers', c.customer_id) : null;
    // re-read the case so the email shows fresh data (seller name etc.)
    c = Db.get('RegistryCases', c.id);

    var ref = nextRef(), approveTok = randomToken(), rejectTok = randomToken();
    var days = int(setting('link_valid_days', 7)) || 7;
    var expires = Utilities.formatDate(new Date(Date.now() + days * 86400000), 'Asia/Karachi', 'yyyy-MM-dd HH:mm:ss');
    var base = webAppUrl();
    var link = function (d, t) { return base + '?a=' + encodeURIComponent(ref) + '&d=' + d + '&t=' + t; };
    var subj = subject(type, ref, c, plot, project, exp);
    var html = body(type, ref, c, plot, project, cust, exp, u, link('approve', approveTok), link('reject', rejectTok));

    var opts = { htmlBody: html, name: str(setting('sender_name', u.name)) || u.name };
    if (cc) opts.cc = cc;
    GmailApp.sendEmail(director, subj, 'Please open this email in HTML view to Approve / Reject. Or reply "Approved" or "Rejected".', opts);

    var a = Db.insert('Approvals', {
      reference: ref, case_id: c.id, expense_id: exp ? exp.id : '', type: type, status: 'sent', to_email: director, cc: cc,
      subject: subj, sent_at: nowIso(), sent_by: u.id, approve_token_hash: sha256(approveTok), reject_token_hash: sha256(rejectTok),
      tokens_expire_at: expires,
    });
    audit(u, 'approval.sent', 'Approvals', a.id, { to: director, subject: subj });
    return a;
  }

  function awaitingDirector(a) { return a.status === 'sent' || a.status === 'needs_review'; }

  /** Data for the public decide page (no changes). */
  function decidePage(ref, d, t) {
    var a = Db.all('Approvals').filter(function (r) { return r.reference === String(ref); })[0];
    var v = { ref: ref, decision: d, token: t, error: '', info: null };
    if (!a || ['approve', 'reject'].indexOf(d) < 0) { v.error = 'This link is not valid.'; return v; }
    if (!awaitingDirector(a)) { v.error = 'This request has already been answered.'; return v; }
    if (a.tokens_expire_at && a.tokens_expire_at < nowIso()) { v.error = 'This link has expired. The office will send a new request.'; return v; }
    var c = Db.get('RegistryCases', a.case_id), plot = Db.get('Plots', c.plot_id), project = Db.get('Projects', plot.project_id);
    var cust = c.customer_id ? Db.find('Customers', c.customer_id) : null;
    var exp = a.expense_id ? Db.find('Expenses', a.expense_id) : null;
    v.info = {
      type: typeLabel(a.type), project: project.code + ' – ' + project.name, plot: plot.plot_no, area: fmtMarla(c.area_marla),
      maliyat: money(c.maliyat), buyer: cust ? cust.name : '', total: exp ? money(exp.grand_total) : '',
    };
    return v;
  }

  function decideByLink(ref, d, t) {
    var a = Db.all('Approvals').filter(function (r) { return r.reference === String(ref); })[0];
    if (!a || ['approve', 'reject'].indexOf(d) < 0) fail('This link is not valid.');
    var hash = d === 'approve' ? a.approve_token_hash : a.reject_token_hash;
    if (!hash || hash !== sha256(String(t))) fail('This link is not valid.');
    if (!awaitingDirector(a)) fail('This request has already been answered.');
    if (a.tokens_expire_at && a.tokens_expire_at < nowIso()) fail('This link has expired.');
    recordDecision(a, d === 'approve' ? 'approved' : 'rejected', 'link', a.to_email, '');
    return { ok: true, decision: d, ref: a.reference };
  }

  /** Store the director's decision and tell our users to Check & Review. */
  function recordDecision(a, decision, channel, fromEmail, remarks, silent) {
    Db.update('Approvals', a.id, {
      decision: decision, decision_channel: channel, decided_at: nowIso(), decided_from_email: fromEmail || '',
      director_remarks: remarks || '', status: decision === 'approved' ? 'director_approved' : 'director_rejected',
      approve_token_hash: '', reject_token_hash: '',
    });
    a = Db.get('Approvals', a.id);
    Registry.onDirectorDecision(a);
    audit(null, 'approval.decided', 'Approvals', a.id, { decision: decision, channel: channel, from: fromEmail });
    if (!silent) notifyReviewers(a, decision);
  }

  function markNeedsReview(a, reason) {
    if (awaitingDirector(a)) Db.update('Approvals', a.id, { status: 'needs_review' });
    audit(null, 'approval.needs_review', 'Approvals', a.id, { reason: reason });
    notifyReviewers(a, reason);
  }

  var REASON = {
    approved: ['Director APPROVED', 'ڈائریکٹر نے منظور کیا'],
    rejected: ['Director REJECTED', 'ڈائریکٹر نے نامنظور کیا'],
    unclear: ['Reply not clear', 'جواب واضح نہیں'],
    not_authenticated: ['Reply could not be verified', 'جواب کی تصدیق نہیں ہو سکی'],
    unknown_sender: ['Reply from unknown email', 'نامعلوم ای میل سے جواب'],
    expired: ['No answer, link expired', 'جواب نہیں آیا، لنک کی مدت ختم'],
  };

  /** "Check & Review" email + in-app notification to admin/accounts users and the sender. */
  function notifyReviewers(a, reason, detail) {
    var users = Db.all('Users').filter(function (x) { return bool(x.is_active) && (x.role === 'admin' || x.role === 'accounts' || (a && x.id === a.sent_by)); });
    var plotNo = '-', type = '';
    if (a) {
      var c = Db.find('RegistryCases', a.case_id);
      var plot = c ? Db.find('Plots', c.plot_id) : null;
      plotNo = plot ? plot.plot_no : '-';
      type = typeLabel(a.type);
    }
    var r = REASON[reason] || [reason, reason];
    var subj = 'Check & Review: Plot ' + plotNo + ' – ' + type + ' – ' + r[0] + (a ? ' [' + a.reference + ']' : '');
    var url = webAppUrl() + (a ? '#/approval/' + a.id : '');
    var html = '<div style="font-family:Arial,sans-serif;font-size:14px">' +
      '<p><b>' + r[0] + '</b> · Plot ' + esc(plotNo) + ' · ' + esc(type) + '</p>' +
      '<p dir="rtl" style="font-size:15px">' + r[1] + ' · پلاٹ ' + esc(plotNo) + '</p>' +
      (detail ? '<p>' + esc(detail) + '</p>' : '') +
      (a && a.director_remarks ? '<p>Director wrote: “' + esc(a.director_remarks) + '”</p>' : '') +
      '<p><a href="' + url + '" style="background:#b45309;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none">Open &amp; Check / کھولیں اور چیک کریں</a></p></div>';
    users.forEach(function (x) {
      Db.insert('Notifications', { user_id: x.id, approval_id: a ? a.id : '', reason: reason, detail: detail || '', read_at: '' });
    });
    var to = users.map(function (x) { return x.email; }).filter(String).join(',');
    if (to) GmailApp.sendEmail(to, subj, r[0] + ' – ' + url, { htmlBody: html, name: 'Land Management' });
  }

  /** Time trigger (every 5 min): read director replies from the Gmail inbox. */
  function pollInbox() {
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(30000)) return;
    try {
      var me = Session.getEffectiveUser().getEmail().toLowerCase();
      var threads = GmailApp.search('in:inbox is:unread newer_than:14d subject:approval', 0, 50);
      threads.forEach(function (th) {
        th.getMessages().forEach(function (m) {
          if (!m.isUnread()) return;
          var from = parseEmail(m.getFrom());
          if (from === me) return;
          handleMessage({
            message_id: m.getId(), from_email: from, subject: m.getSubject(), body: m.getPlainBody(),
            auth: m.getHeader('Authentication-Results'), received_at: Utilities.formatDate(m.getDate(), 'Asia/Karachi', 'yyyy-MM-dd HH:mm:ss'),
          });
          m.markRead();
        });
      });
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
  }

  function parseEmail(fromHeader) {
    var m = /<([^>]+)>/.exec(fromHeader || '');
    return (m ? m[1] : String(fromHeader || '')).trim().toLowerCase();
  }

  function handleMessage(msg) {
    if (Db.all('InboundEmails').some(function (r) { return r.message_id === msg.message_id; })) return 'duplicate';
    var ref = ReplyParser.reference(msg.subject);
    var a = ref ? Db.all('Approvals').filter(function (r) { return r.reference === ref; })[0] : null;
    var result;
    if (!a) result = 'unmatched';
    else if (msg.from_email !== str(setting('director_email', a.to_email)).toLowerCase()) result = 'unknown_sender';
    else if (!awaitingDirector(a)) result = 'already_decided';
    else if (setting('require_authenticated_reply', 'TRUE') !== 'FALSE' && !ReplyParser.authenticated(msg.auth)) result = 'not_authenticated';
    else result = ReplyParser.decision(msg.body);

    Db.insert('InboundEmails', {
      message_id: msg.message_id, from_email: msg.from_email, subject: msg.subject, body_text: String(msg.body || '').slice(0, 5000),
      auth_results: msg.auth || '', received_at: msg.received_at, approval_id: a ? a.id : '', result: result, processed_at: nowIso(),
    });

    var snippet = ReplyParser.newText(msg.body).slice(0, 300);
    if (result === 'approved' || result === 'rejected') recordDecision(a, result, 'reply', msg.from_email, snippet);
    else if (result === 'unclear' || result === 'not_authenticated') markNeedsReview(a, result);
    else if (result === 'unknown_sender') notifyReviewers(a, 'unknown_sender', msg.from_email + ': ' + msg.subject);
    return result;
  }

  /** Time trigger (hourly): unanswered links expire; file goes back one step; users are told. */
  function expireLinks() {
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(30000)) return;
    try {
      var now = nowIso();
      Db.all('Approvals').filter(function (a) { return a.status === 'sent' && a.tokens_expire_at && a.tokens_expire_at < now; })
        .forEach(function (a) {
          Db.update('Approvals', a.id, { status: 'expired', approve_token_hash: '', reject_token_hash: '' });
          Registry.onApprovalExpired(a);
          notifyReviewers(a, 'expired');
        });
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
  }

  return {
    createAndSend: createAndSend, decidePage: decidePage, decideByLink: decideByLink, recordDecision: recordDecision,
    markNeedsReview: markNeedsReview, notifyReviewers: notifyReviewers, pollInbox: pollInbox, expireLinks: expireLinks,
    handleMessage: handleMessage, typeLabel: typeLabel,
  };
})();

// Trigger entry points (ScriptApp triggers need global functions)
function pollApprovalInbox() { Approval.pollInbox(); }
function expireApprovalLinks() { Approval.expireLinks(); }

// ======================================================================== Views.gs
/** Read-only data for the screens. */
var Views = (function () {

  function nameOf(table, id) { var r = id ? Db.find(table, id) : null; return r ? r.name : ''; }
  function customerLabel(c) { return c ? c.name + (c.father_name ? ' ' + c.relation + ' ' + c.father_name : '') : ''; }

  function plotsOf(projectId) { return Db.where('Plots', 'project_id', projectId); }

  function natural(a, b) {
    var pa = String(a.plot_no).split(/[.\-]/), pb = String(b.plot_no).split(/[.\-]/);
    for (var i = 0; i < Math.max(pa.length, pb.length); i++) {
      var x = parseInt(pa[i], 10), y = parseInt(pb[i], 10);
      if (isNaN(x) || isNaN(y)) { var s = String(pa[i] || '').localeCompare(String(pb[i] || '')); if (s) return s; continue; }
      if (x !== y) return x - y;
    }
    return 0;
  }

  function casesOf(projectId) {
    var ids = {};
    plotsOf(projectId).forEach(function (p) { ids[p.id] = p; });
    return Db.all('RegistryCases').filter(function (c) { return ids[c.plot_id]; }).map(function (c) {
      var plot = ids[c.plot_id];
      return Object.assign({}, c, { plot_no: plot.plot_no, customer_name: nameOf('Customers', c.customer_id), actor: CASE_ACTOR[c.status] || '' });
    });
  }

  function approvalsOf(projectId) {
    var cases = {};
    casesOf(projectId).forEach(function (c) { cases[c.id] = c; });
    return Db.all('Approvals').filter(function (a) { return cases[a.case_id]; }).map(function (a) {
      return Object.assign(strip(a), { plot_no: cases[a.case_id].plot_no, case_ref: cases[a.case_id].reference, verifier: nameOf('Users', a.verified_by) });
    }).sort(function (x, y) { return y.created_at < x.created_at ? -1 : 1; });
  }

  /** never send token hashes to the browser */
  function strip(a) {
    var o = Object.assign({}, a);
    delete o.approve_token_hash; delete o.reject_token_hash; delete o._row;
    return o;
  }

  function areaSummary(projectId) {
    var total = 0, non = 0, sale = 0, byType = {};
    Db.where('LandPurchases', 'project_id', projectId).forEach(function (r) { total += num(r.area_sqft); });
    Db.where('Parcels', 'project_id', projectId).forEach(function (r) { non += num(r.area_sqft); byType[r.type] = (byType[r.type] || 0) + num(r.area_sqft); });
    plotsOf(projectId).forEach(function (r) { sale += num(r.area_sqft); });
    return { total: total, non_saleable: non, saleable: sale, by_type: byType, unallocated: total - non - sale };
  }

  function intiqalRows(projectId) {
    var cases = {}; Db.all('RegistryCases').forEach(function (c) { cases[c.id] = c; });
    return Db.where('Intiqals', 'project_id', projectId).map(function (i) {
      var reg = 0, proc = 0, tma = 0;
      Db.where('CaseIntiqals', 'intiqal_id', i.id).forEach(function (ci) {
        var c = cases[ci.case_id]; if (!c || c.status === 'cancelled') return;
        if (Registry.REG_DONE.indexOf(c.status) >= 0) reg += num(ci.area_sqft); else proc += num(ci.area_sqft);
      });
      Db.where('TmaTransfers', 'intiqal_id', i.id).forEach(function (t) { tma += num(t.area_sqft); });
      var issued = reg + proc + tma;
      return Object.assign({}, i, { registered: reg, in_process: proc, tma: tma, issued: issued, balance: num(i.area_sqft) - issued });
    });
  }

  /** Where an intiqal's area went: registries (done / in process) and TMA transfers. */
  function intiqalDetail(id) {
    var i = Db.get('Intiqals', id), ms = num(Db.get('Projects', i.project_id).marla_sqft || 270);
    var C = {}; Db.all('Customers').forEach(function (c) { C[c.id] = c; });
    var rows = Db.where('CaseIntiqals', 'intiqal_id', id).map(function (ci) {
      var c = Db.find('RegistryCases', ci.case_id); if (!c || c.status === 'cancelled') return null;
      var p = Db.find('Plots', c.plot_id) || {}, cu = C[c.customer_id] || {};
      return { case_id: c.id, reference: c.reference, plot_id: p.id, plot_no: p.plot_no, buyer: customerLabel(cu.id ? cu : null), area_sqft: num(ci.area_sqft),
        status: c.status, done: Registry.REG_DONE.indexOf(c.status) >= 0, registry_no: c.registry_no, registry_date: c.registry_date, demand_date: c.demand_date, fard_no: c.fard_no };
    }).filter(Boolean).sort(function (a, b) { return natural({ plot_no: a.plot_no }, { plot_no: b.plot_no }); });
    return { intiqal: i, marla_sqft: ms, cases: rows, tma: Db.where('TmaTransfers', 'intiqal_id', id) };
  }

  function bootstrap(u) {
    var unread = Db.where('Notifications', 'user_id', u.id).filter(function (n) { return !n.read_at; }).length;
    return {
      user: Auth.publicUser(u),
      projects: Db.all('Projects').filter(function (p) { return bool(p.is_active); }),
      enums: ENUM,
      unread: unread,
      theme: setting('theme', ''),
      perms: Auth.myPerms(u),
      app_url: webAppUrl(),
    };
  }

  function dashboard(projectId) {
    var plots = plotsOf(projectId), byStatus = {}, areaByStatus = {}, byConstruction = {};
    plots.forEach(function (p) {
      byStatus[p.sale_status] = (byStatus[p.sale_status] || 0) + 1;
      areaByStatus[p.sale_status] = (areaByStatus[p.sale_status] || 0) + num(p.area_sqft);
      byConstruction[p.construction_status] = (byConstruction[p.construction_status] || 0) + 1;
    });
    var caseCounts = {};
    casesOf(projectId).forEach(function (c) { if (ENUM.finalCase.indexOf(c.status) < 0) caseCounts[c.status] = (caseCounts[c.status] || 0) + 1; });
    var approvals = approvalsOf(projectId);
    return {
      byStatus: byStatus, areaByStatus: areaByStatus, byConstruction: byConstruction, caseCounts: caseCounts, actors: CASE_ACTOR,
      toVerify: approvals.filter(function (a) { return ['director_approved', 'director_rejected', 'needs_review'].indexOf(a.status) >= 0; }),
      waitingDirector: approvals.filter(function (a) { return a.status === 'sent'; }).length,
      intiqals: intiqalRows(projectId), area: areaSummary(projectId),
      marla_sqft: num(Db.get('Projects', projectId).marla_sqft || 270),
    };
  }

  function plots(p) {
    var q = str(p.q).toLowerCase();
    var streets = {};
    Db.where('Streets', 'project_id', p.project_id).forEach(function (s) { streets[s.id] = s.number; });
    var customers = {};
    Db.all('Customers').forEach(function (c) { customers[c.id] = c; });
    var rows = plotsOf(p.project_id).filter(function (x) {
      if (p.status && x.sale_status !== p.status) return false;
      if (p.street && x.street_id !== String(p.street)) return false;
      if (p.category && x.category !== p.category) return false;
      if (q) {
        var c = customers[x.current_customer_id];
        var hay = (x.plot_no + ' ' + (c ? c.name + ' ' + c.cnic + ' ' + c.phone : '')).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    }).sort(natural).map(function (x) {
      var c = customers[x.current_customer_id];
      return {
        id: x.id, plot_no: x.plot_no, street: streets[x.street_id] || '', size_marla: x.size_marla, category: x.category,
        sale_status: x.sale_status, construction_status: x.construction_status, customer: c ? c.name : '',
        is_corner: bool(x.is_corner), is_park_facing: bool(x.is_park_facing), facing: x.facing || '',
      };
    });
    var streetList = Db.where('Streets', 'project_id', p.project_id).sort(function (a, b) { return num(a.number) - num(b.number); });
    return { rows: rows, streets: streetList };
  }

  /** Rows for the plots grid. ids (optional) limits to those plots. */
  function plotRows(projectId, ids) {
    var only = ids ? {} : null;
    (ids || []).forEach(function (i) { only[String(i)] = true; });
    var streets = {};
    Db.where('Streets', 'project_id', projectId).forEach(function (s) { streets[s.id] = s.number; });
    var customers = {};
    Db.all('Customers').forEach(function (c) { customers[c.id] = c; });
    var openCase = {}, byPlot = {};
    Db.all('RegistryCases').forEach(function (c) {
      (byPlot[c.plot_id] = byPlot[c.plot_id] || []).push(c);
      if (ENUM.finalCase.indexOf(c.status) < 0) openCase[c.plot_id] = c;
    });
    return plotsOf(projectId).filter(function (x) { return !only || only[x.id]; }).sort(natural).map(function (x) {
      var c = customers[x.current_customer_id], k = openCase[x.id];
      var ar = byPlot[x.id] ? Registry.plotAreas(x, null, byPlot[x.id]) : null;
      return {
        id: x.id, plot_no: x.plot_no, street: streets[x.street_id] || '', street_id: x.street_id, size_marla: x.size_marla,
        facing: x.facing || '', category: x.category, sale_status: x.sale_status, construction_status: x.construction_status,
        customer: c ? c.name : '', customer_id: x.current_customer_id || '', cnic: c ? c.cnic : '', phone: c ? c.phone : '',
        sold_on: x.sold_on, pay_pending: bool(x.payment_pending),
        reg_m: ar ? Math.round(ar.registered / ar.marla_sqft * 100) / 100 : 0, pend_m: ar && ar.registered > 0 ? Math.round(ar.pending / ar.marla_sqft * 100) / 100 : 0, case_id: k ? k.id : '', case_status: k ? k.status : '', has_notes: !!x.notes,
      };
    });
  }

  function plot(id) {
    var x = Db.get('Plots', id);
    var c = x.current_customer_id ? Db.find('Customers', x.current_customer_id) : null;
    var street = x.street_id ? Db.find('Streets', x.street_id) : null;
    var ownerships = Db.where('Ownerships', 'plot_id', id).map(function (o) {
      return Object.assign({}, o, { holder: o.customer_id ? customerLabel(Db.find('Customers', o.customer_id)) : '' });
    });
    var events = Db.where('PlotEvents', 'plot_id', id).map(function (e) {
      return Object.assign({}, e, { from_name: nameOf('Customers', e.from_customer_id), to_name: nameOf('Customers', e.to_customer_id), by: nameOf('Users', e.created_by) });
    });
    var cases = Db.where('RegistryCases', 'plot_id', id);
    var active = cases.filter(function (k) { return ENUM.finalCase.indexOf(k.status) < 0; })[0] || null;
    return {
      plot: x, street: street ? street.number : '', customer: c, customer_label: customerLabel(c),
      ownerships: ownerships, events: events, cases: cases, active_case: active,
      areas: Registry.plotAreas(x, null, cases),
      customers: Db.all('Customers').map(function (k) { return { id: k.id, label: customerLabel(k) + (k.cnic ? ' (' + k.cnic + ')' : '') }; }),
    };
  }

  function customers(q) {
    q = str(q).toLowerCase();
    var counts = {};
    Db.all('Plots').forEach(function (p) { if (p.current_customer_id) counts[p.current_customer_id] = (counts[p.current_customer_id] || 0) + 1; });
    return Db.all('Customers').filter(function (c) {
      return !q || (c.name + ' ' + c.cnic + ' ' + c.phone).toLowerCase().indexOf(q) >= 0;
    }).map(function (c) { return Object.assign({}, c, { label: customerLabel(c), plots: counts[c.id] || 0 }); });
  }

  function customer(id) {
    var c = Db.get('Customers', id);
    var plotNo = function (pid) { var p = Db.find('Plots', pid); return p ? p.plot_no : ''; };
    return {
      customer: c, label: customerLabel(c),
      current: Db.where('Plots', 'current_customer_id', id),
      history: Db.where('Ownerships', 'customer_id', id).map(function (o) { return Object.assign({}, o, { plot_no: plotNo(o.plot_id) }); }),
    };
  }

  function land(projectId) {
    return {
      purchases: Db.where('LandPurchases', 'project_id', projectId),
      intiqals: intiqalRows(projectId),
      parcels: Db.where('Parcels', 'project_id', projectId),
      tma: Db.where('TmaTransfers', 'project_id', projectId),
      area: areaSummary(projectId),
      marla_sqft: num(Db.get('Projects', projectId).marla_sqft || 270),
    };
  }

  function registryList(projectId, status) {
    var customersById = {};
    Db.all('Customers').forEach(function (c) { customersById[c.id] = c; });
    var pending = plotsOf(projectId).filter(function (p) { return p.sale_status === 'payment_cleared'; }).sort(natural)
      .map(function (p) { return { id: p.id, plot_no: p.plot_no, customer: (customersById[p.current_customer_id] || {}).name || '' }; });
    var cases = casesOf(projectId).filter(function (c) {
      return status === 'all' ? true : status ? c.status === status : ENUM.finalCase.indexOf(c.status) < 0;
    }).sort(function (a, b) { return b.id - a.id; });
    return { pending: pending, cases: cases };
  }

  function registryCase(id) {
    var c = Db.get('RegistryCases', id);
    var plot = Db.get('Plots', c.plot_id), project = Db.get('Projects', plot.project_id);
    var cust = c.customer_id ? Db.find('Customers', c.customer_id) : null;
    var alloc = Db.where('CaseIntiqals', 'case_id', id).map(function (ci) {
      var i = Db.find('Intiqals', ci.intiqal_id);
      return { intiqal_no: i ? i.intiqal_no : '', holder: i ? i.holder_name : '', area_sqft: ci.area_sqft, holder_is_filer: i ? bool(i.holder_is_filer) : true };
    });
    var expenses = Db.where('Expenses', 'case_id', id).map(function (e) {
      return Object.assign({}, e, { lines: Db.where('ExpenseLines', 'expense_id', e.id).sort(function (a, b) { return num(a.sort) - num(b.sort); }) });
    }).reverse();
    return {
      case: c, plot: plot, project: project, customer: cust, customer_label: customerLabel(cust),
      allocations: alloc, intiqals: intiqalRows(project.id), plot_areas: Registry.plotAreas(plot, id), purchases: Db.where('LandPurchases', 'project_id', project.id),
      approvals: Db.where('Approvals', 'case_id', id).map(function (a) { return Object.assign(strip(a), { verifier: nameOf('Users', a.verified_by) }); }).reverse(),
      expenses: expenses, rates: Db.all('Rates').filter(function (r) { return bool(r.is_active); }).sort(function (a, b) { return num(a.sort) - num(b.sort); }),
      marla_sqft: num(project.marla_sqft || 270),
    };
  }

  function approvals(projectId, status) {
    return approvalsOf(projectId).filter(function (a) { return !status || a.status === status; });
  }

  function approval(id) {
    var a = Db.get('Approvals', id);
    var c = Db.get('RegistryCases', a.case_id), plot = Db.get('Plots', c.plot_id);
    var exp = a.expense_id ? Db.find('Expenses', a.expense_id) : null;
    if (exp) exp = Object.assign({}, exp, { lines: Db.where('ExpenseLines', 'expense_id', exp.id).sort(function (x, y) { return num(x.sort) - num(y.sort); }) });
    return {
      approval: strip(a), case: c, plot_no: plot.plot_no, expense: exp,
      sender: nameOf('Users', a.sent_by), verifier: nameOf('Users', a.verified_by),
      inbound: Db.where('InboundEmails', 'approval_id', id),
    };
  }

  return {
    bootstrap: bootstrap, dashboard: dashboard, plots: plots, plot: plot, customers: customers, customer: customer,
    plotRows: plotRows, land: land, intiqalDetail: intiqalDetail, registryList: registryList, registryCase: registryCase, approvals: approvals, approval: approval,
  };
})();

// ======================================================================== Setup.gs
/**
 * One-time setup. In the sheet: menu "Land Management" → "1. Setup".
 * Creates every tab, protects history tabs, adds rates, the RG2 project
 * (draft plot list), an admin user and the email triggers. Safe to run again.
 */

var RG2 = {
  project: { code: 'RG2', name: 'Royal Garden 2', name_ur: 'رائل گارڈن 2', developer: 'Rafiq Builders & Developers', location: 'Chak 297 Road', marla_sqft: 270 },
  // street: [first, last, [numbers not found in the PDF text – verify on the map]]
  streets: {
    '21': [3, 74, [4, 6, 8, 10, 12, 71, 73]], '22': [1, 13, [12]], '23': [1, 15, []], '24': [1, 17, []],
    '25': [1, 18, []], '26': [1, 18, []], '27': [1, 25, [24]], '28': [1, 22, [18]], '29': [1, 21, []],
    '30': [1, 19, []], '31': [1, 18, []], '32': [1, 26, [23, 25]], '33': [1, 22, []],
  },
  commercial: ['P.01', 'P-2', 'P.03'],
  parcels: [
    { type: 'park', name: 'Park (north)' }, { type: 'park', name: 'Park (south)' },
    { type: 'water_course', name: 'Water Course', width_ft: 11 }, { type: 'road', name: 'Chak 297 Road' }, { type: 'road', name: 'Kacha Road' },
  ],
};

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Land Management')
    .addItem('1. Setup (first time)', 'setup')
    .addItem('2. Save web app URL', 'saveWebAppUrl')
    .addItem('Reset admin password', 'resetAdminPassword')
    .addItem('Check inbox now', 'pollApprovalInbox')
    .addItem('Refresh Plot / Registry register tabs', 'refreshRegisters')
    .addItem('Email full backup now', 'sendScheduledBackup')
    .addItem('Install daily backup e-mails', 'installBackupTriggers')
    .addToUi();
}

function setup() {
  var ss = SpreadsheetApp.getActive();
  ss.setSpreadsheetTimeZone('Asia/Karachi');

  Object.keys(SCHEMA).forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    var cols = SCHEMA[name];
    if (sh.getMaxColumns() < cols.length) sh.insertColumnsAfter(sh.getMaxColumns(), cols.length - sh.getMaxColumns());
    sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold').setBackground('#e2e8f0');
    sh.getRange(1, 1, sh.getMaxRows(), cols.length).setNumberFormat('@');   // everything plain text
    sh.setFrozenRows(1);
  });
  var blank = ss.getSheetByName('Sheet1');
  if (blank && blank.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(blank);

  // history / evidence tabs: only the owner (the script) may edit
  var me = Session.getEffectiveUser();
  PROTECTED_TABS.forEach(function (name) {
    var sh = ss.getSheetByName(name);
    var prot = sh.getProtections(SpreadsheetApp.ProtectionType.SHEET)[0] || sh.protect();
    prot.setDescription('History – edit only through the app');
    prot.addEditor(me);
    prot.removeEditors(prot.getEditors().filter(function (e) { return e.getEmail() !== me.getEmail(); }));
    if (prot.canDomainEdit()) prot.setDomainEdit(false);
  });

  Db.clearCache();

  // settings
  var defaults = {
    director_email: 'irfanbayg@gmail.com',
    approval_cc: 'RGOFFICER1@gmail.com,ibaigmuhamd@gmail.com',
    sender_name: 'M Ilyas',
    sender_department: 'Accounts',
    link_valid_days: '7',
    require_authenticated_reply: 'TRUE',
  };
  Object.keys(defaults).forEach(function (k) { if (setting(k, null) === null) Db.setSetting(k, defaults[k]); });

  // rates
  var have = {};
  Db.all('Rates').forEach(function (r) { have[r.code] = true; });
  Db.insertMany('Rates', DEFAULT_RATES.filter(function (r) { return !have[r.code]; }).map(function (r) {
    return {
      code: r.code, label: r.label, label_ur: r.label_ur, payer: r.payer, calc_type: r.calc_type,
      rate: r.rate !== undefined ? r.rate : '', non_filer_rate: r.non_filer_rate !== undefined ? r.non_filer_rate : '',
      fixed_amount: r.fixed_amount || 0, params: r.params ? JSON.stringify(r.params) : '', receipt: r.receipt !== false,
      default_on: r.default_on !== false, sort: r.sort, is_active: true,
    };
  }));

  var plotsMsg = seedRg2();
  var adminMsg = ensureAdmin();
  installTriggers();

  SpreadsheetApp.getUi().alert('Setup done.\n\n' + plotsMsg + '\n' + adminMsg +
    '\n\nNext: Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone). Then menu → "2. Save web app URL".');
}

function seedRg2() {
  var project = Db.all('Projects').filter(function (p) { return p.code === RG2.project.code; })[0];
  if (!project) project = Db.insert('Projects', Object.assign({ is_active: true }, RG2.project));
  var pid = project.id;

  var existing = {};
  Db.where('Plots', 'project_id', pid).forEach(function (p) { existing[p.plot_no] = true; });
  var streetIds = {};
  Db.where('Streets', 'project_id', pid).forEach(function (s) { streetIds[s.number] = s.id; });

  var newStreets = Object.keys(RG2.streets).filter(function (n) { return !streetIds[n]; });
  Db.insertMany('Streets', newStreets.map(function (n) { return { project_id: pid, number: n, width_ft: '' }; }));
  Db.where('Streets', 'project_id', pid).forEach(function (s) { streetIds[s.number] = s.id; });

  var rows = [];
  Object.keys(RG2.streets).forEach(function (n) {
    var def = RG2.streets[n];
    for (var i = def[0]; i <= def[1]; i++) {
      if (def[2].indexOf(i) >= 0) continue;
      var no = n + '.' + ('0' + i).slice(-2);
      if (!existing[no]) rows.push({ project_id: pid, street_id: streetIds[n], plot_no: no, category: 'residential', sale_status: 'available', construction_status: 'empty', is_corner: false, is_park_facing: false });
    }
  });
  RG2.commercial.forEach(function (no) {
    if (!existing[no]) rows.push({ project_id: pid, street_id: '', plot_no: no, category: 'commercial', sale_status: 'available', construction_status: 'empty', is_corner: false, is_park_facing: false });
  });
  Db.insertMany('Plots', rows);

  if (!Db.where('Parcels', 'project_id', pid).length) {
    Db.insertMany('Parcels', RG2.parcels.map(function (p) { return Object.assign({ project_id: pid, area_sqft: 0, width_ft: '' }, p); }));
  }
  return 'RG2: ' + rows.length + ' new plots (draft list – verify on the map).';
}

function ensureAdmin() {
  if (Db.all('Users').some(function (u) { return u.role === 'admin'; })) return 'Admin already exists.';
  var email = Session.getEffectiveUser().getEmail();
  var password = Utilities.getUuid().slice(0, 10);
  var u = Db.insert('Users', { name: 'Admin', email: email, role: 'admin', department: 'Admin', locale: 'en', is_active: true });
  Auth.setPassword(u.id, password);
  return 'Admin login: ' + email + '  password: ' + password + '  (change it after first login)';
}

function resetAdminPassword() {
  var admin = Db.all('Users').filter(function (u) { return u.role === 'admin'; })[0];
  if (!admin) { SpreadsheetApp.getUi().alert(ensureAdmin()); return; }
  var password = Utilities.getUuid().slice(0, 10);
  Auth.setPassword(admin.id, password);
  SpreadsheetApp.getUi().alert('New password for ' + admin.email + ': ' + password);
}

function installTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (['pollApprovalInbox', 'expireApprovalLinks', 'refreshRegisters'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('pollApprovalInbox').timeBased().everyMinutes(5).create();
  ScriptApp.newTrigger('expireApprovalLinks').timeBased().everyHours(1).create();
  ScriptApp.newTrigger('refreshRegisters').timeBased().everyMinutes(10).create();
  AutoBackup.install();
  refreshRegisters();
}

/** After deploying: stores the /exec URL so approval emails link to it. */
function saveWebAppUrl() {
  var url = ScriptApp.getService().getUrl();
  if (!url) { SpreadsheetApp.getUi().alert('Deploy the web app first (Deploy → New deployment → Web app).'); return; }
  Db.setSetting('web_app_url', url);
  SpreadsheetApp.getUi().alert('Saved. Open the app:\n' + url);
}

// ======================================================================== Import.gs
/**
 * One-time import of a project's existing plot list ("Master-Data" sheet).
 *
 * rows: [{ row, plot_no, area, area_pre_map, street, facing, rt, available ('Yes'|'No'),
 *          sale_to, agr_date ('yyyy-MM-dd' or ''), phone }]
 *
 * - Replaces the project's draft plots (only allowed while the project has no sale
 *   history and no registry files, so nothing real is ever overwritten).
 * - Sold rows ('No')  -> customer (deduplicated by name + phone), plot "sold", history Company -> customer.
 * - "Token Biana"     -> plot "blocked" with a note.
 * - RT (bought back)  -> plot "available" with a note in its history.
 * - Same plot no twice -> first row is used, the other row is written into the plot notes.
 * No amounts are imported.
 */
function importMasterData(projectCode, rows) {
  var project = Db.all('Projects').filter(function (p) { return p.code === projectCode; })[0];
  if (!project) throw new Error('Project ' + projectCode + ' not found – run Setup first.');
  var pid = project.id;
  var ms = num(project.marla_sqft || 270);

  // make sure the Plots header has every column (new: facing)
  var sh = SpreadsheetApp.getActive().getSheetByName('Plots');
  sh.getRange(1, 1, 1, SCHEMA.Plots.length).setValues([SCHEMA.Plots]).setFontWeight('bold').setBackground('#e2e8f0');

  var plotIds = {};
  Db.where('Plots', 'project_id', pid).forEach(function (p) { plotIds[p.id] = true; });
  var hasHistory = Db.all('PlotEvents').some(function (e) { return plotIds[e.plot_id]; }) ||
    Db.all('RegistryCases').some(function (c) { return plotIds[c.plot_id]; });
  if (hasHistory) throw new Error('This project already has sales/registry history. Import stopped so nothing is overwritten.');

  // 1. remove draft plots + streets of this project
  removeRows('Plots', function (r) { return r.project_id === pid; });
  removeRows('Streets', function (r) { return r.project_id === pid; });

  // 2. streets
  var streetNos = {};
  rows.forEach(function (r) { if (/^\d+$/.test(String(r.street))) streetNos[r.street] = true; });
  Db.insertMany('Streets', Object.keys(streetNos).sort(function (a, b) { return a - b; }).map(function (n) { return { project_id: pid, number: n, width_ft: '' }; }));
  var streetId = {};
  Db.where('Streets', 'project_id', pid).forEach(function (s) { streetId[s.number] = s.id; });

  // 3. plots (first row wins for duplicate numbers)
  var byNo = {}, order = [], dupNotes = {};
  rows.forEach(function (r) {
    if (byNo[r.plot_no]) {
      (dupNotes[r.plot_no] = dupNotes[r.plot_no] || []).push('Master sheet row ' + r.row + ' also lists ' + r.plot_no + ': ' + r.area + ' M, ' +
        (r.available === 'No' ? 'sold to ' + (r.sale_to || '?') + (r.agr_date ? ' on ' + r.agr_date : '') : 'available') + ' – please verify.');
      return;
    }
    byNo[r.plot_no] = r; order.push(r.plot_no);
  });

  // 3b. customers first, so plots can point to them (dedupe by name + phone, also re-use existing ones)
  var custKey = function (name, phone) { return String(name).toLowerCase().replace(/\s+/g, ' ').trim() + '|' + String(phone).replace(/\D/g, ''); };
  var custId = {};
  Db.all('Customers').forEach(function (c) { custId[custKey(c.name + (c.father_name ? ' ' + c.relation + ' ' + c.father_name : ''), c.phone)] = c.id; });
  var newCust = [], newKeys = {};
  order.forEach(function (no) {
    var r = byNo[no];
    if (!isSold(r)) return;
    var k = custKey(r.sale_to, r.phone);
    if (custId[k] || newKeys[k]) return;
    newKeys[k] = true;
    newCust.push(Object.assign(splitName(r.sale_to), { phone: r.phone || '', is_filer: false, notes: 'Imported from Master-Data' }));
  });
  Db.insertMany('Customers', newCust);
  Db.all('Customers').forEach(function (c) { custId[custKey(c.name + (c.father_name ? ' ' + c.relation + ' ' + c.father_name : ''), c.phone)] = c.id; });

  var today = Utilities.formatDate(new Date(), 'Asia/Karachi', 'yyyy-MM-dd');
  var plots = order.map(function (no) {
    var r = byNo[no];
    var notes = [];
    if (r.area_pre_map && Math.abs(num(r.area_pre_map) - num(r.area)) > 0.001) notes.push('Area before map: ' + r.area_pre_map + ' M');
    if (r.rt) notes.push('RT: bought back by company' + (r.sale_to ? ' (earlier: ' + r.sale_to + ')' : ''));
    if (isToken(r)) notes.push('Token Biana (advance taken, buyer not entered)');
    (dupNotes[no] || []).forEach(function (n) { notes.push('⚠ ' + n); });
    var commercial = !/^\d+$/.test(String(r.street));
    return {
      project_id: pid, street_id: commercial ? '' : (streetId[r.street] || ''), plot_no: no,
      category: commercial ? 'commercial' : 'residential', size_marla: r.area || '',
      area_sqft: r.area ? Math.round(num(r.area) * ms * 100) / 100 : '', width_ft: '', depth_ft: '',
      is_corner: false, is_park_facing: false, facing: r.facing || '',
      sale_status: isSold(r) ? 'sold' : (isToken(r) ? 'blocked' : 'available'), construction_status: 'empty',
      current_customer_id: isSold(r) ? custId[custKey(r.sale_to, r.phone)] : '', sold_on: isSold(r) ? (r.agr_date || '') : '', notes: notes.join('\n'),
    };
  });
  Db.insertMany('Plots', plots);
  var plotByNo = {};
  Db.where('Plots', 'project_id', pid).forEach(function (p) { plotByNo[p.plot_no] = p; });

  // 5. sold plots: link customer, write ownership + events
  var own = [], events = [], soldCount = 0;
  order.forEach(function (no) {
    var r = byNo[no], p = plotByNo[no];
    if (isSold(r)) {
      var cid = custId[custKey(r.sale_to, r.phone)];
      var date = r.agr_date || today;
      own.push({ plot_id: p.id, customer_id: '', started_on: '', ended_on: date, start_event: 'note', end_event: 'sold' });
      own.push({ plot_id: p.id, customer_id: cid, started_on: date, ended_on: '', start_event: 'sold', end_event: '' });
      events.push({ plot_id: p.id, event: 'sold', from_customer_id: '', to_customer_id: cid, event_date: date,
        reference: 'Master-Data row ' + r.row, notes: r.agr_date ? 'Imported' : 'Imported – agreement date missing', created_by: '' });
      soldCount++;
    } else if (r.rt || isToken(r)) {
      events.push({ plot_id: p.id, event: 'note', from_customer_id: '', to_customer_id: '', event_date: r.agr_date || today,
        reference: 'Master-Data row ' + r.row, notes: r.rt ? 'RT – bought back by company' + (r.sale_to ? ', earlier buyer: ' + r.sale_to : '') : 'Token Biana', created_by: '' });
    }
  });
  Db.insertMany('Ownerships', own);
  Db.insertMany('PlotEvents', events);
  audit(null, 'import.master', 'Projects', pid, { plots: plots.length, sold: soldCount, customers: newCust.length });

  var msg = 'Imported ' + plots.length + ' plots (' + soldCount + ' sold), ' + newCust.length + ' new customers.' +
    (Object.keys(dupNotes).length ? ' Duplicates to verify: ' + Object.keys(dupNotes).join(', ') : '');
  console.log(msg);
  return msg;

  function isToken(r) { return /token\s*biana/i.test(r.sale_to || ''); }
  function isSold(r) { return r.available === 'No' && r.sale_to && !isToken(r); }
}

/** "Asif Javed S/O Javed Iqbal" -> {name, relation, father_name}. C/O stays in the name. */
function splitName(full) {
  var m = /^(.*?)\s+(s\/o|d\/o|w\/o)\s+(.*)$/i.exec(String(full || '').trim());
  if (!m) return { name: String(full || '').trim(), relation: 's/o', father_name: '' };
  return { name: m[1].trim(), relation: m[2].toLowerCase(), father_name: m[3].trim() };
}

/** Delete data rows matching a test. If every row matches, the data area is simply cleared. */
function removeRows(table, test) {
  var sh = SpreadsheetApp.getActive().getSheetByName(table);
  var all = Db.all(table);
  var rows = all.filter(test).map(function (r) { return r._row; }).sort(function (a, b) { return b - a; });
  if (rows.length && rows.length === all.length && sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).clearContent();
  } else {
    rows.forEach(function (n) { sh.deleteRow(n); });
  }
  Db.clearCache();
}

// ===================================================================== Excel export / old registry import
var DataIO = (function () {
  var yn = function (b) { return b ? 'Yes' : ''; };
  var m2 = function (v, ms) { return Math.round(num(v) / ms * 100) / 100; };

  function exportData(u, p) {
    var pid = required(p.project_id, 'project'), proj = Db.get('Projects', pid), ms = num(proj.marla_sqft || 270);
    if (p.kind === 'registries') {
      var plots = {}; Db.where('Plots', 'project_id', pid).forEach(function (x) { plots[x.id] = x; });
      var head = ['Ref', 'Plot No', 'Registry Area (Marla)', 'Registry By', 'Status', 'Buyer', 'CNIC', 'Demand Date', 'Maliyat', 'Payment Pending (Rs)',
        'Seller (intiqal holder)', 'Intiqals used', 'Fard No', 'Registry No', 'Registry Date', 'Registry Office', 'Buyer Intiqal No', 'Handed Over', 'Notes'];
      var rows = Db.all('RegistryCases').filter(function (c) { return plots[c.plot_id]; }).map(function (c) {
        var cu = c.customer_id ? Db.find('Customers', c.customer_id) : null;
        var ints = Db.where('CaseIntiqals', 'case_id', c.id).map(function (ci) { var i = Db.find('Intiqals', ci.intiqal_id); return (i ? i.intiqal_no : '?') + ' (' + m2(ci.area_sqft, ms) + ' M)'; }).join(', ');
        return [c.reference, plots[c.plot_id].plot_no, num(c.area_marla), c.mode === 'company_managed' ? 'Company' : 'Client', c.status, cu ? cu.name : '', cu ? cu.cnic : '',
          c.demand_date, int(c.maliyat), bool(c.payment_pending) ? int(c.pending_amount) : '', c.seller_name, ints, c.fard_no, c.registry_no, c.registry_date, c.registry_office,
          c.buyer_intiqal_no, c.handed_over_on, c.notes];
      });
      return { name: 'Registries', head: head, rows: rows };
    }
    var head2 = ['Plot No', 'Street', 'Size (Marla)', 'East / West', 'Category', 'Status', 'Customer', 'Father / Husband', 'CNIC', 'Phone', 'Sold On',
      'Payment Clear', 'Payment Pending', 'Registered (Marla)', 'Registry Pending (Marla)', 'Registry File', 'Construction'];
    var custs = {}; Db.all('Customers').forEach(function (c) { custs[c.id] = c; });
    var rows2 = Views.plotRows(pid).map(function (r) {
      var c = custs[r.customer_id] || {};
      var paid = ['payment_cleared', 'registry_in_process', 'registered'].indexOf(r.sale_status) >= 0 && !r.pay_pending;
      var regM = r.sale_status === 'registered' && !r.reg_m ? num(r.size_marla) : r.reg_m;
      return [r.plot_no, r.street, num(r.size_marla) || '', r.facing, r.category, r.sale_status, r.customer, c.father_name || '', r.cnic, r.phone, r.sold_on,
        yn(paid), yn(r.pay_pending), regM || '', r.pend_m || '', r.case_status, r.construction_status];
    });
    return { name: 'Plots', head: head2, rows: rows2 };
  }

  /** dd-mm-yyyy, dd/mm/yyyy, yyyy-mm-dd -> yyyy-mm-dd */
  function looseDate(v, field) {
    var s = str(v).trim(), m;
    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s))) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
    if ((m = /^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})$/.exec(s))) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
    fail('err.date', { field: field });
  }
  function cnicOf(v) {
    var d = str(v).replace(/\D/g, '');
    if (!d) return '';
    if (d.length !== 13) fail('err.cnic');
    return d.slice(0, 5) + '-' + d.slice(5, 12) + '-' + d.slice(12);
  }

  function importOne(u, pid, ms, r) {
    var no = required(r.plot_no, 'plot');
    var plot = Db.where('Plots', 'project_id', pid).filter(function (x) { return x.plot_no === no; })[0];
    if (!plot && /^\d+\.\d$/.test(no)) plot = Db.where('Plots', 'project_id', pid).filter(function (x) { return x.plot_no === no + '0'; })[0];   // Excel turned 21.10 into 21.1
    if (!plot) fail('err.not_found', { table: 'Plots', id: no });
    var date = looseDate(required(r.registry_date, 'registry_date'), 'registry_date');
    var regNo = required(r.registry_no, 'registry_no');
    var cnic = cnicOf(r.cnic), name = required(r.buyer_name, 'name');
    var areas = Registry.plotAreas(plot);
    if (areas.open_case_id) fail('err.case_open', { plot: no });
    if (areas.total <= 0) fail('err.plot_size_missing', { plot: no });
    var sqft = num(r.area_marla) > 0 ? Math.round(num(r.area_marla) * ms * 100) / 100 : areas.pending;
    if (sqft > areas.pending + 0.5) fail('err.area_more_than_pending', { pending: m2(areas.pending, ms) });
    if (sqft <= 0.5) fail('err.nothing_pending', { plot: no });
    if (['available', 'sold', 'payment_cleared', 'registered'].indexOf(plot.sale_status) < 0) fail('err.case_open', { plot: no });

    // buyer: by CNIC, else by name (+ father name), else new
    var cust = cnic ? Db.all('Customers').filter(function (c) { return c.cnic === cnic; })[0] : null;
    if (!cust) cust = Db.all('Customers').filter(function (c) {
      return c.name.toLowerCase().trim() === name.toLowerCase().trim() && (!r.father_name || c.father_name.toLowerCase().trim() === str(r.father_name).toLowerCase().trim());
    })[0];
    if (['sold', 'payment_cleared'].indexOf(plot.sale_status) >= 0 && plot.current_customer_id && (!cust || cust.id !== plot.current_customer_id))
      fail('err.plot_other_customer', { plot: no });
    var custId = cust ? cust.id : Plots.saveCustomer(u, { name: name, relation: str(r.relation).toLowerCase().replace(/\s/g, ''), father_name: str(r.father_name), cnic: cnic, phone: str(r.phone) });

    if (plot.sale_status === 'available') Plots.sell(u, { plot_id: plot.id, customer_id: custId, date: date, reference: 'Old record' });
    plot = Db.get('Plots', plot.id);
    if (plot.sale_status === 'sold') Plots.clearPayment(u, { plot_id: plot.id, date: date });

    var company = /comp/i.test(str(r.mode));
    var warn = '', alloc = null;
    if (str(r.seller_intiqal_no)) {
      // joint intiqal: prefer the holder named in "seller", else the first with enough balance
      var cands = Db.where('Intiqals', 'project_id', pid).filter(function (x) { return x.intiqal_no === str(r.seller_intiqal_no).trim(); });
      var sk = str(r.seller_name).toLowerCase().split(/\s+/)[0];
      var i = (sk && cands.filter(function (x) { return x.holder_name.toLowerCase().indexOf(sk) >= 0; })[0]) || cands.filter(function (x) { return Land.balance(x) + 0.5 >= sqft; })[0] || cands[0];
      if (!i) warn = 'intiqal ' + r.seller_intiqal_no + ' not found';
      else if (Land.balance(i) + 0.5 < sqft) warn = 'intiqal ' + i.intiqal_no + ' balance too low';
      else alloc = i;
    }
    var c = Db.insert('RegistryCases', {
      reference: 'OLD-' + ('000' + (Db.all('RegistryCases').filter(function (k) { return /^OLD-/.test(k.reference); }).length + 1)).slice(-4),
      plot_id: plot.id, customer_id: custId, mode: company ? 'company_managed' : 'client_self', status: company ? 'handed_over' : 'client_registry_recorded',
      demand_date: date, area_sqft: sqft, area_marla: m2(sqft, ms), maliyat: int(r.maliyat), seller_name: alloc ? alloc.holder_name : '',
      fard_no: str(r.fard_no), registry_no: regNo, registry_date: date, registry_office: str(r.registry_office), buyer_intiqal_no: str(r.buyer_intiqal_no),
      registry_recorded_on: date, handed_over_on: company ? date : '', expense_paid: company, notes: 'Imported old registry' + (r.notes ? ': ' + str(r.notes) : ''), created_by: u.id,
    });
    if (alloc) Db.insert('CaseIntiqals', { case_id: c.id, intiqal_id: alloc.id, area_sqft: sqft });
    Plots.markRegistryStarted(u, Db.get('Plots', plot.id), date, c.reference);
    Plots.markRegistered(u, Db.get('Plots', plot.id), date, regNo);
    audit(u, 'registry.imported', 'RegistryCases', c.id, r);
    var left = Registry.plotAreas(Db.get('Plots', plot.id)).pending;
    return c.reference + ' · ' + m2(sqft, ms) + ' M' + (left > 0.5 ? ' (pending ' + m2(left, ms) + ' M)' : '') + (warn ? ' · ⚠ ' + warn : '');
  }

  function importRegistries(u, p) {
    Auth.require(u, 'admin');
    var pid = required(p.project_id, 'project'), ms = num(Db.get('Projects', pid).marla_sqft || 270);
    return (p.rows || []).map(function (r, i) {
      try { return { row: i + 2, plot: str(r.plot_no), ok: true, msg: importOne(u, pid, ms, r) }; }
      catch (e) { Db.clearCache(); return { row: i + 2, plot: str(r.plot_no), ok: false, code: e.code || 'err.unknown', params: e.params || {}, msg: e.code ? '' : String(e.message || e) }; }
    });
  }

  // ------------------------------------------------------------------ full backup (all tables, no secrets)
  var SECRET = { Users: ['salt', 'password_hash'], Approvals: ['approve_token_hash', 'reject_token_hash'] };
  function backup(u) {
    Auth.require(u, 'admin');
    return Object.keys(SCHEMA).map(function (t) {
      var cols = SCHEMA[t].filter(function (c) { return (SECRET[t] || []).indexOf(c) < 0; });
      return { name: t, head: cols, rows: Db.all(t).map(function (r) { return cols.map(function (c) { return r[c]; }); }) };
    });
  }

  // ------------------------------------------------------------------ generic Excel import (one kind per file)
  var yes = function (v) { return /^(y|yes|true|1|haan|han|✓|✔)$/i.test(str(v)); };
  function one(list, test) { return list.filter(test)[0] || null; }

  function importRow(u, pid, ms, kind, r) {
    if (kind === 'customers') {
      var cnic = cnicOf(r.cnic), name = required(r.name, 'name');
      var c = cnic ? one(Db.all('Customers'), function (x) { return x.cnic === cnic; }) : one(Db.all('Customers'), function (x) { return x.name.toLowerCase() === name.toLowerCase() && (!r.father_name || x.father_name.toLowerCase() === str(r.father_name).toLowerCase()); });
      var data = { id: c ? c.id : '', name: name, relation: str(r.relation).toLowerCase().replace(/\s/g, '') || (c && c.relation), father_name: str(r.father_name) || (c && c.father_name), cnic: cnic || (c && c.cnic),
        phone: str(r.phone) || (c && c.phone), address: str(r.address) || (c && c.address), is_filer: r.is_filer !== '' && r.is_filer !== undefined ? yes(r.is_filer) : (c && bool(c.is_filer)) };
      Plots.saveCustomer(u, data);
      return c ? 'updated' : 'added';
    }
    if (kind === 'intiqals') {
      var no = required(r.intiqal_no, 'intiqal_no');
      var i = one(Db.where('Intiqals', 'project_id', pid), function (x) { return x.intiqal_no === no && (!r.holder_name || x.holder_name.toLowerCase() === str(r.holder_name).toLowerCase()); });
      Land.saveIntiqal(u, { id: i ? i.id : '', project_id: pid, intiqal_no: no, intiqal_date: r.intiqal_date ? looseDate(r.intiqal_date, 'date') : (i ? i.intiqal_date : ''),
        holder_name: r.holder_name || (i && i.holder_name), holder_cnic: r.holder_cnic ? cnicOf(r.holder_cnic) : (i ? i.holder_cnic : ''),
        holder_is_filer: r.holder_is_filer !== '' ? yes(r.holder_is_filer) : (i ? bool(i.holder_is_filer) : true), holder_acquired_on: r.holder_acquired_on ? looseDate(r.holder_acquired_on, 'date') : (i ? i.holder_acquired_on : ''),
        khasra_nos: str(r.khasra_nos) || (i && i.khasra_nos), kanal: r.kanal, marla: r.marla, sqft: (r.kanal || r.marla || r.sqft) ? r.sqft : (i ? i.area_sqft : 0), land_purchase_id: i ? i.land_purchase_id : '', notes: i ? i.notes : '' });
      return i ? 'updated' : 'added';
    }
    if (kind === 'purchases') {
      var seller = required(r.seller_name, 'seller');
      var lp = one(Db.where('LandPurchases', 'project_id', pid), function (x) { return x.seller_name.toLowerCase() === seller.toLowerCase() && x.khasra_nos === str(r.khasra_nos); });
      Land.savePurchase(u, { id: lp ? lp.id : '', project_id: pid, seller_name: seller, seller_father_name: str(r.seller_father_name), seller_cnic: r.seller_cnic ? cnicOf(r.seller_cnic) : '', seller_phone: str(r.seller_phone),
        mauza: str(r.mauza), khewat_no: str(r.khewat_no), khatooni_no: str(r.khatooni_no), khasra_nos: str(r.khasra_nos), kanal: r.kanal, marla: r.marla, sqft: r.sqft,
        agreement_date: r.agreement_date ? looseDate(r.agreement_date, 'date') : '' });
      var rec = lp || Db.where('LandPurchases', 'project_id', pid).slice(-1)[0];
      ['payment_cleared', 'intiqal_done'].forEach(function (f) { if (r[f] !== '' && yes(r[f]) !== bool(Db.get('LandPurchases', rec.id)[f])) Land.tickPurchase(u, { id: rec.id, field: f }); });
      return lp ? 'updated' : 'added';
    }
    if (kind === 'parcels') {
      var type = str(r.type).toLowerCase().replace(/[\s-]+/g, '_');
      var pname = required(r.name, 'name');
      var pc = one(Db.where('Parcels', 'project_id', pid), function (x) { return x.name.toLowerCase() === pname.toLowerCase(); });
      Land.saveParcel(u, { id: pc ? pc.id : '', project_id: pid, type: type, name: pname, kanal: r.kanal, marla: r.marla, sqft: r.sqft, width_ft: str(r.width_ft) });
      return pc ? 'updated' : 'added';
    }
    if (kind === 'plots') {
      var pno = required(r.plot_no, 'plot');
      var list = Db.where('Plots', 'project_id', pid);
      var x = one(list, function (q) { return q.plot_no === pno; }) || (/^\d+\.\d$/.test(pno) ? one(list, function (q) { return q.plot_no === pno + '0'; }) : null);
      if (!x) fail('err.not_found', { table: 'Plots', id: pno });
      var f = str(r.facing).toLowerCase();
      Plots.savePlot(u, { id: x.id, size_marla: str(r.size_marla) || x.size_marla, area_sqft: str(r.size_marla) ? '' : x.area_sqft, width_ft: x.width_ft, depth_ft: x.depth_ft,
        category: /comm/i.test(str(r.category)) ? 'commercial' : /res/i.test(str(r.category)) ? 'residential' : x.category, is_corner: bool(x.is_corner), is_park_facing: bool(x.is_park_facing),
        notes: str(r.notes) || x.notes, facing: f[0] === 'e' ? 'East' : f[0] === 'w' ? 'West' : x.facing });
      var msg = 'updated';
      if (str(r.customer_name)) {
        x = Db.get('Plots', x.id);
        if (x.sale_status !== 'available') return msg + ' (already ' + x.sale_status + ', sale not changed)';
        var cc = cnicOf(r.cnic), cust = cc ? one(Db.all('Customers'), function (q) { return q.cnic === cc; }) : one(Db.all('Customers'), function (q) { return q.name.toLowerCase() === str(r.customer_name).toLowerCase(); });
        var cid = cust ? cust.id : Plots.saveCustomer(u, { name: str(r.customer_name), relation: str(r.relation).toLowerCase().replace(/\s/g, ''), father_name: str(r.father_name), cnic: cc, phone: str(r.phone) });
        var d = looseDate(required(r.sold_on, 'date'), 'date');
        Plots.sell(u, { plot_id: x.id, customer_id: cid, date: d, reference: 'Excel import' });
        msg += ', sold';
        if (yes(r.payment_clear)) { Plots.clearPayment(u, { plot_id: x.id, date: r.payment_date ? looseDate(r.payment_date, 'date') : d }); msg += ', payment clear'; }
      }
      return msg;
    }
    fail('err.unknown_action');
  }

  function importKind(u, p) {
    Auth.require(u, 'admin');
    if (p.kind === 'registries') return importRegistries(u, p);
    var pid = required(p.project_id, 'project'), ms = num(Db.get('Projects', pid).marla_sqft || 270);
    var out = (p.rows || []).map(function (r, i) {
      try { return { row: i + 2, plot: str(r.plot_no || r.intiqal_no || r.name || r.seller_name), ok: true, msg: importRow(u, pid, ms, p.kind, r) }; }
      catch (e) { Db.clearCache(); return { row: i + 2, plot: str(r.plot_no || r.intiqal_no || r.name || r.seller_name), ok: false, code: e.code || 'err.unknown', params: e.params || {}, msg: e.code ? '' : String(e.message || e) }; }
    });
    try { refreshRegisters(); } catch (e) {}
    return out;
  }

  return { exportData: exportData, importRegistries: importRegistries, importKind: importKind, backup: backup };
})();


/**
 * Readable "register" tabs in the Google Sheet (Plot Register, Registry Register), rebuilt from the
 * database tabs every 10 minutes and after imports. Read-only views: edit through the app.
 */
function refreshRegisters() {
  var ss = SpreadsheetApp.getActive(), u = { id: 'system', role: 'admin' };
  Db.all('Projects').forEach(function (proj) {
    [['plots', 'Plot Register'], ['registries', 'Registry Register']].forEach(function (k) {
      var d = DataIO.exportData(u, { project_id: proj.id, kind: k[0] });
      var name = k[1] + (Db.all('Projects').length > 1 ? ' ' + proj.code : '');
      var sh = ss.getSheetByName(name) || ss.insertSheet(name);
      sh.clearContents();
      var data = [d.head].concat(d.rows.map(function (r) { return r.map(function (v) { return v === null || v === undefined ? '' : v; }); }));
      sh.getRange(1, 1, data.length, d.head.length).setNumberFormat('@').setValues(data.map(function (r) { return r.map(String); }));
      sh.getRange(1, 1, 1, d.head.length).setFontWeight('bold').setBackground('#0f766e').setFontColor('#ffffff');
      sh.setFrozenRows(1);
      sh.getRange(data.length + 2, 1).setValue('Updated ' + nowIso() + ' – read only view, make changes in the app.').setFontColor('#64748b');
    });
  });
}

// ======================================================================== AutoBackup.gs
/**
 * Automatic e-mail backup: twice a day (times set in Settings) the whole database
 * is written into one Excel (.xlsx) file and e-mailed. Passwords and approval
 * tokens are left out. The .xlsx is built here by hand (it is a zip of XML files),
 * so no extra Google permission (Drive etc.) is needed.
 */
var AutoBackup = (function () {
  var SECRET = { Users: ['salt', 'password_hash'], Approvals: ['approve_token_hash', 'reject_token_hash'] };
  var HANDLER = 'sendScheduledBackup';

  function tables() {
    return Object.keys(SCHEMA).map(function (t) {
      var cols = SCHEMA[t].filter(function (c) { return (SECRET[t] || []).indexOf(c) < 0; });
      return { name: t, head: cols, rows: Db.all(t).map(function (r) { return cols.map(function (c) { return r[c]; }); }) };
    });
  }

  function hours() {
    var hs = str(setting('backup_times', '14,18')).split(/[^0-9:]+/).filter(String).map(function (x) { return parseInt(x.split(':')[0], 10); })
      .filter(function (h) { return h >= 0 && h <= 23; });
    hs = hs.filter(function (h, i) { return hs.indexOf(h) === i; });
    return hs.length ? hs.slice(0, 4) : [14, 18];
  }
  function recipients() {
    var list = str(setting('backup_emails', '')).split(/[\s,;]+/).filter(function (e) { return /@/.test(e); });
    if (!list.length) { try { list = [Session.getEffectiveUser().getEmail()]; } catch (e) {} }
    return list.filter(String);
  }
  function isOn() { return str(setting('backup_on', 'TRUE')).toUpperCase() !== 'FALSE'; }

  // ---- .xlsx writer (inline strings, numbers kept as numbers when safe)
  function xml(v) { return String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function col(n) { var s = ''; n++; while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
  function cell(v, r, c, style) {
    var ref = col(c) + (r + 1), st = style ? ' s="1"' : '';
    if (v === null || v === undefined || v === '') return '';
    if (typeof v === 'boolean') return '<c r="' + ref + '" t="b"' + st + '><v>' + (v ? 1 : 0) + '</v></c>';
    if (typeof v === 'number' && isFinite(v)) return '<c r="' + ref + '"' + st + '><v>' + v + '</v></c>';
    var s = String(v);
    if (/^-?(0|[1-9]\d{0,11})(\.\d+)?$/.test(s)) return '<c r="' + ref + '"' + st + '><v>' + s + '</v></c>';
    return '<c r="' + ref + '" t="inlineStr"' + st + '><is><t xml:space="preserve">' + xml(s.slice(0, 32000)) + '</t></is></c>';
  }
  function sheetXml(head, rows) {
    var out = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetData>'];
    out.push('<row r="1">' + head.map(function (h, c) { return cell(h, 0, c, true); }).join('') + '</row>');
    rows.forEach(function (row, i) { out.push('<row r="' + (i + 2) + '">' + row.map(function (v, c) { return cell(v, i + 1, c); }).join('') + '</row>'); });
    out.push('</sheetData></worksheet>');
    return out.join('');
  }
  function xlsx(sheets, fileName) {
    var names = [], blobs = [];
    sheets.forEach(function (s) {
      var n = String(s.name).replace(/[\\\/?*\[\]:]/g, ' ').slice(0, 31), k = n, i = 2;
      while (names.indexOf(k) >= 0) k = n.slice(0, 28) + ' ' + (i++);
      names.push(k);
    });
    var ns = 'http://schemas.openxmlformats.org/', rel = ns + 'officeDocument/2006/relationships';
    var b = function (path, text) { blobs.push(Utilities.newBlob(text, 'application/xml', path)); };
    b('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="' + ns + 'package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      names.map(function (n, i) { return '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'; }).join('') + '</Types>');
    b('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="' + ns + 'package/2006/relationships"><Relationship Id="rId1" Type="' + rel + '/officeDocument" Target="xl/workbook.xml"/></Relationships>');
    b('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="' + ns + 'spreadsheetml/2006/main" xmlns:r="' + rel + '"><sheets>' +
      names.map(function (n, i) { return '<sheet name="' + xml(n) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>'; }).join('') + '</sheets></workbook>');
    b('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="' + ns + 'package/2006/relationships">' +
      names.map(function (n, i) { return '<Relationship Id="rId' + (i + 1) + '" Type="' + rel + '/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>'; }).join('') +
      '<Relationship Id="rId' + (names.length + 1) + '" Type="' + rel + '/styles" Target="styles.xml"/></Relationships>');
    b('xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="' + ns + 'spreadsheetml/2006/main">' +
      '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>' +
      '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0F766E"/></patternFill></fill></fills>' +
      '<borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>' +
      '<cellXfs count="2"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/></cellXfs></styleSheet>');
    sheets.forEach(function (s, i) { b('xl/worksheets/sheet' + (i + 1) + '.xml', sheetXml(s.head, s.rows)); });
    var zip = Utilities.zip(blobs, fileName);
    return Utilities.newBlob(zip.getBytes(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', fileName);
  }

  function build() {
    var data = tables(), stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Karachi', 'yyyy-MM-dd_HHmm');
    var summary = { name: 'Summary', head: ['Table', 'Rows'], rows: data.map(function (t) { return [t.name, t.rows.length]; }) };
    summary.rows.unshift(['Backup time', Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Karachi', 'dd MMM yyyy, hh:mm a')]);
    return { blob: xlsx([summary].concat(data), 'Land-Management-Backup_' + stamp + '.xlsx'), data: data, stamp: stamp };
  }

  function send(reason) {
    var to = recipients();
    if (!to.length) throw new AppError('err.backup_no_email');
    var b = build(), total = b.data.reduce(function (a, t) { return a + t.rows.length; }, 0);
    var subj = 'Land Management backup – ' + b.stamp.replace('_', ' ') + (reason === 'manual' ? ' (manual)' : '');
    var html = '<p>Full data backup of the Land Management app is attached (Excel, ' + b.data.length + ' tables, ' + total + ' rows).</p>' +
      '<table cellpadding="4" style="border-collapse:collapse;font:13px Arial">' + b.data.map(function (t) {
        return '<tr><td style="border-bottom:1px solid #eee">' + t.name + '</td><td style="border-bottom:1px solid #eee;text-align:right">' + t.rows.length + '</td></tr>'; }).join('') + '</table>' +
      '<p style="color:#64748b;font-size:12px">Passwords and approval tokens are not included. Keep this file safe – it has customer CNICs and phone numbers.</p>';
    GmailApp.sendEmail(to.join(','), subj, 'Full data backup attached.', { htmlBody: html, attachments: [b.blob], name: 'Land Management' });
    var info = { at: nowIso(), to: to.join(', '), rows: total, file: b.blob.getName(), reason: reason || 'scheduled' };
    Db.setSetting('backup_last', JSON.stringify(info));
    return info;
  }

  function install() {
    ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === HANDLER) ScriptApp.deleteTrigger(t); });
    if (!isOn()) return [];
    var hs = hours();
    hs.forEach(function (h) { ScriptApp.newTrigger(HANDLER).timeBased().atHour(h).nearMinute(0).everyDays(1).inTimezone(Session.getScriptTimeZone() || 'Asia/Karachi').create(); });
    return hs;
  }

  function status() {
    var last = {}; try { last = JSON.parse(setting('backup_last', '') || '{}'); } catch (e) {}
    var n = 0; try { ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === HANDLER) n++; }); } catch (e) {}
    return { on: isOn(), hours: hours(), to: recipients(), last: last, triggers: n };
  }

  return { tables: tables, build: build, send: send, install: install, status: status, xlsx: xlsx };
})();

/** Time trigger entry point (twice a day). */
function sendScheduledBackup() {
  try { AutoBackup.send('scheduled'); }
  catch (e) { try { Db.setSetting('backup_last', JSON.stringify({ at: nowIso(), error: String(e && e.message || e) })); } catch (x) {} throw e; }
}
/** Run once from the editor/menu to (re)install the two daily backup triggers. */
function installBackupTriggers() { return AutoBackup.install(); }

// ======================================================================== MapContext.gs
/**
 * MapContext: a neighbouring society drawn faintly around a project's map, only to explain
 * the location to customers (no plots, no clicks, no data). Keyed by project code.
 * RG2 (Royal City): Royal Garden sits behind it; Royal Garden's Street 2 runs on past Street 11,
 * over a road and a bridge, into Royal City's Street 21. Drawing taken from Map_RG_basic_23-02-19.pdf.
 */
var MapContext = (function () {
  var DATA = { RG2: {"name":"Royal Garden","lines":"M64.7,-246.0L73.5,-255.1M386.1,-256.6L386.1,-258.5M297.6,-254.9L297.5,-256.6M-15.9,-150.8L-15.9,-152.6M-47.3,-73.9L-45.5,-73.9M22.1,-561.4L57.0,-561.4M176.8,-502.1L423.9,-502.1M116.7,-552.4L125.6,-561.4M128.4,-381.3L172.8,-381.3M397.0,-328.2L424.5,-328.2M397.7,-274.4L424.8,-274.4M37.2,-609.4L423.6,-609.4M2.3,-84.9L-2.4,-89.4M-142.9,-119.2L-144.5,-222.4M184.3,-586.2L186.2,-586.2M26.4,-278.7L22.1,-562.5M-25.1,-89.3L-27.1,-218.3M-71.0,-234.8L-69.1,-234.8M310.2,-89.3L309.3,-148.9M209.5,-248.7L209.4,-250.5M-103.4,-161.0L-103.4,-162.9M316.6,-219.3L310.6,-225.2M223.5,-118.5L219.9,-350.0M-185.1,-152.3L-185.1,-154.2M95.4,-321.8L95.4,-323.7M97.4,-173.5L97.4,-175.4M343.6,-219.6L341.4,-356.1M93.2,-452.6L93.2,-454.5M193.8,-74.6L195.7,-74.6M398.8,-202.4L396.5,-355.0M256.5,-119.0L252.8,-356.1M-226.4,-222.1L-196.6,-222.2M331.7,-26.1L-224.0,-23.7M-169.9,-222.2L-119.1,-222.5M-187.1,-244.9L64.7,-246.0M-114.4,-218.0L-119.1,-222.5M-174.4,-217.7L-169.9,-222.2M-27.1,-218.3L-31.6,-222.8M0.1,-62.2L0.3,-24.7M70.2,-85.2L2.3,-84.9M-87.4,-222.7L-31.6,-222.8M-77.7,-61.9L-77.5,-24.4M0.1,-223.0L65.1,-223.3M331.6,-86.3L313.2,-86.3M331.4,-107.3L309.9,-107.3M74.5,-191.1L30.8,-190.5M331.4,-125.1L309.6,-124.9M-172.8,-118.7L-174.4,-217.7M425.1,-148.6L423.3,-668.7M125.6,-561.4L423.6,-561.4M-61.4,-193.7L-26.6,-194.2M21.3,-609.2L21.3,-609.2M128.9,-354.4L191.1,-354.4M156.4,-62.8L156.6,-25.3M177.6,-457.9L424.0,-457.8M119.4,-390.3L128.4,-381.3M178.7,-387.4L172.8,-381.3M-3.3,-151.5L31.4,-152.2M398.5,-220.5L425.0,-220.5M-3.6,-172.6L31.1,-173.0M283.9,-609.2L283.9,-668.7M398.4,-238.4L424.8,-238.4M398.0,-256.3L424.8,-256.3M-113.4,-141.9L-173.1,-141.0M349.8,-609.2L349.8,-668.7M397.1,-310.2L424.7,-310.2M76.6,-25.0L75.9,-62.5M152.2,-609.2L152.2,-668.7M26.4,-278.7L22.1,-560.8M76.1,-91.3L74.2,-214.3M397.4,-292.3L424.7,-292.3M316.9,-609.4L316.9,-668.7M65.1,-223.3L74.2,-214.3M-2.4,-89.4L-4.4,-218.5M53.5,-609.4L53.5,-668.7M70.2,-85.2L76.1,-91.3M32.5,-85.1L30.3,-223.1M275.7,-457.9L275.7,-561.4M220.6,-311.3L286.4,-312.2M-29.4,-84.9L-25.1,-89.3M0.1,-223.0L-4.4,-218.5M-89.7,-89.1L-91.7,-218.2M-59.8,-84.8L-61.8,-222.7M-85.2,-84.6L-89.7,-89.1M411.0,-457.9L411.0,-561.4M218.1,-609.2L218.1,-668.7M-87.4,-222.7L-91.7,-218.2M382.8,-609.4L382.8,-668.7M-112.9,-119.5L-114.4,-218.0M309.5,-289.0L375.3,-290.1M-194.1,-62.5L-197.0,-241.7M-60.4,-129.0L-90.3,-128.5M21.3,-613.9L20.4,-668.7M73.5,-255.1L68.9,-549.6M70.7,-435.8L24.0,-435.0M125.0,-25.1L124.4,-62.6M124.1,-91.3L120.0,-345.5M309.2,-311.3L375.0,-312.2M128.9,-354.4L120.0,-345.5M130.0,-85.5L124.1,-91.3M119.4,-390.3L116.7,-552.4M168.4,-85.5L164.2,-354.4M289.4,-119.6L285.8,-350.0M313.2,-86.3L310.2,-89.3M-195.9,-173.6L-225.9,-173.3M376.2,-226.1L374.4,-350.0M-60.1,-112.9L-90.2,-112.5M310.6,-225.2L308.5,-350.0M-196.6,-222.2L-226.5,-221.7M-61.4,-193.7L-91.4,-193.3M-61.2,-177.5L-91.1,-177.1M-194.8,-109.0L-225.1,-108.7M199.2,-222.1L166.2,-221.6M198.8,-244.2L165.9,-243.7M325.7,-63.6L325.5,-86.3M-224.0,-23.7L-227.2,-277.6M39.1,-62.3L39.2,-24.8M166.6,-202.4L122.2,-201.7M331.6,-63.6L-181.7,-61.4M195.4,-85.7L130.0,-85.5M-29.4,-84.9L-85.2,-84.6M-194.5,-84.1L-224.8,-84.0M19.6,-62.3L19.7,-24.7M167.3,-147.3L123.1,-146.7M-19.3,-62.2L-19.2,-24.5M164.8,-312.5L120.5,-311.9M-97.2,-61.9L-97.0,-24.2M-38.8,-62.0L-38.6,-24.5M-58.2,-62.0L-58.1,-24.4M-155.5,-61.6L-155.4,-24.0M175.9,-63.0L176.0,-25.3M-116.6,-61.7L-116.5,-24.2M-136.1,-61.7L-135.9,-24.0M195.4,-63.0L195.5,-25.4M273.2,-63.3L273.3,-25.8M214.8,-63.1L215.0,-25.6M234.3,-63.1L234.4,-25.6M253.7,-63.3L253.9,-25.8M292.6,-63.4L292.8,-25.9M312.1,-63.4L312.3,-25.9M74.9,-165.7L31.3,-165.1M75.6,-114.8L32.0,-114.2M75.3,-140.3L31.6,-139.6M-195.6,-157.5L-225.8,-157.1M225.9,-356.1L279.7,-356.1M-3.9,-193.4L30.8,-194.0M-60.7,-151.8L-26.0,-152.3M-61.0,-172.7L-26.3,-173.3M117.2,-522.8L176.5,-523.8M285.8,-350.0L279.7,-356.1M-60.4,-130.8L-25.7,-131.3M-3.0,-130.7L31.7,-131.1M-60.1,-109.8L-25.4,-110.4M-2.7,-109.7L32.0,-110.3M22.6,-525.5L22.6,-534.0M-113.5,-158.1L-173.4,-157.1M-114.1,-190.3L-173.9,-189.4M-113.8,-174.1L-173.6,-173.2M-194.1,-62.5L-201.3,-54.9M251.1,-609.4L251.1,-668.7M185.2,-609.4L185.2,-668.7M396.8,-609.2L396.8,-668.7M308.5,-350.0L314.4,-356.1M-181.7,-61.4L-194.9,-47.7M86.4,-609.4L86.4,-668.7M119.4,-609.4L119.4,-668.7M-67.4,-245.4L-67.6,-278.3M-138.0,-245.1L-138.1,-278.1M53.5,-600.4L53.5,-600.4M209.8,-457.9L209.8,-561.4M308.5,-457.8L308.5,-561.4M242.7,-457.9L242.7,-561.4M374.4,-457.8L374.4,-561.4M341.5,-457.8L341.5,-561.4M222.6,-178.3L288.4,-179.4M256.1,-152.5L288.9,-152.9M-14.3,-245.7L-14.5,-278.6M222.0,-222.7L287.8,-223.6M167.8,-119.8L123.6,-119.2M222.3,-200.4L288.1,-201.5M221.5,-244.8L287.4,-245.9M221.2,-266.9L287.0,-268.0M220.9,-289.2L286.7,-290.1M310.2,-244.8L376.1,-245.9M425.1,-148.6L309.3,-148.7M309.8,-266.9L375.6,-268.0M69.3,-531.7L22.2,-530.9M70.2,-464.9L23.6,-464.3M69.7,-498.4L23.0,-497.6M71.1,-406.5L24.4,-405.9M71.6,-377.4L24.9,-376.6M72.1,-348.2L25.4,-347.5M73.0,-289.9L26.3,-289.2M72.5,-319.0L25.8,-318.3M331.7,-26.1L331.3,-148.7M-194.6,-92.8L-225.0,-92.5M282.7,-81.3L231.2,-81.2M-195.1,-125.2L-225.4,-124.8M-195.2,-141.4L-225.6,-141.0M-196.0,-189.8L-226.1,-189.5M-196.3,-206.0L-226.4,-205.7M-60.9,-161.3L-90.8,-160.9M-60.7,-145.2L-90.6,-144.7M200.2,-155.6L167.3,-155.1M200.5,-133.5L167.6,-133.0M199.9,-177.7L166.9,-177.2M199.6,-200.0L166.6,-199.3M198.5,-266.4L165.6,-265.8M198.2,-288.5L165.2,-288.1M197.8,-310.6L164.8,-310.2M167.0,-174.9L122.7,-174.1M166.1,-230.0L121.9,-229.2M165.6,-257.4L121.4,-256.8M165.3,-285.0L120.9,-284.3M118.3,-457.0L177.6,-457.9M118.8,-424.0L178.1,-424.9M117.8,-489.8L177.0,-490.8M314.4,-356.1L368.3,-356.1M219.9,-350.0L225.9,-356.1M374.4,-350.0L368.3,-356.1M-201.3,-54.9L-224.5,-54.9M-187.1,-55.8L-194.1,-62.5M-155.7,-245.1L-155.9,-277.9M-120.4,-245.3L-120.5,-278.1M-102.8,-245.3L-102.8,-278.3M-85.0,-245.3L-85.2,-278.3M-49.7,-245.6L-49.8,-278.4M-32.1,-245.6L-32.2,-278.4M3.2,-245.7L3.1,-278.6M7.3,-638.8L6.8,-668.4M218.5,-126.0L218.5,-126.0M-187.1,-244.9L-189.8,-247.9M-119.6,-79.6L-164.6,-79.5M425.0,-202.9L320.4,-201.4M316.6,-219.3L370.5,-220.0M370.5,-220.0L376.2,-226.1M-199.4,-247.9L-197.0,-241.7M66.6,-582.4L34.2,-582.4M372.8,-591.3L166.9,-591.3M-189.8,-247.9L-199.4,-247.9M90.1,-347.8L91.5,-258.2M103.5,-254.9L102.1,-344.6M101.3,-391.3L98.8,-552.7M86.8,-554.3L89.5,-387.7M418.1,-561.4L418.1,-609.4M372.8,-579.3L119.5,-579.3M66.6,-588.4L34.2,-588.4M222.9,-156.2L255.9,-156.7M423.6,-561.4L175.9,-561.4M104.1,-215.1L106.0,-91.6M94.0,-91.3L92.1,-211.5M175.9,-561.4L176.8,-502.1M20.4,-668.7L423.3,-668.7M-194.3,-76.7L-224.8,-76.3M-61.5,-564.1L-61.5,-564.1M27.1,-278.7L21.8,-560.8M286.6,-447.2L288.4,-447.2M418.1,-438.9L418.1,-457.8M226.0,-391.1L222.8,-387.4M399.0,-377.9L424.5,-377.9M398.5,-408.4L424.2,-408.4M209.8,-403.7L228.8,-388.9M215.3,-399.5L212.0,-395.8M213.6,-389.6L209.2,-384.6M396.5,-355.0L424.5,-355.0M231.6,-438.8L232.7,-372.9M196.0,-426.8L196.6,-384.7M232.7,-373.1L368.9,-373.1M380.9,-385.4L380.3,-427.2M231.6,-438.8L368.3,-438.9M20.4,-668.7L423.3,-668.7M385.1,-255.1L384.5,-254.4L384.3,-253.7L384.3,-252.6L384.7,-251.8L385.1,-251.3L385.6,-251.3L386.2,-251.6L386.4,-251.9L386.7,-252.4L387.1,-254.0L387.5,-254.6L387.6,-254.8L388.2,-255.1L389.0,-255.1L389.5,-254.6L389.8,-253.8L389.8,-252.7L389.6,-251.9L389.0,-251.5M384.2,-257.4L388.7,-257.4L389.5,-257.7L389.6,-258.3L389.6,-258.8M389.2,-260.7L389.3,-260.4L389.6,-260.7L389.3,-260.8M384.7,-270.9L384.2,-270.8L383.9,-270.0L383.9,-269.4L384.2,-268.6L385.0,-268.1L386.4,-267.8L387.6,-268.0L388.7,-268.1L389.2,-268.8L389.5,-269.5L389.5,-269.9L389.2,-270.6L388.5,-271.1L387.8,-271.4L387.6,-271.4L386.8,-271.1L386.2,-270.5L386.1,-269.7L386.1,-269.5L386.4,-268.6L386.8,-268.1L387.6,-268.0M296.5,-253.2L296.1,-252.7L295.8,-251.9L295.8,-250.9L296.1,-250.1L296.7,-249.6L297.2,-249.6L297.6,-249.9L297.9,-250.1L298.3,-250.7L298.7,-252.3L298.9,-252.7L299.2,-253.0L299.7,-253.4L300.4,-253.4L301.1,-252.9L301.4,-252.1L301.4,-251.0L301.1,-250.2L300.6,-249.6M295.8,-255.5L300.1,-255.7L300.9,-256.0L301.2,-256.5L301.2,-257.1M300.6,-258.8L300.9,-258.6L301.2,-258.8L300.9,-259.1M295.5,-269.2L295.5,-266.6L297.8,-266.4L297.6,-266.6L297.3,-267.4L297.3,-268.3L297.5,-269.1L298.1,-269.5L298.9,-269.9L299.3,-269.9L300.1,-269.5L300.6,-269.1L300.9,-268.3L300.9,-267.5L300.7,-266.7L300.4,-266.4L300.0,-266.1M-16.8,-149.2L-17.5,-148.6L-17.6,-147.8L-17.6,-146.7L-17.3,-145.9L-16.8,-145.5L-16.2,-145.5L-15.7,-145.8L-15.4,-146.1L-15.3,-146.6L-14.8,-148.1L-14.5,-148.7L-14.2,-148.9L-13.7,-149.2L-12.9,-149.2L-12.5,-148.7L-12.2,-148.0L-12.2,-146.9L-12.3,-146.1L-12.8,-145.6M-17.8,-151.5L-13.3,-151.5L-12.5,-151.8L-12.2,-152.5L-12.2,-152.9M-12.8,-154.8L-12.5,-154.5L-12.3,-154.8L-12.5,-155.0M-17.9,-163.4L-17.8,-162.6L-17.1,-162.3L-16.7,-162.3L-16.2,-162.6L-15.9,-163.1L-15.6,-164.1L-15.4,-164.9L-15.0,-165.5L-14.3,-165.7L-13.6,-165.7L-13.1,-165.5L-12.8,-165.2L-12.5,-164.5L-12.5,-163.4L-12.8,-162.6L-12.9,-162.4L-13.6,-162.1L-14.3,-162.1L-14.8,-162.3L-15.4,-162.9L-15.6,-163.7L-15.9,-164.6L-16.2,-165.2L-16.7,-165.4L-17.3,-165.4L-17.8,-165.1L-18.1,-164.3L-17.9,-163.4M-48.9,-74.9L-49.5,-75.4L-50.3,-75.7L-51.2,-75.7L-52.0,-75.4L-52.6,-74.9L-52.6,-74.5L-52.3,-73.9L-52.0,-73.7L-51.6,-73.4L-50.0,-72.8L-49.5,-72.6L-49.2,-72.3L-48.9,-71.8L-48.9,-71.1L-49.5,-70.4L-50.3,-70.3L-51.2,-70.3L-52.0,-70.4L-52.6,-71.1M-46.6,-75.7L-46.6,-71.2L-46.3,-70.4L-45.8,-70.3L-45.3,-70.3M-43.5,-70.7L-43.6,-70.4L-43.5,-70.3L-43.1,-70.4M-36.1,-74.6L-35.5,-74.9L-34.7,-75.7L-34.7,-70.3M-31.9,-74.6L-31.3,-74.9L-30.5,-75.7L-30.5,-70.3M182.7,-587.3L182.3,-587.7L181.5,-588.1L180.4,-588.1L179.6,-587.7L179.2,-587.3L179.2,-586.7L179.3,-586.2L179.6,-585.9L180.1,-585.7L181.7,-585.1L182.3,-584.9L182.4,-584.6L182.7,-584.0L182.7,-583.2L182.3,-582.8L181.5,-582.4L180.4,-582.4L179.6,-582.8L179.2,-583.2M185.1,-588.1L185.1,-583.5L185.4,-582.8L185.9,-582.4L186.5,-582.4M188.3,-583.1L188.0,-582.8L188.3,-582.4L188.5,-582.8M195.7,-587.0L196.1,-587.3L196.9,-588.1L196.9,-582.4M-72.6,-235.9L-73.0,-236.4L-73.8,-236.7L-74.9,-236.7L-75.7,-236.4L-76.3,-235.9L-76.3,-235.4L-76.0,-234.8L-75.7,-234.7L-75.2,-234.4L-73.7,-233.7L-73.0,-233.6L-72.9,-233.3L-72.6,-232.8L-72.6,-232.0L-73.0,-231.4L-73.8,-231.2L-74.9,-231.2L-75.7,-231.4L-76.3,-232.0M-70.2,-236.7L-70.2,-232.2L-69.9,-231.4L-69.5,-231.2L-68.8,-231.2M-67.1,-231.7L-67.3,-231.4L-67.1,-231.2L-66.8,-231.4M-59.6,-236.7L-56.1,-236.7L-58.7,-231.2M208.4,-247.1L208.0,-246.7L207.6,-245.9L207.8,-244.8L208.0,-244.0L208.6,-243.5L209.1,-243.5L209.5,-243.7L209.8,-244.0L210.1,-244.6L210.6,-246.2L210.8,-246.7L211.1,-247.0L211.5,-247.3L212.3,-247.3L212.9,-246.8L213.3,-246.0L213.3,-244.9L212.9,-244.2L212.5,-243.5M207.6,-249.5L212.0,-249.6L212.8,-249.9L213.1,-250.4L213.1,-251.0M212.5,-252.7L212.8,-252.6L213.1,-252.7L212.8,-253.0M212.8,-262.7L207.3,-262.7L211.1,-260.0L210.9,-264.1M-104.3,-159.5L-104.9,-158.9L-105.1,-158.1L-105.1,-157.0L-104.8,-156.2L-104.3,-155.7L-103.7,-155.7L-103.2,-156.1L-102.9,-156.4L-102.8,-156.8L-102.3,-158.4L-102.0,-159.0L-101.7,-159.2L-101.2,-159.5L-100.4,-159.5L-100.0,-159.0L-99.7,-158.2L-99.7,-157.1L-99.8,-156.4L-100.3,-155.9M-105.3,-161.8L-100.7,-161.8L-100.0,-162.1L-99.7,-162.6L-99.7,-163.2M-100.3,-165.1L-100.0,-164.8L-99.8,-165.1L-100.0,-165.2M-103.7,-175.7L-102.9,-175.5L-102.3,-174.9L-102.1,-174.1L-102.1,-174.0L-102.3,-173.2L-102.8,-172.6L-103.5,-172.2L-103.9,-172.2L-104.6,-172.6L-105.3,-173.0L-105.4,-173.8L-105.6,-174.1L-105.3,-174.9L-104.8,-175.4L-103.7,-175.7L-102.5,-175.7L-101.1,-175.5L-100.3,-175.0L-100.0,-174.3L-100.0,-173.6L-100.3,-172.9L-100.7,-172.6M-186.1,-150.8L-186.5,-150.1L-186.8,-149.4L-186.8,-148.3L-186.5,-147.5L-186.1,-147.0L-185.4,-147.0L-185.0,-147.3L-184.7,-147.6L-184.5,-148.1L-183.9,-149.7L-183.7,-150.3L-183.4,-150.4L-182.9,-150.8L-182.2,-150.8L-181.5,-150.3L-181.4,-149.5L-181.2,-148.4L-181.5,-147.6L-182.0,-147.2M-187.0,-153.1L-182.5,-153.1L-181.7,-153.4L-181.4,-154.0L-181.4,-154.5M-182.0,-156.4L-181.7,-156.1L-181.5,-156.4L-181.7,-156.5M-186.1,-163.5L-186.4,-164.1L-187.1,-164.9L-181.7,-164.9M-187.3,-169.3L-187.0,-168.5L-186.2,-168.0L-185.0,-167.7L-184.2,-167.9L-182.8,-168.0L-182.0,-168.7L-181.9,-169.4L-181.9,-169.9L-182.0,-170.7L-182.9,-171.3L-184.2,-171.5L-185.0,-171.5L-186.4,-171.2L-187.0,-170.7L-187.3,-169.9L-187.3,-169.3M94.3,-320.3L93.9,-319.7L93.7,-318.9L93.7,-318.0L93.9,-317.2L94.5,-316.6L94.9,-316.6L95.6,-316.9L95.7,-317.2L96.0,-317.6L96.5,-319.4L96.8,-319.8L97.0,-320.1L97.6,-320.3L98.4,-320.4L98.8,-319.8L99.1,-319.0L99.1,-318.0L99.0,-317.2L98.4,-316.7M93.5,-322.6L98.1,-322.8L98.8,-322.9L99.0,-323.6L99.0,-324.0M98.5,-325.9L98.7,-325.6L99.0,-325.9L98.7,-326.2M94.6,-333.4L94.3,-333.4L93.9,-333.7L93.5,-334.0L93.2,-334.5L93.2,-335.5L93.5,-336.0L93.7,-336.3L94.3,-336.5L94.8,-336.6L95.3,-336.3L96.2,-335.9L98.8,-333.2L98.7,-336.9M96.5,-171.9L95.9,-171.3L95.7,-170.5L95.7,-169.4L96.0,-168.7L96.5,-168.2L97.1,-168.2L97.6,-168.5L97.9,-168.8L98.1,-169.3L98.5,-170.8L98.8,-171.5L99.1,-171.6L99.6,-171.9L100.4,-171.9L100.9,-171.5L101.2,-170.7L101.2,-169.6L101.0,-168.8L100.5,-168.4M95.6,-174.3L100.1,-174.3L100.9,-174.6L101.2,-175.2L101.2,-175.7M100.5,-177.5L100.9,-177.2L101.0,-177.5L100.7,-177.7M96.7,-185.0L96.3,-185.0L95.9,-185.3L95.6,-185.5L95.4,-186.1L95.3,-187.0L95.6,-187.7L95.9,-188.0L96.3,-188.1L96.8,-188.1L97.4,-188.0L98.2,-187.5L100.9,-184.9L100.9,-188.6M92.1,-451.1L91.7,-450.6L91.5,-449.8L91.5,-448.7L91.8,-447.9L92.3,-447.5L92.8,-447.5L93.4,-447.6L93.5,-447.9L93.9,-448.6L94.3,-450.1L94.6,-450.6L94.8,-450.9L95.4,-451.2L96.2,-451.2L96.7,-450.7L97.0,-449.8L97.0,-448.9L96.8,-448.1L96.2,-447.5M91.4,-453.4L95.9,-453.5L96.7,-453.9L96.8,-454.3L96.8,-455.0M96.3,-456.7L96.5,-456.5L96.8,-456.7L96.5,-457.0M92.4,-464.3L92.1,-464.3L91.7,-464.4L91.4,-464.8L91.0,-465.2L91.0,-466.3L91.4,-466.8L91.5,-467.1L92.1,-467.4L92.6,-467.4L93.1,-467.1L94.0,-466.6L96.7,-464.1L96.5,-467.7M192.2,-75.7L191.6,-76.2L190.8,-76.5L189.9,-76.5L189.1,-76.2L188.5,-75.7L188.5,-75.1L188.8,-74.6L189.1,-74.3L189.6,-74.2L191.1,-73.5L191.6,-73.4L191.9,-73.1L192.2,-72.6L192.2,-71.8L191.6,-71.2L190.8,-70.9L189.9,-70.9L189.1,-71.2L188.5,-71.8M194.6,-76.5L194.6,-72.0L194.9,-71.2L195.4,-70.9L195.8,-70.9M197.7,-71.5L197.5,-71.2L197.7,-70.9L198.0,-71.2M205.0,-75.4L205.6,-75.7L206.4,-76.5L206.4,-70.9M209.2,-75.4L209.8,-75.7L210.6,-76.5L210.6,-70.9M68.9,-549.7L57.0,-561.4M7.3,-638.9L37.3,-609.4M195.4,-85.7L201.3,-91.6L197.2,-348.5L191.1,-354.4M172.8,-381.3L178.7,-387.4L175.9,-561.4M-226.7,-247.7L-227.2,-277.6L-189.9,-277.8L-189.8,-247.9L-226.7,-247.7M-224.5,-54.9L-201.3,-54.9L-194.1,-62.5L-187.1,-55.8L-194.9,-47.7L-194.6,-23.9L-224.0,-23.7L-224.5,-54.9M289.4,-119.6L294.2,-114.8L294.5,-93.5M282.7,-81.5L291.1,-85.1L294.5,-93.6M219.3,-93.1L231.3,-81.3M219.2,-92.8L218.9,-114.0L223.5,-118.5L289.4,-119.6M-227.2,-277.6L26.4,-278.7L26.9,-245.9M-176.4,-91.3L-164.4,-79.6M-176.6,-91.3L-176.9,-114.3L-172.8,-118.7L-112.9,-119.6L-108.1,-114.8L-107.7,-91.9M-119.6,-79.8L-111.2,-83.3L-107.8,-91.9M320.6,-201.4L312.2,-197.7L308.8,-189.3M308.7,-189.2L309.3,-148.7L425.1,-148.6L425.0,-202.9M0.6,-605.4L34.3,-588.4M66.7,-582.4L69.7,-585.5L66.7,-588.5M385.8,-581.2L389.2,-585.5L385.8,-589.8M385.8,-589.8L372.9,-591.5M91.9,-348.9L90.7,-348.9L90.1,-347.9M91.5,-258.2L92.6,-257.1M101.7,-254.0L102.9,-254.0L103.5,-255.0M102.1,-344.7L101.1,-345.8M100.3,-390.2L101.3,-391.4M98.8,-552.8L98.5,-553.6L97.6,-554.0M88.6,-555.5L97.7,-554.0M88.6,-555.4L87.5,-555.3L87.0,-554.3M89.5,-387.8L90.1,-386.7L91.3,-386.8M118.5,-580.4L119.6,-579.5M-4.2,-601.9L34.3,-582.4M92.0,-348.9L101.2,-345.8M100.5,-390.1L91.4,-386.7M101.8,-253.8L92.6,-257.0M93.3,-212.6L102.4,-216.0M107.7,-368.0L98.8,-377.0L89.8,-368.0L98.8,-359.1L107.7,-368.0M103.8,-234.7L94.9,-243.7L85.9,-234.7L94.9,-225.8L103.8,-234.7M104.4,-577.7L92.5,-589.6L80.6,-577.7L92.5,-565.8L104.4,-577.7M0.6,-605.5L-3.6,-606.1L-4.3,-601.9M372.9,-579.5L385.8,-581.1M176.8,-502.1L209.8,-502.1L209.8,-561.4M104.1,-215.2L103.5,-216.2L102.3,-216.1M94.2,-91.4L100.2,-85.5L106.1,-91.6M93.3,-212.7L92.3,-211.5M166.9,-591.3L141.3,-590.9L116.0,-589.8M116.0,-589.8L115.0,-589.1L115.1,-588.0M118.3,-580.4L114.9,-588.0M285.0,-448.3L284.4,-448.7L283.6,-449.0L282.5,-449.0L281.8,-448.7L281.3,-448.3L281.3,-447.8L281.6,-447.2L281.8,-447.0L282.4,-446.7L283.9,-446.2L284.4,-445.9L284.7,-445.6L285.0,-445.1L285.0,-444.4L284.4,-443.7L283.6,-443.6L282.5,-443.6L281.8,-443.7L281.3,-444.4M287.4,-449.0L287.4,-444.5L287.5,-443.7L288.1,-443.6L288.6,-443.6M290.5,-444.1L290.2,-443.7L290.5,-443.6L290.8,-443.7M298.4,-449.0L301.2,-449.0L299.7,-447.0L300.4,-447.0L300.9,-446.7L301.2,-446.4L301.5,-445.6L301.5,-445.1L301.2,-444.4L300.7,-443.7L300.0,-443.6L299.2,-443.6L298.4,-443.7L298.1,-444.1L297.8,-444.5M398.0,-434.7L402.2,-438.9L424.2,-438.9M217.4,-377.6L217.6,-376.6L218.5,-376.7M199.1,-390.3L199.1,-390.7L199.4,-390.5L199.1,-390.3L199.1,-390.3M217.6,-377.9L218.7,-377.0L218.5,-376.8L218.7,-376.6L218.5,-376.5L217.1,-377.6L217.3,-377.7L217.5,-377.7L217.6,-377.9M199.2,-391.6L199.4,-390.6L200.3,-390.8M217.3,-376.3L217.3,-376.6L217.6,-376.5L217.3,-376.3L217.3,-376.3M217.8,-391.4L221.0,-395.2L228.8,-388.9L223.1,-382.1L218.5,-377.1M209.4,-392.9L208.8,-387.4M208.9,-385.3L208.6,-387.4M208.9,-385.3L208.6,-384.5M208.6,-384.5L208.4,-384.1L208.8,-383.8L209.2,-384.0M209.2,-384.0L209.9,-384.4M212.3,-384.4L209.9,-384.4M212.3,-384.4L217.9,-386.3M209.7,-384.7L209.3,-385.1L208.9,-384.7L209.3,-384.3L209.7,-384.7M211.4,-391.5L208.9,-386.0M208.9,-386.0L209.5,-384.9L210.7,-384.6M210.7,-384.5L215.8,-387.8M228.2,-389.6L222.3,-382.7L217.8,-377.7M199.4,-391.9L200.5,-391.0L200.3,-390.8L200.5,-390.8L200.3,-390.7L198.9,-391.7L199.1,-391.9L199.2,-391.7L199.4,-391.9M204.8,-396.4L200.3,-391.1L210.6,-403.1M223.1,-382.1L204.1,-397.0L199.6,-391.7L209.8,-403.7L217.8,-397.7L214.7,-393.9L217.8,-391.4M214.0,-390.3L217.8,-391.7M214.8,-394.0L214.1,-390.1M223.5,-393.1L220.4,-389.6L222.9,-387.5M220.4,-389.6L220.7,-387.3L223.0,-387.5M212.8,-401.6L209.5,-398.0L212.2,-395.9M209.7,-398.0L210.0,-395.7L212.3,-396.0M208.1,-438.9L199.6,-435.4L196.1,-426.8M196.8,-384.9L208.6,-373.2M208.6,-373.1L232.7,-372.9L231.6,-438.8L208.0,-438.9M369.0,-373.1L381.1,-385.5M380.3,-427.4L376.8,-435.6L368.4,-438.9M398.0,-434.7L399.0,-377.9L396.5,-355.0","ghost":"M-242.6,-665.0L-22.6,-668.4M-194.9,-616.2L-167.8,-616.7M-194.6,-598.3L-167.5,-598.6M-7.3,-324.5L25.7,-325.1M-8.3,-380.2L24.6,-380.7M-9.1,-436.0L23.5,-436.4M-9.7,-473.0L22.9,-473.5M-10.0,-491.5L22.4,-492.0M-115.5,-527.8L-115.2,-509.4M-115.7,-539.9L-115.7,-538.2M-112.0,-527.8L-111.6,-509.6M-114.0,-541.8L-112.1,-541.8M-113.8,-538.2L-115.7,-538.2M-114.0,-541.8L-115.7,-541.8M-126.1,-541.7L-144.5,-541.4M-27.9,-693.6L-12.8,-693.8M-237.0,-303.0L-208.0,-303.5M-190.1,-303.8L-122.2,-304.9M-98.3,-305.2L-25.1,-306.3M-7.0,-306.6L26.0,-307.1M-237.3,-320.9L-208.3,-321.4M-190.4,-321.7L-122.5,-322.8M-163.5,-346.1L-122.8,-346.8M-190.4,-321.7L-163.2,-322.2M26.4,-278.7L21.2,-560.8M-236.6,-277.6L-237.0,-303.0M-239.1,-481.1L-210.8,-481.6M-236.6,-277.6L-237.0,-303.0M-239.5,-499.0L-211.1,-499.5M-207.7,-277.8L-208.0,-303.5M-208.3,-321.4L-211.4,-527.2M-211.7,-543.7L-213.6,-665.4M-241.2,-615.3L-212.8,-615.8M-189.6,-277.9L-190.1,-303.8M-240.7,-579.3L-212.4,-579.8M-190.4,-321.7L-193.5,-527.7M-193.8,-544.3L-195.6,-651.9M-166.6,-544.8L-168.3,-652.3M-137.3,-587.9L-138.4,-652.8M-107.6,-593.5L-108.5,-653.3M-77.4,-582.4L-78.5,-653.7M-121.8,-278.1L-122.2,-304.9M-163.2,-322.2L-166.4,-528.1M-192.1,-437.8L-165.0,-438.3M-97.8,-278.3L-98.3,-305.2M-122.5,-322.8L-125.0,-487.8M-191.7,-401.9L-164.4,-402.3M-98.6,-323.1L-101.1,-488.1M-57.8,-323.7L-61.5,-564.1M-24.6,-278.6L-25.1,-306.3M-190.7,-348.0L-163.6,-348.5M-25.2,-324.3L-29.0,-561.6M-163.9,-370.0L-123.2,-370.7M-6.6,-278.7L-7.0,-306.6M-7.3,-324.5L-10.9,-557.1M-164.7,-417.9L-123.9,-418.5M-193.5,-527.7L-166.4,-528.1M-57.8,-323.7L-25.2,-324.3M-193.1,-491.7L-165.8,-492.2M-61.0,-533.3L-28.5,-533.7M-98.9,-347.1L-58.2,-347.7M-99.3,-371.0L-58.6,-371.7M-100.0,-419.0L-59.3,-419.6M-61.2,-538.9L-61.2,-538.9M-104.5,-514.4L-105.3,-514.4M-109.5,-514.3L-110.1,-514.3M-97.2,-516.9L-97.8,-516.9M-102.1,-516.9L-102.8,-516.9M-107.1,-516.8L-107.7,-516.8M-94.8,-519.6L-95.5,-519.4M-99.7,-519.4L-100.3,-519.4M-104.6,-519.4L-105.3,-519.2M-109.6,-519.2L-110.2,-519.2M-92.3,-522.0L-93.0,-522.0M-97.3,-521.9L-97.9,-521.9M-102.1,-521.9L-102.9,-521.9M-107.1,-521.7L-107.7,-521.7M-89.8,-524.5L-90.6,-524.5M-94.8,-524.4L-95.5,-524.4M-99.8,-524.4L-100.4,-524.4M-104.6,-524.2L-105.4,-524.2M-109.6,-524.2L-110.2,-524.2M-92.3,-526.9L-93.1,-526.9M-97.3,-526.9L-97.9,-526.9M-102.3,-526.7L-102.9,-526.7M-107.3,-526.7L-107.9,-526.7M-90.0,-529.4L-90.6,-529.4M-95.0,-529.4L-95.6,-529.4M-99.8,-529.2L-100.4,-529.2M-104.8,-529.2L-105.4,-529.2M-87.5,-532.0L-88.1,-531.9M-92.5,-531.9L-93.1,-531.9M-97.5,-531.9L-98.1,-531.9M-102.3,-531.7L-103.1,-531.7M-85.6,-534.5L-85.8,-534.5M-90.0,-534.3L-90.6,-534.3M-95.0,-534.3L-95.6,-534.3M-100.0,-534.2L-100.6,-534.2M-87.7,-536.8L-88.3,-536.8M-92.5,-536.8L-93.3,-536.8M-97.5,-536.7L-98.1,-536.7M-107.3,-512.1L-107.4,-512.4M-109.5,-514.3L-109.9,-514.7M-104.5,-514.4L-104.9,-514.9M-107.1,-516.8L-107.6,-517.2M-109.6,-519.2L-110.1,-519.7M-100.0,-514.9L-100.1,-514.9M-102.1,-516.9L-102.6,-517.4M-104.6,-519.4L-105.1,-519.7M-107.1,-521.7L-107.6,-522.2M-109.6,-524.2L-110.1,-524.7M-97.2,-516.9L-97.6,-517.4M-99.7,-519.4L-100.1,-519.9M-102.1,-521.9L-102.6,-522.4M-104.6,-524.2L-105.1,-524.7M-107.3,-526.7L-107.7,-527.2M-94.8,-519.6L-95.3,-519.9M-97.3,-521.9L-97.8,-522.4M-99.8,-524.4L-100.3,-524.8M-102.3,-526.7L-102.8,-527.2M-104.8,-529.2L-105.3,-529.7M-92.3,-522.0L-92.8,-522.5M-94.8,-524.4L-95.3,-524.8M-97.3,-526.9L-97.8,-527.3M-99.8,-529.2L-100.3,-529.7M-102.3,-531.7L-102.8,-532.2M-89.8,-524.5L-90.3,-525.0M-92.3,-526.9L-92.8,-527.3M-95.0,-529.4L-95.5,-529.8M-97.5,-531.9L-97.9,-532.2M-100.0,-534.2L-100.4,-534.7M-90.0,-529.4L-90.5,-529.8M-92.5,-531.9L-93.0,-532.3M-95.0,-534.3L-95.5,-534.8M-97.5,-536.7L-97.9,-537.1M-87.5,-532.0L-88.0,-532.3M-90.0,-534.3L-90.5,-534.8M-92.5,-536.8L-93.0,-537.3M-87.7,-536.8L-88.1,-537.3M-89.8,-524.5L-90.3,-524.1M-92.3,-522.0L-92.8,-521.6M-94.8,-519.6L-95.1,-518.9M-97.2,-516.9L-97.6,-516.4M-87.5,-532.0L-88.0,-531.5M-90.0,-529.4L-90.5,-528.9M-92.3,-526.9L-92.8,-526.4M-94.8,-524.4L-95.3,-523.9M-97.3,-521.9L-97.8,-521.4M-99.7,-519.4L-100.1,-518.9M-102.1,-516.9L-102.6,-516.4M-104.5,-514.4L-104.9,-514.0M-87.7,-536.8L-88.1,-536.4M-90.0,-534.3L-90.5,-533.9M-92.5,-531.9L-93.0,-531.4M-95.0,-529.4L-95.3,-528.9M-97.3,-526.9L-97.8,-526.4M-99.8,-524.4L-100.3,-523.9M-102.1,-521.9L-102.6,-521.4M-104.6,-519.4L-105.1,-518.9M-107.1,-516.8L-107.4,-516.3M-109.5,-514.3L-109.9,-513.8M-92.5,-536.8L-93.0,-536.4M-95.0,-534.3L-95.5,-533.9M-97.5,-531.9L-97.9,-531.4M-99.8,-529.2L-100.3,-528.7M-102.3,-526.7L-102.8,-526.2M-104.6,-524.2L-105.1,-523.8M-107.1,-521.7L-107.6,-521.3M-109.6,-519.2L-110.1,-518.8M-97.5,-536.7L-97.9,-536.2M-100.0,-534.2L-100.4,-533.7M-102.3,-531.7L-102.8,-531.2M-104.8,-529.2L-105.3,-528.7M-107.3,-526.7L-107.6,-526.2M-109.6,-524.2L-110.1,-523.8M-85.5,-544.3L-86.0,-544.3M-90.2,-544.3L-90.8,-544.3M-95.1,-544.2L-95.8,-544.2M-100.1,-544.2L-100.7,-544.2M-87.8,-546.8L-88.4,-546.8M-92.6,-546.6L-93.4,-546.6M-97.6,-546.6L-98.3,-546.6M-102.6,-546.5L-103.2,-546.5M-90.3,-549.1L-90.9,-549.1M-95.1,-549.1L-95.9,-549.1M-100.1,-549.0L-100.7,-549.0M-105.1,-549.0L-105.3,-549.0M-87.8,-551.6L-88.4,-551.6M-92.8,-551.6L-93.4,-551.6M-97.8,-551.5L-98.4,-551.5M-102.6,-551.5L-103.4,-551.5M-107.6,-551.3L-108.2,-551.3M-90.3,-554.1L-90.9,-554.1M-95.3,-554.1L-95.9,-554.0M-100.3,-554.0L-100.9,-554.0M-105.1,-554.0L-105.9,-554.0M-110.1,-553.8L-110.7,-553.8M-92.8,-556.6L-93.6,-556.6M-97.8,-556.5L-98.4,-556.5M-102.8,-556.5L-103.4,-556.5M-107.7,-556.3L-108.4,-556.3M-95.3,-558.9L-96.1,-558.9M-100.3,-558.9L-100.9,-558.9M-105.3,-558.8L-105.9,-558.8M-110.2,-558.8L-110.9,-558.8M-97.9,-561.4L-98.6,-561.4M-102.8,-561.3L-103.5,-561.3M-107.7,-561.3L-108.4,-561.3M-100.4,-563.9L-101.1,-563.8M-105.3,-563.8L-106.0,-563.8M-110.2,-563.8L-110.9,-563.6M-102.9,-566.3L-103.5,-566.3M-107.9,-566.3L-108.5,-566.3M-110.9,-568.6L-111.0,-568.6M-97.9,-542.1L-98.1,-542.1M-100.1,-544.2L-100.6,-544.6M-102.6,-546.5L-103.1,-547.0M-105.1,-549.0L-105.6,-549.4M-107.6,-551.3L-108.1,-551.8M-110.1,-553.8L-110.6,-554.3M-93.1,-542.1L-93.1,-542.1M-95.1,-544.2L-95.6,-544.6M-97.6,-546.6L-98.1,-547.1M-100.1,-549.0L-100.6,-549.4M-102.6,-551.5L-103.1,-551.9M-105.1,-554.0L-105.6,-554.4M-107.7,-556.3L-108.2,-556.8M-110.2,-558.8L-110.7,-559.3M-88.1,-542.3L-88.1,-542.3M-90.2,-544.3L-90.6,-544.8M-92.6,-546.6L-93.1,-547.1M-95.1,-549.1L-95.8,-549.6M-97.8,-551.5L-98.3,-551.9M-100.3,-554.0L-100.7,-554.4M-102.8,-556.5L-103.2,-556.9M-105.3,-558.8L-105.7,-559.3M-107.7,-561.3L-108.2,-561.7M-110.2,-563.8L-110.7,-564.1M-85.5,-544.6L-85.8,-544.8M-87.8,-546.8L-88.3,-547.3M-90.3,-549.1L-90.8,-549.6M-92.8,-551.6L-93.3,-552.1M-95.3,-554.1L-95.8,-554.4M-97.8,-556.5L-98.3,-556.9M-100.3,-558.9L-100.7,-559.4M-102.8,-561.3L-103.2,-561.7M-105.3,-563.8L-105.7,-564.2M-107.9,-566.3L-108.4,-566.7M-87.8,-551.6L-88.3,-552.1M-90.3,-554.1L-90.8,-554.6M-92.8,-556.6L-93.3,-557.1M-95.3,-558.9L-95.8,-559.4M-97.9,-561.4L-98.4,-561.9M-100.4,-563.9L-100.9,-564.2M-102.9,-566.3L-103.4,-566.7M-85.5,-544.2L-85.6,-543.8M-87.8,-546.8L-88.3,-546.3M-90.2,-544.3L-90.6,-543.8M-87.8,-551.6L-88.3,-551.2M-90.3,-549.1L-90.8,-548.7M-92.6,-546.6L-93.1,-546.2M-95.1,-544.2L-95.6,-543.7M-90.3,-554.1L-90.8,-553.6M-92.8,-551.6L-93.3,-551.2M-95.1,-549.1L-95.6,-548.7M-97.6,-546.6L-98.1,-546.2M-100.1,-544.2L-100.6,-543.7M-92.8,-556.6L-93.3,-556.1M-95.3,-554.1L-95.8,-553.6M-97.8,-551.5L-98.3,-551.0M-100.1,-549.0L-100.6,-548.5M-102.6,-546.5L-103.1,-546.0M-95.3,-558.9L-95.8,-558.5M-97.8,-556.5L-98.3,-556.0M-100.3,-554.0L-100.7,-553.5M-102.6,-551.5L-103.1,-551.0M-105.1,-549.0L-105.1,-548.8M-97.9,-561.4L-98.4,-561.0M-100.3,-558.9L-100.7,-558.5M-102.8,-556.5L-103.2,-556.0M-105.1,-554.0L-105.6,-553.5M-107.6,-551.3L-108.1,-551.0M-100.4,-563.9L-100.9,-563.3M-102.8,-561.3L-103.2,-560.8M-105.3,-558.8L-105.7,-558.3M-107.7,-556.3L-108.1,-555.8M-110.1,-553.8L-110.6,-553.3M-102.9,-566.3L-103.4,-565.8M-105.3,-563.8L-105.7,-563.3M-107.7,-561.3L-108.2,-560.8M-110.2,-558.8L-110.7,-558.3M-107.9,-566.3L-108.2,-565.8M-110.2,-563.8L-110.7,-563.1M-110.4,-568.6L-110.9,-568.1M-100.7,-466.8L-60.1,-467.4M-129.7,-543.7L-130.3,-543.7M-134.7,-543.5L-135.3,-543.5M-139.5,-543.5L-140.3,-543.5M-127.2,-546.2L-128.0,-546.2M-132.2,-546.0L-132.8,-546.0M-137.2,-546.0L-137.8,-546.0M-124.9,-548.7L-125.5,-548.7M-129.9,-548.5L-130.5,-548.5M-134.7,-548.5L-135.3,-548.5M-139.7,-548.4L-140.3,-548.4M-122.4,-551.2L-123.0,-551.2M-127.4,-551.0L-128.0,-551.0M-132.3,-551.0L-133.0,-551.0M-137.2,-551.0L-138.0,-550.8M-120.0,-553.6L-120.7,-553.6M-124.9,-553.6L-125.5,-553.6M-129.9,-553.5L-130.5,-553.5M-134.8,-553.5L-135.5,-553.5M-117.6,-556.1L-118.2,-556.1M-122.5,-556.1L-123.2,-556.1M-127.4,-556.0L-128.1,-556.0M-132.3,-556.0L-133.0,-556.0M-137.3,-555.8L-138.0,-555.8M-120.0,-558.6L-120.7,-558.6M-125.0,-558.5L-125.7,-558.5M-130.0,-558.5L-130.6,-558.5M-134.8,-558.3L-135.5,-558.3M-117.6,-561.1L-118.3,-561.1M-122.5,-561.0L-123.2,-561.0M-127.5,-561.0L-128.1,-561.0M-132.5,-560.8L-133.1,-560.8M-120.2,-563.6L-120.8,-563.5M-125.0,-563.5L-125.7,-563.5M-130.0,-563.5L-130.6,-563.3M-117.7,-566.1L-118.3,-566.1M-122.7,-565.9L-123.3,-565.9M-142.5,-541.4L-142.5,-541.4M-137.5,-541.5L-137.5,-541.5M-139.5,-543.5L-140.0,-544.0M-132.5,-541.5L-132.7,-541.5M-134.7,-543.5L-135.1,-544.0M-137.2,-546.0L-137.6,-546.5M-139.7,-548.4L-140.1,-548.8M-127.7,-541.7L-127.7,-541.7M-129.7,-543.7L-130.2,-544.2M-132.2,-546.0L-132.7,-546.5M-134.7,-548.5L-135.1,-549.0M-137.2,-551.0L-137.6,-551.3M-127.2,-546.2L-127.7,-546.6M-129.9,-548.5L-130.3,-549.0M-132.3,-551.0L-132.8,-551.5M-134.8,-553.5L-135.3,-554.0M-137.3,-555.8L-137.6,-556.1M-124.9,-548.7L-125.3,-549.1M-127.4,-551.0L-127.8,-551.5M-129.9,-553.5L-130.3,-554.0M-132.3,-556.0L-132.8,-556.5M-134.8,-558.3L-135.3,-558.8M-122.4,-551.2L-122.8,-551.6M-124.9,-553.6L-125.3,-554.1M-127.4,-556.0L-127.8,-556.5M-130.0,-558.5L-130.5,-558.9M-132.5,-560.8L-133.0,-561.3M-120.0,-553.6L-120.5,-554.1M-122.5,-556.1L-123.0,-556.6M-125.0,-558.5L-125.5,-558.9M-127.5,-561.0L-128.0,-561.4M-130.0,-563.5L-130.3,-563.6M-117.6,-556.1L-118.0,-556.6M-120.0,-558.6L-120.5,-559.1M-122.5,-561.0L-123.0,-561.4M-125.0,-563.5L-125.5,-563.9M-117.6,-561.1L-118.0,-561.6M-120.2,-563.6L-120.7,-563.9M-122.7,-565.9L-123.2,-566.4M-117.7,-566.1L-118.2,-566.6M-117.6,-556.1L-118.0,-555.7M-120.0,-553.6L-120.4,-553.2M-122.4,-551.2L-122.8,-550.7M-124.9,-548.7L-125.3,-548.2M-127.2,-546.2L-127.7,-545.7M-129.7,-543.7L-130.2,-543.2M-117.6,-561.1L-118.0,-560.7M-120.0,-558.6L-120.5,-558.2M-122.5,-556.1L-123.0,-555.7M-124.9,-553.6L-125.3,-553.2M-127.4,-551.0L-127.8,-550.5M-129.9,-548.5L-130.2,-548.0M-132.2,-546.0L-132.7,-545.6M-134.7,-543.5L-135.1,-543.1M-117.7,-566.1L-118.2,-565.6M-120.2,-563.6L-120.5,-563.1M-122.5,-561.0L-123.0,-560.5M-125.0,-558.5L-125.5,-558.0M-127.4,-556.0L-127.8,-555.5M-129.9,-553.5L-130.3,-553.0M-132.3,-551.0L-132.8,-550.5M-134.7,-548.5L-135.1,-548.0M-137.2,-546.0L-137.6,-545.6M-139.5,-543.5L-140.0,-543.1M-122.7,-565.9L-123.2,-565.5M-125.0,-563.5L-125.5,-563.0M-127.5,-561.0L-128.0,-560.5M-130.0,-558.5L-130.3,-558.0M-132.3,-556.0L-132.8,-555.5M-134.8,-553.5L-135.3,-553.0M-137.2,-551.0L-137.6,-550.4M-139.7,-548.4L-140.1,-547.9M-130.0,-563.5L-130.5,-563.0M-132.5,-560.8L-133.0,-560.3M-134.8,-558.3L-135.3,-557.9M-137.3,-555.8L-137.8,-555.4M-116.9,-511.8L-117.6,-511.8M-119.4,-514.1L-120.0,-514.1M-124.3,-514.1L-125.0,-514.1M-116.9,-516.6L-117.6,-516.6M-121.9,-516.6L-122.5,-516.6M-126.7,-516.4L-127.5,-516.4M-119.4,-519.1L-120.0,-519.1M-124.4,-519.1L-125.0,-518.9M-129.4,-518.9L-130.0,-518.9M-117.1,-521.6L-117.7,-521.6M-121.9,-521.6L-122.5,-521.6M-126.9,-521.4L-127.5,-521.4M-131.9,-521.4L-132.5,-521.4M-119.6,-524.1L-120.2,-524.1M-124.4,-523.9L-125.2,-523.9M-129.4,-523.9L-130.0,-523.9M-134.4,-523.8L-135.0,-523.8M-117.1,-526.6L-117.7,-526.6M-122.1,-526.4L-122.7,-526.4M-126.9,-526.4L-127.7,-526.4M-131.9,-526.2L-132.5,-526.2M-136.9,-526.2L-137.5,-526.2M-119.6,-528.9L-120.2,-528.9M-124.6,-528.9L-125.2,-528.9M-129.5,-528.7L-130.2,-528.7M-134.4,-528.7L-135.0,-528.7M-139.4,-528.7L-140.0,-528.6M-127.1,-531.4L-127.7,-531.4M-132.0,-531.2L-132.7,-531.2M-136.9,-531.2L-137.6,-531.2M-124.6,-533.9L-125.3,-533.9M-129.5,-533.7L-130.2,-533.7M-134.5,-533.7L-135.1,-533.7M-139.4,-533.6L-140.1,-533.6M-127.1,-536.2L-127.8,-536.2M-132.0,-536.2L-132.7,-536.2M-137.0,-536.1L-137.6,-536.1M-142.0,-536.1L-142.3,-536.1M-124.3,-514.1L-124.7,-514.6M-126.7,-516.4L-127.2,-516.9M-129.4,-518.9L-129.9,-519.4M-131.9,-521.4L-132.3,-521.9M-134.4,-523.8L-134.8,-524.2M-136.9,-526.2L-137.3,-526.7M-139.4,-528.7L-139.8,-529.1M-116.9,-511.8L-117.4,-512.2M-119.4,-514.1L-119.9,-514.6M-121.9,-516.6L-122.4,-517.1M-124.4,-519.1L-124.9,-519.4M-126.9,-521.4L-127.4,-521.9M-129.4,-523.9L-129.9,-524.4M-131.9,-526.2L-132.3,-526.7M-134.4,-528.7L-134.8,-529.2M-136.9,-531.2L-137.3,-531.7M-139.4,-533.6L-139.8,-534.0M-142.0,-536.1L-142.5,-536.5M-116.9,-516.6L-117.4,-517.1M-119.4,-519.1L-119.9,-519.6M-121.9,-521.6L-122.4,-522.0M-124.4,-523.9L-124.9,-524.4M-126.9,-526.4L-127.4,-526.9M-129.5,-528.7L-130.0,-529.2M-132.0,-531.2L-132.5,-531.7M-134.5,-533.7L-135.0,-534.2M-137.0,-536.1L-137.5,-536.5M-117.1,-521.6L-117.6,-522.0M-119.6,-524.1L-120.0,-524.5M-122.1,-526.4L-122.5,-526.9M-124.6,-528.9L-125.0,-529.4M-127.1,-531.4L-127.5,-531.9M-129.5,-533.7L-130.0,-534.2M-132.0,-536.2L-132.5,-536.7M-117.1,-526.6L-117.6,-527.0M-119.6,-528.9L-119.7,-529.1M-124.6,-533.9L-125.0,-534.3M-127.1,-536.2L-127.5,-536.7M-116.9,-511.8L-117.1,-511.5M-116.9,-516.6L-117.4,-516.1M-119.4,-514.1L-119.9,-513.6M-117.1,-521.6L-117.4,-521.1M-119.4,-519.1L-119.9,-518.6M-121.9,-516.6L-122.4,-516.1M-124.3,-514.1L-124.7,-513.6M-117.1,-526.6L-117.6,-526.1M-119.6,-524.1L-120.0,-523.6M-121.9,-521.6L-122.4,-521.1M-124.4,-519.1L-124.9,-518.6M-126.7,-516.4L-127.2,-516.0M-119.6,-528.9L-120.0,-528.4M-122.1,-526.4L-122.5,-525.9M-124.4,-523.9L-124.9,-523.4M-126.9,-521.4L-127.4,-521.0M-129.4,-518.9L-129.7,-518.5M-122.4,-531.1L-122.5,-530.9M-124.6,-528.9L-125.0,-528.4M-126.9,-526.4L-127.4,-525.9M-129.4,-523.9L-129.9,-523.4M-131.9,-521.4L-132.3,-521.0M-124.6,-533.9L-125.0,-533.4M-127.1,-531.4L-127.5,-530.9M-129.5,-528.7L-129.9,-528.3M-131.9,-526.2L-132.3,-525.8M-134.4,-523.8L-134.8,-523.3M-127.1,-536.2L-127.5,-535.7M-129.5,-533.7L-130.0,-533.3M-132.0,-531.2L-132.5,-530.8M-134.4,-528.7L-134.8,-528.3M-136.9,-526.2L-137.3,-525.8M-132.0,-536.2L-132.5,-535.7M-134.5,-533.7L-135.0,-533.3M-136.9,-531.2L-137.3,-530.8M-139.4,-528.7L-139.8,-528.1M-137.0,-536.1L-137.5,-535.6M-139.4,-533.6L-139.8,-533.1M-142.0,-536.1L-142.3,-535.6M-112.4,-509.6L-115.2,-512.2M-141.7,-537.8L-144.5,-540.6M-111.6,-512.2L-115.4,-515.8M-138.1,-537.9L-141.7,-541.4M-111.6,-515.8L-115.4,-519.2M-134.5,-537.9L-138.3,-541.5M-111.8,-519.2L-115.4,-522.8M-131.1,-537.9L-134.7,-541.5M-111.8,-522.8L-115.5,-526.4M-127.5,-538.1L-131.1,-541.5M-117.2,-528.1L-125.7,-536.2M-112.0,-526.4L-117.9,-532.2M-121.6,-535.7L-127.7,-541.7M-110.2,-528.3L-113.4,-531.2M-122.7,-540.3L-125.8,-543.4M-107.7,-529.4L-110.4,-532.0M-122.1,-543.2L-124.9,-545.9M-105.7,-530.8L-108.2,-533.3M-120.8,-545.4L-123.5,-547.9M-104.0,-532.6L-106.7,-535.1M-119.0,-547.1L-121.6,-549.8M-102.6,-534.8L-105.4,-537.5M-116.6,-548.4L-119.4,-551.2M-101.8,-537.5L-105.1,-540.6M-113.5,-548.8L-116.9,-552.1M-99.3,-538.5L-115.8,-554.6M-95.8,-538.5L-99.3,-542.1M-112.3,-554.6L-116.0,-558.2M-102.6,-545.1L-109.2,-551.5M-92.2,-538.5L-95.9,-542.1M-112.4,-558.2L-116.0,-561.6M-88.8,-538.7L-92.3,-542.1M-112.4,-561.6L-116.0,-565.2M-85.2,-538.7L-88.9,-542.3M-112.4,-565.2L-116.2,-568.7M-83.3,-540.4L-85.3,-542.3M-112.6,-568.7L-114.4,-570.6M-83.3,-540.6L-85.2,-538.7M-111.6,-511.3L-113.5,-509.6M-85.2,-542.3L-88.8,-538.7M-111.6,-514.9L-115.2,-511.3M-88.6,-542.3L-92.2,-538.5M-111.8,-518.5L-115.2,-514.7M-92.2,-542.1L-95.8,-538.5M-111.8,-521.9L-115.4,-518.3M-95.8,-542.1L-99.3,-538.5M-111.8,-525.5L-115.4,-521.9M-102.5,-535.1L-108.7,-528.9M-99.2,-542.1L-115.5,-525.3M-101.8,-542.9L-105.1,-539.6M-113.2,-531.2L-116.5,-528.0M-102.8,-545.6L-105.6,-542.8M-116.3,-531.5L-119.1,-528.7M-104.2,-547.7L-106.7,-545.1M-118.8,-532.6L-121.3,-530.1M-105.9,-549.6L-108.4,-547.0M-120.7,-534.3L-123.2,-531.9M-108.1,-551.0L-110.7,-548.2M-121.9,-536.5L-124.6,-533.9M-110.6,-551.9L-113.5,-548.8M-122.7,-539.5L-125.7,-536.4M-112.3,-553.6L-118.0,-547.9M-121.8,-543.8L-127.5,-538.1M-112.4,-557.2L-115.8,-553.6M-127.5,-541.7L-130.9,-537.9M-117.6,-551.9L-125.8,-543.4M-112.4,-560.8L-116.0,-557.1M-130.9,-541.5L-134.5,-537.9M-112.4,-564.2L-116.0,-560.7M-134.5,-541.5L-138.1,-537.9M-112.6,-567.8L-116.0,-564.2M-138.1,-541.5L-141.5,-537.8M-113.4,-570.6L-116.2,-567.7M-141.5,-541.4L-144.3,-538.5M-158.3,-510.2L-166.1,-510.1M-166.6,-544.8L-193.8,-544.3M-162.2,-562.8L-166.9,-562.8M-167.2,-580.7L-194.3,-580.3M-60.7,-509.3L-70.2,-509.1M-242.4,-651.1L-213.5,-651.6M-238.8,-463.0L-210.5,-463.5M-238.5,-445.1L-210.2,-445.6M-195.6,-651.9L-25.6,-654.5M-241.5,-633.2L-213.1,-633.7M-241.0,-597.2L-212.7,-597.7M-8.0,-361.7L24.9,-362.2M-8.4,-398.8L24.3,-399.4M-171.7,-277.9L-172.2,-304.1M-192.7,-473.8L-165.5,-474.1M-153.8,-278.1L-154.3,-304.3M-8.7,-417.3L23.8,-417.9M-42.5,-278.6L-43.0,-306.0M-9.4,-454.5L23.2,-455.0M-191.0,-366.1L-163.9,-366.4M-60.4,-278.4L-60.9,-305.8M-78.3,-278.4L-78.8,-305.3M-165.3,-465.8L-124.7,-466.5M-226.5,-277.8L-236.6,-277.6M-135.9,-278.1L-136.4,-304.6M-10.3,-510.1L22.1,-510.7M-10.9,-556.6L-6.2,-561.4M-61.5,-564.1L-32.1,-564.5M-32.1,-564.5L-29.0,-561.6M-6.2,-561.4L22.7,-561.4M-113.8,-540.1L-113.8,-538.2M-10.9,-556.6L-11.2,-571.6M-112.1,-540.1L-112.1,-538.2M-115.7,-539.9L-115.7,-541.8M-113.8,-540.1L-114.0,-541.8M-115.8,-552.2L-116.2,-570.6M-112.1,-540.1L-112.1,-541.8M-112.3,-552.4L-112.6,-570.6M-113.8,-540.1L-112.1,-540.1M-113.8,-538.2L-112.1,-538.2M-101.7,-538.4L-83.5,-538.7M-101.7,-542.0L-83.5,-542.3M-113.8,-540.1L-115.7,-539.9M-126.1,-538.1L-144.3,-537.8M-237.4,-373.4L-209.1,-373.7M-237.1,-355.3L-208.8,-355.8M-237.7,-391.3L-209.4,-391.7M-238.0,-409.2L-209.7,-409.6M-238.4,-427.2L-210.0,-427.7M-59.2,-407.6L-26.6,-408.1M-240.1,-543.2L-211.7,-543.7M-191.8,-419.9L-164.7,-420.2M-192.4,-455.7L-165.2,-456.2M-239.8,-525.3L-211.4,-525.6M-240.4,-561.4L-212.1,-561.9M-60.0,-461.5L-27.4,-462.0M-191.3,-384.0L-164.1,-384.4M-165.0,-441.9L-124.4,-442.5M-25.1,-306.3L-7.0,-306.6M-99.7,-395.0L-59.0,-395.6M-164.3,-393.9L-123.6,-394.5M-59.5,-425.5L-26.8,-426.0M-58.2,-353.8L-25.7,-354.2M-100.4,-442.8L-59.6,-443.4M-58.6,-371.7L-26.0,-372.1M-60.6,-497.3L-28.0,-497.9M-58.9,-389.6L-26.3,-390.2M-190.1,-303.8L-208.0,-303.5M-59.6,-443.4L-27.1,-444.1M-60.3,-479.4L-27.7,-479.9M-98.3,-305.2L-122.2,-304.9M-60.9,-515.4L-28.2,-515.8M-211.4,-527.2L-211.7,-543.7M-10.6,-530.5L23.2,-531.1M-101.7,-542.0L-102.1,-544.2L-103.2,-546.3L-104.5,-548.0L-106.0,-549.8L-108.1,-551.0L-110.1,-551.8L-112.3,-552.4M-14.5,-690.2L-11.9,-672.7L-16.5,-672.7L-14.5,-690.2L-14.5,-690.2M-98.6,-323.1L-25.2,-324.3L-57.8,-323.7M-111.6,-511.5L-107.6,-512.1L-103.5,-513.2L-99.8,-515.0L-96.4,-517.2L-93.3,-520.0L-90.6,-523.3L-88.4,-526.7L-86.7,-530.6L-85.6,-534.5L-85.2,-538.7M-85.2,-542.3L-85.8,-546.3L-87.0,-550.4L-88.9,-554.1L-91.1,-557.5L-93.9,-560.7L-97.0,-563.3L-100.6,-565.5L-104.5,-567.2L-108.4,-568.3L-112.6,-568.7M-116.2,-568.7L-120.2,-568.1L-124.3,-566.9L-128.0,-565.2L-131.4,-562.8L-134.5,-560.0L-137.2,-556.9L-139.4,-553.3L-141.1,-549.4L-142.2,-545.6L-142.6,-541.4M-142.5,-537.8L-141.8,-533.7L-140.8,-529.7L-138.9,-525.9L-136.7,-522.5L-133.9,-519.4L-130.6,-516.8L-127.2,-514.6L-123.3,-512.9L-119.4,-511.8L-115.2,-511.3M-83.3,-540.1L-83.6,-544.5L-84.6,-548.7L-86.1,-552.7L-88.1,-556.6L-90.8,-560.0L-93.9,-563.1L-97.3,-565.8L-101.2,-567.8L-105.3,-569.4L-109.6,-570.3L-113.8,-570.6L-118.2,-570.3L-122.5,-569.4L-126.6,-567.8L-130.3,-565.8L-133.9,-563.1L-137.0,-560.0L-139.5,-556.6L-141.7,-552.7L-143.2,-548.7L-144.2,-544.5L-144.5,-540.1L-144.2,-535.7L-143.2,-531.4L-141.7,-527.3L-139.5,-523.6L-137.0,-520.0L-133.9,-516.9L-130.3,-514.4L-126.6,-512.2L-122.5,-510.7L-118.2,-509.7L-113.8,-509.4L-109.6,-509.7L-105.3,-510.7L-101.2,-512.2L-97.3,-514.4L-93.9,-516.9L-90.8,-520.0L-88.1,-523.6L-86.1,-527.3L-84.6,-531.4L-83.6,-535.7L-83.3,-540.1M-78.5,-581.8L-83.2,-585.3L-88.3,-588.1L-93.6,-590.2L-99.0,-591.9L-104.8,-593.0L-110.6,-593.7L-116.3,-593.5L-122.1,-592.9L-127.7,-591.6L-133.1,-589.8L-138.4,-587.3L-143.4,-584.3L-148.1,-580.9L-152.3,-577.0L-156.2,-572.6L-159.4,-567.8L-162.2,-562.8M-158.3,-510.2L-155.2,-506.2L-151.8,-502.3L-147.9,-498.9L-143.9,-495.7L-139.5,-493.1L-134.8,-490.9L-130.0,-489.0L-125.0,-487.8M-101.1,-488.1L-95.9,-489.7L-90.8,-491.8L-86.1,-494.3L-81.6,-497.4L-77.4,-501.0L-73.5,-504.9L-70.2,-509.1M-194.9,-542.9L-194.9,-543.2L-194.9,-543.4L-195.1,-543.5L-195.2,-543.7L-195.4,-543.8L-195.6,-544.0L-195.7,-544.0L-195.9,-544.0L-196.2,-544.0L-196.3,-544.0L-196.5,-544.0L-196.6,-543.8L-196.8,-543.7L-197.0,-543.5L-197.0,-543.2L-197.1,-543.1L-197.1,-542.9L-197.0,-542.6L-197.0,-542.4L-196.8,-542.3L-196.6,-542.1L-196.5,-542.0L-196.3,-542.0L-196.2,-542.0L-195.9,-541.8L-195.7,-542.0L-195.6,-542.0L-195.4,-542.1L-195.2,-542.3L-195.1,-542.4L-194.9,-542.6L-194.9,-542.8L-194.9,-542.9M-105.1,-540.1L-105.3,-541.7L-105.7,-543.4L-106.5,-544.8L-107.6,-546.2L-108.8,-547.3L-110.2,-548.0L-111.8,-548.7L-113.5,-548.8L-115.1,-548.8L-116.8,-548.4L-118.3,-547.7L-119.6,-546.6L-120.8,-545.6L-121.8,-544.2L-122.4,-542.6L-122.7,-540.9L-122.7,-539.2L-122.4,-537.6L-121.8,-536.1L-120.8,-534.7L-119.6,-533.4L-118.3,-532.5L-116.8,-531.7L-115.1,-531.4L-113.5,-531.2L-111.8,-531.5L-110.2,-532.0L-108.8,-532.9L-107.6,-534.0L-106.5,-535.3L-105.7,-536.8L-105.3,-538.4L-105.1,-540.1M-112.0,-527.8L-109.8,-528.4L-107.6,-529.4L-105.9,-530.6L-104.2,-532.3L-102.9,-534.2L-102.1,-536.2L-101.7,-538.4M-77.5,-582.4L-70.5,-586.7L-64.0,-591.5L-57.8,-596.8L-52.0,-602.5L-46.6,-608.6L-41.7,-615.1L-37.2,-622.1L-33.5,-629.3L-30.1,-636.8L-27.3,-644.4L-25.1,-652.2L-23.5,-660.3L-22.6,-668.4M-115.8,-552.2L-118.0,-551.8L-120.0,-550.7L-121.9,-549.4L-123.5,-547.9L-124.7,-545.9L-125.7,-543.8L-126.1,-541.7M-126.1,-538.1L-125.5,-535.9L-124.6,-533.9L-123.3,-532.0L-121.6,-530.5L-119.7,-529.2L-117.7,-528.3L-115.5,-527.8M-11.2,-571.6L-11.1,-572.2L-10.9,-572.8L-10.6,-573.4L-10.3,-574.0L-9.8,-574.4L-9.2,-574.8L-8.6,-575.0L-8.0,-575.1L-7.3,-575.1L-6.7,-575.1L-6.1,-574.8L-5.5,-574.5L-0.3,-571.1L5.1,-568.3L10.7,-565.8L16.6,-563.9L22.7,-562.5L28.8,-561.7L34.8,-561.4M-8.3,-693.8L-9.7,-688.8L-9.7,-693.8M-3.6,-672.9L-6.2,-690.3L-1.4,-690.5L-3.6,-672.9L-3.6,-672.9","parks":["M293.9,-115.4L289.7,-116.1L289.1,-119.3L281.6,-120.0L280.6,-118.0L223.2,-119.0L219.4,-113.5L218.7,-91.1L227.8,-81.7L250.8,-81.0L255.4,-83.0L268.3,-81.0L272.5,-83.0L283.6,-81.0L284.2,-83.0L288.4,-82.7L292.3,-87.5Z","M-107.9,-112.5L-112.1,-119.0L-119.2,-120.0L-120.5,-118.0L-131.9,-119.6L-135.8,-117.7L-149.7,-119.6L-151.0,-117.4L-173.1,-118.0L-176.3,-115.1L-177.3,-108.0L-175.4,-87.2L-170.8,-81.0L-158.8,-79.4L-115.0,-80.4L-111.8,-83.0L-111.5,-86.9L-108.5,-87.5Z","M425.3,-197.5L421.7,-199.1L421.1,-203.3L419.8,-199.7L393.8,-203.0L393.5,-199.7L371.5,-202.7L377.0,-200.7L375.0,-197.5L368.9,-198.4L367.6,-202.3L366.3,-199.1L340.3,-202.0L339.7,-198.8L336.8,-198.8L336.1,-202.0L335.1,-199.1L317.9,-201.7L317.9,-197.8L312.4,-198.1L313.4,-193.9L308.9,-194.2L312.8,-192.6L312.8,-190.0L308.2,-190.0L312.4,-188.4L312.1,-185.5L308.2,-185.5L312.1,-183.9L309.2,-176.4L310.5,-172.5L308.5,-171.9L308.5,-158.6L312.1,-157.3L311.5,-149.2L316.0,-152.1L339.4,-148.5L339.7,-151.7L342.9,-152.4L343.2,-148.5L344.5,-151.7L370.5,-148.5L371.5,-152.1L374.4,-151.7L374.7,-148.5L376.0,-151.4L401.6,-148.5L402.3,-151.7L405.2,-151.7L406.2,-148.5L407.1,-151.1L424.3,-148.5L425.3,-166.3L421.4,-168.0L421.4,-170.6L425.3,-170.6L422.4,-172.2Z","M101.9,-215.3L92.9,-210.8L91.9,-203.6L93.8,-185.2L92.2,-173.2L94.2,-154.7L92.9,-140.4L94.5,-139.7L93.5,-94.7L96.8,-86.6L99.7,-85.9L106.2,-90.4L104.5,-93.7L106.2,-106.0L104.2,-108.6L105.8,-123.2L103.9,-123.9L105.5,-138.4L103.6,-139.1L104.5,-199.1L102.6,-199.7L104.2,-214.3Z","M91.6,-348.3L89.6,-339.9L91.6,-322.0L89.9,-309.7L91.9,-306.8L90.9,-262.0L98.1,-255.2L102.9,-254.6L101.3,-343.7Z","M196.6,-431.3L196.0,-391.1L197.9,-390.4L197.0,-380.7L201.5,-374.9L233.9,-372.6L239.1,-374.9L249.2,-372.6L256.6,-374.6L288.8,-372.9L289.4,-374.9L299.8,-372.9L307.2,-374.6L339.4,-372.9L340.0,-374.9L356.9,-372.9L357.5,-374.6L369.8,-373.3L378.3,-377.5L380.9,-394.7L378.9,-397.9L380.5,-412.5L378.6,-413.2L380.5,-427.7L376.3,-436.2L354.3,-439.4L353.0,-437.5L339.0,-439.4L335.5,-437.8L321.2,-439.4L320.2,-437.5L303.7,-439.4L302.7,-437.5L288.8,-439.4L226.8,-437.5L213.5,-439.4L212.9,-437.8L203.5,-438.8Z","M87.0,-555.5L86.7,-537.0L88.6,-532.5L86.7,-522.1L89.0,-521.5L87.4,-491.6L89.3,-491.0L87.7,-476.4L89.6,-475.7L87.7,-461.5L89.9,-460.8L88.3,-431.0L90.3,-430.3L88.6,-398.6L90.3,-397.9L89.3,-387.9L92.5,-387.2L96.1,-391.4L100.6,-391.1L101.6,-396.3L99.7,-397.3L101.0,-426.8L99.0,-427.4L100.6,-439.4L99.0,-443.0L100.6,-457.3L98.7,-457.9L100.3,-472.5L98.4,-473.2L99.4,-517.9L97.7,-518.6L99.4,-533.2L97.4,-533.8L99.0,-548.4L97.4,-554.2Z","M45.5,-583.7L66.6,-582.8L69.5,-585.7L67.2,-588.9L63.7,-587.0L49.4,-588.9Z","M92.2,-590.2L91.6,-588.0L83.8,-586.0L80.2,-576.0L86.4,-567.2L94.2,-566.2L94.8,-568.2L100.0,-568.2L104.2,-580.5L97.4,-588.9Z","M114.3,-588.6L118.5,-585.0L118.2,-580.2L123.4,-579.2L126.9,-581.2L141.2,-579.2L142.2,-581.2L156.4,-579.2L160.0,-581.2L173.9,-579.2L177.5,-580.8L192.1,-579.2L192.8,-581.2L206.7,-579.2L210.3,-581.2L224.2,-579.2L227.8,-580.8L242.4,-579.2L243.0,-581.2L257.3,-579.2L260.9,-581.2L274.8,-579.2L278.4,-580.8L293.0,-579.2L293.6,-581.2L343.2,-579.2L347.8,-581.2L361.1,-579.2L365.3,-581.2L376.3,-579.2L377.0,-581.2L386.7,-582.4L387.7,-588.0L365.3,-591.9L364.0,-589.9L347.5,-591.9L346.5,-589.9L332.5,-591.9L329.0,-590.2L314.7,-591.9L313.7,-589.9L299.8,-591.9L295.9,-590.2L264.1,-591.9L263.1,-589.9L249.2,-591.9L245.6,-590.2L213.8,-591.9L212.9,-589.9L163.2,-591.9L162.3,-589.9L135.4,-591.2L134.4,-589.3L122.7,-590.6L121.7,-588.6Z","M-3.8,-606.1L-2.2,-598.7L1.4,-597.7L4.6,-592.2L8.5,-591.9L9.2,-589.3L15.7,-588.3L18.3,-585.0L39.0,-582.4L39.4,-588.0L13.1,-591.9L12.4,-594.4L8.9,-594.8L8.2,-597.7L1.7,-601.3L-0.9,-606.8Z"],"texts":[["PB 2",-151.0,-101.3,-1,8.3],["Park 2",245.2,-102.0,-2,8.4],["1K-09M-72sft",238.9,-95.7,-1,5.8],["1K-07M-246sft",-161.6,-96.6,1,5.8],["11M-98sft",-223.6,-256.5,1,5.8],["GraveYard",344.2,-168.5,0,8.3],["7960",250.8,-90.0,-1,5.8],["1.11",188.7,-661.5,0,5.8],["1.1",26.6,-661.5,0,5.8],["PB 3",-219.1,-261.6,-1,8.3],["1.7",123.6,-661.5,0,5.8],["Solid",-215.5,-46.3,1,6.3],["Waste",-216.6,-39.3,1,6.3],["10M",-215.2,-32.3,2,6.3],["3.3",244.5,-494.5,0,5.8],["1.13",221.8,-661.5,0,5.8],["1.19",321.0,-661.7,0,5.8],["1.17",288.4,-661.4,0,5.8],["1.10",312.3,-555.0,0,5.8],["1.8",279.3,-555.0,0,5.8],["2.2",120.9,-552.6,0,5.8],["2.10",121.7,-418.1,0,5.8],["3.2",211.7,-494.3,0,5.8],["17272",358.3,-177.8,1,5.8],["3.6",343.4,-494.5,0,5.8],["7590",-148.8,-91.1,1,5.8],["2.20",124.8,-223.1,0,5.8],["2.18",124.1,-251.2,0,5.8],["2.16",123.7,-279.0,0,5.8],["3092",-215.8,-250.5,1,5.8],["2.14",123.6,-305.8,0,5.8],["2.29",33.9,-106.1,0,5.8],["3K-3M-136sft",349.9,-184.7,-1,5.8],["2.11",27.1,-400.0,0,5.8],["2.21",33.0,-216.5,0,5.8],["2.15",27.5,-342.2,0,5.8],["2.3",25.4,-523.0,0,5.8],["6.3",345.1,-304.1,0,5.8],["6.1",344.3,-348.5,0,5.8],["4.3",167.3,-302.7,0,5.8],["4.14",225.7,-193.1,0,5.8],["4.7",168.1,-258.5,0,5.8],["4.6",224.3,-281.7,0,5.8],["5.5",257.2,-282.3,0,5.8],["5.3",256.8,-304.6,0,5.8],["2.13",26.9,-371.5,0,5.8],["5.9",257.9,-238.1,0,5.8],["5.13",258.6,-193.7,0,5.8],["5.16",315.8,-100.2,0,5.8],["7.4",-48.1,-272.8,0,5.8],["5.10",313.5,-237.6,0,5.8],["1.3",57.6,-661.5,0,5.8],["5.4",312.4,-304.1,0,5.8],["1.5",91.2,-661.5,0,5.8],["7.1",5.1,-273.0,0,5.8],["1.9",156.7,-661.4,0,5.8],["1.15",254.8,-661.5,0,5.8],["1.23",387.6,-661.5,0,5.8],["1.12",345.1,-555.2,0,5.8],["1.14",378.1,-555.2,0,5.8],["7.6",-83.6,-272.5,0,5.8],["1.21",353.4,-661.5,0,5.8],["7.2",-12.6,-273.0,0,5.8],["7.8",-118.8,-272.5,0,5.8],["1.6",246.4,-555.0,0,5.8],["1.4",213.4,-555.0,0,5.8],["8.4",-2.2,-187.2,0,5.8],["2.6",120.9,-483.6,0,5.8],["7.9",-135.9,-272.3,0,5.8],["8.8",-1.4,-145.3,0,5.8],["7.11",-171.9,-272.2,0,5.8],["2.8",121.6,-451.5,0,5.8],["3.1",179.6,-494.3,0,5.8],["3.4",277.5,-494.5,0,5.8],["8.2",-2.5,-214.6,0,5.8],["3.5",310.4,-494.5,0,5.8],["3.7",376.2,-494.5,0,5.8],["8.11",-58.7,-103.9,0,5.8],["8.9",-59.3,-125.5,0,5.8],["8.7",-59.3,-146.1,0,5.8],["8.5",-59.6,-167.1,0,5.8],["10.7",-224.8,-183.0,0,5.8],["6.10",398.5,-322.5,0,5.8],["10.2",-172.2,-215.4,0,5.8],["6.12",399.1,-304.4,0,5.8],["6.14",399.3,-286.7,0,5.8],["6.16",399.8,-268.6,0,5.8],["6.18",399.9,-250.9,0,5.8],["6.20",400.2,-232.5,0,5.8],["6.22",401.3,-214.1,0,5.8],["2.12",124.4,-344.7,0,5.8],["10.4",-173.0,-183.9,0,5.8],["11.9",-16.1,-54.1,0,5.8],["2.24",126.1,-167.9,0,5.8],["2.28",127.2,-112.2,0,5.8],["2.26",126.1,-140.3,0,5.8],["2.23",32.7,-184.5,0,5.8],["2.25",33.0,-158.5,0,5.8],["2.27",33.1,-132.5,0,5.8],["10.17",-225.0,-101.4,0,5.8],["10.9",-224.2,-166.6,0,5.8],["11.7",-55.0,-53.9,0,5.8],["2.19",28.6,-283.6,0,5.8],["11.3",-132.8,-53.6,0,5.8],["2.17",28.0,-313.3,0,5.8],["2.9",26.6,-429.1,0,5.8],["2.7",26.4,-457.0,0,5.8],["2.5",25.4,-491.4,0,5.8],["6.7",345.9,-259.9,0,5.8],["6.9",346.2,-237.6,0,5.8],["5.1",255.9,-348.6,0,5.8],["6.5",345.4,-282.0,0,5.8],["11",3.4,-61.6,90,3.1],[".",3.4,-55.3,90,1.7],["10",3.4,-53.5,90,3.1],["4.5",167.8,-280.6,0,5.8],["11",127.8,-62.2,90,3.1],[".",127.8,-55.9,90,1.7],["13",127.8,-54.1,90,3.1],["4.9",168.6,-236.4,0,5.8],["11",160.9,-62.3,90,3.1],[".",160.9,-56.0,90,1.7],["14",160.9,-54.3,90,3.1],["11",22.9,-61.7,91,3.2],[".",22.8,-55.4,91,1.8],["11",22.8,-53.7,91,3.2],["4.16",226.2,-170.8,0,5.8],["4.13",169.2,-192.0,0,5.8],["4.11",168.9,-214.1,0,5.8],["4.15",169.7,-169.9,0,5.8],["4.19",170.3,-125.5,0,5.8],["4.17",170.0,-147.8,0,5.8],["11",180.4,-62.5,90,3.1],[".",180.4,-56.2,90,1.7],["15",180.4,-54.5,90,3.1],["4.18",226.0,-145.6,0,5.8],["4.8",224.6,-259.6,0,5.8],["4.12",225.4,-215.2,0,5.8],["4.10",225.1,-237.3,0,5.8],["11",297.0,-63.1,90,3.1],[".",297.0,-56.8,90,1.7],["21",297.0,-55.1,90,3.1],["4.4",223.8,-303.8,0,5.8],["4.2",223.2,-348.6,0,5.8],["5.7",257.5,-260.2,0,5.8],["5.11",258.2,-216.0,0,5.8],["5.8",313.2,-259.7,0,5.8],["5.15",258.9,-171.6,0,5.8],["5.17",259.0,-145.0,0,5.8],["5.14",315.5,-117.8,0,5.8],["5.12",315.1,-141.6,0,5.8],["5.2",311.8,-348.9,0,5.8],["5.6",312.7,-282.0,0,5.8],["7.3",-30.2,-272.8,0,5.8],["2.1",24.9,-554.0,0,5.8],["7.5",-65.6,-272.7,0,5.8],["7.7",-101.1,-272.5,0,5.8],["7.10",-154.0,-272.3,0,5.8],["7.12",-189.2,-272.3,0,5.8],["8.6",-1.7,-166.3,0,5.8],["8.10",-1.1,-124.3,0,5.8],["8.12",-0.8,-103.4,0,5.8],["8.3",-60.0,-187.8,0,5.8],["8.1",-60.1,-216.5,0,5.8],["9.5",-142.2,-168.0,0,5.8],["9.1",-142.5,-216.0,0,5.8],["9.3",-142.0,-183.9,0,5.8],["9.7",-141.7,-151.8,0,5.8],["9.10",-88.4,-138.5,0,5.8],["9.14",-87.8,-106.2,0,5.8],["9.9",-141.8,-136.0,0,5.8],["9.12",-88.1,-122.4,0,5.8],["9.8",-88.6,-154.7,0,5.8],["9.6",-88.9,-170.8,0,5.8],["9.4",-89.2,-187.0,0,5.8],["9.2",-89.4,-216.5,0,5.8],["10.1",-225.3,-241.7,0,5.8],["10.3",-225.1,-215.7,0,5.8],["10.5",-224.7,-199.0,0,5.8],["10.11",-224.5,-150.9,0,5.8],["10.15",-225.0,-117.6,0,5.8],["10.13",-225.4,-134.1,0,5.8],["10.8",-172.4,-151.5,0,5.8],["10.19",-224.8,-85.5,0,5.8],["10.10",-172.4,-135.3,0,5.8],["10.6",-172.8,-167.9,0,5.8],["11.1",-178.0,-53.3,0,5.8],["11.4",-113.4,-53.6,0,5.8],["11.2",-152.1,-53.5,0,5.8],["11.6",-74.4,-53.8,0,5.8],["11.5",-93.9,-53.8,0,5.8],["11",42.3,-61.7,91,3.2],[".",42.3,-55.4,91,1.8],["12",42.2,-53.7,91,3.2],["11.8",-35.5,-54.1,0,5.8],["11",277.5,-63.0,90,3.1],[".",277.5,-56.7,90,1.7],["20",277.5,-54.9,90,3.1],["11",238.6,-62.8,90,3.1],[".",238.6,-56.5,90,1.7],["18",238.6,-54.8,90,3.1],["11",219.2,-62.6,90,3.1],[".",219.2,-56.4,90,1.7],["17",219.2,-54.6,90,3.1],["11",258.1,-62.8,90,3.1],[".",258.1,-56.5,90,1.7],["19",258.1,-54.8,90,3.1],["11",199.9,-62.6,90,3.1],[".",199.9,-56.4,90,1.7],["16",199.9,-54.6,90,3.1],["11",316.5,-63.1,90,3.1],[".",316.5,-56.8,90,1.7],["22",316.5,-55.1,90,3.1],["2.4",120.0,-516.9,0,5.8],["10.23",-221.2,-46.6,0,5.8],["2.22",125.8,-194.7,0,5.8],["1.2",176.0,-555.2,0,5.8],["4.1",166.9,-347.4,0,5.8],["Park 1",293.4,-403.0,0,8.2],["4K-11M-167sft",287.5,-395.2,2,5.9],["1K",230.4,-396.3,-90,3.2],["-",230.3,-402.8,-90,2.1],["04",230.3,-404.9,-90,3.2],["M",230.3,-411.2,-90,4.5],["-",230.3,-415.6,-90,2.1],["72",230.3,-417.7,-90,3.2],["s",230.3,-424.0,-90,2.6],["ft",230.2,-426.6,-90,1.9],["P",223.5,-407.0,-91,4.7],["B",223.5,-411.5,-91,5.0],["24919",296.9,-388.8,2,5.9],["6600",213.3,-407.2,-92,3.4],["6.8",398.2,-349.1,0,5.8],["6.2",400.2,-432.4,0,5.8],["6.4",400.1,-402.2,0,5.8],["6.6",400.1,-371.8,0,5.8],["6.8",398.2,-349.1,0,5.8]],"join":{"from":[100.0,-25.0],"to":[100.0,35.0]},"bbox":[-242.6,-693.8,425.1,-23.7]} };

  function forProject(projectId) {
    var pr = Db.all('Projects').filter(function (x) { return x.id === projectId; })[0];
    return pr && DATA[pr.code] ? DATA[pr.code] : null;
  }

  return { forProject: forProject };
})();

// ======================================================================== SiteMap.gs
/**
 * Society map (site plan). Plot shapes were taken from the scheme's PDF once and
 * live in the MapShapes tab (one row per plot / park / unknown piece); the street
 * lines and labels live in Settings as map_meta_<project id>. The map colours each
 * plot from the live Plots data. Who sees customer name / phone / CNIC / amounts
 * is set in Settings > Permissions (group "privacy").
 */
var SiteMap = (function () {
  function can(u, k) { return Auth.allowed(u, k); }

  /** Hide customer fields the user may not see (plots list, grid, status check). */
  function maskRows(u, data) {
    var name = can(u, 'see_name'), phone = can(u, 'see_phone'), cnic = can(u, 'see_cnic');
    if (name && phone && cnic) return data;
    var rows = Array.isArray(data) ? data : data.rows;
    rows.forEach(function (r) {
      if (!name && r.customer) r.customer = '•••';
      if (!phone && r.phone) r.phone = '';
      if (!cnic && r.cnic) r.cnic = '';
    });
    return data;
  }

  /** One-time load of shapes + drawing for a project (run from the editor). */
  function importSeed(seed, projectCode) {
    var pr = Db.all('Projects').filter(function (x) { return x.code === projectCode; })[0];
    if (!pr) fail('err.not_found', { table: 'Projects', id: projectCode });
    var old = Db.where('MapShapes', 'project_id', pr.id);
    if (old.length) return { project_id: pr.id, kept: old.length };
    Db.insertMany('MapShapes', seed.items.map(function (i) {
      return { project_id: pr.id, plot_no: i.no, kind: i.kind, d: i.d, cx: i.cx, cy: i.cy, w: i.w, h: i.h, note: i.note || '' };
    }));
    Db.setSetting('map_meta_' + pr.id, JSON.stringify({ view: seed.view, base: seed.base, texts: seed.texts, not_on_map: seed.not_on_map || [] }));
    return { project_id: pr.id, added: seed.items.length };
  }

  function view(u, projectId) {
    Auth.need(u, 'map');
    var meta = null; try { meta = JSON.parse(setting('map_meta_' + projectId, '') || 'null'); } catch (e) {}
    var shapes = Db.where('MapShapes', 'project_id', projectId);
    if (!meta || !shapes.length) return { empty: true };
    var see = { name: can(u, 'see_name'), phone: can(u, 'see_phone'), cnic: can(u, 'see_cnic'), amount: can(u, 'see_amount') };
    var person = function (c) {
      if (!c) return null;
      return { name: see.name ? c.name : '', rel: see.name ? (c.relation || '') : '', father: see.name ? (c.father_name || '') : '',
        phone: see.phone ? (c.phone || '') : '', cnic: see.cnic ? (c.cnic || '') : '' };
    };
    var customers = {}; Db.all('Customers').forEach(function (c) { customers[c.id] = c; });
    var cases = {}, done = {};
    Db.all('RegistryCases').forEach(function (c) {
      if (ENUM.finalCase.indexOf(c.status) < 0) cases[c.plot_id] = c;
      else if (c.status !== 'cancelled') done[c.plot_id] = c;
    });
    var rows = Views.plotRows(projectId), byNo = {};
    rows.forEach(function (r) {
      var k = cases[r.id], d = done[r.id];
      byNo[r.plot_no] = {
        id: r.id, s: r.sale_status, size: r.size_marla, street: r.street, facing: r.facing, sold_on: r.sold_on || '',
        pp: r.pay_pending, reg_m: r.reg_m, pend_m: r.pend_m, cons: r.construction_status,
        cust: person(customers[r.customer_id]),
        file: k ? { id: k.id, ref: k.reference, status: k.status, demand_date: k.demand_date || '', buyer: person(customers[k.customer_id]),
          pending: see.amount && bool(k.payment_pending) ? num(k.pending_amount) : '', pp: bool(k.payment_pending) } : null,
        reg: d ? { ref: d.reference, no: d.registry_no || '', date: d.registry_date || '', buyer: person(customers[d.customer_id]) } : null,
      };
    });
    return {
      view: meta.view, base: meta.base, texts: meta.texts, not_on_map: meta.not_on_map, see: see, watermark: str(setting('map_watermark', 'Royal City')) === '-' ? '' : setting('map_watermark', 'Royal City'),
      shapes: shapes.map(function (s) { return { no: s.plot_no, kind: s.kind, d: s.d, cx: num(s.cx), cy: num(s.cy), w: num(s.w), h: num(s.h), note: s.note }; }),
      plots: byNo,
      ctx: typeof MapContext !== 'undefined' ? MapContext.forProject(projectId) : null,
    };
  }

  return { view: view, importSeed: importSeed, maskRows: maskRows };
})();
