package app.zsheng.damai;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.view.HapticFeedbackConstants;
import android.view.KeyEvent;
import android.view.KeyboardShortcutGroup;
import android.view.KeyboardShortcutInfo;
import android.view.Menu;
import android.view.WindowInsets;
import android.view.WindowInsetsAnimation;
import android.view.WindowInsetsController;
import android.webkit.ValueCallback;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import android.widget.FrameLayout;
import android.window.OnBackInvokedDispatcher;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class DamaiActivity extends Activity {
    private static final int FILES = 1, FOLDER = 2, EXPORT = 3, PHOTOS = 4, CAMERA = 5, BACKUP = 6;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private Documents documents;
    private WebView web;
    private WebMessagePort bridge;
    private WebMessagePort pendingPicker;
    private ValueCallback<Uri[]> backup;
    private int pickerCode;
    private JournalPermissions permissions;
    private Uri camera;
    private boolean started;
    private FrameLayout root;
    private String theme = "system";
    private final Map<String, KeyboardShortcutInfo> shortcuts = new LinkedHashMap<>();

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        documents = new Documents(getContentResolver(), getCacheDir());
        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        LocalSite site = new LocalSite(getAssets());
        settings.setGeolocationEnabled(true);
        permissions = new JournalPermissions(this, this::trustedPage);
        web.setWebChromeClient(permissions);
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return site.serve(request);
            }

            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !request.isForMainFrame() || !LocalSite.mainPage(request.getUrl());
            }

            @Override public void onPageStarted(WebView view, String url, Bitmap icon) {
                disconnect();
                io.execute(documents::close);
            }

            @Override public void onPageFinished(WebView view, String url) {
                if (bridge != null || !LocalSite.mainPage(Uri.parse(url))) return;
                WebMessagePort[] ports = web.createWebMessageChannel();
                bridge = ports[0];
                bridge.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                    @Override public void onMessage(WebMessagePort port, WebMessage message) {
                        if (bridge != port) return;
                        try {
                            receive(port, new JSONObject(message.getData()));
                        } catch (Exception error) {
                            reply(port, null, error);
                        }
                    }
                });
                // Only this main frame receives the channel. The bridge is absent
                // from unrelated frames and there is no addJavascriptInterface.
                web.postWebMessage(new WebMessage("damai.connect", new WebMessagePort[]{ports[1]}),
                                   Uri.parse(LocalSite.ORIGIN));
            }
        });
        configureInsets();
        web.loadUrl(LocalSite.ORIGIN + "/");
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        }
    }

    private void configureInsets() {
        getWindow().setDecorFitsSystemWindows(false);
        root = new FrameLayout(this);
        root.addView(web);
        setContentView(root);
        themeBars();
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            fit(insets);
            return WindowInsets.CONSUMED;
        });
        root.setWindowInsetsAnimationCallback(new WindowInsetsAnimation.Callback(
                WindowInsetsAnimation.Callback.DISPATCH_MODE_STOP) {
            @Override public WindowInsets onProgress(WindowInsets insets, List<WindowInsetsAnimation> animations) {
                fit(insets);
                return insets;
            }
        });
        root.requestApplyInsets();
    }

    private void fit(WindowInsets insets) {
        Insets safe = insets.getInsets(WindowInsets.Type.systemBars() |
                                      WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
        root.setPadding(safe.left, safe.top, safe.right, safe.bottom);
    }

    private void themeBars() {
        boolean systemDark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                     == Configuration.UI_MODE_NIGHT_YES;
        boolean dark = "dark".equals(theme) || (systemDark && !"light".equals(theme));
        root.setBackgroundColor(dark ? 0xff000000 : 0xffffffff);
        web.setBackgroundColor(dark ? 0xff000000 : 0xffffffff);
        int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS |
                   WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
        WindowInsetsController controller = getWindow().getInsetsController();
        if (controller != null) controller.setSystemBarsAppearance(dark ? 0 : mask, mask);
    }

    @Override public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        themeBars();
        root.requestApplyInsets();
    }

    private void receive(WebMessagePort port, JSONObject request) throws JSONException {
        switch (request.getString("op")) {
            case "web":
                // A Custom Tab uses the user's browser outside the local WebView.
                // Keep this request off the outstanding document reply channel.
                if (!web.hasWindowFocus()) break;
                String url = request.optString("url");
                if (url.length() > 8192) break;
                Uri uri = Uri.parse(url);
                if (!("https".equals(uri.getScheme()) || "http".equals(uri.getScheme()))
                        || uri.getHost() == null || uri.getHost().isEmpty()
                        || uri.getUserInfo() != null) break;
                Intent tab = new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE);
                Bundle options = new Bundle();
                options.putBinder("android.support.customtabs.extra.SESSION", null);
                tab.putExtras(options);
                try {
                    startActivity(tab);
                } catch (ActivityNotFoundException | SecurityException error) {
                    Toast.makeText(this, "Unable to open this link", Toast.LENGTH_SHORT).show();
                }
                break;
            case "haptic":
                // The platform owns intensity and the user's touch feedback preferences.
                if (!web.hasWindowFocus()) break;
                switch (request.optString("kind")) {
                    case "tick":
                        web.performHapticFeedback(Build.VERSION.SDK_INT >= 34
                                ? HapticFeedbackConstants.SEGMENT_FREQUENT_TICK
                                : HapticFeedbackConstants.CLOCK_TICK);
                        break;
                    case "snap":
                        web.performHapticFeedback(Build.VERSION.SDK_INT >= 34
                                ? HapticFeedbackConstants.GESTURE_THRESHOLD_ACTIVATE
                                : HapticFeedbackConstants.CONTEXT_CLICK);
                        break;
                    case "success":
                        web.performHapticFeedback(HapticFeedbackConstants.CONFIRM);
                        break;
                }
                break;
            case "bindings":
                // Never reply on the document channel for a keyboard update.
                updateShortcuts(request.optJSONArray("bindings"));
                break;
            case "appearance":
                // One-way event. Never consume the reply slot for an import in progress.
                theme = request.optString("theme", "system");
                themeBars();
                break;
            case "journalPhotos":
                if (!trustedPage() || !web.hasWindowFocus() || pickerCode != 0) {
                    reply(port, false, null);
                    break;
                }
                if (request.getBoolean("camera")) {
                    try {
                        camera = JournalCamera.create(this);
                        Intent capture = new Intent(MediaStore.ACTION_IMAGE_CAPTURE)
                            .putExtra(MediaStore.EXTRA_OUTPUT, camera)
                            .addFlags(JournalCamera.GRANT);
                        capture.setClipData(ClipData.newRawUri("Photo", camera));
                        launchPicker(port, capture, CAMERA);
                    } catch (IOException error) {
                        reply(port, null, new IOException("Couldn’t prepare a camera photo."));
                    }
                } else {
                    Intent photos;
                    if (Build.VERSION.SDK_INT >= 33) {
                        photos = new Intent(MediaStore.ACTION_PICK_IMAGES)
                            .putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, Documents.MAX_PHOTOS);
                        if (Build.VERSION.SDK_INT >= 35) photos.putExtra(MediaStore.EXTRA_PICK_IMAGES_IN_ORDER, true);
                    } else {
                        photos = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                            .addCategory(Intent.CATEGORY_OPENABLE)
                            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                            .putExtra(Intent.EXTRA_LOCAL_ONLY, true);
                    }
                    launchPicker(port, photos.setType("image/*"), PHOTOS);
                }
                break;
            case "pick":
                boolean folder = request.getBoolean("folder");
                Intent pick = new Intent(folder ? Intent.ACTION_OPEN_DOCUMENT_TREE : Intent.ACTION_OPEN_DOCUMENT);
                if (!folder) {
                    pick.addCategory(Intent.CATEGORY_OPENABLE);
                    pick.setType("*/*");
                    pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                }
                pick.putExtra(Intent.EXTRA_LOCAL_ONLY, true);
                launchPicker(port, pick, folder ? FOLDER : FILES);
                break;
            case "read":
                background(port, documents::read);
                break;
            case "begin":
                background(port, () -> {
                    documents.begin(request.getString("filename"), request.optBoolean("journalBackup"));
                    return true;
                });
                break;
            case "write":
                background(port, () -> { documents.write(request.getString("data")); return true; });
                break;
            case "save":
                io.execute(() -> {
                    try {
                        String name = documents.finish(request.getLong("size"));
                        runOnUiThread(() -> {
                            if (port != bridge) return;
                            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                            intent.addCategory(Intent.CATEGORY_OPENABLE);
                            intent.setType(LocalSite.mime(name));
                            intent.putExtra(Intent.EXTRA_TITLE, name);
                            intent.putExtra(Intent.EXTRA_LOCAL_ONLY, true);
                            launchPicker(port, intent, EXPORT);
                        });
                    } catch (Exception error) {
                        reply(port, null, error);
                    }
                });
                break;
            case "reset":
                discardCamera();
                background(port, () -> { documents.close(); return true; });
                break;
            default:
                reply(port, null, new IllegalArgumentException("Unknown document operation."));
        }
    }

    // Only the dedicated, single-file Restore input uses a WebView File.
    // Some providers report a .tar as generic binary. Validate the actual
    // selected document instead of trusting (or requiring) a MIME mapping.
    boolean pickJournalBackup(ValueCallback<Uri[]> callback) {
        if (pickerCode != 0 || backup != null) return false;
        Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType("*/*").putExtra(Intent.EXTRA_LOCAL_ONLY, true);
        try {
            startActivityForResult(pick, BACKUP);
            backup = callback;
            pendingPicker = bridge;
            pickerCode = BACKUP;
            return true;
        } catch (ActivityNotFoundException | SecurityException error) {
            Toast.makeText(this, "Unable to open the document picker.", Toast.LENGTH_SHORT).show();
            return false;
        }
    }

    private void finishBackup(Uri uri) {
        ValueCallback<Uri[]> callback = backup;
        backup = null;
        if (callback != null) callback.onReceiveValue(uri == null ? null : new Uri[]{uri});
    }

    private void launchPicker(WebMessagePort port, Intent intent, int requestCode) {
        try {
            if (pickerCode != 0) throw new IllegalStateException("A document picker is already open.");
            startActivityForResult(intent, requestCode);
            pendingPicker = port;
            pickerCode = requestCode;
        } catch (RuntimeException error) {
            if (requestCode == CAMERA) {
                discardCamera();
                reply(port, null, new IOException("The camera isn’t available. Choose a photo instead."));
            } else reply(port, null, error);
        }
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (pickerCode != code || pickerCode == 0) return;
        WebMessagePort port = pendingPicker;
        pendingPicker = null;
        pickerCode = 0;
        if (port == null || port != bridge) return;
        if (code == BACKUP) {
            if (result != RESULT_OK || data == null) { finishBackup(null); return; }
            io.execute(() -> {
                try {
                    Uri archive = documents.journalBackup(this, data);
                    runOnUiThread(() -> { if (bridge == port) finishBackup(archive); });
                } catch (Exception error) {
                    runOnUiThread(() -> {
                        if (bridge != port) return;
                        finishBackup(null);
                        Toast.makeText(this, "Choose one nonempty local .tar backup.", Toast.LENGTH_LONG).show();
                    });
                }
            });
            return;
        }
        if (code == CAMERA) {
            // Android camera apps commonly return null data. Ignore any
            // alternate URI or thumbnail and read only our private output.
            Uri photo = camera;
            if (photo != null) revokeUriPermission(photo, JournalCamera.GRANT);
            if (result != RESULT_OK || photo == null) {
                discardCamera();
                reply(port, false, null);
            } else background(port, () -> {
                documents.photos(java.util.Collections.singletonList(photo), true);
                return true;
            });
            return;
        }
        if (result != RESULT_OK || data == null) { reply(port, false, null); return; }
        if (code == EXPORT) {
            try {
                Uri destination = Documents.singleDocument(data);
                background(port, () -> { documents.save(this, destination); return true; });
            } catch (IOException error) {
                reply(port, null, error);
            }
            return;
        }
        ArrayList<Uri> urls = new ArrayList<>();
        ClipData clip = data.getClipData();
        if (clip != null) {
            for (int i = 0; i < clip.getItemCount(); i++) {
                Uri uri = clip.getItemAt(i).getUri();
                if (uri != null) urls.add(uri);
            }
        } else if (data.getData() != null) urls.add(data.getData());
        if (urls.isEmpty()) { reply(port, false, null); return; }
        background(port, () -> {
            if (code == PHOTOS) documents.photos(urls, false);
            else documents.select(urls, code == FOLDER);
            return true;
        });
    }

    private void background(WebMessagePort port, Callable<Object> task) {
        io.execute(() -> {
            try { reply(port, task.call(), null); }
            catch (Exception error) { reply(port, null, error); }
        });
    }

    private void reply(WebMessagePort port, Object result, Exception error) {
        JSONObject response = new JSONObject();
        try {
            if (error == null) response.put("result", result);
            else response.put("error", error.getMessage() == null ? "Document operation failed." : error.getMessage());
        } catch (JSONException impossible) { throw new IllegalStateException(impossible); }
        String json = response.toString();
        runOnUiThread(() -> {
            if (bridge == port) port.postMessage(new WebMessage(json));
        });
    }

    private void updateShortcuts(JSONArray bindings) {
        shortcuts.clear();
        if (bindings == null) return;
        for (int i = 0; i < bindings.length(); i++) {
            JSONObject binding = bindings.optJSONObject(i);
            if (binding == null) continue;
            String chord = binding.optString("chord");
            if (!chord.matches("Mod\\+(Alt\\+)?(Shift\\+)?[!-~]")) continue;
            int modifiers = KeyEvent.META_CTRL_ON;
            if (chord.contains("+Alt+")) modifiers |= KeyEvent.META_ALT_ON;
            if (chord.contains("+Shift+")) modifiers |= KeyEvent.META_SHIFT_ON;
            shortcuts.put(chord, new KeyboardShortcutInfo(binding.optString("title"),
                          chord.charAt(chord.length() - 1), modifiers));
        }
    }

    @Override public void onProvideKeyboardShortcuts(List<KeyboardShortcutGroup> groups, Menu menu, int device) {
        if (!shortcuts.isEmpty()) groups.add(new KeyboardShortcutGroup("Damai", new ArrayList<>(shortcuts.values())));
    }

    @Override public boolean dispatchKeyShortcutEvent(KeyEvent event) {
        if (bridge != null && event.isCtrlPressed()) {
            int character = event.getUnicodeChar(0);
            for (Map.Entry<String, KeyboardShortcutInfo> entry : shortcuts.entrySet()) {
                KeyboardShortcutInfo info = entry.getValue();
                if (info.getBaseCharacter() != character || !event.hasModifiers(info.getModifiers())) continue;
                if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                    web.evaluateJavascript("window.dispatchEvent(new CustomEvent('damai:shortcut',{detail:" +
                                           JSONObject.quote(entry.getKey()) + "}))", null);
                }
                return true;
            }
        }
        return super.dispatchKeyShortcutEvent(event);
    }

    private void back() {
        web.evaluateJavascript("window.dispatchEvent(new Event('damai:back',{cancelable:true}))", allowed -> {
            if ("false".equals(allowed) || isDestroyed()) return;
            if (web.canGoBack()) web.goBack();
            else moveTaskToBack(true);
        });
    }

    @Override public void onBackPressed() { back(); }

    private boolean trustedPage() {
        String url = web.getUrl();
        return started && !isFinishing() && !isDestroyed() && bridge != null &&
            url != null && LocalSite.mainPage(Uri.parse(url));
    }

    @Override protected void onStart() {
        super.onStart();
        started = true;
    }

    @Override protected void onStop() {
        if (trustedPage()) web.evaluateJavascript("window.dispatchEvent(new Event('damai:capture-stop'))", null);
        started = false;
        permissions.cancel();
        super.onStop();
    }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        super.onRequestPermissionsResult(code, names, results);
        permissions.result(code);
    }

    private void discardCamera() {
        if (camera == null) return;
        revokeUriPermission(camera, JournalCamera.GRANT);
        JournalCamera.discard(this, camera);
        camera = null;
    }

    private void disconnect() {
        permissions.cancel();
        finishBackup(null);
        discardCamera();
        if (bridge != null) bridge.close();
        bridge = null;
        shortcuts.clear();
        pendingPicker = null;
    }

    @Override protected void onDestroy() {
        disconnect();
        io.execute(documents::close);
        io.shutdown();
        root.removeView(web);
        web.destroy();
        super.onDestroy();
    }
}
