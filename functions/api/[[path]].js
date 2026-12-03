import { PDFDocument } from 'pdf-lib';

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers }
});
const now = () => new Date().toISOString();
const codePattern = /^[A-HJ-NP-Z2-9]{7}$/;

function base64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}
function fromBase64url(s) {
  const raw = atob(s.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - s.length % 4) % 4));
  return Uint8Array.from(raw, ch => ch.charCodeAt(0));
}
async function hmac(secret, value) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value)));
}
async function sha256(value) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}
async function issueSession(env, authSessionToken, hwid) {
  const sid = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const exp = Date.now() + 8 * 60 * 60 * 1000;
  await env.DB.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?').bind(now()).run();
  await env.DB.prepare('INSERT INTO admin_sessions (sid_hash, auth_session_token, hwid, expires_at) VALUES (?, ?, ?, ?)')
    .bind(base64url(await sha256(sid)), authSessionToken, hwid, new Date(exp).toISOString()).run();
  const body = base64url(new TextEncoder().encode(JSON.stringify({ sid, exp })));
  return `${body}.${base64url(await hmac(env.SESSION_SECRET, body))}`;
}
async function validSession(request, env) {
  const token = request.headers.get('cookie')?.split(';').map(x => x.trim()).find(x => x.startsWith('emis_admin='))?.slice('emis_admin='.length);
  if (!token || !env.SESSION_SECRET || !env.AUTHGLASS_ENDPOINT) return false;
  const [body, signature, extra] = token.split('.');
  if (!body || !signature || extra) return false;
  try {
    const expected = await hmac(env.SESSION_SECRET, body);
    const received = fromBase64url(signature);
    if (expected.length !== received.length) return false;
    let mismatch = 0;
    for (let i = 0; i < expected.length; i++) mismatch |= expected[i] ^ received[i];
    if (mismatch) return false;
    const session = JSON.parse(new TextDecoder().decode(fromBase64url(body)));
    if (!session.sid || session.exp <= Date.now()) return false;
    const row = await env.DB.prepare('SELECT sid_hash, auth_session_token, hwid, expires_at FROM admin_sessions WHERE sid_hash = ?')
      .bind(base64url(await sha256(session.sid))).first();
    if (!row || row.expires_at <= now()) return false;
    let response;
    try {
      response = await fetch(`${env.AUTHGLASS_ENDPOINT.replace(/\/$/, '')}/verify-user`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ session_token: row.auth_session_token, hwid: row.hwid })
      });
    } catch { return null; }
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.success !== true) {
      await env.DB.prepare('DELETE FROM admin_sessions WHERE sid_hash = ?').bind(row.sid_hash).run();
      return false;
    }
    await env.DB.prepare('UPDATE admin_sessions SET expires_at = ? WHERE sid_hash = ?')
      .bind(new Date(session.exp).toISOString(), row.sid_hash).run();
    return true;
  } catch { return false; }
}
async function secureEqual(a, b) {
  const [x, y] = await Promise.all([crypto.subtle.digest('SHA-256', new TextEncoder().encode(a)), crypto.subtle.digest('SHA-256', new TextEncoder().encode(b))]);
  const aa = new Uint8Array(x), bb = new Uint8Array(y);
  let mismatch = 0;
  for (let i = 0; i < aa.length; i++) mismatch |= aa[i] ^ bb[i];
  return mismatch === 0;
}
async function rateLimit(request, env, scope, maximum, windowSeconds = 900) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${scope}:${ip}`)));
  const bucket = `${scope}:${base64url(digest).slice(0, 24)}`;
  const windowStart = Math.floor(Date.now() / (windowSeconds * 1000)) * windowSeconds;
  const row = await env.DB.prepare('INSERT INTO rate_limits(bucket, window_start, hits) VALUES (?, ?, 1) ON CONFLICT(bucket, window_start) DO UPDATE SET hits = hits + 1 RETURNING hits')
    .bind(bucket, windowStart).first();
  if ((row?.hits || 0) > maximum) return false;
  await env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(windowStart - 3600).run();
  return true;
}
function requireSameOrigin(request) {
  const origin = request.headers.get('origin');
  return !origin || origin === new URL(request.url).origin;
}
async function getRecord(env, code) {
  return env.DB.prepare('SELECT code, values_json, labels_json, pdf_key, created_at, updated_at, edited_by, edit_count FROM applications WHERE code = ?')
    .bind(code).first();
}
async function deriveDriveKey(secret) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${secret}|emis-drive-token-v1`));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
async function encryptDriveToken(secret, token) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveDriveKey(secret);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(token)));
  const packed = new Uint8Array(iv.length + cipher.length);
  packed.set(iv); packed.set(cipher, iv.length);
  return base64url(packed);
}
async function decryptDriveToken(secret, encoded) {
  const packed = fromBase64url(encoded), iv = packed.slice(0, 12), cipher = packed.slice(12);
  const key = await deriveDriveKey(secret);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
  return new TextDecoder().decode(plain);
}
async function driveConfig(env) {
  return env.DB.prepare('SELECT refresh_token_enc, folder_id FROM drive_config WHERE id = 1').first();
}
async function driveAccessToken(env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.SESSION_SECRET) throw new Error('إعداد ربط Google Drive غير مكتمل.');
  const config = await driveConfig(env);
  if (!config?.refresh_token_enc) throw new Error('اربط Google Drive من لوحة الأدمن أولاً.');
  const refreshToken = await decryptDriveToken(env.SESSION_SECRET, config.refresh_token_enc);
  const body = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, refresh_token: refreshToken, grant_type: 'refresh_token' });
  const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.access_token) throw new Error('تعذر تجديد اتصال Google Drive. أعد ربط الحساب من لوحة الأدمن.');
  return result.access_token;
}
async function driveUpload(env, existingId, bytes, code) {
  const config = await driveConfig(env);
  if (!config?.folder_id) throw new Error('مجلد Google Drive غير مربوط.');
  const accessToken = await driveAccessToken(env);
  const endpoint = new URL(existingId ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingId)}` : 'https://www.googleapis.com/upload/drive/v3/files');
  endpoint.searchParams.set('uploadType', 'resumable');
  const metadata = existingId ? {} : { name: `EMIS-${code}.pdf`, mimeType: 'application/pdf', parents: [config.folder_id] };
  const start = await fetch(endpoint, {
    method: existingId ? 'PATCH' : 'POST',
    headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': 'application/pdf', 'x-upload-content-length': String(bytes.length) },
    body: JSON.stringify(metadata)
  });
  const uploadUrl = start.headers.get('location');
  if (!start.ok || !uploadUrl) throw new Error('تعذر بدء رفع ملف الطالب إلى Google Drive.');
  const finish = await fetch(uploadUrl, { method: 'PUT', headers: { 'content-type': 'application/pdf' }, body: bytes });
  const result = await finish.json().catch(() => ({}));
  if (!finish.ok || !result.id) throw new Error('تعذر حفظ ملف الطالب في Google Drive.');
  return result.id;
}
async function driveDownload(env, fileId) {
  if (!fileId) throw new Error('معرّف ملف PDF غير موجود.');
  const token = await driveAccessToken(env);
  const response = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, { headers: { authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error('تعذر تنزيل PDF من Google Drive.');
  return new Uint8Array(await response.arrayBuffer());
}
async function driveDelete(env, fileId) {
  if (!fileId) return;
  const token = await driveAccessToken(env);
  await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } });
}
function parseRecord(row) {
  return {
    code: row.code,
    values: JSON.parse(row.values_json),
    labels: JSON.parse(row.labels_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    editedBy: row.edited_by,
    editCount: row.edit_count
  };
}
async function readForm(request, maxBytes) {
  const data = await request.formData();
  const raw = data.get('payload');
  const file = data.get('pdf');
  if (typeof raw !== 'string' || !file || typeof file.arrayBuffer !== 'function') throw new Error('بيانات الحفظ غير مكتملة.');
  const payload = JSON.parse(raw);
  if (file.size < 1000 || file.size > maxBytes || file.type !== 'application/pdf') throw new Error('حجم أو نوع ملف PDF غير مقبول.');
  return { payload, bytes: new Uint8Array(await file.arrayBuffer()) };
}
async function makeAdminPdf(env, fileId, firstPageBytes) {
  const oldBytes = await driveDownload(env, fileId);
  const oldPdf = await PDFDocument.load(oldBytes);
  const firstPdf = await PDFDocument.load(firstPageBytes);
  if (!firstPdf.getPageCount()) throw new Error('صفحة الاستمارة الجديدة غير صالحة.');
  const merged = await PDFDocument.create();
  const newFirst = await merged.copyPages(firstPdf, [0]);
  merged.addPage(newFirst[0]);
  if (oldPdf.getPageCount() > 1) {
    const attachments = await merged.copyPages(oldPdf, Array.from({ length: oldPdf.getPageCount() - 1 }, (_, i) => i + 1));
    attachments.forEach(page => merged.addPage(page));
  }
  return await merged.save();
}

export async function onRequest(context) {
  const { request, env } = context;
  if (!env.DB) return json({ error: 'قاعدة البيانات غير مربوطة بعد.' }, 503);
  const url = new URL(request.url);
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // remove api
  const area = parts[0] || '';
  const action = parts[1] || '';
  const code = (parts[2] || '').toUpperCase();

  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': 'content-type' } });

  if (area === 'admin' && action === 'login' && request.method === 'POST') {
    if (!requireSameOrigin(request)) return json({ error: 'طلب غير صالح.' }, 403);
    if (!await rateLimit(request, env, 'login', 8)) return json({ error: 'محاولات كثيرة. حاول بعد 15 دقيقة.' }, 429);
    const { username, password, hwid } = await request.json().catch(() => ({}));
    if (!env.SESSION_SECRET || !env.AUTHGLASS_APP_ID || !env.AUTHGLASS_ENDPOINT || !env.AUTHGLASS_VERSION) return json({ error: 'إعداد ربط AuthGlass غير مكتمل.' }, 503);
    if (!String(username || '').trim() || !String(password || '') || !String(hwid || '').trim()) return json({ error: 'أدخل اسم المستخدم وكلمة المرور.' }, 400);
    let authResponse;
    try {
      authResponse = await fetch(`${env.AUTHGLASS_ENDPOINT.replace(/\/$/, '')}/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ app_id: env.AUTHGLASS_APP_ID, version: env.AUTHGLASS_VERSION, username: String(username).trim(), password: String(password), hwid: String(hwid) })
      });
    } catch { return json({ error: 'تعذر الاتصال بخدمة AuthGlass. حاول مرة أخرى.' }, 503); }
    const authResult = await authResponse.json().catch(() => ({}));
    if (!authResponse.ok || authResult.success !== true || !authResult.session_token) {
      const messages = {
        INVALID_CREDENTIALS: 'اسم المستخدم أو كلمة المرور غير صحيحة.',
        ACCOUNT_BANNED: 'هذا الحساب محظور.',
        ACCOUNT_SUSPENDED: 'هذا الحساب موقوف.',
        SUBSCRIPTION_EXPIRED: 'انتهت صلاحية اشتراك هذا الحساب.',
        APP_DISABLED: 'تطبيق AuthGlass معطل حالياً.',
        APP_NOT_FOUND: 'تعذر العثور على تطبيق AuthGlass المرتبط.',
        VERSION_MISMATCH: 'إصدار التطبيق غير متوافق مع AuthGlass.',
        HWID_REQUIRED: 'تعذر التحقق من هذا الجهاز. راجع إعدادات حساب الأدمن.',
        HWID_LIMIT_REACHED: 'وصل الحساب إلى الحد المسموح من الأجهزة.'
      };
      return json({ error: messages[authResult.error] || authResult.message || 'تعذر تسجيل الدخول عبر AuthGlass.' }, 401);
    }
    const token = await issueSession(env, authResult.session_token, String(hwid));
    return json({ ok: true }, 200, { 'set-cookie': `emis_admin=${token}; HttpOnly; Secure; SameSite=Strict; Path=/api/admin; Max-Age=28800` });
  }
  if (area === 'admin' && action === 'logout' && request.method === 'POST') {
    if (!requireSameOrigin(request)) return json({ error: 'طلب غير صالح.' }, 403);
    const token = request.headers.get('cookie')?.split(';').map(x => x.trim()).find(x => x.startsWith('emis_admin='))?.slice('emis_admin='.length);
    if (token && env.SESSION_SECRET) {
      try {
        const [body, signature, extra] = token.split('.');
        if (body && signature && !extra && await secureEqual(signature, base64url(await hmac(env.SESSION_SECRET, body)))) {
          const { sid } = JSON.parse(new TextDecoder().decode(fromBase64url(body)));
          if (sid) await env.DB.prepare('DELETE FROM admin_sessions WHERE sid_hash = ?').bind(base64url(await sha256(sid))).run();
        }
      } catch {}
    }
    return json({ ok: true }, 200, { 'set-cookie': 'emis_admin=; HttpOnly; Secure; SameSite=Strict; Path=/api/admin; Max-Age=0' });
  }
  if (area === 'admin') {
    const sessionValid = await validSession(request, env);
    if (sessionValid === null) return json({ error: 'خدمة التحقق من AuthGlass غير متاحة حالياً.' }, 503);
    if (!sessionValid) return json({ error: 'سجّل دخول الأدمن أولاً.' }, 401);
    if (request.method === 'GET' && action === 'me') return json({ ok: true });
    if (request.method === 'GET' && action === 'drive-status') {
      const config = await driveConfig(env).catch(() => null);
      return json({ connected: Boolean(config?.refresh_token_enc && config?.folder_id) });
    }
    if (request.method === 'GET' && action === 'drive-connect') {
      if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return json({ error: 'أضف GOOGLE_CLIENT_ID وGOOGLE_CLIENT_SECRET في أسرار Cloudflare أولاً.' }, 503);
      const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
      const expiry = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      await env.DB.prepare('DELETE FROM drive_oauth_states WHERE expires_at <= ?').bind(now()).run();
      await env.DB.prepare('INSERT INTO drive_oauth_states(state_hash, expires_at) VALUES(?, ?)').bind(base64url(await sha256(state)), expiry).run();
      const redirectUri = `${new URL(request.url).origin}/api/admin/drive-callback`;
      const params = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirectUri, response_type: 'code', scope: 'https://www.googleapis.com/auth/drive.file', access_type: 'offline', prompt: 'consent', state });
      return new Response(null, { status: 302, headers: { location: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`, 'cache-control': 'no-store' } });
    }
    if (request.method === 'GET' && action === 'drive-callback') {
      const error = url.searchParams.get('error');
      if (error) return Response.redirect(`${url.origin}/admin.html?drive_error=consent`, 303);
      const code = url.searchParams.get('code'), state = url.searchParams.get('state');
      if (!code || !state) return Response.redirect(`${url.origin}/admin.html?drive_error=state`, 303);
      const stateHash = base64url(await sha256(state));
      const stateRow = await env.DB.prepare('SELECT state_hash, expires_at FROM drive_oauth_states WHERE state_hash = ?').bind(stateHash).first();
      await env.DB.prepare('DELETE FROM drive_oauth_states WHERE state_hash = ?').bind(stateHash).run();
      if (!stateRow || stateRow.expires_at <= now()) return Response.redirect(`${url.origin}/admin.html?drive_error=state`, 303);
      const redirectUri = `${url.origin}/api/admin/drive-callback`;
      const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID || '', client_secret: env.GOOGLE_CLIENT_SECRET || '', redirect_uri: redirectUri, grant_type: 'authorization_code' })
      });
      const tokenResult = await tokenResponse.json().catch(() => ({}));
      if (!tokenResponse.ok || !tokenResult.access_token) return Response.redirect(`${url.origin}/admin.html?drive_error=token`, 303);
      const previousDrive = await driveConfig(env).catch(() => null);
      const refreshToken = tokenResult.refresh_token || (previousDrive?.refresh_token_enc ? await decryptDriveToken(env.SESSION_SECRET, previousDrive.refresh_token_enc) : null);
      if (!refreshToken) return Response.redirect(`${url.origin}/admin.html?drive_error=token`, 303);
      const folderResponse = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,name', {
        method: 'POST', headers: { authorization: `Bearer ${tokenResult.access_token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'EMIS-Student-PDFs', mimeType: 'application/vnd.google-apps.folder' })
      });
      const folder = await folderResponse.json().catch(() => ({}));
      if (!folderResponse.ok || !folder.id) return Response.redirect(`${url.origin}/admin.html?drive_error=folder`, 303);
      const encrypted = await encryptDriveToken(env.SESSION_SECRET, refreshToken);
      await env.DB.prepare('INSERT INTO drive_config(id, refresh_token_enc, folder_id, connected_at) VALUES(1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET refresh_token_enc = excluded.refresh_token_enc, folder_id = excluded.folder_id, connected_at = excluded.connected_at')
        .bind(encrypted, folder.id, now()).run();
      return Response.redirect(`${url.origin}/admin.html?drive=connected`, 303);
    }
    if (action === 'students' && request.method === 'GET') {
      const q = (url.searchParams.get('q') || '').trim().toLowerCase();
      const { results = [] } = await env.DB.prepare('SELECT code, values_json, labels_json, created_at, updated_at, edited_by, edit_count FROM applications ORDER BY created_at DESC LIMIT 5000').all();
      const rows = results.map(row => {
        const values = JSON.parse(row.values_json);
        return { code: row.code, values, labels: JSON.parse(row.labels_json), createdAt: row.created_at, updatedAt: row.updated_at, editedBy: row.edited_by, editCount: row.edit_count };
      }).filter(row => !q || `${row.values.firstName || ''} ${row.values.fatherName || ''} ${row.values.paternalGrandfather || ''} ${row.values.surname || ''} ${row.code}`.toLowerCase().includes(q));
      return json({ students: rows });
    }
    if (action === 'student' && request.method === 'GET' && codePattern.test(code)) {
      const row = await getRecord(env, code);
      return row ? json(parseRecord(row)) : json({ error: 'لم نعثر على الاستمارة.' }, 404);
    }
    if (action === 'pdf' && request.method === 'GET' && codePattern.test(code)) {
      const row = await getRecord(env, code);
      if (!row) return json({ error: 'ملف PDF غير موجود.' }, 404);
      try {
        const bytes = await driveDownload(env, row.pdf_key);
        return new Response(bytes, { headers: { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="EMIS-${code}.pdf"`, 'cache-control': 'private, no-store' } });
      } catch (error) { return json({ error: error.message }, 502); }
    }
    if (action === 'update' && request.method === 'POST' && codePattern.test(code)) {
      if (!requireSameOrigin(request)) return json({ error: 'طلب غير صالح.' }, 403);
      try {
        if (!await getRecord(env, code)) return json({ error: 'لم نعثر على الاستمارة.' }, 404);
        const { payload, bytes } = await readForm(request, Number(env.MAX_PDF_BYTES || 25000000));
        const row = await getRecord(env, code);
        const pdf = await makeAdminPdf(env, row.pdf_key, bytes);
        const fileId = await driveUpload(env, row.pdf_key, pdf, code);
        const updated = now();
        await env.DB.prepare('UPDATE applications SET values_json = ?, labels_json = ?, pdf_key = ?, updated_at = ?, edited_by = ?, edit_count = edit_count + 1 WHERE code = ?')
          .bind(JSON.stringify(payload.values || {}), JSON.stringify(payload.labels || {}), fileId, updated, 'admin', code).run();
        return json({ ok: true, updatedAt: updated, editedBy: 'admin' });
      } catch (error) { return json({ error: error.message || 'تعذر حفظ تعديل الأدمن.' }, 400); }
    }
    return json({ error: 'المسار غير موجود.' }, 404);
  }

  if (area === 'student' && request.method === 'GET' && action && codePattern.test(action)) {
    if (!await rateLimit(request, env, 'lookup', 40, 900)) return json({ error: 'محاولات كثيرة. حاول بعد قليل.' }, 429);
    const row = await getRecord(env, action.toUpperCase());
    return row ? json({ code: row.code, values: JSON.parse(row.values_json), labels: JSON.parse(row.labels_json), updatedAt: row.updated_at }) : json({ error: 'رمز الاستمارة غير صحيح.' }, 404);
  }
  if (area === 'student' && action === 'save' && request.method === 'POST') {
    if (!requireSameOrigin(request)) return json({ error: 'طلب غير صالح.' }, 403);
    if (!await rateLimit(request, env, 'save', 20, 900)) return json({ error: 'محاولات إرسال كثيرة. حاول بعد قليل.' }, 429);
    try {
      const { payload, bytes } = await readForm(request, Number(env.MAX_PDF_BYTES || 25000000));
      const code = String(payload.code || '').toUpperCase();
      if (!codePattern.test(code)) return json({ error: 'رمز الاستمارة غير صالح.' }, 400);
      const existing = await getRecord(env, code);
      const stamp = now();
      if (payload.mode === 'edit') {
        if (!existing) return json({ error: 'رمز الاستمارة غير صحيح.' }, 404);
        const fileId = await driveUpload(env, existing.pdf_key, bytes, code);
        await env.DB.prepare('UPDATE applications SET values_json = ?, labels_json = ?, pdf_key = ?, updated_at = ?, edited_by = ?, edit_count = edit_count + 1 WHERE code = ?')
          .bind(JSON.stringify(payload.values || {}), JSON.stringify(payload.labels || {}), fileId, stamp, 'student', code).run();
        return json({ ok: true, code, updatedAt: stamp, editedBy: 'student' });
      }
      if (existing) return json({ error: 'رمز الاستمارة مستخدم. أعد المحاولة.' }, 409);
      const fileId = await driveUpload(env, null, bytes, code);
      await env.DB.prepare('INSERT INTO applications(code, values_json, labels_json, pdf_key, created_at, updated_at, edited_by, edit_count) VALUES (?, ?, ?, ?, ?, ?, NULL, 0)')
        .bind(code, JSON.stringify(payload.values || {}), JSON.stringify(payload.labels || {}), fileId, stamp, stamp).run();
      return json({ ok: true, code, createdAt: stamp });
    } catch (error) { return json({ error: error.message || 'تعذر حفظ الاستمارة.' }, 400); }
  }
  return json({ error: 'المسار غير موجود.' }, 404);
}
