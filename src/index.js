// Pointeuse : API (comptes + heures privées par personne) sur Cloudflare Workers + D1.
// Les fichiers du site (dossier public/) sont servis par Workers Static Assets ;
// seules les requêtes /api/* arrivent ici (voir wrangler.jsonc, run_worker_first).
//
// Les heures sont rangées en petits documents JSON, un par mois, un par semaine de planning,
// plus les réglages : « m-2026-10 », « p-2026-10-26 » (lundi de la semaine), « settings ».

const ENC = new TextEncoder();
const PBKDF2_ITER = 100000; // maximum accepté par WebCrypto sur Workers
const SESSION_DAYS = 90;
const COOKIE = 'pointeuse_session';
const MAX_DOCS = 2000; // documents par compte (plus de 80 ans de mois et de semaines)
const MAX_BODY = 60000; // octets par requête
const USER_RE = /^[a-z0-9][a-z0-9_.-]{2,23}$/;
const DOC_RE = /^(settings|m-\d{4}-(0[1-9]|1[0-2])|p-\d{4}-\d{2}-\d{2})$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;
const RESET_MINUTES = 60; // durée de validité d'un lien de réinitialisation

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}

/* ---------- utilitaires ---------- */
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const randomToken = (n = 32) => b64u(crypto.getRandomValues(new Uint8Array(n)));
const sha256 = async (s) => b64u(await crypto.subtle.digest('SHA-256', ENC.encode(s)));

function safeEqual(a, b) {
  a = String(a); b = String(b);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

async function hashPassword(password, saltB64, iterations) {
  const key = await crypto.subtle.importKey('raw', ENC.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64u(saltB64), iterations }, key, 256);
  return b64u(bits);
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers },
  });
}

function sessionCookie(value, maxAge, secure) {
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

function readCookie(request, name) {
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

async function readJson(request) {
  const type = request.headers.get('Content-Type') || '';
  if (!type.includes('application/json')) throw new HttpError(415, 'Requête invalide.');
  const text = await request.text();
  if (text.length > MAX_BODY) throw new HttpError(413, 'Envoi trop volumineux.');
  try {
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object') throw 0;
    return data;
  } catch (e) {
    throw new HttpError(400, 'Requête invalide.');
  }
}

/* ---------- base de données ---------- */
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
     id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE,
     pw_hash TEXT NOT NULL, pw_salt TEXT NOT NULL, pw_iter INTEGER NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (
     token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id)`,
  `CREATE TABLE IF NOT EXISTS docs (
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL,
     data TEXT NOT NULL, updated_at TEXT NOT NULL,
     PRIMARY KEY (user_id, id))`,
  `CREATE TABLE IF NOT EXISTS attempts (key TEXT NOT NULL, ts INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS attempts_key ON attempts(key, ts)`,
  `CREATE TABLE IF NOT EXISTS team_weeks (
     week TEXT PRIMARY KEY, draft TEXT, published TEXT, published_at TEXT, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS team_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS password_resets (
     token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL)`,
  // Clé du widget iPhone : lecture seule, une par compte (en créer une nouvelle remplace l'ancienne).
  `CREATE TABLE IF NOT EXISTS widget_keys (
     user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
     token_hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL)`,
];
let schemaReady = null;
async function migrate(env) {
  await env.DB.batch(SCHEMA.map((sql) => env.DB.prepare(sql)));
  // Colonne e-mail ajoutée après coup : les bases déjà créées n'en ont pas.
  const { results } = await env.DB.prepare('PRAGMA table_info(users)').all();
  if (!results.some((c) => c.name === 'email')) {
    // Deux instances peuvent lancer la migration en même temps : la seconde trouve la colonne déjà là.
    try { await env.DB.prepare('ALTER TABLE users ADD COLUMN email TEXT').run(); }
    catch (e) { if (!String(e && e.message).includes('duplicate column')) throw e; }
  }
  await env.DB.prepare('CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users(email) WHERE email IS NOT NULL').run();
}
function ensureSchema(env) {
  // Crée les tables au premier appel (sans effet si elles existent déjà).
  if (!schemaReady) schemaReady = migrate(env).catch((e) => { schemaReady = null; throw e; });
  return schemaReady;
}

/* ---------- limitation des essais ---------- */
async function tooMany(env, key, max, windowSec) {
  const since = Math.floor(Date.now() / 1000) - windowSec;
  const row = await env.DB.prepare('SELECT COUNT(*) AS c FROM attempts WHERE key = ? AND ts > ?').bind(key, since).first();
  return (row ? row.c : 0) >= max;
}
async function noteAttempt(env, key) {
  const now = Math.floor(Date.now() / 1000);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO attempts (key, ts) VALUES (?, ?)').bind(key, now),
    env.DB.prepare('DELETE FROM attempts WHERE ts < ?').bind(now - 86400),
  ]);
}
const clientIp = (request) => request.headers.get('CF-Connecting-IP') || 'inconnue';

/* ---------- sessions ---------- */
async function startSession(env, request, userId) {
  const token = randomToken(32);
  const now = Math.floor(Date.now() / 1000);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
    env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
      .bind(await sha256(token), userId, now + SESSION_DAYS * 86400, now),
  ]);
  const secure = new URL(request.url).protocol === 'https:';
  return sessionCookie(token, SESSION_DAYS * 86400, secure);
}

async function currentUser(env, request) {
  const token = readCookie(request, COOKIE);
  if (!token) return null;
  const tokenHash = await sha256(token);
  const row = await env.DB.prepare(
    'SELECT u.id AS id, u.username AS username, u.email AS email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?'
  ).bind(tokenHash, Math.floor(Date.now() / 1000)).first();
  return row ? { id: row.id, username: row.username, email: row.email, tokenHash } : null;
}

async function requireUser(env, request) {
  const user = await currentUser(env, request);
  if (!user) throw new HttpError(401, 'Connectez-vous pour continuer.', { inviteRequired: !!env.INVITE_CODE });
  return user;
}

/* ---------- comptes ---------- */
const mailReady = (env) => !!(env.EMAIL && env.MAIL_FROM);
const publicUser = (env, username, email) => ({ username, email: email || null, mail: mailReady(env) });

function checkPassword(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 200) {
    throw new HttpError(400, 'Le mot de passe doit contenir entre 8 et 200 caractères.');
  }
}
function cleanEmail(raw) {
  const email = String(raw || '').trim().toLowerCase();
  if (!email) throw new HttpError(400, 'Saisissez votre adresse e-mail : elle sert à récupérer votre mot de passe.');
  if (email.length > 254 || !EMAIL_RE.test(email)) throw new HttpError(400, 'Adresse e-mail invalide. Vérifiez-la puis réessayez.');
  return email;
}
const isUniqueError = (e, col) => String(e && e.message).includes('UNIQUE') && String(e && e.message).includes(col);

async function register(env, request) {
  const body = await readJson(request);
  const username = String(body.username || '').trim().toLowerCase();
  const password = body.password;
  const ip = 'reg:' + clientIp(request);
  if (await tooMany(env, ip, 20, 3600)) throw new HttpError(429, 'Trop de créations de compte. Réessayez plus tard.');
  await noteAttempt(env, ip);
  if (env.INVITE_CODE && !safeEqual(String(body.invite || '').trim(), env.INVITE_CODE)) {
    throw new HttpError(403, 'Code d’invitation incorrect. Demandez-le à la personne qui gère la Pointeuse.');
  }
  if (!USER_RE.test(username)) {
    throw new HttpError(400, 'Identifiant : 3 à 24 caractères (lettres minuscules, chiffres, point, tiret, tiret bas), en commençant par une lettre ou un chiffre.');
  }
  checkPassword(password);
  const email = cleanEmail(body.email);
  const id = randomToken(12);
  const salt = b64u(crypto.getRandomValues(new Uint8Array(16)));
  const hash = await hashPassword(password, salt, PBKDF2_ITER);
  try {
    await env.DB.prepare('INSERT INTO users (id, username, email, pw_hash, pw_salt, pw_iter, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(id, username, email, hash, salt, PBKDF2_ITER, new Date().toISOString()).run();
  } catch (e) {
    if (isUniqueError(e, 'email')) throw new HttpError(409, 'Cette adresse e-mail est déjà utilisée par un autre compte.');
    if (String(e && e.message).includes('UNIQUE')) throw new HttpError(409, 'Cet identifiant est déjà pris. Essayez-en un autre.');
    throw e;
  }
  const cookie = await startSession(env, request, id);
  return json({ user: publicUser(env, username, email) }, 201, { 'Set-Cookie': cookie });
}

async function login(env, request) {
  const body = await readJson(request);
  const username = String(body.username || '').trim().toLowerCase();
  const password = typeof body.password === 'string' ? body.password.slice(0, 200) : '';
  const kUser = 'u:' + username, kIp = 'ip:' + clientIp(request);
  if ((await tooMany(env, kUser, 8, 900)) || (await tooMany(env, kIp, 30, 900))) {
    throw new HttpError(429, 'Trop d’essais. Réessayez dans quelques minutes.');
  }
  const row = USER_RE.test(username)
    ? await env.DB.prepare('SELECT id, email, pw_hash, pw_salt, pw_iter FROM users WHERE username = ?').bind(username).first()
    : null;
  // Même durée de calcul que l'identifiant existe ou non.
  const salt = row ? row.pw_salt : 'AAAAAAAAAAAAAAAAAAAAAA';
  const hash = await hashPassword(password, salt, row ? row.pw_iter : PBKDF2_ITER);
  if (!row || !safeEqual(hash, row.pw_hash)) {
    await Promise.all([noteAttempt(env, kUser), noteAttempt(env, kIp)]);
    throw new HttpError(401, 'Identifiant ou mot de passe incorrect.', { inviteRequired: !!env.INVITE_CODE });
  }
  await env.DB.prepare('DELETE FROM attempts WHERE key = ?').bind(kUser).run();
  const cookie = await startSession(env, request, row.id);
  return json({ user: publicUser(env, username, row.email) }, 200, { 'Set-Cookie': cookie });
}

async function logout(env, request) {
  const user = await currentUser(env, request);
  if (user) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(user.tokenHash).run();
  const secure = new URL(request.url).protocol === 'https:';
  return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie('', 0, secure) });
}

async function verifyPassword(env, userId, password) {
  const row = await env.DB.prepare('SELECT pw_hash, pw_salt, pw_iter FROM users WHERE id = ?').bind(userId).first();
  if (!row || typeof password !== 'string') return false;
  return safeEqual(await hashPassword(password.slice(0, 200), row.pw_salt, row.pw_iter), row.pw_hash);
}

async function checkCurrentPassword(env, user, password) {
  if (await tooMany(env, 'pw:' + user.id, 8, 900)) throw new HttpError(429, 'Trop d’essais. Réessayez dans quelques minutes.');
  if (!(await verifyPassword(env, user.id, password))) {
    await noteAttempt(env, 'pw:' + user.id);
    throw new HttpError(403, 'Le mot de passe actuel est incorrect.');
  }
}

async function changePassword(env, request) {
  const user = await requireUser(env, request);
  const body = await readJson(request);
  await checkCurrentPassword(env, user, body.current);
  checkPassword(body.next);
  const salt = b64u(crypto.getRandomValues(new Uint8Array(16)));
  const hash = await hashPassword(body.next, salt, PBKDF2_ITER);
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET pw_hash = ?, pw_salt = ?, pw_iter = ? WHERE id = ?').bind(hash, salt, PBKDF2_ITER, user.id),
    // les autres appareils doivent se reconnecter
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').bind(user.id, user.tokenHash),
    env.DB.prepare('DELETE FROM password_resets WHERE user_id = ?').bind(user.id),
  ]);
  return json({ ok: true });
}

async function changeEmail(env, request) {
  const user = await requireUser(env, request);
  const body = await readJson(request);
  await checkCurrentPassword(env, user, body.password);
  const email = cleanEmail(body.email);
  try {
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET email = ? WHERE id = ?').bind(email, user.id),
      // un lien envoyé à l'ancienne adresse ne doit plus servir
      env.DB.prepare('DELETE FROM password_resets WHERE user_id = ?').bind(user.id),
    ]);
  } catch (e) {
    if (isUniqueError(e, 'email')) throw new HttpError(409, 'Cette adresse e-mail est déjà utilisée par un autre compte.');
    throw e;
  }
  return json({ user: publicUser(env, user.username, email) });
}

/* ---------- mot de passe oublié (lien par e-mail, Cloudflare Email Service) ---------- */
function resetMail(username, link) {
  const text = `Bonjour ${username},

Quelqu'un (sans doute vous) a demandé à changer le mot de passe de votre compte Pointeuse.
Pour choisir un nouveau mot de passe, ouvrez ce lien dans l'heure qui vient :

${link}

Si vous n'avez rien demandé, ignorez ce message : votre mot de passe reste le même.`;
  const html = `<p>Bonjour ${username},</p>
<p>Quelqu'un (sans doute vous) a demandé à changer le mot de passe de votre compte Pointeuse.</p>
<p><a href="${link}">Choisir un nouveau mot de passe</a></p>
<p>Le lien est valable une heure et ne sert qu'une fois. Si vous n'avez rien demandé, ignorez ce message : votre mot de passe reste le même.</p>`;
  return { subject: 'Votre mot de passe Pointeuse', text, html };
}

async function forgotPassword(env, request, ctx) {
  if (!mailReady(env)) {
    throw new HttpError(503, 'La récupération par e-mail n’est pas encore configurée : demandez à la personne qui gère la Pointeuse.');
  }
  const body = await readJson(request);
  const login = String(body.login || '').trim().toLowerCase().slice(0, 254);
  if (!login) throw new HttpError(400, 'Saisissez votre identifiant ou votre adresse e-mail.');
  const kIp = 'fp:' + clientIp(request);
  if (await tooMany(env, kIp, 10, 3600)) throw new HttpError(429, 'Trop de demandes. Réessayez plus tard.');
  await noteAttempt(env, kIp);
  // Même réponse que le compte existe ou non, et l'e-mail part en arrière-plan.
  const done = json({ ok: true });
  const row = await env.DB.prepare('SELECT id, username, email FROM users WHERE username = ? OR email = ?').bind(login, login).first();
  if (!row || !row.email) return done;
  const kUser = 'fpu:' + row.id;
  if (await tooMany(env, kUser, 3, 3600)) return done;
  await noteAttempt(env, kUser);
  const token = randomToken(32);
  const now = Math.floor(Date.now() / 1000);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM password_resets WHERE user_id = ? OR expires_at < ?').bind(row.id, now),
    env.DB.prepare('INSERT INTO password_resets (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
      .bind(await sha256(token), row.id, now + RESET_MINUTES * 60, now),
  ]);
  // Le jeton est dans le fragment (#) : il n'apparaît ni dans les journaux du serveur ni dans l'en-tête Referer.
  const link = new URL(request.url).origin + '/#reset=' + token;
  const send = env.EMAIL.send({ to: row.email, from: { email: env.MAIL_FROM, name: 'Pointeuse' }, ...resetMail(row.username, link) })
    .catch((e) => console.error('Envoi de l’e-mail impossible :', e && e.code, e && e.message));
  if (ctx) ctx.waitUntil(send); else await send;
  return done;
}

async function resetPassword(env, request) {
  const body = await readJson(request);
  const kIp = 'rp:' + clientIp(request);
  if (await tooMany(env, kIp, 20, 3600)) throw new HttpError(429, 'Trop d’essais. Réessayez plus tard.');
  const token = typeof body.token === 'string' ? body.token.slice(0, 100) : '';
  const now = Math.floor(Date.now() / 1000);
  const row = token
    ? await env.DB.prepare(
      'SELECT r.user_id AS id, u.username AS username, u.email AS email FROM password_resets r JOIN users u ON u.id = r.user_id WHERE r.token_hash = ? AND r.expires_at > ?'
    ).bind(await sha256(token), now).first()
    : null;
  if (!row) {
    await noteAttempt(env, kIp);
    throw new HttpError(400, 'Ce lien n’est plus valable (il a déjà servi ou il a expiré). Demandez-en un nouveau.');
  }
  checkPassword(body.password);
  const salt = b64u(crypto.getRandomValues(new Uint8Array(16)));
  const hash = await hashPassword(body.password, salt, PBKDF2_ITER);
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET pw_hash = ?, pw_salt = ?, pw_iter = ? WHERE id = ?').bind(hash, salt, PBKDF2_ITER, row.id),
    env.DB.prepare('DELETE FROM password_resets WHERE user_id = ?').bind(row.id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(row.id),
    env.DB.prepare('DELETE FROM widget_keys WHERE user_id = ?').bind(row.id),
    env.DB.prepare('DELETE FROM attempts WHERE key = ?').bind('u:' + row.username),
  ]);
  const cookie = await startSession(env, request, row.id);
  return json({ user: publicUser(env, row.username, row.email) }, 200, { 'Set-Cookie': cookie });
}

async function deleteAccount(env, request) {
  const user = await requireUser(env, request);
  const body = await readJson(request);
  await checkCurrentPassword(env, user, body.password);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM docs WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM password_resets WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM widget_keys WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
  ]);
  const secure = new URL(request.url).protocol === 'https:';
  return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie('', 0, secure) });
}

/* ---------- heures et planning ---------- */
const time = (v) => (typeof v === 'string' && TIME_RE.test(v) ? v : undefined);

// Ne garde que les champs connus, au bon format : un document ne peut contenir que des heures et des notes courtes.
function cleanDoc(id, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Données invalides.');
  if (id === 'settings') {
    const weekly = Number(body.weekly);
    const half = (v, max) => Math.max(0, Math.min(max, Math.round(v * 2) / 2));
    const school = Number(body.school), cp = Number(body.cp);
    // weekly : durée de référence ; school : heures comptées pour une semaine de cours (alternance).
    const out = { weekly: Number.isFinite(weekly) ? half(weekly, 80) : 35, school: Number.isFinite(school) ? half(school, 60) : 35 };
    if (body.alt === true) out.alt = true;
    // cp : heures comptées par jour de congé payé (7 par défaut).
    out.cp = Number.isFinite(cp) ? Math.max(0, Math.min(24, Math.round(cp * 4) / 4)) : 7;
    // Nom affiché sur le relevé envoyé au patron (texte libre, court, sans caractères de contrôle).
    const name = typeof body.name === 'string' ? body.name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 60) : '';
    if (name) out.name = name;
    return out;
  }
  const src = body.days && typeof body.days === 'object' && !Array.isArray(body.days) ? body.days : {};
  const prefix = id.startsWith('m-') ? id.slice(2) : null; // un mois ne contient que ses propres jours
  const days = {};
  for (const [ds, raw] of Object.entries(src).slice(0, 40)) {
    if (!DAY_RE.test(ds) || (prefix && !ds.startsWith(prefix + '-')) || !raw || typeof raw !== 'object') continue;
    const e = {};
    // Coupure : second service in2 → out2 (pointage) ou start2 → end2 (planning), seulement après un premier service.
    if (prefix) {
      // Congé payé (cp) ou jour off : pas d'horaires ce jour-là.
      if (raw.cp === true) e.cp = true;
      else if (raw.off === true) e.off = true;
      else {
        if (time(raw.in)) e.in = raw.in;
        if (time(raw.out) && e.in) e.out = raw.out;
        if (time(raw.in2) && e.out) e.in2 = raw.in2;
        if (time(raw.out2) && e.in2) e.out2 = raw.out2;
      }
      if (typeof raw.note === 'string' && raw.note.trim()) e.note = raw.note.trim().slice(0, 80);
    } else {
      if (raw.off === true) e.off = true;
      else if (time(raw.start) && time(raw.end)) {
        e.start = raw.start; e.end = raw.end;
        if (time(raw.start2) && time(raw.end2)) { e.start2 = raw.start2; e.end2 = raw.end2; }
      }
    }
    if (Object.keys(e).length) days[ds] = e;
  }
  // Planning : la semaine peut être une semaine de cours (alternance).
  return !prefix && body.school === true ? { days, school: true } : { days };
}

async function listDocs(env, request) {
  const user = await requireUser(env, request);
  const { results } = await env.DB.prepare('SELECT id, data FROM docs WHERE user_id = ? LIMIT ?').bind(user.id, MAX_DOCS).all();
  const docs = {};
  for (const r of results) { try { docs[r.id] = JSON.parse(r.data); } catch (e) { /* ligne illisible : ignorée */ } }
  return json({ user: publicUser(env, user.username, user.email), docs, team: await myTeamWeeks(env, user) });
}

async function putDoc(env, request, rawId) {
  const user = await requireUser(env, request);
  const id = decodeURIComponent(rawId);
  if (!DOC_RE.test(id)) throw new HttpError(400, 'Document invalide.');
  const clean = cleanDoc(id, await readJson(request));
  const empty = clean.days && !Object.keys(clean.days).length && !clean.school;
  if (empty) {
    await env.DB.prepare('DELETE FROM docs WHERE user_id = ? AND id = ?').bind(user.id, id).run();
    return json({ ok: true });
  }
  const exists = await env.DB.prepare('SELECT 1 AS x FROM docs WHERE user_id = ? AND id = ?').bind(user.id, id).first();
  if (!exists) {
    const row = await env.DB.prepare('SELECT COUNT(*) AS c FROM docs WHERE user_id = ?').bind(user.id).first();
    if (row && row.c >= MAX_DOCS) throw new HttpError(413, 'Espace plein pour ce compte.');
  }
  await env.DB.prepare(
    `INSERT INTO docs (user_id, id, data, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
  ).bind(user.id, id, JSON.stringify(clean), new Date().toISOString()).run();
  return json({ ok: true });
}

/* ---------- planning d'équipe (responsable → serveurs) ---------- */
// Le responsable (identifiants listés dans MANAGERS) prépare un brouillon par semaine, puis le publie.
// Chaque compte de l'équipe lit le planning publié, en lecture seule ; ses propres horaires y deviennent
// son « prévu ». Une semaine = une ligne de team_weeks ; rows = { idDuCompte: { "AAAA-MM-JJ": horaires } }.
const isManager = (env, username) => String(env.MANAGERS || '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean).includes(username);
const WEEK_RE = /^\d{4}-\d{2}-\d{2}$/;
function weekDays(week) {
  if (!WEEK_RE.test(week)) throw new HttpError(400, 'Semaine invalide.');
  const d0 = new Date(week + 'T00:00:00Z');
  if (Number.isNaN(d0.getTime()) || d0.getUTCDay() !== 1) throw new HttpError(400, 'La semaine doit commencer un lundi.');
  return Array.from({ length: 7 }, (_, i) => new Date(d0.getTime() + i * 864e5).toISOString().slice(0, 10));
}
const parseJson = (s) => { try { return s ? JSON.parse(s) : null; } catch (e) { return null; } };

// Comptes avec le nom affiché sur leur relevé (Réglages), sinon leur identifiant.
async function accounts(env) {
  const { results } = await env.DB.prepare(
    "SELECT u.id AS id, u.username AS username, d.data AS settings FROM users u LEFT JOIN docs d ON d.user_id = u.id AND d.id = 'settings'"
  ).all();
  return results.map((r) => ({ id: r.id, username: r.username, name: ((parseJson(r.settings) || {}).name || '').trim() || r.username }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}
async function teamMembers(env, all) {
  const row = await env.DB.prepare("SELECT value FROM team_meta WHERE key = 'members'").first();
  const ids = parseJson(row && row.value);
  return Array.isArray(ids) ? all.filter((a) => ids.includes(a.id)) : all; // pas encore réglé : tout le monde
}

// Congés posés par les membres sur la semaine (pour ne pas planifier quelqu'un d'absent).
async function teamLeave(env, ids, days) {
  const months = [...new Set(days.map((d) => 'm-' + d.slice(0, 7)))];
  if (!ids.length) return {};
  const { results } = await env.DB.prepare(
    `SELECT user_id, data FROM docs WHERE id IN (${months.map(() => '?').join(',')}) AND user_id IN (${ids.map(() => '?').join(',')})`
  ).bind(...months, ...ids).all();
  const leave = {};
  for (const r of results) {
    const m = (parseJson(r.data) || {}).days || {};
    for (const ds of days) if (m[ds] && m[ds].cp) (leave[r.user_id] = leave[r.user_id] || []).push(ds);
  }
  return leave;
}

function cleanRows(body, days, memberIds) {
  const src = body && typeof body.rows === 'object' && !Array.isArray(body.rows) ? body.rows : {};
  const rows = {};
  for (const id of memberIds) {
    if (!src[id] || typeof src[id] !== 'object') continue;
    const picked = {};
    for (const ds of days) if (src[id][ds]) picked[ds] = src[id][ds];
    const { days: clean } = cleanDoc('p-' + days[0], { days: picked });
    if (Object.keys(clean).length) rows[id] = clean;
  }
  return { rows };
}

async function getTeamWeek(env, request, week) {
  const user = await requireUser(env, request);
  const days = weekDays(week), manager = isManager(env, user.username);
  const all = await accounts(env), members = await teamMembers(env, all);
  const row = await env.DB.prepare('SELECT draft, published, published_at FROM team_weeks WHERE week = ?').bind(week).first();
  const out = {
    manager, me: user.id, days,
    members: members.map((a) => ({ id: a.id, name: a.name })),
    leave: await teamLeave(env, members.map((a) => a.id), days),
    published: parseJson(row && row.published), publishedAt: (row && row.published_at) || null,
  };
  if (manager) {
    out.draft = parseJson(row && row.draft);
    out.accounts = all.map((a) => ({ id: a.id, name: a.name, username: a.username, inTeam: members.some((m) => m.id === a.id) }));
  }
  return json(out);
}

async function requireManager(env, request) {
  const user = await requireUser(env, request);
  if (!isManager(env, user.username)) throw new HttpError(403, 'Réservé au responsable du planning.');
  return user;
}

async function putTeamWeek(env, request, week) {
  await requireManager(env, request);
  const days = weekDays(week), members = await teamMembers(env, await accounts(env));
  const draft = cleanRows(await readJson(request), days, members.map((a) => a.id));
  await env.DB.prepare(
    `INSERT INTO team_weeks (week, draft, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(week) DO UPDATE SET draft = excluded.draft, updated_at = excluded.updated_at`
  ).bind(week, JSON.stringify(draft), new Date().toISOString()).run();
  return json({ draft });
}

async function publishTeamWeek(env, request, week) {
  await requireManager(env, request);
  weekDays(week);
  const row = await env.DB.prepare('SELECT draft FROM team_weeks WHERE week = ?').bind(week).first();
  if (!row || !row.draft) throw new HttpError(400, 'Le planning de cette semaine est vide : rien à publier.');
  const at = new Date().toISOString();
  await env.DB.prepare('UPDATE team_weeks SET published = draft, published_at = ?, updated_at = ? WHERE week = ?').bind(at, at, week).run();
  return json({ published: parseJson(row.draft), publishedAt: at });
}

async function putTeamMembers(env, request) {
  await requireManager(env, request);
  const body = await readJson(request);
  const all = await accounts(env), wanted = Array.isArray(body.members) ? body.members.map(String) : [];
  const ids = all.filter((a) => wanted.includes(a.id)).map((a) => a.id);
  await env.DB.prepare("INSERT INTO team_meta (key, value) VALUES ('members', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(JSON.stringify(ids)).run();
  return json({ members: ids });
}

// Plannings publiés qui concernent ce compte (4 semaines passées et à venir), joints à /api/docs.
async function myTeamWeeks(env, user) {
  const since = new Date(Date.now() - 35 * 864e5).toISOString().slice(0, 10);
  const { results } = await env.DB.prepare('SELECT week, published, published_at FROM team_weeks WHERE published IS NOT NULL AND week >= ?').bind(since).all();
  const weeks = {};
  for (const r of results) {
    const rows = (parseJson(r.published) || {}).rows || {};
    weeks[r.week] = { publishedAt: r.published_at, days: rows[user.id] || {} };
  }
  return { manager: isManager(env, user.username), weeks };
}

/* ---------- widget iPhone (Scriptable) ---------- */
async function widgetKeyInfo(env, request) {
  const user = await requireUser(env, request);
  const row = await env.DB.prepare('SELECT created_at FROM widget_keys WHERE user_id = ?').bind(user.id).first();
  return json({ createdAt: row ? row.created_at : null });
}
async function newWidgetKey(env, request) {
  const user = await requireUser(env, request);
  const key = 'pw_' + randomToken(24);
  await env.DB.prepare('INSERT INTO widget_keys (user_id, token_hash, created_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET token_hash = excluded.token_hash, created_at = excluded.created_at')
    .bind(user.id, await sha256(key), Math.floor(Date.now() / 1000)).run();
  return json({ key });
}
async function deleteWidgetKey(env, request) {
  const user = await requireUser(env, request);
  await env.DB.prepare('DELETE FROM widget_keys WHERE user_id = ?').bind(user.id).run();
  return json({ ok: true });
}
// Données du jour et de la semaine pour le widget : ?d=AAAA-MM-JJ (date du téléphone).
async function widgetData(env, request, url) {
  const m = /^Bearer (pw_[A-Za-z0-9_-]{20,60})$/.exec(request.headers.get('Authorization') || '');
  const row = m ? await env.DB.prepare('SELECT user_id FROM widget_keys WHERE token_hash = ?').bind(await sha256(m[1])).first() : null;
  if (!row) throw new HttpError(401, 'Clé du widget invalide : créez-en une nouvelle dans Réglages.');
  const d = url.searchParams.get('d') || '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new HttpError(400, 'Date invalide.');
  const day = new Date(d + 'T12:00:00Z');
  if (isNaN(day)) throw new HttpError(400, 'Date invalide.');
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
  const mon = day.toISOString().slice(0, 10);
  const ids = ['settings', 'm-' + d.slice(0, 7), 'm-' + mon.slice(0, 7), 'p-' + mon];
  const { results } = await env.DB.prepare('SELECT id, data FROM docs WHERE user_id = ? AND id IN (?, ?, ?, ?)').bind(row.user_id, ...ids).all();
  const docs = {};
  for (const r of results) docs[r.id] = parseJson(r.data);
  const tw = await env.DB.prepare('SELECT published FROM team_weeks WHERE week = ? AND published IS NOT NULL').bind(mon).first();
  const team = tw ? (((parseJson(tw.published) || {}).rows || {})[row.user_id] || {}) : null;
  const plan = docs['p-' + mon] || {};
  // Semaines de cours du mois (alternance) : nécessaires au total du mois.
  const first = new Date(d.slice(0, 7) + '-01T12:00:00Z');
  first.setUTCDate(first.getUTCDate() - 6);
  const { results: pw } = await env.DB.prepare("SELECT id, data FROM docs WHERE user_id = ? AND id >= ? AND id <= ?")
    .bind(row.user_id, 'p-' + first.toISOString().slice(0, 10), 'p-' + d.slice(0, 7) + '-31').all();
  const schoolWeeks = pw.filter((r) => (parseJson(r.data) || {}).school).map((r) => r.id.slice(2));
  return json({
    monday: mon,
    settings: docs.settings || {},
    days: { ...((docs['m-' + mon.slice(0, 7)] || {}).days || {}), ...((docs['m-' + d.slice(0, 7)] || {}).days || {}) },
    plan: team || plan.days || {},
    published: !!team,
    school: !!plan.school,
    schoolWeeks,
  });
}

/* ---------- routage ---------- */
function checkOrigin(request) {
  const m = request.method;
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return;
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) throw new HttpError(403, 'Requête refusée.');
}

async function route(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '');
  const method = request.method;
  checkOrigin(request);
  await ensureSchema(env);

  if (path === '/api/me' && method === 'DELETE') return deleteAccount(env, request);
  if (path === '/api/register' && method === 'POST') return register(env, request);
  if (path === '/api/login' && method === 'POST') return login(env, request);
  if (path === '/api/logout' && method === 'POST') return logout(env, request);
  if (path === '/api/password' && method === 'POST') return changePassword(env, request);
  if (path === '/api/email' && method === 'POST') return changeEmail(env, request);
  if (path === '/api/forgot' && method === 'POST') return forgotPassword(env, request, ctx);
  if (path === '/api/reset' && method === 'POST') return resetPassword(env, request);
  if (path === '/api/docs' && method === 'GET') return listDocs(env, request);
  if (path === '/api/widget' && method === 'GET') return widgetData(env, request, url);
  if (path === '/api/widget-key' && method === 'GET') return widgetKeyInfo(env, request);
  if (path === '/api/widget-key' && method === 'POST') return newWidgetKey(env, request);
  if (path === '/api/widget-key' && method === 'DELETE') return deleteWidgetKey(env, request);
  const m = /^\/api\/docs\/([^/]+)$/.exec(path);
  if (m && method === 'PUT') return putDoc(env, request, m[1]);
  if (path === '/api/team-members' && method === 'PUT') return putTeamMembers(env, request);
  const t = /^\/api\/team\/(\d{4}-\d{2}-\d{2})(\/publish)?$/.exec(path);
  if (t && !t[2] && method === 'GET') return getTeamWeek(env, request, t[1]);
  if (t && !t[2] && method === 'PUT') return putTeamWeek(env, request, t[1]);
  if (t && t[2] && method === 'POST') return publishTeamWeek(env, request, t[1]);
  throw new HttpError(404, 'Introuvable.');
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      return await route(request, env, ctx);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message, ...(e.extra || {}) }, e.status);
      console.error('Erreur serveur :', e && e.stack ? e.stack : e);
      return json({ error: 'Erreur du serveur. Réessayez dans un instant.' }, 500);
    }
  },
};
