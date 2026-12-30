package app.zsheng.damai;

import android.content.res.AssetManager;
import android.net.Uri;
import android.webkit.MimeTypeMap;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/** Serve APK assets locally. Only an explicitly configured HTTPS hub can use the network. */
final class LocalSite {
    static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final String CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; "
        + "worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
        + "media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' blob: data: "
        + "%s; manifest-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";

    private final AssetManager assets;
    private final String hub;
    private final String policy;

    LocalSite(AssetManager assets) {
        this.assets = assets;
        String origin = "";
        try (BufferedReader input = new BufferedReader(new InputStreamReader(assets.open("web/damai-hub.txt")))) {
            String configured = input.readLine();
            if (configured != null && configured.startsWith("https://")) origin = configured;
        } catch (IOException ignored) {
            // An absent configuration is always offline.
        }
        hub = origin;
        policy = String.format(Locale.ROOT, CSP, hub);
    }

    private static boolean local(Uri url) {
        return "https".equals(url.getScheme()) && "appassets.androidplatform.net".equals(url.getAuthority());
    }

    static boolean mainPage(Uri url) {
        return local(url) && ("/".equals(url.getPath()) || "/index.html".equals(url.getPath()));
    }

    WebResourceResponse serve(WebResourceRequest request) {
        Uri url = request.getUrl();
        if (!request.isForMainFrame() && !hub.isEmpty() &&
            hub.equals(url.getScheme() + "://" + url.getEncodedAuthority())) return null;
        String path = url.getPath();
        if (!local(url) || !"GET".equals(request.getMethod()) || path == null ||
             !path.startsWith("/") || path.contains("..") || path.contains("\\") ||
             path.contains("//") || path.indexOf('\0') >= 0) return missing();
        if (path.equals("/")) path = "/index.html";
        try {
            InputStream body = assets.open("web" + path);
            Map<String, String> headers = new HashMap<>();
            headers.put("Content-Security-Policy", policy);
            headers.put("Cache-Control", "no-store");
            headers.put("X-Content-Type-Options", "nosniff");
            headers.put("Referrer-Policy", "no-referrer");
            headers.put("Cross-Origin-Resource-Policy", "same-origin");
            return new WebResourceResponse(mime(path), null, 200, "OK", headers, body);
        } catch (IOException error) {
            return missing();
        }
    }

    static String mime(String path) {
        String extension = path.substring(path.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        switch (extension) {
            case "webmanifest": return "application/manifest+json";
            case "js": case "mjs": return "text/javascript";
            case "wasm": return "application/wasm";
            case "woff2": return "font/woff2";
            case "md": case "markdown": return "text/markdown";
            case "svg": return "image/svg+xml";
            case "zip": return "application/zip";
            case "html": return "text/html";
            case "css": return "text/css";
            default:
                String type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension);
                return type != null ? type : "application/octet-stream";
        }
    }

    private static WebResourceResponse missing() {
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
            new HashMap<>(), new ByteArrayInputStream(new byte[0]));
    }
}
