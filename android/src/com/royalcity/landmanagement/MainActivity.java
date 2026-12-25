package com.royalcity.landmanagement;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Message;
import android.os.SystemClock;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;

/**
 * Android shell for the Land Management web app. The web app has its own
 * e-mail + password login, so nothing about users is kept here.
 *
 * A WebView has no window.print(), no file downloads and no new tabs of its own.
 * assets/bridge.js sends those to this class.
 */
public class MainActivity extends Activity {
    private static final int REQ_FILE = 1, REQ_STORAGE = 2;
    private static final List<String> OUTSIDE = Arrays.asList("http", "https", "tel", "mailto", "sms", "smsto", "whatsapp", "geo");

    /** A window opened by the web app (letter to print, screen in a new tab). */
    private static class Popup { View box; WebView web; }

    private FrameLayout root;
    private WebView web;
    private View loading, offline;
    private final ArrayList<Popup> popups = new ArrayList<>();
    private WebView printing;
    private ValueCallback<Uri[]> filePick;
    private String pendName;
    private byte[] pendData;
    private String bridgeJs;
    private boolean failed;
    private long lastBack = -10000, lastPrint = -10000;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        bridgeJs = readAsset("bridge.js");
        root = new FrameLayout(this);
        setContentView(root);
        openMain();
    }

    private void openMain() {
        root.removeAllViews();
        popups.clear();
        web = newWeb();
        root.addView(web, fill());
        loading = loadingView();
        root.addView(loading, fill());
        offline = offlineView();
        offline.setVisibility(View.GONE);
        root.addView(offline, fill());
        web.loadUrl(getString(R.string.app_url));
    }

    // ------------------------------------------------------------- web view

    @SuppressLint("SetJavaScriptEnabled")
    private WebView newWeb() {
        final WebView w = new WebView(this);
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setSupportMultipleWindows(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(w, true); // the app itself runs in a Google frame
        w.addJavascriptInterface(new Bridge(w), "LMApp");
        try {
            if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT))
                WebViewCompat.addDocumentStartJavaScript(w, bridgeJs,
                        new HashSet<>(Arrays.asList("https://script.google.com", "https://*.googleusercontent.com")));
        } catch (RuntimeException e) { /* old WebView: the app still works, without print and download */ }
        w.setWebViewClient(new Client());
        w.setWebChromeClient(new Chrome());
        w.setDownloadListener((url, ua, disposition, mime, length) -> {
            if (url.startsWith("http")) outside(Uri.parse(url));
        });
        return w;
    }

    static boolean isApp(Uri u) {
        String h = u.getHost();
        if (!"https".equals(u.getScheme()) || h == null) return false;
        h = h.toLowerCase(Locale.ROOT);
        return h.equals("script.google.com") || h.endsWith(".googleusercontent.com");
    }

    private class Client extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            return route(v, r.getUrl(), r.isForMainFrame());
        }
        /** Android 6 only calls this one. */
        @SuppressWarnings("deprecation")
        @Override public boolean shouldOverrideUrlLoading(WebView v, String url) {
            return route(v, Uri.parse(url), true);
        }
        private boolean route(WebView v, Uri u, boolean main) {
            String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase(Locale.ROOT);
            if (scheme.equals("about") || scheme.equals("blob") || scheme.equals("data") || isApp(u)) return false;
            if (!main && scheme.startsWith("http")) return false;
            outside(u);
            Popup p = popupOf(v);
            if (p != null && (v.getUrl() == null || v.getUrl().equals("about:blank")) && v.getContentHeight() == 0)
                root.post(() -> closePopup(p)); // a window made only for this link
            return true;
        }
        @Override public void onPageStarted(WebView v, String url, Bitmap icon) { if (v == web) failed = false; }
        @Override public void onPageFinished(WebView v, String url) {
            if (v == web && !failed) { loading.setVisibility(View.GONE); offline.setVisibility(View.GONE); }
        }
        @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
            if (v != web || !r.isForMainFrame()) return;
            failed = true;
            loading.setVisibility(View.GONE);
            offline.setVisibility(View.VISIBLE);
        }
        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
            for (Popup p : popups) p.web.destroy();
            web.destroy();
            openMain();
            return true;
        }
    }

    private class Chrome extends WebChromeClient {
        @Override public boolean onCreateWindow(WebView v, boolean dialog, boolean gesture, Message result) {
            ((WebView.WebViewTransport) result.obj).setWebView(openPopup().web);
            result.sendToTarget();
            return true;
        }
        @Override public void onCloseWindow(WebView v) { Popup p = popupOf(v); if (p != null) closePopup(p); }
        @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
            if (filePick != null) filePick.onReceiveValue(null);
            filePick = cb;
            Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
            try { startActivityForResult(i, REQ_FILE); }
            catch (ActivityNotFoundException e) { filePick = null; toast(getString(R.string.no_app)); return false; }
            return true;
        }
    }

    @Override protected void onActivityResult(int req, int result, Intent data) {
        if (req != REQ_FILE || filePick == null) return;
        Uri u = result == RESULT_OK && data != null ? data.getData() : null;
        filePick.onReceiveValue(u == null ? null : new Uri[]{u});
        filePick = null;
    }

    private void outside(Uri u) {
        String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase(Locale.ROOT);
        if (!OUTSIDE.contains(scheme)) return;
        try { startActivity(new Intent(scheme.equals("tel") ? Intent.ACTION_DIAL : Intent.ACTION_VIEW, u)); }
        catch (ActivityNotFoundException | SecurityException e) { toast(getString(R.string.no_app)); }
    }

    // -------------------------------------------------------------- popups

    private Popup openPopup() {
        final Popup p = new Popup();
        LinearLayout box = new LinearLayout(this), bar = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setBackgroundColor(Color.WHITE);
        box.setClickable(true);
        bar.setBackgroundColor(getColorRes(R.color.brand));
        bar.setGravity(Gravity.END);
        p.web = newWeb();
        bar.addView(barButton(R.string.print, x -> print(p.web)));
        bar.addView(barButton(R.string.close, x -> closePopup(p)));
        box.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        box.addView(p.web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        p.box = box;
        popups.add(p);
        root.addView(box, fill());
        return p;
    }

    private void closePopup(Popup p) {
        if (!popups.remove(p)) return;
        root.removeView(p.box);
        p.web.destroy();
    }

    private Popup popupOf(WebView v) {
        for (Popup p : popups) if (p.web == v) return p;
        return null;
    }

    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() {
        if (!popups.isEmpty()) {
            Popup p = popups.get(popups.size() - 1);
            if (p.web.canGoBack()) p.web.goBack(); else closePopup(p);
            return;
        }
        if (offline.getVisibility() != View.VISIBLE && web.canGoBack()) { web.goBack(); return; }
        long now = SystemClock.elapsedRealtime();
        if (now - lastBack < 2500) { super.onBackPressed(); return; }
        lastBack = now;
        toast(getString(R.string.back_again));
    }

    // ------------------------------------------------- called from bridge.js

    private class Bridge {
        private final WebView owner;
        Bridge(WebView owner) { this.owner = owner; }

        /** Print the window opened last (a letter or a report). */
        @JavascriptInterface public void printPopup() {
            runOnUiThread(() -> { if (!popups.isEmpty()) print(popups.get(popups.size() - 1).web); });
        }
        /** The app sits in a frame, and printing the outer page would cut it off: print a copy of the frame. */
        @JavascriptInterface public void printHtml(String html) {
            runOnUiThread(() -> MainActivity.this.printHtml(html));
        }
        @JavascriptInterface public void save(String name, String base64) {
            final byte[] data;
            try { data = Base64.decode(base64, Base64.DEFAULT); } catch (IllegalArgumentException e) { return; }
            runOnUiThread(() -> MainActivity.this.save(name, data));
        }
        @JavascriptInterface public void saveFailed() { runOnUiThread(() -> toast(getString(R.string.save_failed))); }
    }

    private void print(WebView v) {
        long now = SystemClock.elapsedRealtime();
        if (now - lastPrint < 1500) return; // the page and the button can both ask
        lastPrint = now;
        String title = v.getTitle();
        if (title == null || title.isEmpty() || title.startsWith("about:")) title = getString(R.string.app_name);
        PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE);
        if (pm == null) return;
        pm.print(title, v.createPrintDocumentAdapter(title),
                new PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build());
    }

    private void printHtml(String html) {
        if (printing != null) printing.destroy();
        printing = new WebView(this); // kept in a field until the next print, else it is collected while printing
        printing.setWebViewClient(new WebViewClient() {
            private boolean done;
            @Override public void onPageFinished(WebView v, String url) { if (!done && v == printing) { done = true; print(v); } }
        });
        printing.loadDataWithBaseURL("https://script.google.com/", html, "text/html", "utf-8", null);
    }

    // --------------------------------------------------------------- files

    static String cleanName(String n) {
        n = n == null ? "" : n.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        while (n.startsWith(".")) n = n.substring(1);
        return n.isEmpty() ? "file" : n;
    }

    static String mime(String name) {
        String n = name.toLowerCase(Locale.ROOT);
        if (n.endsWith(".xlsx")) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        if (n.endsWith(".csv")) return "text/csv";
        if (n.endsWith(".pdf")) return "application/pdf";
        if (n.endsWith(".png")) return "image/png";
        return "application/octet-stream";
    }

    private void save(String rawName, byte[] data) {
        String name = cleanName(rawName);
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                v.put(MediaStore.MediaColumns.MIME_TYPE, mime(name));
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                Uri u = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (u == null) throw new IOException("no uri");
                try (OutputStream o = getContentResolver().openOutputStream(u)) { o.write(data); }
                offerOpen(name, u);
                return;
            }
            if (checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                pendName = name;
                pendData = data;
                requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, REQ_STORAGE);
                return;
            }
            saveOld(name, data);
            toast(getString(R.string.saved, name));
        } catch (IOException | RuntimeException e) {
            android.util.Log.w("RoyalCity", "save", e);
            toast(getString(R.string.save_failed));
        }
    }

    @SuppressWarnings("deprecation")
    private void saveOld(String name, byte[] data) throws IOException {
        File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        dir.mkdirs();
        int dot = name.lastIndexOf('.');
        String a = dot > 0 ? name.substring(0, dot) : name, b = dot > 0 ? name.substring(dot) : "";
        File f = new File(dir, name);
        for (int i = 1; f.exists(); i++) f = new File(dir, a + " (" + i + ")" + b);
        try (FileOutputStream o = new FileOutputStream(f)) { o.write(data); }
    }

    @Override public void onRequestPermissionsResult(int req, String[] perms, int[] res) {
        if (req != REQ_STORAGE || pendData == null) return;
        String n = pendName;
        byte[] d = pendData;
        pendName = null;
        pendData = null;
        if (res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED) save(n, d);
        else toast(getString(R.string.save_failed));
    }

    private void offerOpen(String name, Uri u) {
        new AlertDialog.Builder(this).setMessage(getString(R.string.saved, name))
                .setPositiveButton(R.string.open, (d, w) -> {
                    try { startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(u, mime(name)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)); }
                    catch (ActivityNotFoundException e) { toast(getString(R.string.no_app)); }
                })
                .setNegativeButton(R.string.close, null).show();
    }

    // --------------------------------------------------------------- views

    private View loadingView() {
        LinearLayout l = column();
        l.addView(new ProgressBar(this));
        l.addView(text(R.string.loading));
        return l;
    }

    private View offlineView() {
        LinearLayout l = column();
        l.addView(text(R.string.offline));
        Button b = new Button(this);
        b.setText(R.string.retry);
        b.setOnClickListener(x -> {
            offline.setVisibility(View.GONE);
            loading.setVisibility(View.VISIBLE);
            web.loadUrl(getString(R.string.app_url));
        });
        l.addView(b, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return l;
    }

    private LinearLayout column() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setGravity(Gravity.CENTER);
        l.setBackgroundColor(Color.WHITE);
        l.setClickable(true);
        int p = dp(24);
        l.setPadding(p, p, p, p);
        return l;
    }

    private TextView text(int res) {
        TextView t = new TextView(this);
        t.setText(res);
        t.setTextSize(16);
        t.setGravity(Gravity.CENTER);
        t.setPadding(0, dp(12), 0, dp(12));
        return t;
    }

    private Button barButton(int res, View.OnClickListener l) {
        Button b = new Button(this, null, android.R.attr.borderlessButtonStyle);
        b.setText(res);
        b.setTextColor(Color.WHITE);
        b.setOnClickListener(l);
        return b;
    }

    @SuppressWarnings("deprecation")
    private int getColorRes(int res) { return getResources().getColor(res); }
    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }
    private static FrameLayout.LayoutParams fill() {
        return new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
    }
    private void toast(String s) { Toast.makeText(this, s, Toast.LENGTH_LONG).show(); }

    private String readAsset(String name) {
        try (InputStream in = getAssets().open(name)) {
            java.io.ByteArrayOutputStream o = new java.io.ByteArrayOutputStream();
            byte[] b = new byte[8192];
            for (int n; (n = in.read(b)) > 0; ) o.write(b, 0, n);
            return o.toString("UTF-8");
        } catch (IOException e) { throw new IllegalStateException(e); }
    }
}
