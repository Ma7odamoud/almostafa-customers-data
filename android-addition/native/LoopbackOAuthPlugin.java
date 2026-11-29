package com.almostafa.tailoring;

import android.content.Intent;
import android.net.Uri;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;

/**
 * تسجيل الدخول إلى Google عبر متصفح الهاتف الرسمي (Google تمنع تسجيل الدخول من داخل WebView).
 * يفتح خادماً محلياً على 127.0.0.1 بمنفذ عشوائي، ويستقبل كود المصادقة من Google ثم يعيده إلى JavaScript.
 * تبادل الكود بالتوكن يتم في gdrive.js بعد عودة التطبيق للواجهة (لأن أندرويد قد يمنع إنترنت الخلفية).
 *
 * يتطلب نوع عميل OAuth في Google Cloud: "Desktop app" (وليس Web application).
 */
@CapacitorPlugin(name = "LoopbackOAuth")
public class LoopbackOAuthPlugin extends Plugin {

    private static final int TIMEOUT_MS = 5 * 60 * 1000;
    private static final String RETURN_SCHEME = "almostafa";

    private volatile ServerSocket activeServer;

    @PluginMethod
    public void authorize(PluginCall call) {
        final String authBaseUrl = call.getString("authBaseUrl");
        final String query = call.getString("queryWithoutRedirect");
        final String expectedState = call.getString("expectedState");
        if (authBaseUrl == null || query == null || expectedState == null) {
            call.reject("Missing OAuth parameters");
            return;
        }

        closeActiveServer();

        final ServerSocket server;
        try {
            server = new ServerSocket(0, 5, InetAddress.getByName("127.0.0.1"));
            server.setSoTimeout(TIMEOUT_MS);
        } catch (Exception e) {
            call.reject("تعذر تشغيل خادم تسجيل الدخول المحلي: " + e.getMessage());
            return;
        }
        activeServer = server;

        final String redirectUri = "http://127.0.0.1:" + server.getLocalPort() + "/oauth/callback";
        final String fullUrl = authBaseUrl + "?" + query + "&redirect_uri=" + Uri.encode(redirectUri);

        new Thread(() -> waitForCallback(call, server, redirectUri, expectedState), "LoopbackOAuth").start();

        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(fullUrl));
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(intent);
        } catch (Exception e) {
            closeActiveServer();
            call.reject("تعذر فتح متصفح الهاتف: " + e.getMessage());
        }
    }

    private void waitForCallback(PluginCall call, ServerSocket server, String redirectUri, String expectedState) {
        try {
            long deadline = System.currentTimeMillis() + TIMEOUT_MS;
            while (System.currentTimeMillis() < deadline) {
                Socket socket;
                try {
                    socket = server.accept();
                } catch (SocketTimeoutException te) {
                    break;
                }
                try {
                    socket.setSoTimeout(10000);
                    BufferedReader reader = new BufferedReader(
                            new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8));
                    String requestLine = reader.readLine();
                    if (requestLine == null) continue;
                    String[] parts = requestLine.split(" ");
                    if (parts.length < 2) continue;
                    Uri uri = Uri.parse("http://127.0.0.1" + parts[1]);

                    if (!"/oauth/callback".equals(uri.getPath())) {
                        respond(socket, 404, "<p>Not found</p>");
                        continue;
                    }

                    String error = uri.getQueryParameter("error");
                    String code = uri.getQueryParameter("code");
                    String state = uri.getQueryParameter("state");

                    if (!expectedState.equals(state)) {
                        respond(socket, 400, page("تعذر إتمام تسجيل الدخول (رمز الأمان غير مطابق). عد إلى التطبيق وحاول مرة أخرى."));
                        call.reject("عدم تطابق رمز الأمان (state).");
                        return;
                    }
                    if (error != null || code == null) {
                        respond(socket, 200, page("تم إلغاء تسجيل الدخول. يمكنك العودة إلى التطبيق."));
                        call.reject("فشل تسجيل الدخول إلى Google: " + (error != null ? error : "تم الإلغاء"));
                        return;
                    }

                    respond(socket, 200, page("تم تسجيل الدخول بنجاح! جاري العودة إلى برنامج المصطفي..."));
                    bringAppToFront();

                    JSObject ret = new JSObject();
                    ret.put("code", code);
                    ret.put("redirectUri", redirectUri);
                    call.resolve(ret);
                    return;
                } finally {
                    try { socket.close(); } catch (Exception ignored) {}
                }
            }
            call.reject("انتهت مهلة تسجيل الدخول إلى Google (5 دقائق).");
        } catch (Exception e) {
            call.reject("خطأ أثناء تسجيل الدخول: " + e.getMessage());
        } finally {
            try { server.close(); } catch (Exception ignored) {}
            if (activeServer == server) activeServer = null;
        }
    }

    private void bringAppToFront() {
        try {
            Intent intent = new Intent(getContext(), MainActivity.class);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            getContext().startActivity(intent);
        } catch (Exception ignored) {
            // أندرويد 10+ قد يمنع ذلك من الخلفية؛ صفحة المتصفح فيها زر للعودة.
        }
    }

    private void closeActiveServer() {
        ServerSocket s = activeServer;
        activeServer = null;
        if (s != null) {
            try { s.close(); } catch (Exception ignored) {}
        }
    }

    private static String page(String message) {
        String pkg = "com.almostafa.tailoring";
        String back = "intent://oauth-done#Intent;scheme=" + RETURN_SCHEME + ";package=" + pkg + ";end";
        return "<!doctype html><html lang=\"ar\" dir=\"rtl\"><head><meta charset=\"utf-8\">"
                + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
                + "<title>المصطفي</title></head>"
                + "<body style=\"font-family:sans-serif;background:#0e1a2b;color:#f8f5ec;display:flex;"
                + "align-items:center;justify-content:center;min-height:100vh;margin:0;\">"
                + "<div style=\"background:#16263d;border:2px solid #c9a227;border-radius:14px;padding:28px;"
                + "text-align:center;max-width:420px;margin:16px;\">"
                + "<h2 style=\"color:#c9a227;margin-top:0;\">المصطفي</h2>"
                + "<p style=\"font-size:18px;line-height:1.7;\">" + message + "</p>"
                + "<a href=\"" + back + "\" style=\"display:inline-block;margin-top:12px;padding:12px 22px;"
                + "background:#c9a227;color:#0e1a2b;border-radius:10px;font-weight:bold;text-decoration:none;\">"
                + "العودة إلى التطبيق</a>"
                + "</div><script>setTimeout(function(){location.href=\"" + back + "\";},600);</script>"
                + "</body></html>";
    }

    private static void respond(Socket socket, int status, String html) throws Exception {
        byte[] body = html.getBytes(StandardCharsets.UTF_8);
        String reason = status == 200 ? "OK" : (status == 404 ? "Not Found" : "Bad Request");
        String headers = "HTTP/1.1 " + status + " " + reason + "\r\n"
                + "Content-Type: text/html; charset=utf-8\r\n"
                + "Content-Length: " + body.length + "\r\n"
                + "Connection: close\r\n\r\n";
        OutputStream out = socket.getOutputStream();
        out.write(headers.getBytes(StandardCharsets.US_ASCII));
        out.write(body);
        out.flush();
    }
}
