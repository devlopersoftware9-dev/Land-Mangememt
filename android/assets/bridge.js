// Runs first in every Google Apps Script frame. A WebView has no print, no blob
// downloads and no real tabs, so those calls are handed to the app (LMApp).
(function () {
  var app = window.LMApp;
  if (!app) return;

  function pageCopy(w) {
    var d = w.document.documentElement.cloneNode(true);
    d.querySelectorAll('script').forEach(function (s) { s.remove(); });
    // values typed on screen are not in the HTML
    var from = w.document.documentElement.querySelectorAll('input,select,textarea'), to = d.querySelectorAll('input,select,textarea');
    from.forEach(function (e, i) {
      if (e.tagName === 'SELECT') [].forEach.call(to[i].options, function (o, k) { o.toggleAttribute('selected', k === e.selectedIndex); });
      else if (e.tagName === 'TEXTAREA') to[i].textContent = e.value;
      else if (e.type === 'checkbox' || e.type === 'radio') to[i].toggleAttribute('checked', e.checked);
      else if (e.type !== 'password' && e.type !== 'file') to[i].setAttribute('value', e.value);
    });
    return '<!DOCTYPE html>' + d.outerHTML;
  }

  function saveUrl(w, url, name) {
    w.fetch(url).then(function (r) { return r.blob(); }).then(function (b) {
      var f = new w.FileReader();
      f.onload = function () { app.save(name, String(f.result).split(',')[1] || ''); };
      f.onerror = function () { app.saveFailed(); };
      f.readAsDataURL(b);
    }).catch(function () { app.saveFailed(); });
  }

  function patch(w) {
    try { if (w.__lmApp || !w.document) return; w.__lmApp = true; } catch (e) { return; } // another site's frame

    w.print = function () { if (w === w.top) app.printPopup(); else app.printHtml(pageCopy(w)); };

    var open = w.open;
    w.open = function () {
      var p = open.apply(w, arguments);
      if (p) try { p.print = function () { app.printPopup(); }; } catch (e) {}
      return p;
    };

    var A = w.HTMLAnchorElement.prototype, click = A.click;
    function isFile(a) { return a.hasAttribute('download') && /^(blob|data):/.test(a.href); }
    A.click = function () {
      if (isFile(this)) saveUrl(w, this.href, this.download); else click.call(this);
    };
    w.addEventListener('click', function (e) { // a real tap on such a link
      var a = e.target && e.target.closest && e.target.closest('a[download]');
      if (a && isFile(a)) { e.preventDefault(); saveUrl(w, a.href, a.download); }
    }, true);
  }

  function walk(w) {
    patch(w);
    for (var i = 0; i < w.frames.length; i++) try { if (w.frames[i].document) walk(w.frames[i]); } catch (e) {}
  }
  walk(window);
  // Apps Script writes our page into an inner frame a little later
  setInterval(function () { walk(window); }, 500);
})();
