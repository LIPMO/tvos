package os.glace.remote;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.net.Inet6Address;
import java.net.InetAddress;
import java.util.ArrayDeque;
import java.util.Locale;

/**
 * GlaceOS remote for Android.
 *
 * The remote itself is the web page served by the TV on the local network.
 * This app finds the TV with mDNS (service _glace-remote._tcp), remembers
 * it, and shows the page full screen with real haptics.
 */
public class MainActivity extends Activity {

    private static final String SERVICE_TYPE = "_glace-remote._tcp.";
    private static final String DISCOVER_PAGE = "file:///android_asset/discover.html";
    private static final int DEFAULT_PORT = 8788;

    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ArrayDeque<NsdServiceInfo> toResolve = new ArrayDeque<>();
    private boolean resolving = false;

    private WebView web;
    private SharedPreferences prefs;
    private NsdManager nsd;
    private NsdManager.DiscoveryListener discovery;
    private WifiManager.MulticastLock multicast;
    private Vibrator vibrator;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences("glace", MODE_PRIVATE);
        nsd = (NsdManager) getSystemService(Context.NSD_SERVICE);
        vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);

        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(4, 7, 15));
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setUserAgentString(settings.getUserAgentString() + " GlaceRemote/1.0");
        web.addJavascriptInterface(new Bridge(), "GlaceApp");
        web.setWebViewClient(new Client());
        setContentView(web);

        String saved = prefs.getString("url", null);
        if (saved != null) {
            web.loadUrl(saved);
        } else {
            showDiscover();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (isDiscoverPage()) startDiscovery();
    }

    @Override
    protected void onPause() {
        stopDiscovery();
        super.onPause();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web.canGoBack()) {
            web.goBack();
        } else {
            super.onBackPressed();
        }
    }

    private boolean isDiscoverPage() {
        String url = web.getUrl();
        return url == null || url.startsWith(DISCOVER_PAGE);
    }

    private void showDiscover() {
        web.loadUrl(DISCOVER_PAGE);
        startDiscovery();
    }

    private void open(String url) {
        prefs.edit().putString("url", url).apply();
        stopDiscovery();
        web.loadUrl(url);
    }

    static String normalize(String address) {
        String a = address == null ? "" : address.trim();
        if (a.isEmpty()) return null;
        if (!a.startsWith("http://") && !a.startsWith("https://")) a = "http://" + a;
        Uri uri = Uri.parse(a);
        if (uri.getHost() == null) return null;
        String host = uri.getHost().contains(":") ? "[" + uri.getHost() + "]" : uri.getHost();
        int port = uri.getPort() > 0 ? uri.getPort() : DEFAULT_PORT;
        return uri.getScheme() + "://" + host + ":" + port + "/";
    }

    private void js(String code) {
        ui.post(() -> {
            if (isDiscoverPage()) web.evaluateJavascript(code, null);
        });
    }

    // ------------------------------------------------------------ discovery

    private void startDiscovery() {
        stopDiscovery();
        if (nsd == null) return;
        WifiManager wifi = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (wifi != null) {
            multicast = wifi.createMulticastLock("glace-remote");
            multicast.setReferenceCounted(false);
            multicast.acquire();
        }
        discovery = new NsdManager.DiscoveryListener() {
            @Override public void onStartDiscoveryFailed(String type, int code) { js("window.onScanError && onScanError()"); }
            @Override public void onStopDiscoveryFailed(String type, int code) { }
            @Override public void onDiscoveryStarted(String type) { js("window.onScanStart && onScanStart()"); }
            @Override public void onDiscoveryStopped(String type) { }
            @Override public void onServiceFound(NsdServiceInfo info) { queueResolve(info); }
            @Override public void onServiceLost(NsdServiceInfo info) {
                js("window.onTvLost && onTvLost(" + JSONObject.quote(info.getServiceName()) + ")");
            }
        };
        try {
            nsd.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, discovery);
        } catch (RuntimeException e) {
            discovery = null;
            js("window.onScanError && onScanError()");
        }
    }

    private void stopDiscovery() {
        if (discovery != null && nsd != null) {
            try {
                nsd.stopServiceDiscovery(discovery);
            } catch (RuntimeException ignored) {
                // already stopped
            }
        }
        discovery = null;
        if (multicast != null && multicast.isHeld()) multicast.release();
        multicast = null;
        synchronized (toResolve) {
            toResolve.clear();
        }
    }

    // Older Android versions resolve one service at a time.
    private void queueResolve(NsdServiceInfo info) {
        synchronized (toResolve) {
            toResolve.add(info);
        }
        ui.post(this::resolveNext);
    }

    @SuppressWarnings("deprecation")
    private void resolveNext() {
        NsdServiceInfo next;
        synchronized (toResolve) {
            if (resolving || toResolve.isEmpty()) return;
            next = toResolve.poll();
            resolving = true;
        }
        nsd.resolveService(next, new NsdManager.ResolveListener() {
            @Override
            public void onResolveFailed(NsdServiceInfo info, int code) {
                done();
            }

            @Override
            public void onServiceResolved(NsdServiceInfo info) {
                InetAddress host = info.getHost();
                if (host != null) {
                    String address = host.getHostAddress();
                    if (host instanceof Inet6Address) address = "[" + address.replaceAll("%.*$", "") + "]";
                    String url = "http://" + address + ":" + info.getPort() + "/";
                    js("window.onTv && onTv(" + JSONObject.quote(info.getServiceName()) + "," + JSONObject.quote(url) + ")");
                }
                done();
            }

            private void done() {
                synchronized (toResolve) {
                    resolving = false;
                }
                ui.post(MainActivity.this::resolveNext);
            }
        });
    }

    // --------------------------------------------------------------- web

    private class Client extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri target = request.getUrl();
            String current = view.getUrl();
            Uri here = current == null ? null : Uri.parse(current);
            boolean sameTv = here != null && target.getHost() != null && target.getHost().equals(here.getHost());
            if (sameTv || "file".equals(target.getScheme())) return false;
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, target));
            } catch (RuntimeException ignored) {
                // no browser
            }
            return true;
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame() && !isDiscoverPage()) {
                ui.post(() -> {
                    web.loadUrl(DISCOVER_PAGE + "#offline");
                    startDiscovery();
                });
            }
        }
    }

    /** Exposed to pages as window.GlaceApp. */
    private class Bridge {
        @JavascriptInterface
        public void scan() {
            ui.post(MainActivity.this::startDiscovery);
        }

        @JavascriptInterface
        public boolean open(String address) {
            String url = normalize(address);
            if (url == null) return false;
            ui.post(() -> MainActivity.this.open(url));
            return true;
        }

        @JavascriptInterface
        public void chooseTv() {
            prefs.edit().remove("url").apply();
            ui.post(MainActivity.this::showDiscover);
        }

        @JavascriptInterface
        public String saved() {
            return prefs.getString("url", "");
        }

        @JavascriptInterface
        public String lang() {
            return Locale.getDefault().getLanguage();
        }

        @JavascriptInterface
        @SuppressWarnings("deprecation")
        public void vibrate(int ms) {
            if (vibrator == null || !vibrator.hasVibrator()) return;
            int duration = Math.max(1, Math.min(ms, 200));
            if (Build.VERSION.SDK_INT >= 26) {
                vibrator.vibrate(VibrationEffect.createOneShot(duration, VibrationEffect.DEFAULT_AMPLITUDE));
            } else {
                vibrator.vibrate(duration);
            }
        }
    }
}
