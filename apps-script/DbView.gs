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

if (typeof module !== 'undefined') module.exports = { DbView: DbView, DB_SOURCES: DB_SOURCES, DB_GROUPS: DB_GROUPS };
