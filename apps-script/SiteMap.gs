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
