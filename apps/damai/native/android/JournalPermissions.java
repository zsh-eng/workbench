package app.zsheng.damai;

import android.Manifest;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import java.util.function.BooleanSupplier;

/** Foreground only, for the packaged page. Never persist a WebView permission. */
final class JournalPermissions extends WebChromeClient {
    static final int AUDIO = 21, LOCATION = 22;
    private final DamaiActivity activity;
    private final BooleanSupplier trusted;
    private PermissionRequest audio;
    private GeolocationPermissions.Callback location;
    private String origin;
    private int prompt;

    JournalPermissions(DamaiActivity activity, BooleanSupplier trusted) {
        this.activity = activity;
        this.trusted = trusted;
    }

    @Override public void onReceivedTitle(WebView view, String title) {
        activity.setTitle(title);
    }

    @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
        String[] types = params.getAcceptTypes();
        return prompt == 0 && trusted.getAsBoolean() && view.hasWindowFocus() &&
            params.getMode() == FileChooserParams.MODE_OPEN && !params.isCaptureEnabled() &&
            types != null && types.length == 1 && "application/x-tar".equals(types[0]) &&
            activity.pickJournalBackup(callback);
    }

    private boolean eligible(String source) {
        return prompt == 0 && trusted.getAsBoolean() && activity.hasWindowFocus() &&
            (LocalSite.ORIGIN.equals(source) || (LocalSite.ORIGIN + "/").equals(source));
    }

    @Override public void onPermissionRequest(PermissionRequest request) {
        String[] resources = request.getResources();
        if (!eligible(request.getOrigin().toString()) || resources.length != 1 ||
            !PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resources[0])) {
            request.deny();
            return;
        }
        audio = request;
        ask(AUDIO, Manifest.permission.RECORD_AUDIO);
    }

    @Override public void onPermissionRequestCanceled(PermissionRequest request) {
        if (audio == request) audio = null;
    }

    @Override public void onGeolocationPermissionsShowPrompt(String source, GeolocationPermissions.Callback callback) {
        if (!eligible(source)) {
            callback.invoke(source, false, false);
            return;
        }
        origin = source;
        location = callback;
        // Android 12+ offers Approximate when both permissions are requested.
        ask(LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION);
    }

    @Override public void onGeolocationPermissionsHidePrompt() {
        location = null;
    }

    private boolean allowed(int code) {
        String permission = code == AUDIO ? Manifest.permission.RECORD_AUDIO : Manifest.permission.ACCESS_COARSE_LOCATION;
        return activity.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    private void ask(int code, String... permissions) {
        prompt = code;
        if (allowed(code)) {
            result(code);
            return;
        }
        try {
            activity.requestPermissions(permissions, code);
        } catch (RuntimeException error) {
            prompt = 0;
            cancel();
        }
    }

    void result(int code) {
        if (code != prompt || prompt == 0) return;
        prompt = 0;
        boolean grant = trusted.getAsBoolean() && allowed(code);
        if (audio != null) {
            PermissionRequest request = audio;
            audio = null;
            if (grant) request.grant(new String[] { PermissionRequest.RESOURCE_AUDIO_CAPTURE });
            else request.deny();
        }
        if (location != null) {
            GeolocationPermissions.Callback callback = location;
            location = null;
            callback.invoke(origin, grant, false);
        }
    }

    void cancel() {
        // Leave an OS prompt reserved until its delayed result arrives, so
        // navigation cannot apply that result to a newer page's request.
        if (audio != null) audio.deny();
        if (location != null) location.invoke(origin, false, false);
        audio = null;
        location = null;
    }
}
