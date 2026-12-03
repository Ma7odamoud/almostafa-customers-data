package com.almostafa.tailoring;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.Types;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Properties;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * الاتصال المباشر بقاعدة بيانات السيستم في السحابة (SQL Server) من الموبايل.
 *
 * - كلمة السر بتتحفظ متشفّرة بمفتاح من خزنة أندرويد (Android Keystore)، ومش بترجع للواجهة أبداً.
 * - التطبيق مش بيقدر يشغّل أي جملة: بس الجمل اللي بالاسم في الملف www/cloud_sql.json
 *   (بيكتب في صندوق الوارد app_inbox، وبيقرأ من شاشات العرض v_app_fabrics و v_app_orders والعملاء).
 */
@CapacitorPlugin(name = "CloudSql")
public class CloudSqlPlugin extends Plugin {

    private static final String PREFS = "almostafa_cloud";
    private static final String KEY_ALIAS = "almostafa_cloud_password";
    private static final Pattern PARAM = Pattern.compile("@([A-Za-z_][A-Za-z0-9_]*)");

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private JSONObject statements;

    // ------------------------------------------------------------------ settings
    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private JSObject publicConfig() {
        SharedPreferences p = prefs();
        JSObject o = new JSObject();
        String server = p.getString("server", "");
        String database = p.getString("database", "");
        String user = p.getString("user", "");
        boolean hasPassword = p.getString("password", null) != null;
        o.put("server", server);
        o.put("database", database);
        o.put("user", user);
        o.put("device", p.getString("device", "الموبايل"));
        o.put("hasPassword", hasPassword);
        o.put("configured", !server.isEmpty() && !database.isEmpty() && !user.isEmpty() && hasPassword);
        return o;
    }

    @PluginMethod
    public void getConfig(PluginCall call) {
        call.resolve(publicConfig());
    }

    @PluginMethod
    public void setConfig(PluginCall call) {
        String server = trim(call.getString("server"));
        String database = trim(call.getString("database"));
        String user = trim(call.getString("user"));
        String password = call.getString("password", "");
        String device = trim(call.getString("device"));
        if (server.isEmpty() || database.isEmpty() || user.isEmpty()) {
            call.reject("اكتب عنوان السيرفر واسم القاعدة واسم المستخدم.");
            return;
        }
        SharedPreferences.Editor e = prefs().edit();
        if (password != null && !password.isEmpty()) {
            try {
                e.putString("password", encrypt(password));
            } catch (Exception ex) {
                call.reject("تعذر حفظ كلمة السر بأمان على الموبايل ده.");
                return;
            }
        } else if (prefs().getString("password", null) == null) {
            call.reject("اكتب كلمة السر.");
            return;
        }
        e.putString("server", server);
        e.putString("database", database);
        e.putString("user", user);
        e.putString("device", device.isEmpty() ? "الموبايل" : (device.length() > 60 ? device.substring(0, 60) : device));
        e.apply();
        call.resolve(publicConfig());
    }

    @PluginMethod
    public void forget(PluginCall call) {
        prefs().edit().clear().apply();
        call.resolve(publicConfig());
    }

    // ------------------------------------------------------------------ running the named statements
    @PluginMethod
    public void run(PluginCall call) {
        final JSArray requests = call.getArray("requests");
        worker.execute(() -> {
            try {
                JSObject out = new JSObject();
                out.put("results", runAll(requests));
                call.resolve(out);
            } catch (CloudError ex) {
                call.reject(ex.getMessage());
            } catch (Exception ex) {
                call.reject(friendly(ex));
            }
        });
    }

    private JSONArray runAll(JSArray requests) throws Exception {
        if (requests == null || requests.length() == 0 || requests.length() > 200) throw new CloudError("طلب غير صالح.");
        JSONObject known = statements();
        SharedPreferences p = prefs();
        String server = p.getString("server", "");
        String database = p.getString("database", "");
        String user = p.getString("user", "");
        String stored = p.getString("password", null);
        if (server.isEmpty() || database.isEmpty() || user.isEmpty() || stored == null) {
            throw new CloudError("الاتصال بالسيستم لسه متظبطش. افتح شاشة «الاتصال بالسيستم» واكتب البيانات.");
        }

        // check every request before touching the network
        List<String> sqls = new ArrayList<>();
        List<JSONObject> paramsList = new ArrayList<>();
        for (int i = 0; i < requests.length(); i++) {
            JSONObject r = requests.getJSONObject(i);
            String name = r.optString("name", "");
            if (name.startsWith("_") || !known.has(name)) throw new CloudError("جملة غير مسموح بيها.");
            sqls.add(known.getString(name));
            JSONObject params = r.optJSONObject("params");
            paramsList.add(params == null ? new JSONObject() : params);
        }

        Class.forName("net.sourceforge.jtds.jdbc.Driver");
        DriverManager.setLoginTimeout(20);
        Properties props = new Properties();
        props.setProperty("user", user);
        props.setProperty("password", decrypt(stored));
        // jTDS keeps big results in temp files; on Android the default temp folder may not exist,
        // which fails every login with "The BUFFERDIR connection property is invalid"
        props.setProperty("bufferDir", getContext().getCacheDir().getAbsolutePath());
        JSONArray results = new JSONArray();
        try (Connection conn = DriverManager.getConnection(jdbcUrl(server, database), props)) {
            for (int i = 0; i < sqls.size(); i++) {
                results.put(execute(conn, sqls.get(i), paramsList.get(i)));
            }
        }
        return results;
    }

    private static JSONArray execute(Connection conn, String sql, JSONObject params) throws Exception {
        // the statements use @name; the driver wants ? in order
        List<String> names = new ArrayList<>();
        Matcher m = PARAM.matcher(sql);
        StringBuffer sb = new StringBuffer();
        while (m.find()) {
            names.add(m.group(1));
            m.appendReplacement(sb, "?");
        }
        m.appendTail(sb);
        for (Iterator<String> it = params.keys(); it.hasNext(); ) {
            String k = it.next();
            if (!names.contains(k)) throw new CloudError("طلب غير صالح.");
        }
        JSONArray rows = new JSONArray();
        try (PreparedStatement st = conn.prepareStatement(sb.toString())) {
            st.setQueryTimeout(60);
            for (int i = 0; i < names.size(); i++) {
                Object v = params.has(names.get(i)) ? params.get(names.get(i)) : JSONObject.NULL;
                if (v == JSONObject.NULL) st.setNull(i + 1, Types.NVARCHAR);
                else if (v instanceof Boolean) st.setBoolean(i + 1, (Boolean) v);
                else if (v instanceof Integer || v instanceof Long) st.setLong(i + 1, ((Number) v).longValue());
                else if (v instanceof Number) st.setDouble(i + 1, ((Number) v).doubleValue());
                else if (v instanceof String) st.setString(i + 1, (String) v);
                else throw new CloudError("طلب غير صالح.");
            }
            boolean isResult = st.execute();
            while (true) {
                if (isResult) {
                    try (ResultSet rs = st.getResultSet()) {
                        ResultSetMetaData md = rs.getMetaData();
                        while (rs.next()) {
                            JSONObject row = new JSONObject();
                            for (int c = 1; c <= md.getColumnCount(); c++) {
                                Object o = rs.getObject(c);
                                String col = md.getColumnLabel(c);
                                if (o == null) row.put(col, JSONObject.NULL);
                                else if (o instanceof BigDecimal) row.put(col, ((BigDecimal) o).doubleValue());
                                else if (o instanceof Number || o instanceof Boolean) row.put(col, o);
                                else row.put(col, o.toString());
                            }
                            rows.put(row);
                        }
                    }
                } else if (st.getUpdateCount() == -1) {
                    break;
                }
                isResult = st.getMoreResults();
            }
        }
        return rows;
    }

    /** "host" أو "host,port" أو "host\instance" زي ما السيستم بيكتبه. */
    static String jdbcUrl(String server, String database) {
        String host = server.trim();
        String extra = "";
        int comma = host.indexOf(',');
        if (comma >= 0) {
            extra = ":" + host.substring(comma + 1).trim();
            host = host.substring(0, comma).trim();
        } else {
            int slash = host.indexOf('\\');
            if (slash >= 0) {
                String instance = host.substring(slash + 1).trim();
                host = host.substring(0, slash).trim();
                return "jdbc:jtds:sqlserver://" + host + "/" + database + ";instance=" + instance + ";ssl=request;loginTimeout=20;socketTimeout=90";
            }
        }
        if (host.toLowerCase().startsWith("tcp:")) host = host.substring(4);
        return "jdbc:jtds:sqlserver://" + host + extra + "/" + database + ";ssl=request;loginTimeout=20;socketTimeout=90";
    }

    private JSONObject statements() throws Exception {
        if (statements != null) return statements;
        try (InputStream in = getContext().getAssets().open("public/cloud_sql.json")) {
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] b = new byte[8192];
            int n;
            while ((n = in.read(b)) > 0) buf.write(b, 0, n);
            statements = new JSONObject(new String(buf.toByteArray(), StandardCharsets.UTF_8));
        }
        return statements;
    }

    // ------------------------------------------------------------------ password encryption (Android Keystore)
    private static SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) return ((KeyStore.SecretKeyEntry) ks.getEntry(KEY_ALIAS, null)).getSecretKey();
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build());
        return g.generateKey();
    }

    private static String encrypt(String plain) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, key());
        byte[] iv = c.getIV();
        byte[] enc = c.doFinal(plain.getBytes(StandardCharsets.UTF_8));
        byte[] all = new byte[iv.length + enc.length];
        System.arraycopy(iv, 0, all, 0, iv.length);
        System.arraycopy(enc, 0, all, iv.length, enc.length);
        return Base64.encodeToString(all, Base64.NO_WRAP);
    }

    private static String decrypt(String stored) throws Exception {
        try {
            byte[] all = Base64.decode(stored, Base64.NO_WRAP);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, all, 0, 12));
            return new String(c.doFinal(all, 12, all.length - 12), StandardCharsets.UTF_8);
        } catch (Exception ex) {
            throw new CloudError("كلمة السر المحفوظة مش بتتفتح. اكتبها تاني من شاشة «الاتصال بالسيستم».");
        }
    }

    // ------------------------------------------------------------------ helpers
    private static String trim(String s) {
        return s == null ? "" : s.trim();
    }

    private static String friendly(Exception ex) {
        String msg = String.valueOf(ex.getMessage());
        String low = msg.toLowerCase();
        // the driver's own words, so a photo of the screen tells the exact reason
        StringBuilder why = new StringBuilder(ex.getClass().getSimpleName()).append(": ").append(msg);
        for (Throwable t = ex.getCause(); t != null && why.length() < 400; t = t.getCause()) why.append(" ← ").append(t);
        String detail = why.length() > 400 ? why.substring(0, 400) : why.toString();
        if (low.contains("login failed")) return "اسم المستخدم أو كلمة السر غلط.";
        if (low.contains("cannot open database")) return "اسم القاعدة غلط أو المستخدم مالوش صلاحية عليها.";
        if (low.contains("unknown host") || low.contains("unable to resolve"))
            return "عنوان السيرفر مش معروف. راجع «عنوان السيرفر» أو النت.\n(" + detail + ")";
        if (low.contains("network error") || low.contains("connect") || low.contains("timed out") || low.contains("ssl") || low.contains("handshake"))
            return "مفيش اتصال بالسيرفر دلوقتي. اتأكد من النت، وهيتبعت لوحده أول ما يرجع.\n(" + detail + ")";
        return "حصلت مشكلة في الاتصال بالسيستم: " + detail;
    }

    private static class CloudError extends Exception {
        CloudError(String m) {
            super(m);
        }
    }
}
