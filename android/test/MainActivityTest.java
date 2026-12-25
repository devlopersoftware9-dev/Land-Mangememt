package com.royalcity.landmanagement;

import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Looper;
import android.os.Message;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.widget.Button;
import java.util.Map;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowAlertDialog;
import org.robolectric.shadows.ShadowToast;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = {23, 28, 30, 34})
public class MainActivityTest {
    MainActivity a; ViewGroup root; WebView web;

    @Before public void open() {
        a = Robolectric.buildActivity(MainActivity.class).setup().get();
        root = (ViewGroup) ((ViewGroup) a.findViewById(android.R.id.content)).getChildAt(0);
        web = (WebView) root.getChildAt(0);
    }
    static WebResourceRequest req(String u, boolean main) {
        return new WebResourceRequest() {
            public Uri getUrl() { return Uri.parse(u); }
            public boolean isForMainFrame() { return main; }
            public boolean isRedirect() { return false; }
            public boolean hasGesture() { return true; }
            public String getMethod() { return "GET"; }
            public Map<String, String> getRequestHeaders() { return null; }
        };
    }
    boolean route(WebView v, String u, boolean main) { 
        android.webkit.WebViewClient c = shadowOf(v).getWebViewClient();
        return android.os.Build.VERSION.SDK_INT < 24 ? c.shouldOverrideUrlLoading(v, u) : c.shouldOverrideUrlLoading(v, req(u, main));
    }
    WebView popup() {
        WebView.WebViewTransport t = web.new WebViewTransport();
        Message m = Message.obtain(new android.os.Handler(Looper.getMainLooper())); m.obj = t;
        assertTrue(shadowOf(web).getWebChromeClient().onCreateWindow(web, false, true, m));
        return t.getWebView();
    }

    @Test public void opensTheLiveApp() {
        assertTrue(shadowOf(web).getLastLoadedUrl().startsWith("https://script.google.com/macros/s/"));
        assertTrue(web.getSettings().getJavaScriptEnabled() && web.getSettings().getDomStorageEnabled());
        shadowOf(web).getWebViewClient().onPageFinished(web, "x");
        assertEquals(View.GONE, root.getChildAt(1).getVisibility());
    }
    @Test public void offlineThenRetry() {
        shadowOf(web).getWebViewClient().onReceivedError(web, req("https://script.google.com/", true), null);
        shadowOf(web).getWebViewClient().onPageFinished(web, "x");
        ViewGroup off = (ViewGroup) root.getChildAt(2);
        assertEquals(View.VISIBLE, off.getVisibility());
        ((Button) off.getChildAt(1)).performClick();
        assertEquals(View.GONE, off.getVisibility());
    }
    @Test public void linksGoToTheRightPlace() {
        assertFalse(route(web, "https://script.google.com/macros/s/x/exec", true));
        assertFalse(route(web, "https://n-abc-0lu-script.googleusercontent.com/userCodeAppPanel", false));
        assertNull(shadowOf(a).getNextStartedActivity());
        assertTrue(route(web, "https://wa.me/923000000000", true));
        assertEquals(Intent.ACTION_VIEW, shadowOf(a).getNextStartedActivity().getAction());
        assertTrue(route(web, "tel:03000000000", false));
        assertEquals(Intent.ACTION_DIAL, shadowOf(a).getNextStartedActivity().getAction());
        assertTrue(route(web, "intent://x#Intent;scheme=http;end", true));
        assertTrue(route(web, "https://script.google.com.evil.com/", true));
        assertFalse(MainActivity.isApp(Uri.parse("http://script.google.com/")));
    }
    @Test public void popupOpensAndBackClosesIt() {
        WebView p = popup();
        assertEquals(4, root.getChildCount());
        a.onBackPressed();
        assertEquals(3, root.getChildCount());
        assertFalse(a.isFinishing());
        a.onBackPressed(); assertFalse(a.isFinishing());
        a.onBackPressed(); assertTrue(a.isFinishing());
    }
    @Test public void whatsappWindowClosesItself() {
        WebView p = popup();
        assertTrue(route(p, "https://wa.me/923000000000", true));
        shadowOf(Looper.getMainLooper()).idle();
        assertEquals(3, root.getChildCount());
    }
    @Test public void cleanNames() {
        assertEquals("_.._x.csv", MainActivity.cleanName("/../x.csv"));
        assertEquals("file", MainActivity.cleanName(null));
    }
    /** Stands in for the phone's Downloads store. */
    public static class Store extends android.content.ContentProvider {
        static java.io.File file; static android.content.ContentValues values;
        public boolean onCreate() { return true; }
        public Uri insert(Uri u, android.content.ContentValues v) { values = v; return Uri.withAppendedPath(u, "1"); }
        public android.os.ParcelFileDescriptor openFile(Uri u, String mode) throws java.io.FileNotFoundException {
            return android.os.ParcelFileDescriptor.open(file, android.os.ParcelFileDescriptor.parseMode("rwt"));
        }
        public android.database.Cursor query(Uri u, String[] a, String b, String[] c, String d) { return null; }
        public String getType(Uri u) { return null; }
        public int delete(Uri u, String a, String[] b) { return 0; }
        public int update(Uri u, android.content.ContentValues v, String a, String[] b) { return 0; }
    }

    @Test public void savesAFile() throws Exception {
        Object b = shadowOf(web).getJavascriptInterface("LMApp");
        java.lang.reflect.Method m = b.getClass().getDeclaredMethod("save", String.class, String.class); m.setAccessible(true);
        shadowOf(a.getApplication()).grantPermissions("android.permission.WRITE_EXTERNAL_STORAGE");
        Store.file = java.io.File.createTempFile("download", null);
        Robolectric.setupContentProvider(Store.class, "media");
        m.invoke(b, "RG2_Plots.xlsx", "aGVsbG8=");
        shadowOf(Looper.getMainLooper()).idle();
        AlertDialog d = ShadowAlertDialog.getLatestAlertDialog(); String t = ShadowToast.getTextOfLatestToast();
        if (android.os.Build.VERSION.SDK_INT >= 29) {
            assertNotNull("" + t, d);
            assertEquals("hello", new String(java.nio.file.Files.readAllBytes(Store.file.toPath())));
            assertEquals("RG2_Plots.xlsx", Store.values.getAsString("_display_name"));
        } else assertTrue("" + t, d != null || (t != null && t.contains("RG2_Plots.xlsx")));
    }
    @Test public void choosesAFile() {
        Uri[][] got = new Uri[1][];
        shadowOf(web).getWebChromeClient().onShowFileChooser(web, v -> got[0] = v, null);
        a.onActivityResult(1, android.app.Activity.RESULT_OK, new Intent().setData(Uri.parse("content://x/1")));
        assertEquals("content://x/1", got[0][0].toString());
    }
}
