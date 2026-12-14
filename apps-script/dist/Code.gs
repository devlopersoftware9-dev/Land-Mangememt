/* Land Management System – single-file build (generated from apps-script/*.gs on 2026-12-14). Paste this as Code.gs. */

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
  roles: ['admin', 'front_desk', 'accounts', 'land_management', 'registry_officer', 'viewer'],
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
/** Default owner of each button. User, 14 Dec 2026: only 3 designations (Front Desk, Accounts, Land Management), one owner per step;
 *  the old Registry Officer steps went to Land Management. Admin can still change these in Settings → Permissions. */
var PERMISSIONS = [
  { key: 'sell', group: 'plots', roles: ['front_desk'] },
  { key: 'payment_clear', group: 'plots', roles: ['accounts'] },
  { key: 'fard_demand', group: 'plots', roles: ['front_desk'] },
  { key: 'cancel_sale', group: 'plots', roles: ['accounts'] },
  { key: 'repurchase', group: 'plots', roles: ['accounts'] },
  { key: 'transfer', group: 'plots', roles: ['front_desk'] },
  { key: 'construction', group: 'plots', roles: ['front_desk'] },
  { key: 'possession', group: 'plots', roles: ['front_desk'] },
  { key: 'edit_plot', group: 'plots', roles: [] },
  { key: 'notices', group: 'plots', roles: ['front_desk'] },
  { key: 'customers', group: 'plots', roles: ['front_desk'] },
  { key: 'land', group: 'land', roles: ['land_management'] },
  { key: 'send_approval', group: 'registry', roles: ['accounts'] },
  { key: 'verify_approval', group: 'registry', roles: ['accounts'] },
  { key: 'fard_jari', group: 'registry', roles: ['land_management'] },
  { key: 'fard_received', group: 'registry', roles: ['land_management'] },
  { key: 'hand_over_fard', group: 'registry', roles: ['land_management'] },
  { key: 'client_registry', group: 'registry', roles: ['land_management'] },
  { key: 'expense', group: 'registry', roles: ['accounts'] },
  { key: 'expense_paid', group: 'registry', roles: ['accounts'] },
  { key: 'registry_done', group: 'registry', roles: ['land_management'] },
  { key: 'record_in_office', group: 'registry', roles: ['accounts'] },
  { key: 'hand_over', group: 'registry', roles: ['accounts'] },
  { key: 'cancel_case', group: 'registry', roles: [] },
  { key: 'map', group: 'privacy', roles: ['front_desk', 'accounts', 'land_management', 'registry_officer', 'viewer'] },
  { key: 'see_name', group: 'privacy', roles: ['front_desk', 'accounts', 'land_management', 'registry_officer', 'viewer'] },
  { key: 'see_phone', group: 'privacy', roles: ['front_desk', 'accounts', 'land_management', 'registry_officer'] },
  { key: 'see_cnic', group: 'privacy', roles: ['front_desk', 'accounts'] },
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
  dashboard: { fn: function (u, p) { return Views.dashboard(p.project_id, u); } },
  plots: { fn: function (u, p) { return SiteMap.maskRows(u, Views.plots(p)); } },
  mapView: { fn: function (u, p) { return SiteMap.view(u, p.project_id); } },
  mapResale: { write: true, fn: function (u, p) { return SiteMap.setResale(u, p.plot_id, !!p.on); } },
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
  siteStage: { write: true, fn: function (u, p) { Auth.need(u, 'construction'); return Plots.siteStage(u, p); } },
  possession: { write: true, fn: function (u, p) { Auth.need(u, 'possession'); return Plots.possession(u, p); } },
  savePlot: { write: true, fn: function (u, p) { Auth.need(u, 'edit_plot'); return Plots.savePlot(u, p); } },
  saveCustomer: { write: true, fn: function (u, p) { Auth.need(u, 'customers'); return Plots.saveCustomer(u, p); } },

  // construction discount notices
  cnList: { fn: function (u, p) { Auth.need(u, 'notices'); return Notices.list(u, p.project_id); } },
  cnSave: { write: true, fn: function (u, p) { Auth.need(u, 'notices'); return Notices.save(u, p); } },
  cnDone: { write: true, fn: function (u, p) { Auth.need(u, 'notices'); return Notices.done(u, p); } },
  cnCreate: { write: true, fn: function (u, p) { Auth.need(u, 'notices'); return Notices.create(u, p); } },
  cnMark: { write: true, fn: function (u, p) { Auth.need(u, 'notices'); return Notices.mark(u, p); } },
  cnDeleteNotice: { write: true, fn: function (u, p) { Auth.need(u, 'notices'); return Notices.removeNotice(u, p); } },
  cnRemovePlot: { write: true, fn: function (u, p) { Auth.require(u, 'admin'); return Notices.removePlot(u, p); } },
  cnAddSold: { write: true, fn: function (u, p) { Auth.need(u, 'notices'); return Notices.addSold(u, p); } },
  cnSaveConfig: { write: true, fn: function (u, p) { Auth.require(u, 'admin'); return Notices.saveConfig(u, p); } },
  cnSaveEnvelope: { write: true, fn: function (u, p) { Auth.need(u, 'notices'); return Notices.saveEnvelope(u, p); } },
  rcList: { fn: function (u, p) { Auth.need(u, 'notices'); return Notices.recon(u, p.project_id); } },
  rcSave: { write: true, fn: function (u, p) { Auth.need(u, 'notices'); return Notices.reconSave(u, p); } },
  rcDecide: { write: true, fn: function (u, p) { Auth.require(u, 'admin'); return Notices.reconDecide(u, p); } },
  rcSeed: { write: true, fn: function (u, p) { Auth.require(u, 'admin'); return Notices.reconSeed(u, p); } },
  cnImport: { write: true, fn: function (u, p) { Auth.require(u, 'admin'); return Notices.importRows(u, p); } },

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
  /** Who does what, for the in-app responsibility chart (any signed-in user may read it). */
  roleMap: { fn: function (u) { return { roles: ENUM.roles, defs: PERMISSIONS.map(function (d) { return { key: d.key, group: d.group }; }), map: Auth.permMap() }; } },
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
  Plots: ['id', 'project_id', 'street_id', 'plot_no', 'category', 'size_marla', 'area_sqft', 'width_ft', 'depth_ft', 'is_corner', 'is_park_facing', 'sale_status', 'construction_status', 'current_customer_id', 'sold_on', 'payment_cleared_at', 'payment_cleared_by', 'notes', 'created_at', 'updated_at', 'facing', 'payment_pending', 'possession_on', 'possession_by', 'possession_note', 'possession_allowed_by', 'site_stage', 'site_checked_on'],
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
  ConstructionDiscounts: ['id', 'project_id', 'plot_no', 'marla', 'owner_name', 'cnic', 'phone', 'address', 'agreement_date', 'possession_date', 'disc_1', 'disc_2', 'disc_3', 'disc_4', 'disc_5', 'done_1', 'done_2', 'done_3', 'done_4', 'done_5', 'possession_applied', 'excluded', 'notes', 'created_at', 'updated_at'],
  Notices: ['id', 'project_id', 'cd_id', 'plot_no', 'stage', 'kind', 'letter_no', 'letter_date', 'amount', 'status', 'sent_via', 'sent_on', 'received_on', 'scan_url', 'notes', 'created_by', 'created_at'],
  Reconcile: ['id', 'project_id', 'plot_no', 'agr_url', 'agr_date', 'agr_buyer', 'agr_marla', 'agr_disc', 'agr_stages', 'agr_note', 'status', 'remark', 'authority', 'decided_by', 'decided_at', 'snapshot', 'created_at', 'updated_at', 'reason'],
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
      sh.getRange(1, 1, sh.getMaxRows(), SCHEMA[table].length).setNumberFormat('@');   // plot no "21.10" must stay text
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
    if (typeof Notices !== 'undefined') Notices.onSale(u, Db.get('Plots', plot.id), c, Object.assign({}, p, { date: date }));
    return true;
  }

  /** New flow (user, 14 Dec 2026): Accounts clears the payment only after the sale agreement is checked (Reconciliation OK).
   *  Setting pay_gate_from: sales on or after this date are checked; empty = every plot. */
  var PAY_GATE_DEFAULT = '2026-12-15';   // only sales from the new version on (user's choice pending: '' = all plots)
  function agreementGate(plot) {
    if (typeof Notices === 'undefined') return;
    var from = str(setting('pay_gate_from', PAY_GATE_DEFAULT));
    if (from === 'off') return;
    if (from && str(plot.sold_on).slice(0, 10) < from) return;
    var x = Notices.reconRows(String(plot.project_id)).filter(function (r) { return r.plot_no === plot.plot_no; })[0];
    if (x && !x.ok && x.state !== 'separate') fail('err.agreement_not_ok', { plot: plot.plot_no });
  }

  function clearPayment(u, p) {
    var plot = load(p), date = validDate(p.date, 'date');
    agreementGate(plot);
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
    if (typeof Notices !== 'undefined') Notices.onTransfer(u, plot, c);
    return true;
  }

  function backToCompany(u, plot, date, ev, ref, notes) {
    var from = plot.current_customer_id;
    changeHolder(plot, '', date, ev);
    Db.update('Plots', plot.id, { sale_status: 'available', current_customer_id: '', sold_on: '', payment_cleared_at: '', payment_cleared_by: '' });
    event(u, plot, ev, from, '', date, ref, notes);
    if (typeof Notices !== 'undefined') Notices.onBackToCompany(u, plot, ev, date);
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

  /** Qabza (possession) given to the buyer (user, 14 Dec 2026). If the payment is not cleared yet, the person who allowed it and a remark are required. */
  function possession(u, p) {
    var plot = load(p), date = validDate(p.date, 'date');
    expect(plot, ['sold', 'payment_cleared', 'registry_in_process', 'registered'], 'possession');
    var unpaid = plot.sale_status === 'sold' || bool(plot.payment_pending);
    var allowedBy = str(p.allowed_by), note = str(p.notes);
    if (unpaid) { required(allowedBy, 'allowed_by'); required(note, 'remark'); }
    Db.update('Plots', plot.id, { possession_on: date, possession_by: u.name || u.email || u.id, possession_note: note, possession_allowed_by: unpaid ? allowedBy : '' });
    event(u, plot, 'possession', plot.current_customer_id, plot.current_customer_id, date, '', note, JSON.stringify({ unpaid: unpaid, allowed_by: unpaid ? allowedBy : '' }));
    if (typeof Notices !== 'undefined') Notices.onPossession(u, plot, date);
    return true;
  }

  /** Site visit: how far the house has reached, 0 = nothing built, 1..5 = construction discount stages done.
   *  One place for the stage: it also fills the Notices stage-done dates and the plot's construction status. */
  function siteStage(u, p) {
    var plot = load(p), date = validDate(p.date, 'date'), st = int(p.stage);
    if (st < 0 || st > 5 || str(p.stage) === '') fail('err.required', { field: 'stage' });
    applySiteStage(u, plot, st, date, p.notes);
    if (typeof Notices !== 'undefined') Notices.onSiteStage(u, plot, st, date);
    return true;
  }
  function applySiteStage(u, plot, st, date, notes) {
    var cs = st <= 0 ? 'empty' : st >= 5 ? 'residence' : 'started', old = plot.construction_status;
    Db.update('Plots', plot.id, { site_stage: String(st), site_checked_on: date, construction_status: cs });
    event(u, plot, 'site_stage', '', '', date, '', notes || '', JSON.stringify({ stage: st, from: old, to: cs }));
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
    construction: construction, possession: possession, siteStage: siteStage, applySiteStage: applySiteStage, markRegistryStarted: markRegistryStarted, markRegistered: markRegistered,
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
  var KEYS = ['director_email', 'approval_cc', 'sender_name', 'sender_department', 'link_valid_days', 'web_app_url', 'require_authenticated_reply', 'backup_emails', 'backup_times', 'backup_on', 'map_watermark', 'map_investors'];

  function get() {
    var out = {};
    KEYS.forEach(function (k) { out[k] = setting(k, k === 'map_watermark' ? 'Royal City' : k === 'map_investors' ? SiteMap.INVESTORS : ''); });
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

  /**
   * "Total sold" for the dashboard: every plot that is not available / blocked, split two ways so each adds up to the
   * same total: who holds it (customers, sold through an investor, investor still holds it – per investor) and which step it is on.
   */
  function soldSummary(projectId, plots, u) {
    var hold = SiteMap.holders(projectId), seeName = !u || Auth.allowed(u, 'see_name');
    var out = { total: 0, marla: 0, customers: 0, via: 0, stock: [], steps: {} }, inv = {}, names = {};
    plots.forEach(function (p) {
      if (p.sale_status === 'available' || p.sale_status === 'blocked') return;
      out.total++; out.marla += num(p.size_marla);
      out.steps[p.sale_status] = (out.steps[p.sale_status] || 0) + 1;
      var h = hold[p.id];
      if (!h) { out.customers++; return; }
      if (!h.stock) { out.via++; return; }
      if (!(h.by in names)) names[h.by] = seeName ? h.by : '•••' + (Object.keys(names).length + 1);
      var k = names[h.by]; inv[k] = inv[k] || { by: k, n: 0, marla: 0 }; inv[k].n++; inv[k].marla += num(p.size_marla);
    });
    out.stock = Object.keys(inv).map(function (k) { inv[k].marla = Math.round(inv[k].marla * 100) / 100; return inv[k]; }).sort(function (a, b) { return b.n - a.n; });
    out.marla = Math.round(out.marla * 100) / 100;
    return out;
  }

  function dashboard(projectId, u) {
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
      sold: soldSummary(projectId, plots, u),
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
      flow: plotFlow(x),
      customers: Db.all('Customers').map(function (k) { return { id: k.id, label: customerLabel(k) + (k.cnic ? ' (' + k.cnic + ')' : '') }; }),
    };
  }

  /** The 7 steps of a plot, sale to notices (user, 14 Dec 2026): agreement check and notices data for the plot page. */
  function plotFlow(x) {
    if (typeof Notices === 'undefined' || ['available', 'blocked'].indexOf(x.sale_status) >= 0) return null;
    var pid = String(x.project_id);
    var rc = Notices.reconRows(pid).filter(function (r) { return r.plot_no === x.plot_no; })[0] || null;
    var cd = Db.where('ConstructionDiscounts', 'project_id', pid).filter(function (r) { return r.plot_no === x.plot_no; })[0] || null;
    var letters = cd ? Db.where('Notices', 'cd_id', cd.id) : [];
    var disc = cd ? [1, 2, 3, 4, 5].reduce(function (a, i) { return a + num(cd['disc_' + i]); }, 0) : 0;
    return { rc_state: rc ? rc.state : '', rc_ok: rc ? rc.ok : false, rc_reason: rc ? rc.reason : '', rc_remark: rc ? rc.remark : '', rc_issues: rc ? rc.issues : [],
      cd_id: cd ? cd.id : '', disc: disc, letters: letters.length, sent: letters.filter(function (n) { return n.status === 'sent' || n.status === 'received'; }).length,
      pay_gate_from: str(setting('pay_gate_from', '2026-12-15')) };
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
 * RG2 (Royal City): Royal Garden, the kacha road with the bridge, the entrance and Main Jhang Road,
 * all taken from RG_OR_RG2.pdf in the same coordinates as the Royal City plan (MapData.gs).
 */
var MapContext = (function () {
  var DATA = { RG2: {"name":"Royal Garden","lines":"M78.6,1164.8L105.7,1164.8M-263.1,1301.2L-263.5,1863.6M56.7,1525.3L-10.8,1525.0M-235.0,1359.7L-232.9,1525.7M408.1,1313.7L440.9,1313.4M410.9,1408.4L126.3,1408.4M441.6,1383.7L409.2,1383.7M320.5,1378.8L325.3,1383.7M196.6,1383.7L126.3,1383.7M-161.5,1234.4L-141.7,1234.4M-161.5,1276.2L-137.9,1276.2M-161.5,1257.0L-138.2,1257.0M383.8,1271.6L385.2,1378.8M154.5,1801.3L-263.1,1799.6M59.1,1749.1L-263.1,1747.7M171.2,1749.4L133.2,1749.4M68.8,1739.4L59.1,1749.1M4.1,1684.7L-263.1,1683.7M3.4,1637.0L-263.1,1635.6M415.1,1202.7L440.2,1202.7M-233.2,1495.8L-263.1,1495.4M-234.6,1379.2L-263.1,1379.2M-234.3,1398.7L-263.1,1398.3M-234.3,1418.1L-263.1,1417.8M-233.9,1437.3L-263.1,1437.3M-233.6,1456.8L-263.1,1456.8M-233.6,1476.3L-263.1,1476.3M114.4,1169.3L115.1,1209.7M121.0,1234.4L114.8,1241.0M162.1,1234.4L163.9,1383.7M194.8,1234.4L199.7,1239.3M261.6,1234.4L263.4,1383.7M289.1,1234.4L294.0,1239.3M319.1,1272.3L320.5,1378.8M351.4,1272.0L352.8,1383.7M262.3,1282.4L294.7,1282.1M407.1,1211.1L409.2,1404.6M171.9,1806.2L172.6,1865.7M62.2,1169.3L62.6,1209.7M56.7,1234.4L62.9,1240.7M66.8,1564.3L68.8,1739.4M14.9,1234.4L18.4,1525.0M-10.8,1525.0L-17.5,1518.4M-44.9,1273.4L-41.8,1520.1M-80.4,1273.7L-77.3,1526.4M-115.9,1274.1L-113.2,1519.8M-175.1,1378.5L-173.4,1526.0M-210.6,1385.4L-208.9,1519.4M-154.9,1209.7L-154.9,1234.4M-161.5,1209.7L393.5,1209.7M-14.3,1234.4L56.7,1234.4M121.0,1234.4L194.8,1234.4M228.9,1234.4L289.1,1234.4M407.5,1234.4L440.2,1234.4M154.8,1209.7L154.8,1169.3M176.0,1209.7L176.0,1169.3M196.9,1209.7L196.9,1169.3M218.1,1209.7L218.1,1169.3M239.0,1209.7L239.0,1169.3M260.2,1209.7L260.2,1169.3M281.1,1209.7L281.1,1169.3M302.4,1209.7L302.4,1169.3M323.2,1209.7L323.2,1169.3M344.5,1209.7L344.5,1169.3M365.3,1209.7L365.3,1169.3M27.8,1209.7L27.8,1169.3M6.9,1209.7L6.9,1169.3M-14.0,1209.7L-14.0,1169.3M-35.2,1209.7L-35.2,1169.3M-56.1,1209.7L-56.1,1169.3M-77.3,1209.7L-77.3,1169.3M-98.2,1209.7L-98.2,1169.3M-119.4,1209.7L-119.4,1169.3M-140.3,1209.7L-140.3,1169.3M116.2,1348.9L163.2,1348.2M115.8,1321.4L163.2,1320.7M115.5,1293.9L162.8,1293.2M115.1,1266.4L162.5,1265.7M200.7,1351.7L163.5,1352.4M262.7,1329.8L225.1,1330.1M200.7,1329.1L163.2,1329.4M262.7,1306.8L225.1,1307.5M200.4,1306.4L162.8,1306.8M262.3,1284.2L224.8,1284.9M200.0,1283.8L162.5,1284.2M262.0,1261.5L224.4,1261.9M199.7,1261.2L162.5,1261.5M319.4,1296.3L384.1,1295.7M319.8,1313.7L384.5,1313.1M319.8,1331.5L384.5,1330.8M320.1,1348.9L384.8,1348.2M-183.5,1799.9L-183.8,1863.9M-148.0,1799.9L-148.3,1864.3M-112.5,1800.3L-112.8,1864.3M-76.6,1800.3L-77.0,1864.6M-41.1,1800.6L-41.5,1864.6M-5.6,1800.6L-6.0,1865.0M30.2,1800.6L29.9,1865.0M65.7,1800.9L65.4,1865.0M101.2,1800.9L100.9,1865.3M137.1,1801.3L136.7,1865.3M-31.4,1636.7L-32.1,1748.7M-67.2,1636.7L-67.6,1748.7M-102.7,1636.3L-103.1,1748.4M-138.2,1636.3L-138.9,1748.4M-174.1,1636.0L-174.4,1748.1M-209.6,1636.0L-209.9,1748.1M-219.3,1799.9L-219.6,1863.9M-42.5,1478.0L-113.5,1479.0M-43.9,1334.3L-115.2,1335.3M-43.9,1358.3L-114.9,1359.3M-43.6,1382.3L-114.9,1383.0M-43.2,1406.3L-114.5,1407.0M-42.9,1430.3L-114.2,1431.0M-42.9,1454.3L-113.9,1455.0M-139.3,1406.0L-210.2,1406.7M-138.9,1430.0L-209.9,1430.7M-138.6,1453.6L-209.9,1454.7M-138.2,1477.7L-209.6,1478.7M120.4,1717.1L171.2,1716.7M120.0,1681.2L170.5,1680.5M119.3,1645.0L169.8,1644.3M119.0,1613.4L169.4,1613.0M118.6,1582.1L169.1,1581.4M118.3,1550.4L168.7,1549.7M117.9,1518.7L168.4,1518.4M117.6,1487.4L168.0,1486.7M117.2,1455.7L167.7,1455.0M407.8,1261.2L440.5,1261.2M407.8,1278.6L440.9,1278.6M408.1,1296.3L440.9,1296.0M408.5,1331.1L441.2,1330.8M408.8,1348.5L441.2,1348.5M408.8,1366.3L441.2,1365.9M225.4,1352.7L295.4,1352.0M263.0,1334.6L295.4,1334.3M262.7,1317.2L295.0,1316.9M262.3,1299.8L294.7,1299.5M262.0,1265.0L294.4,1264.3M441.9,1443.9L167.7,1443.9M171.2,1750.8L167.3,1408.4M-19.9,1285.9L15.6,1285.6M-19.9,1309.9L16.0,1309.6M-19.5,1333.9L16.3,1333.6M-19.2,1357.9L16.3,1357.6M-18.8,1382.0L16.6,1381.3M-18.5,1405.6L17.0,1405.3M-18.5,1429.6L17.3,1429.3M-18.2,1453.6L17.3,1453.3M-17.8,1477.7L17.7,1477.3M15.6,1301.2L63.6,1300.5M16.0,1330.8L64.0,1330.5M16.3,1360.7L64.3,1360.0M16.6,1390.3L64.7,1390.0M17.0,1420.2L65.0,1419.5M17.3,1450.2L65.4,1449.5M17.7,1479.7L65.7,1479.4M67.1,1600.5L3.1,1601.2M67.5,1636.0L3.4,1637.0M67.8,1671.8L3.8,1672.5M68.5,1707.3L4.1,1708.0M-41.8,1520.1L-48.4,1526.7M-144.1,1526.0L-202.6,1526.0M-232.9,1525.7L-263.1,1525.7M-235.7,1550.4L-263.1,1550.4M-208.9,1519.4L-202.6,1526.0M-137.9,1519.8L-144.1,1526.0M407.1,1211.1L415.1,1202.7M383.8,1408.4L383.8,1443.9M364.6,1408.1L364.6,1443.9M345.5,1408.4L345.5,1443.9M326.7,1408.4L326.7,1443.9M307.6,1408.4L307.6,1443.9M288.4,1408.1L288.4,1443.9M269.3,1408.1L269.3,1443.9M250.2,1408.4L250.2,1443.9M231.0,1408.1L231.0,1443.9M211.9,1408.4L211.9,1443.9M192.7,1408.1L192.7,1443.9M15.3,1271.3L63.3,1270.9M393.5,1209.7L408.1,1195.1M440.9,1301.2L441.9,1443.9M219.5,1868.5L221.6,2029.6M-161.5,1169.3L439.8,1169.3M-39.4,1277.9L-39.0,1277.9M398.8,1408.4L401.5,1411.5M-263.1,1301.2L-137.9,1301.9M326.4,1229.2L375.1,1229.2M408.1,1195.1L407.8,1169.3M-145.9,1378.1L-204.0,1378.8M-161.5,1169.3L-161.5,1301.9M-235.3,1592.8L-235.7,1574.4M115.1,1266.4L114.8,1250.8M-235.3,1583.8L-263.1,1583.4M-204.0,1378.8L-210.6,1385.4M412.0,1411.5L409.2,1404.6M-44.3,1310.6L-115.6,1311.3M-115.6,1319.7L-115.9,1293.6M115.5,1306.8L115.1,1281.0M116.2,1361.8L115.8,1336.0M65.7,1492.3L65.7,1466.2M-257.2,1747.7L-257.6,1799.6M171.2,1748.7L171.5,1748.7M172.6,1865.7L-263.5,1863.6M-67.9,1545.9L-67.2,1617.2M83.8,1374.6L82.4,1256.7M95.3,1256.3L96.7,1370.8M219.5,1869.2L218.5,1770.7M186.8,1833.3L186.8,2035.5M272.8,1250.4L273.8,1362.1M88.7,1250.1L89.0,1221.2L89.0,1215.6L89.0,1210.0L89.4,1204.8L89.4,1199.3L89.7,1194.0L90.1,1188.5L90.1,1183.2L90.4,1177.7L90.8,1175.2L91.1,1172.5L91.1,1170.0L91.5,1167.2L91.5,1164.8L91.5,1164.5L91.8,1162.4L91.8,1160.3L92.2,1158.2L92.5,1156.1L92.5,1154.0L92.9,1151.9L92.9,1149.8L93.2,1147.8L93.2,1145.7L93.6,1143.6L93.9,1141.8L93.9,1139.7L94.3,1137.7L94.3,1135.6L94.6,1133.8L94.6,1131.7L94.9,1130.0L95.3,1127.9L95.3,1126.2L95.6,1124.1L95.6,1122.3L96.0,1120.3L96.0,1118.5L96.3,1116.8L96.3,1114.7L96.7,1113.0L97.0,1111.2L97.0,1109.5L97.4,1107.7L97.4,1106.0L97.7,1104.3L97.7,1102.5L97.7,1100.8L98.1,1099.0L98.1,1097.3L98.4,1095.6L98.4,1093.8L98.8,1092.4L98.8,1090.7L98.8,1088.9L99.1,1087.5L99.1,1085.8L99.1,1084.4L99.5,1082.7L99.5,1081.3L99.5,1079.9L99.8,1078.2L99.8,1076.8L99.8,1075.4L99.8,1074.0L100.2,1072.6L100.2,1071.2L100.2,1069.8L100.2,1068.4L100.2,1067.0L100.5,1066.0L100.5,1064.6L100.5,1063.5L100.5,1062.1L100.5,1061.1L100.5,1060.1L100.9,1059.0L100.9,1058.3L100.9,1057.3L100.9,1056.2L100.9,1055.5L100.9,1054.5L100.9,1053.4L100.9,1052.7L101.2,1051.7L101.2,1051.0L101.2,1050.0L101.2,1048.9L101.2,1048.2L101.2,1047.2L101.2,1046.1L101.2,1045.4L101.2,1044.4L101.2,1043.4L101.2,1042.7L101.2,1041.6L101.2,1036.7M90.1,1250.1L90.1,1220.8L90.4,1215.6L90.4,1210.0L90.4,1204.8L90.8,1199.3L90.8,1194.0L91.1,1188.5L91.5,1183.2L91.8,1177.7L92.2,1175.2L92.2,1172.5L92.5,1169.7L92.5,1167.2L92.9,1164.8L92.9,1164.5L93.2,1162.4L93.2,1160.3L93.6,1158.2L93.6,1156.1L93.9,1154.0L93.9,1151.9L94.3,1149.8L94.6,1147.8L94.6,1145.7L94.9,1143.6L94.9,1141.5L95.3,1139.7L95.3,1137.7L95.6,1135.6L96.0,1133.8L96.0,1131.7L96.3,1130.0L96.3,1127.9L96.7,1125.8L96.7,1124.1L97.0,1122.3L97.4,1120.3L97.4,1118.5L97.7,1116.8L97.7,1114.7L98.1,1113.0L98.1,1111.2L98.4,1109.5L98.4,1107.7L98.8,1106.0L98.8,1104.3L99.1,1102.5L99.1,1100.8L99.5,1099.0L99.5,1097.3L99.5,1095.6L99.8,1093.8L99.8,1092.4L100.2,1090.7L100.2,1088.9L100.2,1087.5L100.5,1085.8L100.5,1084.4L100.5,1082.7L100.9,1081.3L100.9,1079.9L100.9,1078.2L101.2,1076.8L101.2,1075.4L101.2,1074.0L101.2,1072.6L101.6,1071.2L101.6,1069.8L101.6,1068.4L101.6,1067.0L101.6,1066.0L101.9,1064.6L101.9,1063.2L101.9,1062.1L101.9,1060.8L101.9,1060.1L101.9,1059.0L101.9,1058.3L102.3,1057.3L102.3,1056.2L102.3,1055.5L102.3,1054.5L102.3,1053.4L102.3,1052.7L102.3,1051.7L102.3,1051.0L102.3,1050.0L102.6,1048.9L102.6,1048.2L102.6,1047.2L102.6,1046.1L102.6,1045.4L102.6,1044.4L102.6,1043.4L102.6,1042.7L102.6,1041.6L102.6,1036.7M73.4,1248.7L73.4,1246.9L73.4,1244.8L73.0,1242.8L73.0,1240.7L73.0,1238.9L73.0,1220.1L73.0,1218.0L73.0,1216.3L72.7,1214.2L72.7,1212.1L73.0,1210.0L73.0,1204.8L73.4,1199.3L73.4,1194.0L73.7,1188.5L74.1,1183.2L74.4,1177.7L74.4,1175.2L74.8,1172.5L75.1,1169.7L75.1,1167.2L75.5,1164.8L75.5,1164.5L75.5,1162.4L75.8,1160.3L75.8,1158.2L76.2,1156.1L76.2,1154.0L76.5,1151.9L76.9,1149.8L76.9,1147.8L77.2,1145.7L77.2,1143.6L77.5,1141.5L77.5,1139.7L77.9,1137.7L78.2,1135.6L78.2,1133.8L78.6,1131.7L78.6,1129.7L78.9,1127.9L78.9,1125.8L79.3,1124.1L79.6,1122.3L79.6,1120.3L80.0,1118.5L80.0,1116.8L80.3,1114.7L80.3,1113.0L80.7,1111.2L80.7,1109.5L81.0,1107.7L81.0,1106.0L81.4,1104.3L81.4,1102.5L81.7,1100.8L81.7,1099.0L82.1,1097.3L82.1,1095.6L82.4,1093.8L82.4,1092.4L82.4,1090.7L82.8,1088.9L82.8,1087.5L82.8,1085.8L83.1,1084.4L83.1,1082.7L83.1,1081.3L83.5,1079.9L83.5,1078.2L83.5,1076.8L83.5,1075.4L83.8,1074.0L83.8,1072.6L83.8,1071.2L83.8,1069.8L84.2,1068.4L84.2,1067.0L84.2,1066.0L84.2,1064.6L84.2,1063.2L84.5,1062.1L84.5,1060.8L84.5,1060.1L84.5,1059.0L84.5,1058.3L84.5,1057.3L84.5,1056.2L84.5,1055.5L84.9,1054.5L84.9,1053.4L84.9,1052.7L84.9,1051.7L84.9,1050.7L84.9,1050.0L84.9,1048.9L84.9,1048.2L84.9,1047.2L84.9,1046.1L84.9,1045.4L85.2,1044.4L85.2,1043.4L85.2,1042.7L85.2,1041.6L85.2,1036.7M72.7,1248.7L72.7,1246.9L72.7,1244.8L72.7,1242.8L72.3,1240.7L72.3,1238.9L72.3,1220.1L72.3,1218.0L72.3,1216.3L72.3,1214.2L72.3,1212.1L72.3,1210.0L72.3,1204.8L72.7,1199.3L72.7,1194.0L73.0,1188.5L73.4,1183.2L73.7,1177.7L73.7,1175.2L74.1,1172.5L74.4,1169.7L74.4,1167.2L74.8,1164.8L74.8,1164.5L74.8,1162.4L75.1,1160.3L75.5,1158.2L75.5,1156.1L75.8,1154.0L75.8,1151.9L76.2,1149.8L76.2,1147.8L76.5,1145.7L76.5,1143.6L76.9,1141.5L77.2,1139.7L77.2,1137.7L77.5,1135.6L77.5,1133.8L77.9,1131.7L77.9,1129.7L78.2,1127.9L78.6,1125.8L78.6,1124.1L78.9,1122.3L78.9,1120.3L79.3,1118.5L79.3,1116.8L79.6,1114.7L79.6,1113.0L80.0,1111.2L80.3,1109.5L80.3,1107.7L80.7,1106.0L80.7,1104.3L80.7,1102.5L81.0,1100.8L81.0,1099.0L81.4,1097.3L81.4,1095.6L81.7,1093.8L81.7,1092.4L81.7,1090.7L82.1,1088.9L82.1,1087.5L82.1,1085.8L82.4,1084.4L82.4,1082.7L82.4,1081.3L82.8,1079.9L82.8,1078.2L82.8,1076.8L83.1,1075.4L83.1,1074.0L83.1,1072.6L83.1,1071.2L83.5,1069.8L83.5,1068.4L83.5,1067.0L83.5,1066.0L83.5,1064.6L83.5,1063.2L83.8,1062.1L83.8,1060.8L83.8,1060.1L83.8,1059.0L83.8,1058.3L83.8,1057.3L83.8,1056.2L84.2,1055.5L84.2,1054.5L84.2,1053.4L84.2,1052.7L84.2,1051.7L84.2,1050.7L84.2,1050.0L84.2,1048.9L84.2,1048.2L84.5,1047.2L84.5,1046.1L84.5,1045.4L84.5,1044.4L84.5,1043.4L84.5,1042.7L84.5,1041.6L84.5,1036.7M107.5,1250.4L107.5,1248.3L107.5,1245.9L107.8,1243.8L107.8,1241.7L107.8,1239.6L107.8,1220.8L108.2,1218.7L108.2,1216.7L108.2,1214.6L108.5,1212.5L108.5,1210.4L108.5,1204.8L108.9,1199.6L108.9,1194.0L109.2,1188.8L109.6,1183.2L109.9,1178.0L109.9,1175.2L110.3,1172.5L110.6,1170.0L110.6,1167.2L111.0,1164.8L111.0,1164.5L111.0,1162.4L111.3,1160.3L111.7,1158.2L111.7,1156.1L112.0,1154.0L112.0,1151.9L112.3,1149.8L112.3,1147.8L112.7,1145.7L112.7,1143.6L113.0,1141.8L113.4,1139.7L113.4,1137.7L113.7,1135.6L113.7,1133.8L114.1,1131.7L114.1,1130.0L114.4,1127.9L114.8,1126.2L114.8,1124.1L115.1,1122.3L115.1,1120.3L115.5,1118.5L115.5,1116.8L115.8,1114.7L115.8,1113.0L116.2,1111.2L116.5,1109.5L116.5,1107.7L116.9,1106.0L116.9,1104.3L116.9,1102.5L117.2,1100.8L117.2,1099.0L117.6,1097.3L117.6,1095.6L117.9,1094.2L117.9,1092.4L117.9,1090.7L118.3,1089.3L118.3,1087.5L118.3,1085.8L118.6,1084.4L118.6,1083.0L118.6,1081.3L119.0,1079.9L119.0,1078.5L119.0,1076.8L119.3,1075.4L119.3,1074.0L119.3,1072.6L119.3,1071.2L119.7,1069.8L119.7,1068.4L119.7,1067.4L119.7,1066.0L119.7,1064.6L119.7,1063.5L120.0,1062.1L120.0,1061.1L120.0,1060.1L120.0,1059.0L120.0,1058.3L120.0,1057.3L120.0,1056.2L120.4,1055.5L120.4,1054.5L120.4,1053.8L120.4,1052.7L120.4,1051.7L120.4,1051.0L120.4,1050.0L120.4,1048.9L120.4,1048.2L120.4,1047.2L120.7,1046.1L120.7,1045.4L120.7,1044.4L120.7,1043.7L120.7,1042.7L120.7,1041.6L120.7,1036.7M106.8,1250.4L106.8,1248.3L107.1,1245.9L107.1,1243.8L107.1,1241.7L107.1,1239.6L107.5,1220.8L107.5,1218.7L107.5,1216.7L107.5,1214.6L107.8,1212.5L107.8,1210.4L107.8,1204.8L108.2,1199.6L108.2,1194.0L108.5,1188.8L108.9,1183.2L109.2,1178.0L109.6,1175.2L109.6,1172.5L109.9,1170.0L109.9,1167.2L110.3,1164.8L110.3,1164.5L110.6,1162.4L110.6,1160.3L111.0,1158.2L111.0,1156.1L111.3,1154.0L111.3,1151.9L111.7,1149.8L111.7,1147.8L112.0,1145.7L112.3,1143.6L112.3,1141.8L112.7,1139.7L112.7,1137.7L113.0,1135.6L113.0,1133.8L113.4,1131.7L113.7,1130.0L113.7,1127.9L114.1,1126.2L114.1,1124.1L114.4,1122.3L114.4,1120.3L114.8,1118.5L115.1,1116.8L115.1,1114.7L115.5,1113.0L115.5,1111.2L115.8,1109.5L115.8,1107.7L116.2,1106.0L116.2,1104.3L116.5,1102.5L116.5,1100.8L116.9,1099.0L116.9,1097.3L116.9,1095.6L117.2,1094.2L117.2,1092.4L117.6,1090.7L117.6,1089.3L117.6,1087.5L117.9,1085.8L117.9,1084.4L117.9,1083.0L118.3,1081.3L118.3,1079.9L118.3,1078.5L118.3,1076.8L118.6,1075.4L118.6,1074.0L118.6,1072.6L118.6,1071.2L119.0,1069.8L119.0,1068.4L119.0,1067.4L119.0,1066.0L119.0,1064.6L119.3,1063.5L119.3,1062.1L119.3,1061.1L119.3,1060.1L119.3,1059.0L119.3,1058.3L119.3,1057.3L119.7,1056.2L119.7,1055.5L119.7,1054.5L119.7,1053.8L119.7,1052.7L119.7,1051.7L119.7,1051.0L119.7,1050.0L119.7,1048.9L120.0,1048.2L120.0,1047.2L120.0,1046.1L120.0,1045.4L120.0,1044.4L120.0,1043.7L120.0,1042.7L120.0,1041.6L120.0,1036.7M325.3,1383.7L380.3,1383.7L385.2,1378.8M290.9,1383.7L230.7,1383.7L225.8,1378.8M186.8,1833.3L186.1,1827.0L184.4,1821.1L181.3,1815.6L177.4,1810.7L172.6,1806.5L167.0,1803.7L160.7,1802.0L154.5,1801.3M120.4,1736.6L121.0,1740.7L123.1,1744.2L125.9,1747.0L129.4,1748.7L133.2,1749.4M9.0,1554.2L57.0,1554.6L66.8,1564.3M114.8,1241.0L116.2,1374.0L126.3,1383.7M199.7,1239.3L201.1,1378.8L196.6,1383.7M225.8,1378.8L224.1,1239.3L228.9,1234.4M294.0,1239.3L295.7,1378.8L290.9,1383.7M120.4,1736.6L116.9,1418.1L126.3,1408.4M62.9,1240.7L66.1,1515.6L56.7,1525.3M-17.5,1518.4L-20.6,1240.7L-14.3,1234.4M-137.9,1302.3L-138.6,1237.5L-141.7,1234.4M-137.9,1519.8L-139.3,1384.7L-145.9,1378.1M4.8,1748.7L2.4,1560.8L9.0,1554.2M441.9,1443.9L439.8,1169.3L-161.5,1169.3M-48.4,1526.7L-106.5,1526.4L-113.2,1519.8M401.5,1443.9L401.5,1411.5L441.6,1411.5M388.0,1242.1L387.3,1237.9L385.5,1234.4L382.7,1231.6L379.3,1229.9L375.1,1229.2M388.0,1242.1L388.3,1267.1L383.8,1271.6L319.1,1272.3L313.8,1267.1L313.5,1242.4M326.4,1229.2L322.5,1229.9L318.7,1231.6L315.9,1234.8L314.2,1238.2L313.5,1242.4M-67.2,1617.2L-67.9,1545.9L-203.3,1545.5L-207.1,1546.2L-210.9,1548.0L-213.7,1551.1L-215.5,1554.6L-216.2,1558.7L-215.8,1604.0L-215.1,1607.8L-213.4,1611.6L-210.2,1614.4L-206.8,1616.2L-202.9,1616.5M-263.1,1360.0L-150.0,1358.6L-145.9,1358.3L-142.4,1356.2L-139.6,1353.4L-137.9,1349.6L-137.2,1345.8L-137.9,1301.9L-263.1,1301.2L-263.1,1360.0M-202.9,1616.5L-29.3,1617.2L-25.5,1616.5L-21.6,1614.8L-18.8,1612.0L-17.1,1608.2L-16.4,1604.3L-16.8,1558.7L-17.5,1554.9L-19.5,1551.4L-22.3,1548.6L-25.8,1546.6L-29.6,1546.2L-67.9,1545.9L-67.2,1617.2M-232.9,1525.7L-235.7,1550.4L-234.6,1636.0M-43.2,1229.2L-118.4,1229.2L-121.5,1232.3L-121.2,1274.1L-39.7,1273.0L-40.1,1232.3L-43.2,1229.2M415.1,1202.7L407.1,1211.1L399.8,1203.8M107.8,1766.8L107.1,1762.7L105.4,1759.2L102.6,1756.4L98.8,1754.3L94.9,1754.0L90.8,1754.3L87.3,1756.4L84.5,1759.2L82.8,1762.7L82.1,1766.8L82.8,1770.7L84.5,1774.5L87.3,1777.3L90.8,1779.0L94.9,1779.7L98.8,1779.0L102.6,1777.3L105.4,1774.5L107.1,1770.7L107.8,1766.8M100.9,1539.6L100.2,1535.4L98.1,1531.6L95.3,1528.5L91.5,1526.4L87.3,1525.7L82.8,1526.4L78.9,1528.5L76.2,1531.6L74.1,1535.4L73.4,1539.6L74.1,1543.8L76.2,1547.6L78.9,1550.7L82.8,1552.5L87.3,1553.2L91.5,1552.5L95.3,1550.7L98.1,1547.6L100.2,1543.8L100.9,1539.6M103.6,1395.9L103.0,1392.4L100.9,1389.3L97.7,1386.8L93.9,1386.1L90.1,1386.8L86.9,1389.3L84.9,1392.4L84.2,1395.9L84.9,1399.7L86.9,1402.8L90.1,1404.9L93.9,1405.6L97.7,1404.9L100.9,1402.8L103.0,1399.7L103.6,1395.9M96.7,1519.4L97.4,1519.4L98.1,1519.1L98.4,1518.4L97.4,1421.3L97.0,1420.2L96.3,1419.9M86.2,1416.4L91.1,1418.8L96.3,1419.9M86.2,1416.4L85.6,1416.4L84.9,1416.8L84.5,1417.8L85.6,1514.5L85.9,1515.6L86.6,1515.9M96.7,1519.4L91.8,1517.0L86.6,1515.9M87.3,1564.0L86.6,1564.3L86.2,1565.4L88.0,1739.7L88.7,1740.7L89.4,1741.1M99.5,1742.8L94.6,1741.4L89.4,1741.1M99.5,1742.8L100.5,1742.5L101.2,1741.4L99.1,1561.2L98.8,1560.5L98.1,1560.1L97.0,1560.1M87.3,1564.0L92.5,1562.6L97.0,1560.1M-222.4,1778.7L-215.5,1780.1L-208.5,1780.4L14.2,1781.5L69.5,1779.7L70.2,1779.4L70.6,1778.7L70.6,1777.6L66.8,1769.6L66.4,1768.9L65.7,1768.6L-208.5,1767.5L-215.5,1767.9L-222.4,1769.3L-224.5,1770.3L-225.9,1772.8L-225.9,1775.2L-224.5,1777.3L-222.4,1778.7M95.3,1256.3L94.9,1253.9L93.6,1251.8L91.5,1250.4L88.7,1250.1L86.2,1250.8L84.2,1252.2L82.8,1254.2L82.4,1256.7M95.6,1372.2L96.7,1371.5L96.7,1370.8M95.6,1372.2L90.8,1373.3L85.9,1375.7M83.8,1374.6L84.2,1375.3L85.2,1375.7L85.9,1375.7M103.6,1395.9L103.0,1392.4L100.9,1389.3L97.7,1386.8L93.9,1386.1L90.1,1386.8L86.9,1389.3L84.9,1392.4L84.2,1395.9L84.9,1399.7L86.9,1402.8L90.1,1404.9L93.9,1405.6L97.7,1404.9L100.9,1402.8L103.0,1399.7L103.6,1395.9M218.5,1770.7L210.5,1763.7L201.4,1758.1L191.7,1754.0L181.6,1751.2L171.2,1749.8M77.2,1165.5L78.2,1165.5L78.2,1164.8L77.2,1164.8M107.1,1165.5L106.1,1165.5L106.1,1164.8L107.1,1164.8M91.8,1165.5L92.9,1165.5L92.9,1164.8L91.8,1164.8M89.4,1170.4L94.9,1170.4L94.9,1164.8L89.4,1164.8M77.2,1169.3L81.7,1169.3L81.7,1164.8L77.2,1164.8M107.1,1169.3L102.6,1169.3L102.6,1164.8L107.1,1164.8","roads":"M570.0,1970.8L221.6,2029.6M186.8,2035.5L-416.6,2137.8M576.9,2060.6L-409.7,2227.6","ghost":"","parks":[],"texts":[["10.23",424,1186,8.7,31.9,33.4],["11.1",384.1,1189.5,8.7,37.6,40.4],["11.22",-150.9,1189.5,8.7,21.2,40.4],["11.21",-129.9,1189.5,8.7,20.9,40.4],["11.20",-108.8,1189.5,8.7,21.2,40.4],["11.19",-87.8,1189.5,8.7,20.9,40.4],["11.18",-66.7,1189.5,8.7,21.2,40.4],["11.17",-45.7,1189.5,8.7,20.9,40.4],["11.16",-24.6,1189.5,8.7,21.2,40.4],["11.15",-3.6,1189.5,8.7,20.9,40.4],["11.14",17.4,1189.5,8.7,20.9,40.4],["11.13",45.2,1189.5,8.7,34.7,40.4],["11.12",134.9,1189.5,8.7,39.8,40.4],["11.11",165.4,1189.5,8.7,21.2,40.4],["11.10",186.4,1189.5,8.7,20.9,40.4],["11.9",207.5,1189.5,8.7,21.2,40.4],["11.8",228.6,1189.5,8.7,20.9,40.4],["11.7",249.6,1189.5,8.7,21.2,40.4],["11.6",270.6,1189.5,8.7,20.9,40.4],["11.5",291.8,1189.5,8.7,21.3,40.4],["11.4",312.8,1189.5,8.7,20.8,40.4],["11.3",333.9,1189.5,8.7,21.3,40.4],["11.2",354.9,1189.5,8.7,20.8,40.4],["10.19",423.8,1218.6,8.7,33,31.7],["5.16",-150,1245.7,8.7,23,22.6],["2.28",39.1,1252.7,8.7,47.9,36.7],["2.29",138.6,1250.2,8.7,47.4,31.7],["8.12",181.1,1247.9,8.7,37.5,26.9],["8.11",243.1,1248,8.7,37.6,27.3],["10.17",424,1247.8,8.7,32.9,26.8],["9.14",283.5,1249.5,8.7,21.4,30.1],["5.14",-149.9,1266.6,8.7,23.2,19.2],["10.15",424.2,1269.9,8.7,32.8,17.4],["8.10",181.3,1272.6,8.7,37.5,22.6],["9.12",283.7,1273.4,8.7,21.4,17.7],["4.19",-2.4,1260.1,8.7,35.6,51.3],["8.9",243.3,1273.1,8.7,37.6,22.8],["2.27",138.9,1279.8,8.7,47.4,27.5],["2.26",39.5,1286,8.7,47.9,29.7],["9.9",335.5,1262.7,8.7,32.3,66.9],["10.10",367.8,1262.5,8.7,32.4,66.6],["10.13",424.3,1287.4,8.7,32.8,17.5],["5.12",-149.7,1289,8.7,23.5,25.7],["9.10",283.9,1290.8,8.7,21.5,17.4],["8.8",181.6,1295.2,8.7,37.4,22.6],["8.7",243.6,1296,8.7,37.6,22.6],["5.17",-97.8,1270.1,8.7,35.5,81.9],["4.18",-62.3,1270,8.7,35.5,81.5],["4.17",-2.1,1297.7,8.7,35.6,24],["2.25",139.3,1307.3,8.7,47.5,27.5],["9.8",284.1,1308.2,8.7,21.5,17.4],["9.7",335.7,1304.8,8.7,32.3,17.4],["10.8",368,1304.5,8.7,32.4,17.4],["10.11",424.5,1304.9,8.7,32.7,17.4],["2.24",39.8,1315.7,8.7,47.9,29.8],["8.6",181.8,1317.8,8.7,37.4,22.7],["5.15",-97.5,1323,8.7,35.6,23.9],["4.16",-62,1322.6,8.7,35.5,23.8],["4.15",-1.8,1321.7,8.7,35.7,24],["8.5",243.9,1318.7,8.7,37.5,22.7],["9.6",284.3,1325.7,8.7,21.6,17.4],["9.5",335.9,1322.4,8.7,32.3,17.8],["10.6",368.3,1322.1,8.7,32.4,17.7],["10.9",424.7,1322.3,8.7,32.7,17.4],["2.23",139.6,1334.8,8.7,47.5,27.5],["2.22",40.2,1345.5,8.7,47.9,29.7],["8.4",182.1,1340.6,8.7,37.3,22.8],["8.3",244.2,1341.2,8.7,37.5,22.6],["9.4",284.5,1343.3,8.7,21.6,17.7],["9.3",336.1,1340,8.7,32.3,17.4],["10.4",368.5,1339.7,8.7,32.4,17.4],["10.7",424.8,1339.7,8.7,32.6,17.6],["5.13",-97.3,1347,8.7,35.6,24],["4.14",-61.7,1346.5,8.7,35.5,24],["4.13",-1.5,1345.7,8.7,35.7,24],["10.5",425,1357.3,8.7,32.5,17.6],["2.21",139.9,1366.1,8.7,47.6,35.2],["8.2",182.4,1367.9,8.7,37.3,31.7],["6.22",-249,1369.5,8.7,28.3,19.5],["5.11",-97,1370.9,8.7,35.6,23.8],["4.12",-61.4,1370.5,8.7,35.5,23.9],["4.11",-1.3,1369.6,8.7,35.7,23.8],["2.20",40.5,1375.2,8.7,47.9,29.8],["8.1",244.5,1368.1,8.7,37.5,31.2],["9.2",279.4,1367.9,8.7,32.4,31.6],["9.1",336.6,1366.2,8.7,32.2,35],["10.2",368.9,1366,8.7,32.5,35.4],["10.3",425.1,1374.9,8.7,32.5,17.6],["6.20",-248.9,1388.9,8.7,28.6,19.4],["6.9",-192.7,1392.6,8.7,35.6,27.9],["5.10",-157,1392.2,8.7,35.7,27.9],["5.9",-96.7,1394.8,8.7,35.7,24],["4.10",-61.1,1394.5,8.7,35.5,24],["4.9",-1,1393.5,8.7,35.7,23.8],["10.1",425.4,1413.8,8.7,32.4,60.2],["2.18",40.9,1405,8.7,47.9,29.7],["6.18",-248.8,1408.3,8.7,28.8,19.4],["6.7",-192.4,1418.5,8.7,35.5,24],["5.8",-156.8,1418.2,8.7,35.7,24],["5.7",-96.4,1418.8,8.7,35.7,24],["4.8",-60.8,1418.5,8.7,35.5,24],["4.7",-0.7,1417.4,8.7,35.7,24],["7.6",278.9,1426.2,8.7,19.1,35.5],["7.7",298,1426.2,8.7,19.2,35.5],["6.16",-248.6,1427.7,8.7,29.1,19.2],["7.1",180.1,1426.2,8.7,25.1,35.5],["7.2",202.3,1426.2,8.7,19.2,35.5],["7.3",221.4,1426.2,8.7,19.1,35.5],["7.4",240.6,1426.2,8.7,19.2,35.5],["7.5",259.8,1426.2,8.7,19.1,35.5],["7.8",317.1,1426.2,8.7,19.1,35.5],["7.9",336.1,1426.2,8.7,18.8,35.5],["7.10",355.1,1426.2,8.7,19.1,35.5],["7.11",374.2,1426.2,8.7,19.2,35.5],["7.12",392.6,1426.2,8.7,17.7,35.5],["2.16",41.2,1434.8,8.7,47.8,30],["6.5",-192.1,1442.5,8.7,35.5,23.9],["5.6",-156.5,1442,8.7,35.7,23.7],["5.5",-96.1,1442.8,8.7,35.7,24],["4.6",-60.5,1442.5,8.7,35.6,24],["4.5",-0.4,1441.4,8.7,35.8,24],["6.14",-248.5,1447,8.7,29.4,19.5],["2.19",142.5,1431.8,8.7,50.5,46.9],["2.14",41.6,1464.7,8.7,47.8,29.7],["6.12",-248.4,1466.5,8.7,29.6,19.5],["6.3",-191.8,1466.4,8.7,35.5,24],["5.4",-156.3,1465.9,8.7,35.6,24.1],["5.3",-95.9,1466.8,8.7,35.8,23.9],["4.4",-60.2,1466.4,8.7,35.6,23.8],["4.3",-0.2,1465.4,8.7,35.8,24],["2.17",142.9,1471.1,8.7,50.5,31.7],["6.10",-248.3,1486,8.7,29.9,19.4],["6.1",-191.3,1502.2,8.7,35.4,47.6],["5.2",-155.8,1502,8.7,35.6,48.1],["5.1",-95.5,1502.6,8.7,35.8,47.8],["4.2",-59.8,1502.5,8.7,35.6,48.4],["4.1",0.3,1501.3,8.7,35.8,47.6],["2.12",42.1,1502.4,8.7,47.8,45.7],["2.15",143.2,1502.7,8.7,50.5,31.6],["6.8",-248.1,1510.7,8.7,30.3,30],["6.6",-249.1,1538.1,8.7,28.4,24.7],["2.13",143.6,1534.2,8.7,50.6,31.4],["6.4",-249.5,1567,8.7,27.6,33.2],["2.11",143.9,1565.8,8.7,50.6,31.7],["2.10",34.8,1577.6,6.3,64.3,46.5],["2.9",144.3,1597.4,8.7,50.6,31.5],["6.2",-165.3,1609.7,8.7,196,52],["2.8",35.3,1618.7,6.3,64.3,35.7],["2.7",144.6,1628.9,8.7,50.6,31.4],["3.7",-236.5,1659.8,8.7,53.7,48.1],["3.6",-191.9,1660,8.7,35.5,48],["3.5",-156.2,1660.1,8.7,35.9,47.9],["3.4",-120.5,1660.3,8.7,35.5,47.9],["3.3",-85,1660.5,8.7,35.5,47.8],["3.2",-49.3,1660.6,8.7,35.8,47.8],["3.1",-14,1660.8,8.7,34.9,47.7],["2.6",35.7,1654.3,6.3,64.2,35.7],["2.5",145,1662.7,8.7,50.6,36.2],["2.4",36.2,1689.9,6.3,64.2,35.5],["2.3",145.4,1698.8,8.7,50.6,36.1],["2.2",36.6,1728.3,6.3,64.1,41.3],["1.14",-236.6,1715.8,8.7,53.5,64],["1.12",-192.1,1716,8.7,35.5,64],["1.10",-156.6,1716.1,8.7,35.5,64.1],["1.8",-121,1716.3,8.7,35.8,64.1],["1.6",-85.3,1716.4,8.7,35.5,64.1],["1.4",-49.8,1716.6,8.7,35.5,64.1],["1.2",-13.7,1716.7,8.7,36.8,64.2],["2.1",146,1733.1,8.7,50.1,32.5],["32.1",-241.5,1831.8,6.3,44,64],["12.1",-201.6,1831.9,6.3,35.8,64.1],["91.1",-166,1832.1,6.3,35.5,64.1],["71.1",-130.5,1832.2,6.3,35.5,64.1],["51.1",-94.8,1832.4,6.3,35.8,64.1],["31.1",-59.2,1832.6,6.3,35.5,64.2],["11.1",-23.7,1832.7,6.3,35.5,64.2],["9.1",12,1832.9,6.3,35.9,64.2],["7.1",47.7,1833,6.3,35.5,64.2],["5.1",83.2,1833.2,6.3,35.5,64.3],["3.1",118.9,1833.4,6.3,35.8,64.3],["1.1",154.6,1807.5,6.3,35.7,116.3]],"labels":[["Bridge",62.7,1153.9,10,"mctx-bl","bridge"],["Kacha Road & Water Course 22'",190.3,1164.0,9,"mctx-r",null],["Main Jhang Road",45.3,2113.8,30,"mctx-m2","main_road",9.516967665479603],["Entrance",242.5,1922.4,14,"mctx-e","entrance"]],"bridge":[80.1,1136.5,40.6,29.0],"bbox":[-263.5,1036.7,441.9,2240.0],"name_at":[277.3,1545.4]} };

  function forProject(projectId) {
    var pr = Db.all('Projects').filter(function (x) { return x.id === projectId; })[0];
    return pr && DATA[pr.code] ? DATA[pr.code] : null;
  }

  return { forProject: forProject };
})();

// ======================================================================== MapData.gs
/**
 * MapData: the site plan bundled with the code, per project code. When present it is used instead of the
 * MapShapes sheet. RG2 (Royal City) was rebuilt from RG_OR_RG2.pdf (11 Dec 2026, the revised plan with
 * roundabouts and the sports ground). Item tags: corner (row-end plots; the magenta frontage boxes on the plan
 * plus every other row end), park (faces a park across one road), main (on Street 21, the 80 ft main road).
 * Corner, park-facing and main-road plots carry 10% extra.
 */
var MapData = (function () {
  var DATA = { RG2: {"view":[25,20,725,1137],"base":"M127.7,902.8L237.3,902.8M728.0,1150.9L728.0,860.7M174.3,580.9L174.3,442.0M66.1,1022.5L76.2,952.9M314.2,435.0L127.7,434.7M226.5,407.6L137.4,407.6M314.2,381.8L284.6,381.8M256.1,381.8L204.2,381.8M259.2,378.7L256.1,381.8M200.7,378.3L204.2,381.8M171.9,381.8L143.3,381.8M175.0,378.3L171.9,381.8M284.6,395.4L278.7,401.3M25.0,670.6L76.2,670.6M57.4,23.4L57.4,360.6M109.2,23.4L109.2,356.1M25.0,343.5L57.4,343.5M25.0,320.6L57.4,320.6M25.0,297.9L57.4,297.9M25.0,275.0L57.4,275.0M25.0,229.4L57.4,229.4M25.0,206.4L57.4,206.4M25.0,183.8L57.4,183.8M25.0,160.8L57.4,160.8M25.0,138.2L57.4,138.2M25.0,115.2L57.4,115.2M25.0,92.3L57.4,92.3M25.0,69.6L57.4,69.6M25.0,46.7L57.4,46.7M25.0,1150.5L25.0,434.7M27.4,1150.5L27.4,23.4M76.2,952.9L76.2,855.1M76.2,759.0L76.2,441.7M127.7,964.7L127.7,871.8M127.7,739.2L127.7,442.0M25.0,434.7L25.0,23.4M127.7,434.7L127.7,417.3M137.4,407.6L127.7,417.3M127.7,580.9L233.1,580.9M25.0,642.5L76.2,642.5M25.0,614.6L76.2,614.6M25.0,586.4L76.2,586.4M25.0,558.2L76.2,558.2M25.0,530.4L76.2,530.4M25.0,502.2L76.2,502.2M25.0,474.4L76.2,474.4M141.9,23.4L141.9,175.1M284.6,395.4L284.6,164.0M259.2,378.7L259.2,164.0M230.0,435.0L230.0,434.7M230.0,381.8L230.0,164.0M200.7,378.3L200.7,164.0M145.8,381.8L145.8,164.0M175.0,378.3L175.0,164.0M179.5,164.0L179.9,164.0M143.3,381.8L143.3,175.1M145.8,199.5L175.0,199.5M200.7,199.5L259.2,199.5M284.6,199.5L314.2,199.5M145.8,216.9L175.0,216.9M200.7,216.9L259.2,216.9M284.6,216.9L314.2,216.9M145.8,234.3L175.0,234.3M200.7,234.3L259.2,234.3M284.6,234.3L314.2,234.3M145.8,252.0L175.0,252.0M200.7,252.0L259.2,252.0M284.6,252.0L314.2,252.0M145.8,269.4L175.0,269.4M200.7,269.4L259.2,269.4M284.6,269.4L314.2,269.4M145.8,286.8L175.0,286.8M200.7,286.8L259.2,286.8M284.6,286.8L314.2,286.8M145.8,304.2L175.0,304.2M200.7,304.2L259.2,304.2M284.6,304.2L314.2,304.2M145.8,321.6L175.0,321.6M200.7,321.6L259.2,321.6M284.6,321.6L314.2,321.6M145.8,339.3L175.0,339.3M200.7,339.3L259.2,339.3M284.6,339.3L314.2,339.3M145.8,356.7L175.0,356.7M200.7,356.7L259.2,356.7M284.6,356.7L314.2,356.7M109.2,311.9L145.8,311.9M109.2,289.2L145.8,289.2M109.2,266.3L145.8,266.3M109.2,243.3L145.8,243.3M109.2,220.7L145.8,220.7M109.2,197.7L145.8,197.7M109.2,175.1L145.8,175.1M109.2,152.1L144.7,152.1M109.2,129.2L144.7,129.5M109.2,106.5L144.7,106.5M109.2,83.6L144.7,83.6M109.2,60.9L144.7,60.9M25.0,735.7L76.2,735.7M25.0,502.2L76.2,502.2M25.0,530.4L76.2,530.4M25.0,558.2L76.2,558.2M25.0,586.4L76.2,586.4M25.0,614.6L76.2,614.6M25.0,642.5L76.2,642.5M25.0,670.6L76.2,670.6M237.3,1150.5L237.3,827.9M664.6,898.2L664.6,823.4M668.1,901.4L664.6,898.2M668.1,819.9L664.6,823.4M309.0,1150.5L309.0,923.6M304.4,794.2L304.4,580.9M268.3,1150.5L268.3,926.8M263.7,791.1L263.7,580.9M314.2,1150.5L314.2,923.6M309.7,794.2L309.7,580.9M354.9,1150.5L354.9,926.8M350.4,791.1L350.4,580.9M347.2,794.2L350.4,791.1M381.4,791.1L381.4,580.9M422.1,1150.9L422.1,923.6M417.5,794.2L417.5,580.9M426.9,1150.9L426.9,923.6M422.8,794.2L422.8,580.9M463.5,1150.9L463.5,926.8M459.0,791.1L459.0,580.9M455.8,794.2L459.0,791.1M494.1,1150.9L494.1,926.8M497.2,923.6L494.1,926.8M489.6,791.1L489.6,580.9M526.5,1150.9L526.5,923.6M522.3,794.2L522.3,581.2M531.7,1150.9L531.7,923.6M527.2,794.2L527.2,581.2M564.1,1150.9L564.1,926.8M559.5,791.1L559.5,581.2M590.5,791.1L590.5,581.2M627.0,1150.9L627.0,923.6M622.9,794.2L622.9,581.2M632.3,1150.5L632.3,923.6M628.1,794.2L628.1,581.2M664.6,1150.9L664.6,926.8M660.4,791.1L660.4,581.2M695.6,1150.9L695.6,901.4M691.1,791.1L691.1,581.2M723.4,860.7L723.4,581.2M127.7,580.9L233.1,580.9M263.7,745.8L350.4,745.8M263.7,628.2L350.4,628.2M263.7,651.5L350.4,651.5M263.7,675.2L350.4,675.2M263.7,698.8L350.4,698.8M263.7,722.5L350.4,722.5M381.4,755.9L459.0,755.9M381.4,734.0L459.0,734.0M381.4,602.8L459.0,602.8M381.4,624.7L459.0,624.7M381.4,646.6L459.0,646.6M381.4,668.2L459.0,668.2M381.4,690.1L459.0,690.1M381.4,712.1L459.0,712.1M489.6,754.5L559.5,754.5M489.6,619.5L559.5,619.5M489.6,600.3L559.5,600.3M489.6,639.0L559.5,639.0M489.6,658.1L559.5,658.1M489.6,677.3L559.5,677.3M489.6,696.7L559.5,696.7M489.6,715.9L559.5,715.9M489.6,735.0L559.5,735.0M590.5,754.5L660.4,754.5M590.5,619.5L660.4,619.5M590.5,600.3L660.4,600.3M590.5,639.0L660.4,639.0M590.5,658.1L660.4,658.1M590.5,677.6L660.4,677.6M590.5,696.7L660.4,696.7M590.5,715.9L660.4,715.9M590.5,735.4L660.4,735.4M691.1,754.5L726.2,754.5M691.1,619.8L726.2,619.8M691.1,600.3L726.2,600.3M691.1,639.0L726.2,639.0M691.1,658.1L726.2,658.1M691.1,677.6L726.2,677.6M691.1,696.7L726.2,696.7M691.1,715.9L726.2,715.9M691.1,735.4L726.2,735.4M494.1,1112.3L564.1,1112.3M494.1,977.6L564.1,977.6M494.1,958.1L564.1,958.1M494.1,996.7L564.1,996.7M494.1,1015.9L564.1,1015.9M494.1,1035.3L564.1,1035.3M494.1,1054.5L564.1,1054.5M494.1,1073.6L564.1,1073.6M494.1,1093.1L564.1,1093.1M594.7,1112.3L664.6,1112.3M594.7,977.6L664.6,977.6M594.7,958.1L664.6,958.1M594.7,996.7L664.6,996.7M594.7,1015.9L664.6,1015.9M594.7,1035.3L664.6,1035.3M594.7,1054.5L664.6,1054.5M594.7,1073.6L664.6,1073.6M594.7,1093.1L664.6,1093.1M695.6,1112.3L730.4,1112.3M695.6,977.6L730.4,977.6M695.6,958.4L730.4,958.4M695.6,996.7L730.4,996.7M695.6,1016.2L730.4,1016.2M695.6,1035.3L730.4,1035.3M695.6,1054.5L730.4,1054.5M695.6,1074.0L730.4,1074.0M695.6,1093.1L730.4,1093.1M385.5,1107.0L463.5,1107.0M385.5,1085.1L463.5,1085.1M385.5,953.9L463.5,953.9M385.5,975.8L463.5,975.8M385.5,997.8L463.5,997.8M385.5,1019.7L463.5,1019.7M385.5,1041.6L463.5,1041.6M385.5,1063.2L463.5,1063.2M268.3,1079.9L354.9,1079.9M268.3,961.9L354.9,961.9M268.3,985.6L354.9,985.6M268.3,1009.2L354.9,1009.2M268.3,1032.6L354.9,1032.6M268.3,1056.2L354.9,1056.2M268.3,1126.9L354.9,1126.9M268.3,1103.6L354.9,1103.6M385.5,1129.0L463.5,1129.0M494.1,1131.4L564.1,1131.4M594.7,1131.7L664.6,1131.7M695.6,1131.7L730.4,1131.7M263.7,604.5L350.4,604.5M166.3,794.2L220.2,794.2M140.5,774.7L233.1,774.7M137.4,839.4L237.3,839.4M127.7,871.8L237.3,871.8M266.9,794.2L347.2,794.2M384.5,794.2L455.8,794.2M269.6,819.9L632.3,819.9M381.4,791.1L384.5,794.2M493.1,794.2L556.4,794.2M559.5,791.1L556.4,794.2M489.6,791.1L493.1,794.2M593.6,794.2L657.0,794.2M660.4,791.1L657.0,794.2M590.5,791.1L593.6,794.2M694.2,794.2L726.2,794.2M691.1,791.1L694.2,794.2M668.1,819.9L726.2,819.9M664.6,860.7L728.0,860.7M668.1,901.4L730.4,901.4M127.7,933.7L237.3,933.7M127.7,964.7L237.3,964.7M132.5,995.7L237.3,995.7M135.3,1026.6L237.3,1026.6M135.3,1057.6L237.3,1057.6M135.3,1088.6L237.3,1088.6M135.3,1119.6L237.3,1119.6M127.7,546.1L177.1,546.1M127.7,511.3L177.1,511.3M127.7,476.5L177.1,476.5M25.0,878.4L76.2,878.4M25.0,906.2L76.2,906.2M25.0,934.4L76.2,934.4M25.0,962.6L74.8,962.6M25.0,1004.4L68.8,1004.4M25.0,1032.2L66.1,1032.2M185.1,1150.5L185.1,871.8M179.9,1150.5L179.9,871.8M695.6,939.0L730.4,939.0M177.8,739.2L177.8,580.9M183.0,739.2L183.0,580.9M233.1,781.3L233.1,580.9M229.3,774.7L229.3,739.2M127.7,707.5L233.1,707.5M127.7,675.9L233.1,675.9M127.7,644.2L233.1,644.2M127.7,612.5L233.1,612.5M135.3,1150.5L135.3,1012.4M135.3,1012.4L127.7,964.7M207.7,407.6L207.7,434.7M188.9,407.6L188.9,434.7M170.1,407.6L170.1,434.7M52.8,807.1L25.0,807.1M109.2,42.2L144.7,42.2M80.0,58.5L80.0,352.9M25.0,1060.4L87.3,1060.4M66.1,1060.4L66.1,1022.5M25.0,252.0L57.4,252.0M98.4,853.0L101.2,1036.7M76.2,698.5L25.0,698.5M271.4,923.6L268.3,926.8M127.7,739.2L233.1,739.2M314.2,435.4L314.2,164.0M177.1,580.9L177.1,442.0M726.2,581.2L233.1,580.9M25.0,441.7L76.2,441.7M25.0,434.7L73.4,434.7M127.7,442.0L177.1,442.0M25.0,23.4L144.7,23.4M145.8,182.1L175.0,182.1M200.7,182.1L259.2,182.1M284.6,182.1L314.2,182.1M162.5,819.9L162.8,819.9M263.7,791.1L266.9,794.2M263.4,891.3L269.6,897.9M174.6,819.9L219.5,819.9M109.2,334.8L145.8,334.8M69.5,642.5L69.9,642.5M139.8,836.3L141.9,833.9L144.4,831.8L146.5,829.7L148.9,827.9L151.7,826.2L154.1,824.8L156.9,823.4L159.7,822.4L162.5,821.7L165.2,821.0L168.4,820.3L171.2,819.9L174.6,819.9M98.8,434.7L98.8,760.4L99.1,762.2L100.2,763.2L101.9,763.9L103.6,763.2L104.7,762.2L105.0,760.4L105.0,434.7L104.7,433.0L103.6,431.9L101.9,431.6L100.2,431.9L99.1,433.0L98.8,434.7M71.3,769.1L65.4,774.7L60.5,781.0L57.0,787.9L54.2,795.2L53.2,803.2L53.2,810.9L54.2,818.9L57.0,826.2L60.5,833.2L65.4,839.8L71.3,845.0L73.7,847.8L75.5,851.3L76.2,855.1M76.2,759.0L75.5,762.9L73.7,766.3L71.3,769.1M57.4,360.6L52.1,365.4L47.6,371.4L44.5,377.6L42.1,384.6L41.4,391.9L41.7,399.2L43.1,406.2L45.9,412.8L49.7,419.0L54.2,424.3L60.1,428.8L66.4,432.3L73.4,434.7M638.9,891.3L638.9,826.5L632.3,819.9M385.5,1150.5L385.5,926.8L389.0,923.6M594.7,1150.9L594.7,926.8L598.2,923.6M271.4,923.6L351.8,923.6L354.9,926.8M389.0,923.6L460.0,923.6L463.5,926.8M497.2,923.6L560.9,923.6L564.1,926.8M598.2,923.6L661.5,923.6L664.6,926.8M220.2,794.2L224.1,793.5L227.5,791.7L230.7,789.0L232.4,785.1L233.1,781.3M278.7,401.3L229.6,401.3L226.5,404.4L226.5,434.7M80.0,352.9L80.3,354.7L81.7,355.7L83.5,356.1L84.9,355.7L86.2,354.7L86.6,352.9L86.6,58.5M86.6,58.5L86.2,56.8L84.9,55.7L83.5,55.4L81.7,55.7L80.3,56.8L80.0,58.5M127.7,739.2L128.7,747.9L130.8,756.6L134.3,765.0L138.8,772.6L144.4,779.2L151.0,785.5L158.3,790.4L166.3,794.2M109.2,356.1L112.3,363.0L116.9,368.9L122.4,373.8L129.1,377.6L136.0,380.4L143.3,381.8M102.6,1036.7L105.4,853.0L104.7,851.3L103.6,850.2L101.9,849.5L100.2,850.2L99.1,851.3L98.4,853.0M131.1,807.1L130.4,800.4L128.0,794.5L124.5,789.0L120.0,784.4L114.4,781.0L108.5,778.5L101.9,777.8L95.3,778.5L89.4,781.0L83.8,784.4L79.3,789.0L75.8,794.5L73.4,800.4L72.7,807.1L73.4,813.7L75.8,819.6L79.3,825.2L83.8,830.0L89.4,833.5L95.3,835.6L101.9,836.3L108.5,835.6L114.4,833.5L120.0,830.0L124.5,825.2L128.0,819.6L130.4,813.7L131.1,807.1M106.1,394.0L105.4,388.8L103.6,383.9L100.9,379.7L97.4,376.2L93.2,373.5L88.3,371.7L83.5,371.0L78.2,371.7L73.4,373.5L69.2,376.2L65.7,379.7L62.9,383.9L61.2,388.8L60.5,394.0L61.2,398.9L62.9,403.7L65.7,407.9L69.2,411.4L73.4,414.2L78.2,415.9L83.5,416.6L88.3,415.9L93.2,414.2L97.4,411.4L100.9,407.9L103.6,403.7L105.4,398.9L106.1,394.0M269.6,897.9L632.3,897.9L638.9,891.3M25.0,1150.5L730.4,1150.9L730.4,860.7L726.2,860.7L726.2,581.2M314.2,164.0L144.7,164.0L144.7,23.4M139.8,835.9L134.6,844.3L131.1,853.0L128.7,862.4L127.7,871.8M142.3,839.4L137.8,846.7L134.6,854.7L132.5,863.4L131.8,871.8M237.3,827.9L232.1,823.8L226.1,821.0L219.5,819.9M263.4,891.3L263.4,826.5L269.6,819.9","kerb":"M117.6,737.5L117.6,468.8M251.2,386.3L208.7,386.3M266.9,399.2L179.2,399.2M634.3,877.4L634.3,838.0M629.1,877.4L629.1,838.0M600.2,919.1L659.4,919.1M273.5,904.8L534.1,904.8M281.8,899.6L532.7,899.6M312.1,908.0L592.2,908.0M670.9,904.2L687.9,904.2M286.0,798.7L345.2,798.7M281.8,813.0L534.1,813.0M285.7,809.8L629.5,809.8M85.9,870.0L86.9,935.8M96.3,492.5L96.7,492.5M714.0,813.7L714.0,800.8M177.4,407.6L162.5,407.6M116.9,937.9L117.6,905.5M127.7,454.9L127.7,442.0M200.7,348.0L200.7,365.4M200.7,312.9L200.7,330.6M200.7,278.1L200.7,295.5M200.7,243.0L200.7,260.7M200.7,208.2L200.7,225.6M259.2,348.0L259.2,365.4M259.2,312.9L259.2,330.6M259.2,278.1L259.2,295.5M259.2,243.0L259.2,260.7M259.2,208.2L259.2,225.6M284.6,348.0L284.6,365.4M284.6,312.9L284.6,330.6M284.6,278.1L284.6,295.5M284.6,243.0L284.6,260.7M284.6,208.2L284.6,225.6M175.0,348.0L175.0,365.4M175.0,312.9L175.0,330.6M175.0,278.1L175.0,295.5M175.0,243.0L175.0,260.7M175.0,208.2L175.0,225.6M109.2,303.2L109.2,320.6M109.2,257.6L109.2,275.0M109.2,212.0L109.2,229.4M109.2,166.4L109.2,183.8M109.2,120.5L109.2,138.2M109.2,74.9L109.2,92.3M109.2,33.5L109.2,50.9M57.4,311.9L57.4,329.3M57.4,266.3L57.4,283.7M57.4,220.7L57.4,238.1M57.4,175.1L57.4,192.5M57.4,129.2L57.4,146.9M57.4,83.6L57.4,101.0M57.4,35.5L57.4,55.4M76.2,689.8L76.2,707.5M76.2,629.6L76.2,655.3M76.2,577.7L76.2,595.1M76.2,521.7L76.2,539.1M76.2,465.3L76.2,483.1M127.7,698.5L127.7,715.9M127.7,635.5L127.7,652.9M127.7,572.2L127.7,589.6M127.7,502.6L127.7,520.0M691.1,745.8L691.1,763.2M691.1,707.2L691.1,724.6M691.1,668.9L691.1,686.3M691.1,630.3L691.1,647.7M691.1,591.6L691.1,609.0M660.4,745.8L660.4,763.2M660.4,707.2L660.4,724.6M660.4,668.9L660.4,686.3M660.4,630.3L660.4,647.7M660.4,591.6L660.4,609.0M590.5,745.8L590.5,763.2M590.5,707.2L590.5,724.6M590.5,668.6L590.5,686.0M590.5,630.3L590.5,647.7M590.5,591.6L590.5,609.0M559.5,745.8L559.5,763.2M559.5,707.2L559.5,724.6M559.5,668.9L559.5,686.3M559.5,630.3L559.5,647.7M559.5,591.6L559.5,609.0M489.6,745.8L489.6,763.2M489.6,707.2L489.6,724.6M489.6,668.6L489.6,686.0M489.6,629.9L489.6,647.7M489.6,591.6L489.6,609.0M459.0,747.2L459.0,764.6M459.0,703.4L459.0,721.1M459.0,659.9L459.0,677.3M459.0,616.0L459.0,633.8M459.0,594.4L459.0,602.8M350.4,737.5L350.4,754.9M350.4,690.1L350.4,707.5M350.4,643.2L350.4,660.6M350.4,595.8L350.4,613.2M263.7,737.1L263.7,754.5M263.7,690.1L263.7,707.5M263.7,642.8L263.7,660.2M263.7,595.8L263.7,613.2M381.4,747.2L381.4,764.6M381.4,703.4L381.4,721.1M381.4,659.9L381.4,677.3M381.4,616.0L381.4,633.8M381.4,594.4L381.4,602.8M695.6,1103.6L695.6,1121.3M695.6,1065.3L695.6,1082.7M695.6,1026.6L695.6,1044.0M695.6,988.0L695.6,1005.8M695.6,949.7L695.6,967.1M664.6,1103.6L664.6,1121.3M664.6,1065.3L664.6,1082.7M664.6,1026.6L664.6,1044.0M664.6,988.0L664.6,1005.8M664.6,949.7L664.6,967.1M594.7,1103.6L594.7,1121.3M594.7,1065.3L594.7,1082.7M594.7,1026.6L594.7,1044.0M594.7,988.0L594.7,1005.8M594.7,949.7L594.7,967.1M564.1,1103.6L564.1,1121.3M564.1,1065.3L564.1,1082.7M564.1,1026.6L564.1,1044.0M564.1,988.0L564.1,1005.8M564.1,949.7L564.1,967.1M494.1,1103.6L494.1,1121.3M494.1,1065.3L494.1,1082.7M494.1,1026.6L494.1,1044.0M494.1,988.0L494.1,1005.8M494.1,949.7L494.1,967.1M463.5,1076.4L463.5,1093.8M463.5,1032.6L463.5,1050.3M463.5,989.1L463.5,1006.5M463.5,945.2L463.5,963.0M385.5,1076.4L385.5,1093.8M385.5,1032.6L385.5,1050.3M385.5,989.1L385.5,1006.5M385.5,945.2L385.5,963.0M463.5,1120.3L463.5,1137.7M385.5,1120.3L385.5,1137.7M354.9,1094.9L354.9,1112.3M354.9,1047.9L354.9,1065.3M354.9,1000.5L354.9,1017.9M354.9,953.6L354.9,971.0M268.3,1094.9L268.3,1112.3M268.3,1047.9L268.3,1065.3M268.3,953.6L268.3,971.0M354.9,1126.9L354.9,1135.9M268.3,1126.9L268.3,1135.9M127.0,1150.5L127.0,1047.5M215.0,407.6L200.0,407.6M67.1,32.8L67.1,47.7M67.8,92.3L67.8,344.6M99.5,32.8L99.5,47.7M98.8,92.3L98.8,335.9M237.3,1111.2L237.3,1128.6M237.3,1049.3L237.3,1066.7M237.3,987.3L237.3,1004.7M237.3,925.4L237.3,942.8M237.3,871.8L237.3,885.4M135.3,1110.9L135.3,1128.3M135.3,1048.9L135.3,1066.3M131.1,987.3L133.9,1004.4M127.7,925.0L127.7,942.4M127.7,871.8L127.7,885.4M233.1,603.8L233.1,621.2M233.1,667.2L233.1,684.6M233.1,730.5L233.1,739.2M66.1,1032.2L66.1,1040.9M69.9,995.7L67.5,1012.7M76.2,925.7L76.2,943.1M76.2,878.4L76.2,892.0M494.1,1131.4L494.1,1140.1M564.1,1131.4L564.1,1140.1M594.7,1131.4L594.7,1140.1M664.6,1131.7L664.6,1140.4M695.6,1131.7L695.6,1140.4M364.6,1142.2L364.6,963.3M247.4,1142.2L247.4,963.3M670.2,754.5L670.2,588.9M681.3,754.5L681.3,588.9M569.6,754.5L569.6,588.9M580.4,754.5L580.4,588.9M468.7,754.5L468.7,588.9M479.8,754.5L479.8,588.9M468.7,754.5L469.0,754.5M360.5,754.5L360.5,588.5M371.3,754.5L371.3,588.9M242.8,754.5L242.8,588.5M254.0,754.5L254.0,588.5M573.8,963.3L573.8,1142.9M584.9,963.3L584.9,1142.9M473.2,963.3L473.2,1142.5M484.4,963.3L484.4,1142.5M364.6,963.3L364.6,1142.2M375.8,963.3L375.8,1142.5M247.4,963.3L247.4,1138.7M695.6,901.4L695.6,910.1M664.6,852.0L664.6,869.4M674.7,963.3L674.7,1143.2M685.5,963.3L685.5,1143.2M674.7,963.3L675.1,963.3M685.5,963.3L685.9,963.3M161.4,808.5L217.4,808.5M157.2,805.7L217.4,805.7M162.5,794.2L227.5,794.2M98.8,747.2L98.8,450.4M86.2,750.0L86.2,453.1M105.0,747.9L105.0,450.4M137.8,818.2L137.8,818.5M80.0,58.5L80.0,340.7M100.9,423.9L101.9,428.8M117.9,449.7L117.9,449.3M109.2,338.7L109.2,348.4M67.1,32.8L99.5,32.8M242.8,588.5L254.0,588.5M360.5,588.5L371.3,588.9M468.7,588.9L479.8,588.9M569.6,588.9L580.4,588.9M670.2,588.9L681.3,588.9M247.4,1142.2L258.2,1142.2M364.6,1142.2L375.8,1142.5M473.2,1142.5L484.4,1142.5M573.8,1142.9L584.9,1142.9M674.7,1143.2L685.5,1143.2M730.4,1141.1L730.7,1141.1M182.3,169.2L193.4,169.2M266.5,169.2L277.6,169.2M182.3,348.7L182.3,169.2M193.4,348.7L193.4,169.2M266.5,348.7L266.5,169.2M277.6,348.7L277.6,169.2M279.7,386.3L279.7,368.2M264.4,373.5L264.4,368.2M670.9,813.7L679.2,813.7M691.4,812.3L715.8,812.3M696.3,801.8L715.8,801.8M751.6,736.1L751.6,871.8M741.9,736.1L741.9,776.1M741.9,839.4L741.9,871.8M749.5,736.1L749.5,871.8M247.4,963.3L247.7,963.3M629.8,819.2L630.2,819.2M365.3,785.8L365.3,776.8M200.7,173.0L200.7,190.8M259.2,173.0L259.2,190.8M284.6,173.0L284.6,190.8M175.0,173.0L175.0,190.8M80.0,1150.5L107.1,1150.5M466.6,785.8L466.6,774.0M567.2,785.8L567.2,774.0M668.1,785.8L668.1,774.0M471.1,932.0L471.1,943.5M486.4,932.0L486.4,943.5M571.7,932.0L571.7,943.5M587.0,932.0L587.4,943.5M362.6,932.0L362.6,943.5M378.2,932.0L378.2,943.5M244.9,846.4L244.9,944.9M260.6,872.8L260.6,893.0M263.7,831.1L263.7,895.1M260.6,932.0L260.6,944.9M644.8,868.0L644.8,853.7M655.6,868.0L655.6,853.7M180.2,373.1L180.2,371.4M248.1,785.8L248.1,776.8M240.8,781.3L240.8,774.0M256.1,784.8L256.1,774.0M267.6,797.7L286.0,798.7M473.9,785.8L473.9,776.8M574.5,785.8L574.5,776.8M680.6,932.0L680.6,940.3M580.1,932.0L580.1,940.3M479.1,932.0L479.1,940.3M370.9,932.0L370.9,940.3M252.2,930.6L252.2,930.3M617.6,819.9L558.1,819.9M616.3,825.2L556.0,825.2M652.8,904.8L647.2,904.8M652.4,904.2L647.9,904.2M629.5,904.8L618.3,904.8M642.4,892.0L642.4,887.8M658.0,891.3L658.0,887.8M649.7,893.4L649.7,886.4M649.7,893.4L650.0,893.4M650.0,897.5L652.4,904.2M647.9,904.2L650.0,897.5M143.0,822.0L138.4,816.8M142.6,822.4L138.1,817.2M173.9,819.9L219.5,819.9M187.5,381.8L187.5,369.3M188.2,381.8L188.2,369.3M188.2,381.8L188.6,381.8M271.7,381.5L271.7,369.3M272.4,381.5L272.4,369.3M195.5,371.4L195.5,368.2M180.2,371.4L180.2,368.2M120.0,406.5L115.1,399.9M119.3,406.5L114.8,400.2M113.7,400.6L113.7,400.2M137.4,392.6L133.2,392.6M137.4,393.3L132.9,393.3M167.0,386.3L143.7,385.3M85.9,870.0L86.9,935.8M116.9,937.9L117.6,905.5M98.8,864.8L101.2,1036.7M105.0,866.2L102.6,1036.7M127.0,1150.5L127.0,1047.5M116.9,1150.5L116.9,1036.7M78.6,1060.4L78.6,1022.1M556.7,892.7L589.8,892.7M558.1,897.9L591.2,897.9M610.7,895.5L616.3,895.5M609.6,890.2L616.3,890.2M273.1,912.2L281.5,912.2M50.4,861.3L50.8,861.3M50.8,861.3L51.1,861.3M50.8,861.0L51.1,861.0M50.8,861.0L51.1,861.0M50.8,861.3L51.1,861.3M50.8,861.3L51.1,861.3M50.8,861.3L51.1,861.3M50.8,861.3L51.1,861.3M50.8,861.3L51.1,861.3M50.8,861.3L51.1,861.3M50.8,861.3L51.1,861.3M50.8,861.3L51.1,861.3M50.8,861.0L51.1,861.0M50.8,861.0L51.1,861.0M50.8,861.0L51.1,861.0M50.8,861.0L51.1,861.0M50.8,861.0L51.1,861.0M50.8,861.0L51.1,861.0M51.1,861.3L51.4,861.3M51.1,861.3L51.4,861.3M51.1,861.3L51.4,861.3M51.1,861.3L51.4,861.3M51.1,861.3L51.4,861.3M51.1,861.3L51.4,861.3M51.1,861.3L51.4,861.3M50.8,861.3L51.1,861.3M50.8,861.3L51.1,861.3M50.8,861.3L51.1,861.3M50.8,861.3L51.1,861.3M51.1,861.3L51.4,861.3M51.1,861.3L51.4,861.3M51.1,861.3L51.4,861.3M50.8,861.0L51.1,861.0M50.8,861.3L51.1,861.3M50.8,861.3L51.1,861.3M131.1,807.1L130.4,800.4L128.0,794.5L124.5,789.0L120.0,784.4L114.4,781.0L108.5,778.5L101.9,777.8L95.3,778.5L89.4,781.0L83.8,784.4L79.3,789.0L75.8,794.5L73.4,800.4L72.7,807.1L73.4,813.7L75.8,819.6L79.3,825.2L83.8,830.0L89.4,833.5L95.3,835.6L101.9,836.3L108.5,835.6L114.4,833.5L120.0,830.0L124.5,825.2L128.0,819.6L130.4,813.7L131.1,807.1M76.2,768.8L70.2,773.7L65.0,779.6L61.2,786.2L58.1,793.1L56.3,800.8L56.0,808.5L56.7,816.1L59.1,823.4L62.2,830.4L66.8,836.6L72.3,842.2M76.2,768.8L80.3,765.3L83.8,760.8L85.6,755.6L86.2,750.0M106.1,394.0L105.4,388.8L103.6,383.9L100.9,379.7L97.4,376.2L93.2,373.5L88.3,371.7L83.5,371.0L78.2,371.7L73.4,373.5L69.2,376.2L65.7,379.7L62.9,383.9L61.2,388.8L60.5,394.0L61.2,398.9L62.9,403.7L65.7,407.9L69.2,411.4L73.4,414.2L78.2,415.9L83.5,416.6L88.3,415.9L93.2,414.2L97.4,411.4L100.9,407.9L103.6,403.7L105.4,398.9L106.1,394.0M58.8,363.0L53.9,367.5L49.7,373.5L46.6,379.7L44.5,386.3L43.8,393.6L44.5,400.6L46.2,407.2L49.0,413.8L53.2,419.4L58.4,424.3L64.0,428.4L70.6,431.2M58.8,363.0L62.6,359.2L65.4,354.7L67.1,349.8L67.8,344.6M86.2,453.1L85.9,448.6L84.5,443.7L82.1,439.6L78.9,436.1L75.1,433.3L70.6,431.2M616.3,890.2L620.1,889.5L623.9,887.8L626.7,885.0L628.4,881.2L629.1,877.4M616.3,895.5L620.8,894.8L625.3,893.0L629.1,890.2L631.9,886.4L633.7,881.9L634.3,877.4M349.7,919.1L273.5,919.1L269.3,919.8L265.8,921.6L263.0,924.3L261.3,928.2L260.6,932.0M362.6,932.0L361.9,928.2L360.1,924.3L357.3,921.6L353.5,919.8L349.7,919.1M457.9,919.1L391.1,919.1L386.9,919.8L383.4,921.6L380.7,924.3L378.6,928.2L378.2,932.0M471.1,932.0L470.4,928.2L468.4,924.3L465.6,921.6L462.1,919.8L457.9,919.1M558.8,919.1L499.3,919.1L495.5,919.8L492.0,921.6L488.9,924.3L487.1,928.2L486.4,932.0M571.7,932.0L571.0,928.2L569.3,924.3L566.5,921.6L562.7,919.8L558.8,919.1M658.0,891.3L658.7,895.1L660.4,898.9L663.2,901.7L666.7,903.5L670.9,904.2M386.6,798.7L453.7,798.7L457.6,798.0L461.4,796.3L464.2,793.5L465.9,789.7L466.6,785.8M495.1,798.7L554.3,798.7L558.5,798.0L562.0,796.3L564.7,793.5L566.5,789.7L567.2,785.8M595.7,798.7L654.9,798.7L659.1,798.0L662.5,796.3L665.3,793.5L667.4,789.7L668.1,785.8M532.4,818.2L281.8,818.2L278.0,818.9L274.2,820.6L271.4,823.4L269.6,826.9L268.9,831.1M281.8,813.0L277.3,813.7L272.8,815.4L268.9,818.2L266.2,822.0L264.4,826.2L263.7,831.1M714.0,807.1L711.6,807.8L709.5,809.1L708.1,811.2L707.4,813.7M707.4,800.8L708.1,803.2L709.5,805.3L711.6,806.7L714.0,807.1M258.2,1142.2L258.2,963.3L258.2,961.9M98.8,864.8L97.7,858.6L95.6,852.6L92.5,847.4L88.3,842.9M88.7,842.2L88.3,842.2L88.3,842.6L88.3,842.9M109.9,846.7L107.1,854.0L105.7,861.7L105.0,869.7M109.9,846.7L109.9,846.4L109.6,846.0L109.2,845.7M85.9,870.0L85.2,863.8L83.1,857.5L80.3,852.0L76.9,846.7L72.3,842.2M88.7,842.2L95.3,844.3L102.3,845.7L109.2,845.7M105.0,747.9L105.7,754.5L107.8,760.8L111.0,766.3L115.1,771.6M114.8,771.9L115.1,771.9L115.5,771.9L115.5,771.6L115.1,771.6M93.9,767.4L96.3,761.1L98.1,754.2L98.8,747.2M93.9,767.4L93.9,767.7L94.3,768.1L94.6,768.4M114.8,771.9L108.2,769.8L101.6,768.4L94.6,768.4M137.8,818.2L139.8,809.8L140.5,801.5M141.6,800.8L147.1,803.6L152.7,805.0L159.0,805.7M141.6,800.8L141.2,800.8L140.9,801.1L140.5,801.5M121.4,756.6L126.3,766.0L131.8,775.0L138.4,783.4M117.6,737.5L117.9,744.1L119.3,750.3L121.4,756.6M138.4,783.4L143.3,787.9L149.2,791.4L155.8,793.5L162.5,794.2M237.3,827.9L232.1,823.8L226.1,821.0L219.5,819.9M243.2,814.0L238.3,811.2L232.8,809.5L227.2,808.8M86.6,341.8L86.6,58.5L86.2,56.8L84.9,55.7L83.5,55.4L81.7,55.7L80.3,56.8L80.0,58.5M86.6,341.8L87.3,348.0L89.4,354.3L92.5,360.2L96.7,365.1M75.5,360.9L78.6,351.2L80.0,340.7M75.5,360.9L75.5,361.6L75.5,362.0L75.8,362.0M96.3,365.4L89.7,363.4L83.1,362.0L75.8,362.0M96.3,365.4L96.7,365.4L97.0,365.1L96.7,365.1M98.8,450.4L97.4,444.1L94.6,438.2L91.1,433.0L86.2,428.8L80.7,425.3M80.7,425.0L80.3,425.0L80.3,425.3L80.7,425.3M113.7,400.2L115.1,394.3L115.1,388.8M113.7,400.2L113.7,400.6L114.1,400.6L114.4,400.6M116.2,388.1L115.8,388.1L115.5,388.1L115.1,388.8M132.9,393.3L126.3,394.3L120.0,396.8L114.4,400.6M116.2,388.1L121.7,390.5L127.3,392.2L133.2,392.6M105.0,450.4L104.0,439.6L101.9,428.8M80.7,425.0L86.9,425.0L93.2,424.3L99.1,422.9M100.9,423.9L100.2,422.9L99.1,422.9M102.3,62.0L102.6,57.1L101.6,52.2L99.5,47.7M67.1,47.7L65.0,52.2L64.0,57.1L64.3,62.0M67.8,92.3L66.8,77.0L64.3,62.0M266.9,399.2L271.0,398.5L274.5,396.8L277.3,394.0L279.4,390.2L279.7,386.3M251.2,386.3L255.4,385.6L258.9,383.9L262.0,381.1L263.7,377.3L264.4,373.5M670.9,813.7L666.7,814.4L663.2,816.1L660.4,818.9L658.7,822.4L658.0,826.5M715.8,801.8L721.7,801.1L727.3,799.4L732.1,796.3L736.0,792.1L739.1,787.2L741.2,781.7L741.9,776.1M741.9,838.0L741.2,832.5L739.1,826.9L736.0,822.0L732.1,817.8L727.3,814.7L721.7,813.0L715.8,812.3M366.4,785.8L366.4,776.8L366.4,776.4L366.0,776.1L365.7,776.4L365.3,776.8M482.3,774.0L482.3,785.8L482.6,789.7L484.7,793.5L487.5,796.3L491.0,798.0L495.1,798.7M466.6,774.0L467.0,769.1L467.7,764.3L468.4,759.4L468.7,754.5M482.3,774.0L481.9,769.1L480.9,764.3L480.2,759.4L479.8,754.5M582.8,774.0L582.8,785.8L583.5,789.7L585.3,793.5L588.1,796.3L591.9,798.0L595.7,798.7M567.2,774.0L567.5,769.1L568.6,764.3L569.3,759.4L569.6,754.5M582.8,774.0L582.5,769.1L581.8,764.3L580.8,759.4L580.4,754.5M683.4,774.0L683.4,789.0L684.1,793.1L685.9,796.6L689.0,799.4L692.5,801.1L696.3,801.8M668.1,774.0L668.5,769.1L669.1,764.3L669.8,759.4L670.2,754.5M683.4,774.0L683.1,769.1L682.4,764.3L681.7,759.4L681.3,754.5M345.2,798.7L349.3,798.0L352.8,796.3L355.6,793.5L357.3,789.7L358.0,785.8L358.0,774.0M373.7,774.0L373.7,785.8L374.4,789.7L376.1,793.5L378.9,796.3L382.7,798.0L386.6,798.7M358.0,774.0L358.4,769.1L359.4,764.3L360.1,759.4L360.5,754.5M373.7,774.0L373.3,769.1L372.7,764.3L371.6,759.4L371.3,754.5M365.3,785.8L366.4,792.1L369.2,798.4M366.4,785.8L367.4,792.1L369.9,797.7M471.1,943.5L471.5,948.7L472.2,953.6L472.9,958.4L473.2,963.3M486.4,943.5L486.1,948.7L485.4,953.6L484.7,958.4L484.4,963.3M600.2,919.1L596.1,919.8L592.6,921.6L589.8,924.3L587.7,928.2L587.0,932.0M571.7,943.5L572.1,948.7L572.8,953.6L573.4,958.4L573.8,963.3M587.4,943.5L586.7,948.7L586.0,953.6L585.3,958.4L584.9,963.3M362.6,943.5L362.9,948.7L363.6,953.6L364.3,958.4L364.6,963.3M378.2,943.5L377.9,948.7L376.8,953.6L376.1,958.4L375.8,963.3M268.9,831.1L268.9,886.8L269.6,890.6L271.4,894.4L274.2,897.2L278.0,898.9L281.8,899.6M263.7,895.1L264.4,898.9L266.5,902.1L269.6,904.2L273.5,904.8M244.9,944.9L245.3,949.7L246.0,954.6L247.0,959.5L247.4,964.7M260.6,944.9L260.2,949.7L259.6,954.6L258.5,959.5L258.2,964.7M195.5,371.4L195.5,373.1L196.2,377.3L198.0,380.8L201.1,383.9L204.6,385.6L208.7,386.3M369.2,798.4L369.5,798.4L369.9,798.4L369.9,798.0L369.9,797.7M248.8,785.8L248.8,776.8L248.8,776.4L248.4,776.1L248.1,776.4L248.1,776.8M227.5,794.2L231.7,793.5L235.2,791.7L238.3,789.0L240.1,785.1L240.8,781.3M240.8,774.0L241.1,769.1L241.8,764.3L242.5,759.4L242.8,754.5M256.1,774.0L255.7,769.1L255.0,764.3L254.3,759.4L254.0,754.5M248.1,785.8L248.4,790.4L249.8,794.9M248.8,785.8L249.5,790.0L250.9,794.5M256.1,784.8L256.8,788.6L258.2,791.7L260.9,794.5L264.1,796.6L267.6,797.7M217.4,805.7L224.1,806.0L231.0,806.4L244.2,808.1L257.5,810.2L270.7,811.9M270.3,814.4L257.1,812.6L243.9,810.5L230.7,809.1L224.1,808.5L217.4,808.5M249.8,794.9L250.2,795.2L250.5,795.2L250.9,794.9L250.9,794.5M270.3,814.4L271.4,814.0L271.7,813.3L271.4,812.3L270.7,811.9M475.0,785.8L475.0,776.8L474.6,776.4L474.3,776.1L473.9,776.4L473.9,776.8M473.9,785.8L475.0,792.1L477.4,798.4M475.0,785.8L475.7,792.1L478.4,797.7M477.4,798.4L477.7,798.4L478.1,798.4L478.4,798.0L478.4,797.7M575.5,785.8L575.5,776.8L575.5,776.4L575.2,776.1L574.8,776.4L574.5,776.8M574.5,785.8L575.5,792.1L578.3,798.4M575.5,785.8L576.6,792.1L579.0,797.7M578.3,798.4L578.7,798.4L579.0,798.4L579.0,798.0L579.0,797.7M672.3,932.0L671.6,928.2L669.8,924.3L667.1,921.6L663.2,919.8L659.4,919.1M672.3,932.0L672.3,943.5L672.6,948.7L673.3,953.6L674.4,958.4L674.7,963.3M687.9,904.2L687.9,943.5L687.6,948.7L686.9,953.6L685.9,958.4L685.5,963.3M679.6,932.0L679.6,940.3L679.9,940.7L679.9,941.0L680.3,940.7L680.6,940.3M680.6,932.0L679.6,925.4L676.8,919.5M679.6,932.0L678.5,925.7L676.1,920.2M676.8,919.5L676.5,919.1L676.1,919.5L676.1,920.2M579.0,932.0L579.0,940.3L579.0,940.7L579.4,941.0L579.7,940.7L580.1,940.3M580.1,932.0L579.0,925.4L576.2,919.5M579.0,932.0L578.0,925.7L575.5,920.2M576.2,919.5L575.9,919.1L575.5,919.5L575.2,919.5L575.5,920.2M478.1,932.0L478.1,940.3L478.4,940.7L478.8,941.0L479.1,940.7L479.1,940.3M479.1,932.0L478.1,925.4L475.7,919.5M478.1,932.0L477.4,925.7L474.6,920.2M475.7,919.5L475.3,919.1L475.0,919.5L474.6,919.8L474.6,920.2M369.9,932.0L369.9,940.3L369.9,940.7L370.2,941.0L370.6,940.7L370.9,940.3M370.9,932.0L369.9,925.4L367.1,919.5M369.9,932.0L368.8,925.7L366.4,920.2M367.1,919.5L366.7,919.1L366.4,919.5L366.0,919.8L366.4,920.2M642.4,834.2L642.4,822.7L641.7,818.5L639.9,815.1L637.1,812.3L633.3,810.2L629.5,809.8M642.4,834.2L642.7,839.1L643.4,843.9L644.4,848.8L644.8,853.7M253.3,915.6L253.3,885.7L252.9,885.4L252.6,885.0L252.2,885.4L252.2,885.7L252.2,915.6L252.2,916.0L252.6,916.0L252.9,916.0L253.3,915.6M253.3,940.7L253.3,930.3L252.9,929.9L252.6,929.9L252.2,929.9L252.2,930.3L252.2,940.7L252.2,941.0L252.6,941.0L252.9,941.0L253.3,940.7M558.1,897.9L555.0,897.9L551.9,898.9L546.0,901.4L540.0,903.8L536.9,904.5L533.8,904.8M217.4,805.7L226.1,806.0L234.5,806.4L251.5,807.8L268.6,809.1L277.0,809.5L285.7,809.8M650.7,828.3L650.7,815.4L650.4,815.1L650.0,815.1L649.7,815.1L649.7,815.4L649.7,828.3L649.7,828.6L650.0,829.0L650.4,828.6L650.7,828.3M629.1,838.0L628.4,834.2L626.7,830.7L623.9,827.6L620.1,825.9L616.3,825.2M634.3,838.0L633.7,833.5L631.9,829.0L629.1,825.5L625.3,822.4L620.8,820.6L616.3,819.9M558.1,819.9L555.0,819.6L551.9,818.9L546.0,816.5L540.0,814.0L536.9,813.3L533.8,813.0M676.1,793.8L676.1,778.9L676.1,778.5L675.8,778.2L675.4,778.5L675.4,778.9L675.4,793.8L675.4,794.2L675.8,794.2L676.1,794.2L676.1,793.8M658.0,826.5L658.0,834.2L657.7,839.1L657.0,843.9L655.9,848.8L655.6,853.7M641.0,912.2L625.6,912.2L625.3,912.5L625.3,912.9L625.3,913.2L625.6,913.2L641.0,913.2L641.3,913.2L641.7,912.9L641.3,912.5L641.0,912.2M610.7,895.5L605.8,895.8L600.9,896.5L596.1,897.5L591.2,897.9M592.2,908.0L595.7,908.0L598.9,907.6L605.1,906.6L611.7,905.5L614.9,905.2L618.3,904.8M556.7,892.7L553.6,892.7L550.8,893.7L544.9,896.1L539.0,898.6L535.9,899.3L532.7,899.6M609.6,890.2L604.4,890.6L599.5,891.3L594.7,892.3L589.8,892.7M556.4,825.2L553.3,824.8L550.1,824.1L544.2,821.7L538.3,819.2L535.5,818.5L532.4,818.2M629.5,904.8L633.3,904.5L637.1,902.4L639.9,899.6L641.7,896.1L642.4,892.0M642.4,887.8L642.7,882.6L643.4,877.7L644.4,872.8L644.8,868.0M658.0,887.8L657.7,882.9L656.6,878.1L655.9,873.2L655.6,868.0M650.7,893.4L650.7,886.4L650.4,886.1L650.0,885.7L649.7,886.1L649.7,886.4M650.7,893.0L651.4,898.9L653.5,904.2M652.8,904.8L653.5,904.8L653.5,904.5L653.5,904.2M646.9,904.2L649.0,898.9L649.7,893.0M646.9,904.2L646.9,904.5L646.9,904.8L647.2,904.8M161.4,808.5L153.4,809.8L145.4,812.6L138.1,817.2M143.0,822.0L135.3,828.3L128.7,835.6L123.1,843.9L119.0,852.6M143.3,822.0L135.7,828.6L129.1,835.9L123.5,843.9L119.3,853.0M117.6,905.5L117.6,901.0L117.9,896.5L118.3,892.0L118.6,887.8L119.3,883.6L120.0,879.4L121.0,875.3L122.1,871.4L123.1,867.6L124.2,863.8L125.6,860.3L127.0,856.8L128.7,853.3L130.1,850.2L131.8,847.1L133.6,844.3L135.7,841.2L137.8,838.7L139.8,836.3L141.9,833.9L144.4,831.8L146.5,829.7L148.9,827.9L151.7,826.2L154.1,824.8L156.9,823.4L159.7,822.4L162.5,821.7L165.2,821.0L168.4,820.3L171.2,819.9L174.6,819.9M243.2,814.0L244.9,815.1L246.3,816.1L247.7,817.5L249.1,818.9L250.5,820.3L251.5,822.0L252.6,823.8L253.6,825.2L254.3,827.2L255.4,829.0L256.1,830.7L256.8,832.8L257.1,834.9L257.8,836.6L258.2,838.7L258.5,840.8L258.9,842.9L259.2,845.3L259.6,847.4L259.9,849.5L259.9,851.6L260.2,854.0L260.2,856.1L260.2,858.2L260.2,860.3L260.6,862.7L260.6,864.8L260.6,866.9L260.6,869.0L260.6,871.1L260.6,872.8M187.5,381.8L187.5,382.2L187.9,382.5L188.2,382.2L188.2,381.8M188.2,369.3L188.2,368.9L187.9,368.9L187.5,368.9L187.5,369.3M167.0,386.3L171.2,385.6L174.6,383.9L177.8,380.8L179.5,377.3L180.2,373.1M271.7,381.5L271.7,381.8L272.1,382.2L272.4,381.8L272.4,381.5M272.4,369.3L272.4,368.9L272.1,368.9L271.7,368.9L271.7,369.3M120.0,406.5L116.2,412.8L113.7,419.4L112.3,426.3M119.7,406.2L115.5,412.1L113.0,419.0L111.7,426.0M137.4,393.3L137.8,393.3L137.8,392.9L137.8,392.6L137.4,392.6M117.6,468.8L117.2,463.6L117.2,458.7L117.6,453.8L117.6,449.3L117.6,445.1L117.9,441.0L118.3,437.5L118.6,433.7L119.0,430.5L119.7,427.4L120.4,424.3L121.4,421.5L122.1,419.0L123.5,416.6L124.5,414.5L125.9,412.4L127.7,410.7L129.4,408.9L131.5,407.6L133.6,406.2L136.0,404.8L138.8,403.7L141.6,402.7L144.7,402.0L147.8,401.3L151.7,400.6L155.5,400.2L159.7,399.9L163.9,399.6L168.7,399.2L173.6,399.2L179.2,399.2M98.8,335.9L99.1,338.7L99.5,342.1L100.2,346.0L101.2,349.8L102.6,353.6L104.0,357.8L106.1,362.0L108.5,365.8L111.3,369.6L114.4,373.5L117.9,376.6L122.1,379.4L126.6,381.8L129.1,382.8L131.8,383.5L134.6,384.2L137.4,384.6L140.5,384.9L143.7,385.3M119.0,852.6L119.0,853.0L119.3,853.0M124.5,1002.3L124.5,1000.2L123.5,993.9L122.4,987.7L121.4,981.4L120.4,975.5L119.3,969.2L118.6,963.0L117.9,956.7L117.2,950.4L116.9,944.2L116.9,937.9M124.5,1002.3L124.9,1002.6L124.9,1003.3L124.9,1003.7L124.9,1004.0L125.2,1004.4L125.2,1005.1L125.2,1005.4L125.6,1005.8L125.6,1006.1L125.6,1006.5L125.9,1006.8L125.9,1007.5L125.9,1007.9L126.3,1008.2L126.3,1008.6L126.3,1008.9L126.6,1009.6L127.0,1010.3L127.3,1011.0L127.3,1012.0L127.7,1012.7L127.7,1013.1L128.0,1013.4L128.0,1013.8L128.0,1014.1L128.4,1014.5L128.4,1014.8L128.4,1015.2L128.4,1015.5L128.7,1015.9L128.7,1016.2L128.7,1016.6L128.7,1017.3L129.1,1017.6L129.1,1017.9L129.1,1018.3L129.1,1018.6L129.1,1019.0L129.1,1019.3L129.4,1019.7L129.4,1020.0L129.4,1020.4L129.4,1020.7L129.4,1021.1L129.4,1021.4L129.4,1021.8L129.4,1022.5L129.4,1022.8L129.4,1023.2L129.4,1023.5L129.4,1023.9L129.4,1024.2L129.4,1024.6L129.4,1024.9L129.4,1025.3L129.4,1025.6L129.4,1026.0L129.4,1026.3L129.4,1026.6L129.4,1027.0L129.4,1027.3L129.4,1027.7L129.1,1028.0L129.1,1028.4L129.1,1028.7L129.1,1029.1L129.1,1029.8L128.7,1030.5L128.7,1031.2L128.7,1031.5L128.4,1031.9L128.4,1032.2L128.4,1032.6L128.4,1032.9L128.4,1033.3L128.0,1033.6L128.0,1034.0L128.0,1034.3L128.0,1034.7L128.0,1035.0L128.0,1035.3L127.7,1035.7L127.7,1036.0L127.7,1036.7L127.7,1037.1L127.7,1037.4L127.7,1037.8L127.7,1038.1L127.7,1038.5L127.3,1039.2L127.3,1039.5L127.3,1039.9L127.3,1040.2L127.3,1040.9L127.3,1041.3L127.3,1041.6L127.3,1042.0L127.3,1042.3L127.3,1043.0L127.3,1043.4L127.3,1043.7L127.3,1044.0L127.3,1044.4L127.3,1044.7L127.3,1045.1L127.3,1045.4L127.3,1045.8L127.3,1046.1L127.0,1046.1L127.0,1046.5L127.0,1046.8L127.0,1047.2L127.0,1047.5M78.6,1022.1L79.3,1004.7L81.4,987.7L84.2,970.3L86.2,953.2L86.9,935.8M679.2,813.7L682.4,813.3L685.2,813.0L688.3,812.6L691.4,812.3M244.9,846.4L244.2,840.8L242.5,835.2L239.4,830.4L235.5,826.2L230.7,823.1L225.4,821.0L219.5,819.9M260.6,892.0L261.3,895.8L263.0,899.6L265.8,902.4L269.3,904.2L273.5,904.8L286.3,904.8M273.1,913.2L281.5,913.2L281.8,912.9L282.2,912.5L281.8,912.2L281.5,912.2M273.1,912.2L266.5,913.2L260.6,916.0M273.1,913.2L266.9,913.9L261.3,916.7M260.6,916.0L260.2,916.0L260.6,916.3L260.9,916.7L261.3,916.7M286.3,904.8L289.5,904.8L293.0,905.2L299.2,906.6L305.5,907.6L308.6,908.0L312.1,908.0M670.2,912.2L654.9,912.2L654.5,912.5L654.5,912.9L654.5,913.2L654.9,913.2L670.2,913.2L670.5,913.2L670.5,912.9L670.5,912.5L670.2,912.2M102.3,62.0L99.8,77.0L98.8,92.3M116.9,1036.7L116.9,1036.4L116.5,1036.4L116.2,1036.4L116.2,1036.7L116.5,1037.1L116.9,1036.7M87.6,1036.7L87.6,1036.4L87.3,1036.4L86.9,1036.7L87.3,1036.7L87.3,1037.1L87.6,1036.7M78.6,1149.5L79.6,1149.5L79.6,1150.5L78.6,1150.5M108.5,1149.5L107.5,1149.5L107.5,1150.5L108.5,1150.5M93.2,1149.5L93.9,1149.5L93.9,1150.5L93.2,1150.5M90.8,1144.6L96.3,1144.6L96.3,1150.5L90.8,1150.5M78.6,1146.0L83.1,1146.0L83.1,1150.5L78.6,1150.5M108.5,1146.0L104.0,1146.0L104.0,1150.5L108.5,1150.5","green":"M524.4,892.7L527.9,887.4M293.7,894.8L618.7,894.8M293.7,900.0L618.7,900.0M637.1,836.3L637.1,881.5M631.9,836.3L631.9,881.5M293.7,823.1L618.7,823.1M275.2,836.3L275.2,881.5M280.4,836.3L280.4,881.5M35.4,1101.8L70.6,1101.8M588.4,885.7L594.7,881.5M602.0,886.4L597.1,881.2M602.7,872.8L596.1,877.0M602.0,886.4L597.8,880.1M601.3,879.8L597.8,878.7M602.0,886.4L596.1,881.5M595.0,885.0L594.7,881.5M595.7,873.5L595.7,877.0M589.1,872.1L594.0,877.7M589.8,879.1L593.3,878.7M50.4,861.3L50.8,861.3M50.4,861.3L50.8,861.3M50.4,861.3L50.8,861.3M50.4,861.3L50.8,861.3M50.4,861.3L50.8,861.3M50.8,861.3L51.1,861.3M50.4,861.3L50.8,861.3M50.4,861.3L50.8,861.3M50.8,861.3L51.1,861.3M50.8,861.3L51.1,861.3M50.8,861.3L51.1,861.3M50.8,861.3L51.1,861.3M50.8,861.0L51.1,861.0M50.8,861.0L51.1,861.0M51.1,861.3L51.4,861.3M51.1,861.3L51.4,861.3M51.1,861.3L51.4,861.3M50.8,861.3L51.1,861.3M50.8,861.3L51.1,861.3M50.8,861.3L51.1,861.3M50.8,861.3L51.1,861.3M50.8,861.3L51.1,861.3M51.1,861.3L51.4,861.3M50.8,861.3L51.1,861.3M51.1,861.3L51.4,861.3M50.8,861.3L51.1,861.3M50.1,860.3L50.4,860.3M50.1,860.3L50.4,860.3M50.8,861.0L51.1,861.0M49.7,860.3L50.1,860.3M50.8,861.0L51.1,861.0M49.7,860.3L50.1,860.3M50.8,861.0L51.1,861.0M50.8,861.0L51.1,861.0M50.8,861.0L51.1,861.0M50.8,861.3L51.1,861.3M50.8,861.0L51.1,861.0M50.8,861.3L51.1,861.3M51.1,861.3L51.4,861.3M50.8,861.3L51.1,861.3M50.8,861.0L51.1,861.0M51.1,861.3L51.4,861.3M51.1,861.0L51.4,861.0M50.8,861.0L51.1,861.0M598.5,846.7L602.3,849.2L603.7,842.2L598.5,846.7M601.6,863.8L585.6,854.4L584.2,856.5L600.2,866.2L601.6,863.8M605.1,866.2L606.9,862.4L607.2,858.2L606.2,854.0L603.7,850.6L600.6,847.8L596.8,846.4L592.6,846.0L588.4,847.1L584.9,849.2L582.1,852.6L605.1,866.2M617.6,845.7L605.1,866.2L608.6,868.3L617.6,845.7M594.3,831.8L582.1,852.6L578.7,850.6L594.3,831.8M524.0,897.5L527.9,887.4L532.0,887.4M280.4,881.5L281.1,885.7L282.9,889.2L286.0,892.3L289.8,894.1L293.7,894.8M275.2,881.5L275.9,886.4L277.6,890.6L280.8,894.4L284.6,897.5L289.1,899.3L293.7,900.0M618.7,894.8L622.9,894.1L626.7,892.3L629.5,889.2L631.2,885.7L631.9,881.5M618.7,900.0L623.6,899.3L628.1,897.5L631.9,894.4L634.7,890.6L636.4,886.4L637.1,881.5M631.9,836.3L631.2,832.1L629.5,828.3L626.7,825.5L622.9,823.8L618.7,823.1M637.1,836.3L636.4,831.4L634.7,826.9L631.9,823.1L628.1,820.3L623.6,818.5L618.7,817.8L293.7,817.8M293.7,823.1L289.8,823.8L286.0,825.5L282.9,828.3L281.1,832.1L280.4,836.3M293.7,817.8L289.1,818.5L284.6,820.3L280.8,823.1L277.6,827.2L275.9,831.4L275.2,836.3M35.4,1132.1L70.6,1132.4L70.6,1071.5L35.8,1071.2L35.4,1132.1M56.7,1101.8L56.3,1100.1L54.9,1098.7L53.2,1098.3L51.1,1098.7L50.1,1100.1L49.4,1101.8L50.1,1103.6L51.1,1104.9L53.2,1105.3L54.9,1104.9L56.3,1103.6L56.7,1101.8M43.1,1071.5L43.8,1075.4L45.9,1078.5L49.4,1080.6L53.2,1081.6L57.0,1080.9L60.1,1078.5L62.6,1075.4L63.3,1071.5M62.9,1132.4L62.2,1128.3L60.1,1125.1L57.0,1123.0L52.8,1122.0L49.0,1123.0L45.9,1125.1L43.4,1128.3L42.7,1132.1M593.3,879.8L588.4,885.7L593.6,880.8M593.6,880.8L595.4,881.5L597.1,881.2L597.8,879.4L597.1,877.7L595.7,877.0L594.0,877.7L593.3,879.1L593.6,880.8M599.5,874.9L597.1,873.9L594.3,873.5L591.9,874.6M599.9,883.3L601.3,880.8L601.3,878.4L600.2,876.0M597.8,878.7L602.7,872.8L597.1,877.7M591.5,883.6L594.0,885.0L596.4,885.0L598.9,884.0M591.5,883.6L594.0,884.7L596.4,885.0L598.9,884.0M599.2,875.3L597.1,873.9L594.7,873.9L592.2,874.6M599.5,883.3L600.9,880.8L600.9,878.4L600.2,876.0M604.1,887.4L603.0,886.4L603.0,886.4L603.0,886.4L603.0,886.4L603.0,886.4L603.0,886.4L603.0,886.4L603.7,887.4L604.1,887.4M604.1,887.4L604.1,887.4L604.1,887.4L604.1,887.4L603.7,887.4L602.7,886.8L602.3,886.8L602.3,886.8L602.3,886.8L602.3,887.1L602.3,887.1L602.7,887.1L604.1,887.4L604.1,887.4M603.4,888.1L603.4,888.1L603.4,887.8L603.4,887.8L602.7,887.1L602.3,887.1L603.4,888.1L603.4,888.1L603.4,888.1M597.8,880.1L601.3,879.8L597.8,879.4M596.1,881.5L595.0,885.0L595.4,881.5M596.1,877.0L595.7,873.5L595.0,877.0M593.3,878.7L589.1,872.1L595.0,877.0M591.2,875.6L590.2,877.7L589.8,880.1L590.8,882.6M591.2,875.3L589.8,877.7L589.8,880.5L590.8,882.9M593.3,879.8L589.8,879.1L593.3,879.1M588.4,870.0L588.4,870.0L588.4,870.0L588.4,869.7L588.4,869.7L588.4,869.7L588.4,869.7L588.4,869.7L588.1,869.7L588.1,869.7L588.1,869.7L588.1,869.7L588.1,869.7L588.1,870.0L588.1,870.0L588.1,870.0L587.7,870.0L587.7,870.0L587.7,870.0L587.7,870.0L587.7,870.0L587.7,870.0L587.7,870.0L587.7,870.0L587.7,870.0L587.7,870.4L587.7,870.4L588.1,870.0L588.1,870.0L588.1,870.0L588.1,870.0L588.1,870.0L588.1,870.0L588.1,870.0L588.1,870.0L588.1,870.0L588.4,870.0L588.4,870.0M588.4,871.1L588.8,871.1L588.8,871.1L588.8,871.1L588.8,871.1L588.8,871.1L588.8,871.1L588.8,871.1L588.4,871.1L588.4,871.1L588.4,871.1L588.4,871.1L588.4,871.1L588.4,871.1M588.8,871.1L588.8,871.1L589.1,871.1L589.1,871.1L589.1,871.1L589.1,870.7L589.1,870.7L589.1,870.7L589.1,870.7L589.1,870.7L589.1,870.7L589.1,870.7L589.1,870.7L589.1,870.4L589.1,870.4L589.1,870.4L588.8,870.4L588.8,870.4L588.8,870.4L588.8,870.4L588.8,870.4L588.8,870.4L588.8,870.4L588.8,870.4L588.4,870.4L588.1,870.4L588.1,870.4L588.1,870.4L588.1,870.4L588.1,870.4L588.1,870.4L587.7,870.4L587.7,870.4L587.7,870.4L587.7,870.4L587.7,870.4L587.7,870.4L587.7,870.0L587.7,870.0L588.1,870.0L587.7,870.4L587.7,870.4L587.7,870.4L587.7,870.4L587.7,870.4L587.7,870.4L587.7,870.4L587.7,870.4L587.7,870.7L587.7,870.7L587.7,870.7L588.1,870.7L588.1,870.7L588.1,870.7L588.1,870.7L588.1,870.7L588.1,870.7L588.8,870.4L588.8,870.4L588.8,870.4L588.8,870.4L588.8,870.4L588.8,870.7L588.8,870.7L588.8,870.7L588.8,870.7L588.8,870.7L588.8,870.7L588.8,870.7L588.8,870.7L588.8,870.7L588.8,871.1L588.4,871.1L588.4,871.4L588.4,871.4L588.4,871.4L588.4,871.1L588.8,871.1L588.8,871.1L588.8,871.1L588.8,871.1L588.8,871.1L588.8,871.1L588.8,871.1M587.7,887.1L588.1,886.8L588.1,886.8L588.1,886.8L588.1,886.8L587.4,885.7L587.4,885.7L587.0,885.7L587.0,885.7L586.7,886.1L586.7,886.1L586.7,886.1L586.7,886.1L586.7,886.1L586.7,886.1L586.7,886.1L587.0,885.7L587.7,886.1L587.4,886.4L587.4,886.4L587.4,886.4L587.4,886.4L587.4,886.4L587.4,886.4L587.4,886.4L587.7,886.4L588.1,886.8L587.7,887.1L587.4,887.1L587.4,887.1L587.7,887.1L587.7,887.1L587.7,887.1M604.1,871.8L603.7,871.1L603.4,870.7L603.4,870.7L603.4,870.7L603.4,870.7L603.4,870.7L603.4,871.1L603.4,871.1L603.7,871.8L604.1,871.8M604.1,871.8L604.1,871.8L604.1,871.8L604.1,871.8L603.7,871.8L603.0,871.4L603.4,871.4L603.7,871.8L603.7,871.8L603.7,871.8L604.1,871.8M603.7,872.5L603.7,872.5L603.7,872.5L603.7,872.5L603.4,871.4L603.0,871.4L603.0,871.4L603.0,871.4L603.0,871.4L603.0,871.4L603.0,871.4L603.0,871.4L603.7,872.5L603.7,872.5L603.7,872.8L603.7,872.8L603.7,872.5M604.8,871.8L604.8,871.8L604.8,871.8L604.8,871.8L604.8,871.8L603.4,870.7L603.7,871.1L604.4,871.8L604.4,871.8L604.8,871.8M50.1,860.3L50.1,860.7L50.4,860.7L50.4,861.0L50.8,861.0M50.1,860.3L50.1,860.7L50.4,860.7L50.4,861.0L50.8,861.0M50.1,860.3L50.1,860.7L50.4,860.7L50.4,861.0L50.8,861.0M49.7,860.3L50.1,860.3L50.1,860.7L50.4,860.7L50.4,861.0L50.8,861.0M49.7,860.3L50.1,860.3L50.1,860.7L50.4,860.7L50.4,861.0L50.8,861.0M49.7,860.3L50.1,860.3L50.1,860.7L50.4,860.7L50.4,861.0L50.8,861.0M692.8,939.3L693.5,939.3L693.5,938.6L692.8,938.6M721.7,795.9L722.0,795.9L722.0,795.2L721.7,795.2M239.4,912.9L240.1,912.9L240.1,912.2L239.4,912.2M27.8,1127.6L28.5,1127.6L28.5,1126.9L27.8,1126.9M295.0,434.7L295.7,434.7L295.7,434.0L295.0,434.0M71.6,23.7L72.3,23.7L72.3,23.0L71.6,23.0","texts":[{"t":"Street 21 (80')","x":80.1,"y":646.4,"r":90}],"not_on_map":["21.04","21.06","21.08","21.10","21.12","21.42","21.44","21.69","21.71","21.73","21.74","22.12","27.24","27.25","32.25"],"items":[{"no":"21.67","kind":"plot","d":"M110.2,24.4L110.2,41.0L140.6,41.0L140.6,24.4Z","cx":125.4,"cy":32.7,"w":29.4,"h":15.6,"note":null,"tags":["corner","main"]},{"no":"21.72","kind":"plot","d":"M28.3,24.4L28.3,45.4L56.2,45.4L56.2,24.4Z","cx":42.2,"cy":34.9,"w":26.8,"h":19.9,"note":null,"tags":["corner","main"]},{"no":"21.65","kind":"plot","d":"M110.2,43.2L110.2,59.5L140.6,59.5L140.6,43.2Z","cx":125.4,"cy":51.4,"w":29.4,"h":15.2,"note":null,"tags":["main"]},{"no":"21.70","kind":"plot","d":"M28.3,47.6L28.3,68.2L56.2,68.2L56.2,47.6Z","cx":42.2,"cy":57.9,"w":26.8,"h":19.6,"note":null,"tags":["main"]},{"no":"21.63","kind":"plot","d":"M110.2,61.7L110.2,82.4L140.6,82.4L140.6,61.7Z","cx":125.4,"cy":72.0,"w":29.4,"h":19.6,"note":null,"tags":["main"]},{"no":"21.68","kind":"plot","d":"M28.3,70.4L28.3,91.0L56.2,91.0L56.2,70.4Z","cx":42.2,"cy":80.7,"w":26.8,"h":19.6,"note":null,"tags":["main"]},{"no":"21.61","kind":"plot","d":"M110.2,84.5L110.2,105.2L140.6,105.2L140.6,84.5Z","cx":125.4,"cy":94.9,"w":29.4,"h":19.6,"note":null,"tags":["main"]},{"no":"21.66","kind":"plot","d":"M28.3,93.2L28.3,113.9L56.2,113.9L56.2,93.2Z","cx":42.2,"cy":103.6,"w":26.8,"h":19.6,"note":null,"tags":["main"]},{"no":"21.59","kind":"plot","d":"M110.2,107.4L110.2,128.0L140.6,128.4L140.6,107.4Z","cx":125.5,"cy":117.8,"w":29.4,"h":19.9,"note":null,"tags":["main"]},{"no":"21.64","kind":"plot","d":"M28.3,116.1L28.3,137.1L56.2,137.1L56.2,116.1Z","cx":42.2,"cy":126.6,"w":26.8,"h":19.9,"note":null,"tags":["main"]},{"no":"21.57","kind":"plot","d":"M110.2,130.2L110.2,150.9L140.6,150.9L140.6,130.6Z","cx":125.3,"cy":140.6,"w":29.4,"h":19.6,"note":null,"tags":["main"]},{"no":"21.62","kind":"plot","d":"M28.3,139.3L28.3,159.6L56.2,159.6L56.2,139.3Z","cx":42.2,"cy":149.4,"w":26.8,"h":19.2,"note":null,"tags":["main"]},{"no":"21.55","kind":"plot","d":"M110.2,153.0L110.2,173.7L140.6,173.7L140.6,153.0Z","cx":125.4,"cy":163.4,"w":29.4,"h":19.6,"note":null,"tags":["main"]},{"no":"21.60","kind":"plot","d":"M28.3,161.7L28.3,182.4L56.2,182.4L56.2,161.7Z","cx":42.2,"cy":172.1,"w":26.8,"h":19.6,"note":null,"tags":["main"]},{"no":"32.24","kind":"plot","d":"M146.8,165.0L146.8,181.0L173.6,181.0L173.6,165.0Z","cx":160.2,"cy":173.0,"w":25.7,"h":14.9,"note":null,"tags":["corner"]},{"no":"32.23","kind":"plot","d":"M201.5,165.0L201.5,181.0L228.7,181.0L228.7,165.0Z","cx":215.1,"cy":173.0,"w":26.1,"h":14.9,"note":null,"tags":["corner"]},{"no":"33.24","kind":"plot","d":"M230.9,165.0L230.9,181.0L258.1,181.0L258.1,165.0Z","cx":244.5,"cy":173.0,"w":26.1,"h":14.9,"note":null,"tags":["corner"]},{"no":"33.23","kind":"plot","d":"M285.6,165.0L285.6,181.0L312.8,181.0L312.8,165.0Z","cx":299.2,"cy":173.0,"w":26.1,"h":14.9,"note":null,"tags":["corner"]},{"no":"21.53","kind":"plot","d":"M110.2,175.9L110.2,196.5L142.1,196.5L142.1,175.9Z","cx":126.1,"cy":186.2,"w":30.8,"h":19.6,"note":null,"tags":["main"]},{"no":"32.22","kind":"plot","d":"M146.8,183.1L146.8,198.4L173.6,198.4L173.6,183.1Z","cx":160.2,"cy":190.7,"w":25.7,"h":14.1,"note":null,"tags":[]},{"no":"32.21","kind":"plot","d":"M201.5,183.1L201.5,198.4L228.7,198.4L228.7,183.1Z","cx":215.1,"cy":190.7,"w":26.1,"h":14.1,"note":null,"tags":[]},{"no":"33.22","kind":"plot","d":"M230.9,183.1L230.9,198.4L258.1,198.4L258.1,183.1Z","cx":244.5,"cy":190.7,"w":26.1,"h":14.1,"note":null,"tags":[]},{"no":"33.21","kind":"plot","d":"M285.6,183.1L285.6,198.4L312.8,198.4L312.8,183.1Z","cx":299.2,"cy":190.7,"w":26.1,"h":14.1,"note":null,"tags":[]},{"no":"21.58","kind":"plot","d":"M28.3,184.6L28.3,205.2L56.2,205.2L56.2,184.6Z","cx":42.2,"cy":194.9,"w":26.8,"h":19.6,"note":null,"tags":["main"]},{"no":"21.51","kind":"plot","d":"M110.2,198.7L110.2,219.4L142.1,219.4L142.1,198.7Z","cx":126.1,"cy":209.0,"w":30.8,"h":19.6,"note":null,"tags":["main"]},{"no":"32.20","kind":"plot","d":"M146.8,200.5L146.8,215.8L173.6,215.8L173.6,200.5Z","cx":160.2,"cy":208.1,"w":25.7,"h":14.1,"note":null,"tags":[]},{"no":"32.19","kind":"plot","d":"M201.5,200.5L201.5,215.8L228.7,215.8L228.7,200.5Z","cx":215.1,"cy":208.1,"w":26.1,"h":14.1,"note":null,"tags":[]},{"no":"33.20","kind":"plot","d":"M230.9,200.5L230.9,215.8L258.1,215.8L258.1,200.5Z","cx":244.5,"cy":208.1,"w":26.1,"h":14.1,"note":null,"tags":[]},{"no":"33.19","kind":"plot","d":"M285.6,200.5L285.6,215.8L312.8,215.8L312.8,200.5Z","cx":299.2,"cy":208.1,"w":26.1,"h":14.1,"note":null,"tags":[]},{"no":"21.56","kind":"plot","d":"M28.3,207.4L28.3,228.1L56.2,228.1L56.2,207.4Z","cx":42.2,"cy":217.7,"w":26.8,"h":19.6,"note":null,"tags":["main"]},{"no":"32.18","kind":"plot","d":"M146.8,217.9L146.8,233.2L173.6,233.2L173.6,217.9Z","cx":160.2,"cy":225.5,"w":25.7,"h":14.1,"note":null,"tags":[]},{"no":"32.17","kind":"plot","d":"M201.5,217.9L201.5,233.2L228.7,233.2L228.7,217.9Z","cx":215.1,"cy":225.5,"w":26.1,"h":14.1,"note":null,"tags":[]},{"no":"33.18","kind":"plot","d":"M230.9,217.9L230.9,233.2L258.1,233.2L258.1,217.9Z","cx":244.5,"cy":225.5,"w":26.1,"h":14.1,"note":null,"tags":[]},{"no":"33.17","kind":"plot","d":"M285.6,217.9L285.6,233.2L312.8,233.2L312.8,217.9Z","cx":299.2,"cy":225.5,"w":26.1,"h":14.1,"note":null,"tags":[]},{"no":"21.49","kind":"plot","d":"M110.2,221.6L110.2,241.8L142.1,241.8L142.1,221.6Z","cx":126.1,"cy":231.7,"w":30.8,"h":19.2,"note":null,"tags":["main"]},{"no":"21.54","kind":"plot","d":"M28.3,230.2L28.3,250.6L56.2,250.6L56.2,230.2Z","cx":42.2,"cy":240.4,"w":26.8,"h":19.2,"note":null,"tags":["main"]},{"no":"32.16","kind":"plot","d":"M146.8,235.3L146.8,250.6L173.6,250.6L173.6,235.3Z","cx":160.2,"cy":242.9,"w":25.7,"h":14.1,"note":null,"tags":[]},{"no":"32.15","kind":"plot","d":"M201.5,235.3L201.5,250.6L228.7,250.6L228.7,235.3Z","cx":215.1,"cy":242.9,"w":26.1,"h":14.1,"note":null,"tags":[]},{"no":"33.16","kind":"plot","d":"M230.9,235.3L230.9,250.6L258.1,250.6L258.1,235.3Z","cx":244.5,"cy":242.9,"w":26.1,"h":14.1,"note":null,"tags":[]},{"no":"33.15","kind":"plot","d":"M285.6,235.3L285.6,250.6L312.8,250.6L312.8,235.3Z","cx":299.2,"cy":242.9,"w":26.1,"h":14.1,"note":null,"tags":[]},{"no":"21.47","kind":"plot","d":"M110.2,244.0L110.2,265.0L142.1,265.0L142.1,244.0Z","cx":126.1,"cy":254.5,"w":30.8,"h":19.9,"note":null,"tags":["main"]},{"no":"21.52","kind":"plot","d":"M28.3,252.7L28.3,273.8L56.2,273.8L56.2,252.7Z","cx":42.2,"cy":263.2,"w":26.8,"h":19.9,"note":null,"tags":["main"]},{"no":"32.14","kind":"plot","d":"M146.8,252.7L146.8,268.0L173.6,268.0L173.6,252.7Z","cx":160.2,"cy":260.3,"w":25.7,"h":14.1,"note":null,"tags":[]},{"no":"32.13","kind":"plot","d":"M201.5,252.7L201.5,268.0L228.7,268.0L228.7,252.7Z","cx":215.1,"cy":260.3,"w":26.1,"h":14.1,"note":null,"tags":[]},{"no":"33.14","kind":"plot","d":"M230.9,252.7L230.9,268.0L258.1,268.0L258.1,252.7Z","cx":244.5,"cy":260.3,"w":26.1,"h":14.1,"note":null,"tags":[]},{"no":"33.13","kind":"plot","d":"M285.6,252.7L285.6,268.0L312.8,268.0L312.8,252.7Z","cx":299.2,"cy":260.3,"w":26.1,"h":14.1,"note":null,"tags":[]},{"no":"21.45","kind":"plot","d":"M110.2,267.2L110.2,287.9L142.1,287.9L142.1,267.2Z","cx":126.1,"cy":277.6,"w":30.8,"h":19.6,"note":null,"tags":["main"]},{"no":"32.12","kind":"plot","d":"M146.8,270.1L146.8,285.3L173.6,285.3L173.6,270.1Z","cx":160.2,"cy":277.7,"w":25.7,"h":14.1,"note":null,"tags":[]},{"no":"32.11","kind":"plot","d":"M201.5,270.1L201.5,285.3L228.7,285.3L228.7,270.1Z","cx":215.1,"cy":277.7,"w":26.1,"h":14.1,"note":null,"tags":[]},{"no":"33.12","kind":"plot","d":"M230.9,270.1L230.9,285.3L258.1,285.3L258.1,270.1Z","cx":244.5,"cy":277.7,"w":26.1,"h":14.1,"note":null,"tags":[]},{"no":"33.11","kind":"plot","d":"M285.6,270.1L285.6,285.3L312.8,285.3L312.8,270.1Z","cx":299.2,"cy":277.7,"w":26.1,"h":14.1,"note":null,"tags":[]},{"no":"21.50","kind":"plot","d":"M28.3,275.9L28.3,296.6L56.2,296.6L56.2,275.9Z","cx":42.2,"cy":286.3,"w":26.8,"h":19.6,"note":null,"tags":["main"]},{"no":"32.10","kind":"plot","d":"M146.8,287.5L146.8,302.8L173.6,302.8L173.6,287.5Z","cx":160.2,"cy":295.1,"w":25.7,"h":14.1,"note":null,"tags":[]},{"no":"32.09","kind":"plot","d":"M201.5,287.5L201.5,302.8L228.7,302.8L228.7,287.5Z","cx":215.1,"cy":295.1,"w":26.1,"h":14.1,"note":null,"tags":[]},{"no":"33.10","kind":"plot","d":"M230.9,287.5L230.9,302.8L258.1,302.8L258.1,287.5Z","cx":244.5,"cy":295.1,"w":26.1,"h":14.1,"note":null,"tags":[]},{"no":"33.09","kind":"plot","d":"M285.6,287.5L285.6,302.8L312.8,302.8L312.8,287.5Z","cx":299.2,"cy":295.1,"w":26.1,"h":14.1,"note":null,"tags":[]},{"no":"21.43","kind":"plot","d":"M110.2,290.1L110.2,310.7L142.1,310.7L142.1,290.1Z","cx":126.1,"cy":300.4,"w":30.8,"h":19.6,"note":null,"tags":["main"]},{"no":"21.48","kind":"plot","d":"M28.3,298.8L28.3,319.4L56.2,319.4L56.2,298.8Z","cx":42.2,"cy":309.1,"w":26.8,"h":19.6,"note":null,"tags":["main"]},{"no":"32.08","kind":"plot","d":"M146.8,304.9L146.8,320.2L173.6,320.2L173.6,304.9Z","cx":160.2,"cy":312.5,"w":25.7,"h":14.1,"note":null,"tags":[]},{"no":"32.07","kind":"plot","d":"M201.5,304.9L201.5,320.2L228.7,320.2L228.7,304.9Z","cx":215.1,"cy":312.5,"w":26.1,"h":14.1,"note":null,"tags":[]},{"no":"33.08","kind":"plot","d":"M230.9,304.9L230.9,320.2L258.1,320.2L258.1,304.9Z","cx":244.5,"cy":312.5,"w":26.1,"h":14.1,"note":null,"tags":[]},{"no":"33.07","kind":"plot","d":"M285.6,304.9L285.6,320.2L312.8,320.2L312.8,304.9Z","cx":299.2,"cy":312.5,"w":26.1,"h":14.1,"note":null,"tags":[]},{"no":"21.41","kind":"plot","d":"M110.2,312.9L110.2,333.6L142.1,333.6L142.1,312.9Z","cx":126.1,"cy":323.2,"w":30.8,"h":19.6,"note":null,"tags":["main"]},{"no":"21.46","kind":"plot","d":"M28.3,321.6L28.3,342.3L56.2,342.3L56.2,321.6Z","cx":42.2,"cy":331.9,"w":26.8,"h":19.6,"note":null,"tags":["corner","main"]},{"no":"32.06","kind":"plot","d":"M146.8,322.3L146.8,337.9L173.6,337.9L173.6,322.3Z","cx":160.2,"cy":330.1,"w":25.7,"h":14.5,"note":null,"tags":[]},{"no":"32.05","kind":"plot","d":"M201.5,322.3L201.5,337.9L228.7,337.9L228.7,322.3Z","cx":215.1,"cy":330.1,"w":26.1,"h":14.5,"note":null,"tags":[]},{"no":"33.06","kind":"plot","d":"M230.9,322.3L230.9,337.9L258.1,337.9L258.1,322.3Z","cx":244.5,"cy":330.1,"w":26.1,"h":14.5,"note":null,"tags":["park"]},{"no":"33.05","kind":"plot","d":"M285.6,322.3L285.6,337.9L312.8,337.9L312.8,322.3Z","cx":299.2,"cy":330.1,"w":26.1,"h":14.5,"note":null,"tags":["park"]},{"no":"32.04","kind":"plot","d":"M146.8,340.1L146.8,355.3L173.6,355.3L173.6,340.1Z","cx":160.2,"cy":347.7,"w":25.7,"h":14.1,"note":null,"tags":[]},{"no":"32.03","kind":"plot","d":"M201.5,340.1L201.5,355.3L228.7,355.3L228.7,340.1Z","cx":215.1,"cy":347.7,"w":26.1,"h":14.1,"note":null,"tags":[]},{"no":"33.04","kind":"plot","d":"M230.9,340.1L230.9,355.3L258.1,355.3L258.1,340.1Z","cx":244.5,"cy":347.7,"w":26.1,"h":14.1,"note":null,"tags":["park"]},{"no":"33.03","kind":"plot","d":"M285.6,340.1L285.6,355.3L312.8,355.3L312.8,340.1Z","cx":299.2,"cy":347.7,"w":26.1,"h":14.1,"note":null,"tags":["park"]},{"no":"21.39","kind":"plot","d":"M110.2,335.7L110.2,356.0L113.1,362.9L124.0,373.4L135.9,379.2L142.1,380.3L142.1,335.7Z","cx":127.7,"cy":354.7,"w":30.8,"h":43.5,"note":null,"tags":["corner","main"]},{"no":"32.02","kind":"plot","d":"M146.8,357.5L146.8,380.7L172.2,380.0L173.6,378.2L173.6,357.5Z","cx":160.1,"cy":369.0,"w":25.7,"h":22.1,"note":null,"tags":["corner"]},{"no":"32.01","kind":"plot","d":"M201.5,357.5L201.5,378.2L204.1,380.7L228.7,380.7L228.7,357.5Z","cx":215.2,"cy":369.0,"w":26.1,"h":22.1,"note":null,"tags":["corner","park"]},{"no":"33.02","kind":"plot","d":"M230.9,357.5L230.9,380.7L255.9,380.7L258.1,378.5L258.1,357.5Z","cx":244.4,"cy":369.0,"w":26.1,"h":22.1,"note":null,"tags":["corner","park"]},{"no":"33.01","kind":"plot","d":"M285.6,357.5L285.6,380.7L312.8,380.7L312.8,357.5Z","cx":299.2,"cy":369.1,"w":26.1,"h":22.1,"note":null,"tags":["corner","park"]},{"no":"P-2","kind":"park","d":"M312.8,382.9L285.6,382.9L285.6,395.2L278.4,402.1L229.4,402.1L227.3,404.2L227.3,433.6L312.8,433.6Z","cx":274.9,"cy":413.7,"w":84.5,"h":49.7,"note":"Park P-2","tags":[]},{"no":"21.37","kind":"plot","d":"M128.7,417.3L128.7,433.2L168.9,433.2L168.9,408.6L137.4,408.6Z","cx":149.5,"cy":421.3,"w":39.2,"h":23.6,"note":null,"tags":["corner","main"]},{"no":"21.40","kind":"plot","d":"M28.3,442.7L28.3,473.1L75.0,473.1L75.0,442.7Z","cx":51.6,"cy":457.9,"w":45.7,"h":29.4,"note":null,"tags":["corner","main"]},{"no":"21.35","kind":"plot","d":"M128.7,443.0L128.7,475.3L172.9,475.3L172.9,443.0Z","cx":150.8,"cy":459.2,"w":43.1,"h":31.2,"note":null,"tags":["corner","main"]},{"no":"21.38","kind":"plot","d":"M28.3,475.3L28.3,501.0L75.0,501.0L75.0,475.3Z","cx":51.6,"cy":488.2,"w":45.7,"h":24.6,"note":null,"tags":["main"]},{"no":"21.33","kind":"plot","d":"M128.7,477.5L128.7,510.1L172.9,510.1L172.9,477.5Z","cx":150.8,"cy":493.8,"w":43.1,"h":31.5,"note":null,"tags":["main"]},{"no":"21.36","kind":"plot","d":"M28.3,503.2L28.3,529.0L75.0,529.0L75.0,503.2Z","cx":51.6,"cy":516.1,"w":45.7,"h":24.6,"note":null,"tags":["main"]},{"no":"21.31","kind":"plot","d":"M128.7,512.3L128.7,544.9L172.9,544.9L172.9,512.3Z","cx":150.8,"cy":528.6,"w":43.1,"h":31.5,"note":null,"tags":["main"]},{"no":"21.34","kind":"plot","d":"M28.3,531.5L28.3,556.9L75.0,556.9L75.0,531.5Z","cx":51.6,"cy":544.2,"w":45.7,"h":24.3,"note":null,"tags":["main"]},{"no":"21.29","kind":"plot","d":"M128.7,547.1L128.7,579.7L172.9,579.7L172.9,547.1Z","cx":150.8,"cy":563.4,"w":43.1,"h":31.5,"note":null,"tags":["main"]},{"no":"21.32","kind":"plot","d":"M28.3,559.0L28.3,585.1L75.0,585.1L75.0,559.0Z","cx":51.6,"cy":572.1,"w":45.7,"h":25.0,"note":null,"tags":["main"]},{"no":"22.15","kind":"plot","d":"M264.6,581.9L264.6,603.3L303.0,603.3L303.0,581.9Z","cx":283.8,"cy":592.6,"w":37.3,"h":20.3,"note":null,"tags":["corner"]},{"no":"23.16","kind":"plot","d":"M310.6,581.9L310.6,603.3L349.1,603.3L349.1,581.9Z","cx":329.9,"cy":592.6,"w":37.3,"h":20.3,"note":null,"tags":["corner"]},{"no":"23.17","kind":"plot","d":"M382.4,581.9L382.4,601.4L416.1,601.4L416.1,581.9Z","cx":399.3,"cy":591.7,"w":32.6,"h":18.5,"note":null,"tags":["corner"]},{"no":"24.18","kind":"plot","d":"M423.8,581.9L423.8,601.4L457.8,601.4L457.8,581.9Z","cx":440.8,"cy":591.7,"w":33.0,"h":18.5,"note":null,"tags":["corner"]},{"no":"24.19","kind":"plot","d":"M490.4,582.2L490.4,598.9L520.9,598.9L520.9,582.2Z","cx":505.7,"cy":590.6,"w":29.4,"h":15.6,"note":null,"tags":["corner"]},{"no":"25.20","kind":"plot","d":"M528.2,582.2L528.2,598.9L558.2,598.9L558.2,582.2Z","cx":543.2,"cy":590.6,"w":29.0,"h":15.6,"note":null,"tags":["corner"]},{"no":"25.19","kind":"plot","d":"M591.6,582.2L591.6,598.9L621.7,598.9L621.7,582.2Z","cx":606.6,"cy":590.6,"w":29.0,"h":15.6,"note":null,"tags":["corner"]},{"no":"26.20","kind":"plot","d":"M628.9,582.2L628.9,598.9L659.0,598.9L659.0,582.2Z","cx":644.0,"cy":590.6,"w":29.0,"h":15.6,"note":null,"tags":["corner"]},{"no":"26.19","kind":"plot","d":"M692.0,582.2L692.0,598.9L722.1,598.9L722.1,582.2Z","cx":707.0,"cy":590.6,"w":29.0,"h":15.6,"note":null,"tags":["corner"]},{"no":"21.27","kind":"plot","d":"M128.7,581.9L128.7,611.2L176.5,611.2L176.5,581.9Z","cx":152.6,"cy":596.6,"w":46.8,"h":28.3,"note":null,"tags":["main"]},{"no":"22.10","kind":"plot","d":"M183.8,581.9L183.8,611.2L232.0,611.2L232.0,581.9Z","cx":207.9,"cy":596.6,"w":47.1,"h":28.3,"note":null,"tags":["corner"]},{"no":"21.30","kind":"plot","d":"M28.3,587.3L28.3,613.4L75.0,613.4L75.0,587.3Z","cx":51.6,"cy":600.4,"w":45.7,"h":25.0,"note":null,"tags":["main"]},{"no":"24.17","kind":"plot","d":"M490.4,601.1L490.4,618.1L520.9,618.1L520.9,601.1Z","cx":505.7,"cy":609.6,"w":29.4,"h":16.0,"note":null,"tags":[]},{"no":"25.18","kind":"plot","d":"M528.2,601.1L528.2,618.1L558.2,618.1L558.2,601.1Z","cx":543.2,"cy":609.6,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"25.17","kind":"plot","d":"M591.6,601.1L591.6,618.1L621.7,618.1L621.7,601.1Z","cx":606.6,"cy":609.6,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"26.18","kind":"plot","d":"M628.9,601.1L628.9,618.1L659.0,618.1L659.0,601.1Z","cx":644.0,"cy":609.6,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"26.17","kind":"plot","d":"M692.0,601.1L692.0,618.5L722.1,618.5L722.1,601.1Z","cx":707.0,"cy":609.8,"w":29.0,"h":16.3,"note":null,"tags":[]},{"no":"23.15","kind":"plot","d":"M382.4,603.6L382.4,623.6L416.1,623.6L416.1,603.6Z","cx":399.3,"cy":613.6,"w":32.6,"h":18.8,"note":null,"tags":[]},{"no":"24.16","kind":"plot","d":"M423.8,603.6L423.8,623.6L457.8,623.6L457.8,603.6Z","cx":440.8,"cy":613.6,"w":33.0,"h":18.8,"note":null,"tags":[]},{"no":"22.13","kind":"plot","d":"M264.6,605.4L264.6,626.8L303.0,626.8L303.0,605.4Z","cx":283.8,"cy":616.1,"w":37.3,"h":20.3,"note":null,"tags":[]},{"no":"23.14","kind":"plot","d":"M310.6,605.4L310.6,626.8L349.1,626.8L349.1,605.4Z","cx":329.9,"cy":616.1,"w":37.3,"h":20.3,"note":null,"tags":[]},{"no":"21.28","kind":"plot","d":"M28.3,615.6L28.3,641.3L75.0,641.3L75.0,615.6Z","cx":51.6,"cy":628.5,"w":45.7,"h":24.6,"note":null,"tags":["main"]},{"no":"21.25","kind":"plot","d":"M128.7,613.4L128.7,642.8L176.5,642.8L176.5,613.4Z","cx":152.6,"cy":628.1,"w":46.8,"h":28.3,"note":null,"tags":["main"]},{"no":"22.08","kind":"plot","d":"M183.8,613.4L183.8,642.8L232.0,642.8L232.0,613.4Z","cx":207.9,"cy":628.1,"w":47.1,"h":28.3,"note":null,"tags":[]},{"no":"24.15","kind":"plot","d":"M490.4,620.3L490.4,637.7L520.9,637.7L520.9,620.3Z","cx":505.7,"cy":629.0,"w":29.4,"h":16.3,"note":null,"tags":[]},{"no":"25.16","kind":"plot","d":"M528.2,620.3L528.2,637.7L558.2,637.7L558.2,620.3Z","cx":543.2,"cy":629.0,"w":29.0,"h":16.3,"note":null,"tags":[]},{"no":"25.15","kind":"plot","d":"M591.6,620.3L591.6,637.7L621.7,637.7L621.7,620.3Z","cx":606.6,"cy":629.0,"w":29.0,"h":16.3,"note":null,"tags":[]},{"no":"26.16","kind":"plot","d":"M628.9,620.3L628.9,637.7L659.0,637.7L659.0,620.3Z","cx":644.0,"cy":629.0,"w":29.0,"h":16.3,"note":null,"tags":[]},{"no":"26.15","kind":"plot","d":"M692.0,620.7L692.0,637.7L722.1,637.7L722.1,620.7Z","cx":707.0,"cy":629.2,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"23.13","kind":"plot","d":"M382.4,625.7L382.4,645.3L416.1,645.3L416.1,625.7Z","cx":399.3,"cy":635.5,"w":32.6,"h":18.5,"note":null,"tags":[]},{"no":"24.14","kind":"plot","d":"M423.8,625.7L423.8,645.3L457.8,645.3L457.8,625.7Z","cx":440.8,"cy":635.5,"w":33.0,"h":18.5,"note":null,"tags":[]},{"no":"22.11","kind":"plot","d":"M264.6,629.0L264.6,650.4L303.0,650.4L303.0,629.0Z","cx":283.8,"cy":639.7,"w":37.3,"h":20.3,"note":null,"tags":[]},{"no":"23.12","kind":"plot","d":"M310.6,629.0L310.6,650.4L349.1,650.4L349.1,629.0Z","cx":329.9,"cy":639.7,"w":37.3,"h":20.3,"note":null,"tags":[]},{"no":"24.13","kind":"plot","d":"M490.4,639.9L490.4,656.9L520.9,656.9L520.9,639.9Z","cx":505.7,"cy":648.4,"w":29.4,"h":16.0,"note":null,"tags":[]},{"no":"25.14","kind":"plot","d":"M528.2,639.9L528.2,656.9L558.2,656.9L558.2,639.9Z","cx":543.2,"cy":648.4,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"25.13","kind":"plot","d":"M591.6,639.9L591.6,656.9L621.7,656.9L621.7,639.9Z","cx":606.6,"cy":648.4,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"26.14","kind":"plot","d":"M628.9,639.9L628.9,656.9L659.0,656.9L659.0,639.9Z","cx":644.0,"cy":648.4,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"26.13","kind":"plot","d":"M692.0,639.9L692.0,656.9L722.1,656.9L722.1,639.9Z","cx":707.0,"cy":648.4,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"21.26","kind":"plot","d":"M28.3,643.5L28.3,669.2L75.0,669.2L75.0,643.5Z","cx":51.6,"cy":656.4,"w":45.7,"h":24.6,"note":null,"tags":["main"]},{"no":"23.11","kind":"plot","d":"M382.4,647.5L382.4,667.1L416.1,667.1L416.1,647.5Z","cx":399.3,"cy":657.3,"w":32.6,"h":18.5,"note":null,"tags":[]},{"no":"24.12","kind":"plot","d":"M423.8,647.5L423.8,667.1L457.8,667.1L457.8,647.5Z","cx":440.8,"cy":657.3,"w":33.0,"h":18.5,"note":null,"tags":[]},{"no":"21.23","kind":"plot","d":"M128.7,644.9L128.7,674.7L176.5,674.7L176.5,644.9Z","cx":152.6,"cy":659.8,"w":46.8,"h":28.6,"note":null,"tags":["main"]},{"no":"22.06","kind":"plot","d":"M183.8,644.9L183.8,674.7L232.0,674.7L232.0,644.9Z","cx":207.9,"cy":659.8,"w":47.1,"h":28.6,"note":null,"tags":[]},{"no":"22.09","kind":"plot","d":"M264.6,652.6L264.6,673.9L303.0,673.9L303.0,652.6Z","cx":283.8,"cy":663.3,"w":37.3,"h":20.3,"note":null,"tags":[]},{"no":"23.10","kind":"plot","d":"M310.6,652.6L310.6,673.9L349.1,673.9L349.1,652.6Z","cx":329.9,"cy":663.3,"w":37.3,"h":20.3,"note":null,"tags":[]},{"no":"24.11","kind":"plot","d":"M490.4,659.1L490.4,676.1L520.9,676.1L520.9,659.1Z","cx":505.7,"cy":667.6,"w":29.4,"h":16.0,"note":null,"tags":[]},{"no":"25.12","kind":"plot","d":"M528.2,659.1L528.2,676.1L558.2,676.1L558.2,659.1Z","cx":543.2,"cy":667.6,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"25.11","kind":"plot","d":"M591.6,659.1L591.6,676.5L621.7,676.5L621.7,659.1Z","cx":606.6,"cy":667.8,"w":29.0,"h":16.3,"note":null,"tags":[]},{"no":"26.12","kind":"plot","d":"M628.9,659.1L628.9,676.5L659.0,676.5L659.0,659.1Z","cx":644.0,"cy":667.8,"w":29.0,"h":16.3,"note":null,"tags":[]},{"no":"26.11","kind":"plot","d":"M692.0,659.1L692.0,676.5L722.1,676.5L722.1,659.1Z","cx":707.0,"cy":667.8,"w":29.0,"h":16.3,"note":null,"tags":[]},{"no":"23.09","kind":"plot","d":"M382.4,669.2L382.4,688.8L416.1,688.8L416.1,669.2Z","cx":399.3,"cy":679.0,"w":32.6,"h":18.5,"note":null,"tags":[]},{"no":"24.10","kind":"plot","d":"M423.8,669.2L423.8,688.8L457.8,688.8L457.8,669.2Z","cx":440.8,"cy":679.0,"w":33.0,"h":18.5,"note":null,"tags":[]},{"no":"21.24","kind":"plot","d":"M28.3,671.4L28.3,697.2L75.0,697.2L75.0,671.4Z","cx":51.6,"cy":684.3,"w":45.7,"h":24.6,"note":null,"tags":["main"]},{"no":"22.07","kind":"plot","d":"M264.6,676.1L264.6,697.5L303.0,697.5L303.0,676.1Z","cx":283.8,"cy":686.8,"w":37.3,"h":20.3,"note":null,"tags":[]},{"no":"23.08","kind":"plot","d":"M310.6,676.1L310.6,697.5L349.1,697.5L349.1,676.1Z","cx":329.9,"cy":686.8,"w":37.3,"h":20.3,"note":null,"tags":[]},{"no":"24.09","kind":"plot","d":"M490.4,678.3L490.4,695.3L520.9,695.3L520.9,678.3Z","cx":505.7,"cy":686.8,"w":29.4,"h":16.0,"note":null,"tags":[]},{"no":"25.10","kind":"plot","d":"M528.2,678.3L528.2,695.3L558.2,695.3L558.2,678.3Z","cx":543.2,"cy":686.8,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"25.09","kind":"plot","d":"M591.6,678.7L591.6,695.3L621.7,695.3L621.7,678.7Z","cx":606.6,"cy":687.0,"w":29.0,"h":15.6,"note":null,"tags":[]},{"no":"26.10","kind":"plot","d":"M628.9,678.7L628.9,695.3L659.0,695.3L659.0,678.7Z","cx":644.0,"cy":687.0,"w":29.0,"h":15.6,"note":null,"tags":[]},{"no":"26.09","kind":"plot","d":"M692.0,678.7L692.0,695.3L722.1,695.3L722.1,678.7Z","cx":707.0,"cy":687.0,"w":29.0,"h":15.6,"note":null,"tags":[]},{"no":"21.21","kind":"plot","d":"M128.7,676.8L128.7,706.2L176.5,706.2L176.5,676.8Z","cx":152.6,"cy":691.5,"w":46.8,"h":28.3,"note":null,"tags":["main"]},{"no":"22.04","kind":"plot","d":"M183.8,676.8L183.8,706.2L232.0,706.2L232.0,676.8Z","cx":207.9,"cy":691.5,"w":47.1,"h":28.3,"note":null,"tags":[]},{"no":"23.07","kind":"plot","d":"M382.4,691.0L382.4,710.9L416.1,710.9L416.1,691.0Z","cx":399.3,"cy":701.0,"w":32.6,"h":18.8,"note":null,"tags":[]},{"no":"24.08","kind":"plot","d":"M423.8,691.0L423.8,710.9L457.8,710.9L457.8,691.0Z","cx":440.8,"cy":701.0,"w":33.0,"h":18.8,"note":null,"tags":[]},{"no":"24.07","kind":"plot","d":"M490.4,697.5L490.4,714.6L520.9,714.6L520.9,697.5Z","cx":505.7,"cy":706.0,"w":29.4,"h":16.0,"note":null,"tags":[]},{"no":"25.08","kind":"plot","d":"M528.2,697.5L528.2,714.6L558.2,714.6L558.2,697.5Z","cx":543.2,"cy":706.0,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"25.07","kind":"plot","d":"M591.6,697.5L591.6,714.6L621.7,714.6L621.7,697.5Z","cx":606.6,"cy":706.0,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"26.08","kind":"plot","d":"M628.9,697.5L628.9,714.6L659.0,714.6L659.0,697.5Z","cx":644.0,"cy":706.0,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"26.07","kind":"plot","d":"M692.0,697.5L692.0,714.6L722.1,714.6L722.1,697.5Z","cx":707.0,"cy":706.0,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"22.05","kind":"plot","d":"M264.6,699.7L264.6,721.1L303.0,721.1L303.0,699.7Z","cx":283.8,"cy":710.4,"w":37.3,"h":20.3,"note":null,"tags":[]},{"no":"23.06","kind":"plot","d":"M310.6,699.7L310.6,721.1L349.1,721.1L349.1,699.7Z","cx":329.9,"cy":710.4,"w":37.3,"h":20.3,"note":null,"tags":[]},{"no":"21.22","kind":"plot","d":"M28.3,699.3L28.3,734.5L75.0,734.5L75.0,699.3Z","cx":51.6,"cy":716.9,"w":45.7,"h":34.1,"note":null,"tags":["corner","main"]},{"no":"21.19","kind":"plot","d":"M128.7,708.4L128.7,737.8L176.5,737.8L176.5,708.4Z","cx":152.6,"cy":723.1,"w":46.8,"h":28.3,"note":null,"tags":["corner","main"]},{"no":"22.02","kind":"plot","d":"M183.8,708.4L183.8,737.8L232.0,737.8L232.0,708.4Z","cx":207.9,"cy":723.1,"w":47.1,"h":28.3,"note":null,"tags":["corner"]},{"no":"23.05","kind":"plot","d":"M382.4,713.1L382.4,732.7L416.1,732.7L416.1,713.1Z","cx":399.3,"cy":722.9,"w":32.6,"h":18.5,"note":null,"tags":[]},{"no":"24.06","kind":"plot","d":"M423.8,713.1L423.8,732.7L457.8,732.7L457.8,713.1Z","cx":440.8,"cy":722.9,"w":33.0,"h":18.5,"note":null,"tags":[]},{"no":"24.05","kind":"plot","d":"M490.4,716.7L490.4,733.8L520.9,733.8L520.9,716.7Z","cx":505.7,"cy":725.2,"w":29.4,"h":16.0,"note":null,"tags":[]},{"no":"25.06","kind":"plot","d":"M528.2,716.7L528.2,733.8L558.2,733.8L558.2,716.7Z","cx":543.2,"cy":725.2,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"25.05","kind":"plot","d":"M591.6,716.7L591.6,734.1L621.7,734.1L621.7,716.7Z","cx":606.6,"cy":725.4,"w":29.0,"h":16.3,"note":null,"tags":[]},{"no":"26.06","kind":"plot","d":"M628.9,716.7L628.9,734.1L659.0,734.1L659.0,716.7Z","cx":644.0,"cy":725.4,"w":29.0,"h":16.3,"note":null,"tags":[]},{"no":"26.05","kind":"plot","d":"M692.0,716.7L692.0,734.1L722.1,734.1L722.1,716.7Z","cx":707.0,"cy":725.4,"w":29.0,"h":16.3,"note":null,"tags":[]},{"no":"22.03","kind":"plot","d":"M264.6,723.2L264.6,744.6L303.0,744.6L303.0,723.2Z","cx":283.8,"cy":733.9,"w":37.3,"h":20.3,"note":null,"tags":[]},{"no":"23.04","kind":"plot","d":"M310.6,723.2L310.6,744.6L349.1,744.6L349.1,723.2Z","cx":329.9,"cy":733.9,"w":37.3,"h":20.3,"note":null,"tags":[]},{"no":"23.03","kind":"plot","d":"M382.4,734.8L382.4,754.8L416.1,754.8L416.1,734.8Z","cx":399.3,"cy":744.8,"w":32.6,"h":18.8,"note":null,"tags":[]},{"no":"24.04","kind":"plot","d":"M423.8,734.8L423.8,754.8L457.8,754.8L457.8,734.8Z","cx":440.8,"cy":744.8,"w":33.0,"h":18.8,"note":null,"tags":[]},{"no":"24.03","kind":"plot","d":"M490.4,735.9L490.4,753.3L520.9,753.3L520.9,735.9Z","cx":505.7,"cy":744.6,"w":29.4,"h":16.3,"note":null,"tags":[]},{"no":"25.04","kind":"plot","d":"M528.2,735.9L528.2,753.3L558.2,753.3L558.2,735.9Z","cx":543.2,"cy":744.6,"w":29.0,"h":16.3,"note":null,"tags":[]},{"no":"25.03","kind":"plot","d":"M591.6,736.3L591.6,753.3L621.7,753.3L621.7,736.3Z","cx":606.6,"cy":744.8,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"26.04","kind":"plot","d":"M628.9,736.3L628.9,753.3L659.0,753.3L659.0,736.3Z","cx":644.0,"cy":744.8,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"26.03","kind":"plot","d":"M692.0,736.3L692.0,753.3L722.1,753.3L722.1,736.3Z","cx":707.0,"cy":744.8,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"22.01","kind":"plot","d":"M264.6,746.8L264.6,790.7L266.8,792.8L303.0,792.8L303.0,746.8Z","cx":283.9,"cy":769.8,"w":37.3,"h":44.9,"note":null,"tags":["corner","park"]},{"no":"23.02","kind":"plot","d":"M310.6,746.8L310.6,792.8L346.9,792.8L349.1,790.7L349.1,746.8Z","cx":329.8,"cy":769.8,"w":37.3,"h":44.9,"note":null,"tags":["corner","park"]},{"no":"23.01","kind":"plot","d":"M382.4,757.0L382.4,791.0L384.2,792.8L416.1,792.8L416.1,757.0Z","cx":399.3,"cy":774.9,"w":32.6,"h":34.8,"note":null,"tags":["corner","park"]},{"no":"24.02","kind":"plot","d":"M423.8,757.0L423.8,792.8L455.6,792.8L457.8,790.7L457.8,757.0Z","cx":440.7,"cy":774.9,"w":33.0,"h":34.8,"note":null,"tags":["corner","park"]},{"no":"24.01","kind":"plot","d":"M490.4,755.5L490.4,790.7L493.4,792.8L520.9,792.8L520.9,755.5Z","cx":505.7,"cy":774.1,"w":29.4,"h":36.2,"note":null,"tags":["corner","park"]},{"no":"25.02","kind":"plot","d":"M528.2,755.5L528.2,792.8L556.1,792.8L558.2,790.7L558.2,755.5Z","cx":543.2,"cy":774.1,"w":29.0,"h":36.2,"note":null,"tags":["corner","park"]},{"no":"25.01","kind":"plot","d":"M591.6,755.5L591.6,791.0L593.4,792.8L621.7,792.8L621.7,755.5Z","cx":606.7,"cy":774.1,"w":29.0,"h":36.2,"note":null,"tags":["corner","park"]},{"no":"26.02","kind":"plot","d":"M628.9,755.5L628.9,792.8L656.8,792.8L659.0,790.7L659.0,755.5Z","cx":643.9,"cy":774.1,"w":29.0,"h":36.2,"note":null,"tags":["corner","park"]},{"no":"26.01","kind":"plot","d":"M692.0,755.5L692.0,790.7L694.2,792.8L722.1,792.8L722.1,755.5Z","cx":707.1,"cy":774.1,"w":29.0,"h":36.2,"note":null,"tags":["corner"]},{"no":"P.01","kind":"commercial","d":"M665.5,823.3L665.5,859.6L722.1,859.6L722.1,820.8L668.1,820.8Z","cx":693.9,"cy":840.2,"w":55.5,"h":37.7,"note":null,"tags":["corner","park"]},{"no":"P.03","kind":"commercial","d":"M665.5,861.7L665.5,897.6L668.1,900.2L726.8,900.2L726.8,861.7Z","cx":696.2,"cy":880.9,"w":60.2,"h":37.3,"note":null,"tags":["corner","park"]},{"no":"21.17","kind":"plot","d":"M128.7,872.6L128.7,901.6L178.7,901.6L178.7,872.6Z","cx":153.7,"cy":887.1,"w":48.9,"h":27.9,"note":null,"tags":["corner","main"]},{"no":"31.02","kind":"plot","d":"M186.0,872.6L186.0,901.6L236.0,901.6L236.0,872.6Z","cx":211.0,"cy":887.1,"w":48.9,"h":27.9,"note":null,"tags":["corner","park"]},{"no":"21.20","kind":"plot","d":"M28.3,879.5L28.3,904.9L75.0,904.9L75.0,879.5Z","cx":51.6,"cy":892.2,"w":45.7,"h":24.3,"note":null,"tags":["corner","main"]},{"no":"21.18","kind":"plot","d":"M28.3,907.0L28.3,933.1L75.0,933.1L75.0,907.0Z","cx":51.6,"cy":920.1,"w":45.7,"h":25.0,"note":null,"tags":["main"]},{"no":"21.15","kind":"plot","d":"M128.7,903.8L128.7,932.4L178.7,932.4L178.7,903.8Z","cx":153.7,"cy":918.1,"w":48.9,"h":27.6,"note":null,"tags":["main"]},{"no":"31.04","kind":"plot","d":"M186.0,903.8L186.0,932.4L236.0,932.4L236.0,903.8Z","cx":211.0,"cy":918.1,"w":48.9,"h":27.6,"note":null,"tags":["park"]},{"no":"27.01","kind":"plot","d":"M696.4,902.3L696.4,937.8L726.8,937.8L726.8,902.3Z","cx":711.6,"cy":920.1,"w":29.4,"h":34.4,"note":null,"tags":["corner"]},{"no":"31.01","kind":"plot","d":"M269.3,926.6L269.3,960.7L307.8,960.7L307.8,924.4L271.5,924.4Z","cx":288.6,"cy":942.6,"w":37.3,"h":35.2,"note":null,"tags":["corner","park"]},{"no":"30.02","kind":"plot","d":"M315.0,924.4L315.0,960.7L353.8,960.7L353.8,926.6L351.6,924.4Z","cx":334.4,"cy":942.6,"w":37.7,"h":35.2,"note":null,"tags":["corner","park"]},{"no":"30.01","kind":"plot","d":"M386.4,927.0L386.4,952.7L420.8,952.7L420.8,924.4L389.0,924.4Z","cx":403.7,"cy":938.6,"w":33.4,"h":27.2,"note":null,"tags":["corner","park"]},{"no":"29.02","kind":"plot","d":"M427.7,924.4L427.7,952.7L462.2,952.7L462.2,926.6L460.0,924.4Z","cx":444.9,"cy":938.6,"w":33.4,"h":27.2,"note":null,"tags":["corner","park"]},{"no":"29.01","kind":"plot","d":"M497.3,924.4L495.2,926.6L495.2,956.7L525.2,956.7L525.2,924.4Z","cx":510.2,"cy":940.6,"w":29.0,"h":31.2,"note":null,"tags":["corner","park"]},{"no":"28.02","kind":"plot","d":"M532.5,924.4L532.5,956.7L562.9,956.7L562.9,926.6L560.8,924.4Z","cx":547.7,"cy":940.6,"w":29.4,"h":31.2,"note":null,"tags":["corner","park"]},{"no":"28.01","kind":"plot","d":"M598.1,924.4L595.6,927.0L595.6,956.7L625.7,956.7L625.7,924.4Z","cx":610.7,"cy":940.6,"w":29.0,"h":31.2,"note":null,"tags":["corner","park"]},{"no":"27.02","kind":"plot","d":"M633.3,924.4L633.3,956.7L663.4,956.7L663.4,926.6L661.2,924.4Z","cx":648.3,"cy":940.6,"w":29.0,"h":31.2,"note":null,"tags":["corner","park"]},{"no":"21.16","kind":"plot","d":"M28.3,935.3L28.3,961.4L73.9,961.4L75.0,953.8L75.0,935.3Z","cx":51.5,"cy":948.3,"w":45.7,"h":25.0,"note":null,"tags":["main"]},{"no":"21.13","kind":"plot","d":"M128.7,934.6L128.7,963.6L178.7,963.6L178.7,934.6Z","cx":153.7,"cy":949.1,"w":48.9,"h":27.9,"note":null,"tags":["main"]},{"no":"31.06","kind":"plot","d":"M186.0,934.6L186.0,963.6L236.0,963.6L236.0,934.6Z","cx":211.0,"cy":949.1,"w":48.9,"h":27.9,"note":null,"tags":["park"]},{"no":"27.03","kind":"plot","d":"M696.4,940.0L696.4,957.1L726.8,957.1L726.8,940.0Z","cx":711.6,"cy":948.5,"w":29.4,"h":16.0,"note":null,"tags":[]},{"no":"30.03","kind":"plot","d":"M386.4,954.9L386.4,974.5L420.8,974.5L420.8,954.9Z","cx":403.6,"cy":964.7,"w":33.4,"h":18.5,"note":null,"tags":[]},{"no":"29.04","kind":"plot","d":"M427.7,954.9L427.7,974.5L462.2,974.5L462.2,954.9Z","cx":445.0,"cy":964.7,"w":33.4,"h":18.5,"note":null,"tags":[]},{"no":"29.03","kind":"plot","d":"M495.2,958.9L495.2,976.3L525.2,976.3L525.2,958.9Z","cx":510.2,"cy":967.6,"w":29.0,"h":16.3,"note":null,"tags":[]},{"no":"28.04","kind":"plot","d":"M532.5,958.9L532.5,976.3L562.9,976.3L562.9,958.9Z","cx":547.7,"cy":967.6,"w":29.4,"h":16.3,"note":null,"tags":[]},{"no":"28.03","kind":"plot","d":"M595.6,958.9L595.6,976.3L625.7,976.3L625.7,958.9Z","cx":610.6,"cy":967.6,"w":29.0,"h":16.3,"note":null,"tags":[]},{"no":"27.04","kind":"plot","d":"M633.3,958.9L633.3,976.3L663.4,976.3L663.4,958.9Z","cx":648.3,"cy":967.6,"w":29.0,"h":16.3,"note":null,"tags":[]},{"no":"27.05","kind":"plot","d":"M696.4,959.2L696.4,976.3L726.8,976.3L726.8,959.2Z","cx":711.6,"cy":967.8,"w":29.4,"h":16.0,"note":null,"tags":[]},{"no":"31.03","kind":"plot","d":"M269.3,962.9L269.3,984.2L307.8,984.2L307.8,962.9Z","cx":288.5,"cy":973.6,"w":37.3,"h":20.3,"note":null,"tags":[]},{"no":"30.04","kind":"plot","d":"M315.0,962.9L315.0,984.2L353.8,984.2L353.8,962.9Z","cx":334.4,"cy":973.6,"w":37.7,"h":20.3,"note":null,"tags":[]},{"no":"21.11","kind":"plot","d":"M129.0,965.8L133.4,994.4L178.7,994.4L178.7,965.8Z","cx":155.0,"cy":979.9,"w":48.6,"h":27.6,"note":null,"tags":["main"]},{"no":"31.08","kind":"plot","d":"M186.0,965.8L186.0,994.4L236.0,994.4L236.0,965.8Z","cx":211.0,"cy":980.1,"w":48.9,"h":27.6,"note":null,"tags":[]},{"no":"21.14","kind":"plot","d":"M28.3,963.6L28.3,1003.1L67.8,1003.1L73.2,963.6Z","cx":49.4,"cy":982.9,"w":43.9,"h":38.4,"note":null,"tags":["corner","main"]},{"no":"30.05","kind":"plot","d":"M386.4,976.6L386.4,996.6L420.8,996.6L420.8,976.6Z","cx":403.6,"cy":986.6,"w":33.4,"h":18.8,"note":null,"tags":[]},{"no":"29.06","kind":"plot","d":"M427.7,976.6L427.7,996.6L462.2,996.6L462.2,976.6Z","cx":445.0,"cy":986.6,"w":33.4,"h":18.8,"note":null,"tags":[]},{"no":"29.05","kind":"plot","d":"M495.2,978.4L495.2,995.5L525.2,995.5L525.2,978.4Z","cx":510.2,"cy":987.0,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"28.06","kind":"plot","d":"M532.5,978.4L532.5,995.5L562.9,995.5L562.9,978.4Z","cx":547.7,"cy":987.0,"w":29.4,"h":16.0,"note":null,"tags":[]},{"no":"28.05","kind":"plot","d":"M595.6,978.4L595.6,995.5L625.7,995.5L625.7,978.4Z","cx":610.6,"cy":987.0,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"27.06","kind":"plot","d":"M633.3,978.4L633.3,995.5L663.4,995.5L663.4,978.4Z","cx":648.3,"cy":987.0,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"27.07","kind":"plot","d":"M696.4,978.4L696.4,995.5L726.8,995.5L726.8,978.4Z","cx":711.6,"cy":987.0,"w":29.4,"h":16.0,"note":null,"tags":[]},{"no":"31.05","kind":"plot","d":"M269.3,986.4L269.3,1007.8L307.8,1007.8L307.8,986.4Z","cx":288.5,"cy":997.1,"w":37.3,"h":20.3,"note":null,"tags":[]},{"no":"30.06","kind":"plot","d":"M315.0,986.4L315.0,1007.8L353.8,1007.8L353.8,986.4Z","cx":334.4,"cy":997.1,"w":37.7,"h":20.3,"note":null,"tags":[]},{"no":"30.07","kind":"plot","d":"M386.4,998.8L386.4,1018.3L420.8,1018.3L420.8,998.8Z","cx":403.6,"cy":1008.5,"w":33.4,"h":18.5,"note":null,"tags":[]},{"no":"29.08","kind":"plot","d":"M427.7,998.8L427.7,1018.3L462.2,1018.3L462.2,998.8Z","cx":445.0,"cy":1008.5,"w":33.4,"h":18.5,"note":null,"tags":[]},{"no":"29.07","kind":"plot","d":"M495.2,997.7L495.2,1014.7L525.2,1014.7L525.2,997.7Z","cx":510.2,"cy":1006.2,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"28.08","kind":"plot","d":"M532.5,997.7L532.5,1014.7L562.9,1014.7L562.9,997.7Z","cx":547.7,"cy":1006.2,"w":29.4,"h":16.0,"note":null,"tags":[]},{"no":"28.07","kind":"plot","d":"M595.6,997.7L595.6,1014.7L625.7,1014.7L625.7,997.7Z","cx":610.6,"cy":1006.2,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"27.08","kind":"plot","d":"M633.3,997.7L633.3,1014.7L663.4,1014.7L663.4,997.7Z","cx":648.3,"cy":1006.2,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"27.09","kind":"plot","d":"M696.4,997.7L696.4,1015.1L726.8,1015.1L726.8,997.7Z","cx":711.6,"cy":1006.4,"w":29.4,"h":16.3,"note":null,"tags":[]},{"no":"21.09","kind":"plot","d":"M134.1,996.6L136.3,1011.4L136.3,1025.2L178.7,1025.2L178.7,996.6Z","cx":157.2,"cy":1010.8,"w":43.5,"h":27.6,"note":null,"tags":["main"]},{"no":"31.10","kind":"plot","d":"M186.0,996.6L186.0,1025.2L236.0,1025.2L236.0,996.6Z","cx":211.0,"cy":1010.9,"w":48.9,"h":27.6,"note":null,"tags":[]},{"no":"31.07","kind":"plot","d":"M269.3,1010.0L269.3,1031.4L307.8,1031.4L307.8,1010.0Z","cx":288.5,"cy":1020.7,"w":37.3,"h":20.3,"note":null,"tags":[]},{"no":"30.08","kind":"plot","d":"M315.0,1010.0L315.0,1031.4L353.8,1031.4L353.8,1010.0Z","cx":334.4,"cy":1020.7,"w":37.7,"h":20.3,"note":null,"tags":[]},{"no":"29.09","kind":"plot","d":"M495.2,1016.9L495.2,1033.9L525.2,1033.9L525.2,1016.9Z","cx":510.2,"cy":1025.4,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"28.10","kind":"plot","d":"M532.5,1016.9L532.5,1033.9L562.9,1033.9L562.9,1016.9Z","cx":547.7,"cy":1025.4,"w":29.4,"h":16.0,"note":null,"tags":[]},{"no":"28.09","kind":"plot","d":"M595.6,1016.9L595.6,1033.9L625.7,1033.9L625.7,1016.9Z","cx":610.6,"cy":1025.4,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"27.10","kind":"plot","d":"M633.3,1016.9L633.3,1033.9L663.4,1033.9L663.4,1016.9Z","cx":648.3,"cy":1025.4,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"27.11","kind":"plot","d":"M696.4,1017.2L696.4,1033.9L726.8,1033.9L726.8,1017.2Z","cx":711.6,"cy":1025.6,"w":29.4,"h":15.6,"note":null,"tags":[]},{"no":"30.09","kind":"plot","d":"M386.4,1020.5L386.4,1040.4L420.8,1040.4L420.8,1020.5Z","cx":403.6,"cy":1030.5,"w":33.4,"h":18.8,"note":null,"tags":[]},{"no":"29.10","kind":"plot","d":"M427.7,1020.5L427.7,1040.4L462.2,1040.4L462.2,1020.5Z","cx":445.0,"cy":1030.5,"w":33.4,"h":18.8,"note":null,"tags":[]},{"no":"21.07","kind":"plot","d":"M136.3,1027.4L136.3,1056.4L178.7,1056.4L178.7,1027.4Z","cx":157.5,"cy":1041.9,"w":41.3,"h":27.9,"note":null,"tags":["main"]},{"no":"31.12","kind":"plot","d":"M186.0,1027.4L186.0,1056.4L236.0,1056.4L236.0,1027.4Z","cx":211.0,"cy":1041.9,"w":48.9,"h":27.9,"note":null,"tags":[]},{"no":"31.09","kind":"plot","d":"M269.3,1033.6L269.3,1054.9L307.8,1054.9L307.8,1033.6Z","cx":288.5,"cy":1044.2,"w":37.3,"h":20.3,"note":null,"tags":[]},{"no":"30.10","kind":"plot","d":"M315.0,1033.6L315.0,1054.9L353.8,1054.9L353.8,1033.6Z","cx":334.4,"cy":1044.2,"w":37.7,"h":20.3,"note":null,"tags":[]},{"no":"29.11","kind":"plot","d":"M495.2,1036.1L495.2,1053.1L525.2,1053.1L525.2,1036.1Z","cx":510.2,"cy":1044.6,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"28.12","kind":"plot","d":"M532.5,1036.1L532.5,1053.1L562.9,1053.1L562.9,1036.1Z","cx":547.7,"cy":1044.6,"w":29.4,"h":16.0,"note":null,"tags":[]},{"no":"28.11","kind":"plot","d":"M595.6,1036.1L595.6,1053.1L625.7,1053.1L625.7,1036.1Z","cx":610.6,"cy":1044.6,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"27.12","kind":"plot","d":"M633.3,1036.1L633.3,1053.1L663.4,1053.1L663.4,1036.1Z","cx":648.3,"cy":1044.6,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"27.13","kind":"plot","d":"M696.4,1036.1L696.4,1053.1L726.8,1053.1L726.8,1036.1Z","cx":711.6,"cy":1044.6,"w":29.4,"h":16.0,"note":null,"tags":[]},{"no":"30.11","kind":"plot","d":"M386.4,1042.6L386.4,1061.8L420.8,1061.8L420.8,1042.6Z","cx":403.6,"cy":1052.2,"w":33.4,"h":18.1,"note":null,"tags":[]},{"no":"29.12","kind":"plot","d":"M427.7,1042.6L427.7,1061.8L462.2,1061.8L462.2,1042.6Z","cx":445.0,"cy":1052.2,"w":33.4,"h":18.1,"note":null,"tags":[]},{"no":"29.13","kind":"plot","d":"M495.2,1055.3L495.2,1072.3L525.2,1072.3L525.2,1055.3Z","cx":510.2,"cy":1063.8,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"28.14","kind":"plot","d":"M532.5,1055.3L532.5,1072.3L562.9,1072.3L562.9,1055.3Z","cx":547.7,"cy":1063.8,"w":29.4,"h":16.0,"note":null,"tags":[]},{"no":"28.13","kind":"plot","d":"M595.6,1055.3L595.6,1072.3L625.7,1072.3L625.7,1055.3Z","cx":610.6,"cy":1063.8,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"27.14","kind":"plot","d":"M633.3,1055.3L633.3,1072.3L663.4,1072.3L663.4,1055.3Z","cx":648.3,"cy":1063.8,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"27.15","kind":"plot","d":"M696.4,1055.3L696.4,1072.7L726.8,1072.7L726.8,1055.3Z","cx":711.6,"cy":1064.0,"w":29.4,"h":16.3,"note":null,"tags":[]},{"no":"31.11","kind":"plot","d":"M269.3,1057.1L269.3,1078.5L307.8,1078.5L307.8,1057.1Z","cx":288.5,"cy":1067.8,"w":37.3,"h":20.3,"note":null,"tags":[]},{"no":"30.12","kind":"plot","d":"M315.0,1057.1L315.0,1078.5L353.8,1078.5L353.8,1057.1Z","cx":334.4,"cy":1067.8,"w":37.7,"h":20.3,"note":null,"tags":[]},{"no":"21.05","kind":"plot","d":"M136.3,1058.6L136.3,1087.2L178.7,1087.2L178.7,1058.6Z","cx":157.5,"cy":1072.9,"w":41.3,"h":27.6,"note":null,"tags":["main"]},{"no":"31.14","kind":"plot","d":"M186.0,1058.6L186.0,1087.2L236.0,1087.2L236.0,1058.6Z","cx":211.0,"cy":1072.9,"w":48.9,"h":27.6,"note":null,"tags":[]},{"no":"30.13","kind":"plot","d":"M386.4,1064.0L386.4,1083.9L420.8,1083.9L420.8,1064.0Z","cx":403.6,"cy":1074.0,"w":33.4,"h":18.8,"note":null,"tags":[]},{"no":"29.14","kind":"plot","d":"M427.7,1064.0L427.7,1083.9L462.2,1083.9L462.2,1064.0Z","cx":445.0,"cy":1074.0,"w":33.4,"h":18.8,"note":null,"tags":[]},{"no":"29.15","kind":"plot","d":"M495.2,1074.5L495.2,1091.9L525.2,1091.9L525.2,1074.5Z","cx":510.2,"cy":1083.2,"w":29.0,"h":16.3,"note":null,"tags":[]},{"no":"28.16","kind":"plot","d":"M532.5,1074.5L532.5,1091.9L562.9,1091.9L562.9,1074.5Z","cx":547.7,"cy":1083.2,"w":29.4,"h":16.3,"note":null,"tags":[]},{"no":"28.15","kind":"plot","d":"M595.6,1074.5L595.6,1091.9L625.7,1091.9L625.7,1074.5Z","cx":610.6,"cy":1083.2,"w":29.0,"h":16.3,"note":null,"tags":[]},{"no":"27.16","kind":"plot","d":"M633.3,1074.5L633.3,1091.9L663.4,1091.9L663.4,1074.5Z","cx":648.3,"cy":1083.2,"w":29.0,"h":16.3,"note":null,"tags":[]},{"no":"27.17","kind":"plot","d":"M696.4,1074.9L696.4,1091.9L726.8,1091.9L726.8,1074.9Z","cx":711.6,"cy":1083.4,"w":29.4,"h":16.0,"note":null,"tags":[]},{"no":"31.13","kind":"plot","d":"M269.3,1080.7L269.3,1102.4L307.8,1102.4L307.8,1080.7Z","cx":288.5,"cy":1091.6,"w":37.3,"h":20.7,"note":null,"tags":[]},{"no":"30.14","kind":"plot","d":"M315.0,1080.7L315.0,1102.4L353.8,1102.4L353.8,1080.7Z","cx":334.4,"cy":1091.6,"w":37.7,"h":20.7,"note":null,"tags":[]},{"no":"30.15","kind":"plot","d":"M386.4,1086.1L386.4,1105.7L420.8,1105.7L420.8,1086.1Z","cx":403.6,"cy":1095.9,"w":33.4,"h":18.5,"note":null,"tags":[]},{"no":"29.16","kind":"plot","d":"M427.7,1086.1L427.7,1105.7L462.2,1105.7L462.2,1086.1Z","cx":445.0,"cy":1095.9,"w":33.4,"h":18.5,"note":null,"tags":[]},{"no":"21.03","kind":"plot","d":"M136.3,1089.4L136.3,1118.4L178.7,1118.4L178.7,1089.4Z","cx":157.5,"cy":1103.9,"w":41.3,"h":27.9,"note":null,"tags":["main"]},{"no":"31.16","kind":"plot","d":"M186.0,1089.4L186.0,1118.4L236.0,1118.4L236.0,1089.4Z","cx":211.0,"cy":1103.9,"w":48.9,"h":27.9,"note":null,"tags":[]},{"no":"29.17","kind":"plot","d":"M495.2,1094.1L495.2,1111.1L525.2,1111.1L525.2,1094.1Z","cx":510.2,"cy":1102.6,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"28.18","kind":"plot","d":"M532.5,1094.1L532.5,1111.1L562.9,1111.1L562.9,1094.1Z","cx":547.7,"cy":1102.6,"w":29.4,"h":16.0,"note":null,"tags":[]},{"no":"28.17","kind":"plot","d":"M595.6,1094.1L595.6,1111.1L625.7,1111.1L625.7,1094.1Z","cx":610.6,"cy":1102.6,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"27.18","kind":"plot","d":"M633.3,1094.1L633.3,1111.1L663.4,1111.1L663.4,1094.1Z","cx":648.3,"cy":1102.6,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"27.19","kind":"plot","d":"M696.4,1094.1L696.4,1111.1L726.8,1111.1L726.8,1094.1Z","cx":711.6,"cy":1102.6,"w":29.4,"h":16.0,"note":null,"tags":[]},{"no":"31.15","kind":"plot","d":"M269.3,1104.6L269.3,1125.6L307.8,1125.6L307.8,1104.6Z","cx":288.5,"cy":1115.1,"w":37.3,"h":19.9,"note":null,"tags":[]},{"no":"30.16","kind":"plot","d":"M315.0,1104.6L315.0,1125.6L353.8,1125.6L353.8,1104.6Z","cx":334.4,"cy":1115.1,"w":37.7,"h":19.9,"note":null,"tags":[]},{"no":"30.17","kind":"plot","d":"M386.4,1107.9L386.4,1127.8L420.8,1127.8L420.8,1107.9Z","cx":403.6,"cy":1117.8,"w":33.4,"h":18.8,"note":null,"tags":[]},{"no":"29.18","kind":"plot","d":"M427.7,1107.9L427.7,1127.8L462.2,1127.8L462.2,1107.9Z","cx":445.0,"cy":1117.8,"w":33.4,"h":18.8,"note":null,"tags":[]},{"no":"29.19","kind":"plot","d":"M495.2,1113.3L495.2,1130.0L525.2,1130.0L525.2,1113.3Z","cx":510.2,"cy":1121.6,"w":29.0,"h":15.6,"note":null,"tags":[]},{"no":"28.20","kind":"plot","d":"M532.5,1113.3L532.5,1130.0L562.9,1130.0L562.9,1113.3Z","cx":547.7,"cy":1121.6,"w":29.4,"h":15.6,"note":null,"tags":[]},{"no":"28.19","kind":"plot","d":"M595.6,1113.3L595.6,1130.3L625.7,1130.3L625.7,1113.3Z","cx":610.6,"cy":1121.8,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"27.20","kind":"plot","d":"M633.3,1113.3L633.3,1130.3L663.4,1130.3L663.4,1113.3Z","cx":648.3,"cy":1121.8,"w":29.0,"h":16.0,"note":null,"tags":[]},{"no":"27.21","kind":"plot","d":"M696.4,1113.3L696.4,1130.3L726.8,1130.3L726.8,1113.3Z","cx":711.6,"cy":1121.8,"w":29.4,"h":16.0,"note":null,"tags":[]},{"no":"21.01","kind":"plot","d":"M136.3,1120.6L136.3,1149.2L178.7,1149.2L178.7,1120.6Z","cx":157.5,"cy":1134.9,"w":41.3,"h":27.6,"note":null,"tags":["corner","main"]},{"no":"31.18","kind":"plot","d":"M186.0,1120.6L186.0,1149.2L236.0,1149.2L236.0,1120.6Z","cx":211.0,"cy":1134.9,"w":48.9,"h":27.6,"note":null,"tags":["corner"]},{"no":"31.17","kind":"plot","d":"M269.3,1127.8L269.3,1149.2L307.8,1149.2L307.8,1127.8Z","cx":288.5,"cy":1138.5,"w":37.3,"h":20.3,"note":null,"tags":["corner"]},{"no":"30.18","kind":"plot","d":"M315.0,1127.8L315.0,1149.2L353.8,1149.2L353.8,1127.8Z","cx":334.4,"cy":1138.5,"w":37.7,"h":20.3,"note":null,"tags":["corner"]},{"no":"30.19","kind":"plot","d":"M386.4,1130.0L386.4,1149.6L420.8,1149.6L420.8,1130.0Z","cx":403.6,"cy":1139.8,"w":33.4,"h":18.5,"note":null,"tags":["corner"]},{"no":"29.20","kind":"plot","d":"M427.7,1130.0L427.7,1149.6L462.2,1149.6L462.2,1130.0Z","cx":445.0,"cy":1139.8,"w":33.4,"h":18.5,"note":null,"tags":["corner"]},{"no":"29.21","kind":"plot","d":"M495.2,1132.1L495.2,1149.6L525.2,1149.6L525.2,1132.1Z","cx":510.2,"cy":1140.8,"w":29.0,"h":16.3,"note":null,"tags":["corner"]},{"no":"28.22","kind":"plot","d":"M532.5,1132.1L532.5,1149.6L562.9,1149.6L562.9,1132.1Z","cx":547.7,"cy":1140.8,"w":29.4,"h":16.3,"note":null,"tags":["corner"]},{"no":"28.21","kind":"plot","d":"M595.6,1132.5L595.6,1149.6L625.7,1149.6L625.7,1132.5Z","cx":610.6,"cy":1141.0,"w":29.0,"h":16.0,"note":null,"tags":["corner"]},{"no":"27.22","kind":"plot","d":"M633.3,1132.5L633.3,1149.6L663.4,1149.6L663.4,1132.5Z","cx":648.3,"cy":1141.0,"w":29.0,"h":16.0,"note":null,"tags":["corner"]},{"no":"27.23","kind":"plot","d":"M696.4,1132.5L696.4,1149.6L726.8,1149.6L726.8,1132.5Z","cx":711.6,"cy":1141.0,"w":29.4,"h":16.0,"note":null,"tags":["corner"]},{"no":"PARK","kind":"park","d":"M264.2,826.2L264.2,891.1L269.7,896.5L632.2,896.5L637.6,891.1L637.6,826.2L632.2,820.8L269.7,820.8Z","cx":450.9,"cy":858.6,"w":372.3,"h":74.7,"note":"Park / ground","tags":[]},{"no":"?","kind":"unknown","d":"M28.3,344.4L28.3,433.2L63.8,433.2L63.8,431.8L54.4,426.0L48.6,419.1L42.4,408.2L40.6,400.3L40.2,390.1L42.8,377.8L50.7,364.7L56.2,360.0L56.2,344.4Z","cx":39.1,"cy":387.1,"w":34.4,"h":87.7,"note":"No number on the map – piece next to the first roundabout (below 21.46)","tags":[]},{"no":"?","kind":"unknown","d":"M28.3,736.7L28.3,805.9L51.8,805.9L52.9,794.7L59.1,780.5L72.5,766.0L74.3,762.8L75.0,736.7Z","cx":47.9,"cy":766.3,"w":45.7,"h":68.1,"note":"No number on the map – piece between 21.22 and 21.20 (roundabout corner)","tags":[]},{"no":"?","kind":"unknown","d":"M28.3,808.1L28.3,877.3L75.0,877.3L74.3,851.2L72.5,847.6L64.2,840.0L59.1,833.4L52.9,818.9L51.8,808.1Z","cx":47.9,"cy":847.6,"w":45.7,"h":68.1,"note":"No number on the map – piece between 21.22 and 21.20 (roundabout corner)","tags":[]},{"no":"?","kind":"unknown","d":"M28.3,1005.3L28.3,1031.0L64.9,1031.0L64.9,1021.2L67.0,1005.3Z","cx":46.9,"cy":1018.0,"w":37.7,"h":24.6,"note":"No number on the map – piece below 21.14","tags":[]},{"no":"?","kind":"unknown","d":"M28.3,1033.2L28.3,1059.3L64.9,1059.3L64.9,1033.2Z","cx":46.6,"cy":1046.2,"w":35.5,"h":25.0,"note":"No number on the map – piece below 21.14","tags":[]}]} };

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
  var INVESTORS = 'Mian Asim Bashir, Fahim Rafiq';
  function can(u, k) { return Auth.allowed(u, k); }

  /** Investor partners: their plots can be sold by the office. "Mian Asim Bashir(Fahad Aziz)" = sold to Fahad through Mian Asim. */
  function invKey(s) { return str(s).toLowerCase().replace(/^\s*(mian|mr\.?|ch\.?|haji)\s+/, '').replace(/[^a-z]/g, ''); }
  function investorOf(name, list) {
    var n = str(name), i = n.indexOf('('), base = invKey(i < 0 ? n : n.slice(0, i));
    var hit = list.filter(function (x) { return x.key && x.key === base; })[0];
    if (!hit) return null;
    var buyer = i < 0 ? '' : n.slice(i + 1).replace(/\)\s*$/, '').trim();
    return { by: hit.name, buyer: buyer, stock: !buyer };
  }

  function invListNow() { return str(setting('map_investors', INVESTORS)).split(/[,\n;]+/).map(function (x) { return { name: x.trim(), key: invKey(x) }; }).filter(function (x) { return x.key; }); }

  /**
   * Who holds each sold plot, for the dashboard "Total sold" box: { plot_id: { by: investor, stock: true } } for a plot
   * an investor still holds, { by, stock: false } for a plot sold through an investor; plots of ordinary customers are left out.
   */
  function holders(projectId) {
    var customers = {}; Db.all('Customers').forEach(function (c) { customers[c.id] = c; });
    var list = invListNow(), invCust = {}, out = {};
    Object.keys(customers).forEach(function (id) { var v = investorOf(customers[id].name, list); if (v && v.stock) invCust[id] = v.by; });
    var viaEv = {}; Db.all('PlotEvents').forEach(function (e) { if (e.event === 'transferred' && invCust[e.from_customer_id]) viaEv[e.plot_id] = e; });
    var resale = resaleMap();
    Db.where('Plots', 'project_id', String(projectId)).forEach(function (p) {
      if (!p.current_customer_id || p.sale_status === 'available' || p.sale_status === 'blocked') return;
      var c = customers[p.current_customer_id], v = c ? investorOf(c.name, list) : null, e = viaEv[p.id], rs = resale[p.id];
      if (!v && e && str(e.to_customer_id) === str(p.current_customer_id)) v = { by: invCust[e.from_customer_id], stock: false };
      if (!v && rs) v = { by: rs.by, stock: str(rs.c) === str(p.current_customer_id), resale: true };
      if (v) out[p.id] = { by: v.by, stock: !!v.stock, resale: !!v.resale };
    });
    return out;
  }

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
    var meta = null, shapes, bundle = typeof MapData !== 'undefined' ? MapData.forProject(projectId) : null;
    if (bundle) { meta = bundle; shapes = bundle.items.map(function (i) { return { plot_no: i.no, kind: i.kind, d: i.d, cx: i.cx, cy: i.cy, w: i.w, h: i.h, note: i.note || '', tags: i.tags || [] }; }); }
    else { try { meta = JSON.parse(setting('map_meta_' + projectId, '') || 'null'); } catch (e) {} shapes = Db.where('MapShapes', 'project_id', projectId); }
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
    var invList = invListNow();
    var invCust = {}; Object.keys(customers).forEach(function (id) { var v = investorOf(customers[id].name, invList); if (v && v.stock) invCust[id] = v.by; });
    var resale = resaleMap();
    var viaEv = {}; Db.all('PlotEvents').forEach(function (e) { if (e.event === 'transferred' && invCust[e.from_customer_id]) viaEv[e.plot_id] = e; });
    var rows = Views.plotRows(projectId), byNo = {};
    rows.forEach(function (r) {
      var k = cases[r.id], d = done[r.id];
      byNo[r.plot_no] = {
        id: r.id, s: r.sale_status, size: r.size_marla, street: r.street, facing: r.facing, sold_on: r.sold_on || '',
        pp: r.pay_pending, reg_m: r.reg_m, pend_m: r.pend_m, cons: r.construction_status,
        cust: person(customers[r.customer_id]),
        inv: (function () {
          var c = customers[r.customer_id], v = c ? investorOf(c.name, invList) : null, e = viaEv[r.id];
          if (!v && e && str(e.to_customer_id) === str(r.customer_id)) v = { by: invCust[e.from_customer_id], buyer: c ? c.name : '', stock: false };
          var rs = resale[r.id];
          if (!v && rs && r.customer_id && r.sale_status !== 'available' && r.sale_status !== 'blocked')
            v = str(rs.c) === str(r.customer_id) ? { by: rs.by, buyer: '', stock: true, resale: true } : { by: rs.by, buyer: c ? c.name : '', stock: false, resale: true };
          if (v && v.resale && !see.name) v.by = '•••';
          if (v && !see.name) v.buyer = v.buyer ? '•••' : '';
          return v;
        })(),
        file: k ? { id: k.id, ref: k.reference, status: k.status, demand_date: k.demand_date || '', buyer: person(customers[k.customer_id]),
          pending: see.amount && bool(k.payment_pending) ? num(k.pending_amount) : '', pp: bool(k.payment_pending) } : null,
        reg: d ? { ref: d.reference, no: d.registry_no || '', date: d.registry_date || '', buyer: person(customers[d.customer_id]) } : null,
      };
    });
    return {
      view: meta.view, base: meta.base, kerb: meta.kerb || '', green: meta.green || '', texts: meta.texts, not_on_map: meta.not_on_map, see: see, watermark: str(setting('map_watermark', 'Royal City')) === '-' ? '' : setting('map_watermark', 'Royal City'),
      shapes: shapes.map(function (s) { return { no: s.plot_no, kind: s.kind, d: s.d, cx: num(s.cx), cy: num(s.cy), w: num(s.w), h: num(s.h), note: s.note, tags: s.tags || [] }; }),
      plots: byNo, can_resale: can(u, 'sell'),
      north: num(setting('map_north', '135')), // compass: north's bearing on the drawing, clockwise from the top (RG2 PDF: N points bottom-right)
      ctx: typeof MapContext !== 'undefined' ? MapContext.forProject(projectId) : null,
    };
  }

  /** Sold plots the owner asked us to sell on their behalf: { plot_id: { c: owner customer id, by: owner name } } in setting map_resale. */
  function resaleMap() { try { return JSON.parse(setting('map_resale', '{}') || '{}') || {}; } catch (e) { return {}; } }
  function setResale(u, plotId, on) {
    Auth.need(u, 'sell');
    var p = Db.find('Plots', plotId); if (!p) fail('err.not_found');
    var m = resaleMap();
    if (on) {
      if (!p.current_customer_id || p.sale_status === 'available' || p.sale_status === 'blocked') fail('err.resale_unsold');
      var c = Db.find('Customers', p.current_customer_id);
      m[p.id] = { c: p.current_customer_id, by: c ? c.name : '' };
    } else delete m[p.id];
    Db.setSetting('map_resale', JSON.stringify(m));
    audit(u, on ? 'plot.resale_on' : 'plot.resale_off', 'Plots', p.id, { plot_no: p.plot_no });
    return true;
  }

  return { view: view, importSeed: importSeed, maskRows: maskRows, setResale: setResale, holders: holders, INVESTORS: INVESTORS };
})();

// ======================================================================== Notices.gs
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


// ======================================================================== DbView.gs
/**
 * Database page: every table the app keeps, where it is kept (this Google Sheet, one tab per table),
 * and a plain copy of the two old sheets the data first came from (sale sheet + house construction tracker).
 * Admin only: the tables hold phone numbers, CNICs and amounts.
 */
var DB_SOURCES = {
  sale: { tab: 'SRC_Sale_RG2_Plot_Details', sheet_id: '14bzfiia5Ir3ySOhKCURzsrDCFPu9rdWi-xDHOCNhxfQ', sheet_tab: 'Master-Data(R2)', head_rows: 2 },
  house: { tab: 'SRC_House_Construction_Tracker', sheet_id: '1Qtb4lAEAg9Mqfy4ZNunW3LdQ4OvNL11Yh7z-DJbds34', sheet_tab: 'House_Constrcution_Tracker', head_rows: 2 },
};
/** Table groups shown on the page, in this order. A table not listed here goes under "other". */
var DB_GROUPS = [
  ['sale', ['Plots', 'Customers', 'Ownerships', 'PlotEvents', 'Streets', 'Projects', 'MapShapes']],
  ['house', ['ConstructionDiscounts', 'Notices', 'Reconcile']],
  ['registry', ['RegistryCases', 'CaseIntiqals', 'Approvals', 'InboundEmails', 'Expenses', 'ExpenseLines', 'Rates']],
  ['land', ['LandPurchases', 'Intiqals', 'Parcels', 'TmaTransfers']],
  ['system', ['Users', 'Settings', 'Notifications', 'Audit']],
];
/** Never shown: password and e-mail link secrets. */
var DB_SECRET = { Users: ['salt', 'password_hash'], Approvals: ['approve_token_hash', 'reject_token_hash'] };
var DB_MAX_ROWS = 3000;     // a long table (Audit) shows its newest rows only
var DB_MAX_CELL = 500;      // long cells (letterhead image, letter templates) are cut on screen

var DbView = (function () {
  function tabInfo(ss, name) {
    var sh = ss.getSheetByName(name);
    if (!sh) return { name: name, exists: false, rows: 0, cols: 0, gid: '' };
    return { name: name, exists: true, rows: Math.max(0, sh.getLastRow() - 1), cols: sh.getLastColumn(), gid: sh.getSheetId() };
  }

  function tables(u) {
    Auth.require(u, 'admin');
    var ss = SpreadsheetApp.getActive(), listed = {}, groups = [];
    DB_GROUPS.forEach(function (g) {
      var names = g[1].filter(function (n) { return SCHEMA[n]; });
      names.forEach(function (n) { listed[n] = true; });
      groups.push({ key: g[0], tables: names.map(function (n) { var i = tabInfo(ss, n); i.columns = SCHEMA[n].length; return i; }) });
    });
    var other = Object.keys(SCHEMA).filter(function (n) { return !listed[n]; });
    if (other.length) groups.push({ key: 'other', tables: other.map(function (n) { var i = tabInfo(ss, n); i.columns = SCHEMA[n].length; return i; }) });
    var sources = Object.keys(DB_SOURCES).map(function (k) {
      var s = DB_SOURCES[k], i = tabInfo(ss, s.tab);
      i.key = k; i.from_tab = s.sheet_tab; i.from_url = 'https://docs.google.com/spreadsheets/d/' + s.sheet_id + '/edit';
      i.copied_at = setting('src_' + k + '_at', ''); i.copied_by = setting('src_' + k + '_by', ''); i.columns = i.cols;
      return i;
    });
    return { sheet: { name: ss.getName(), url: ss.getUrl() }, groups: groups, sources: sources };
  }

  function cut(v) { v = v === null || v === undefined ? '' : String(v); return v.length > DB_MAX_CELL ? v.slice(0, DB_MAX_CELL) + ' …[' + v.length + ']' : v; }

  /** One table's rows: {head, rows, total, shown}. Source copies are read as they are. */
  function rows(u, p) {
    Auth.require(u, 'admin');
    var name = String(p.table || ''), src = null;
    Object.keys(DB_SOURCES).forEach(function (k) { if (DB_SOURCES[k].tab === name) src = DB_SOURCES[k]; });
    if (src) {
      var sh = SpreadsheetApp.getActive().getSheetByName(name);
      if (!sh || sh.getLastRow() < 1) return { table: name, head: [], rows: [], total: 0, shown: 0 };
      var v = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getDisplayValues();
      var body = v.slice(1).map(function (r) { return r.map(cut); });
      return { table: name, head: v[0], rows: body, total: body.length, shown: body.length };
    }
    if (!SCHEMA[name]) fail('err.not_found', { table: name, id: '' });
    var hide = DB_SECRET[name] || [], cols = SCHEMA[name].filter(function (c) { return hide.indexOf(c) < 0; });
    var all = Db.all(name), list = all.length > DB_MAX_ROWS ? all.slice(all.length - DB_MAX_ROWS) : all;
    return { table: name, head: cols, rows: list.map(function (r) { return cols.map(function (c) { return cut(r[c]); }); }), total: all.length, shown: list.length };
  }

  /**
   * Header rows of the old sheets are two lines (a group like "1st Stage Start House Construction" over
   * the column name). They become one heading: "1st Stage … › 1stStageDeadline".
   */
  function heading(values, n) {
    if (n < 2) return values[0].map(String);
    var top = values[0], name = values[n - 1], group = '';
    return name.map(function (c, i) {
      if (String(top[i]).trim()) group = String(top[i]).trim();
      c = String(c).trim();
      return group && c ? group + ' › ' + c : (c || group || ('Col ' + (i + 1)));
    });
  }

  /** Write a plain copy of an old sheet (header rows + data) into its SRC_ tab, all as text. */
  function writeCopy(u, key, values) {
    var s = DB_SOURCES[key];
    if (!s) fail('err.not_found', { table: key, id: '' });
    if (!values || values.length <= s.head_rows) fail('err.db_src_empty');
    var head = heading(values, s.head_rows), width = head.length;
    var body = values.slice(s.head_rows).map(function (r) { var o = []; for (var i = 0; i < width; i++) o.push(r[i] === null || r[i] === undefined ? '' : String(r[i])); return o; });
    while (body.length && body[body.length - 1].join('').trim() === '') body.pop();   // drop empty rows at the end
    var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(s.tab) || ss.insertSheet(s.tab);
    sh.clear();
    var all = [head].concat(body);
    if (sh.getMaxColumns() < width) sh.insertColumnsAfter(sh.getMaxColumns(), width - sh.getMaxColumns());
    if (sh.getMaxRows() < all.length) sh.insertRowsAfter(sh.getMaxRows(), all.length - sh.getMaxRows());
    sh.getRange(1, 1, all.length, width).setNumberFormat('@').setValues(all);
    sh.getRange(1, 1, 1, width).setFontWeight('bold');
    sh.setFrozenRows(1);
    Db.setSetting('src_' + key + '_at', nowIso());
    Db.setSetting('src_' + key + '_by', u.name || u.email || '');
    audit(u, 'db.source_copied', s.tab, '', { key: key, rows: body.length, cols: width });
    return { key: key, tab: s.tab, rows: body.length, cols: width };
  }

  /** Copy straight from the old Google Sheet (works when the app's Google account can open it). */
  function refreshSource(u, p) {
    Auth.require(u, 'admin');
    var key = String(p.key || ''), s = DB_SOURCES[key];
    if (!s) fail('err.not_found', { table: key, id: '' });
    var sh;
    try { sh = SpreadsheetApp.openById(s.sheet_id).getSheetByName(s.sheet_tab); } catch (e) { sh = null; }
    if (!sh) fail('err.db_src_access', { sheet: s.sheet_tab });
    // the tracker tab has ~27,000 formatted rows; read only up to the last filled cell of column A
    var colA = sh.getRange(1, 1, sh.getLastRow(), 1).getDisplayValues(), last = 0;
    for (var i = 0; i < colA.length; i++) if (String(colA[i][0]).trim()) last = i + 1;
    if (last <= s.head_rows) fail('err.db_src_empty');
    return writeCopy(u, key, sh.getRange(1, 1, last, sh.getLastColumn()).getDisplayValues());
  }

  /** Copy sent from the browser (rows read from the old sheet elsewhere). */
  function saveSource(u, p) {
    Auth.require(u, 'admin');
    return writeCopy(u, String(p.key || ''), p.values);
  }

  return { tables: tables, rows: rows, refreshSource: refreshSource, saveSource: saveSource, heading: heading };
})();

API.dbTables = { fn: function (u) { return DbView.tables(u); } };
API.dbRows = { fn: function (u, p) { return DbView.rows(u, p); } };
API.dbRefreshSource = { write: true, fn: function (u, p) { return DbView.refreshSource(u, p); } };
API.dbSaveSource = { write: true, fn: function (u, p) { return DbView.saveSource(u, p); } };

