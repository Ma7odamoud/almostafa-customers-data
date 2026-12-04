package com.almostafa.tailoring;

import java.util.Properties;

/** Every way people type the server must give an address jTDS accepts, pointing at the right host/port/db. */
public class JdbcUrlTest {
    static int failed = 0;

    static void ok(String server, String db, String expected) {
        String url;
        try {
            url = JdbcUrl.build(server, db);
            new net.sourceforge.jtds.jdbc.Driver().getPropertyInfo(url, new Properties());
        } catch (Exception e) {
            failed++;
            System.out.println("FAIL [" + server + "] -> " + e.getMessage());
            return;
        }
        if (!url.equals("jdbc:jtds:sqlserver://" + expected + JdbcUrl.OPTIONS)) {
            failed++;
            System.out.println("FAIL [" + server + "] -> " + url + "  (expected " + expected + ")");
        } else System.out.println("ok   [" + server + "] -> " + url);
    }

    static void bad(String server, String db) {
        try {
            String url = JdbcUrl.build(server, db);
            failed++;
            System.out.println("FAIL [" + server + "] should be refused, got " + url);
        } catch (IllegalArgumentException e) {
            System.out.println("ok   [" + server + "] refused: " + e.getMessage().split("\n")[0]);
        }
    }

    public static void main(String[] a) {
        String h = "db84403.public.databaseasp.net";
        ok(h, "db84403", h + "/db84403");
        ok("  " + h + "  ", " db84403 ", h + "/db84403");
        ok(h + ",1433", "db84403", h + ":1433/db84403");
        ok(h + ", 1433", "db84403", h + ":1433/db84403");
        ok(h + " ,1433 ", "db84403", h + ":1433/db84403");
        ok(h + ":1433", "db84403", h + ":1433/db84403");
        ok(h + ":1433 ", "db84403", h + ":1433/db84403");
        ok(h + "،1433", "db84403", h + ":1433/db84403");
        ok(h + ",١٤٣٣", "db84403", h + ":1433/db84403");
        ok("‏" + h + "‏", "‏db84403", h + "/db84403");
        ok(h + " ,1433 ", "db84403", h + ":1433/db84403");
        ok("tcp:" + h + ",1433", "db84403", h + ":1433/db84403");
        ok("TCP:" + h, "db84403", h + "/db84403");
        ok("https://" + h + "/", "db84403", h + "/db84403");
        ok(h + ":", "db84403", h + "/db84403");
        ok(h + ",", "db84403", h + "/db84403");
        ok(h + ",abc", "db84403", h + "/db84403");
        ok(h + "\\SQLEXPRESS", "db84403", h + "/db84403;instance=SQLEXPRESS");
        ok("Server=tcp:" + h + ",1433;Database=db84403;User Id=db84403;Encrypt=True;", "", h + ":1433/db84403");
        ok("Data Source=" + h + ";Initial Catalog=db84403;", "", h + "/db84403");
        ok("Server=" + h + ";Database=other;", "db84403", h + "/db84403");
        ok("192.168.1.10", "AlmostafaStore", "192.168.1.10/AlmostafaStore");
        ok("SQL5110.site4now.net", "db_aa1234_store", "SQL5110.site4now.net/db_aa1234_store");
        bad("", "db84403");
        bad("   ", "db84403");
        bad("tcp:", "db84403");
        bad(h, "");
        bad("User Id=x;Password=y", "db84403");
        System.out.println("JDBCURL DONE failed=" + failed);
        if (failed > 0) System.exit(1);
    }
}
