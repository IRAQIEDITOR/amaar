import { PDFDocument } from 'pdf-lib';

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers }
});
const now = () => new Date().toISOString();
const codePattern = /^[A-Z0-9]{7}$/;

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
const SYSTEM_SETTING_WINDOW = 2147483647;
const SUBMISSION_PAUSE_BUCKET = 'system:submission-paused';
async function submissionsArePaused(env) {
  const row = await env.DB.prepare('SELECT hits FROM rate_limits WHERE bucket = ? AND window_start = ?').bind(SUBMISSION_PAUSE_BUCKET, SYSTEM_SETTING_WINDOW).first();
  return Number(row?.hits || 0) === 1;
}
async function setSubmissionsPaused(env, paused) {
  await env.DB.prepare('INSERT INTO rate_limits(bucket, window_start, hits) VALUES (?, ?, ?) ON CONFLICT(bucket, window_start) DO UPDATE SET hits = excluded.hits')
    .bind(SUBMISSION_PAUSE_BUCKET, SYSTEM_SETTING_WINDOW, paused ? 1 : 0).run();
}
async function identifierFingerprint(env, kind, value) {
  const normalized = normalizeStudentPhone(value);
  return normalized ? `dedupe:${kind}:${base64url(await hmac(env.SESSION_SECRET, `${kind}:${normalized}`))}` : '';
}
async function rememberDeletedIdentifiers(env, valuesList) {
  const buckets = new Set();
  for (const values of valuesList) {
    const id = await identifierFingerprint(env, 'id', values?.idNumber);
    const phone = await identifierFingerprint(env, 'phone', values?.phone);
    if (id) buckets.add(id);
    if (phone) buckets.add(phone);
  }
  const statements = [...buckets].map(bucket => env.DB.prepare('INSERT OR IGNORE INTO rate_limits(bucket, window_start, hits) VALUES (?, ?, 1)').bind(bucket, SYSTEM_SETTING_WINDOW));
  for (let i = 0; i < statements.length; i += 80) await env.DB.batch(statements.slice(i, i + 80));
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
const ARCHIVED_PDF_KEY = '__EMIS_ARCHIVED__';
async function getRecord(env, code) {
  return env.DB.prepare('SELECT code, values_json, labels_json, pdf_key, created_at, updated_at, edited_by, edit_count FROM applications WHERE code = ?')
    .bind(code).first();
}
async function getArchivedRecord(env, code) {
  const row = await getRecord(env, code);
  return row?.pdf_key === ARCHIVED_PDF_KEY ? row : null;
}
function isArchivedRecord(row) {
  return row?.pdf_key === ARCHIVED_PDF_KEY;
}
function normalizeStudentPhone(value) {
  return String(value || '').replace(/[٠-٩۰-۹]/g, digit => String('٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹'.indexOf(digit) % 10)).replace(/\D/g, '');
}
function phoneMatchesStudent(row, value) {
  const stored = normalizeStudentPhone(JSON.parse(row.values_json || '{}').phone);
  const supplied = normalizeStudentPhone(value);
  return /^07[78]\d{8}$/.test(stored) && stored === supplied;
}
function asciiDigits(value) {
  return String(value ?? '').replace(/[٠-٩۰-۹]/g, digit => String('٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹'.indexOf(digit) % 10));
}
function normalizeStudentValues(input) {
  const values = { ...(input || {}) };
  const rawId = asciiDigits(values.idNumber).trim();
  values.phone = normalizeStudentPhone(values.phone);
  if (!/^\d+$/.test(rawId)) return { error: 'رقم الهوية يجب أن يحتوي على أرقام فقط.' };
  if (values.idType === 'national' && !/^\d{12}$/.test(rawId)) {
    return { error: 'رقم البطاقة الوطنية يجب أن يتكون من 12 رقمًا بالضبط.' };
  }
  values.idNumber = rawId;
  if (!/^07[78]\d{8}$/.test(values.phone)) return { error: 'رقم الهاتف يجب أن يكون 11 رقمًا ويبدأ بـ 077 أو 078.' };
  return { values };
}
async function findIdentifierConflict(env, values, exceptCode = '', originalValues = null) {
  const idNumber = normalizeStudentPhone(values.idNumber);
  const phone = normalizeStudentPhone(values.phone);
  const originalId = normalizeStudentPhone(originalValues?.idNumber);
  const originalPhone = normalizeStudentPhone(originalValues?.phone);
  const checkId = !!idNumber && (!originalValues || idNumber !== originalId);
  const checkPhone = !!phone && (!originalValues || phone !== originalPhone);
  if (!checkId && !checkPhone) return '';
  const { results = [] } = await env.DB.prepare('SELECT code, values_json FROM applications WHERE code <> ?').bind(exceptCode).all();
  for (const row of results) {
    const saved = JSON.parse(row.values_json || '{}');
    if (checkId && normalizeStudentPhone(saved.idNumber) === idNumber) return 'رقم الهوية مسجل مسبقًا لطالب آخر.';
    if (checkPhone && normalizeStudentPhone(saved.phone) === phone) return 'رقم الهاتف مسجل مسبقًا. أدخل رقمًا آخر.';
  }
  const fingerprints = [];
  if (checkId) fingerprints.push(await identifierFingerprint(env, 'id', idNumber));
  if (checkPhone) fingerprints.push(await identifierFingerprint(env, 'phone', phone));
  const remembered = fingerprints.length ? await env.DB.prepare('SELECT bucket FROM rate_limits WHERE window_start = ? AND bucket IN (' + fingerprints.map(() => '?').join(',') + ') LIMIT 1').bind(SYSTEM_SETTING_WINDOW, ...fingerprints).first() : null;
  if (remembered?.bucket?.startsWith('dedupe:id:')) return 'رقم الهوية مسجل مسبقًا لطالب آخر.';
  if (remembered?.bucket?.startsWith('dedupe:phone:')) return 'رقم الهاتف مسجل مسبقًا. أدخل رقمًا آخر.';
  return '';
}
async function submissionBucket(visitorId) {
  if (!/^[a-f0-9]{48}$/i.test(String(visitorId || ''))) return '';
  return 'submission:' + base64url(await sha256(String(visitorId).toLowerCase())).slice(0, 28);
}
async function submissionWaitSeconds(env, bucket) {
  if (!bucket) return 0;
  const nowSeconds = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare('SELECT MAX(window_start) AS last_submission FROM rate_limits WHERE bucket = ? AND window_start > ?')
    .bind(bucket, nowSeconds - 900).first();
  return Math.max(0, Number(row?.last_submission || 0) + 900 - nowSeconds);
}
function cooldownMessage(seconds) {
  const minutes = Math.floor(seconds / 60), remaining = seconds % 60;
  return `قدمت استمارة قبل قليل. انتظر ${minutes} دقيقة و${remaining} ثانية قبل إرسال استمارة جديدة.`;
}
function supabaseConfig(env) {
  let base = String(env.SUPABASE_URL || '');
  while (base.endsWith('/')) base = base.slice(0, -1);
  const key = env.SUPABASE_SECRET_KEY;
  const bucket = String(env.SUPABASE_BUCKET || 'emis-student-pdfs').trim();
  if (!base || !key) throw new Error('إعداد تخزين Supabase غير مكتمل. أضف SUPABASE_URL وSUPABASE_SECRET_KEY في أسرار Cloudflare.');
  let parsed;
  try { parsed = new URL(base); } catch { throw new Error('رابط مشروع Supabase غير صالح.'); }
  if (parsed.protocol !== 'https:') throw new Error('يجب أن يستخدم رابط Supabase اتصال HTTPS.');
  if (!bucket) throw new Error('اسم مخزن ملفات Supabase غير مضبوط.');
  return { base, key, bucket };
}
function supabaseObjectUrl(env, objectPath, authenticated = false) {
  const { base, bucket } = supabaseConfig(env);
  const safePath = String(objectPath || '').split('/').map(encodeURIComponent).join('/');
  const prefix = authenticated ? 'authenticated/' : '';
  return `${base}/storage/v1/object/${prefix}${encodeURIComponent(bucket)}/${safePath}`;
}
async function storageUpload(env, existingPath, bytes, code) {
  const { key } = supabaseConfig(env);
  const objectPath = existingPath || `applications/${code}.pdf`;
  const response = await fetch(supabaseObjectUrl(env, objectPath), {
    method: 'POST',
    headers: {
      apikey: key,
      'content-type': 'application/pdf',
      'cache-control': 'no-store',
      'x-upsert': 'true'
    },
    body: bytes
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(result.message || result.error || 'تعذر حفظ ملف PDF في تخزين Supabase.');
  }
  return objectPath;
}
async function storageUploadAsset(env, objectPath, bytes) {
  const { key } = supabaseConfig(env);
  const response = await fetch(supabaseObjectUrl(env, objectPath), {
    method: 'POST',
    headers: { apikey: key, 'content-type': 'application/pdf', 'cache-control': 'no-store', 'x-upsert': 'true' },
    body: bytes
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(result.message || result.error || 'تعذر حفظ صورة الطالب الأصلية.');
  }
}
function storageCapacityConfig(env) {
  const rawLimit = Number(env.SUPABASE_STORAGE_LIMIT_GB || 1);
  const limitBytes = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit * 1_000_000_000) : 1_000_000_000;
  const rawPercent = Number(env.SUPABASE_STORAGE_STOP_PERCENT || 95);
  const stopPercent = Number.isFinite(rawPercent) ? Math.max(50, Math.min(99.9, rawPercent)) : 95;
  return { limitBytes, stopPercent, stopBytes: Math.floor(limitBytes * stopPercent / 100) };
}
async function getSupabaseStorageBytes(env) {
  const { base, key, bucket } = supabaseConfig(env);
  const root = `${base}/storage/v1/object/list/${encodeURIComponent(bucket)}`;
  const pending = [''];
  const visited = new Set();
  let totalBytes = 0, pageCount = 0;
  while (pending.length) {
    const prefix = pending.pop();
    if (visited.has(prefix)) continue;
    visited.add(prefix);
    let offset = 0;
    while (true) {
      if (++pageCount > 200) throw new Error('مخزن الملفات كبير جدًا لفحصه آليًا.');
      const response = await fetch(root, {
        method: 'POST',
        headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } })
      });
      const entries = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(entries)) throw new Error('تعذر قراءة حجم ملفات Supabase.');
      for (const item of entries) {
        if (item.id == null) {
          if (item.name) pending.push(prefix ? `${prefix}/${item.name}` : item.name);
          continue;
        }
        const size = Number(item.metadata?.size);
        if (Number.isFinite(size) && size >= 0) totalBytes += size;
      }
      if (entries.length < 1000) break;
      offset += entries.length;
    }
  }
  return totalBytes;
}
const STORAGE_RESERVATION_BUCKET = 'system:storage-reservations';
async function getStorageReservedBytes(env) {
  const row = await env.DB.prepare('SELECT hits FROM rate_limits WHERE bucket = ? AND window_start = ?').bind(STORAGE_RESERVATION_BUCKET, SYSTEM_SETTING_WINDOW).first();
  return Math.max(0, Number(row?.hits || 0));
}
async function releaseStorageReservation(env, bytes) {
  const amount = Math.max(0, Math.floor(Number(bytes) || 0));
  if (!amount) return;
  await env.DB.prepare('UPDATE rate_limits SET hits = MAX(0, hits - ?) WHERE bucket = ? AND window_start = ?')
    .bind(amount, STORAGE_RESERVATION_BUCKET, SYSTEM_SETTING_WINDOW).run();
  await env.DB.prepare('DELETE FROM rate_limits WHERE bucket = ? AND window_start = ? AND hits <= 0')
    .bind(STORAGE_RESERVATION_BUCKET, SYSTEM_SETTING_WINDOW).run();
}
async function storageCapacityStatus(env, additionalBytes = 0) {
  const { limitBytes, stopPercent, stopBytes } = storageCapacityConfig(env);
  const [usedBytes, reservedBytes] = await Promise.all([getSupabaseStorageBytes(env), getStorageReservedBytes(env)]);
  const reached = usedBytes + reservedBytes + Math.max(0, Number(additionalBytes) || 0) >= stopBytes;
  if (reached) await setSubmissionsPaused(env, true);
  return { usedBytes, reservedBytes, limitBytes, stopBytes, stopPercent, percent: Math.min(100, Math.round(usedBytes / limitBytes * 1000) / 10), allowed: !reached };
}
async function reserveStorageCapacity(env, additionalBytes) {
  const amount = Math.max(0, Math.floor(Number(additionalBytes) || 0));
  const status = await storageCapacityStatus(env);
  if (!status.allowed || status.usedBytes + status.reservedBytes + amount >= status.stopBytes) {
    await setSubmissionsPaused(env, true);
    return { ...status, allowed: false };
  }
  const row = await env.DB.prepare(`INSERT INTO rate_limits(bucket, window_start, hits) VALUES (?, ?, ?)
    ON CONFLICT(bucket, window_start) DO UPDATE SET hits = rate_limits.hits + excluded.hits
    WHERE rate_limits.hits + excluded.hits + ? < ?
    RETURNING hits`)
    .bind(STORAGE_RESERVATION_BUCKET, SYSTEM_SETTING_WINDOW, amount, status.usedBytes, status.stopBytes).first();
  if (!row) {
    await setSubmissionsPaused(env, true);
    return { ...status, allowed: false };
  }
  return { ...status, reservedBytes: Number(row.hits), allowed: true };
}
function detectPortraitMime(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return 'image/png';
  if (bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') return 'image/webp';
  if (bytes.length >= 6 && /^GIF8[79]a$/.test(String.fromCharCode(...bytes.subarray(0, 6)))) return 'image/gif';
  if (bytes.length >= 12 && String.fromCharCode(...bytes.subarray(4, 8)) === 'ftyp') return 'image/heic';
  return '';
}
async function storageDownloadAsset(env, objectPath) {
  const { key } = supabaseConfig(env);
  const response = await fetch(supabaseObjectUrl(env, objectPath, true), { headers: { apikey: key, 'cache-control': 'no-store' } });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('تعذر تنزيل صورة الطالب الأصلية.');
  return { bytes: new Uint8Array(await response.arrayBuffer()), contentType: response.headers.get('content-type') || 'image/jpeg' };
}
async function storageDownload(env, objectPath) {
  if (!objectPath) throw new Error('مسار ملف PDF غير موجود.');
  const { key } = supabaseConfig(env);
  const response = await fetch(supabaseObjectUrl(env, objectPath, true), {
    headers: { apikey: key, 'cache-control': 'no-store' }
  });
  if (!response.ok) {
    if (response.status === 404) throw new Error('ملف PDF غير موجود في تخزين Supabase.');
    throw new Error('تعذر تنزيل PDF من تخزين Supabase.');
  }
  return new Uint8Array(await response.arrayBuffer());
}
async function storageDelete(env, objectPaths) {
  const paths = (Array.isArray(objectPaths) ? objectPaths : [objectPaths]).filter(Boolean);
  if (!paths.length) return;
  const { base, key, bucket } = supabaseConfig(env);
  const response = await fetch(`${base}/storage/v1/object/${encodeURIComponent(bucket)}`, {
    method: 'DELETE',
    headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json', 'cache-control': 'no-store' },
    body: JSON.stringify({ prefixes: paths })
  });
  if (!response.ok && response.status !== 404) {
    const result = await response.json().catch(() => ({}));
    throw new Error(result.message || result.error || 'تعذر حذف ملفات الطالب من Supabase.');
  }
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
  const portraitFile = data.get('portrait');
  if (typeof raw !== 'string' || !file || typeof file.arrayBuffer !== 'function') throw new Error('بيانات الحفظ غير مكتملة.');
  const payload = JSON.parse(raw);
  if (file.size < 1000 || file.size > maxBytes || file.type !== 'application/pdf') throw new Error('حجم أو نوع ملف PDF غير مقبول.');
  let portrait = null;
  if (portraitFile !== null) {
    if (typeof portraitFile.arrayBuffer !== 'function' || !String(portraitFile.type || '').startsWith('image/') || portraitFile.size < 1 || portraitFile.size > 1024 * 1024) throw new Error('صورة الطالب يجب أن تكون ملف صورة وحجمها 1 MB أو أقل.');
    portrait = { bytes: new Uint8Array(await portraitFile.arrayBuffer()), contentType: portraitFile.type || 'image/jpeg' };
  }
  return { payload, bytes: new Uint8Array(await file.arrayBuffer()), portrait };
}
async function makeAdminPdf(env, fileId, firstPageBytes) {
  const oldBytes = await storageDownload(env, fileId);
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

  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS', 'access-control-allow-headers': 'content-type' } });
  if (area === 'public' && action === 'submission-status' && request.method === 'GET') {
    return json({ paused: await submissionsArePaused(env) });
  }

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
    if (action === 'submission-status' && request.method === 'GET') return json({ paused: await submissionsArePaused(env) });
    if (action === 'submission-status' && request.method === 'POST') {
      if (!requireSameOrigin(request)) return json({ error: 'طلب غير صالح.' }, 403);
      const body = await request.json().catch(() => ({}));
      if (typeof body.paused !== 'boolean') return json({ error: 'حالة الإيقاف غير صالحة.' }, 400);
      if (!body.paused) {
        try {
          const capacity = await storageCapacityStatus(env);
          if (!capacity.allowed) return json({ error: 'مساحة التخزين وصلت إلى حد الإيقاف الآمن. نزّل الدفعة واحذفها أو ارفع حد التخزين في إعدادات Cloudflare قبل إعادة فتح التقديم.', paused: true, ...capacity }, 409);
        } catch (error) { return json({ error: error.message || 'تعذر التحقق من مساحة التخزين.' }, 503); }
      }
      await setSubmissionsPaused(env, body.paused);
      return json({ ok: true, paused: body.paused });
    }
    if (action === 'delete-all' && request.method === 'DELETE') {
      if (!requireSameOrigin(request)) return json({ error: 'طلب غير صالح.' }, 403);
      if (!await submissionsArePaused(env)) return json({ error: 'أوقف استقبال التقديم أولاً قبل تصفير الدفعة.' }, 409);
      try {
        const { results = [] } = await env.DB.prepare('SELECT code, values_json, labels_json, pdf_key, created_at, updated_at, edited_by, edit_count FROM applications WHERE pdf_key <> ?').bind(ARCHIVED_PDF_KEY).all();
        if (!results.length) return json({ ok: true, deleted: 0, archived: 0 });
        await rememberDeletedIdentifiers(env, results.map(row => JSON.parse(row.values_json || '{}')));
        const objects = results.flatMap(row => [row.pdf_key, `applications/${row.code}-portrait`]).filter(Boolean);
        for (let i = 0; i < objects.length; i += 1000) await storageDelete(env, objects.slice(i, i + 1000));
        await env.DB.prepare('UPDATE applications SET pdf_key = ? WHERE pdf_key <> ?').bind(ARCHIVED_PDF_KEY, ARCHIVED_PDF_KEY).run();
        await env.DB.prepare('DELETE FROM rate_limits WHERE bucket = ? AND window_start = ?').bind(STORAGE_RESERVATION_BUCKET, SYSTEM_SETTING_WINDOW).run();
        return json({ ok: true, deleted: results.length, archived: results.length });
      } catch (error) { return json({ error: error.message || 'تعذر حذف دفعة الطلاب.' }, 502); }
    }
    if (request.method === 'GET' && action === 'storage-status') {
      const configured = Boolean(env.SUPABASE_URL && env.SUPABASE_SECRET_KEY);
      const bucket = String(env.SUPABASE_BUCKET || 'emis-student-pdfs');
      if (!configured) return json({ configured, bucket });
      try {
        const capacity = await storageCapacityStatus(env);
        return json({ configured, bucket, ...capacity, paused: await submissionsArePaused(env) });
      } catch (error) { return json({ configured, bucket, error: error.message || 'تعذر فحص مساحة التخزين.' }, 502); }
    }
    if (action === 'photo' && request.method === 'GET' && codePattern.test(code)) {
      const row = await getRecord(env, code);
      if (!row) return json({ error: 'لم نعثر على استمارة الطالب.' }, 404);
      try {
        const asset = await storageDownloadAsset(env, `applications/${code}-portrait`);
        if (!asset) return json({ error: 'الصورة الأصلية غير محفوظة لهذه الاستمارة.' }, 404);
        const imageType = detectPortraitMime(asset.bytes);
        if (!imageType) return json({ error: 'ملف صورة الطالب المحفوظ غير صالح.' }, 415);
        return new Response(asset.bytes, { headers: { 'content-type': imageType, 'content-disposition': 'inline', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } });
      } catch (error) { return json({ error: error.message || 'تعذر تحميل الصورة الأصلية.' }, 502); }
    }
    if (action === 'delete' && request.method === 'DELETE' && codePattern.test(code)) {
      if (!requireSameOrigin(request)) return json({ error: 'طلب غير صالح.' }, 403);
      const row = await getRecord(env, code);
      if (!row) return json({ error: 'لم نعثر على استمارة الطالب.' }, 404);
      if (isArchivedRecord(row)) return json({ ok: true, code, archived: true, alreadyArchived: true });
      try {
        await rememberDeletedIdentifiers(env, [JSON.parse(row.values_json || '{}')]);
        await storageDelete(env, [row.pdf_key, `applications/${code}-portrait`]);
        await env.DB.prepare('UPDATE applications SET pdf_key = ? WHERE code = ?').bind(ARCHIVED_PDF_KEY, code).run();
        return json({ ok: true, code, archived: true });
      } catch (error) { return json({ error: error.message || 'تعذر أرشفة استمارة الطالب.' }, 502); }
    }
    if (action === 'students' && request.method === 'GET') {
      const q = (url.searchParams.get('q') || '').trim().toLowerCase();
      const allRecords = url.searchParams.get('view') === 'all';
      const results = allRecords
        ? (await env.DB.prepare('SELECT code, values_json, labels_json, pdf_key, created_at, updated_at, edited_by, edit_count FROM applications ORDER BY updated_at DESC LIMIT 10000').all()).results || []
        : (await env.DB.prepare('SELECT code, values_json, labels_json, pdf_key, created_at, updated_at, edited_by, edit_count FROM applications WHERE pdf_key <> ? ORDER BY updated_at DESC LIMIT 5000').bind(ARCHIVED_PDF_KEY).all()).results || [];
      const totalRow = allRecords ? await env.DB.prepare('SELECT COUNT(*) AS total FROM applications').first() : null;
      const activeCountRow = allRecords ? null : await env.DB.prepare('SELECT COUNT(*) AS total FROM applications WHERE pdf_key <> ?').bind(ARCHIVED_PDF_KEY).first();
      const rows = results.map(row => {
        const values = JSON.parse(row.values_json);
        return {
          code: row.code, values, labels: JSON.parse(row.labels_json), createdAt: row.created_at,
          updatedAt: row.updated_at, editedBy: row.edited_by, editCount: row.edit_count,
          restoredFromArchive: !!values.__restoredFromArchive, hasFiles: row.pdf_key !== ARCHIVED_PDF_KEY
        };
      }).filter(row => !q || `${row.values.firstName || ''} ${row.values.fatherName || ''} ${row.values.paternalGrandfather || ''} ${row.values.surname || ''} ${row.code}`.toLowerCase().includes(q));
      return json(allRecords
        ? { students: rows, totalCount: Number(totalRow?.total || 0) }
        : { students: rows, activeCount: Number(activeCountRow?.total || 0) });
    }
    if (action === 'student' && request.method === 'GET' && codePattern.test(code)) {
      const row = await getRecord(env, code);
      return row ? json(parseRecord(row)) : json({ error: 'لم نعثر على الاستمارة.' }, 404);
    }
    if (action === 'pdf' && request.method === 'GET' && codePattern.test(code)) {
      const row = await getRecord(env, code);
      if (!row) return json({ error: 'ملف PDF غير موجود.' }, 404);
      try {
        const bytes = await storageDownload(env, row.pdf_key);
        return new Response(bytes, { headers: { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="EMIS-${code}.pdf"`, 'cache-control': 'private, no-store' } });
      } catch (error) { return json({ error: error.message }, 502); }
    }
    if (action === 'update' && request.method === 'POST' && codePattern.test(code)) {
      if (!requireSameOrigin(request)) return json({ error: 'طلب غير صالح.' }, 403);
      try {
        const row = await getRecord(env, code);
        if (!row) return json({ error: 'لم نعثر على الاستمارة.' }, 404);
        const { payload, bytes, portrait } = await readForm(request, Number(env.MAX_PDF_BYTES || 25000000));
        const normalized = normalizeStudentValues(payload.values);
        if (normalized.error) return json({ error: normalized.error }, 400);
        payload.values = normalized.values;
        const conflict = await findIdentifierConflict(env, payload.values, code, JSON.parse(row.values_json || '{}'));
        if (conflict) return json({ error: conflict }, 409);
        const pdf = await makeAdminPdf(env, row.pdf_key, bytes);
        const fileId = await storageUpload(env, row.pdf_key, pdf, code);
        if (portrait) await storageUploadAsset(env, `applications/${code}-portrait`, portrait.bytes);
        const updated = now();
        const updatedValues = JSON.parse(row.values_json || '{}').__restoredFromArchive ? { ...payload.values, __restoredFromArchive: true } : (payload.values || {});
        await env.DB.prepare('UPDATE applications SET values_json = ?, labels_json = ?, pdf_key = ?, updated_at = ?, edited_by = ?, edit_count = edit_count + 1 WHERE code = ?')
          .bind(JSON.stringify(updatedValues), JSON.stringify(payload.labels || {}), fileId, updated, 'admin', code).run();
        return json({ ok: true, updatedAt: updated, editedBy: 'admin' });
      } catch (error) { return json({ error: error.message || 'تعذر حفظ تعديل الأدمن.' }, 400); }
    }
    return json({ error: 'المسار غير موجود.' }, 404);
  }

  if (area === 'student' && action === 'photo' && request.method === 'GET' && codePattern.test(code)) {
    if (!requireSameOrigin(request)) return json({ error: 'طلب غير صالح.' }, 403);
    if (!await rateLimit(request, env, 'student-photo', 20, 900)) return json({ error: 'محاولات كثيرة. حاول بعد قليل.' }, 429);
    const row = await getRecord(env, code);
    if (!row) return json({ error: 'رمز الاستمارة غير صحيح.' }, 404);
    try {
      const asset = await storageDownloadAsset(env, `applications/${code}-portrait`);
      if (!asset) return json({ error: 'الصورة الأصلية غير محفوظة لهذه الاستمارة.' }, 404);
      const imageType = detectPortraitMime(asset.bytes);
      if (!imageType) return json({ error: 'ملف صورة الطالب المحفوظ غير صالح.' }, 415);
      return new Response(asset.bytes, { headers: { 'content-type': imageType, 'content-disposition': 'inline', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } });
    } catch (error) { return json({ error: error.message || 'تعذر تحميل الصورة الأصلية.' }, 502); }
  }
  if (area === 'student' && action === 'pdf' && request.method === 'GET' && codePattern.test(code)) {
    if (!requireSameOrigin(request)) return json({ error: 'طلب غير صالح.' }, 403);
    if (!await rateLimit(request, env, 'student-pdf', 20, 900)) return json({ error: 'محاولات كثيرة. حاول بعد قليل.' }, 429);
    const row = await getRecord(env, code);
    if (!row) return json({ error: 'رمز الاستمارة غير صحيح.' }, 404);
    try {
      const bytes = await storageDownload(env, row.pdf_key);
      return new Response(bytes, { headers: { 'content-type': 'application/pdf', 'cache-control': 'private, no-store' } });
    } catch (error) { return json({ error: error.message }, 502); }
  }
  if (area === 'student' && request.method === 'GET' && action && codePattern.test(action)) {
    if (!await rateLimit(request, env, 'lookup', 40, 900)) return json({ error: 'محاولات كثيرة. حاول بعد قليل.' }, 429);
    const lookupCode = action.toUpperCase();
    const row = await getRecord(env, lookupCode);
    if (row && !isArchivedRecord(row)) return json({ code: row.code, values: JSON.parse(row.values_json), labels: JSON.parse(row.labels_json), updatedAt: row.updated_at, restoredFromArchive: !!JSON.parse(row.values_json || '{}').__restoredFromArchive });
    const archived = row && isArchivedRecord(row) ? row : await getArchivedRecord(env, lookupCode);
    if (!archived) return json({ error: 'لم نعثر على استمارة بهذا الرقم.' }, 404);
    return json({ code: archived.code, values: JSON.parse(archived.values_json), labels: JSON.parse(archived.labels_json), updatedAt: archived.updated_at, archived: true });
  }
  if (area === 'student' && action === 'save' && request.method === 'POST') {
    if (!requireSameOrigin(request)) return json({ error: 'طلب غير صالح.' }, 403);
    if (!await rateLimit(request, env, 'save', 20, 900)) return json({ error: 'محاولات إرسال كثيرة. حاول بعد قليل.' }, 429);
    try {
      const { payload, bytes, portrait } = await readForm(request, Number(env.MAX_PDF_BYTES || 25000000));
      const code = String(payload.code || '').toUpperCase();
      if (!codePattern.test(code)) return json({ error: 'رمز الاستمارة غير صالح.' }, 400);
      const record = await getRecord(env, code);
      const archived = isArchivedRecord(record) ? record : null;
      const existing = record && !archived ? record : null;
      if (archived && payload.mode !== 'restore') return json({ error: 'هذه الاستمارة محفوظة في دفعة سابقة. ابحث برقمها واختر تعديلها.' }, 409);
      if (payload.mode === 'restore' && !archived) return json({ error: 'لم نعثر على استمارة مؤرشفة بهذا الرقم.' }, 404);
      if (!existing && !archived && await submissionsArePaused(env)) return json({ error: 'التقديم متوقف مؤقتًا من قبل إدارة المدرسة. حاول لاحقًا.' }, 423);
      if (!existing && !portrait) return json({ error: 'صورة الطالب إلزامية. أعد إرفاق الصورة قبل الإرسال.' }, 400);
      const stamp = now();
      const normalized = normalizeStudentValues(payload.values);
      if (normalized.error) return json({ error: normalized.error }, 400);
      payload.values = normalized.values;
      if (payload.mode === 'restore') {
        if (existing || !archived) return json({ error: 'لم نعثر على استمارة مؤرشفة بهذا الرقم.' }, 404);
        const originalValues = JSON.parse(archived.values_json || '{}');
        const conflict = await findIdentifierConflict(env, payload.values, code, originalValues);
        if (conflict) return json({ error: conflict }, 409);
        const reservedBytes = bytes.length + portrait.bytes.length;
        let capacity;
        try { capacity = await reserveStorageCapacity(env, reservedBytes); }
        catch (error) {
          await setSubmissionsPaused(env, true);
          return json({ error: error.message || 'تعذر فحص مساحة التخزين، أوقفنا التقديم مؤقتًا.' }, 503);
        }
        if (!capacity.allowed) return json({ error: 'مساحة التخزين قريبة من الامتلاء. أوقفنا حفظ الاستمارة حتى يفرغ الأدمن مساحة التخزين.', paused: true, ...capacity }, 423);
        try {
          const fileId = await storageUpload(env, null, bytes, code);
          try { await storageUploadAsset(env, `applications/${code}-portrait`, portrait.bytes); }
          catch (error) { await storageDelete(env, fileId).catch(() => {}); throw error; }
          const results = await env.DB.batch([
            env.DB.prepare(`UPDATE applications SET values_json = ?, labels_json = ?, pdf_key = ?, updated_at = ?, edited_by = 'student', edit_count = edit_count + 1 WHERE code = ? AND pdf_key = ?`)
              .bind(JSON.stringify({ ...payload.values, __restoredFromArchive: true }), JSON.stringify(payload.labels || {}), fileId, stamp, code, ARCHIVED_PDF_KEY)
          ]);
          if (Number(results?.[0]?.meta?.changes || 0) !== 1) {
            const current = await getRecord(env, code);
            if (!current || isArchivedRecord(current)) await storageDelete(env, [fileId, `applications/${code}-portrait`]).catch(() => {});
            return json({ error: 'تعذر استعادة الاستمارة المؤرشفة أو تم تحديثها بالفعل. ابحث عنها من جديد.' }, 409);
          }
          return json({ ok: true, code, updatedAt: stamp, editedBy: 'student', restoredFromArchive: true });
        } finally { await releaseStorageReservation(env, reservedBytes).catch(() => {}); }
      }
      if (payload.mode === 'edit') {
        if (!existing) return json({ error: 'رمز الاستمارة غير صحيح.' }, 404);
        const conflict = await findIdentifierConflict(env, payload.values, code, JSON.parse(existing.values_json || '{}'));
        if (conflict) return json({ error: conflict }, 409);
        const savedBytes = payload.keepAttachments === true ? await makeAdminPdf(env, existing.pdf_key, bytes) : bytes;
        const fileId = await storageUpload(env, existing.pdf_key, savedBytes, code);
        if (portrait) await storageUploadAsset(env, `applications/${code}-portrait`, portrait.bytes);
        const updatedValues = JSON.parse(existing.values_json || '{}').__restoredFromArchive ? { ...payload.values, __restoredFromArchive: true } : (payload.values || {});
        await env.DB.prepare('UPDATE applications SET values_json = ?, labels_json = ?, pdf_key = ?, updated_at = ?, edited_by = ?, edit_count = edit_count + 1 WHERE code = ?')
          .bind(JSON.stringify(updatedValues), JSON.stringify(payload.labels || {}), fileId, stamp, 'student', code).run();
        return json({ ok: true, code, updatedAt: stamp, editedBy: 'student' });
      }
      if (existing) return json({ error: 'رمز الاستمارة مستخدم. أعد المحاولة.' }, 409);
      const conflict = await findIdentifierConflict(env, payload.values, '');
      if (conflict) return json({ error: conflict }, 409);
      const visitorBucket = await submissionBucket(payload.visitorId);
      if (!visitorBucket) return json({ error: 'تعذر التحقق من جلسة الإرسال. حدّث الصفحة ثم أعد المحاولة.' }, 400);
      const waiting = await submissionWaitSeconds(env, visitorBucket);
      if (waiting) return json({ error: cooldownMessage(waiting), waitSeconds: waiting }, 429);
      const reservedBytes = bytes.length + portrait.bytes.length;
      let capacity;
      try { capacity = await reserveStorageCapacity(env, reservedBytes); }
      catch (error) {
        await setSubmissionsPaused(env, true);
        return json({ error: error.message || 'تعذر فحص مساحة التخزين، أوقفنا التقديم مؤقتًا.' }, 503);
      }
      if (!capacity.allowed) return json({ error: 'تم إيقاف التقديم تلقائيًا قبل امتلاء مساحة التخزين. نزّل الدفعة واحذفها، ثم أعد فتح التقديم من غرفة الأدمن.', paused: true, ...capacity }, 423);
      try {
      const fileId = await storageUpload(env, null, bytes, code);
      try { await storageUploadAsset(env, `applications/${code}-portrait`, portrait.bytes); }
      catch (error) { await storageDelete(env, fileId).catch(() => {}); throw error; }
      const nowSeconds = Math.floor(Date.now() / 1000);
      const results = await env.DB.batch([
        env.DB.prepare(`INSERT INTO applications(code, values_json, labels_json, pdf_key, created_at, updated_at, edited_by, edit_count)
          SELECT ?, ?, ?, ?, ?, ?, NULL, 0
          WHERE NOT EXISTS (SELECT 1 FROM rate_limits WHERE bucket = ? AND window_start > ?)
            AND NOT EXISTS (SELECT 1 FROM applications WHERE code = ?)
            AND NOT EXISTS (SELECT 1 FROM applications WHERE json_extract(values_json, '$.idNumber') = ?)
            AND NOT EXISTS (SELECT 1 FROM applications WHERE json_extract(values_json, '$.phone') = ?)`)
          .bind(code, JSON.stringify(payload.values), JSON.stringify(payload.labels || {}), fileId, stamp, stamp,
            visitorBucket, nowSeconds - 900, code, payload.values.idNumber, payload.values.phone),
        env.DB.prepare('INSERT OR REPLACE INTO rate_limits(bucket, window_start, hits) SELECT ?, ?, 1 WHERE changes() > 0')
          .bind(visitorBucket, nowSeconds)
      ]);
      if (Number(results?.[0]?.meta?.changes || 0) !== 1) {
        await storageDelete(env, fileId).catch(() => {});
        await storageDelete(env, `applications/${code}-portrait`).catch(() => {});
        const waitAgain = await submissionWaitSeconds(env, visitorBucket);
        if (waitAgain) return json({ error: cooldownMessage(waitAgain), waitSeconds: waitAgain }, 429);
        const latestConflict = await findIdentifierConflict(env, payload.values, '');
        if (latestConflict) return json({ error: latestConflict }, 409);
        return json({ error: 'رمز الاستمارة مستخدم. حدّث الصفحة وأعد المحاولة.' }, 409);
      }
      return json({ ok: true, code, createdAt: stamp });
      } finally { await releaseStorageReservation(env, reservedBytes).catch(() => {}); }
    } catch (error) { return json({ error: error.message || 'تعذر حفظ الاستمارة.' }, 400); }
  }
  return json({ error: 'المسار غير موجود.' }, 404);
}
