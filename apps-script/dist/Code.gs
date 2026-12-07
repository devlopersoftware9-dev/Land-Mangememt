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
 * RG2 (Royal City): Royal Garden sits behind it; Royal Garden (turned 180°) lies past the far end of Royal City's Street 21;
 * a bridge over the kacha road joins Street 21 to Royal Garden's Street 2 (beyond its Street 11).
 * Royal Garden's own entrance (its 90 ft road) opens onto the main road on its far side. Drawing taken from Map_RG_basic_23-02-19.pdf.
 */
var MapContext = (function () {
  var DATA = { RG2: {"name":"Royal Garden","lines":"M148.8,1423.0L140.0,1432.1M-172.6,1433.6L-172.6,1435.5M-84.1,1431.9L-84.0,1433.6M229.4,1327.8L229.4,1329.6M260.8,1250.9L259.0,1250.9M191.4,1738.4L156.5,1738.4M36.7,1679.1L-210.4,1679.1M96.8,1729.4L87.9,1738.4M85.1,1558.3L40.7,1558.3M-183.5,1505.2L-211.0,1505.2M-184.2,1451.4L-211.3,1451.4M176.3,1786.4L-210.1,1786.4M211.2,1261.9L215.9,1266.4M356.4,1296.2L358.0,1399.4M29.2,1763.2L27.3,1763.2M187.1,1455.7L191.4,1739.5M238.6,1266.3L240.6,1395.3M284.5,1411.8L282.6,1411.8M-96.7,1266.3L-95.8,1325.9M4.0,1425.7L4.1,1427.5M316.9,1338.0L316.9,1339.9M-103.1,1396.3L-97.1,1402.2M-10.0,1295.5L-6.4,1527.0M398.6,1329.3L398.6,1331.2M118.1,1498.8L118.1,1500.7M116.1,1350.5L116.1,1352.4M-130.1,1396.6L-127.9,1533.1M120.3,1629.6L120.3,1631.5M19.7,1251.6L17.8,1251.6M-185.3,1379.4L-183.0,1532.0M-43.0,1296.0L-39.3,1533.1M439.9,1399.1L410.1,1399.2M-118.2,1203.1L437.5,1200.7M383.4,1399.2L332.6,1399.5M400.6,1421.9L148.8,1423.0M327.9,1395.0L332.6,1399.5M387.9,1394.7L383.4,1399.2M240.6,1395.3L245.1,1399.8M213.4,1239.2L213.2,1201.7M143.3,1262.2L211.2,1261.9M300.9,1399.7L245.1,1399.8M291.2,1238.9L291.0,1201.4M213.4,1400.0L148.4,1400.3M-118.1,1263.3L-99.7,1263.3M-117.9,1284.3L-96.4,1284.3M139.0,1368.1L182.7,1367.5M-117.9,1302.1L-96.1,1301.9M386.3,1295.7L387.9,1394.7M-211.6,1325.6L-209.8,1845.7M87.9,1738.4L-210.1,1738.4M274.9,1370.7L240.1,1371.2M192.2,1786.2L192.2,1786.2M84.6,1531.4L22.4,1531.4M57.1,1239.8L56.9,1202.3M35.9,1634.9L-210.5,1634.8M94.1,1567.3L85.1,1558.3M34.8,1564.4L40.7,1558.3M216.8,1328.5L182.1,1329.2M-185.0,1397.5L-211.5,1397.5M217.1,1349.6L182.4,1350.0M-70.4,1786.2L-70.4,1845.7M-184.9,1415.4L-211.3,1415.4M-184.5,1433.3L-211.3,1433.3M326.9,1318.9L386.6,1318.0M-136.3,1786.2L-136.3,1845.7M-183.6,1487.2L-211.2,1487.2M136.9,1202.0L137.6,1239.5M61.3,1786.2L61.3,1845.7M187.1,1455.7L191.4,1737.8M137.4,1268.3L139.3,1391.3M-183.9,1469.3L-211.2,1469.3M-103.4,1786.4L-103.4,1845.7M148.4,1400.3L139.3,1391.3M215.9,1266.4L217.9,1395.5M160.0,1786.4L160.0,1845.7M143.3,1262.2L137.4,1268.3M181.0,1262.1L183.2,1400.1M-62.2,1634.9L-62.2,1738.4M-7.1,1488.3L-72.9,1489.2M242.9,1261.9L238.6,1266.3M213.4,1400.0L217.9,1395.5M303.2,1266.1L305.2,1395.2M273.3,1261.8L275.3,1399.7M298.7,1261.6L303.2,1266.1M-197.5,1634.9L-197.5,1738.4M-4.6,1786.2L-4.6,1845.7M300.9,1399.7L305.2,1395.2M-169.3,1786.4L-169.3,1845.7M326.4,1296.5L327.9,1395.0M-96.0,1466.0L-161.8,1467.1M407.6,1239.5L410.5,1418.7M273.9,1306.0L303.8,1305.5M192.2,1790.9L193.1,1845.7M140.0,1432.1L144.6,1726.6M142.8,1612.8L189.5,1612.0M88.5,1202.1L89.1,1239.6M89.4,1268.3L93.5,1522.5M-95.7,1488.3L-161.5,1489.2M84.6,1531.4L93.5,1522.5M83.5,1262.5L89.4,1268.3M94.1,1567.3L96.8,1729.4M45.1,1262.5L49.3,1531.4M-75.9,1296.6L-72.3,1527.0M-99.7,1263.3L-96.7,1266.3M409.4,1350.6L439.4,1350.3M-162.7,1403.1L-160.9,1527.0M273.6,1289.9L303.7,1289.5M-97.1,1402.2L-95.0,1527.0M410.1,1399.2L440.0,1398.7M274.9,1370.7L304.9,1370.3M274.7,1354.5L304.6,1354.1M408.3,1286.0L438.6,1285.7M14.3,1399.1L47.3,1398.6M14.7,1421.2L47.6,1420.7M-112.2,1240.6L-112.0,1263.3M437.5,1200.7L440.7,1454.6M174.4,1239.3L174.3,1201.8M46.9,1379.4L91.3,1378.7M-118.1,1240.6L395.2,1238.4M18.1,1262.7L83.5,1262.5M242.9,1261.9L298.7,1261.6M408.0,1261.1L438.3,1261.0M193.9,1239.3L193.8,1201.7M46.2,1324.3L90.4,1323.7M232.8,1239.2L232.7,1201.5M48.7,1489.5L93.0,1488.9M310.7,1238.9L310.5,1201.2M252.3,1239.0L252.1,1201.5M271.7,1239.0L271.6,1201.4M369.0,1238.6L368.9,1201.0M37.6,1240.0L37.5,1202.3M330.1,1238.7L330.0,1201.2M349.6,1238.7L349.4,1201.0M18.1,1240.0L18.0,1202.4M-59.7,1240.3L-59.8,1202.8M-1.3,1240.1L-1.5,1202.6M-20.8,1240.1L-20.9,1202.6M-40.2,1240.3L-40.4,1202.8M-79.1,1240.4L-79.3,1202.9M-98.6,1240.4L-98.8,1202.9M138.6,1342.7L182.2,1342.1M137.9,1291.8L181.5,1291.2M138.2,1317.3L181.9,1316.6M409.1,1334.5L439.3,1334.1M-12.4,1533.1L-66.2,1533.1M217.4,1370.4L182.7,1371.0M274.2,1328.8L239.5,1329.3M274.5,1349.7L239.8,1350.3M96.3,1699.8L37.0,1700.8M-72.3,1527.0L-66.2,1533.1M273.9,1307.8L239.2,1308.3M216.5,1307.7L181.8,1308.1M273.6,1286.8L238.9,1287.4M216.2,1286.7L181.5,1287.3M190.9,1702.5L190.9,1711.0M327.0,1335.1L386.9,1334.1M327.6,1367.3L387.4,1366.4M327.3,1351.1L387.1,1350.2M407.6,1239.5L414.8,1231.9M-37.6,1786.4L-37.6,1845.7M28.3,1786.4L28.3,1845.7M-183.3,1786.2L-183.3,1845.7M-95.0,1527.0L-100.9,1533.1M395.2,1238.4L408.4,1224.7M127.1,1786.4L127.1,1845.7M94.1,1786.4L94.1,1845.7M280.9,1422.4L281.1,1455.3M351.5,1422.1L351.6,1455.1M160.0,1777.4L160.0,1777.4M3.7,1634.9L3.7,1738.4M-95.0,1634.8L-95.0,1738.4M-29.2,1634.9L-29.2,1738.4M-160.9,1634.8L-160.9,1738.4M-128.0,1634.8L-128.0,1738.4M-9.1,1355.3L-74.9,1356.4M-42.6,1329.5L-75.4,1329.9M227.8,1422.7L228.0,1455.6M-8.5,1399.7L-74.3,1400.6M45.7,1296.8L89.9,1296.2M-8.8,1377.4L-74.6,1378.5M-8.0,1421.8L-73.9,1422.9M-7.7,1443.9L-73.5,1445.0M-7.4,1466.2L-73.2,1467.1M-96.7,1421.8L-162.6,1422.9M-211.6,1325.6L-95.8,1325.7M-96.3,1443.9L-162.1,1445.0M144.2,1708.7L191.3,1707.9M143.3,1641.9L189.9,1641.3M143.8,1675.4L190.5,1674.6M142.4,1583.5L189.1,1582.9M141.9,1554.4L188.6,1553.6M141.4,1525.2L188.1,1524.5M140.5,1466.9L187.2,1466.2M141.0,1496.0L187.7,1495.3M-118.2,1203.1L-117.8,1325.7M408.1,1269.8L438.5,1269.5M-69.2,1258.3L-17.7,1258.2M408.6,1302.2L438.9,1301.8M408.7,1318.4L439.1,1318.0M409.5,1366.8L439.6,1366.5M409.8,1383.0L439.9,1382.7M274.4,1338.3L304.3,1337.9M274.2,1322.2L304.1,1321.7M13.3,1332.6L46.2,1332.1M13.0,1310.5L45.9,1310.0M13.6,1354.7L46.6,1354.2M13.9,1377.0L46.9,1376.3M15.0,1443.4L47.9,1442.8M15.3,1465.5L48.3,1465.1M15.7,1487.6L48.7,1487.2M46.5,1351.9L90.8,1351.1M47.4,1407.0L91.6,1406.2M47.9,1434.4L92.1,1433.8M48.2,1462.0L92.6,1461.3M95.2,1634.0L35.9,1634.9M94.7,1601.0L35.4,1601.9M95.7,1666.8L36.5,1667.8M-100.9,1533.1L-154.8,1533.1M-6.4,1527.0L-12.4,1533.1M-160.9,1527.0L-154.8,1533.1M414.8,1231.9L438.0,1231.9M400.6,1232.8L407.6,1239.5M369.2,1422.1L369.4,1454.9M333.9,1422.3L334.0,1455.1M316.3,1422.3L316.3,1455.3M298.5,1422.3L298.7,1455.3M263.2,1422.6L263.3,1455.4M245.6,1422.6L245.7,1455.4M210.3,1422.7L210.4,1455.6M206.2,1815.8L206.7,1845.4M-5.0,1303.0L-5.0,1303.0M400.6,1421.9L403.3,1424.9M333.1,1256.6L378.1,1256.5M-211.5,1379.9L-106.9,1378.4M-103.1,1396.3L-157.0,1397.0M-157.0,1397.0L-162.7,1403.1M412.9,1424.9L410.5,1418.7M146.9,1759.4L179.3,1759.4M-159.3,1768.3L46.6,1768.3M403.3,1424.9L412.9,1424.9M123.4,1524.8L122.0,1435.2M110.0,1431.9L111.4,1521.6M112.2,1568.3L114.7,1729.7M126.7,1731.3L124.0,1564.7M-204.6,1738.4L-204.6,1786.4M-159.3,1756.3L94.0,1756.3M146.9,1765.4L179.3,1765.4M-9.4,1333.2L-42.4,1333.7M-210.1,1738.4L37.6,1738.4M109.4,1392.1L107.5,1268.6M119.5,1268.3L121.4,1388.5M37.6,1738.4L36.7,1679.1M193.1,1845.7L-209.8,1845.7M407.8,1253.7L438.3,1253.3M275.0,1741.1L275.0,1741.1M186.4,1455.7L191.7,1737.8M-73.1,1624.2L-74.9,1624.2M-204.6,1615.9L-204.6,1634.8M-12.5,1568.1L-9.3,1564.4M-185.5,1554.9L-211.0,1554.9M-185.0,1585.4L-210.7,1585.4M3.7,1580.7L-15.3,1565.9M-1.8,1576.5L1.5,1572.8M-0.1,1566.6L4.3,1561.6M-183.0,1532.0L-211.0,1532.0M-18.1,1615.8L-19.2,1549.9M17.5,1603.8L16.9,1561.7M-19.2,1550.1L-155.4,1550.1M-167.4,1562.4L-166.8,1604.2M-18.1,1615.8L-154.8,1615.9M193.1,1845.7L-209.8,1845.7M-171.6,1432.1L-171.0,1431.4L-170.8,1430.7L-170.8,1429.6L-171.2,1428.8L-171.6,1428.3L-172.1,1428.3L-172.7,1428.6L-172.9,1428.9L-173.2,1429.4L-173.6,1431.0L-174.0,1431.6L-174.1,1431.8L-174.7,1432.1L-175.5,1432.1L-176.0,1431.6L-176.3,1430.8L-176.3,1429.7L-176.1,1428.9L-175.5,1428.5M-170.7,1434.4L-175.2,1434.4L-176.0,1434.7L-176.1,1435.3L-176.1,1435.8M-175.7,1437.7L-175.8,1437.4L-176.1,1437.7L-175.8,1437.8M-171.2,1447.9L-170.7,1447.8L-170.4,1447.0L-170.4,1446.4L-170.7,1445.6L-171.5,1445.1L-172.9,1444.8L-174.1,1445.0L-175.2,1445.1L-175.7,1445.8L-176.0,1446.5L-176.0,1446.9L-175.7,1447.6L-175.0,1448.1L-174.3,1448.4L-174.1,1448.4L-173.3,1448.1L-172.7,1447.5L-172.6,1446.7L-172.6,1446.5L-172.9,1445.6L-173.3,1445.1L-174.1,1445.0M-83.0,1430.2L-82.6,1429.7L-82.3,1428.9L-82.3,1427.9L-82.6,1427.1L-83.2,1426.6L-83.7,1426.6L-84.1,1426.9L-84.4,1427.1L-84.8,1427.7L-85.2,1429.3L-85.4,1429.7L-85.7,1430.0L-86.2,1430.4L-86.9,1430.4L-87.6,1429.9L-87.9,1429.1L-87.9,1428.0L-87.6,1427.2L-87.1,1426.6M-82.3,1432.5L-86.6,1432.7L-87.4,1433.0L-87.7,1433.5L-87.7,1434.1M-87.1,1435.8L-87.4,1435.6L-87.7,1435.8L-87.4,1436.1M-82.0,1446.2L-82.0,1443.6L-84.3,1443.4L-84.1,1443.6L-83.8,1444.4L-83.8,1445.3L-84.0,1446.1L-84.6,1446.5L-85.4,1446.9L-85.8,1446.9L-86.6,1446.5L-87.1,1446.1L-87.4,1445.3L-87.4,1444.5L-87.2,1443.7L-86.9,1443.4L-86.5,1443.1M230.3,1326.2L231.0,1325.6L231.1,1324.8L231.1,1323.7L230.8,1322.9L230.3,1322.5L229.7,1322.5L229.2,1322.8L228.9,1323.1L228.8,1323.6L228.3,1325.1L228.0,1325.7L227.7,1325.9L227.2,1326.2L226.4,1326.2L226.0,1325.7L225.7,1325.0L225.7,1323.9L225.8,1323.1L226.3,1322.6M231.3,1328.5L226.8,1328.5L226.0,1328.8L225.7,1329.5L225.7,1329.9M226.3,1331.8L226.0,1331.5L225.8,1331.8L226.0,1332.0M231.4,1340.4L231.3,1339.6L230.6,1339.3L230.2,1339.3L229.7,1339.6L229.4,1340.1L229.1,1341.1L228.9,1341.9L228.5,1342.5L227.8,1342.7L227.1,1342.7L226.6,1342.5L226.3,1342.2L226.0,1341.5L226.0,1340.4L226.3,1339.6L226.4,1339.4L227.1,1339.1L227.8,1339.1L228.3,1339.3L228.9,1339.9L229.1,1340.7L229.4,1341.6L229.7,1342.2L230.2,1342.4L230.8,1342.4L231.3,1342.1L231.6,1341.3L231.4,1340.4M262.4,1251.9L263.0,1252.4L263.8,1252.7L264.7,1252.7L265.5,1252.4L266.1,1251.9L266.1,1251.5L265.8,1250.9L265.5,1250.7L265.1,1250.4L263.5,1249.8L263.0,1249.6L262.7,1249.3L262.4,1248.8L262.4,1248.1L263.0,1247.4L263.8,1247.3L264.7,1247.3L265.5,1247.4L266.1,1248.1M260.1,1252.7L260.1,1248.2L259.8,1247.4L259.3,1247.3L258.8,1247.3M257.0,1247.7L257.1,1247.4L257.0,1247.3L256.6,1247.4M249.6,1251.6L249.0,1251.9L248.2,1252.7L248.2,1247.3M245.4,1251.6L244.8,1251.9L244.0,1252.7L244.0,1247.3M30.8,1764.3L31.2,1764.7L32.0,1765.1L33.1,1765.1L33.9,1764.7L34.3,1764.3L34.3,1763.7L34.2,1763.2L33.9,1762.9L33.4,1762.7L31.8,1762.1L31.2,1761.9L31.1,1761.6L30.8,1761.0L30.8,1760.2L31.2,1759.8L32.0,1759.4L33.1,1759.4L33.9,1759.8L34.3,1760.2M28.4,1765.1L28.4,1760.5L28.1,1759.8L27.6,1759.4L27.0,1759.4M25.2,1760.1L25.5,1759.8L25.2,1759.4L25.0,1759.8M17.8,1764.0L17.4,1764.3L16.6,1765.1L16.6,1759.4M286.1,1412.9L286.5,1413.4L287.3,1413.7L288.4,1413.7L289.2,1413.4L289.8,1412.9L289.8,1412.4L289.5,1411.8L289.2,1411.7L288.7,1411.4L287.2,1410.7L286.5,1410.6L286.4,1410.3L286.1,1409.8L286.1,1409.0L286.5,1408.4L287.3,1408.2L288.4,1408.2L289.2,1408.4L289.8,1409.0M283.7,1413.7L283.7,1409.2L283.4,1408.4L283.0,1408.2L282.3,1408.2M280.6,1408.7L280.8,1408.4L280.6,1408.2L280.3,1408.4M273.1,1413.7L269.6,1413.7L272.2,1408.2M5.1,1424.1L5.5,1423.7L5.9,1422.9L5.7,1421.8L5.5,1421.0L4.9,1420.5L4.4,1420.5L4.0,1420.7L3.7,1421.0L3.4,1421.6L2.9,1423.2L2.7,1423.7L2.4,1424.0L2.0,1424.3L1.2,1424.3L0.6,1423.8L0.2,1423.0L0.2,1421.9L0.6,1421.2L1.0,1420.5M5.9,1426.5L1.5,1426.6L0.7,1426.9L0.4,1427.4L0.4,1428.0M1.0,1429.7L0.7,1429.6L0.4,1429.7L0.7,1430.0M0.7,1439.7L6.2,1439.7L2.4,1437.0L2.6,1441.1M317.8,1336.5L318.4,1335.9L318.6,1335.1L318.6,1334.0L318.3,1333.2L317.8,1332.7L317.2,1332.7L316.7,1333.1L316.4,1333.4L316.3,1333.8L315.8,1335.4L315.5,1336.0L315.2,1336.2L314.7,1336.5L313.9,1336.5L313.5,1336.0L313.2,1335.2L313.2,1334.1L313.3,1333.4L313.8,1332.9M318.8,1338.8L314.2,1338.8L313.5,1339.1L313.2,1339.6L313.2,1340.2M313.8,1342.1L313.5,1341.8L313.3,1342.1L313.5,1342.2M317.2,1352.7L316.4,1352.5L315.8,1351.9L315.6,1351.1L315.6,1351.0L315.8,1350.2L316.3,1349.6L317.0,1349.2L317.4,1349.2L318.1,1349.6L318.8,1350.0L318.9,1350.8L319.1,1351.1L318.8,1351.9L318.3,1352.4L317.2,1352.7L316.0,1352.7L314.6,1352.5L313.8,1352.0L313.5,1351.3L313.5,1350.6L313.8,1349.9L314.2,1349.6M399.6,1327.8L400.0,1327.1L400.3,1326.4L400.3,1325.3L400.0,1324.5L399.6,1324.0L398.9,1324.0L398.5,1324.3L398.2,1324.6L398.0,1325.1L397.4,1326.7L397.2,1327.3L396.9,1327.4L396.4,1327.8L395.7,1327.8L395.0,1327.3L394.9,1326.5L394.7,1325.4L395.0,1324.6L395.5,1324.2M400.5,1330.1L396.0,1330.1L395.2,1330.4L394.9,1331.0L394.9,1331.5M395.5,1333.4L395.2,1333.1L395.0,1333.4L395.2,1333.5M399.6,1340.5L399.9,1341.1L400.6,1341.9L395.2,1341.9M400.8,1346.3L400.5,1345.5L399.7,1345.0L398.5,1344.7L397.7,1344.9L396.3,1345.0L395.5,1345.7L395.4,1346.4L395.4,1346.9L395.5,1347.7L396.4,1348.3L397.7,1348.5L398.5,1348.5L399.9,1348.2L400.5,1347.7L400.8,1346.9L400.8,1346.3M119.2,1497.3L119.6,1496.7L119.8,1495.9L119.8,1495.0L119.6,1494.2L119.0,1493.6L118.6,1493.6L117.9,1493.9L117.8,1494.2L117.5,1494.6L117.0,1496.4L116.7,1496.8L116.5,1497.1L115.9,1497.3L115.1,1497.4L114.7,1496.8L114.4,1496.0L114.4,1495.0L114.5,1494.2L115.1,1493.7M120.0,1499.6L115.4,1499.8L114.7,1499.9L114.5,1500.6L114.5,1501.0M115.0,1502.9L114.8,1502.6L114.5,1502.9L114.8,1503.2M118.9,1510.4L119.2,1510.4L119.6,1510.7L120.0,1511.0L120.3,1511.5L120.3,1512.5L120.0,1513.0L119.8,1513.3L119.2,1513.5L118.7,1513.6L118.2,1513.3L117.3,1512.9L114.7,1510.2L114.8,1513.9M117.0,1348.9L117.6,1348.3L117.8,1347.5L117.8,1346.4L117.5,1345.7L117.0,1345.2L116.4,1345.2L115.9,1345.5L115.6,1345.8L115.4,1346.3L115.0,1347.8L114.7,1348.5L114.4,1348.6L113.9,1348.9L113.1,1348.9L112.6,1348.5L112.3,1347.7L112.3,1346.6L112.5,1345.8L113.0,1345.4M117.9,1351.3L113.4,1351.3L112.6,1351.6L112.3,1352.2L112.3,1352.7M113.0,1354.5L112.6,1354.2L112.5,1354.5L112.8,1354.7M116.8,1362.0L117.2,1362.0L117.6,1362.3L117.9,1362.5L118.1,1363.1L118.2,1364.0L117.9,1364.7L117.6,1365.0L117.2,1365.1L116.7,1365.1L116.1,1365.0L115.3,1364.5L112.6,1361.9L112.6,1365.6M121.4,1628.1L121.8,1627.6L122.0,1626.8L122.0,1625.7L121.7,1624.9L121.2,1624.5L120.7,1624.5L120.1,1624.6L120.0,1624.9L119.6,1625.6L119.2,1627.1L118.9,1627.6L118.7,1627.9L118.1,1628.2L117.3,1628.2L116.8,1627.7L116.5,1626.8L116.5,1625.9L116.7,1625.1L117.3,1624.5M122.1,1630.4L117.6,1630.5L116.8,1630.9L116.7,1631.3L116.7,1632.0M117.2,1633.7L117.0,1633.5L116.7,1633.7L117.0,1634.0M121.1,1641.3L121.4,1641.3L121.8,1641.4L122.1,1641.8L122.5,1642.2L122.5,1643.3L122.1,1643.8L122.0,1644.1L121.4,1644.4L120.9,1644.4L120.4,1644.1L119.5,1643.6L116.8,1641.1L117.0,1644.7M21.3,1252.7L21.9,1253.2L22.7,1253.5L23.6,1253.5L24.4,1253.2L25.0,1252.7L25.0,1252.1L24.7,1251.6L24.4,1251.3L23.9,1251.2L22.4,1250.5L21.9,1250.4L21.6,1250.1L21.3,1249.6L21.3,1248.8L21.9,1248.2L22.7,1247.9L23.6,1247.9L24.4,1248.2L25.0,1248.8M18.9,1253.5L18.9,1249.0L18.6,1248.2L18.1,1247.9L17.7,1247.9M15.8,1248.5L16.0,1248.2L15.8,1247.9L15.5,1248.2M8.5,1252.4L7.9,1252.7L7.1,1253.5L7.1,1247.9M4.3,1252.4L3.7,1252.7L2.9,1253.5L2.9,1247.9M144.6,1726.7L156.5,1738.4M206.2,1815.9L176.2,1786.4M18.1,1262.7L12.2,1268.6L16.3,1525.5L22.4,1531.4M40.7,1558.3L34.8,1564.4L37.6,1738.4M440.2,1424.7L440.7,1454.6L403.4,1454.8L403.3,1424.9L440.2,1424.7M438.0,1231.9L414.8,1231.9L407.6,1239.5L400.6,1232.8L408.4,1224.7L408.1,1200.9L437.5,1200.7L438.0,1231.9M-75.9,1296.6L-80.7,1291.8L-81.0,1270.5M-69.2,1258.5L-77.6,1262.1L-81.0,1270.6M-5.8,1270.1L-17.8,1258.3M-5.7,1269.8L-5.4,1291.0L-10.0,1295.5L-75.9,1296.6M440.7,1454.6L187.1,1455.7L186.6,1422.9M389.9,1268.3L377.9,1256.6M390.1,1268.3L390.4,1291.3L386.3,1295.7L326.4,1296.6L321.6,1291.8L321.2,1268.9M333.1,1256.8L324.7,1260.3L321.3,1268.9M-107.1,1378.4L-98.7,1374.7L-95.3,1366.3M-95.2,1366.2L-95.8,1325.7L-211.6,1325.6L-211.5,1379.9M212.9,1782.4L179.2,1765.4M146.8,1759.4L143.8,1762.5L146.8,1765.5M-172.3,1758.2L-175.7,1762.5L-172.3,1766.8M-172.3,1766.8L-159.4,1768.5M121.6,1525.9L122.8,1525.9L123.4,1524.9M122.0,1435.2L120.9,1434.1M111.8,1431.0L110.6,1431.0L110.0,1432.0M111.4,1521.7L112.4,1522.8M113.2,1567.2L112.2,1568.4M114.7,1729.8L115.0,1730.6L115.9,1731.0M124.9,1732.5L115.8,1731.0M124.9,1732.4L126.0,1732.3L126.5,1731.3M124.0,1564.8L123.4,1563.7L122.2,1563.8M95.0,1757.4L93.9,1756.5M217.7,1778.9L179.2,1759.4M121.5,1525.9L112.3,1522.8M113.0,1567.1L122.1,1563.7M111.7,1430.8L120.9,1434.0M120.2,1389.6L111.1,1393.0M105.8,1545.0L114.7,1554.0L123.7,1545.0L114.7,1536.1L105.8,1545.0M109.7,1411.7L118.6,1420.7L127.6,1411.7L118.6,1402.8L109.7,1411.7M109.1,1754.7L121.0,1766.6L132.9,1754.7L121.0,1742.8L109.1,1754.7M212.9,1782.5L217.1,1783.1L217.8,1778.9M-159.4,1756.5L-172.3,1758.1M36.7,1679.1L3.7,1679.1L3.7,1738.4M109.4,1392.2L110.0,1393.2L111.2,1393.1M119.3,1268.4L113.3,1262.5L107.4,1268.6M120.2,1389.7L121.2,1388.5M46.6,1768.3L72.2,1767.9L97.5,1766.8M97.5,1766.8L98.5,1766.1L98.4,1765.0M95.2,1757.4L98.6,1765.0M-71.5,1625.3L-70.9,1625.7L-70.1,1626.0L-69.0,1626.0L-68.3,1625.7L-67.8,1625.3L-67.8,1624.8L-68.1,1624.2L-68.3,1624.0L-68.9,1623.7L-70.4,1623.2L-70.9,1622.9L-71.2,1622.6L-71.5,1622.1L-71.5,1621.4L-70.9,1620.7L-70.1,1620.6L-69.0,1620.6L-68.3,1620.7L-67.8,1621.4M-73.9,1626.0L-73.9,1621.5L-74.0,1620.7L-74.6,1620.6L-75.1,1620.6M-77.0,1621.1L-76.7,1620.7L-77.0,1620.6L-77.3,1620.7M-84.9,1626.0L-87.7,1626.0L-86.2,1624.0L-86.9,1624.0L-87.4,1623.7L-87.7,1623.4L-88.0,1622.6L-88.0,1622.1L-87.7,1621.4L-87.2,1620.7L-86.5,1620.6L-85.7,1620.6L-84.9,1620.7L-84.6,1621.1L-84.3,1621.5M-184.5,1611.7L-188.7,1615.9L-210.7,1615.9M-3.9,1554.6L-4.1,1553.6L-5.0,1553.7M14.4,1567.3L14.4,1567.7L14.1,1567.5L14.4,1567.3L14.4,1567.3M-4.1,1554.9L-5.2,1554.0L-5.0,1553.8L-5.2,1553.6L-5.0,1553.5L-3.6,1554.6L-3.8,1554.7L-4.0,1554.7L-4.1,1554.9M14.3,1568.6L14.1,1567.6L13.2,1567.8M-3.8,1553.3L-3.8,1553.6L-4.1,1553.5L-3.8,1553.3L-3.8,1553.3M-4.3,1568.4L-7.5,1572.2L-15.3,1565.9L-9.6,1559.1L-5.0,1554.1M4.1,1569.9L4.7,1564.4M4.6,1562.3L4.9,1564.4M4.6,1562.3L4.9,1561.5M4.9,1561.5L5.1,1561.1L4.7,1560.8L4.3,1561.0M4.3,1561.0L3.6,1561.4M1.2,1561.4L3.6,1561.4M1.2,1561.4L-4.4,1563.3M3.8,1561.7L4.2,1562.1L4.6,1561.7L4.2,1561.3L3.8,1561.7M2.1,1568.5L4.6,1563.0M4.6,1563.0L4.0,1561.9L2.8,1561.6M2.8,1561.5L-2.3,1564.8M-14.7,1566.6L-8.8,1559.7L-4.3,1554.7M14.1,1568.9L13.0,1568.0L13.2,1567.8L13.0,1567.8L13.2,1567.7L14.6,1568.7L14.4,1568.9L14.3,1568.7L14.1,1568.9M8.7,1573.4L13.2,1568.1L2.9,1580.1M-9.6,1559.1L9.4,1574.0L13.9,1568.7L3.7,1580.7L-4.3,1574.7L-1.2,1570.9L-4.3,1568.4M-0.5,1567.3L-4.3,1568.7M-1.3,1571.0L-0.6,1567.1M-10.0,1570.1L-6.9,1566.6L-9.4,1564.5M-6.9,1566.6L-7.2,1564.3L-9.5,1564.5M0.7,1578.6L4.0,1575.0L1.3,1572.9M3.8,1575.0L3.5,1572.7L1.2,1573.0M5.4,1615.9L13.9,1612.4L17.4,1603.8M16.7,1561.9L4.9,1550.2M4.9,1550.1L-19.2,1549.9L-18.1,1615.8L5.5,1615.9M-155.5,1550.1L-167.6,1562.5M-166.8,1604.4L-163.3,1612.6L-154.9,1615.9M-184.5,1611.7L-185.5,1554.9L-183.0,1532.0","ghost":"M456.1,1842.0L236.1,1845.4M408.4,1793.2L381.3,1793.7M408.1,1775.3L381.0,1775.6M220.8,1501.5L187.8,1502.1M221.8,1557.2L188.9,1557.7M222.6,1613.0L190.0,1613.4M223.2,1650.0L190.6,1650.5M223.5,1668.5L191.1,1669.0M329.0,1704.8L328.7,1686.4M329.2,1716.9L329.2,1715.2M325.5,1704.8L325.1,1686.6M327.5,1718.8L325.6,1718.8M327.3,1715.2L329.2,1715.2M327.5,1718.8L329.2,1718.8M339.6,1718.7L358.0,1718.4M241.4,1870.6L226.3,1870.8M450.5,1480.0L421.5,1480.5M403.6,1480.8L335.7,1481.9M311.8,1482.2L238.6,1483.3M220.5,1483.6L187.5,1484.1M450.8,1497.9L421.8,1498.4M403.9,1498.7L336.0,1499.8M377.0,1523.1L336.3,1523.8M403.9,1498.7L376.7,1499.2M187.1,1455.7L192.3,1737.8M450.1,1454.6L450.5,1480.0M452.6,1658.1L424.3,1658.6M450.1,1454.6L450.5,1480.0M453.0,1676.0L424.6,1676.5M421.2,1454.8L421.5,1480.5M421.8,1498.4L424.9,1704.2M425.2,1720.7L427.1,1842.4M454.7,1792.3L426.3,1792.8M403.1,1454.9L403.6,1480.8M454.2,1756.3L425.9,1756.8M403.9,1498.7L407.0,1704.7M407.3,1721.3L409.1,1828.9M380.1,1721.8L381.8,1829.3M350.8,1764.9L351.9,1829.8M321.1,1770.5L322.0,1830.3M290.9,1759.4L292.0,1830.7M335.3,1455.1L335.7,1481.9M376.7,1499.2L379.9,1705.1M405.6,1614.8L378.5,1615.3M311.3,1455.3L311.8,1482.2M336.0,1499.8L338.5,1664.8M405.2,1578.9L377.9,1579.3M312.1,1500.1L314.6,1665.1M271.3,1500.7L275.0,1741.1M238.1,1455.6L238.6,1483.3M404.2,1525.0L377.1,1525.5M238.7,1501.3L242.5,1738.6M377.4,1547.0L336.7,1547.7M220.1,1455.7L220.5,1483.6M220.8,1501.5L224.4,1734.1M378.2,1594.9L337.4,1595.5M407.0,1704.7L379.9,1705.1M271.3,1500.7L238.7,1501.3M406.6,1668.7L379.3,1669.2M274.5,1710.3L242.0,1710.7M312.4,1524.1L271.7,1524.7M312.8,1548.0L272.1,1548.7M313.5,1596.0L272.8,1596.6M274.7,1715.9L274.7,1715.9M318.0,1691.4L318.8,1691.4M323.0,1691.3L323.6,1691.3M310.7,1693.9L311.3,1693.9M315.6,1693.9L316.3,1693.9M320.6,1693.8L321.2,1693.8M308.3,1696.6L309.0,1696.4M313.2,1696.4L313.8,1696.4M318.1,1696.4L318.8,1696.2M323.1,1696.2L323.7,1696.2M305.8,1699.0L306.5,1699.0M310.8,1698.9L311.4,1698.9M315.6,1698.9L316.4,1698.9M320.6,1698.7L321.2,1698.7M303.3,1701.5L304.1,1701.5M308.3,1701.4L309.0,1701.4M313.3,1701.4L313.9,1701.4M318.1,1701.2L318.9,1701.2M323.1,1701.2L323.7,1701.2M305.8,1703.9L306.6,1703.9M310.8,1703.9L311.4,1703.9M315.8,1703.7L316.4,1703.7M320.8,1703.7L321.4,1703.7M303.5,1706.4L304.1,1706.4M308.5,1706.4L309.1,1706.4M313.3,1706.2L313.9,1706.2M318.3,1706.2L318.9,1706.2M301.0,1709.0L301.6,1708.9M306.0,1708.9L306.6,1708.9M311.0,1708.9L311.6,1708.9M315.8,1708.7L316.6,1708.7M299.1,1711.5L299.3,1711.5M303.5,1711.3L304.1,1711.3M308.5,1711.3L309.1,1711.3M313.5,1711.2L314.1,1711.2M301.2,1713.8L301.8,1713.8M306.0,1713.8L306.8,1713.8M311.0,1713.7L311.6,1713.7M320.8,1689.1L320.9,1689.4M323.0,1691.3L323.4,1691.7M318.0,1691.4L318.4,1691.9M320.6,1693.8L321.1,1694.2M323.1,1696.2L323.6,1696.7M313.5,1691.9L313.6,1691.9M315.6,1693.9L316.1,1694.4M318.1,1696.4L318.6,1696.7M320.6,1698.7L321.1,1699.2M323.1,1701.2L323.6,1701.7M310.7,1693.9L311.1,1694.4M313.2,1696.4L313.6,1696.9M315.6,1698.9L316.1,1699.4M318.1,1701.2L318.6,1701.7M320.8,1703.7L321.2,1704.2M308.3,1696.6L308.8,1696.9M310.8,1698.9L311.3,1699.4M313.3,1701.4L313.8,1701.8M315.8,1703.7L316.3,1704.2M318.3,1706.2L318.8,1706.7M305.8,1699.0L306.3,1699.5M308.3,1701.4L308.8,1701.8M310.8,1703.9L311.3,1704.3M313.3,1706.2L313.8,1706.7M315.8,1708.7L316.3,1709.2M303.3,1701.5L303.8,1702.0M305.8,1703.9L306.3,1704.3M308.5,1706.4L309.0,1706.8M311.0,1708.9L311.4,1709.2M313.5,1711.2L313.9,1711.7M303.5,1706.4L304.0,1706.8M306.0,1708.9L306.5,1709.3M308.5,1711.3L309.0,1711.8M311.0,1713.7L311.4,1714.1M301.0,1709.0L301.5,1709.3M303.5,1711.3L304.0,1711.8M306.0,1713.8L306.5,1714.3M301.2,1713.8L301.6,1714.3M303.3,1701.5L303.8,1701.1M305.8,1699.0L306.3,1698.6M308.3,1696.6L308.6,1695.9M310.7,1693.9L311.1,1693.4M301.0,1709.0L301.5,1708.5M303.5,1706.4L304.0,1705.9M305.8,1703.9L306.3,1703.4M308.3,1701.4L308.8,1700.9M310.8,1698.9L311.3,1698.4M313.2,1696.4L313.6,1695.9M315.6,1693.9L316.1,1693.4M318.0,1691.4L318.4,1691.0M301.2,1713.8L301.6,1713.4M303.5,1711.3L304.0,1710.9M306.0,1708.9L306.5,1708.4M308.5,1706.4L308.8,1705.9M310.8,1703.9L311.3,1703.4M313.3,1701.4L313.8,1700.9M315.6,1698.9L316.1,1698.4M318.1,1696.4L318.6,1695.9M320.6,1693.8L320.9,1693.3M323.0,1691.3L323.4,1690.8M306.0,1713.8L306.5,1713.4M308.5,1711.3L309.0,1710.9M311.0,1708.9L311.4,1708.4M313.3,1706.2L313.8,1705.7M315.8,1703.7L316.3,1703.2M318.1,1701.2L318.6,1700.8M320.6,1698.7L321.1,1698.3M323.1,1696.2L323.6,1695.8M311.0,1713.7L311.4,1713.2M313.5,1711.2L313.9,1710.7M315.8,1708.7L316.3,1708.2M318.3,1706.2L318.8,1705.7M320.8,1703.7L321.1,1703.2M323.1,1701.2L323.6,1700.8M299.0,1721.3L299.5,1721.3M303.7,1721.3L304.3,1721.3M308.6,1721.2L309.3,1721.2M313.6,1721.2L314.2,1721.2M301.3,1723.8L301.9,1723.8M306.1,1723.6L306.9,1723.6M311.1,1723.6L311.8,1723.6M316.1,1723.5L316.7,1723.5M303.8,1726.1L304.4,1726.1M308.6,1726.1L309.4,1726.1M313.6,1726.0L314.2,1726.0M318.6,1726.0L318.8,1726.0M301.3,1728.6L301.9,1728.6M306.3,1728.6L306.9,1728.6M311.3,1728.5L311.9,1728.5M316.1,1728.5L316.9,1728.5M321.1,1728.3L321.7,1728.3M303.8,1731.1L304.4,1731.1M308.8,1731.1L309.4,1731.0M313.8,1731.0L314.4,1731.0M318.6,1731.0L319.4,1731.0M323.6,1730.8L324.2,1730.8M306.3,1733.6L307.1,1733.6M311.3,1733.5L311.9,1733.5M316.3,1733.5L316.9,1733.5M321.2,1733.3L321.9,1733.3M308.8,1735.9L309.6,1735.9M313.8,1735.9L314.4,1735.9M318.8,1735.8L319.4,1735.8M323.7,1735.8L324.4,1735.8M311.4,1738.4L312.1,1738.4M316.3,1738.3L317.0,1738.3M321.2,1738.3L321.9,1738.3M313.9,1740.9L314.6,1740.8M318.8,1740.8L319.5,1740.8M323.7,1740.8L324.4,1740.6M316.4,1743.3L317.0,1743.3M321.4,1743.3L322.0,1743.3M324.4,1745.6L324.5,1745.6M311.4,1719.1L311.6,1719.1M313.6,1721.2L314.1,1721.6M316.1,1723.5L316.6,1724.0M318.6,1726.0L319.1,1726.4M321.1,1728.3L321.6,1728.8M323.6,1730.8L324.1,1731.3M306.6,1719.1L306.6,1719.1M308.6,1721.2L309.1,1721.6M311.1,1723.6L311.6,1724.1M313.6,1726.0L314.1,1726.4M316.1,1728.5L316.6,1728.9M318.6,1731.0L319.1,1731.4M321.2,1733.3L321.7,1733.8M323.7,1735.8L324.2,1736.3M301.6,1719.3L301.6,1719.3M303.7,1721.3L304.1,1721.8M306.1,1723.6L306.6,1724.1M308.6,1726.1L309.3,1726.6M311.3,1728.5L311.8,1728.9M313.8,1731.0L314.2,1731.4M316.3,1733.5L316.7,1733.9M318.8,1735.8L319.2,1736.3M321.2,1738.3L321.7,1738.7M323.7,1740.8L324.2,1741.1M299.0,1721.6L299.3,1721.8M301.3,1723.8L301.8,1724.3M303.8,1726.1L304.3,1726.6M306.3,1728.6L306.8,1729.1M308.8,1731.1L309.3,1731.4M311.3,1733.5L311.8,1733.9M313.8,1735.9L314.2,1736.4M316.3,1738.3L316.7,1738.7M318.8,1740.8L319.2,1741.2M321.4,1743.3L321.9,1743.7M301.3,1728.6L301.8,1729.1M303.8,1731.1L304.3,1731.6M306.3,1733.6L306.8,1734.1M308.8,1735.9L309.3,1736.4M311.4,1738.4L311.9,1738.9M313.9,1740.9L314.4,1741.2M316.4,1743.3L316.9,1743.7M299.0,1721.2L299.1,1720.8M301.3,1723.8L301.8,1723.3M303.7,1721.3L304.1,1720.8M301.3,1728.6L301.8,1728.2M303.8,1726.1L304.3,1725.7M306.1,1723.6L306.6,1723.2M308.6,1721.2L309.1,1720.7M303.8,1731.1L304.3,1730.6M306.3,1728.6L306.8,1728.2M308.6,1726.1L309.1,1725.7M311.1,1723.6L311.6,1723.2M313.6,1721.2L314.1,1720.7M306.3,1733.6L306.8,1733.1M308.8,1731.1L309.3,1730.6M311.3,1728.5L311.8,1728.0M313.6,1726.0L314.1,1725.5M316.1,1723.5L316.6,1723.0M308.8,1735.9L309.3,1735.5M311.3,1733.5L311.8,1733.0M313.8,1731.0L314.2,1730.5M316.1,1728.5L316.6,1728.0M318.6,1726.0L318.6,1725.8M311.4,1738.4L311.9,1738.0M313.8,1735.9L314.2,1735.5M316.3,1733.5L316.7,1733.0M318.6,1731.0L319.1,1730.5M321.1,1728.3L321.6,1728.0M313.9,1740.9L314.4,1740.3M316.3,1738.3L316.7,1737.8M318.8,1735.8L319.2,1735.3M321.2,1733.3L321.6,1732.8M323.6,1730.8L324.1,1730.3M316.4,1743.3L316.9,1742.8M318.8,1740.8L319.2,1740.3M321.2,1738.3L321.7,1737.8M323.7,1735.8L324.2,1735.3M321.4,1743.3L321.7,1742.8M323.7,1740.8L324.2,1740.1M323.9,1745.6L324.4,1745.1M314.2,1643.8L273.6,1644.4M343.2,1720.7L343.8,1720.7M348.2,1720.5L348.8,1720.5M353.0,1720.5L353.8,1720.5M340.7,1723.2L341.5,1723.2M345.7,1723.0L346.3,1723.0M350.7,1723.0L351.3,1723.0M338.4,1725.7L339.0,1725.7M343.4,1725.5L344.0,1725.5M348.2,1725.5L348.8,1725.5M353.2,1725.4L353.8,1725.4M335.9,1728.2L336.5,1728.2M340.9,1728.0L341.5,1728.0M345.8,1728.0L346.5,1728.0M350.7,1728.0L351.5,1727.8M333.5,1730.6L334.2,1730.6M338.4,1730.6L339.0,1730.6M343.4,1730.5L344.0,1730.5M348.3,1730.5L349.0,1730.5M331.1,1733.1L331.7,1733.1M336.0,1733.1L336.7,1733.1M340.9,1733.0L341.6,1733.0M345.8,1733.0L346.5,1733.0M350.8,1732.8L351.5,1732.8M333.5,1735.6L334.2,1735.6M338.5,1735.5L339.2,1735.5M343.5,1735.5L344.1,1735.5M348.3,1735.3L349.0,1735.3M331.1,1738.1L331.8,1738.1M336.0,1738.0L336.7,1738.0M341.0,1738.0L341.6,1738.0M346.0,1737.8L346.6,1737.8M333.7,1740.6L334.3,1740.5M338.5,1740.5L339.2,1740.5M343.5,1740.5L344.1,1740.3M331.2,1743.1L331.8,1743.1M336.2,1742.9L336.8,1742.9M356.0,1718.4L356.0,1718.4M351.0,1718.5L351.0,1718.5M353.0,1720.5L353.5,1721.0M346.0,1718.5L346.2,1718.5M348.2,1720.5L348.6,1721.0M350.7,1723.0L351.1,1723.5M353.2,1725.4L353.6,1725.8M341.2,1718.7L341.2,1718.7M343.2,1720.7L343.7,1721.2M345.7,1723.0L346.2,1723.5M348.2,1725.5L348.6,1726.0M350.7,1728.0L351.1,1728.3M340.7,1723.2L341.2,1723.6M343.4,1725.5L343.8,1726.0M345.8,1728.0L346.3,1728.5M348.3,1730.5L348.8,1731.0M350.8,1732.8L351.1,1733.1M338.4,1725.7L338.8,1726.1M340.9,1728.0L341.3,1728.5M343.4,1730.5L343.8,1731.0M345.8,1733.0L346.3,1733.5M348.3,1735.3L348.8,1735.8M335.9,1728.2L336.3,1728.6M338.4,1730.6L338.8,1731.1M340.9,1733.0L341.3,1733.5M343.5,1735.5L344.0,1735.9M346.0,1737.8L346.5,1738.3M333.5,1730.6L334.0,1731.1M336.0,1733.1L336.5,1733.6M338.5,1735.5L339.0,1735.9M341.0,1738.0L341.5,1738.4M343.5,1740.5L343.8,1740.6M331.1,1733.1L331.5,1733.6M333.5,1735.6L334.0,1736.1M336.0,1738.0L336.5,1738.4M338.5,1740.5L339.0,1740.9M331.1,1738.1L331.5,1738.6M333.7,1740.6L334.2,1740.9M336.2,1742.9L336.7,1743.4M331.2,1743.1L331.7,1743.6M331.1,1733.1L331.5,1732.7M333.5,1730.6L333.9,1730.2M335.9,1728.2L336.3,1727.7M338.4,1725.7L338.8,1725.2M340.7,1723.2L341.2,1722.7M343.2,1720.7L343.7,1720.2M331.1,1738.1L331.5,1737.7M333.5,1735.6L334.0,1735.2M336.0,1733.1L336.5,1732.7M338.4,1730.6L338.8,1730.2M340.9,1728.0L341.3,1727.5M343.4,1725.5L343.7,1725.0M345.7,1723.0L346.2,1722.6M348.2,1720.5L348.6,1720.1M331.2,1743.1L331.7,1742.6M333.7,1740.6L334.0,1740.1M336.0,1738.0L336.5,1737.5M338.5,1735.5L339.0,1735.0M340.9,1733.0L341.3,1732.5M343.4,1730.5L343.8,1730.0M345.8,1728.0L346.3,1727.5M348.2,1725.5L348.6,1725.0M350.7,1723.0L351.1,1722.6M353.0,1720.5L353.5,1720.1M336.2,1742.9L336.7,1742.5M338.5,1740.5L339.0,1740.0M341.0,1738.0L341.5,1737.5M343.5,1735.5L343.8,1735.0M345.8,1733.0L346.3,1732.5M348.3,1730.5L348.8,1730.0M350.7,1728.0L351.1,1727.4M353.2,1725.4L353.6,1724.9M343.5,1740.5L344.0,1740.0M346.0,1737.8L346.5,1737.3M348.3,1735.3L348.8,1734.9M350.8,1732.8L351.3,1732.4M330.4,1688.8L331.1,1688.8M332.9,1691.1L333.5,1691.1M337.8,1691.1L338.5,1691.1M330.4,1693.6L331.1,1693.6M335.4,1693.6L336.0,1693.6M340.2,1693.4L341.0,1693.4M332.9,1696.1L333.5,1696.1M337.9,1696.1L338.5,1695.9M342.9,1695.9L343.5,1695.9M330.6,1698.6L331.2,1698.6M335.4,1698.6L336.0,1698.6M340.4,1698.4L341.0,1698.4M345.4,1698.4L346.0,1698.4M333.1,1701.1L333.7,1701.1M337.9,1700.9L338.7,1700.9M342.9,1700.9L343.5,1700.9M347.9,1700.8L348.5,1700.8M330.6,1703.6L331.2,1703.6M335.6,1703.4L336.2,1703.4M340.4,1703.4L341.2,1703.4M345.4,1703.2L346.0,1703.2M350.4,1703.2L351.0,1703.2M333.1,1705.9L333.7,1705.9M338.1,1705.9L338.7,1705.9M343.0,1705.7L343.7,1705.7M347.9,1705.7L348.5,1705.7M352.9,1705.7L353.5,1705.6M340.6,1708.4L341.2,1708.4M345.5,1708.2L346.2,1708.2M350.4,1708.2L351.1,1708.2M338.1,1710.9L338.8,1710.9M343.0,1710.7L343.7,1710.7M348.0,1710.7L348.6,1710.7M352.9,1710.6L353.6,1710.6M340.6,1713.2L341.3,1713.2M345.5,1713.2L346.2,1713.2M350.5,1713.1L351.1,1713.1M355.5,1713.1L355.8,1713.1M337.8,1691.1L338.2,1691.6M340.2,1693.4L340.7,1693.9M342.9,1695.9L343.4,1696.4M345.4,1698.4L345.8,1698.9M347.9,1700.8L348.3,1701.2M350.4,1703.2L350.8,1703.7M352.9,1705.7L353.3,1706.1M330.4,1688.8L330.9,1689.2M332.9,1691.1L333.4,1691.6M335.4,1693.6L335.9,1694.1M337.9,1696.1L338.4,1696.4M340.4,1698.4L340.9,1698.9M342.9,1700.9L343.4,1701.4M345.4,1703.2L345.8,1703.7M347.9,1705.7L348.3,1706.2M350.4,1708.2L350.8,1708.7M352.9,1710.6L353.3,1711.0M355.5,1713.1L356.0,1713.5M330.4,1693.6L330.9,1694.1M332.9,1696.1L333.4,1696.6M335.4,1698.6L335.9,1699.0M337.9,1700.9L338.4,1701.4M340.4,1703.4L340.9,1703.9M343.0,1705.7L343.5,1706.2M345.5,1708.2L346.0,1708.7M348.0,1710.7L348.5,1711.2M350.5,1713.1L351.0,1713.5M330.6,1698.6L331.1,1699.0M333.1,1701.1L333.5,1701.5M335.6,1703.4L336.0,1703.9M338.1,1705.9L338.5,1706.4M340.6,1708.4L341.0,1708.9M343.0,1710.7L343.5,1711.2M345.5,1713.2L346.0,1713.7M330.6,1703.6L331.1,1704.0M333.1,1705.9L333.2,1706.1M338.1,1710.9L338.5,1711.3M340.6,1713.2L341.0,1713.7M330.4,1688.8L330.6,1688.5M330.4,1693.6L330.9,1693.1M332.9,1691.1L333.4,1690.6M330.6,1698.6L330.9,1698.1M332.9,1696.1L333.4,1695.6M335.4,1693.6L335.9,1693.1M337.8,1691.1L338.2,1690.6M330.6,1703.6L331.1,1703.1M333.1,1701.1L333.5,1700.6M335.4,1698.6L335.9,1698.1M337.9,1696.1L338.4,1695.6M340.2,1693.4L340.7,1693.0M333.1,1705.9L333.5,1705.4M335.6,1703.4L336.0,1702.9M337.9,1700.9L338.4,1700.4M340.4,1698.4L340.9,1698.0M342.9,1695.9L343.2,1695.5M335.9,1708.1L336.0,1707.9M338.1,1705.9L338.5,1705.4M340.4,1703.4L340.9,1702.9M342.9,1700.9L343.4,1700.4M345.4,1698.4L345.8,1698.0M338.1,1710.9L338.5,1710.4M340.6,1708.4L341.0,1707.9M343.0,1705.7L343.4,1705.3M345.4,1703.2L345.8,1702.8M347.9,1700.8L348.3,1700.3M340.6,1713.2L341.0,1712.7M343.0,1710.7L343.5,1710.3M345.5,1708.2L346.0,1707.8M347.9,1705.7L348.3,1705.3M350.4,1703.2L350.8,1702.8M345.5,1713.2L346.0,1712.7M348.0,1710.7L348.5,1710.3M350.4,1708.2L350.8,1707.8M352.9,1705.7L353.3,1705.1M350.5,1713.1L351.0,1712.6M352.9,1710.6L353.3,1710.1M355.5,1713.1L355.8,1712.6M325.9,1686.6L328.7,1689.2M355.2,1714.8L358.0,1717.6M325.1,1689.2L328.9,1692.8M351.6,1714.9L355.2,1718.4M325.1,1692.8L328.9,1696.2M348.0,1714.9L351.8,1718.5M325.3,1696.2L328.9,1699.8M344.6,1714.9L348.2,1718.5M325.3,1699.8L329.0,1703.4M341.0,1715.1L344.6,1718.5M330.7,1705.1L339.2,1713.2M325.5,1703.4L331.4,1709.2M335.1,1712.7L341.2,1718.7M323.7,1705.3L326.9,1708.2M336.2,1717.3L339.3,1720.4M321.2,1706.4L323.9,1709.0M335.6,1720.2L338.4,1722.9M319.2,1707.8L321.7,1710.3M334.3,1722.4L337.0,1724.9M317.5,1709.6L320.2,1712.1M332.5,1724.1L335.1,1726.8M316.1,1711.8L318.9,1714.5M330.1,1725.4L332.9,1728.2M315.3,1714.5L318.6,1717.6M327.0,1725.8L330.4,1729.1M312.8,1715.5L329.3,1731.6M309.3,1715.5L312.8,1719.1M325.8,1731.6L329.5,1735.2M316.1,1722.1L322.7,1728.5M305.7,1715.5L309.4,1719.1M325.9,1735.2L329.5,1738.6M302.3,1715.7L305.8,1719.1M325.9,1738.6L329.5,1742.2M298.7,1715.7L302.4,1719.3M325.9,1742.2L329.7,1745.7M296.8,1717.4L298.8,1719.3M326.1,1745.7L327.9,1747.6M296.8,1717.6L298.7,1715.7M325.1,1688.3L327.0,1686.6M298.7,1719.3L302.3,1715.7M325.1,1691.9L328.7,1688.3M302.1,1719.3L305.7,1715.5M325.3,1695.5L328.7,1691.7M305.7,1719.1L309.3,1715.5M325.3,1698.9L328.9,1695.3M309.3,1719.1L312.8,1715.5M325.3,1702.5L328.9,1698.9M316.0,1712.1L322.2,1705.9M312.7,1719.1L329.0,1702.3M315.3,1719.9L318.6,1716.6M326.7,1708.2L330.0,1705.0M316.3,1722.6L319.1,1719.8M329.8,1708.5L332.6,1705.7M317.7,1724.7L320.2,1722.1M332.3,1709.6L334.8,1707.1M319.4,1726.6L321.9,1724.0M334.2,1711.3L336.7,1708.9M321.6,1728.0L324.2,1725.2M335.4,1713.5L338.1,1710.9M324.1,1728.9L327.0,1725.8M336.2,1716.5L339.2,1713.4M325.8,1730.6L331.5,1724.9M335.3,1720.8L341.0,1715.1M325.9,1734.2L329.3,1730.6M341.0,1718.7L344.4,1714.9M331.1,1728.9L339.3,1720.4M325.9,1737.8L329.5,1734.1M344.4,1718.5L348.0,1714.9M325.9,1741.2L329.5,1737.7M348.0,1718.5L351.6,1714.9M326.1,1744.8L329.5,1741.2M351.6,1718.5L355.0,1714.8M326.9,1747.6L329.7,1744.7M355.0,1718.4L357.8,1715.5M371.8,1687.2L379.6,1687.1M380.1,1721.8L407.3,1721.3M375.7,1739.8L380.4,1739.8M380.7,1757.7L407.8,1757.3M274.2,1686.3L283.7,1686.1M455.9,1828.1L427.0,1828.6M452.3,1640.0L424.0,1640.5M452.0,1622.1L423.7,1622.6M409.1,1828.9L239.1,1831.5M455.0,1810.2L426.6,1810.7M454.5,1774.2L426.2,1774.7M221.5,1538.7L188.6,1539.2M221.9,1575.8L189.2,1576.4M385.2,1454.9L385.7,1481.1M406.2,1650.8L379.0,1651.1M367.3,1455.1L367.8,1481.3M222.2,1594.3L189.7,1594.9M256.0,1455.6L256.5,1483.0M222.9,1631.5L190.3,1632.0M404.5,1543.1L377.4,1543.4M273.9,1455.4L274.4,1482.8M291.8,1455.4L292.3,1482.3M378.8,1642.8L338.2,1643.5M440.0,1454.8L450.1,1454.6M349.4,1455.1L349.9,1481.6M223.8,1687.1L191.4,1687.7M224.4,1733.6L219.7,1738.4M275.0,1741.1L245.6,1741.5M245.6,1741.5L242.5,1738.6M219.7,1738.4L190.8,1738.4M327.3,1717.1L327.3,1715.2M224.4,1733.6L224.7,1748.6M325.6,1717.1L325.6,1715.2M329.2,1716.9L329.2,1718.8M327.3,1717.1L327.5,1718.8M329.3,1729.2L329.7,1747.6M325.6,1717.1L325.6,1718.8M325.8,1729.4L326.1,1747.6M327.3,1717.1L325.6,1717.1M327.3,1715.2L325.6,1715.2M315.2,1715.4L297.0,1715.7M315.2,1719.0L297.0,1719.3M327.3,1717.1L329.2,1716.9M339.6,1715.1L357.8,1714.8M450.9,1550.4L422.6,1550.7M450.6,1532.3L422.3,1532.8M451.2,1568.3L422.9,1568.7M451.5,1586.2L423.2,1586.6M451.9,1604.2L423.5,1604.7M272.7,1584.6L240.1,1585.1M453.6,1720.2L425.2,1720.7M405.3,1596.9L378.2,1597.2M405.9,1632.7L378.7,1633.2M453.3,1702.3L424.9,1702.6M453.9,1738.4L425.6,1738.9M273.5,1638.5L240.9,1639.0M404.8,1561.0L377.6,1561.4M378.5,1618.9L337.9,1619.5M238.6,1483.3L220.5,1483.6M313.2,1572.0L272.5,1572.6M377.8,1570.9L337.1,1571.5M273.0,1602.5L240.3,1603.0M271.7,1530.8L239.2,1531.2M313.9,1619.8L273.1,1620.4M272.1,1548.7L239.5,1549.1M274.1,1674.3L241.5,1674.9M272.4,1566.6L239.8,1567.2M403.6,1480.8L421.5,1480.5M273.1,1620.4L240.6,1621.1M273.8,1656.4L241.2,1656.9M311.8,1482.2L335.7,1481.9M274.4,1692.4L241.7,1692.8M424.9,1704.2L425.2,1720.7M224.1,1707.5L190.3,1708.1M315.2,1719.0L315.6,1721.2L316.7,1723.3L318.0,1725.0L319.5,1726.8L321.6,1728.0L323.6,1728.8L325.8,1729.4M228.0,1867.2L225.4,1849.7L230.0,1849.7L228.0,1867.2L228.0,1867.2M312.1,1500.1L238.7,1501.3L271.3,1500.7M325.1,1688.5L321.1,1689.1L317.0,1690.2L313.3,1692.0L309.9,1694.2L306.8,1697.0L304.1,1700.3L301.9,1703.7L300.2,1707.6L299.1,1711.5L298.7,1715.7M298.7,1719.3L299.3,1723.3L300.5,1727.4L302.4,1731.1L304.6,1734.5L307.4,1737.7L310.5,1740.3L314.1,1742.5L318.0,1744.2L321.9,1745.3L326.1,1745.7M329.7,1745.7L333.7,1745.1L337.8,1743.9L341.5,1742.2L344.9,1739.8L348.0,1737.0L350.7,1733.9L352.9,1730.3L354.6,1726.4L355.7,1722.6L356.1,1718.4M356.0,1714.8L355.3,1710.7L354.3,1706.7L352.4,1702.9L350.2,1699.5L347.4,1696.4L344.1,1693.8L340.7,1691.6L336.8,1689.9L332.9,1688.8L328.7,1688.3M296.8,1717.1L297.1,1721.5L298.1,1725.7L299.6,1729.7L301.6,1733.6L304.3,1737.0L307.4,1740.1L310.8,1742.8L314.7,1744.8L318.8,1746.4L323.1,1747.3L327.3,1747.6L331.7,1747.3L336.0,1746.4L340.1,1744.8L343.8,1742.8L347.4,1740.1L350.5,1737.0L353.0,1733.6L355.2,1729.7L356.7,1725.7L357.7,1721.5L358.0,1717.1L357.7,1712.7L356.7,1708.4L355.2,1704.3L353.0,1700.6L350.5,1697.0L347.4,1693.9L343.8,1691.4L340.1,1689.2L336.0,1687.7L331.7,1686.7L327.3,1686.4L323.1,1686.7L318.8,1687.7L314.7,1689.2L310.8,1691.4L307.4,1693.9L304.3,1697.0L301.6,1700.6L299.6,1704.3L298.1,1708.4L297.1,1712.7L296.8,1717.1M292.0,1758.8L296.7,1762.3L301.8,1765.1L307.1,1767.2L312.5,1768.9L318.3,1770.0L324.1,1770.7L329.8,1770.5L335.6,1769.9L341.2,1768.6L346.6,1766.8L351.9,1764.3L356.9,1761.3L361.6,1757.9L365.8,1754.0L369.7,1749.6L372.9,1744.8L375.7,1739.8M371.8,1687.2L368.7,1683.2L365.3,1679.3L361.4,1675.9L357.4,1672.7L353.0,1670.1L348.3,1667.9L343.5,1666.0L338.5,1664.8M314.6,1665.1L309.4,1666.7L304.3,1668.8L299.6,1671.3L295.1,1674.4L290.9,1678.0L287.0,1681.9L283.7,1686.1M408.4,1719.9L408.4,1720.2L408.4,1720.4L408.6,1720.5L408.7,1720.7L408.9,1720.8L409.1,1721.0L409.2,1721.0L409.4,1721.0L409.7,1721.0L409.8,1721.0L410.0,1721.0L410.1,1720.8L410.3,1720.7L410.5,1720.5L410.5,1720.2L410.6,1720.1L410.6,1719.9L410.5,1719.6L410.5,1719.4L410.3,1719.3L410.1,1719.1L410.0,1719.0L409.8,1719.0L409.7,1719.0L409.4,1718.8L409.2,1719.0L409.1,1719.0L408.9,1719.1L408.7,1719.3L408.6,1719.4L408.4,1719.6L408.4,1719.8L408.4,1719.9M318.6,1717.1L318.8,1718.7L319.2,1720.4L320.0,1721.8L321.1,1723.2L322.3,1724.3L323.7,1725.0L325.3,1725.7L327.0,1725.8L328.6,1725.8L330.3,1725.4L331.8,1724.7L333.1,1723.6L334.3,1722.6L335.3,1721.2L335.9,1719.6L336.2,1717.9L336.2,1716.2L335.9,1714.6L335.3,1713.1L334.3,1711.7L333.1,1710.4L331.8,1709.5L330.3,1708.7L328.6,1708.4L327.0,1708.2L325.3,1708.5L323.7,1709.0L322.3,1709.9L321.1,1711.0L320.0,1712.3L319.2,1713.8L318.8,1715.4L318.6,1717.1M325.5,1704.8L323.3,1705.4L321.1,1706.4L319.4,1707.6L317.7,1709.3L316.4,1711.2L315.6,1713.2L315.2,1715.4M291.0,1759.4L284.0,1763.7L277.5,1768.5L271.3,1773.8L265.5,1779.5L260.1,1785.6L255.2,1792.1L250.7,1799.1L247.0,1806.3L243.6,1813.8L240.8,1821.4L238.6,1829.2L237.0,1837.3L236.1,1845.4M329.3,1729.2L331.5,1728.8L333.5,1727.7L335.4,1726.4L337.0,1724.9L338.2,1722.9L339.2,1720.8L339.6,1718.7M339.6,1715.1L339.0,1712.9L338.1,1710.9L336.8,1709.0L335.1,1707.5L333.2,1706.2L331.2,1705.3L329.0,1704.8M224.7,1748.6L224.6,1749.2L224.4,1749.8L224.1,1750.4L223.8,1751.0L223.3,1751.4L222.7,1751.8L222.1,1752.0L221.5,1752.1L220.8,1752.1L220.2,1752.1L219.6,1751.8L219.0,1751.5L213.8,1748.1L208.4,1745.3L202.8,1742.8L196.9,1740.9L190.8,1739.5L184.7,1738.7L178.7,1738.4M221.8,1870.8L223.2,1865.8L223.2,1870.8M217.1,1849.9L219.7,1867.3L214.9,1867.5L217.1,1849.9L217.1,1849.9","parks":["M-80.4,1292.4L-76.2,1293.1L-75.6,1296.3L-68.1,1297.0L-67.1,1295.0L-9.7,1296.0L-5.9,1290.5L-5.2,1268.1L-14.3,1258.7L-37.3,1258.0L-41.9,1260.0L-54.8,1258.0L-59.0,1260.0L-70.1,1258.0L-70.7,1260.0L-74.9,1259.7L-78.8,1264.5Z","M321.4,1289.5L325.6,1296.0L332.7,1297.0L334.0,1295.0L345.4,1296.6L349.3,1294.7L363.2,1296.6L364.5,1294.4L386.6,1295.0L389.8,1292.1L390.8,1285.0L388.9,1264.2L384.3,1258.0L372.3,1256.4L328.5,1257.4L325.3,1260.0L325.0,1263.9L322.0,1264.5Z","M-211.8,1374.5L-208.2,1376.1L-207.6,1380.3L-206.3,1376.7L-180.3,1380.0L-180.0,1376.7L-158.0,1379.7L-163.5,1377.7L-161.5,1374.5L-155.4,1375.4L-154.1,1379.3L-152.8,1376.1L-126.8,1379.0L-126.2,1375.8L-123.3,1375.8L-122.6,1379.0L-121.6,1376.1L-104.4,1378.7L-104.4,1374.8L-98.9,1375.1L-99.9,1370.9L-95.4,1371.2L-99.3,1369.6L-99.3,1367.0L-94.7,1367.0L-98.9,1365.4L-98.6,1362.5L-94.7,1362.5L-98.6,1360.9L-95.7,1353.4L-97.0,1349.5L-95.0,1348.9L-95.0,1335.6L-98.6,1334.3L-98.0,1326.2L-102.5,1329.1L-125.9,1325.5L-126.2,1328.7L-129.4,1329.4L-129.7,1325.5L-131.0,1328.7L-157.0,1325.5L-158.0,1329.1L-160.9,1328.7L-161.2,1325.5L-162.5,1328.4L-188.1,1325.5L-188.8,1328.7L-191.7,1328.7L-192.7,1325.5L-193.6,1328.1L-210.8,1325.5L-211.8,1343.3L-207.9,1345.0L-207.9,1347.6L-211.8,1347.6L-208.9,1349.2Z","M111.6,1392.3L120.6,1387.8L121.6,1380.6L119.7,1362.2L121.3,1350.2L119.3,1331.7L120.6,1317.4L119.0,1316.7L120.0,1271.7L116.7,1263.6L113.8,1262.9L107.3,1267.4L109.0,1270.7L107.3,1283.0L109.3,1285.6L107.7,1300.2L109.6,1300.9L108.0,1315.4L109.9,1316.1L109.0,1376.1L110.9,1376.7L109.3,1391.3Z","M121.9,1525.3L123.9,1516.9L121.9,1499.0L123.6,1486.7L121.6,1483.8L122.6,1439.0L115.4,1432.2L110.6,1431.6L112.2,1520.7Z","M16.9,1608.3L17.5,1568.1L15.6,1567.4L16.5,1557.7L12.0,1551.9L-20.4,1549.6L-25.6,1551.9L-35.7,1549.6L-43.1,1551.6L-75.3,1549.9L-75.9,1551.9L-86.3,1549.9L-93.7,1551.6L-125.9,1549.9L-126.5,1551.9L-143.4,1549.9L-144.0,1551.6L-156.3,1550.3L-164.8,1554.5L-167.4,1571.7L-165.4,1574.9L-167.0,1589.5L-165.1,1590.2L-167.0,1604.7L-162.8,1613.2L-140.8,1616.4L-139.5,1614.5L-125.5,1616.4L-122.0,1614.8L-107.7,1616.4L-106.7,1614.5L-90.2,1616.4L-89.2,1614.5L-75.3,1616.4L-13.3,1614.5L-0.0,1616.4L0.6,1614.8L10.0,1615.8Z","M126.5,1732.5L126.8,1714.0L124.9,1709.5L126.8,1699.1L124.5,1698.5L126.1,1668.6L124.2,1668.0L125.8,1653.4L123.9,1652.7L125.8,1638.5L123.6,1637.8L125.2,1608.0L123.2,1607.3L124.9,1575.6L123.2,1574.9L124.2,1564.9L121.0,1564.2L117.4,1568.4L112.9,1568.1L111.9,1573.3L113.8,1574.3L112.5,1603.8L114.5,1604.4L112.9,1616.4L114.5,1620.0L112.9,1634.3L114.8,1634.9L113.2,1649.5L115.1,1650.2L114.1,1694.9L115.8,1695.6L114.1,1710.2L116.1,1710.8L114.5,1725.4L116.1,1731.2Z","M168.0,1760.7L146.9,1759.8L144.0,1762.7L146.3,1765.9L149.8,1764.0L164.1,1765.9Z","M121.3,1767.2L121.9,1765.0L129.7,1763.0L133.3,1753.0L127.1,1744.2L119.3,1743.2L118.7,1745.2L113.5,1745.2L109.3,1757.5L116.1,1765.9Z","M99.2,1765.6L95.0,1762.0L95.3,1757.2L90.1,1756.2L86.6,1758.2L72.3,1756.2L71.3,1758.2L57.1,1756.2L53.5,1758.2L39.6,1756.2L36.0,1757.8L21.4,1756.2L20.7,1758.2L6.8,1756.2L3.2,1758.2L-10.7,1756.2L-14.3,1757.8L-28.9,1756.2L-29.5,1758.2L-43.8,1756.2L-47.4,1758.2L-61.3,1756.2L-64.9,1757.8L-79.5,1756.2L-80.1,1758.2L-129.7,1756.2L-134.3,1758.2L-147.6,1756.2L-151.8,1758.2L-162.8,1756.2L-163.5,1758.2L-173.2,1759.4L-174.2,1765.0L-151.8,1768.9L-150.5,1766.9L-134.0,1768.9L-133.0,1766.9L-119.0,1768.9L-115.5,1767.2L-101.2,1768.9L-100.2,1766.9L-86.3,1768.9L-82.4,1767.2L-50.6,1768.9L-49.6,1766.9L-35.7,1768.9L-32.1,1767.2L-0.3,1768.9L0.6,1766.9L50.3,1768.9L51.2,1766.9L78.1,1768.2L79.1,1766.3L90.8,1767.6L91.8,1765.6Z","M217.3,1783.1L215.7,1775.7L212.1,1774.7L208.9,1769.2L205.0,1768.9L204.3,1766.3L197.8,1765.3L195.2,1762.0L174.5,1759.4L174.1,1765.0L200.4,1768.9L201.1,1771.4L204.6,1771.8L205.3,1774.7L211.8,1778.3L214.4,1783.8Z"],"texts":[["PB 2",348.1,1284.2,-1,8.3],["Park 2",-54.8,1285.8,-2,8.4],["1K-09M-72sft",-59.5,1277.2,-1,5.8],["1K-07M-246sft",337.7,1276.7,1,5.8],["11M-98sft",411.4,1436.9,1,5.8],["GraveYard",-168.5,1351.4,0,8.3],["7960",-49.9,1271.3,-1,5.8],["1.11",13.7,1842.6,0,5.8],["1.1",178.9,1842.6,0,5.8],["PB 3",416.1,1444.6,-1,8.3],["1.7",81.9,1842.6,0,5.8],["Solid",415.7,1227.4,1,6.3],["Waste",414.4,1220.4,1,6.3],["10M",416.7,1213.3,2,6.3],["3.3",-39.1,1675.5,0,5.8],["1.13",-19.5,1842.6,0,5.8],["1.19",-118.7,1842.7,0,5.8],["1.17",-86.1,1842.4,0,5.8],["1.10",-110.0,1736.1,0,5.8],["1.8",-73.8,1736.1,0,5.8],["2.2",84.5,1733.6,0,5.8],["2.10",80.6,1599.1,0,5.8],["3.2",-6.2,1675.4,0,5.8],["17272",-160.8,1358.6,1,5.8],["3.6",-137.9,1675.5,0,5.8],["7590",349.6,1271.9,1,5.8],["2.20",77.5,1404.2,0,5.8],["2.18",78.3,1432.2,0,5.8],["2.16",78.6,1460.1,0,5.8],["3092",416.5,1431.3,1,5.8],["2.14",78.7,1486.8,0,5.8],["2.29",168.4,1287.1,0,5.8],["3K-3M-136sft",-170.5,1366.2,-1,5.8],["2.11",175.2,1581.0,0,5.8],["2.21",169.3,1397.5,0,5.8],["2.15",174.8,1523.3,0,5.8],["2.3",180.1,1704.0,0,5.8],["6.3",-139.7,1485.1,0,5.8],["6.1",-138.9,1529.5,0,5.8],["4.3",38.1,1483.7,0,5.8],["4.14",-23.4,1374.1,0,5.8],["4.7",37.4,1439.5,0,5.8],["4.6",-18.8,1462.7,0,5.8],["5.5",-51.7,1463.3,0,5.8],["5.3",-51.4,1485.6,0,5.8],["2.13",175.4,1552.5,0,5.8],["5.9",-52.5,1419.1,0,5.8],["5.13",-56.2,1374.8,0,5.8],["5.16",-113.5,1281.2,0,5.8],["7.4",253.6,1453.8,0,5.8],["5.10",-111.2,1418.7,0,5.8],["1.3",147.9,1842.6,0,5.8],["5.4",-107.0,1485.1,0,5.8],["1.5",114.3,1842.6,0,5.8],["7.1",200.3,1454.0,0,5.8],["1.9",48.7,1842.4,0,5.8],["1.15",-52.5,1842.6,0,5.8],["1.23",-185.3,1842.6,0,5.8],["1.12",-142.8,1736.2,0,5.8],["1.14",-175.8,1736.2,0,5.8],["7.6",289.1,1453.5,0,5.8],["1.21",-151.0,1842.6,0,5.8],["7.2",218.1,1454.0,0,5.8],["7.8",324.3,1453.5,0,5.8],["1.6",-41.0,1736.1,0,5.8],["1.4",-8.0,1736.1,0,5.8],["8.4",207.7,1368.2,0,5.8],["2.6",84.5,1664.6,0,5.8],["7.9",341.4,1453.4,0,5.8],["8.8",206.9,1326.3,0,5.8],["7.11",374.2,1453.2,0,5.8],["2.8",83.9,1632.6,0,5.8],["3.1",25.8,1675.4,0,5.8],["3.4",-72.1,1675.5,0,5.8],["8.2",208.0,1395.6,0,5.8],["3.5",-104.9,1675.5,0,5.8],["3.7",-170.8,1675.5,0,5.8],["8.11",261.0,1284.9,0,5.8],["8.9",264.8,1306.6,0,5.8],["8.7",264.8,1327.1,0,5.8],["8.5",265.1,1348.1,0,5.8],["10.7",427.1,1364.0,0,5.8],["6.10",-196.2,1503.5,0,5.8],["10.2",374.5,1396.4,0,5.8],["6.12",-196.8,1485.4,0,5.8],["6.14",-197.0,1467.7,0,5.8],["6.16",-197.4,1449.6,0,5.8],["6.18",-197.6,1431.9,0,5.8],["6.20",-197.9,1413.5,0,5.8],["6.22",-199.0,1395.2,0,5.8],["2.12",77.9,1525.8,0,5.8],["10.4",375.3,1365.0,0,5.8],["11.9",218.4,1235.1,0,5.8],["2.24",76.2,1348.9,0,5.8],["2.28",75.1,1293.2,0,5.8],["2.26",76.2,1321.4,0,5.8],["2.23",169.6,1365.6,0,5.8],["2.25",169.3,1339.6,0,5.8],["2.27",169.2,1313.6,0,5.8],["10.17",424.1,1282.4,0,5.8],["10.9",426.5,1347.7,0,5.8],["11.7",257.3,1235.0,0,5.8],["2.19",173.7,1464.6,0,5.8],["11.3",335.1,1234.7,0,5.8],["2.17",174.3,1494.3,0,5.8],["2.9",178.9,1610.1,0,5.8],["2.7",179.0,1638.0,0,5.8],["2.5",180.1,1672.4,0,5.8],["6.7",-140.4,1440.9,0,5.8],["6.9",-140.7,1418.7,0,5.8],["5.1",-50.4,1529.7,0,5.8],["6.5",-140.0,1463.0,0,5.8],["11",207.9,1232.3,90,3.1],[".",208.9,1230.5,90,1.7],["10",207.9,1224.2,90,3.1],["4.5",37.7,1461.6,0,5.8],["11",83.5,1232.9,90,3.1],[".",84.5,1231.1,90,1.7],["13",83.5,1224.8,90,3.1],["4.9",36.9,1417.4,0,5.8],["11",50.4,1233.0,90,3.1],[".",51.3,1231.3,90,1.7],["14",50.4,1225.0,90,3.1],["11",188.5,1232.3,91,3.2],[".",189.5,1230.6,91,1.8],["11",188.6,1224.3,91,3.2],["4.16",-23.9,1351.9,0,5.8],["4.13",33.1,1373.0,0,5.8],["4.11",33.4,1395.2,0,5.8],["4.15",32.6,1350.9,0,5.8],["4.19",32.0,1306.6,0,5.8],["4.17",32.3,1328.8,0,5.8],["11",30.9,1233.2,90,3.1],[".",31.9,1231.5,90,1.7],["15",30.9,1225.2,90,3.1],["4.18",-23.7,1326.7,0,5.8],["4.8",-19.2,1440.6,0,5.8],["4.12",-23.1,1396.2,0,5.8],["4.10",-22.8,1418.4,0,5.8],["11",-85.7,1233.8,90,3.1],[".",-84.7,1232.1,90,1.7],["21",-85.7,1225.8,90,3.1],["4.4",-18.4,1484.8,0,5.8],["4.2",-17.8,1529.7,0,5.8],["5.7",-52.0,1441.2,0,5.8],["5.11",-55.9,1397.0,0,5.8],["5.8",-107.7,1440.8,0,5.8],["5.15",-56.6,1352.7,0,5.8],["5.17",-56.7,1326.0,0,5.8],["5.14",-113.2,1298.8,0,5.8],["5.12",-112.8,1322.6,0,5.8],["5.2",-106.3,1530.0,0,5.8],["5.6",-107.3,1463.0,0,5.8],["7.3",235.7,1453.8,0,5.8],["2.1",180.6,1735.0,0,5.8],["7.5",271.0,1453.7,0,5.8],["7.7",306.5,1453.5,0,5.8],["7.10",356.3,1453.4,0,5.8],["7.12",391.5,1453.4,0,5.8],["8.6",207.2,1347.4,0,5.8],["8.10",203.4,1305.3,0,5.8],["8.12",203.1,1284.5,0,5.8],["8.3",265.4,1368.8,0,5.8],["8.1",265.6,1397.5,0,5.8],["9.5",347.6,1349.1,0,5.8],["9.1",347.9,1397.0,0,5.8],["9.3",347.5,1365.0,0,5.8],["9.7",347.1,1332.9,0,5.8],["9.10",290.8,1319.5,0,5.8],["9.14",290.1,1287.3,0,5.8],["9.9",347.3,1317.0,0,5.8],["9.12",290.4,1303.5,0,5.8],["9.8",294.1,1335.7,0,5.8],["9.6",294.4,1351.9,0,5.8],["9.4",294.7,1368.1,0,5.8],["9.2",294.8,1397.5,0,5.8],["10.1",427.6,1422.7,0,5.8],["10.3",427.4,1396.7,0,5.8],["10.5",427.0,1380.1,0,5.8],["10.11",423.7,1332.0,0,5.8],["10.15",424.1,1298.6,0,5.8],["10.13",424.6,1315.1,0,5.8],["10.8",374.7,1332.6,0,5.8],["10.19",424.0,1266.6,0,5.8],["10.10",371.5,1316.4,0,5.8],["10.6",375.1,1348.9,0,5.8],["11.1",380.3,1234.3,0,5.8],["11.4",315.7,1234.7,0,5.8],["11.2",354.4,1234.5,0,5.8],["11.6",276.7,1234.8,0,5.8],["11.5",296.2,1234.8,0,5.8],["11",169.0,1232.3,91,3.2],[".",170.0,1230.6,91,1.8],["12",169.1,1224.3,91,3.2],["11.8",237.8,1235.1,0,5.8],["11",-66.3,1233.7,90,3.1],[".",-65.3,1231.9,90,1.7],["20",-66.3,1225.6,90,3.1],["11",-27.3,1233.5,90,3.1],[".",-26.4,1231.8,90,1.7],["18",-27.3,1225.5,90,3.1],["11",-7.9,1233.4,90,3.1],[".",-6.9,1231.6,90,1.7],["17",-7.9,1225.3,90,3.1],["11",-46.8,1233.5,90,3.1],[".",-45.8,1231.8,90,1.7],["19",-46.8,1225.5,90,3.1],["11",11.4,1233.4,90,3.1],[".",12.4,1231.6,90,1.7],["16",11.4,1225.3,90,3.1],["11",-105.2,1233.8,90,3.1],[".",-104.2,1232.1,90,1.7],["22",-105.2,1225.8,90,3.1],["2.4",85.5,1697.9,0,5.8],["10.23",420.4,1227.6,0,5.8],["2.22",76.5,1375.7,0,5.8],["1.2",29.4,1736.2,0,5.8],["4.1",38.6,1528.4,0,5.8],["Park 1",-102.9,1585.7,0,8.2],["4K-11M-167sft",-111.5,1575.2,2,5.9],["1K",-14.6,1579.8,-90,3.2],["-",-15.4,1581.9,-90,2.1],["04",-14.6,1588.2,-90,3.2],["M",-13.7,1592.7,-90,4.5],["-",-15.3,1594.7,-90,2.1],["72",-14.5,1601.0,-90,3.2],["s",-14.9,1603.6,-90,2.6],["ft",-15.4,1607.4,-90,1.9],["P",-6.7,1588.6,-91,4.7],["B",-6.4,1593.5,-91,5.0],["24919",-99.4,1569.4,2,5.9],["6600",3.1,1596.9,-92,3.4],["6.8",-192.7,1530.1,0,5.8],["6.2",-194.8,1613.4,0,5.8],["6.4",-194.6,1583.2,0,5.8],["6.6",-194.6,1552.9,0,5.8],["6.8",-192.7,1530.1,0,5.8]],"join":{"from":[113.5,1202.0],"to":[113.5,1142.0]},"entry":{"at":[220.5,1870.8],"len":50,"w":40,"main":50},"bbox":[-211.6,1200.7,456.1,1980.8]} };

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
      north: num(setting('map_north', '135')), // compass: north's bearing on the drawing, clockwise from the top (RG2 PDF: N points bottom-right)
      ctx: typeof MapContext !== 'undefined' ? MapContext.forProject(projectId) : null,
    };
  }

  return { view: view, importSeed: importSeed, maskRows: maskRows };
})();
