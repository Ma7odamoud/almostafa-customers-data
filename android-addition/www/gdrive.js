"use strict";

/**
 * تكامل Google OAuth 2.0 + Google Drive API v3 لنسخة الأندرويد.
 * - في تطبيق الأندرويد المستقل (Capacitor): يستخدم LoopbackOAuthPlugin + PKCE + حفظ refresh_token
 *   في Documents/المصطفي/.gdrive_token.json لتسجيل الدخول مرة واحدة فقط عبر متصفح الهاتف الرسمي.
 * - في المتصفح العادي: يستخدم Google Identity Services كبديل.
 */

(function () {
  const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
  const TOKEN_URL = "https://oauth2.googleapis.com/token";
  const DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files";
  const DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";
  const TOKEN_PATH = "المصطفي/.gdrive_token.json";

  let memToken = null;

  function cfg() {
    return window.ALMOSTAFA_CONFIG || {};
  }

  function isConfigured() {
    const cid = (cfg().GOOGLE_CLIENT_ID || "").trim();
    return Boolean(cid) && !cid.startsWith("YOUR_");
  }

  function getCapFs() {
    return window.Capacitor?.Plugins?.Filesystem || null;
  }

  function getLoopbackOAuth() {
    return window.Capacitor?.Plugins?.LoopbackOAuth || null;
  }

  async function loadStoredToken() {
    if (memToken) return memToken;
    const fs = getCapFs();
    if (!fs) return null;
    try {
      const res = await fs.readFile({
        path: TOKEN_PATH,
        directory: "DATA",
        encoding: "utf8",
      });
      if (res && res.data) {
        memToken = JSON.parse(res.data);
        return memToken;
      }
    } catch (_) {}
    return null;
  }

  async function saveStoredToken(tok) {
    memToken = tok;
    const fs = getCapFs();
    if (!fs) return;
    try {
      await fs.mkdir({ path: "المصطفي", directory: "DATA", recursive: true }).catch(() => {});
      await fs.writeFile({
        path: TOKEN_PATH,
        data: JSON.stringify(tok, null, 2),
        directory: "DATA",
        encoding: "utf8",
      });
    } catch (_) {}
  }

  function isSignedIn() {
    return Boolean(memToken && (memToken.access_token || memToken.refresh_token));
  }

  async function initTokenState() {
    await loadStoredToken();
  }

  async function logout() {
    memToken = null;
    const fs = getCapFs();
    if (fs) {
      try {
        await fs.deleteFile({ path: TOKEN_PATH, directory: "DATA" });
      } catch (_) {}
    }
  }

  function b64url(bytes) {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  async function sha256B64Url(str) {
    const data = new TextEncoder().encode(str);
    const hash = await crypto.subtle.digest("SHA-256", data);
    return b64url(new Uint8Array(hash));
  }

  const NETWORK_ERROR_MSG =
    "تعذر الاتصال بخوادم Google. تأكد من اتصال الهاتف بالإنترنت، ومن إيقاف «توفير البيانات» أو تقييد بيانات الخلفية لتطبيق المصطفي، ثم أعد المحاولة.";

  class NetworkError extends Error {}

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  /**
   * أندرويد يمنع غالباً اتصال التطبيقات الموجودة في الخلفية بالإنترنت (توفير البيانات / البطارية)،
   * وهذا يسبب خطأ: Unable to resolve host "oauth2.googleapis.com".
   * لذلك ننتظر حتى يعود التطبيق للواجهة قبل أي طلب شبكة بعد تسجيل الدخول من المتصفح.
   */
  function waitUntilVisible(timeoutMs = 10 * 60 * 1000) {
    if (document.visibilityState === "visible") return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        if (document.visibilityState !== "visible") return;
        document.removeEventListener("visibilitychange", done);
        clearTimeout(timer);
        // مهلة قصيرة حتى يستعيد النظام اتصال الشبكة للتطبيق
        setTimeout(resolve, 700);
      };
      const timer = setTimeout(() => {
        document.removeEventListener("visibilitychange", done);
        resolve();
      }, timeoutMs);
      document.addEventListener("visibilitychange", done);
    });
  }

  function isNetworkFailure(err) {
    const msg = String((err && err.message) || err || "");
    return (
      err instanceof TypeError ||
      /resolve host|hostname|network|failed to fetch|timeout|timed out|connect|unreachable|ENOTFOUND|SSL/i.test(msg)
    );
  }

  /** طلب POST مع إعادة المحاولة عند فشل الشبكة فقط (وليس عند رفض Google للطلب). */
  async function postFormWithRetry(url, params, attempts = 4) {
    let lastErr = null;
    for (let i = 0; i < attempts; i++) {
      await waitUntilVisible();
      try {
        return await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: params.toString(),
        });
      } catch (err) {
        lastErr = err;
        if (!isNetworkFailure(err)) throw err;
        await sleep(1500 * (i + 1));
      }
    }
    throw new NetworkError(`${NETWORK_ERROR_MSG}\n(${(lastErr && lastErr.message) || lastErr})`);
  }

  async function refreshAccessToken(refreshToken) {
    const body = new URLSearchParams({
      client_id: cfg().GOOGLE_CLIENT_ID.trim(),
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    });
    if ((cfg().GOOGLE_CLIENT_SECRET || "").trim()) {
      body.set("client_secret", cfg().GOOGLE_CLIENT_SECRET.trim());
    }
    const res = await postFormWithRetry(TOKEN_URL, body, 2);
    if (!res.ok) {
      throw new Error("انتهت صلاحية جلسة Google، يرجى تسجيل الدخول مرة أخرى.");
    }
    const data = await res.json();
    const tok = {
      access_token: data.access_token,
      refresh_token: data.refresh_token || refreshToken,
      expires_at: Date.now() + Number(data.expires_in || 3600) * 1000,
    };
    await saveStoredToken(tok);
    return tok.access_token;
  }

  async function nativeLoopbackSignIn() {
    const plugin = getLoopbackOAuth();
    const verifierBytes = new Uint8Array(32);
    crypto.getRandomValues(verifierBytes);
    const verifier = b64url(verifierBytes);
    const challenge = await sha256B64Url(verifier);

    const stateBytes = new Uint8Array(16);
    crypto.getRandomValues(stateBytes);
    const state = b64url(stateBytes);

    const params = new URLSearchParams({
      client_id: cfg().GOOGLE_CLIENT_ID.trim(),
      response_type: "code",
      scope: cfg().DRIVE_SCOPE || "https://www.googleapis.com/auth/drive.file",
      code_challenge: challenge,
      code_challenge_method: "S256",
      access_type: "offline",
      prompt: "consent",
      state,
    });

    const result = await plugin.authorize({
      authBaseUrl: AUTH_URL,
      queryWithoutRedirect: params.toString(),
      expectedState: state,
    });

    if (!result || !result.code || !result.redirectUri) {
      throw new Error("تم إلغاء تسجيل الدخول إلى Google.");
    }

    const tokenBody = new URLSearchParams({
      client_id: cfg().GOOGLE_CLIENT_ID.trim(),
      code: result.code,
      code_verifier: verifier,
      redirect_uri: result.redirectUri,
      grant_type: "authorization_code",
    });
    if ((cfg().GOOGLE_CLIENT_SECRET || "").trim()) {
      tokenBody.set("client_secret", cfg().GOOGLE_CLIENT_SECRET.trim());
    }

    // الكود صالح لعدة دقائق: ننتظر عودة المستخدم للتطبيق ثم نستبدله بالتوكن مع إعادة المحاولة.
    const res = await postFormWithRetry(TOKEN_URL, tokenBody, 5);
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`فشل إتمام المصادقة مع Google (${res.status}): ${txt}`);
    }
    const data = await res.json();
    const tok = {
      access_token: data.access_token,
      refresh_token: data.refresh_token || "",
      expires_at: Date.now() + Number(data.expires_in || 3600) * 1000,
    };
    await saveStoredToken(tok);
    return tok.access_token;
  }

  async function ensureAccessToken(interactive = true) {
    if (!isConfigured()) {
      throw new Error("معرّف Google Client ID غير مضاف.");
    }
    const tok = await loadStoredToken();
    if (tok && tok.access_token && (tok.expires_at || 0) > Date.now() + 60000) {
      return tok.access_token;
    }
    if (tok && tok.refresh_token) {
      try {
        return await refreshAccessToken(tok.refresh_token);
      } catch (err) {
        // انقطاع الإنترنت لا يعني انتهاء الجلسة: لا نطلب تسجيل دخول جديد في هذه الحالة.
        if (err instanceof NetworkError) throw err;
      }
    }

    if (!interactive) {
      throw new Error("يلزم تسجيل الدخول أولاً.");
    }

    if (getLoopbackOAuth()) {
      return nativeLoopbackSignIn();
    }

    if (window.Capacitor?.isNativePlatform?.()) {
      // جوجل تمنع تسجيل الدخول من داخل WebView، فلا فائدة من Google Identity Services هنا.
      throw new Error(
        "إضافة تسجيل الدخول (LoopbackOAuth) غير موجودة في هذا الإصدار من التطبيق. أعد بناء الـ APK من GitHub Actions."
      );
    }

    if (!window.google?.accounts?.oauth2) {
      throw new Error("تعذر تحميل خدمة تسجيل الدخول من Google.");
    }
    return new Promise((resolve, reject) => {
      const tc = window.google.accounts.oauth2.initTokenClient({
        client_id: cfg().GOOGLE_CLIENT_ID.trim(),
        scope: cfg().DRIVE_SCOPE || "https://www.googleapis.com/auth/drive.file",
        callback: async (resp) => {
          if (resp.error) {
            reject(new Error(`فشل تسجيل الدخول إلى Google: ${resp.error}`));
            return;
          }
          const t = {
            access_token: resp.access_token,
            refresh_token: "",
            expires_at: Date.now() + Number(resp.expires_in || 3600) * 1000,
          };
          await saveStoredToken(t);
          resolve(t.access_token);
        },
      });
      tc.requestAccessToken({ prompt: "consent" });
    });
  }

  async function driveFetch(url, options = {}, interactive = true) {
    const token = await ensureAccessToken(interactive);
    await waitUntilVisible();
    let res;
    try {
      res = await fetch(url, {
        ...options,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(options.headers || {}),
        },
      });
    } catch (err) {
      if (isNetworkFailure(err)) {
        throw new NetworkError(`${NETWORK_ERROR_MSG}\n(${err.message || err})`);
      }
      throw err;
    }
    if (res.status === 401 && memToken) {
      // التوكن انتهى قبل موعده: نجبر التحديث في المحاولة القادمة
      memToken.expires_at = 0;
    }
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`خطأ من Google Drive (${res.status}): ${txt}`);
    }
    return res;
  }

  async function findOrCreateFolder(interactive = true) {
    const folderName = cfg().DRIVE_FOLDER_NAME || "المصطفي";
    const q = encodeURIComponent(
      `name='${folderName}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
    );
    const res = await driveFetch(
      `${DRIVE_FILES_URL}?q=${q}&fields=files(id,name)&pageSize=10`,
      {},
      interactive
    );
    const data = await res.json();
    if (data.files && data.files.length > 0) return data.files[0].id;

    const createRes = await driveFetch(
      DRIVE_FILES_URL,
      {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          name: folderName,
          mimeType: "application/vnd.google-apps.folder",
        }),
      },
      interactive
    );
    const created = await createRes.json();
    return created.id;
  }

  async function uploadMultipart(metadata, jsonString, fileId = null, interactive = true) {
    const boundary = "almostafa_" + Math.random().toString(16).slice(2);
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      JSON.stringify(metadata) +
      `\r\n--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      jsonString +
      `\r\n--${boundary}--`;

    const url = fileId
      ? `${DRIVE_UPLOAD_URL}/${encodeURIComponent(fileId)}?uploadType=multipart&fields=id,name,modifiedTime`
      : `${DRIVE_UPLOAD_URL}?uploadType=multipart&fields=id,name,modifiedTime`;

    const res = await driveFetch(
      url,
      {
        method: fileId ? "PATCH" : "POST",
        headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
        body,
      },
      interactive
    );
    return res.json();
  }

  async function uploadBackup(filename, jsonString) {
    const folderId = await findOrCreateFolder(true);
    return uploadMultipart({ name: filename, parents: [folderId] }, jsonString, null, true);
  }

  async function listBackups() {
    const folderId = await findOrCreateFolder(true);
    const q = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
    const res = await driveFetch(
      `${DRIVE_FILES_URL}?q=${q}&orderBy=modifiedTime desc&fields=files(id,name,modifiedTime,size)&pageSize=50`,
      {},
      true
    );
    const data = await res.json();
    return data.files || [];
  }

  async function downloadFileJson(fileId, interactive = true) {
    const res = await driveFetch(
      `${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}?alt=media`,
      {},
      interactive
    );
    return res.json();
  }

  async function syncWithDrive(localDb, interactive = false) {
    const folderId = await findOrCreateFolder(interactive);
    const syncName = cfg().SYNC_FILE_NAME || "almostafa-sync.json";
    const q = encodeURIComponent(
      `name='${syncName}' and '${folderId}' in parents and trashed=false`
    );
    const res = await driveFetch(
      `${DRIVE_FILES_URL}?q=${q}&fields=files(id,name,modifiedTime)&pageSize=5`,
      {},
      interactive
    );
    const listData = await res.json();
    const syncFile = (listData.files && listData.files[0]) || null;

    if (syncFile) {
      let remoteDb = null;
      try {
        const rawRemote = await downloadFileJson(syncFile.id, interactive);
        remoteDb = window.AlMostafaDB.validateAndNormalizeData(rawRemote);
      } catch (_) {
        remoteDb = null;
      }

      const merged = remoteDb
        ? window.AlMostafaDB.mergeDatabases(localDb, remoteDb)
        : localDb;

      const mergedJson = JSON.stringify(merged, null, 2);
      const remoteJson = remoteDb ? JSON.stringify(remoteDb, null, 2) : "";
      if (mergedJson !== remoteJson) {
        await uploadMultipart({ name: syncName }, mergedJson, syncFile.id, interactive);
      }
      return merged;
    }

    const mergedJson = JSON.stringify(localDb, null, 2);
    await uploadMultipart({ name: syncName, parents: [folderId] }, mergedJson, null, interactive);
    return localDb;
  }

  window.AlMostafaDrive = {
    isConfigured,
    isSignedIn,
    initTokenState,
    logout,
    ensureAccessToken,
    uploadBackup,
    listBackups,
    downloadFileJson,
    syncWithDrive,
  };
})();
