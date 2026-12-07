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
    };
  }

  return { view: view, importSeed: importSeed, maskRows: maskRows };
})();
