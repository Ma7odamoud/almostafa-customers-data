import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.util.Properties;

/**
 * Runs on an Android emulator (app_process), with the same jTDS driver as the app, against a test
 * SQL Server: shows whether the phone's way of connecting works (plain and encrypted).
 * args: host port password mode...
 */
public class SqlCheck {
    public static void main(String[] a) throws Exception {
        Class.forName("net.sourceforge.jtds.jdbc.Driver");
        DriverManager.setLoginTimeout(20);
        Properties p = new Properties();
        p.setProperty("user", "sa");
        p.setProperty("password", a[2]);
        // same as the app: an existing writable folder for the driver's temp files
        p.setProperty("bufferDir", System.getProperty("sqlcheck.tmp", System.getProperty("java.io.tmpdir")));
        int failed = 0;
        for (int i = 3; i < a.length; i++) {
            // "app": the exact address the phone app builds from what is typed in «عنوان السيرفر»
            String url = a[i].equals("app")
                    ? com.almostafa.tailoring.JdbcUrl.build(" " + a[0] + " ، " + a[1] + "\u200f", "master")
                    : "jdbc:jtds:sqlserver://" + a[0] + ":" + a[1] + "/master;ssl=" + a[i] + ";loginTimeout=20;socketTimeout=90";
            try (Connection c = DriverManager.getConnection(url, p)) {
                ResultSet r = c.createStatement().executeQuery("SELECT encrypt_option FROM sys.dm_exec_connections WHERE session_id = @@SPID");
                r.next();
                System.out.println("SQLCHECK " + a[i] + " OK encrypt=" + r.getString(1));
            } catch (Throwable e) {
                failed++;
                System.out.println("SQLCHECK " + a[i] + " FAIL " + e);
                for (Throwable t = e.getCause(); t != null; t = t.getCause()) System.out.println("SQLCHECK   cause " + t);
            }
        }
        System.out.println("SQLCHECK DONE failed=" + failed);
    }
}
