package com.guimar.tv;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.TextView;

import androidx.annotation.OptIn;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.common.text.Cue;
import androidx.media3.common.text.CueGroup;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.PlayerView;
import androidx.media3.ui.SubtitleView;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewClientCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Guimar es la misma página que en las LG; aquí va transparente encima de un reproductor nativo. */
@OptIn(markerClass = UnstableApi.class)
public class MainActivity extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net";

    private FrameLayout root;
    private WebView web;
    private PlayerView view;
    private SubtitleView pictures; // subtítulos en imagen; los de texto los pinta Guimar
    private ExoPlayer player;
    private JavaScriptReplyProxy page; // por aquí se contesta a Guimar
    private final Handler clock = new Handler(Looper.getMainLooper());
    private final List<Tracks.Group> audioGroups = new ArrayList<>(), textGroups = new ArrayList<>();
    private final List<Integer> audioTracks = new ArrayList<>(), textTracks = new ArrayList<>();
    private final ExecutorService net = Executors.newFixedThreadPool(3);
    private int session = 0, seeks = 0; // para descartar lo que llegue tarde de otro vídeo o de antes de un salto
    private boolean told = false;
    private Updater updater;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        root = new FrameLayout(this);
        updater = new Updater(this, net, (what, name) -> {
            try { tell(new JSONObject().put("type", "update").put("state", what).put("name", name)); } catch (JSONException ignored) { }
        });
        root.setBackgroundColor(Color.BLACK);
        setContentView(root);
        view = new PlayerView(this);
        view.setUseController(false);
        view.setFocusable(false);
        view.setDescendantFocusability(ViewGroup.FOCUS_BLOCK_DESCENDANTS);
        view.setVisibility(View.GONE);
        if (view.getSubtitleView() != null) view.getSubtitleView().setVisibility(View.GONE); // los pinta Guimar
        root.addView(view, full());
        pictures = new SubtitleView(this); // a pantalla completa: sus medidas son las del BluRay, no las del vídeo recortado
        root.addView(pictures, full());
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            TextView t = new TextView(this);
            t.setText("Guimar necesita una versión más nueva de «Android System WebView».\nActualízala en Play Store y vuelve a abrir Guimar.");
            t.setTextColor(Color.WHITE);
            t.setTextSize(22);
            t.setPadding(80, 80, 80, 80);
            root.addView(t, full());
            return;
        }
        openPage();
    }

    private static FrameLayout.LayoutParams full() {
        return new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
    }

    private void openPage() {
        final WebViewAssetLoader files = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this)).build();
        web = new WebView(this);
        web.setBackgroundColor(Color.TRANSPARENT);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setUseWideViewPort(true);
        s.setTextZoom(100);
        s.setMinimumFontSize(1);
        s.setMinimumLogicalFontSize(1);
        web.setWebViewClient(new WebViewClientCompat() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                return files.shouldInterceptRequest(r.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return r.isForMainFrame() && !r.getUrl().toString().startsWith(ORIGIN + "/");
            }

            @Override
            public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { // sin memoria: se empieza de nuevo
                close();
                root.removeView(web);
                web.destroy();
                page = null;
                openPage();
                return true;
            }
        });
        // Solo la página de Guimar puede dar órdenes; YouTube, que va en un marco aparte, no.
        WebViewCompat.addWebMessageListener(web, "GuimarAndroid", Collections.singleton(ORIGIN), (v, message, origin, main, reply) -> {
            if (!main || message.getData() == null) return;
            page = reply;
            try {
                order(new JSONObject(message.getData()));
            } catch (JSONException ignored) {
            }
        });
        root.addView(web, full());
        web.requestFocus();
        web.loadUrl(ORIGIN + "/assets/index.html");
    }

    private void order(JSONObject m) throws JSONException {
        String cmd = m.optString("cmd");
        switch (cmd) {
            case "hello": tell(new JSONObject().put("type", "hello").put("ip", localIp()).put("app", BuildConfig.VERSION_NAME)); return;
            case "check": updater.check(); return;
            case "update": updater.install(); return;
            case "exit": finish(); return;
            case "youtube": youtube(m.optString("id")); return;
            case "rd": realDebrid(m); return;
            case "open": open(m.getString("url"), m.getInt("session")); return;
        }
        if (player == null || m.optInt("session") != session) return;
        switch (cmd) {
            case "play": player.play(); break;
            case "pause": player.pause(); break;
            case "seek": seeks = m.getInt("n"); player.seekTo((long) (m.getDouble("t") * 1000)); break;
            case "audio": pick(C.TRACK_TYPE_AUDIO, audioGroups, audioTracks, m.getInt("i")); break;
            case "text": pick(C.TRACK_TYPE_TEXT, textGroups, textTracks, m.getInt("i")); break;
            case "close": close(); break;
        }
    }

    private void tell(JSONObject m) {
        if (page != null) page.postMessage(m.toString());
    }

    private void event(String type, Object... pairs) {
        try {
            JSONObject m = new JSONObject().put("type", type).put("session", session);
            for (int i = 0; i < pairs.length; i += 2) m.put((String) pairs[i], pairs[i + 1]);
            tell(m);
        } catch (JSONException ignored) {
        }
    }

    private void open(String url, int id) {
        close();
        Uri uri = Uri.parse(url);
        session = id;
        seeks = 0;
        told = false;
        if (!"https".equals(uri.getScheme()) && !"http".equals(uri.getScheme())) { event("error", "code", 4); return; }
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory().setAllowCrossProtocolRedirects(true).setConnectTimeoutMs(15000).setReadTimeoutMs(20000);
        player = new ExoPlayer.Builder(this, new DefaultRenderersFactory(this).setEnableDecoderFallback(true))
                .setMediaSourceFactory(new DefaultMediaSourceFactory(http, new Extractors()))
                .setAudioAttributes(new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true)
                .setHandleAudioBecomingNoisy(true).build();
        player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon().setPreferredAudioLanguage("es").setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true).build());
        player.addListener(new Player.Listener() {
            @Override
            public void onPlaybackStateChanged(int s) {
                if (s == Player.STATE_READY) ready();
                state();
            }

            @Override
            public void onPlayWhenReadyChanged(boolean on, int why) { state(); }

            @Override
            public void onVideoSizeChanged(VideoSize size) { event("size", "w", size.width, "h", size.height); }

            @Override
            public void onCues(CueGroup group) {
                StringBuilder text = new StringBuilder();
                List<Cue> images = new ArrayList<>();
                for (Cue c : group.cues) {
                    if (c.bitmap != null) images.add(c);
                    else if (c.text != null) text.append(text.length() > 0 ? "\n" : "").append(c.text);
                }
                pictures.setCues(images);
                event("cue", "text", text.toString());
            }

            @Override
            public void onPlayerError(PlaybackException e) {
                event("error", "code", e.errorCode >= 2000 && e.errorCode < 3000 ? 2 : 4);
            }
        });
        view.setPlayer(player);
        view.setVisibility(View.VISIBLE);
        player.setMediaItem(MediaItem.fromUri(uri));
        player.prepare();
        clock.post(tick);
    }

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            if (player == null) return;
            if (told) event("time", "t", player.getCurrentPosition() / 1000.0, "b", player.getBufferedPosition() / 1000.0, "n", seeks);
            clock.postDelayed(this, 250);
        }
    };

    private void state() {
        if (player == null) return;
        int s = player.getPlaybackState();
        root.setKeepScreenOn(player.getPlayWhenReady() && s != Player.STATE_ENDED && s != Player.STATE_IDLE);
        event("state", "paused", !player.getPlayWhenReady(), "s", s == Player.STATE_BUFFERING ? "wait" : s == Player.STATE_READY ? "ready" : s == Player.STATE_ENDED ? "end" : "idle");
    }

    /** La primera vez que el vídeo está listo: duración, tamaño y pistas. */
    private void ready() {
        if (told) return;
        told = true;
        JSONArray audio = list(C.TRACK_TYPE_AUDIO, audioGroups, audioTracks), text = list(C.TRACK_TYPE_TEXT, textGroups, textTracks);
        VideoSize v = player.getVideoSize();
        long d = player.getDuration();
        event("meta", "d", d == C.TIME_UNSET ? -1 : d / 1000.0, "w", v.width, "h", v.height, "audio", audio, "text", text);
    }

    private JSONArray list(int type, List<Tracks.Group> groups, List<Integer> tracks) {
        JSONArray out = new JSONArray();
        groups.clear();
        tracks.clear();
        for (Tracks.Group g : player.getCurrentTracks().getGroups()) {
            if (g.getType() != type) continue;
            for (int i = 0; i < g.length; i++) {
                Format f = g.getTrackFormat(i);
                String mime = String.valueOf(f.codecs != null && MimeTypes.APPLICATION_MEDIA3_CUES.equals(f.sampleMimeType) ? f.codecs : f.sampleMimeType);
                boolean image = mime.contains("pgs") || mime.contains("vobsub") || mime.contains("dvbsubs");
                if (type == C.TRACK_TYPE_TEXT && !g.isTrackSupported(i)) continue;
                groups.add(g);
                tracks.add(i);
                try {
                    out.put(new JSONObject().put("language", f.language == null ? "" : f.language).put("label", f.label == null ? "" : f.label).put("mime", mime).put("image", image)
                            .put("on", g.isTrackSelected(i)).put("ok", g.isTrackSupported(i)).put("forced", (f.selectionFlags & C.SELECTION_FLAG_FORCED) != 0));
                } catch (JSONException ignored) {
                }
            }
        }
        return out;
    }

    private void pick(int type, List<Tracks.Group> groups, List<Integer> tracks, int i) {
        boolean on = i >= 0 && i < groups.size();
        if (!on && type == C.TRACK_TYPE_AUDIO) return;
        androidx.media3.common.TrackSelectionParameters.Builder p = player.getTrackSelectionParameters().buildUpon().clearOverridesOfType(type).setTrackTypeDisabled(type, !on);
        if (on) p.setOverrideForType(new TrackSelectionOverride(groups.get(i).getMediaTrackGroup(), tracks.get(i)));
        player.setTrackSelectionParameters(p.build());
    }

    private void close() {
        clock.removeCallbacks(tick);
        root.setKeepScreenOn(false);
        pictures.setCues(null);
        if (player == null) return;
        view.setPlayer(null);
        view.setVisibility(View.GONE);
        ExoPlayer old = player;
        player = null;
        old.release();
    }

    private void youtube(String id) {
        if (!id.matches("[\\w-]{6,20}")) return;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com/watch?v=" + id)));
        } catch (RuntimeException e) {
            try { tell(new JSONObject().put("type", "noyoutube")); } catch (JSONException ignored) { }
        }
    }

    /** Llamadas a Real-Debrid, y solo a Real-Debrid, con la clave que lleva el addon de esta tele. */
    private void realDebrid(JSONObject m) {
        final String url = m.optString("url"), method = m.optString("method"), auth = m.optString("auth"), body = m.optString("body");
        final int n = m.optInt("n");
        if (!url.startsWith("https://api.real-debrid.com/rest/1.0/")) return;
        net.execute(() -> {
            int status = 0;
            String text = "";
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL(url).openConnection();
                c.setInstanceFollowRedirects(false);
                c.setConnectTimeout(10000);
                c.setReadTimeout(15000);
                c.setRequestMethod(method);
                c.setRequestProperty("Authorization", auth);
                if (!body.isEmpty()) {
                    c.setDoOutput(true);
                    c.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
                    try (OutputStream o = c.getOutputStream()) { o.write(body.getBytes(StandardCharsets.UTF_8)); }
                }
                int code = c.getResponseCode();
                try (InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream()) {
                    ByteArrayOutputStream all = new ByteArrayOutputStream();
                    byte[] part = new byte[8192];
                    for (int k; in != null && (k = in.read(part)) > 0; ) all.write(part, 0, k);
                    text = all.toString("UTF-8");
                }
                status = code;
            } catch (IOException | RuntimeException ignored) { // sin conexión: estado 0
            } finally {
                if (c != null) c.disconnect();
            }
            final int s = status;
            final String t = text;
            clock.post(() -> {
                try { tell(new JSONObject().put("type", "rd").put("n", n).put("status", s).put("text", t)); } catch (JSONException ignored) { }
            });
        });
    }

    private String localIp() {
        ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        LinkProperties p = cm == null ? null : cm.getLinkProperties(cm.getActiveNetwork());
        if (p != null) for (LinkAddress a : p.getLinkAddresses())
            if (a.getAddress() instanceof Inet4Address) return a.getAddress().getHostAddress();
        return "";
    }

    /** Atrás y los botones de reproducción llegan a Guimar con los mismos códigos que manda una LG. */
    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        int k = 0;
        switch (e.getKeyCode()) {
            case KeyEvent.KEYCODE_BACK: k = 461; break;
            case KeyEvent.KEYCODE_MEDIA_PLAY: k = 415; break;
            case KeyEvent.KEYCODE_MEDIA_PAUSE: k = 19; break;
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: k = player != null && player.getPlayWhenReady() ? 19 : 415; break;
            case KeyEvent.KEYCODE_MEDIA_STOP: k = 413; break;
            case KeyEvent.KEYCODE_MEDIA_REWIND: k = 412; break;
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD: k = 417; break;
        }
        if (k == 0 || web == null) return super.dispatchKeyEvent(e);
        boolean repeats = k == 412 || k == 417;
        if (e.getAction() == KeyEvent.ACTION_DOWN && (repeats || e.getRepeatCount() == 0))
            web.evaluateJavascript("(function(){var e=new KeyboardEvent('keydown',{bubbles:true,cancelable:true});Object.defineProperty(e,'keyCode',{value:" + k + "});(document.activeElement||document.body).dispatchEvent(e)})()", null);
        return true;
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
        updater.resumed();
    }

    @Override
    protected void onStop() { // al salir de la app, el vídeo se para; Guimar ya ha guardado por dónde iba
        if (player != null) player.pause();
        if (web != null) web.onPause();
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        close();
        updater.stop();
        net.shutdownNow();
        page = null;
        if (web != null) { root.removeView(web); web.destroy(); }
        super.onDestroy();
    }
}
