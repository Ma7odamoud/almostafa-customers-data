package com.almostafa.tailoring;

/**
 * Builds the jTDS address from «عنوان السيرفر» and «اسم القاعدة» as people type them on a phone.
 * Accepted, the same as the desktop: host, host,port, host:port, tcp:host,port, host\instance,
 * or a whole connection string (Server=...;Database=...). Spaces, invisible direction marks from an
 * Arabic keyboard, the Arabic comma and Arabic digits are cleaned, so jTDS never sees a malformed address.
 */
public final class JdbcUrl {
    private JdbcUrl() {}

    public static final String OPTIONS = ";ssl=request;loginTimeout=20;socketTimeout=90";

    public static String build(String server, String database) {
        String s = clean(server).replace('،', ',').replace('؛', ';');
        String db = noMarks(database).trim();

        // a whole connection string pasted in the server box
        if (s.contains("=")) {
            String found = null;
            for (String part : s.split(";")) {
                int eq = part.indexOf('=');
                if (eq <= 0) continue;
                String key = part.substring(0, eq).toLowerCase().replace(" ", "");
                String val = part.substring(eq + 1);
                if (key.equals("server") || key.equals("datasource") || key.equals("address") || key.equals("addr") || key.equals("networkaddress")) found = val;
                else if ((key.equals("database") || key.equals("initialcatalog")) && db.isEmpty()) db = val.trim();
            }
            if (found == null) throw new IllegalArgumentException(badServer(server));
            s = found;
        }

        s = s.replaceFirst("(?i)^[a-z]+://", "");          // https://host
        s = s.replaceFirst("(?i)^(tcp|np|lpc|admin):", ""); // tcp:host
        int slash = s.indexOf('/');
        if (slash >= 0) s = s.substring(0, slash);           // host/anything
        int semi = s.indexOf(';');
        if (semi >= 0) s = s.substring(0, semi);

        String port = "";
        int comma = s.lastIndexOf(',');
        if (comma >= 0) {
            port = s.substring(comma + 1);
            s = s.substring(0, comma);
        } else if (s.indexOf(':') >= 0 && s.indexOf(':') == s.lastIndexOf(':')) {
            port = s.substring(s.indexOf(':') + 1);
            s = s.substring(0, s.indexOf(':'));
        }
        port = digits(port);

        String instance = "";
        int bs = s.indexOf('\\');
        if (bs >= 0) {
            instance = s.substring(bs + 1);
            s = s.substring(0, bs);
        }
        if (s.endsWith(".")) s = s.substring(0, s.length() - 1);
        if (s.isEmpty() || s.contains(":")) throw new IllegalArgumentException(badServer(server));

        int dbSemi = db.indexOf(';');
        if (dbSemi >= 0) db = db.substring(0, dbSemi);
        if (db.isEmpty()) throw new IllegalArgumentException("اكتب «اسم القاعدة».");

        StringBuilder url = new StringBuilder("jdbc:jtds:sqlserver://").append(s);
        if (!port.isEmpty() && instance.isEmpty()) url.append(':').append(port);
        url.append('/').append(db);
        if (!instance.isEmpty()) url.append(";instance=").append(instance);
        return url.append(OPTIONS).toString();
    }

    /** Drops spaces of every kind and invisible format characters (RTL/LTR marks, zero-width spaces). */
    static String clean(String v) {
        if (v == null) return "";
        StringBuilder b = new StringBuilder(v.length());
        for (int i = 0; i < v.length(); i++) {
            char c = v.charAt(i);
            if (Character.isWhitespace(c) || Character.isSpaceChar(c) || Character.getType(c) == Character.FORMAT) continue;
            b.append(c);
        }
        return b.toString();
    }

    /** Database names may have inner spaces: only the invisible marks go. */
    static String noMarks(String v) {
        if (v == null) return "";
        StringBuilder b = new StringBuilder(v.length());
        for (int i = 0; i < v.length(); i++) {
            char c = v.charAt(i);
            if (Character.getType(c) == Character.FORMAT) continue;
            b.append(Character.isSpaceChar(c) ? ' ' : c);
        }
        return b.toString();
    }

    /** Keeps the port's digits, Arabic digits included; anything that is not a number means "default port". */
    private static String digits(String v) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < v.length(); i++) {
            int d = Character.digit(v.charAt(i), 10);
            if (d < 0) return "";
            b.append(d);
        }
        return b.length() > 5 ? "" : b.toString();
    }

    private static String badServer(String raw) {
        // a pasted connection string can hold the password: it is never shown back
        String shown = raw == null || raw.contains("=") ? "" : ": " + raw.trim();
        return "«عنوان السيرفر» مكتوب بشكل مش مفهوم" + shown + "\nاكتبه زي ما هو في الكمبيوتر، مثلاً: sql.example.com أو sql.example.com,1433";
    }
}
