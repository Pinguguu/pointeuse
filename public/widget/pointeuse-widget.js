// Pointeuse — widget iPhone pour l'app Scriptable (gratuite sur l'App Store).
// Ce script est généré depuis Réglages → Widget iPhone : l'adresse et la clé ci-dessous sont déjà remplies.
// La clé ne permet que de LIRE vos heures. Pour la révoquer : Réglages → Widget iPhone → Désactiver.
//
// Tailles : petit, moyen, et écran verrouillé (rectangle, rond, ligne).
// Petit widget : mettez « semaine » dans le champ Parameter du widget pour afficher la semaine au lieu du jour.

const URL_BASE = "__URL__";
const KEY = "__KEY__";

// ---------- outils ----------
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const monday = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return x; };
const isoWeek = (d) => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const k = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - k); const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return Math.ceil(((t - y0) / 864e5 + 1) / 7); };
const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const toMin = (s) => { if (!s) return null; const [h, m] = s.split(":").map(Number); return h * 60 + m; };
const dur = (m) => { m = Math.max(0, Math.round(m || 0)); return `${Math.floor(m / 60)}h${pad(m % 60)}`; };
const span = (a, b) => { let x = toMin(b) - toMin(a); if (x < 0) x += 1440; return x; };
const MONTHS = ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"];
const WD = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];

// ---------- données (avec copie locale si le réseau ne répond pas) ----------
const NOW = new Date(), TODAY = ymd(NOW);
const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), "pointeuse-widget.json");

async function load() {
  try {
    const r = new Request(`${URL_BASE}/api/widget?d=${TODAY}`);
    r.headers = { Authorization: `Bearer ${KEY}` };
    r.timeoutInterval = 10;
    const data = await r.loadJSON();
    if (r.response.statusCode === 401) return { error: data.error || "Clé du widget invalide." };
    if (r.response.statusCode !== 200) throw new Error(data.error);
    fm.writeString(cachePath, JSON.stringify(data));
    return data;
  } catch (e) {
    if (fm.fileExists(cachePath)) {
      const data = JSON.parse(fm.readString(cachePath));
      // La copie ne vaut que pour la même semaine.
      if (data.monday === ymd(monday(NOW))) { data.offline = true; return data; }
    }
    return { error: "Pas de connexion. Le widget se mettra à jour tout seul." };
  }
}

// ---------- calculs (les mêmes que dans l'appli) ----------
function model(D) {
  const S = D.settings || {};
  const alt = !!S.alt;
  const schoolWeeks = new Set(D.schoolWeeks || []);
  if (D.school) schoolWeeks.add(D.monday);
  const entry = (ds) => D.days[ds];
  const segs = (e) => [[e.in, e.out], [e.in2, e.out2]].filter(([a]) => a);
  const openShift = (e) => !!e && !e.off && ((e.in && !e.out) || (e.in2 && !e.out2));
  const hasEntry = (e) => !!e && (!!e.off || !!e.in || !!e.cp);
  const isSchoolDay = (ds) => { const wd = parse(ds).getDay(); return alt && wd >= 1 && wd <= 5 && schoolWeeks.has(ymd(monday(parse(ds)))); };
  const schoolPerDay = Math.round((+(S.school ?? 35) || 0) * 60 / 5);
  const cpMin = Math.round((+(S.cp ?? 7) || 0) * 60);
  function worked(e, live) {
    if (!e || e.off || !e.in) return null;
    let t = 0, any = false;
    for (const [a, b] of segs(e)) { const o = b || (live ? hm(NOW) : null); if (o) { t += span(a, o); any = true; } }
    return any ? t : null;
  }
  const planned = (p) => (!p || p.off || !p.start || !p.end) ? null : span(p.start, p.end) + (p.start2 && p.end2 ? span(p.start2, p.end2) : 0);
  function dayWorked(ds) {
    const e = entry(ds);
    if (e && e.cp) return ds <= TODAY ? cpMin : null;
    if (hasEntry(e)) return worked(e, ds === TODAY);
    return isSchoolDay(ds) && ds <= TODAY ? schoolPerDay : null;
  }
  const workPlan = (ds) => isSchoolDay(ds) ? null : (D.plan || {})[ds];

  // Aujourd'hui
  const e = entry(TODAY) || {}, p = workPlan(TODAY);
  const nowM = toMin(hm(NOW));
  const inCut = e.in && e.out && !e.in2 && p && p.start2 && nowM < toMin(p.end2);
  let status, tone, big, sub, M_end = null;
  if (e.cp) { status = "Congé payé"; tone = "cp"; big = dur(cpMin); sub = "comptées aujourd'hui"; }
  else if (e.off) { status = "Jour off"; tone = "off"; big = "Repos"; sub = "profite bien"; }
  else if (openShift(e)) {
    const a = e.in2 || e.in, end = p && !p.off ? (e.in2 ? p.end2 : p.end) : null;
    status = "En poste"; tone = "in"; big = a; sub = end ? `arrivée · fin prévue ${end}` : "arrivée"; M_end = end;
  }
  else if (inCut) { status = "En coupure"; tone = "cut"; big = p.start2; sub = "reprise prévue"; }
  else if (!hasEntry(e) && isSchoolDay(TODAY)) { status = "Cours"; tone = "school"; big = dur(schoolPerDay); sub = "comptées aujourd'hui"; }
  else if (e.in) { status = "Terminée"; tone = "done"; big = dur(worked(e)); sub = "travaillées aujourd'hui"; }
  else if (p && p.off) { status = "Repos"; tone = "off"; big = "Repos"; sub = "au planning"; }
  else if (p && p.start) {
    const late = nowM > toMin(p.start);
    status = "Pas pointé"; tone = late ? "miss" : "todo"; big = p.start; sub = "service prévu";
  }
  else { status = "Rien de prévu"; tone = "none"; big = "—"; sub = "pas de planning aujourd'hui"; }

  // Lignes de service : pointé (gris) puis prévu restant (gras)
  const lines = [];
  segs(e).forEach(([a, b]) => lines.push(b ? { t: `${a} – ${b}`, done: true } : { t: `${a} – …`, done: false }));
  if (p && !p.off && p.start && !e.cp && !e.off) {
    const plan = [[p.start, p.end], ...(p.start2 && p.end2 ? [[p.start2, p.end2]] : [])];
    plan.slice(segs(e).length).forEach(([a, b]) => lines.push({ t: `${a} – ${b}`, done: false }));
  }

  // Semaine
  const mon = parse(D.monday);
  const week = [];
  let wt = 0, max = 600;
  for (let i = 0; i < 7; i++) {
    const ds = ymd(addDays(mon, i)), ex = entry(ds), w = dayWorked(ds) || 0, pl = planned(workPlan(ds)) || 0, wp = workPlan(ds);
    wt += w; max = Math.max(max, w, pl);
    // Jour passé sans rien de rempli : compté comme off (comme dans l'appli).
    const empty = ds < TODAY && !hasEntry(ex) && !isSchoolDay(ds);
    week.push({ ds, w, pl: empty ? 0 : pl, today: ds === TODAY, rest: !!(ex && ex.off) || empty || !!(wp && wp.off && !w), cp: !!(ex && ex.cp), school: !hasEntry(ex) && isSchoolDay(ds) });
  }
  const target = (+(S.weekly ?? 35) || 0) * 60;

  // Mois
  const [y, mo] = TODAY.split("-").map(Number), last = new Date(y, mo, 0).getDate();
  let mt = 0;
  for (let i = 1; i <= last; i++) { const ds = `${TODAY.slice(0, 7)}-${pad(i)}`; if (ds <= TODAY) mt += dayWorked(ds) || 0; }

  return { status, tone, big, sub, end: M_end, lines, week, max, wt, target, mt, monthName: MONTHS[mo - 1], weekNo: isoWeek(NOW), offline: D.offline };
}

// ---------- couleurs (claires / sombres, comme l'appli) ----------
const C = (l, d) => Color.dynamic(new Color(l), new Color(d));
const COL = {
  bg: C("#ffffff", "#171e2d"), ink: C("#16233b", "#e6ebf4"), muted: C("#4f5b70", "#94a0b6"), line: C("#d5dbe5", "#2a3448"),
  accent: C("#2346c9", "#8ea6ff"), track: C("#e3e9fb", "#1f2a4a"),
};
const TONES = {
  in: [C("#dcf1e7", "#143327"), C("#157a4f", "#5fd3a0")],
  cut: [C("#fbeeda", "#3a2a12"), C("#a2610a", "#f0b35e")],
  off: [C("#fbeeda", "#3a2a12"), C("#a2610a", "#f0b35e")],
  miss: [C("#fbe4e2", "#3d1a18"), C("#b3261e", "#ff8a80")],
  todo: [C("#e3e9fb", "#1f2a4a"), C("#2346c9", "#8ea6ff")],
  done: [C("#e3e9fb", "#1f2a4a"), C("#2346c9", "#8ea6ff")],
  cp: [C("#dff3f4", "#10333a"), C("#0e7c86", "#5cc8d0")],
  school: [C("#eee6fa", "#2c2142"), C("#6b3fb5", "#b99bf0")],
  none: [C("#eef1f5", "#222a3b"), C("#4f5b70", "#94a0b6")],
};

// ---------- briques ----------
function text(stack, s, size, weight, color, opts = {}) {
  const t = stack.addText(s);
  t.font = weight === "bold" ? Font.boldSystemFont(size) : weight === "semibold" ? Font.semiboldSystemFont(size) : weight === "rounded" ? Font.boldRoundedSystemFont(size) : Font.systemFont(size);
  t.textColor = color;
  if (opts.lines) t.lineLimit = opts.lines;
  if (opts.scale) t.minimumScaleFactor = opts.scale;
  return t;
}
function header(stack, left, right) {
  const h = stack.addStack(); h.centerAlignContent();
  text(h, left, 11, "semibold", COL.accent);
  h.addSpacer();
  if (right) text(h, right, 11, "", COL.muted);
}
function chip(stack, M) {
  const [bg, fg] = TONES[M.tone];
  const c = stack.addStack(); c.backgroundColor = bg; c.cornerRadius = 9; c.setPadding(2, 8, 2, 8);
  text(c, M.status, 11, "bold", fg);
}
function progress(stack, value, total, width) {
  const ctx = new DrawContext(); ctx.size = new Size(width, 5); ctx.opaque = false; ctx.respectScreenScale = true;
  const r = (x, w, color) => { const p = new Path(); p.addRoundedRect(new Rect(x, 0, w, 5), 2.5, 2.5); ctx.addPath(p); ctx.setFillColor(color); ctx.fillPath(); };
  r(0, width, Device.isUsingDarkAppearance() ? new Color("#1f2a4a") : new Color("#e3e9fb"));
  const f = total ? Math.min(1, value / total) : 0;
  if (f > 0) r(0, Math.max(5, width * f), Device.isUsingDarkAppearance() ? new Color("#8ea6ff") : new Color("#2346c9"));
  stack.addImage(ctx.getImage()).imageSize = new Size(width, 5);
}

// ---------- widgets ----------
function today(w, M) {
  header(w, "POINTEUSE", WD[NOW.getDay()] + " " + NOW.getDate());
  w.addSpacer(6);
  chip(w, M);
  w.addSpacer(4);
  text(w, M.big, 30, "rounded", COL.ink, { lines: 1, scale: 0.6 });
  text(w, M.sub, 11.5, "", COL.muted, { lines: 1, scale: 0.8 });
  w.addSpacer(4);
  M.lines.slice(0, 2).forEach((l) => text(w, l.t, 12, l.done ? "" : "semibold", l.done ? COL.muted : COL.ink, { lines: 1 }));
  w.addSpacer();
}
function weekSmall(w, M) {
  header(w, `SEMAINE ${M.weekNo}`);
  w.addSpacer(10);
  text(w, dur(M.wt), 30, "rounded", COL.ink, { lines: 1 });
  text(w, `sur ${dur(M.target)} prévues`, 11.5, "", COL.muted);
  w.addSpacer();
  progress(w, M.wt, M.target, 128);
  w.addSpacer(8);
  const f = w.addStack();
  text(f, M.monthName, 11.5, "semibold", COL.muted); f.addSpacer(); text(f, dur(M.mt), 11.5, "semibold", COL.ink);
}
function bars(stack, M, height) {
  const row = stack.addStack(); row.bottomAlignContent(); row.spacing = 5;
  const dark = Device.isUsingDarkAppearance();
  const fill = { base: dark ? "#8ea6ff" : "#2346c9", today: dark ? "#5fd3a0" : "#157a4f", cp: dark ? "#5cc8d0" : "#0e7c86", school: dark ? "#b99bf0" : "#6b3fb5" };
  ["L", "M", "M", "J", "V", "S", "D"].forEach((L, i) => {
    const d = M.week[i], col = row.addStack(); col.layoutVertically(); col.size = new Size(15, height + 14);
    col.addSpacer();
    const v = d.w || d.pl, h = v ? Math.max(4, Math.round((v / M.max) * height)) : 0;
    if (h) {
      const b = col.addStack(); b.size = new Size(15, h); b.cornerRadius = 4;
      if (d.w) b.backgroundColor = new Color(d.cp ? fill.cp : d.school ? fill.school : d.today ? fill.today : fill.base);
      else { b.borderWidth = 1.5; b.borderColor = COL.muted; }
    }
    col.addSpacer(3);
    const lb = col.addStack(); lb.addSpacer();
    text(lb, d.rest && !d.w ? "R" : L, 9.5, d.today ? "bold" : "", d.rest && !d.w ? TONES.off[1] : COL.muted);
    lb.addSpacer();
  });
}
function medium(w, M) {
  const row = w.addStack();
  const left = row.addStack(); left.layoutVertically(); left.size = new Size(150, 0);
  today(left, M);
  row.addSpacer(10);
  const sep = row.addStack(); sep.size = new Size(1, 128); sep.backgroundColor = COL.line;
  row.addSpacer(12);
  const right = row.addStack(); right.layoutVertically();
  const h = right.addStack(); text(h, `SEMAINE ${M.weekNo}`, 11, "semibold", COL.accent); h.addSpacer(); text(h, dur(M.wt), 11, "semibold", COL.ink);
  right.addSpacer(6);
  bars(right, M, 66);
  right.addSpacer(4);
  text(right, `sur ${dur(M.target)} · R = repos`, 11, "", COL.muted);
}
function lockRect(w, M) {
  text(w, "● " + M.status, 12, "semibold", Color.white());
  text(w, M.tone === "in" ? `depuis ${M.big}` : M.big, 16, "bold", Color.white(), { lines: 1, scale: 0.7 });
  text(w, M.tone === "in" ? (M.end ? `fin prévue ${M.end}` : "") : M.sub, 12, "", Color.white(), { lines: 1, scale: 0.7 });
}
function lockCircle(w, M) {
  const s = 64, ctx = new DrawContext(); ctx.size = new Size(s, s); ctx.opaque = false; ctx.respectScreenScale = true;
  const arc = (from, to, color) => {
    const pts = [], r = s / 2 - 4, n = 60;
    for (let i = 0; i <= n; i++) { const a = -Math.PI / 2 + 2 * Math.PI * (from + (to - from) * i / n); pts.push(new Point(s / 2 + r * Math.cos(a), s / 2 + r * Math.sin(a))); }
    const p = new Path(); p.addLines(pts); ctx.addPath(p); ctx.setStrokeColor(color); ctx.setLineWidth(5); ctx.strokePath();
  };
  arc(0, 1, new Color("#ffffff", 0.25));
  const f = M.target ? Math.min(1, M.wt / M.target) : 0;
  if (f > 0) arc(0, f, Color.white());
  ctx.setTextAlignedCenter(); ctx.setTextColor(Color.white());
  ctx.setFont(Font.boldRoundedSystemFont(14)); ctx.drawTextInRect(`${Math.floor(M.wt / 60)}h`, new Rect(0, s / 2 - 13, s, 18));
  ctx.setFont(Font.semiboldSystemFont(8)); ctx.drawTextInRect(`/ ${Math.round(M.target / 60)}h`, new Rect(0, s / 2 + 4, s, 12));
  w.addImage(ctx.getImage());
}
function lockInline(w, M) {
  const extra = M.tone === "in" ? (M.end ? ` · fin ${M.end}` : "") : M.tone === "cut" || M.tone === "todo" || M.tone === "miss" ? ` · ${M.big}` : "";
  text(w, `${M.status}${extra}`, 12, "", Color.white());
}

// ---------- assemblage ----------
const family = config.widgetFamily || "medium";
const param = String(args.widgetParameter || "").toLowerCase();
const D = await load();
const w = new ListWidget();
w.url = URL_BASE;
w.refreshAfterDate = new Date(Date.now() + 10 * 60 * 1000);
const lock = family.startsWith("accessory");
if (family === "accessoryRectangular" || family === "accessoryCircular") w.addAccessoryWidgetBackground = true;
if (!lock) { w.backgroundColor = COL.bg; w.setPadding(14, 15, 12, 15); }

if (D.error) {
  if (lock) text(w, "Pointeuse : " + D.error, 11, "", Color.white(), { lines: 3, scale: 0.7 });
  else { header(w, "POINTEUSE"); w.addSpacer(8); text(w, D.error, 13, "", COL.ink, { scale: 0.7 }); w.addSpacer(); }
} else {
  const M = model(D);
  if (family === "accessoryRectangular") lockRect(w, M);
  else if (family === "accessoryCircular") lockCircle(w, M);
  else if (family === "accessoryInline") lockInline(w, M);
  else if (family === "small") (param.startsWith("sem") ? weekSmall : today)(w, M);
  else medium(w, M);
  if (M.offline && !lock) { const o = w.addStack(); o.addSpacer(); text(o, "hors ligne", 9, "", COL.muted); }
}

if (config.runsInWidget) Script.setWidget(w);
else await w.presentMedium();
Script.complete();
