(() => {
  const $ = id => document.getElementById(id);

  // ---------- Dates & durées ----------
  const pad = n => String(n).padStart(2, "0");
  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const ym = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  const parse = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const monday = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return x; };
  const isoWeek = d => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const k = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - k); const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return Math.ceil(((t - y0) / 864e5 + 1) / 7); };
  const hm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const toMin = s => { if (!s) return null; const [h, m] = s.split(":").map(Number); return h * 60 + m; };
  const dur = m => { if (m == null) return "—"; const s = m < 0 ? "−" : ""; m = Math.abs(Math.round(m)); return `${s}${Math.floor(m / 60)} h ${pad(m % 60)}`; };
  const fr = (d, o) => d.toLocaleDateString("fr-FR", o);
  const dayName = d => fr(d, { weekday: "short", day: "numeric", month: "short" }).replace(/\./g, "");

  // ---------- Choix d'une heure : une liste pour l'heure, une pour les minutes (toutes les 5 min) ----------
  // <time-pick id="…" value="HH:MM"> se lit et s'écrit comme un champ : .value ("" si vide), .disabled,
  // et l'évènement « change » des deux listes remonte jusqu'à lui. L'heure peut rester vide (« — »).
  const STEPS = Array.from({ length: 12 }, (_, i) => pad(i * 5));
  class TimePick extends HTMLElement {
    connectedCallback() {
      if (this._h) return;
      const label = this.getAttribute("aria-label") || "";
      this.removeAttribute("aria-label");
      this._h = document.createElement("select"); this._m = document.createElement("select");
      this._h.className = this._m.className = "tsel";
      if (this.id) this._h.id = this.id + "-h";
      if (label) { this._h.setAttribute("aria-label", label + ", heure"); this._m.setAttribute("aria-label", label + ", minutes"); }
      else this._m.setAttribute("aria-label", "Minutes");
      const sep = document.createElement("span"); sep.className = "tsep"; sep.textContent = ":"; sep.setAttribute("aria-hidden", "true");
      this.append(this._h, sep, this._m);
      this._h.innerHTML = `<option value="">—</option>` + Array.from({ length: 24 }, (_, i) => `<option value="${pad(i)}">${pad(i)}</option>`).join("");
      this._h.addEventListener("change", () => { if (!this._h.value) this._m.value = ""; else if (!this._m.value) this._m.value = "00"; this._sync(); });
      this.value = this._pending ?? this.getAttribute("value") ?? "";
      this.disabled = this._dis ?? this.hasAttribute("disabled");
    }
    get value() { return this._h ? (this._h.value ? `${this._h.value}:${this._m.value || "00"}` : "") : (this._pending ?? ""); }
    set value(v) {
      v = v || "";
      if (!this._h) { this._pending = v; return; }
      const [h, m] = v ? v.split(":") : ["", ""];
      // Une heure saisie avec un autre pas (10:15, 10:07) reste affichée telle quelle.
      const mins = m && !STEPS.includes(m) ? [...STEPS, m].sort() : STEPS;
      this._m.innerHTML = `<option value="">--</option>` + mins.map(x => `<option value="${x}">${x}</option>`).join("");
      this._h.value = h; this._m.value = h ? m : "";
      this._sync();
    }
    get disabled() { return this._h ? this._h.disabled : !!this._dis; }
    set disabled(d) { this._dis = !!d; if (this._h) { this._h.disabled = !!d; this._sync(); } }
    focus() { if (this._h) this._h.focus(); else super.focus(); }
    _sync() { this._m.disabled = this._h.disabled || !this._h.value; }
  }
  customElements.define("time-pick", TimePick);

  // ---------- État ----------
  const DEFAULTS = { weekly: 35, school: 35, cp: 7 };
  const S = { months: {}, plans: {}, school: {}, team: { manager: false, weeks: {} }, settings: { ...DEFAULTS }, swaps: [] };
  const now = () => new Date();

  const span = (a, b) => { let x = toMin(b) - toMin(a); if (x < 0) x += 1440; return x; };
  // Pause comprise dans les horaires (restauration) : temps travaillé = arrivée → départ, rien n'est déduit.
  // Une journée peut avoir une coupure : premier service in → out, puis second service in2 → out2.
  const segs = e => [[e.in, e.out], [e.in2, e.out2]].filter(([a]) => a);
  const openShift = e => !!e && !e.off && ((e.in && !e.out) || (e.in2 && !e.out2));
  const lastOut = e => e.in2 ? e.out2 : e.out;
  const timesText = e => segs(e).map(([a, b]) => `${a} – ${b || "…"}`).join(" · ");
  // Un service pas encore terminé compte jusqu'à maintenant (live) ; sinon seuls les services complets comptent.
  function worked(e, live) {
    if (!e || e.off || !e.in) return null;
    let t = 0, any = false;
    for (const [a, b] of segs(e)) {
      const o = b || (live ? hm(now()) : null);
      if (o) { t += span(a, o); any = true; }
    }
    return any ? t : null;
  }
  function planned(p) {
    if (!p || p.off || !p.start || !p.end) return null;
    return span(p.start, p.end) + (p.start2 && p.end2 ? span(p.start2, p.end2) : 0);
  }
  const planText = p => `${p.start} – ${p.end}${p.start2 && p.end2 ? ` · ${p.start2} – ${p.end2}` : ""}`;
  const entry = ds => (S.months[ds.slice(0, 7)] || {})[ds];
  // Semaine publiée par le responsable : elle remplace le planning personnel de la semaine.
  const teamWeek = ds => S.team.weeks[ymd(monday(parse(ds)))];
  // Seul le planning publié par le responsable fait foi (l'ancien planning personnel n'est plus utilisé).
  const planFor = ds => { const tw = teamWeek(ds); return tw ? tw.days[ds] : undefined; };

  // Alternance : une semaine de cours compte un forfait (35 h par défaut, voir Réglages), réparti du lundi
  // au vendredi. Un jour pointé ou marqué off garde ses vraies heures ; le forfait ne compte qu'une fois le jour arrivé.
  // Option « alternance » désactivée : les semaines de cours enregistrées sont gardées mais ne comptent pas.
  const altOn = () => !!S.settings.alt;
  const isSchoolDay = ds => { const wd = parse(ds).getDay(); return altOn() && wd >= 1 && wd <= 5 && !!S.school[ymd(monday(parse(ds)))]; };
  const schoolPerDay = () => Math.round((+S.settings.school || 0) * 60 / 5);
  const hasEntry = e => !!e && (!!e.off || !!e.in || !!e.cp);
  const schoolCounts = ds => isSchoolDay(ds) && !hasEntry(entry(ds)) && ds <= ymd(now());
  // Congé payé : la journée compte un forfait (7 h par défaut, voir Réglages ; 0 = compter le jour sans les heures),
  // seulement une fois le jour arrivé, comme les jours de cours.
  const cpMin = () => Math.round((+(S.settings.cp ?? 7) || 0) * 60);
  const cpCounts = ds => !!(entry(ds) || {}).cp && ds <= ymd(now());
  function dayWorked(ds, live) {
    const e = entry(ds);
    if (e && e.cp) return cpCounts(ds) ? cpMin() : null;
    return hasEntry(e) ? worked(e, live) : schoolCounts(ds) ? schoolPerDay() : null;
  }
  const workPlan = ds => isSchoolDay(ds) ? null : planFor(ds); // planning de travail, sans les jours de cours
  // Jour off : marqué off, ou jour passé laissé vide (hors jours de cours).
  const isOff = ds => { const e = entry(ds); return !!(e && e.off) || (ds < ymd(now()) && !hasEntry(e) && !isSchoolDay(ds)); };

  // ---------- Stockage (serveur, avec copie sur l'appareil) ----------
  // Chaque document (un mois, une semaine de planning, les réglages) est envoyé au serveur.
  // Tant qu'un envoi n'a pas abouti (réseau coupé en cuisine, par exemple), il reste dans le
  // navigateur et repart dès que la connexion revient.
  let me = null, account = null, offline = false, pending = {};
  let wk = null, wkTpl = null; // widget iPhone : { createdAt } une fois chargé
  function docName(kind, key) { return kind === "m" ? "m-" + key : kind === "p" ? "p-" + key : "settings"; }
  function applyDoc(id, data) {
    if (id === "settings") S.settings = { ...DEFAULTS, ...(data || {}) };
    else if (id.startsWith("m-")) { if (data && data.days && Object.keys(data.days).length) S.months[id.slice(2)] = data.days; else delete S.months[id.slice(2)]; }
    else if (id.startsWith("p-")) {
      const k = id.slice(2);
      if (data && data.days && Object.keys(data.days).length) S.plans[k] = data.days; else delete S.plans[k];
      if (data && data.school) S.school[k] = true; else delete S.school[k];
    }
  }
  function bodyOf(id) {
    if (id === "settings") return { ...S.settings };
    if (id.startsWith("m-")) return { days: S.months[id.slice(2)] || {} };
    const k = id.slice(2);
    return { days: S.plans[k] || {}, ...(S.school[k] ? { school: true } : {}) };
  }
  const lsRead = k => { try { return JSON.parse(localStorage.getItem(k) || "{}") || {}; } catch { return {}; } };
  const lsWrite = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const lsDel = k => { try { localStorage.removeItem(k); } catch {} };
  const cacheKey = () => "pointeuse-cache:" + me, pendKey = () => "pointeuse-pending:" + me;
  function saveCache() {
    const all = { settings: bodyOf("settings") };
    Object.keys(S.months).forEach(k => all["m-" + k] = bodyOf("m-" + k));
    new Set([...Object.keys(S.plans), ...Object.keys(S.school)]).forEach(k => all["p-" + k] = bodyOf("p-" + k));
    lsWrite(cacheKey(), all);
  }

  async function api(method, path, body) {
    const opts = { method, credentials: "same-origin", headers: {} };
    if (body !== undefined) { opts.headers["Content-Type"] = "application/json"; opts.body = JSON.stringify(body); }
    let res;
    try { res = await fetch(path, opts); } catch { throw { status: 0, message: "Connexion impossible. Vérifiez le réseau puis réessayez." }; }
    let data = null; try { data = await res.json(); } catch {}
    if (!res.ok) throw { status: res.status, message: (data && data.error) || "Erreur du serveur. Réessayez dans un instant.", inviteRequired: !!(data && data.inviteRequired) };
    return data;
  }

  let flushing = null, flushAgain = false;
  function flush() {
    if (flushing) { flushAgain = true; return flushing; }
    flushing = (async () => {
      for (const id of Object.keys(pending)) {
        const body = pending[id];
        try { await api("PUT", "/api/docs/" + encodeURIComponent(id), body); if (pending[id] === body) delete pending[id]; offline = false; }
        catch (e) {
          if (e.status === 401) { sessionLost(); return; }
          if (e.status === 0 || e.status === 429 || e.status >= 500) { offline = e.status === 0; break; }
          delete pending[id]; toast(e.message); // refus définitif : inutile de renvoyer
        }
      }
      lsWrite(pendKey(), pending); renderSync();
    })().finally(() => { flushing = null; if (flushAgain) { flushAgain = false; flush(); } });
    return flushing;
  }
  function persist(id) {
    pending[id] = JSON.parse(JSON.stringify(bodyOf(id)));
    lsWrite(pendKey(), pending); saveCache(); renderSync();
    return flush();
  }
  function renderSync() {
    const n = Object.keys(pending).length, el = $("syncNotice");
    if (n) { el.textContent = `${n > 1 ? n + " modifications pas encore envoyées : elles partiront" : "1 modification pas encore envoyée : elle partira"} dès que la connexion reviendra. Gardez la Pointeuse ouverte ou rouvrez-la plus tard.`; el.hidden = false; }
    else if (offline) { el.textContent = "Hors connexion : vous voyez la dernière copie enregistrée sur cet appareil."; el.hidden = false; }
    else el.hidden = true;
  }
  window.addEventListener("online", () => { if (me) { flush(); if (offline) boot(); } });
  // Lien de réinitialisation ouvert alors que la Pointeuse est déjà affichée dans cet onglet.
  window.addEventListener("hashchange", () => { if (location.hash.startsWith("#reset=")) boot(); });
  setInterval(() => { if (me && Object.keys(pending).length) flush(); }, 60000);

  function sessionLost() {
    if (!me) return;
    me = null; toast("Votre session a expiré : reconnectez-vous.");
    setTimeout(() => location.reload(), 1400);
  }

  // Ouverture : session valide → heures du serveur ; pas de réseau → copie de l'appareil ; sinon écran de connexion.
  async function boot() {
    // Lien « mot de passe oublié » reçu par e-mail : /#reset=<jeton>. Le jeton quitte l'adresse tout de suite.
    const m = /^#reset=([A-Za-z0-9_-]{20,100})$/.exec(location.hash);
    if (m) { resetToken = m[1]; history.replaceState(null, "", location.pathname + location.search); showAuth(false, "", "rp"); return; }
    let r = null, err = null;
    try { r = await api("GET", "/api/docs"); } catch (e) { err = e; }
    let last = null; try { last = localStorage.getItem("pointeuse-user"); } catch {}
    if (err && (err.status !== 0 || !last)) { showAuth(err.inviteRequired, err.status === 0 ? err.message : ""); return; }
    const firstOpen = !me;
    me = r ? r.user.username : last; offline = !r;
    if (r) { account = r.user; S.team = r.team || { manager: false, weeks: {} }; lsWrite("pointeuse-team:" + me, S.team); pTeam = null; S.swaps = r.swaps || []; }
    else S.team = { manager: false, weeks: {}, ...lsRead("pointeuse-team:" + me) };
    try { localStorage.setItem("pointeuse-user", me); } catch {}
    S.months = {}; S.plans = {}; S.school = {}; S.settings = { ...DEFAULTS };
    Object.entries(r ? r.docs : lsRead(cacheKey())).forEach(([id, d]) => applyDoc(id, d));
    pending = lsRead(pendKey());
    Object.entries(pending).forEach(([id, d]) => applyDoc(id, d));
    saveCache();
    $("who").textContent = me; $("aUser").textContent = me; renderAccount();
    $("tabTeam").hidden = !S.team.manager;
    // Téléphone : pour le responsable, « Équipe » prend la place de « Réglages » dans la barre ; Réglages passe en haut.
    document.body.classList.toggle("is-mgr", !!S.team.manager); $("openSet").hidden = !S.team.manager;
    if (tab === "team") { if (S.team.manager) loadTeam(); else setTab("dash"); }
    renderTeamNotice(); renderSwaps();
    $("auth").hidden = true;
    if (firstOpen) { $("app").hidden = false; pick = null; setTab("badge"); tickBadge(); window.scrollTo(0, 0); }
    renderSync(); render();
    if (Object.keys(pending).length && r) flush();
  }

  // ---------- Connexion ----------
  let authMode = "login", inviteRequired = false, resetToken = null;
  function showCard(which) {
    $("loginCard").hidden = which !== "login"; $("auForgot").hidden = which !== "login" || authMode !== "login";
    $("fpCard").hidden = which !== "fp"; $("rpCard").hidden = which !== "rp";
    const first = { login: "auUser", fp: "fpLogin", rp: "rpPass" }[which];
    if (first && !$("auth").hidden) $(first).focus();
  }
  function setAuthMode(m) {
    authMode = m;
    $("mLogin").setAttribute("aria-checked", m === "login"); $("mRegister").setAttribute("aria-checked", m === "register");
    $("auUserHint").hidden = $("auPassHint").hidden = $("auEmailF").hidden = m === "login";
    $("auInviteF").hidden = !(m === "register" && inviteRequired);
    $("auPass").autocomplete = m === "login" ? "current-password" : "new-password";
    $("auSubmit").textContent = m === "login" ? "Se connecter" : "Créer mon compte";
    $("auForgot").hidden = m !== "login" || $("loginCard").hidden;
    $("auErr").hidden = true;
  }
  function showAuth(invite, msg, card = "login") {
    inviteRequired = !!invite;
    wk = null; $("wkBox").hidden = true; $("wkScript").value = "";
    S.swaps = []; $("swNotices").innerHTML = "";
    $("app").hidden = true; $("auth").hidden = false;
    setAuthMode(authMode); showCard(card);
    if (msg) { $("auErr").textContent = msg; $("auErr").hidden = false; }
  }
  $("mLogin").onclick = () => setAuthMode("login");
  $("mRegister").onclick = () => setAuthMode("register");
  ["auUser", "auPass", "auInvite"].forEach(id => $(id).addEventListener("input", () => { $("auErr").hidden = true; }));
  $("authForm").onsubmit = async ev => {
    ev.preventDefault();
    const username = $("auUser").value.trim().toLowerCase(), password = $("auPass").value;
    const fail = m => { $("auErr").textContent = m; $("auErr").hidden = false; };
    if (!username || !password) { fail("Saisissez votre identifiant et votre mot de passe."); return; }
    const body = { username, password };
    if (authMode === "register") { body.invite = $("auInvite").value.trim(); body.email = $("auEmail").value.trim(); }
    const btn = $("auSubmit"); btn.disabled = true;
    try { await api("POST", authMode === "login" ? "/api/login" : "/api/register", body); }
    catch (e) { btn.disabled = false; if (e.inviteRequired && !inviteRequired) { inviteRequired = true; setAuthMode(authMode); } fail(e.message); return; }
    btn.disabled = false; $("auPass").value = "";
    await boot();
  };

  // Mot de passe oublié : demande du lien, puis nouveau mot de passe depuis le lien reçu.
  $("auForgot").onclick = () => { $("fpLogin").value = $("auUser").value.trim(); $("fpErr").hidden = $("fpOk").hidden = true; showCard("fp"); };
  $("fpBack").onclick = $("rpBack").onclick = () => { resetToken = null; showCard("login"); };
  $("fpForm").onsubmit = async ev => {
    ev.preventDefault();
    const login = $("fpLogin").value.trim(), btn = $("fpSubmit");
    $("fpErr").hidden = $("fpOk").hidden = true;
    if (!login) { $("fpErr").textContent = "Saisissez votre identifiant ou votre adresse e-mail."; $("fpErr").hidden = false; return; }
    btn.disabled = true;
    try { await api("POST", "/api/forgot", { login }); }
    catch (e) { btn.disabled = false; $("fpErr").textContent = e.message; $("fpErr").hidden = false; return; }
    btn.disabled = false;
    $("fpOk").textContent = "Si un compte correspond, un e-mail vient de partir avec un lien valable une heure. Pensez à regarder dans les indésirables.";
    $("fpOk").hidden = false;
  };
  $("rpForm").onsubmit = async ev => {
    ev.preventDefault();
    const pw = $("rpPass").value, fail = m => { $("rpErr").textContent = m; $("rpErr").hidden = false; };
    $("rpErr").hidden = true;
    if (pw.length < 8) { fail("Le mot de passe doit contenir au moins 8 caractères."); return; }
    if (pw !== $("rpPass2").value) { fail("Les deux mots de passe ne sont pas identiques."); return; }
    $("rpSubmit").disabled = true;
    try { await api("POST", "/api/reset", { token: resetToken, password: pw }); }
    catch (e) { $("rpSubmit").disabled = false; fail(e.message); return; }
    $("rpSubmit").disabled = false; resetToken = null; $("rpPass").value = $("rpPass2").value = "";
    toast("Mot de passe changé : vous êtes connecté.");
    await boot();
  };

  // ---------- Compte ----------
  function renderAccount() {
    $("mailNotice").hidden = !account || !!account.email;
    $("emCurrent").textContent = account && account.email ? `Adresse actuelle : ${account.email}` : "Aucune adresse enregistrée : sans elle, impossible de récupérer votre mot de passe.";
  }
  $("mailGo").onclick = () => { setTab("set"); $("emNew").focus(); };
  $("emForm").onsubmit = async ev => {
    ev.preventDefault();
    const err = $("emErr"); err.hidden = true;
    let r;
    try { r = await api("POST", "/api/email", { email: $("emNew").value.trim(), password: $("emPw").value }); }
    catch (e) { err.textContent = e.message; err.hidden = false; return; }
    account = r.user; $("emNew").value = $("emPw").value = ""; renderAccount(); toast("Adresse e-mail enregistrée");
  };
  $("aLogout").onclick = async () => {
    if (Object.keys(pending).length) { await flush(); if (Object.keys(pending).length) { toast("Des heures ne sont pas encore envoyées : attendez d'avoir du réseau pour vous déconnecter."); return; } }
    try { await api("POST", "/api/logout"); } catch (e) { toast("Déconnexion impossible : " + e.message); return; }
    lsDel(cacheKey()); lsDel(pendKey()); lsDel("pointeuse-user");
    location.reload();
  };
  $("pwForm").onsubmit = async ev => {
    ev.preventDefault();
    const err = $("pwErr"), cur = $("pwCur").value, nw = $("pwNew").value;
    err.hidden = true;
    if (nw.length < 8) { err.textContent = "Le nouveau mot de passe doit contenir au moins 8 caractères."; err.hidden = false; return; }
    try { await api("POST", "/api/password", { current: cur, next: nw }); }
    catch (e) { err.textContent = e.message; err.hidden = false; return; }
    $("pwCur").value = $("pwNew").value = ""; toast("Mot de passe changé. Vos autres appareils devront se reconnecter.");
  };
  $("delPw").addEventListener("input", () => { $("delBtn").dataset.confirm = ""; $("delBtn").textContent = "Supprimer mon compte et mes heures"; });
  $("delForm").onsubmit = async ev => {
    ev.preventDefault();
    const err = $("delErr"), btn = $("delBtn"); err.hidden = true;
    if (!$("delPw").value) { err.textContent = "Saisissez votre mot de passe pour confirmer."; err.hidden = false; return; }
    if (!btn.dataset.confirm) { btn.dataset.confirm = "1"; btn.textContent = `Confirmer : supprimer le compte ${me}`; return; }
    try { await api("DELETE", "/api/me", { password: $("delPw").value }); }
    catch (e) { err.textContent = e.message; err.hidden = false; return; }
    lsDel(cacheKey()); lsDel(pendKey()); lsDel("pointeuse-user");
    location.reload();
  };

  function setEntry(ds, patch) {
    const k = ds.slice(0, 7); S.months[k] = { ...(S.months[k] || {}) };
    const cur = { ...(S.months[k][ds] || {}), ...patch };
    Object.keys(cur).forEach(f => (cur[f] === null || cur[f] === "" || cur[f] === false) && delete cur[f]);
    if (Object.keys(cur).length) S.months[k][ds] = cur; else delete S.months[k][ds];
    render(); return persist(docName("m", k));
  }

  // ---------- Toast ----------
  let tt; function toast(msg) { const t = document.getElementById("toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(tt); tt = setTimeout(() => t.classList.remove("show"), 2600); }

  // ---------- Créneaux de 5 minutes ----------
  const roundQ = t => { const m = Math.round(toMin(t) / 5) * 5 % 1440; return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; };
  const slotSelect = (id, value, extra = "") => `<time-pick id="${id}" value="${value}" ${extra}></time-pick>`;
  // ---------- Écran Pointer ----------
  // Un gros bouton dit quoi faire (Je commence, Je pars en coupure, Je reprends, Je termine) et enregistre l'heure
  // proposée en un appui. Les molettes servent à choisir une autre heure ou à corriger une étape déjà pointée.
  const STEP_ART = { in: "l'arrivée", out: "la coupure", in2: "la reprise", out2: "le départ" };
  const STEP_LBL = { in: "Arrivée", out: "Coupure", in2: "Reprise", out2: "Départ" };
  const STEP_VERB = { in: "Je commence", out: "Je pars en coupure", in2: "Je reprends", out2: "Je termine" };
  let cutPref = null, pick = null, badgeDay = "";
  function tickBadge() {
    const d = now();
    $("bClock").innerHTML = `${hm(d)}<span class="sec">${pad(d.getSeconds())}</span>`;
    $("bDate").textContent = fr(d, { weekday: "long", day: "numeric", month: "long" }).replace(/^./, c => c.toUpperCase());
    if (d.getSeconds() === 0 && !pick) renderBadge();
  }
  // Message d'erreur si les horaires ne se suivent pas, sinon null.
  function shiftError(e) {
    if (e.out2 && !e.in2) return "Indiquez l'heure de reprise.";
    if (e.in2 && !e.out) return "Indiquez l'heure de début de la coupure.";
    if (e.in2 && toMin(e.out) >= toMin(e.in) && toMin(e.in2) <= toMin(e.out)) return "La reprise doit être après le début de la coupure.";
    return null;
  }
  // Où en est la journée : étapes (2 sans coupure, 4 avec), prochaine étape, planning du jour.
  function badgeState() {
    const ds = ymd(now());
    if (badgeDay !== ds) { badgeDay = ds; cutPref = null; pick = null; }
    const e = entry(ds) || {}, wp = workPlan(ds), p = wp && !wp.off ? wp : {};
    let cut;
    if (e.in2 || e.out2) cut = true;
    else if (cutPref !== null) cut = cutPref;
    // Coupure prévue : on la propose, sauf si le premier service est fini et que la fin prévue est passée.
    else cut = !!p.start2 && !(e.out && p.end2 && toMin(hm(now())) >= toMin(p.end2));
    const steps = cut ? ["in", "out", "in2", "out2"] : ["in", "out"];
    const lbl = k => k === "out" && !cut ? "Départ" : STEP_LBL[k];
    const art = k => k === "out" && !cut ? "le départ" : STEP_ART[k];
    const verb = k => k === "out" && !cut ? "Je termine" : STEP_VERB[k];
    const planOf = k => k === "in" ? p.start : k === "out" ? (cut ? p.end : p.end2 || p.end) : k === "in2" ? p.start2 : p.end2;
    const next = steps.find(k => !e[k]) || null;
    return { ds, e, p, cut, steps, lbl, art, verb, planOf, next, rest: !!(wp && wp.off) };
  }
  // Heure proposée : celle du planning si on en est à 10 min près, sinon l'heure qu'il est, arrondie à 5 min.
  function proposed(st, k) {
    const t = hm(now()), pl = st.planOf(k);
    return pl && Math.abs(toMin(pl) - toMin(t)) <= 10 ? pl : roundQ(t);
  }
  function renderBadge() {
    if ($("app").hidden || tab !== "badge") return;
    const st = badgeState(), { e, p, steps, next } = st;
    if (pick && !steps.includes(pick.k)) pick = null;
    // État du moment
    const since = e.in2 && !e.out2 ? e.in2 : e.in && !e.out ? e.in : null;
    const done = worked(e, true);
    const [cls, txt, sub] = e.cp ? ["c-off", "Congé payé", ""] : e.off ? ["c-off", "Jour off", ""]
      : !e.in ? ["c-idle", "Pas encore pointé", ""]
      : since ? ["c-in", "En poste", `depuis ${since} · ${dur(done)} faites`]
      : st.cut && !e.in2 ? ["c-off", "En coupure", `depuis ${e.out} · ${dur(done)} faites`]
      : ["c-done", "Journée terminée", dur(done)];
    $("bState").innerHTML = `<span class="chip ${cls}">${txt}</span>${sub ? `<span>${sub}</span>` : ""}`;
    // Étapes : celles déjà pointées et la prochaine se touchent ; les suivantes attendent leur tour.
    $("bSteps").className = "bsteps n" + steps.length;
    $("bSteps").innerHTML = steps.map(k => {
      const state = pick && pick.k === k ? (e[k] ? "fix" : "on") : e[k] ? "done" : k === next && !pick ? "on" : "";
      const can = !!e[k] || k === next;
      return `<button type="button" class="bstep ${state}" data-k="${k}" ${can ? "" : "disabled"} aria-pressed="${!!(pick && pick.k === k)}">${st.lbl(k)}<b>${(pick && pick.k === k ? pick.v : e[k]) || "—"}</b></button>`;
    }).join("");
    // Gros bouton
    const k = pick ? pick.k : next, fixing = !!(pick && e[pick.k]);
    const v = pick ? pick.v : k ? proposed(st, k) : "";
    const pl = k ? st.planOf(k) : null;
    $("bMain").hidden = !k;
    $("bMain").classList.toggle("fix", fixing);
    $("bMain").classList.toggle("compact", !!pick);
    if (k) {
      $("bMainT").textContent = fixing ? `Corriger ${st.art(k)} · ${v}` : pick ? `${st.verb(k)} à ${v}` : st.verb(k);
      $("bMainS").textContent = pick ? "" : `à ${v}${pl ? ` · prévu ${pl}` : ""}`;
    }
    // Molettes
    $("bWheel").hidden = !pick;
    if (pick) $("bWheelInfo").textContent = fixing ? `Pointé ${e[k]}${pl ? ` · prévu ${pl}` : ""}` : pl ? `Prévu ${pl}` : "";
    $("bWheelNow").hidden = !pick || fixing;
    // Liens sous le bouton
    const links = [];
    if (pick) {
      links.push(["cancel", "Annuler"]);
      if (fixing && steps.filter(x => e[x]).pop() === k) links.push(["clear", "Effacer cette heure"]);
    } else if (k) {
      links.push(["pick", "Choisir une autre heure"]);
      if (k === "out" && st.cut && !e.in2) links.push(["nocut", "Je termine (pas de coupure)"]);
      else if (k === "out" && !st.cut) links.push(["cut", "Je pars en coupure"]);
      else if (k === "in2") links.push(["nocut", "Pas de reprise aujourd'hui"]);
    } else if (e.out && !st.cut && !e.off) links.push(["cut", "Ajouter une reprise"]);
    if (e.off) links.push(["unoff", "Annuler le jour off"]);
    $("bLinks").innerHTML = links.map(([a, t]) => `<button type="button" class="blink" data-act="${a}">${t}</button>`).join("");
    // Temps travaillé (avec l'heure choisie aux molettes, le cas échéant)
    const cand = pick ? { ...e, [pick.k]: pick.v } : e, w = worked(cand, true), pm = planned(p);
    $("bWorked").innerHTML = e.in || pick ? `<span>Temps travaillé</span><b>${dur(w || 0)}${pm ? ` <span class="arr">→</span> ${dur(pm)} prévu` : ""}</b>`
      : pm ? `<span>Prévu</span><b>${planText(p)}</b>` : st.rest ? `<span>Prévu</span><b>Repos</b>` : "";
    $("bStatus").textContent = e.cp ? "Aujourd'hui est un jour de congé payé." : e.off ? "Aujourd'hui est marqué comme jour off."
      : !e.in && isSchoolDay(st.ds) ? `Semaine de cours : aujourd'hui compte ${dur(schoolPerDay())} automatiquement. Pointez seulement si vous travaillez quand même.` : "";
    $("bOff").hidden = !!(e.in || e.off || e.cp || pick);
  }

  // Molettes : une colonne pour l'heure, une pour les minutes (toutes les 5 min), à faire défiler du pouce.
  const WH = 40;
  function initWheel(col, vals) {
    col.innerHTML = vals.map(v => `<div class="wi" role="option" data-v="${v}">${v}</div>`).join("");
    const mark = i => [...col.children].forEach((x, j) => { x.classList.toggle("on", j === i); x.setAttribute("aria-selected", j === i); });
    col._idx = () => Math.max(0, Math.min(vals.length - 1, Math.round(col.scrollTop / WH)));
    col._set = (v, smooth) => { const i = Math.max(0, vals.indexOf(v)); col.scrollTo({ top: i * WH, behavior: smooth ? "smooth" : "auto" }); mark(i); };
    col._val = () => vals[col._idx()];
    col.addEventListener("scroll", () => {
      mark(col._idx()); clearTimeout(col._t);
      col._t = setTimeout(() => { if (!pick) return; const v = `${$("bwH")._val()}:${$("bwM")._val()}`; if (v !== pick.v) { pick.v = v; renderBadge(); } }, 90);
    });
    col.addEventListener("click", ev => { const it = ev.target.closest(".wi"); if (it) col._set(it.dataset.v, true); });
    col.addEventListener("keydown", ev => {
      const d = ev.key === "ArrowDown" ? 1 : ev.key === "ArrowUp" ? -1 : 0; if (!d) return;
      ev.preventDefault(); const i = Math.max(0, Math.min(vals.length - 1, col._idx() + d)); col._set(vals[i], true);
    });
  }
  initWheel($("bwH"), Array.from({ length: 24 }, (_, i) => pad(i)));
  initWheel($("bwM"), STEPS);
  function setWheels(v) { const r = roundQ(v); requestAnimationFrame(() => { $("bwH")._set(r.slice(0, 2)); $("bwM")._set(r.slice(3)); }); }
  function openPick(k) {
    const st = badgeState(), v = roundQ(st.e[k] || proposed(st, k));
    pick = { k, v }; $("bErr").hidden = true; renderBadge(); setWheels(v);
  }
  $("bSteps").onclick = ev => {
    const b = ev.target.closest(".bstep"); if (!b || b.disabled) return;
    if (pick && pick.k === b.dataset.k) { pick = null; renderBadge(); } else openPick(b.dataset.k);
  };
  $("bWheelNow").onclick = () => { if (!pick) return; const v = proposed(badgeState(), pick.k); pick.v = v; renderBadge(); setWheels(v); };
  $("bLinks").onclick = ev => {
    const a = (ev.target.closest(".blink") || {}).dataset?.act; if (!a) return;
    const st = badgeState();
    $("bErr").hidden = true;
    if (a === "pick") openPick(st.next);
    else if (a === "cancel") { pick = null; renderBadge(); }
    else if (a === "cut") { cutPref = true; renderBadge(); }
    else if (a === "nocut") {
      cutPref = false;
      if (st.next === "out") saveStep("out", proposed(badgeState(), "out"));
      else { toast("Journée terminée"); renderBadge(); }
    }
    else if (a === "clear") { const k = pick.k, nm = st.lbl(k); pick = null; setEntry(st.ds, { [k]: null }); toast(`${nm} ${nm === "Départ" ? "effacé" : "effacée"}`); renderBadge(); }
    else if (a === "unoff") { setEntry(st.ds, { off: null }); toast("Jour off annulé"); renderBadge(); }
  };
  function saveStep(k, v) {
    const st = badgeState(), fixing = !!st.e[k];
    const patch = { [k]: v, off: null, cp: null };
    const err = shiftError({ ...st.e, ...patch });
    if (err) { $("bErr").textContent = err; $("bErr").hidden = false; return; }
    $("bErr").hidden = true; pick = null;
    setEntry(st.ds, patch);
    const name = st.lbl(k), fem = name !== "Départ";
    const e2 = entry(st.ds) || {};
    toast(`${name} ${fixing ? "corrigé" : "enregistré"}${fem ? "e" : ""} · ${v}${name === "Départ" && !openShift(e2) ? ` · journée ${dur(worked(e2))}` : ""}`);
    renderBadge();
  }
  $("bMain").onclick = () => {
    const st = badgeState(), k = pick ? pick.k : st.next; if (!k) return;
    saveStep(k, pick ? pick.v : proposed(st, k));
  };
  $("bOff").onclick = () => { pick = null; setEntry(ymd(now()), { off: true, cp: null, in: null, out: null, in2: null, out2: null }); toast("Jour off enregistré"); renderBadge(); };
  $("openSet").onclick = () => { setTab("set"); window.scrollTo(0, 0); };

  // ---------- Onglets ----------
  let tab = "dash";
  try { tab = localStorage.getItem("pointeuse-tab") || "dash"; } catch {}
  function setTab(t) {
    tab = t; try { localStorage.setItem("pointeuse-tab", t); } catch {}
    document.querySelectorAll(".tab").forEach(b => b.setAttribute("aria-selected", b.dataset.tab === t));
    $("openSet").classList.toggle("on", t === "set");
    document.body.dataset.tab = t;
    if (t !== "badge") pick = null;
    document.querySelectorAll("[data-view]").forEach(v => v.hidden = v.dataset.view !== t);
    if (t === "team" && me) loadTeam();
    render();
  }
  document.querySelectorAll(".tab").forEach(b => b.onclick = () => {
    // Si la page est descendue, le nouvel onglet s'ouvre en haut, juste sous la barre d'onglets.
    const bar = document.querySelector(".tabs");
    // Barre en bas (téléphone) : le nouvel onglet s'ouvre simplement en haut de page.
    if (getComputedStyle(bar).position === "fixed") { setTab(b.dataset.tab); window.scrollTo(0, 0); return; }
    const stickTop = parseFloat(getComputedStyle(bar).top) || 0;
    let above = bar.previousElementSibling; while (above && above.hidden) above = above.previousElementSibling;
    const natural = window.scrollY + above.getBoundingClientRect().bottom + parseFloat(getComputedStyle($("app")).rowGap) - stickTop;
    const stuck = window.scrollY > natural;
    setTab(b.dataset.tab);
    if (stuck) window.scrollTo(0, natural);
    bar.scrollTo({ left: b.offsetLeft - 16, behavior: "smooth" });
  });

  // ---------- Tableau de bord ----------
  function monthStats(key) {
    const [y, m] = key.split("-").map(Number), last = new Date(y, m, 0).getDate(), today = ymd(now());
    let tot = 0, work = 0, n = 0, off = 0, school = 0, cp = 0, plan = 0, real = 0;
    for (let i = 1; i <= last; i++) {
      const ds = `${key}-${pad(i)}`, e = entry(ds);
      if (isOff(ds)) off++;
      if (e && e.cp) { if (cpCounts(ds)) { tot += cpMin(); cp++; } continue; }
      if (hasEntry(e)) { const w = worked(e); if (w != null) { tot += w; work += w; n++; } }
      else if (schoolCounts(ds)) { tot += schoolPerDay(); school++; }
      // écart : jours passés (jusqu'à aujourd'hui) ayant un planning de travail
      const p = workPlan(ds);
      if (ds > today || !p) continue;
      plan += planned(p) || 0; real += worked(e) || 0;
    }
    return { tot, work, n, off, school, cp, plan, real };
  }
  // ---------- Tableau de bord : la semaine en frise (prévu en pointillés, pointé en vert), puis 3 chiffres ----------
  const hShort = t => t.endsWith(":00") ? String(+t.slice(0, 2)) : `${+t.slice(0, 2)}h${t.slice(3)}`;
  const dwLabel = (a, b) => `${hShort(a)}–${b ? hShort(b) : "…"}`;
  function renderDash() {
    const d = now(), ds = ymd(d), mon = monday(d), nowT = hm(d);
    // Créneaux de chaque jour : ce qui est pointé, puis ce qui reste prévu (services pas encore commencés).
    const days = [];
    for (let i = 0; i < 7; i++) {
      const x = addDays(mon, i), xs = ymd(x), e = entry(xs) || {}, wp = workPlan(xs), p = wp && !wp.off ? wp : null;
      const real = e.off || e.cp ? [] : segs(e).map(([a, b]) => ({ a, b: b || (xs === ds ? nowT : null), open: !b, k: "r" }));
      const plan = p ? [[p.start, p.end], [p.start2, p.end2]].filter(([a, b]) => a && b) : [];
      const todo = xs > ds ? plan : xs === ds ? plan.slice(real.length) : [];
      days.push({ x, xs, e, wp, segs: [...real.filter(s => s.b), ...todo.map(([a, b]) => ({ a, b, k: "p" }))], });
    }
    // Plage horaire affichée : 10 h – 23 h, élargie si un service déborde.
    let lo = 600, hi = 1380;
    days.forEach(dy => dy.segs.forEach(s => { const a = toMin(s.a); let b = toMin(s.b); if (b <= a) b += 1440; lo = Math.min(lo, Math.floor(a / 60) * 60); hi = Math.max(hi, Math.ceil(b / 60) * 60); }));
    hi = Math.min(hi, lo + 1440);
    const pos = t => Math.max(0, Math.min(100, (t - lo) / (hi - lo) * 100));
    $("dwRows").innerHTML = days.map(dy => {
      const { x, xs, e, wp } = dy, today = xs === ds;
      let inner = dy.segs.map(s => {
        const a = toMin(s.a); let b = toMin(s.b); if (b <= a) b += 1440;
        const l = pos(a), w = pos(b) - l, txt = dwLabel(s.a, s.open ? null : s.b);
        return `<div class="dw-seg ${s.k}${s.open ? " open" : ""}" style="left:${l}%;width:${w}%" title="${s.k === "p" ? "Prévu" : "Pointé"} : ${txt}">${w > 11 ? txt : ""}</div>`;
      }).join("");
      if (!dy.segs.length) {
        const t = e.cp ? ["cp", "Congé payé"] : !hasEntry(e) && isSchoolDay(xs) ? ["school", "Cours"] : wp && wp.off ? ["off", "Repos"] : isOff(xs) ? ["off", "Off"] : null;
        if (t) inner = `<span class="dw-txt ${t[0]}">${t[1]}</span>`;
      }
      if (today) { const n = toMin(nowT) < lo ? toMin(nowT) + 1440 : toMin(nowT); if (n >= lo && n <= hi) inner += `<div class="dw-now" style="left:${pos(n)}%" title="Maintenant"></div>`; }
      return `<div class="dw-row${today ? " today" : ""}"><span class="dw-d">${fr(x, { weekday: "short" }).replace(".", "")}</span><div class="dw-tr">${inner}</div></div>`;
    }).join("");
    const ticks = []; const step = (hi - lo) > 900 ? 300 : 240;
    for (let t = lo; t <= hi; t += step) ticks.push(`<span style="left:${pos(t)}%">${(t / 60) % 24}h</span>`);
    $("dwAxis").innerHTML = ticks.join("");
    $("dwTitle").textContent = `Semaine ${isoWeek(d)}`;
    $("dwRange").textContent = `${fr(mon, { day: "numeric", month: "short" })} – ${fr(addDays(mon, 6), { day: "numeric", month: "short" })}`.replace(/\./g, "");
    const pub = !!S.team.weeks[ymd(mon)];
    $("dwNote").hidden = pub;
    $("dwNote").textContent = pub ? "" : "Le responsable n'a pas encore publié le planning de cette semaine.";

    // Trois chiffres : semaine, mois, écart au contrat.
    let wt = 0; days.forEach(dy => wt += dayWorked(dy.xs, dy.xs === ds) || 0);
    $("dsWeek").textContent = dur(wt).replace(" h ", "h");
    $("dsWeekT").textContent = +S.settings.weekly ? `/ ${S.settings.weekly}h` : "";
    const st = monthStats(ym(d));
    $("dsMonthL").textContent = fr(d, { month: "long" }).replace(/^./, c => c.toUpperCase());
    $("dsMonth").textContent = dur(st.tot).replace(" h ", "h");
    $("dsMonthD").textContent = `${st.n} jour${st.n > 1 ? "s" : ""}${st.off ? ` · ${st.off} off` : ""}`;
    $("dsMonthD").title = [`${st.n} jours travaillés`, `${st.off} jours off`, st.cp ? `${st.cp} congés payés` : "", st.school ? `${st.school} jours de cours` : "", st.n ? `moyenne ${dur(st.work / st.n)} / jour` : ""].filter(Boolean).join(" · ");
    // Écart au contrat : heures comptées du mois − heures du contrat (Réglages) au prorata des jours écoulés.
    // Aujourd'hui compte seulement une fois la journée terminée (sinon l'écart plongerait pendant le service).
    const te = entry(ds), todayDone = hasEntry(te) && !openShift(te);
    const elapsed = d.getDate() - (todayDone ? 0 : 1), contract = (+S.settings.weekly || 0) * 60 * elapsed / 7;
    const counted = st.tot - (todayDone ? 0 : (dayWorked(ds) || 0));
    const dl = counted - contract, hasC = +S.settings.weekly > 0 && elapsed > 0;
    $("mDelta").textContent = hasC ? (dl >= 0 ? "+" : "") + dur(dl).replace(" h ", "h") : "—";
    $("mDelta").className = hasC ? (dl >= 0 ? "delta-pos" : "delta-neg") : "";
    $("mDelta").title = hasC ? `${dur(counted)} comptées pour ${dur(contract)} au contrat (${S.settings.weekly} h / semaine, ${elapsed} jour${elapsed > 1 ? "s" : ""})` : "";

    // Prochain service : le prochain créneau prévu pas encore commencé, sur les 14 prochains jours.
    let next = "";
    for (let i = 0; i < 14 && !next; i++) {
      const x = addDays(d, i), xs = ymd(x), wp = workPlan(xs); if (!wp || wp.off) continue;
      const e = entry(xs) || {}; if (e.off || e.cp) continue;
      const done = segs(e).length;
      const cand = [wp.start, wp.start2].filter(Boolean).filter((t, j) => i > 0 || (j >= done && t > nowT));
      if (cand.length) next = `${i === 0 ? "aujourd'hui" : i === 1 ? "demain" : fr(x, { weekday: "short", day: "numeric" }).replace(".", "")} ${cand[0]}`;
    }
    $("dnNext").textContent = next || "Rien de prévu pour l'instant";
  }
  $("nEdit").onclick = () => { pWeek = monday(now()); pDraft = null; pSchoolDraft = null; setTab("plan"); };

  // ---------- Historique ----------
  let hMonth = new Date(now().getFullYear(), now().getMonth(), 1), openDay = null;
  $("hPrev").onclick = () => { hMonth = new Date(hMonth.getFullYear(), hMonth.getMonth() - 1, 1); openDay = null; render(); };
  $("hNext").onclick = () => { hMonth = new Date(hMonth.getFullYear(), hMonth.getMonth() + 1, 1); openDay = null; render(); };
  function statusChip(e, ds) {
    if (e && e.cp) return '<span class="chip cp">Congé</span>';
    if (!hasEntry(e) && isSchoolDay(ds)) return '<span class="chip school">Cours</span>';
    if (isOff(ds)) return '<span class="chip off">Off</span>';
    if (openShift(e)) return ds === ymd(now()) ? '<span class="chip open">En poste</span>' : '<span class="chip miss">Départ ?</span>';
    if (e && e.in) return '<span class="chip in">Pointé</span>';
    return "";
  }
  function renderHist() {
    const key = ym(hMonth), y = hMonth.getFullYear(), m = hMonth.getMonth(), last = new Date(y, m + 1, 0).getDate();
    $("hTitle").textContent = fr(hMonth, { month: "long", year: "numeric" });
    $("hNext").disabled = key >= ym(now());
    const today = ymd(now()), out = [`<div class="hrow head"><span>Jour</span><span>Arrivée</span><span>Départ</span><span>Travaillé</span><span>Prévu</span><span>Statut</span></div>`];
    let total = 0, wk = 0, wkp = 0;
    const lastDay = key === ym(now()) ? now().getDate() : last;
    for (let i = 1; i <= lastDay; i++) {
      const d = new Date(y, m, i), ds = ymd(d), e = entry(ds), p = e && e.cp ? null : workPlan(ds), w = dayWorked(ds, ds === today), pm = planned(p);
      const sc = !hasEntry(e) && isSchoolDay(ds);
      const we = d.getDay() === 0 || d.getDay() === 6;
      total += w || 0; wk += w || 0; wkp += pm || 0;
      out.push(`<button class="hrow day ${we ? "weekend" : ""}" data-day="${ds}" aria-expanded="${openDay === ds}">
        <span class="dn">${dayName(d)}<span class="times-m num">${e && e.in ? timesText(e) : e && e.cp ? "Congé payé" : sc ? "Cours" : ""}</span></span>
        <span class="t">${e && e.in ? e.in + (e.in2 ? `<br>${e.in2}` : "") : ""}</span><span class="t">${e && e.in ? (e.out || "") + (e.in2 ? `<br>${e.out2 || "…"}` : "") : ""}</span>
        <span class="t">${w != null ? dur(w) : ""}</span><span class="t">${pm != null ? dur(pm) : p && p.off ? "repos" : ""}</span><span>${statusChip(e, ds)}</span></button>`);
      if (openDay === ds) out.push(editorHtml(ds, e || {}));
      if (d.getDay() === 0 || i === lastDay) {
        const wkKey = ymd(monday(d)), wkSchool = !!S.school[wkKey];
        const wkBtn = altOn() ? ` <button type="button" class="wk-school" data-wk="${wkKey}" aria-pressed="${wkSchool}" title="Semaine de cours (alternance)">${wkSchool ? "Cours ✓" : "+ Cours"}</button>` : "";
        out.push(`<div class="hrow wk"><span>Semaine ${isoWeek(d)}${wkBtn}</span><span></span><span></span><span class="t">${dur(wk)}</span><span class="t">${wkp ? dur(wkp) : ""}</span><span></span></div>`);
        wk = 0; wkp = 0;
      }
    }
    $("hList").innerHTML = out.join("");
    $("hTotal").textContent = `Total : ${dur(total)}`;
    $("hList").querySelectorAll(".hrow.day").forEach(b => b.onclick = () => { openDay = openDay === b.dataset.day ? null : b.dataset.day; render(); });
    const ed = $("hList").querySelector(".editor"); if (ed) bindEditor(ed);
    $("hList").querySelectorAll(".wk-school").forEach(b => b.onclick = () => toggleSchoolWeek(b.dataset.wk));
  }
  // Marquer (ou non) une semaine passée comme semaine de cours, sans toucher à son planning de travail.
  function toggleSchoolWeek(key) {
    const on = !S.school[key];
    if (on) S.school[key] = true; else delete S.school[key];
    persist(docName("p", key));
    const n = isoWeek(parse(key));
    toast(on ? `Semaine ${n} : semaine de cours (${dur(schoolPerDay() * 5)})` : `Semaine ${n} : n'est plus une semaine de cours`);
    pSchoolDraft = null; render();
  }
  function editorHtml(ds, e) {
    return `<div class="editor" data-ed="${ds}">
      ${isSchoolDay(ds) ? `<p class="hint">Jour de cours : ${dur(schoolPerDay())} comptées tant que rien n'est pointé ce jour-là.</p>` : ""}
      <div class="fields">
        <div class="field"><label for="eIn-h">Arrivée</label>${slotSelect("eIn", e.in || "")}</div>
        <div class="field"><label for="eOut-h" id="eOutLbl">${e.in2 ? "Coupure" : "Départ"}</label>${slotSelect("eOut", e.out || "")}</div>
        <div class="field"><label for="eIn2-h">Reprise <span class="opt">(si coupure)</span></label>${slotSelect("eIn2", e.in2 || "")}</div>
        <div class="field"><label for="eOut2-h">Départ</label>${slotSelect("eOut2", e.out2 || "")}</div>
        <div class="field"><label for="eKind">Journée</label><select id="eKind">
          <option value="work">Travaillée</option><option value="off" ${e.off ? "selected" : ""}>Jour off</option><option value="cp" ${e.cp ? "selected" : ""}>Congé payé (${dur(cpMin())})</option></select></div>
        <div class="field"><label for="eNote">Note</label><input id="eNote" maxlength="80" value="${(e.note || "").replace(/"/g, "&quot;")}" placeholder="Congé, RTT, formation…"></div>
      </div>
      <div class="actions"><button class="btn primary" id="eSave">Enregistrer</button><button class="btn ghost" id="eCancel">Fermer</button><button class="btn ghost danger" id="eDel">Effacer ce jour</button></div>
    </div>`;
  }
  function bindEditor(ed) {
    const ds = ed.dataset.ed, kind = ed.querySelector("#eKind");
    const v = id => ed.querySelector(id).value || null;
    const sync = () => {
      ["#eIn", "#eOut", "#eIn2", "#eOut2"].forEach(s => ed.querySelector(s).disabled = kind.value !== "work");
      ed.querySelector("#eOutLbl").textContent = v("#eIn2") ? "Coupure" : "Départ";
    };
    kind.onchange = sync; ed.querySelector("#eIn2").onchange = sync; sync();
    ed.querySelector("#eSave").onclick = () => {
      const k = kind.value, note = ed.querySelector("#eNote").value.trim() || null;
      const e = { in: v("#eIn"), out: v("#eOut"), in2: v("#eIn2"), out2: v("#eOut2") };
      if (k === "work") {
        const err = (!e.in && (e.out || e.in2 || e.out2)) ? "Indiquez l'heure d'arrivée." : shiftError(e);
        if (err) { toast(err); return; }
      }
      const none = { in: null, out: null, in2: null, out2: null };
      setEntry(ds, k === "off" ? { off: true, cp: null, ...none, note }
                 : k === "cp" ? { cp: true, off: null, ...none, note }
                 : { off: null, cp: null, ...e, out2: e.in2 ? e.out2 : null, note });
      openDay = null; toast("Journée mise à jour"); render();
    };
    ed.querySelector("#eCancel").onclick = () => { openDay = null; render(); };
    ed.querySelector("#eDel").onclick = function () {
      if (this.dataset.confirm) { setEntry(ds, { off: null, cp: null, in: null, out: null, in2: null, out2: null, note: null }); openDay = null; toast("Journée effacée"); render(); }
      else { this.dataset.confirm = "1"; this.textContent = "Confirmer l'effacement"; }
    };
  }
  $("hExport").onclick = () => {
    const key = ym(hMonth), rows = [["Date", "Arrivée", "Départ", "Reprise", "Départ 2", "Travaillé (h)", "Jour off", "Congé payé", "Cours", "Prévu (h)", "Note"]];
    const [y, m] = key.split("-").map(Number), last = new Date(y, m, 0).getDate();
    for (let i = 1; i <= last; i++) { const ds = `${key}-${pad(i)}`, e = entry(ds), p = workPlan(ds), sc = schoolCounts(ds); if (!e && !p && !sc) continue;
      const w = dayWorked(ds), pm = planned(p);
      rows.push([ds, e?.in || "", e?.out || "", e?.in2 || "", e?.out2 || "", w != null ? (w / 60).toFixed(2).replace(".", ",") : "", e?.off ? "oui" : "", e?.cp ? "oui" : "", sc ? "oui" : "", pm != null ? (pm / 60).toFixed(2).replace(".", ",") : "", (e?.note || "").replace(/;/g, ",")]); }
    // BOM UTF-8 + point-virgule : Excel en français ouvre le fichier correctement.
    const blob = new Blob(["\ufeff" + rows.map(r => r.join(";")).join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `heures-${key}.csv`;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  // ---------- Relevé à envoyer (image) ----------
  // Une fiche lisible sur un téléphone : chaque jour du mois, le total de chaque semaine et le total du mois.
  // Dessinée sur un canvas, toujours en clair (elle part chez le patron, quel que soit le thème de l'appareil).
  const RC = { bg: "#ffffff", ink: "#16233b", muted: "#5b667a", line: "#dfe3ea", band: "#eef1f5", accent: "#2346c9", off: "#a2610a", school: "#6b3fb5", cp: "#0e7c86" };
  const RF = { display: '"Bricolage Grotesque", system-ui, sans-serif', body: '"IBM Plex Sans", system-ui, sans-serif', mono: '"IBM Plex Mono", ui-monospace, monospace' };
  async function buildReport(key) {
    try { await Promise.all(['700 30px "Bricolage Grotesque"', '400 15px "IBM Plex Sans"', '600 15px "IBM Plex Sans"', '500 15px "IBM Plex Mono"', '600 15px "IBM Plex Mono"'].map(f => document.fonts.load(f))); } catch {}
    const [y, m] = key.split("-").map(Number), monthEnd = new Date(y, m, 0).getDate();
    const partial = key === ym(now()), lastDay = partial ? now().getDate() : monthEnd;
    const rows = []; let total = 0, work = 0, wk = 0, nDays = 0, nOff = 0, nSchool = 0, nCp = 0;
    for (let i = 1; i <= lastDay; i++) {
      const d = new Date(y, m - 1, i), ds = ymd(d), e = entry(ds), w = dayWorked(ds), sc = schoolCounts(ds);
      total += w || 0; wk += w || 0; if (isOff(ds)) nOff++;
      if (e && e.cp) { if (w != null) nCp++; } else if (sc) nSchool++; else if (w != null) { nDays++; work += w; }
      rows.push({ kind: "day", d, e, w, sc, off: isOff(ds) });
      if (d.getDay() === 0 || i === lastDay) { rows.push({ kind: "week", n: isoWeek(d), w: wk }); wk = 0; }
    }
    const W = 720, P = 36, RH = 36, WH = 34, HEAD = 168, TH = 34, FOOT = 150;
    const H = P + HEAD + TH + rows.reduce((h, r) => h + (r.kind === "day" ? RH : WH), 0) + FOOT + P;
    const scale = 2, cv = document.createElement("canvas");
    cv.width = W * scale; cv.height = H * scale;
    const c = cv.getContext("2d"); c.scale(scale, scale); c.textBaseline = "middle";
    const text = (s, x, y, font, color, align = "left") => { c.font = font; c.fillStyle = color; c.textAlign = align; c.fillText(s, x, y); };
    const fit = (s, maxW) => { if (c.measureText(s).width <= maxW) return s; while (s.length > 1 && c.measureText(s + "…").width > maxW) s = s.slice(0, -1); return s + "…"; };
    const hline = (y, color = RC.line) => { c.fillStyle = color; c.fillRect(P, y, W - 2 * P, 1); };
    c.fillStyle = RC.bg; c.fillRect(0, 0, W, H);

    // En-tête : qui, quel mois, et le total tout de suite visible.
    const month = fr(new Date(y, m - 1, 1), { month: "long", year: "numeric" }).replace(/^./, s => s.toUpperCase());
    let yy = P + 10;
    text("RELEVÉ D'HEURES", P, yy, `600 12px ${RF.body}`, RC.muted);
    yy += 36; text(month, P, yy, `700 32px ${RF.display}`, RC.ink);
    yy += 34; text(S.settings.name || me || "", P, yy, `600 17px ${RF.body}`, RC.ink);
    yy += 24; text(partial ? `Arrêté au ${fr(now(), { day: "numeric", month: "long" })}` : `Du 1er au ${monthEnd} ${fr(new Date(y, m - 1, 1), { month: "long" })}`, P, yy, `400 14px ${RF.body}`, RC.muted);
    text("Total", W - P, P + 46, `600 13px ${RF.body}`, RC.muted, "right");
    text(dur(total), W - P, P + 82, `600 34px ${RF.mono}`, RC.accent, "right");
    yy = P + HEAD;

    // Tableau
    const xT = P + 150, xW = W - P;
    text("JOUR", P, yy + TH / 2, `600 11.5px ${RF.body}`, RC.muted);
    text("HORAIRES", xT, yy + TH / 2, `600 11.5px ${RF.body}`, RC.muted);
    text("TRAVAILLÉ", xW, yy + TH / 2, `600 11.5px ${RF.body}`, RC.muted, "right");
    yy += TH; hline(yy - 1, RC.ink);
    for (const r of rows) {
      if (r.kind === "week") {
        c.fillStyle = RC.band; c.fillRect(P, yy + 3, W - 2 * P, WH - 6);
        text(`Semaine ${r.n}`, P + 10, yy + WH / 2, `600 14px ${RF.body}`, RC.ink);
        text(dur(r.w), xW - 10, yy + WH / 2, `600 15px ${RF.mono}`, RC.ink, "right");
        yy += WH; continue;
      }
      const { d, e, w, sc, off } = r, we = d.getDay() === 0 || d.getDay() === 6, mid = yy + RH / 2;
      text(dayName(d).replace(/^./, s => s.toUpperCase()), P, mid, `${we ? 400 : 500} 15px ${RF.body}`, we ? RC.muted : RC.ink);
      // Congé ou jour off : libellé en couleur, puis la note éventuelle juste après.
      const label = e && e.cp ? ["Congé", RC.cp] : off ? ["Jour off", RC.off] : null;
      if (label) {
        c.font = `600 15px ${RF.body}`; const lw = c.measureText(label[0]).width;
        text(label[0], xT, mid, c.font, label[1]);
        if (e && e.note) { c.font = `400 13px ${RF.body}`; text(fit(e.note, xW - 90 - xT - lw - 14), xT + lw + 14, mid, c.font, RC.muted); }
      }
      else if (sc) text("Cours (alternance)", xT, mid, `600 15px ${RF.body}`, RC.school);
      else if (e && e.in) {
        c.font = `500 15px ${RF.mono}`; const t = timesText(e), tw = c.measureText(t).width;
        text(t, xT, mid, c.font, RC.ink);
        if (e.note) { c.font = `400 13px ${RF.body}`; text(fit(e.note, xW - 90 - xT - tw - 14), xT + tw + 14, mid, c.font, RC.muted); }
      } else text("—", xT, mid, `400 15px ${RF.body}`, RC.line);
      if (w != null) text(dur(w), xW, mid, `500 15px ${RF.mono}`, RC.ink, "right");
      yy += RH; hline(yy - 1);
    }

    // Pied : total du mois et résumé
    yy += 22; hline(yy, RC.ink); yy += 36;
    text("Total du mois", P, yy, `700 20px ${RF.display}`, RC.ink);
    text(dur(total), xW, yy, `600 24px ${RF.mono}`, RC.accent, "right");
    yy += 32;
    const parts = [`${nDays} jour${nDays > 1 ? "s" : ""} travaillé${nDays > 1 ? "s" : ""}`];
    const each = (n, m) => m ? ` (${dur(m)}${n > 1 ? " chacun" : ""})` : "";
    if (nSchool) parts.push(`${nSchool} jour${nSchool > 1 ? "s" : ""} de cours${each(nSchool, schoolPerDay())}`);
    if (nCp) parts.push(`${nCp} jour${nCp > 1 ? "s" : ""} de congé${each(nCp, cpMin())}`);
    parts.push(`${nOff} jour${nOff > 1 ? "s" : ""} off`);
    if (nDays && !nSchool && !nCp) parts.push(`moyenne ${dur(work / nDays)} par jour`);
    text(parts.join(" · "), P, yy, `400 14px ${RF.body}`, RC.muted);
    yy += 26;
    text(`Établi le ${fr(now(), { day: "numeric", month: "long", year: "numeric" })} avec Pointeuse · pause comprise dans les horaires`, P, yy, `400 12px ${RF.body}`, RC.muted);
    return new Promise(res => cv.toBlob(res, "image/png"));
  }

  let reportFile = null, reportUrl = null, reportOpener = null;
  $("hReport").onclick = async () => {
    const key = ym(hMonth), btn = $("hReport");
    btn.disabled = true;
    let blob = null; try { blob = await buildReport(key); } catch {}
    btn.disabled = false;
    if (!blob) { toast("Impossible de créer l'image. Réessayez."); return; }
    const who = (S.settings.name || me || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase();
    reportFile = new File([blob], `releve-heures-${key}${who ? "-" + who : ""}.png`, { type: "image/png" });
    if (reportUrl) URL.revokeObjectURL(reportUrl);
    reportUrl = URL.createObjectURL(blob);
    $("rImg").src = reportUrl;
    $("rTitle").textContent = `Relevé · ${fr(hMonth, { month: "long", year: "numeric" })}`;
    const canShare = !!(navigator.canShare && navigator.canShare({ files: [reportFile] }));
    $("rShare").hidden = !canShare;
    $("rHint").textContent = S.settings.name ? "" : "Astuce : indiquez votre nom dans Réglages pour qu'il apparaisse sur le relevé.";
    reportOpener = btn; $("report").hidden = false; (canShare ? $("rShare") : $("rSave")).focus();
  };
  function closeReport() { $("report").hidden = true; if (reportOpener) reportOpener.focus(); }
  $("rClose").onclick = closeReport;
  $("report").addEventListener("click", ev => { if (ev.target === $("report")) closeReport(); });
  document.addEventListener("keydown", ev => { if (ev.key === "Escape" && !$("report").hidden) closeReport(); });
  $("rShare").onclick = async () => {
    try { await navigator.share({ files: [reportFile], title: "Relevé d'heures" }); }
    catch (err) { if (err && err.name !== "AbortError") toast("Partage impossible. Utilisez « Enregistrer l'image »."); }
  };
  $("rSave").onclick = () => {
    const a = document.createElement("a"); a.href = reportUrl; a.download = reportFile.name;
    document.body.append(a); a.click(); a.remove();
  };

  // ---------- Planning ----------
  let pWeek = monday(now()), pDraft = null, pSchoolDraft = null;
  const pKey = () => ymd(pWeek);
  $("pPrev").onclick = () => { pWeek = addDays(pWeek, -7); pDraft = null; pSchoolDraft = null; render(); };
  $("pNext").onclick = () => { pWeek = addDays(pWeek, 7); pDraft = null; pSchoolDraft = null; render(); };
  $("pSchool").onchange = () => {
    if ($("pSchool").checked) S.school[pKey()] = true; else delete S.school[pKey()];
    persist(docName("p", pKey())); toast($("pSchool").checked ? "Semaine de cours enregistrée" : "Semaine de cours retirée"); render();
  };
  function renderPlan() {
    const mon = pWeek, thisMon = ymd(monday(now()));
    const rel = pKey() === thisMon ? " · cette semaine" : ymd(addDays(monday(now()), 7)) === pKey() ? " · semaine prochaine" : "";
    $("pTitle").textContent = `Semaine ${isoWeek(mon)}`;
    $("pRange").textContent = `Du ${fr(mon, { weekday: "long", day: "numeric", month: "long" })} au ${fr(addDays(mon, 6), { weekday: "long", day: "numeric", month: "long" })}${rel}`;
    const tw = S.team.weeks[pKey()];
    $("pPubNote").hidden = !tw;
    if (tw) $("pPubNote").textContent = `Planning publié par le responsable le ${fr(new Date(tw.publishedAt), { day: "numeric", month: "long" })} à ${hm(new Date(tw.publishedAt))}.`;
    loadPlanTeam(); renderPlanSwaps();
    // Alternance : la semaine de cours se déclare ici (ou dans l'historique), enregistrée tout de suite.
    $("pSchoolBox").hidden = !altOn(); $("pSchool").checked = altOn() && !!S.school[pKey()]; $("pSchoolH").textContent = `${+S.settings.school || 0} h`;
    $("pList").innerHTML = tw ? "" : `<p class="hint">Le responsable n'a pas encore publié le planning de cette semaine. Il apparaîtra ici dès sa publication.</p>`;
  }

  // ---------- Congés payés : poser (ou retirer) une période ----------
  // Chaque jour de la période est listé : cochés par défaut, sauf les repos (planning ou jour off) ;
  // un jour déjà pointé ne peut pas devenir un congé ici (on le change dans l'historique).
  let cpOpener = null, cpChoice = {};
  function cpDaysList() {
    const a = $("cpFrom").value, b = $("cpTo").value;
    if (!a || !b) return { days: [] };
    if (b < a) return { days: [], err: "La date de fin doit être le même jour ou après la date de début." };
    const days = []; for (let d = parse(a); ymd(d) <= b && days.length <= 62; d = addDays(d, 1)) days.push(ymd(d));
    return days.length > 62 ? { days: [], err: "62 jours au plus à la fois : posez la suite en une seconde fois." } : { days };
  }
  function cpDefault(ds) {
    const e = entry(ds) || {}, p = workPlan(ds) || {};
    if (e.in) return { checked: false, locked: true, note: `pointé ${timesText(e)}` };
    if (e.cp) return { checked: true, note: "congé déjà posé" };
    if (e.off || p.off) return { checked: false, note: "repos" };
    return { checked: true, note: p.start ? `prévu ${planText(p)}` : "" };
  }
  function renderCpDays() {
    const { days, err } = cpDaysList();
    $("cpErr").textContent = err || ""; $("cpErr").hidden = !err;
    $("cpDays").innerHTML = days.map(ds => {
      const d = cpDefault(ds), on = d.locked ? false : (cpChoice[ds] ?? d.checked);
      return `<label class="cp-day ${d.locked ? "locked" : ""}"><input type="checkbox" data-ds="${ds}" ${on ? "checked" : ""} ${d.locked ? "disabled" : ""}>
        <span class="dn">${fr(parse(ds), { weekday: "long", day: "numeric", month: "long" })}</span>${d.note ? `<small>${d.note}</small>` : ""}</label>`;
    }).join("");
    $("cpDays").querySelectorAll("input").forEach(i => i.onchange = () => { cpChoice[i.dataset.ds] = i.checked; renderCpSum(); });
    renderCpSum();
  }
  function renderCpSum() {
    const n = $("cpDays").querySelectorAll("input:checked").length;
    $("cpSum").textContent = n ? `${n} jour${n > 1 ? "s" : ""} de congé payé${cpMin() ? ` · ${dur(n * cpMin())} comptées` : ""}` : "Aucun jour coché.";
  }
  function openCp(from, opener) {
    cpOpener = opener; cpChoice = {};
    $("cpFrom").value = from; $("cpTo").value = from;
    renderCpDays(); $("cpSheet").hidden = false; $("cpFrom").focus();
  }
  function closeCp() { $("cpSheet").hidden = true; if (cpOpener) cpOpener.focus(); }
  $("pCp").onclick = () => openCp(ymd(pWeek) < ymd(now()) ? ymd(now()) : ymd(pWeek), $("pCp"));
  $("hCp").onclick = () => openCp(ymd(now()), $("hCp"));
  $("cpFrom").onchange = () => { if ($("cpTo").value < $("cpFrom").value) $("cpTo").value = $("cpFrom").value; cpChoice = {}; renderCpDays(); };
  $("cpTo").onchange = () => { renderCpDays(); };
  $("cpClose").onclick = $("cpCancel").onclick = closeCp;
  $("cpSheet").addEventListener("click", ev => { if (ev.target === $("cpSheet")) closeCp(); });
  document.addEventListener("keydown", ev => { if (ev.key === "Escape" && !$("cpSheet").hidden) closeCp(); });
  $("cpForm").onsubmit = ev => {
    ev.preventDefault();
    if (cpDaysList().err) return;
    let added = 0, removed = 0;
    $("cpDays").querySelectorAll("input:not(:disabled)").forEach(i => {
      const ds = i.dataset.ds, e = entry(ds) || {};
      if (i.checked && !e.cp) { setEntry(ds, { cp: true, off: null, in: null, out: null, in2: null, out2: null }); added++; }
      else if (!i.checked && e.cp) { setEntry(ds, { cp: null }); removed++; }
    });
    const msg = [added && `${added} jour${added > 1 ? "s" : ""} de congé posé${added > 1 ? "s" : ""}`, removed && `${removed} retiré${removed > 1 ? "s" : ""}`].filter(Boolean).join(" · ");
    toast(msg || "Aucun changement");
    closeCp(); render();
  };

  // ---------- Planning de l'équipe ----------
  // Le responsable remplit une grille (une ligne par serveur, une colonne par jour), enregistrée en brouillon,
  // puis la publie. Tout le monde la voit ensuite en lecture seule dans Planning, avec une image pour WhatsApp
  // et une version à imprimer.
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const shiftLines = p => !p ? [] : p.off ? ["Repos"] : p.start && p.end ? [`${p.start}–${p.end}`, ...(p.start2 && p.end2 ? [`${p.start2}–${p.end2}`] : [])] : [];
  const weekLabel = mon => `Semaine ${isoWeek(mon)} · du ${fr(mon, { day: "numeric", month: "long" })} au ${fr(addDays(mon, 6), { day: "numeric", month: "long" })}`;
  const sameRows = (a, b) => JSON.stringify((a || {}).rows || {}) === JSON.stringify((b || {}).rows || {});

  // --- Frise de la semaine (lecture seule, image WhatsApp, impression) ---
  // Une couleur par personne (dans l'ordre de l'équipe), une barre par service sur une échelle d'heures commune
  // (10h → minuit, élargie si besoin), coupure en pointillés, congés hachurés, récapitulatif en bas.
  // Nom complet, et version courte pour téléphone : « Frederick Petit » → « Frederick P. ».
  const nameHtml = n => { const w = String(n).trim().split(/\s+/); const short = w.length > 1 ? `${w[0]} ${w[w.length - 1][0].toUpperCase()}.` : w[0];
    return short === n ? esc(n) : `<span class="nm-l">${esc(n)}</span><span class="nm-s">${esc(short)}</span>`; };
  const TL_COLORS = [["#d6453d"], ["#2e9c6a"], ["#2f6fd6"], ["#e5a823", "#3a2a00"], ["#8a55c9"], ["#1a9aa0"], ["#d1497e"], ["#6b7a2a"], ["#c2681c"], ["#4b5b7a"]];
  const hh = s => { const [a, b] = s.split(":").map(Number); return a + b / 60; };
  const hLabel = s => s.endsWith(":00") ? String(+s.slice(0, 2)) + "h" : s.replace(":", "h");
  const segLabel = (a, b) => `${hLabel(a).replace(/h$/, "")}–${b === "00:00" ? "24h" : hLabel(b)}`;
  function timeline(t, rows) {
    const people = t.members.map((m, i) => ({ ...m, c: TL_COLORS[i % TL_COLORS.length][0], on: TL_COLORS[i % TL_COLORS.length][1] || "#fff", total: 0, days: 0 }));
    let lo = 10, hi = 24;
    const days = t.days.map(ds => {
      const items = [];
      for (const p of people) {
        const q = ((rows || {})[p.id] || {})[ds], leave = ((t.leave || {})[p.id] || []).includes(ds);
        if (q && !q.off && q.start && q.end) {
          const segs = [[q.start, q.end], ...(q.start2 && q.end2 ? [[q.start2, q.end2]] : [])].map(([a, b]) => {
            const x = hh(a), y = hh(b) <= x ? hh(b) + 24 : hh(b); lo = Math.min(lo, Math.floor(x)); hi = Math.max(hi, Math.ceil(y));
            return { x, y, label: segLabel(a, b) };
          });
          const min = planned(q) || 0; p.total += min; p.days++;
          items.push({ p, segs, min, leave });
        } else if (leave) items.push({ p, leave: true });
      }
      return { ds, items };
    });
    return { people, days, lo, hi };
  }
  function teamTimelineHtml(t, rows, title, withRecap = true, everyone = false) {
    if (!t.members.length) return `<p class="hint">Personne dans l'équipe pour l'instant.</p>`;
    const tl = timeline(t, rows), span = tl.hi - tl.lo, at = x => ((x - tl.lo) / span) * 100;
    const marks = []; for (let x = tl.lo; x <= tl.hi; x += 2) marks.push(x);
    const axis = marks.map((x, i) => `<span class="${i % 2 ? "odd" : ""}" style="left:${at(x)}%">${x % 24}h</span>`).join("");
    const days = tl.days.map(d => {
      const title = `<h3>${fr(parse(d.ds), { weekday: "long" })}</h3><span class="tl-date">${fr(parse(d.ds), { day: "numeric", month: "short" })}</span>`;
      const dayLabel = `<b class="tl-axday">${fr(parse(d.ds), { weekday: "long" })} <span>${fr(parse(d.ds), { day: "numeric", month: "short" })}</span></b>`;
      if (!d.items.length) return `<section class="tl-day tl-empty"><div class="tl-dh">${title}<span class="tl-none">Personne au planning</span></div></section>`;
      const working = d.items.filter(it => it.segs).length;
      // everyone : toute l'équipe chaque jour (forme de la feuille papier), repos écrit, absents laissés vides
      const list = everyone ? tl.people.map(p => d.items.find(it => it.p.id === p.id) || { p, rest: !!(((rows || {})[p.id] || {})[d.ds] || {}).off }) : d.items;
      const rowsHtml = list.map(it => {
        const st = `--c:${it.p.c};--on:${it.p.on}`;
        const inner = it.segs
          ? it.segs.slice(1).map((s, k) => `<i class="tl-gap" style="left:${at(it.segs[k].y)}%;width:${at(s.x) - at(it.segs[k].y)}%"></i>`).join("")
            + it.segs.map(s => `<b class="tl-bar" data-l="${s.label}" style="left:${at(s.x)}%;width:${at(s.y) - at(s.x)}%">${s.label.replace(/h$/, '<span class="tl-h">h</span>')}</b>`).join("")
          : it.leave ? `<b class="tl-leave">Congé</b>` : it.rest ? `<b class="tl-rest">Repos</b>` : "";
        return `<div class="tl-row" style="${st}"><span class="tl-n"><i></i>${nameHtml(it.p.name)}</span><div class="tl-track" style="--cols:${span}">${inner}</div><span class="tl-t">${it.segs ? dur(it.min).replace(" h ", "h").replace("h00", "h") : ""}</span></div>`;
      }).join("");
      return `<section class="tl-day"><div class="tl-dh">${title}<span class="tl-count">${working} en service</span></div>
        <div class="tl-axis"><span>${everyone ? dayLabel : ""}</span><div class="tl-scale">${axis}</div><span></span></div>${rowsHtml}</section>`;
    }).join("");
    const legend = tl.people.map(p => `<span class="tl-who" style="--c:${p.c}"><i></i>${esc(p.name)} <b>${dur(p.total).replace(" h ", "h").replace("h00", "h")}</b></span>`).join("");
    // Sur téléphone, le récap se resserre : jours en une lettre, « C » pour congé, « Tot. » et « J ».
    const head = t.days.map(ds => { const w = fr(parse(ds), { weekday: "short" }).replace(".", ""); return `<th><span class="lg">${w}</span><span class="sm">${w[0].toUpperCase()}</span></th>`; }).join("");
    const recap = tl.people.map(p => `<tr><td><span class="tl-who" style="--c:${p.c}"><i></i>${nameHtml(p.name)}</span></td>${tl.days.map(d => {
      const it = d.items.find(x => x.p.id === p.id);
      return `<td>${!it ? "" : it.segs ? dur(it.min).replace(" h ", "h").replace("h00", "h").replace(/h$/, '<span class="tl-h">h</span>') : '<span class="tl-cp"><span class="lg">Congé</span><span class="sm">C</span></span>'}</td>`;
    }).join("")}<td class="tl-tot">${dur(p.total).replace(" h ", "h").replace("h00", "h")}</td><td>${p.days}</td></tr>`).join("");
    const top = title ? `<div><div class="tl-k">Planning de salle</div><h2 class="tl-title">${esc(title)}</h2></div>` : "";
    const foot = title ? `<p class="tl-foot">Publié avec Pointeuse · pointillés = coupure${withRecap ? '<span class="tl-cnote"> · C = congé</span>' : ""}</p>` : "";
    return `<div class="tl">${top}<div class="tl-legend">${legend}</div><div class="tl-days">${days}</div>
      ${withRecap ? `<div class="tl-recap"><h3 class="tl-rh">Récapitulatif</h3><table><thead><tr><th></th>${head}<th><span class="lg">Total</span><span class="sm">Tot.</span></th><th><span class="lg">Jours</span><span class="sm">J</span></th></tr></thead><tbody>${recap}</tbody></table></div>` : ""}${foot}</div>`;
  }

  // Onglet Équipe : la même frise, en version modifiable. Chaque jour liste tout le monde ; une ligne
  // se touche pour choisir les horaires (vide : « + », repos et congé écrits dans la ligne).
  // only : une seule journée (vue agrandie), avec l'échelle des heures resserrée sur ce jour.
  function teamEditHtml(t, rows, only) {
    if (!t.members.length) return `<p class="hint">Personne dans l'équipe pour l'instant : touchez « Membres ».</p>`;
    const tl = timeline(only ? { ...t, days: [only] } : t, rows), span = tl.hi - tl.lo, at = x => ((x - tl.lo) / span) * 100;
    const marks = []; for (let x = tl.lo; x <= tl.hi; x += 2) marks.push(x);
    const axis = marks.map((x, i) => `<span class="${i % 2 ? "odd" : ""}" style="left:${at(x)}%">${x % 24}h</span>`).join("");
    const hfmt = m => dur(m).replace(" h ", "h").replace("h00", "h");
    const days = tl.days.map(d => {
      const working = d.items.filter(it => it.segs).length;
      const rowsHtml = tl.people.map(p => {
        const q = ((rows || {})[p.id] || {})[d.ds], it = d.items.find(x => x.p.id === p.id), leave = ((t.leave || {})[p.id] || []).includes(d.ds);
        let inner = "", what = "vide";
        if (it && it.segs) {
          inner = it.segs.slice(1).map((s2, k) => `<i class="tl-gap" style="left:${at(it.segs[k].y)}%;width:${at(s2.x) - at(it.segs[k].y)}%"></i>`).join("")
            + it.segs.map(s2 => `<b class="tl-bar" data-l="${s2.label}" style="left:${at(s2.x)}%;width:${at(s2.y) - at(s2.x)}%">${s2.label.replace(/h$/, '<span class="tl-h">h</span>')}</b>`).join("");
          what = it.segs.map(s2 => s2.label).join(" et ");
        } else if (q && q.off) { inner = `<b class="tl-rest">Repos</b>`; what = "repos"; }
        if (leave) { inner = (inner || "") + `<b class="tl-leave ${it && it.segs ? "under" : ""}">Congé</b>`; what += ", congé posé"; }
        if (!inner) inner = `<span class="tl-add">+</span>`;
        const day = fr(parse(d.ds), { weekday: "long", day: "numeric" });
        return `<button type="button" class="tl-row tl-edit" style="--c:${p.c};--on:${p.on}" data-u="${esc(p.id)}" data-d="${d.ds}" aria-label="${esc(p.name)}, ${day} : ${what}">
          <span class="tl-n"><i></i>${nameHtml(p.name)}</span><span class="tl-track" style="--cols:${span}">${inner}</span><span class="tl-t">${it && it.segs ? hfmt(it.min) : ""}</span></button>`;
      }).join("");
      const head = `<h3>${fr(parse(d.ds), { weekday: "long" })}</h3><span class="tl-date">${fr(parse(d.ds), { day: "numeric", month: "short" })}</span><span class="tl-count">${working} en service</span>`;
      return `<section class="tl-day">${only ? `<div class="tl-dh">${head}</div>`
        : `<button type="button" class="tl-dh tl-zoom" data-zoom="${d.ds}" aria-label="Agrandir ${fr(parse(d.ds), { weekday: "long", day: "numeric" })}">${head}<span class="tl-zi" aria-hidden="true">⤢</span></button>`}
        <div class="tl-axis"><span></span><div class="tl-scale">${axis}</div><span></span></div>${rowsHtml}</section>`;
    }).join("");
    const legend = tl.people.map(p => `<span class="tl-who" style="--c:${p.c}"><i></i>${esc(p.name)} <b>${hfmt(p.total)}</b></span>`).join("");
    if (only) return `<div class="tl tl-editor tl-focus">${days}</div>`;
    return `<div class="tl tl-editor"><div class="tl-legend">${legend}</div><div class="tl-days">${days}</div></div>`;
  }

  // Barre trop étroite pour son horaire : texte plus petit, sinon écrit juste à droite de la barre.
  function fitBars(root) {
    root.querySelectorAll(".tl-bar").forEach(b => {
      b.classList.remove("tight", "out");
      if (b.scrollWidth > b.clientWidth + 1) b.classList.add("tight");
      if (b.scrollWidth > b.clientWidth + 1) b.classList.add("out");
    });
  }
  let fitTimer; window.addEventListener("resize", () => { clearTimeout(fitTimer); fitTimer = setTimeout(() => { fitBars($("pTeamGrid")); fitBars($("tGrid")); }, 150); });

  // Même frise dessinée en image (une colonne, lisible sur téléphone une fois envoyée sur WhatsApp).
  async function teamImage(t, rows, title) {
    try { await Promise.all(['700 26px "Bricolage Grotesque"', '600 14px "IBM Plex Sans"', '600 13px "IBM Plex Mono"'].map(f => document.fonts.load(f))); } catch {}
    const tl = timeline(t, rows), span = tl.hi - tl.lo;
    const W = 860, P = 28, NAME = 110, TOT = 56, X0 = P + 14 + NAME, X1 = W - P - 14 - TOT, RH = 32, scale = 2;
    const at = x => X0 + ((x - tl.lo) / span) * (X1 - X0);
    const dayH = d => d.items.length ? 34 + 18 + d.items.length * RH + 10 : 40;
    const H = P + 64 + 40 + tl.days.reduce((s, d) => s + dayH(d) + 10, 0) + 34 + P;
    const cv = document.createElement("canvas"); cv.width = W * scale; cv.height = H * scale;
    const c = cv.getContext("2d"); c.scale(scale, scale); c.textBaseline = "middle";
    const text = (s, x, y, font, color, align = "left") => { c.font = font; c.fillStyle = color; c.textAlign = align; c.fillText(s, x, y); };
    const rrect = (x, y, w, h, r, fill, stroke) => { c.beginPath(); c.roundRect(x, y, w, h, r); if (fill) { c.fillStyle = fill; c.fill(); } if (stroke) { c.strokeStyle = stroke; c.lineWidth = 1; c.stroke(); } };
    const hfmt = m => dur(m).replace(" h ", "h").replace("h00", "h");
    c.fillStyle = "#f4f5f8"; c.fillRect(0, 0, W, H);
    text("PLANNING DE SALLE", P, P + 8, `600 12px ${RF.body}`, RC.muted);
    text(title, P, P + 40, `700 24px ${RF.display}`, RC.ink);
    // Légende : couleur, nom, total de la semaine
    let x = P, y = P + 82;
    for (const p of tl.people) {
      c.font = `600 13px ${RF.body}`; const wName = c.measureText(p.name).width; c.font = `600 12px ${RF.mono}`; const wT = c.measureText(hfmt(p.total)).width;
      const w = 30 + wName + 8 + wT + 12;
      if (x + w > W - P) { x = P; y += 30; }
      rrect(x, y - 12, w, 24, 12, "#fff", RC.line);
      c.beginPath(); c.arc(x + 14, y, 6, 0, 7); c.fillStyle = p.c; c.fill();
      text(p.name, x + 26, y, `600 13px ${RF.body}`, RC.ink); text(hfmt(p.total), x + 26 + wName + 8, y, `600 12px ${RF.mono}`, RC.muted);
      x += w + 6;
    }
    y += 26;
    for (const d of tl.days) {
      const h = dayH(d), day = fr(parse(d.ds), { weekday: "long" }).replace(/^./, s => s.toUpperCase()), date = fr(parse(d.ds), { day: "numeric", month: "short" });
      rrect(P, y, W - 2 * P, h, 12, d.items.length ? "#fff" : "#eceef2", RC.line);
      text(day, P + 14, y + 20, `700 16px ${RF.display}`, d.items.length ? RC.ink : RC.muted);
      c.font = `700 16px ${RF.display}`; const dw = c.measureText(day).width;
      text(date, P + 14 + dw + 10, y + 20, `400 13px ${RF.body}`, RC.muted);
      if (!d.items.length) { c.font = `400 13px ${RF.body}`; text("Personne au planning", P + 14 + dw + 10 + c.measureText(date).width + 14, y + 20, `600 13px ${RF.body}`, RC.muted); y += h + 10; continue; }
      text(`${d.items.filter(i => i.segs).length} en service`, W - P - 14, y + 20, `400 12.5px ${RF.body}`, RC.muted, "right");
      for (let k = tl.lo; k <= tl.hi; k += 2) text(`${k % 24}h`, at(k), y + 44, `500 11px ${RF.mono}`, RC.muted, k === tl.lo ? "left" : k === tl.hi ? "right" : "center");
      let ry = y + 52;
      for (const it of d.items) {
        const mid = ry + RH / 2;
        for (let k = tl.lo; k <= tl.hi; k++) { c.fillStyle = "#eef1f6"; c.fillRect(at(k), ry + 3, 1, RH - 6); }
        c.beginPath(); c.arc(P + 20, mid, 4.5, 0, 7); c.fillStyle = it.p.c; c.fill();
        text(it.p.name, P + 30, mid, `600 13px ${RF.body}`, RC.ink);
        if (it.segs) {
          it.segs.slice(1).forEach((s, k) => { c.save(); c.setLineDash([2, 3]); c.strokeStyle = it.p.c; c.lineWidth = 2; c.beginPath(); c.moveTo(at(it.segs[k].y), mid); c.lineTo(at(s.x), mid); c.stroke(); c.restore(); });
          for (const s of it.segs) {
            const bx = at(s.x), bw = at(s.y) - bx;
            rrect(bx, ry + 5, bw, RH - 10, 6, it.p.c);
            c.font = `600 12px ${RF.mono}`; const fits = c.measureText(s.label).width + 12 <= bw;
            text(s.label, fits ? bx + 7 : bx + bw + 6, mid, c.font, fits ? it.p.on : RC.ink);
          }
          text(hfmt(it.min), W - P - 14, mid, `600 13px ${RF.mono}`, RC.ink, "right");
        } else {
          rrect(X0, ry + 5, X1 - X0, RH - 10, 6, "#dff3f4");
          text("Congé", X0 + 8, mid, `600 12px ${RF.body}`, RC.cp);
        }
        ry += RH;
      }
      y += h + 10;
    }
    y += 10;
    text(`Publié avec Pointeuse · ${fr(now(), { day: "numeric", month: "long", year: "numeric" })} · pointillés = coupure`, P, y, `400 12px ${RF.body}`, RC.muted);
    return new Promise(res => cv.toBlob(res, "image/png"));
  }
  // Réutilise l'aperçu du relevé : Partager… (WhatsApp) ou Enregistrer l'image.
  async function showTeamImage(t, rows, mon, opener) {
    let blob = null; try { blob = await teamImage(t, rows, weekLabel(mon)); } catch {}
    if (!blob) { toast("Impossible de créer l'image. Réessayez."); return; }
    reportFile = new File([blob], `planning-semaine-${isoWeek(mon)}.png`, { type: "image/png" });
    if (reportUrl) URL.revokeObjectURL(reportUrl);
    reportUrl = URL.createObjectURL(blob); $("rImg").src = reportUrl;
    $("rTitle").textContent = `Planning · semaine ${isoWeek(mon)}`;
    const canShare = !!(navigator.canShare && navigator.canShare({ files: [reportFile] }));
    $("rShare").hidden = !canShare; $("rHint").textContent = "";
    reportOpener = opener; $("report").hidden = false; (canShare ? $("rShare") : $("rSave")).focus();
  }
  function printTeam(t, rows, mon) {
    const pa = $("printArea");
    pa.innerHTML = `<div class="tl-k">Planning de salle</div><h1>${esc(weekLabel(mon))}</h1>${teamTimelineHtml(t, rows, "", false, true)}<p>Publié avec Pointeuse · ${fr(now(), { day: "numeric", month: "long", year: "numeric" })} · pointillés = coupure</p>`;
    // Toujours une seule page A4 paysage : on mesure la semaine à la largeur de la page (277 × 190 mm, soit
    // 1047 × 718 px CSS une fois les marges de 10 mm retirées) et on la réduit d'autant qu'il faut.
    // Forme de la feuille papier : une colonne de jours. Pour une grande équipe, si le texte devait être réduit
    // de plus de 40 %, deux colonnes de jours à la place (la page reste unique et lisible).
    const W = 1047, H = 718, days = pa.querySelector(".tl-days");
    pa.style.zoom = ""; pa.style.width = ""; pa.classList.add("measure");
    if (days) days.style.gridTemplateColumns = "";
    const best = { k: Math.min(1, (H * 0.92) / pa.scrollHeight) };
    if (best.k < 0.6 && days) {
      days.style.gridTemplateColumns = "1fr 1fr";
      const k2 = Math.min(1, (H * 0.92) / pa.scrollHeight);
      if (k2 > best.k) best.k = k2; else days.style.gridTemplateColumns = "";
    }
    fitBars(pa); // barres étroites : horaire plus petit, sinon à côté
    pa.classList.remove("measure");
    if (best.k < 1) { pa.style.zoom = best.k; pa.style.width = `${W / best.k}px`; }
    window.print();
  }

  // --- Onglet Équipe (responsable) ---
  let tWeek = addDays(monday(now()), 7), tData = null, tDraft = null, tLoading = 0;
  async function loadTeam() {
    const key = ymd(tWeek), ticket = ++tLoading;
    $("tGrid").innerHTML = `<p class="hint">Chargement…</p>`;
    let r; try { r = await api("GET", "/api/team/" + key); } catch (e) { if (ticket === tLoading) $("tGrid").innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    if (ticket !== tLoading) return;
    tData = r; tDraft = r.draft || (r.published ? JSON.parse(JSON.stringify(r.published)) : { rows: {} });
    renderTeam(); refreshSwaps();
  }
  function renderTeam() {
    $("tTitle").textContent = `Semaine ${isoWeek(tWeek)}`;
    $("tRange").textContent = weekLabel(tWeek).replace(/^Semaine \d+ · /, "").replace(/^./, s => s.toUpperCase());
    if (!tData || tData.days[0] !== ymd(tWeek)) return;
    $("tGrid").innerHTML = teamEditHtml(tData, tDraft.rows); fitBars($("tGrid"));
    $("tGrid").querySelectorAll("button[data-u]").forEach(b => b.onclick = () => openCell(b.dataset.u, b.dataset.d, b));
    $("tGrid").querySelectorAll("button[data-zoom]").forEach(b => b.onclick = () => openFocus(b.dataset.zoom));
    renderFocus();
    const at = tData.publishedAt ? fr(new Date(tData.publishedAt), { day: "numeric", month: "long" }) + " à " + hm(new Date(tData.publishedAt)) : "";
    const empty = !Object.keys(tDraft.rows || {}).length;
    const same = tData.published && sameRows(tDraft, tData.published);
    $("tStatus").textContent = !tData.published ? (empty ? "Pas encore commencé." : "Brouillon : l'équipe ne le voit pas encore.")
      : same ? `Publié le ${at} : l'équipe le voit.` : `Modifié depuis la publication du ${at} : publiez pour envoyer les changements.`;
    $("tStatus").className = "pub-note " + (tData.published && !same ? "warn" : same ? "ok" : "");
    $("tPublish").disabled = empty || same;
    $("tPublish").textContent = tData.published && !same ? "Publier les changements" : same ? "Publié" : "Publier pour l'équipe";
  }
  async function saveDraft() {
    try { const r = await api("PUT", "/api/team/" + ymd(tWeek), tDraft); tDraft = r.draft; tData.draft = r.draft; }
    catch (e) { toast(e.message); }
    renderTeam();
  }
  // Vue agrandie : une seule journée en plein écran, toujours modifiable.
  let tFocus = null, tFocusOpener = null;
  function openFocus(ds) {
    tFocusOpener = document.activeElement; tFocus = ds;
    $("tFocus").hidden = false; document.body.classList.add("sheet-open");
    renderFocus(); $("tfClose").focus();
  }
  function closeFocus() {
    tFocus = null; $("tFocus").hidden = true; document.body.classList.remove("sheet-open");
    const z = $("tGrid").querySelector(`[data-zoom="${tFocusOpener && tFocusOpener.dataset ? tFocusOpener.dataset.zoom : ""}"]`);
    (z || $("tGrid")).focus?.();
  }
  function renderFocus() {
    if (!tFocus || $("tFocus").hidden || !tData) return;
    const i = tData.days.indexOf(tFocus);
    if (i < 0) { closeFocus(); return; }
    $("tfTitle").textContent = fr(parse(tFocus), { weekday: "long", day: "numeric", month: "long" });
    $("tfPrev").disabled = i === 0; $("tfNext").disabled = i === tData.days.length - 1;
    $("tfGrid").innerHTML = teamEditHtml(tData, tDraft.rows, tFocus); fitBars($("tfGrid"));
    $("tfGrid").querySelectorAll("button[data-u]").forEach(b => b.onclick = () => openCell(b.dataset.u, b.dataset.d, b));
  }
  const stepFocus = n => { const i = tData.days.indexOf(tFocus) + n; if (i >= 0 && i < tData.days.length) { tFocus = tData.days[i]; renderFocus(); } };
  $("tfClose").onclick = closeFocus;
  $("tfPrev").onclick = () => stepFocus(-1);
  $("tfNext").onclick = () => stepFocus(1);
  // Balayer vers la gauche ou la droite : jour suivant ou précédent.
  let tfX = null;
  $("tfGrid").addEventListener("touchstart", ev => { tfX = ev.touches.length === 1 ? [ev.touches[0].clientX, ev.touches[0].clientY] : null; }, { passive: true });
  $("tfGrid").addEventListener("touchend", ev => {
    if (!tfX) return; const t = ev.changedTouches[0], dx = t.clientX - tfX[0], dy = t.clientY - tfX[1]; tfX = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) stepFocus(dx < 0 ? 1 : -1);
  });
  $("tPrev").onclick = () => { tWeek = addDays(tWeek, -7); loadTeam(); };
  $("tNext").onclick = () => { tWeek = addDays(tWeek, 7); loadTeam(); };
  $("tPublish").onclick = async () => {
    const btn = $("tPublish"); btn.disabled = true;
    try { const r = await api("POST", `/api/team/${ymd(tWeek)}/publish`); tData.published = r.published; tData.publishedAt = r.publishedAt; toast(`Semaine ${isoWeek(tWeek)} publiée : l'équipe la voit maintenant.`); }
    catch (e) { toast(e.message); }
    renderTeam(); boot();
  };
  $("tCopy").onclick = async () => {
    let prev; try { prev = await api("GET", "/api/team/" + ymd(addDays(tWeek, -7))); } catch (e) { toast(e.message); return; }
    const src = (prev.draft || prev.published || {}).rows || {};
    if (!Object.keys(src).length) { toast("La semaine précédente est vide."); return; }
    const rows = {};
    for (const [u, days] of Object.entries(src)) { rows[u] = {}; for (const [ds, p] of Object.entries(days)) rows[u][ymd(addDays(parse(ds), 7))] = { ...p }; }
    tDraft = { rows }; await saveDraft(); toast("Semaine précédente copiée (brouillon).");
  };
  $("tImage").onclick = () => tData && showTeamImage(tData, tDraft.rows, tWeek, $("tImage"));
  $("tPrint").onclick = () => tData && printTeam(tData, tDraft.rows, tWeek);

  // Case de la grille : horaires, coupure, repos ; raccourcis vers les horaires déjà utilisés.
  let tcCell = null, tcOpener = null;
  function openCell(u, ds, opener) {
    tcCell = { u, ds }; tcOpener = opener;
    const p = ((tDraft.rows || {})[u] || {})[ds] || {}, mb = tData.members.find(m => m.id === u);
    $("tcTitle").textContent = `${mb ? mb.name : ""} · ${fr(parse(ds), { weekday: "long", day: "numeric", month: "long" })}`;
    setCell(p.off ? {} : p);
    const onLeave = ((tData.leave || {})[u] || []).includes(ds);
    $("tcWarn").hidden = !onLeave; if (onLeave) $("tcWarn").textContent = `${mb ? mb.name : "Cette personne"} a posé un congé ce jour-là.`;
    const seen = new Set(), presets = [];
    for (const src of [tDraft, tData.published]) for (const days of Object.values((src || {}).rows || {})) for (const q of Object.values(days)) {
      if (q.off || !q.start) continue;
      const k = shiftLines(q).join(" / "); if (!seen.has(k)) { seen.add(k); presets.push(q); }
    }
    $("tcPresets").innerHTML = presets.slice(0, 8).map((q, i) => `<button type="button" class="chip-btn" data-i="${i}">${esc(shiftLines(q).join(" / "))}</button>`).join("");
    $("tcPresets").querySelectorAll("button").forEach(b => b.onclick = () => setCell(presets[+b.dataset.i]));
    $("tcErr").hidden = true; $("tcSheet").hidden = false; $("tcStart").focus();
  }
  function setCell(p) {
    $("tcStart").value = p.start || ""; $("tcEnd").value = p.end || "";
    $("tcCut").checked = !!p.start2; $("tcStart2").value = p.start2 || ""; $("tcEnd2").value = p.end2 || "";
    syncCut();
  }
  function syncCut() { $("tcCutRow").hidden = !$("tcCut").checked; $("tcEndLbl").textContent = $("tcCut").checked ? "Coupure" : "Fin"; }
  $("tcCut").onchange = syncCut;
  function putCell(p) {
    const { u, ds } = tcCell, rows = tDraft.rows || (tDraft.rows = {});
    rows[u] = rows[u] || {};
    if (p) rows[u][ds] = p; else delete rows[u][ds];
    closeCell(); saveDraft();
  }
  function closeCell() { $("tcSheet").hidden = true; if (tcOpener && document.body.contains(tcOpener)) tcOpener.focus(); }
  $("tcForm").onsubmit = ev => {
    ev.preventDefault();
    const p = { start: $("tcStart").value, end: $("tcEnd").value };
    const fail = m => { $("tcErr").textContent = m; $("tcErr").hidden = false; };
    if (!p.start || !p.end) return fail("Choisissez le début et la fin, ou touchez « Repos ».");
    if ($("tcCut").checked) {
      p.start2 = $("tcStart2").value; p.end2 = $("tcEnd2").value;
      if (!p.start2 || !p.end2) return fail("Choisissez la reprise et la fin, ou décochez « Coupure ».");
      if (toMin(p.end) >= toMin(p.start) && toMin(p.start2) <= toMin(p.end)) return fail("La reprise doit être après le début de la coupure.");
    }
    putCell(p);
  };
  $("tcOff").onclick = () => putCell({ off: true });
  $("tcClear").onclick = () => putCell(null);
  $("tcClose").onclick = closeCell;
  $("tcSheet").addEventListener("click", ev => { if (ev.target === $("tcSheet")) closeCell(); });

  // Membres : quels comptes apparaissent dans la grille.
  $("tMembers").onclick = () => {
    if (!tData) return;
    $("tmList").innerHTML = tData.accounts.map(a => `<label class="cp-day"><input type="checkbox" value="${esc(a.id)}" ${a.inTeam ? "checked" : ""}>
      <span class="dn" style="text-transform:none">${esc(a.name)}</span><small>${esc(a.username)}</small></label>`).join("");
    $("tmSheet").hidden = false;
  };
  const closeMembers = () => { $("tmSheet").hidden = true; $("tMembers").focus(); };
  $("tmClose").onclick = $("tmCancel").onclick = closeMembers;
  $("tmForm").onsubmit = async ev => {
    ev.preventDefault();
    const members = [...$("tmList").querySelectorAll("input:checked")].map(i => i.value);
    try { await api("PUT", "/api/team-members", { members }); } catch (e) { toast(e.message); return; }
    closeMembers(); toast("Équipe enregistrée"); loadTeam();
  };
  document.addEventListener("keydown", ev => {
    if (ev.key !== "Escape") return;
    if (!$("tcSheet").hidden) closeCell(); else if (!$("tmSheet").hidden) closeMembers(); else if (!$("tFocus").hidden) closeFocus();
  });
  document.addEventListener("keydown", ev => {
    if ($("tFocus").hidden || !$("tcSheet").hidden || !$("tmSheet").hidden) return;
    if (ev.key === "ArrowLeft") stepFocus(-1); else if (ev.key === "ArrowRight") stepFocus(1);
  });

  // --- Lecture seule (Planning) : la semaine publiée pour toute l'équipe ---
  let pTeam = null, pTeamTicket = 0;
  async function loadPlanTeam() {
    const key = ymd(pWeek), ticket = ++pTeamTicket;
    if (!S.team.weeks[key]) { $("pTeamPanel").hidden = true; pTeam = null; return; }
    if (pTeam && pTeam.days[0] === key) { $("pTeamPanel").hidden = false; return; }
    let r; try { r = await api("GET", "/api/team/" + key); } catch { return; }
    if (ticket !== pTeamTicket || !r.published) return;
    pTeam = r; $("pTeamGrid").innerHTML = teamTimelineHtml(r, r.published.rows, weekLabel(pWeek), false); $("pTeamPanel").hidden = false; fitBars($("pTeamGrid"));
    renderPlanSwaps();
  }
  $("pTeamImage").onclick = () => pTeam && showTeamImage(pTeam, pTeam.published.rows, pWeek, $("pTeamImage"));
  $("pTeamPrint").onclick = () => pTeam && printTeam(pTeam, pTeam.published.rows, pWeek);

  // Bandeau « nouveau planning publié » (une fois par publication, pour les semaines en cours ou à venir).
  const seenKey = () => "pointeuse-team-seen:" + me;
  function renderTeamNotice() {
    const thisMon = ymd(monday(now()));
    const fresh = Object.entries(S.team.weeks).filter(([w, x]) => w >= thisMon && Object.keys(x.days).length).sort((a, b) => b[1].publishedAt.localeCompare(a[1].publishedAt))[0];
    let seen = ""; try { seen = localStorage.getItem(seenKey()) || ""; } catch {}
    const show = fresh && fresh[1].publishedAt > seen;
    $("teamNotice").hidden = !show;
    if (show) {
      $("teamNoticeTxt").textContent = `Nouveau planning publié : semaine ${isoWeek(parse(fresh[0]))}.`;
      $("teamNoticeGo").onclick = () => {
        try { localStorage.setItem(seenKey(), fresh[1].publishedAt); } catch {}
        $("teamNotice").hidden = true; pWeek = parse(fresh[0]); pDraft = null; pSchoolDraft = null; setTab("plan");
      };
    }
  }

  // ---------- Échanges de service ----------
  // Proposer un service publié à un collègue ; le collègue accepte ; le responsable valide dans Équipe.
  const svcShift = (rows, u, ds) => { const q = ((rows || {})[u] || {})[ds]; return q && !q.off && q.start && q.end ? q : null; };
  const svcPassed = (ds, q) => ds < ymd(now()) || (ds === ymd(now()) && (!q || q.start <= hm(now())));
  const dayLong = ds => fr(parse(ds), { weekday: "long", day: "numeric", month: "long" });
  const dayShort = ds => fr(parse(ds), { weekday: "short", day: "numeric" }).replace(".", "");
  const swKey = k => `pointeuse-sw${k}:${me}`;
  const swList = k => { const v = lsRead(swKey(k)); return Array.isArray(v) ? v : []; };
  const swMark = (k, id) => { const l = swList(k).filter(x => x !== id).slice(-100); l.push(id); lsWrite(swKey(k), l); };
  // Total prévu de ma semaine (planning publié), avant et après un échange.
  function myWeekMin(ds) { const w = S.team.weeks[ymd(monday(parse(ds)))]; return w ? Object.values(w.days).reduce((t, q) => t + (planned(q) || 0), 0) : 0; }
  async function swapCall(path, body, okMsg) {
    try { const r = await api("POST", path, body); S.swaps = r.swaps || []; if (okMsg) toast(okMsg); }
    catch (e) { toast(e.message); refreshSwaps(); return false; }
    renderSwaps(); return true;
  }
  async function refreshSwaps() {
    if (!me || offline) return;
    try { const r = await api("GET", "/api/swaps"); S.swaps = r.swaps || []; renderSwaps(); } catch {}
  }
  function swapLine(s) {
    const a = `${dayLong(s.day)} · ${planText(s.shift)}`;
    return s.mode === "trade" ? `${a}, contre ${dayLong(s.tradeDay)} · ${planText(s.tradeShift)}` : a;
  }
  function renderSwaps() {
    const list = S.swaps || [], hidden = swList("hide"), seen = swList("seen"), cards = [];
    for (const s of list) {
      const msg = s.message ? `<span class="sw-msg">« ${esc(s.message)} »</span>` : "";
      if (s.canAccept && !hidden.includes(s.id)) {
        const before = myWeekMin(s.day), after = before + (planned(s.shift) || 0) - (s.mode === "trade" ? planned(s.tradeShift) || 0 : 0);
        const what = s.mode === "trade"
          ? `<b>${esc(s.from.name)}</b> propose d'échanger : vous prenez son service du <b>${dayLong(s.day)}</b> (${planText(s.shift)}) et lui donnez le vôtre du <b>${dayLong(s.tradeDay)}</b> (${planText(s.tradeShift)}).`
          : `<b>${esc(s.from.name)}</b> propose son service du <b>${dayLong(s.day)}</b> · ${planText(s.shift)} (${dur(planned(s.shift))}).`;
        cards.push(`<div class="notice sw-card"><span>${what}</span>${msg}<span class="sw-eff">Votre semaine passerait de ${dur(before)} à ${dur(after)}.</span>
          <div class="sw-btns"><button type="button" class="btn" data-sw="no" data-id="${s.id}">Pas dispo</button><button type="button" class="btn primary" data-sw="accept" data-id="${s.id}">${s.mode === "trade" ? "J'accepte l'échange" : "Je prends"}</button></div></div>`);
      } else if ((s.mine || s.taker) && ["approved", "refused", "declined"].includes(s.status) && !seen.includes(s.id) && !(s.status === "declined" && s.taker)) {
        const other = s.mine ? (s.to ? s.to.name : "") : s.from.name;
        const txt = s.status === "approved"
          ? (s.mine ? `Échange validé : <b>${esc(other)}</b> prend votre service du ${dayLong(s.day)} (${planText(s.shift)}).` : `Échange validé : vous prenez le service de <b>${esc(other)}</b> le ${dayLong(s.day)} (${planText(s.shift)}).`)
          : s.status === "refused" ? `Le responsable a refusé l'échange du ${dayLong(s.day)}${s.mine ? ` avec ${esc(other)}` : ` de ${esc(other)}`}.`
          : `<b>${esc(other)}</b> n'est pas disponible pour votre service du ${dayLong(s.day)}.`;
        cards.push(`<div class="notice sw-card ${s.status === "approved" ? "ok" : ""}"><span>${txt}</span><div class="sw-btns"><button type="button" class="btn" data-sw="seen" data-id="${s.id}">OK</button>${s.status === "approved" ? `<button type="button" class="btn" data-sw="plan" data-id="${s.id}" data-day="${s.day}">Voir le planning</button>` : ""}</div></div>`);
      } else if (s.mine && (s.status === "open" || s.status === "accepted") && s.problem) {
        cards.push(`<div class="notice sw-card"><span>Votre proposition du ${dayLong(s.day)} n'est plus possible : ${esc(s.problem)}</span><div class="sw-btns"><button type="button" class="btn" data-sw="cancel" data-id="${s.id}">Retirer</button></div></div>`);
      } else if (s.taker && s.status === "accepted" && !s.problem) {
        cards.push(`<div class="notice sw-card info"><span>Vous avez accepté le service de <b>${esc(s.from.name)}</b> du ${dayLong(s.day)} : en attente de validation du responsable.</span></div>`);
      }
    }
    $("swNotices").innerHTML = cards.join("");
    bindSwapButtons($("swNotices"));
    renderPlanSwaps(); renderTeamSwaps();
  }
  function bindSwapButtons(root) {
    root.querySelectorAll("[data-sw]").forEach(b => b.onclick = async () => {
      const id = b.dataset.id, k = b.dataset.sw, s = (S.swaps || []).find(x => x.id === id);
      if (k === "seen") { swMark("seen", id); renderSwaps(); return; }
      if (k === "plan") { swMark("seen", id); pWeek = monday(parse(b.dataset.day)); pDraft = null; pSchoolDraft = null; setTab("plan"); renderSwaps(); return; }
      if (k === "no") { if (s && s.mode !== "all") await swapCall(`/api/swaps/${id}/decline`); else { swMark("hide", id); renderSwaps(); } return; }
      b.disabled = true;
      if (k === "accept") await swapCall(`/api/swaps/${id}/accept`, undefined, "C'est noté : le responsable doit encore valider.");
      else if (k === "cancel") await swapCall(`/api/swaps/${id}/cancel`, undefined, "Proposition retirée");
      else if (k === "approve" || k === "refuse") {
        if (await swapCall(`/api/swaps/${id}/${k}`, undefined, k === "approve" ? "Échange validé : le planning est à jour." : "Échange refusé")) { if (k === "approve") { loadTeam(); boot(); } }
      }
      b.disabled = false;
    });
  }
  // Planning (semaine publiée) : mes services à venir, avec « Proposer un échange » ou l'état de la proposition.
  function renderPlanSwaps() {
    const key = ymd(pWeek), tw = S.team.weeks[key];
    if (tab !== "plan" || !tw) { $("pSwapPanel").hidden = true; return; }
    const out = [];
    for (let i = 0; i < 7; i++) {
      const ds = ymd(addDays(pWeek, i)), q = tw.days[ds];
      if (!q || q.off || !q.start || !q.end || svcPassed(ds, q)) continue;
      const s = (S.swaps || []).find(x => x.mine && x.day === ds && (x.status === "open" || x.status === "accepted"));
      let state = "", btn = `<button type="button" class="btn" data-swopen="${ds}">Proposer un échange</button>`;
      if (s) {
        btn = `<button type="button" class="btn ghost" data-sw="cancel" data-id="${s.id}">Retirer</button>`;
        state = s.problem ? `Plus possible : ${esc(s.problem)}`
          : s.status === "accepted" ? `${esc(s.to.name)} a accepté · en attente de validation`
          : s.mode === "all" ? "Proposé à toute l'équipe" : s.mode === "one" ? `Proposé à ${esc(s.to.name)}` : `Échange proposé à ${esc(s.to.name)} (${dayShort(s.tradeDay)})`;
      }
      out.push(`<div class="sw-row"><span class="sw-d">${dayShort(ds)}</span><span class="num">${planText(q)}${state ? `<small class="sw-state ${s && s.status === "accepted" && !s.problem ? "ok" : ""}">${state}</small>` : ""}</span>${btn}</div>`);
    }
    $("pSwapPanel").hidden = !out.length;
    $("pSwaps").innerHTML = out.join("");
    bindSwapButtons($("pSwaps"));
    $("pSwaps").querySelectorAll("[data-swopen]").forEach(b => b.onclick = () => openSwap(b.dataset.swopen, b));
  }
  // Équipe (responsable) : échanges acceptés qui attendent la validation, avec les alertes.
  function renderTeamSwaps() {
    const pend = (S.swaps || []).filter(s => s.pending);
    const tb = $("tabTeamBadge"); tb.hidden = !pend.length; tb.textContent = pend.length; tb.setAttribute("aria-label", `${pend.length} à valider`);
    $("tSwapPanel").hidden = !pend.length;
    $("tSwaps").innerHTML = pend.map(s => {
      const who = s.mode === "trade" ? `<b>${esc(s.from.name)}</b> ⇄ <b>${esc(s.to.name)}</b>` : `<b>${esc(s.from.name)}</b> → <b>${esc(s.to.name)}</b>`;
      const lines = s.mode === "trade"
        ? `<div class="sw-svc">${esc(s.to.name)} prend ${dayLong(s.day)} · <b class="num">${planText(s.shift)}</b></div><div class="sw-svc">${esc(s.from.name)} prend ${dayLong(s.tradeDay)} · <b class="num">${planText(s.tradeShift)}</b></div>`
        : `<div class="sw-svc">${dayLong(s.day)} · <b class="num">${planText(s.shift)}</b></div>`;
      const checks = (s.checks || []).map(c => `<div class="sw-check ${c.warn ? "warn" : "ok"}">${c.warn ? "⚠" : "✓"} ${esc(c.text)}</div>`).join("");
      return `<div class="sw-item"><div>${who}</div>${lines}${s.message ? `<span class="sw-msg">« ${esc(s.message)} »</span>` : ""}${checks}
        <div class="sw-btns"><button type="button" class="btn" data-sw="refuse" data-id="${s.id}">Refuser</button><button type="button" class="btn primary" data-sw="approve" data-id="${s.id}">Valider</button></div></div>`;
    }).join("");
    bindSwapButtons($("tSwaps"));
  }

  // Feuille « Proposer un échange »
  let swDay = null, swOpener = null;
  async function openSwap(ds, opener) {
    swDay = ds; swOpener = opener;
    if (!pTeam || pTeam.days[0] !== ymd(monday(parse(ds)))) { try { pTeam = await api("GET", "/api/team/" + ymd(monday(parse(ds)))); } catch (e) { toast(e.message); return; } }
    const q = svcShift(pTeam.published.rows, pTeam.me, ds);
    if (!q) { toast("Ce service n'est plus à votre planning."); return; }
    $("swSvc").innerHTML = `${dayLong(ds).replace(/^./, c => c.toUpperCase())} · <b class="num">${planText(q)}</b>`;
    document.querySelector('input[name="swMode"][value="all"]').checked = true;
    $("swMsg").value = ""; $("swErr").hidden = true;
    swFill(); $("swSheet").hidden = false; document.querySelector('input[name="swMode"]:checked').focus();
  }
  function closeSwap() { $("swSheet").hidden = true; if (swOpener && document.body.contains(swOpener)) swOpener.focus(); }
  const swMode = () => document.querySelector('input[name="swMode"]:checked').value;
  function swFill() {
    const mode = swMode(), t = pTeam, rows = t.published.rows, leave = t.leave || {};
    const free = (u, ds) => !svcShift(rows, u, ds) && !(leave[u] || []).includes(ds);
    const others = t.members.filter(m => m.id !== t.me);
    document.querySelectorAll(".sw-opt").forEach(l => l.classList.toggle("on", l.querySelector("input").checked));
    $("swToF").hidden = mode === "all"; $("swTradeF").hidden = mode !== "trade";
    const prev = $("swTo").value;
    let cands = [];
    if (mode === "one") cands = others.filter(m => free(m.id, swDay));
    const tradeOk = (u, ds) => { const q = svcShift(rows, u, ds); return q && !svcPassed(ds, q) && (ds === swDay || (free(t.me, ds) && free(u, swDay))); };
    if (mode === "trade") cands = others.filter(m => t.days.some(ds => tradeOk(m.id, ds)));
    $("swTo").innerHTML = cands.length ? cands.map(m => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join("") : `<option value="">Personne de disponible</option>`;
    if (cands.some(m => m.id === prev)) $("swTo").value = prev;
    if (mode === "trade") {
      const u = $("swTo").value;
      const svcs = u ? t.days.filter(ds => tradeOk(u, ds)) : [];
      $("swTrade").innerHTML = svcs.length ? svcs.map(ds => `<option value="${ds}">${dayShort(ds)} · ${planText(svcShift(rows, u, ds))}</option>`).join("") : `<option value="">Aucun service possible</option>`;
    }
    $("swSend").disabled = (mode !== "all" && !$("swTo").value) || (mode === "trade" && !$("swTrade").value);
  }
  document.querySelectorAll('input[name="swMode"]').forEach(r => r.onchange = swFill);
  $("swTo").onchange = swFill;
  $("swClose").onclick = $("swCancel").onclick = closeSwap;
  $("swSheet").addEventListener("click", ev => { if (ev.target === $("swSheet")) closeSwap(); });
  document.addEventListener("keydown", ev => { if (ev.key === "Escape" && !$("swSheet").hidden) closeSwap(); });
  $("swForm").onsubmit = async ev => {
    ev.preventDefault();
    const mode = swMode(), body = { day: swDay, mode, message: $("swMsg").value.trim() };
    if (mode !== "all") body.to = $("swTo").value;
    if (mode === "trade") body.tradeDay = $("swTrade").value;
    $("swSend").disabled = true;
    try { const r = await api("POST", "/api/swaps", body); S.swaps = r.swaps || []; closeSwap(); toast(mode === "all" ? "Proposé à toute l'équipe" : "Proposition envoyée"); renderSwaps(); }
    catch (e) { $("swErr").textContent = e.message; $("swErr").hidden = false; }
    $("swSend").disabled = false;
  };
  setInterval(() => { if (me && !document.hidden) refreshSwaps(); }, 120000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && me) refreshSwaps(); });

  // ---------- Réglages ----------
  function renderSet() {
    if (document.activeElement?.id !== "sWeek") $("sWeek").value = S.settings.weekly;
    if (document.activeElement?.id !== "sName") $("sName").value = S.settings.name || "";
    if (document.activeElement?.id !== "sSchool") $("sSchool").value = S.settings.school ?? 35;
    if (document.activeElement?.id !== "sCp") $("sCp").value = S.settings.cp ?? 7;
    if (!setTouched) { $("sAlt").checked = altOn(); $("sSchoolF").hidden = !altOn(); }
    if (me) loadWidget();
  }
  // ---------- Widget iPhone (Scriptable) ----------
  function renderWidget() {
    if (!wk) { $("wkState").textContent = ""; return; }
    const on = !!wk.createdAt;
    $("wkState").textContent = on ? `Widget activé le ${fr(new Date(wk.createdAt * 1000), { day: "numeric", month: "long", year: "numeric" })}.` : "Aucun widget pour l'instant.";
    $("wkNew").textContent = on ? "Créer un nouveau widget" : "Créer mon widget";
    $("wkNew").className = on ? "btn" : "btn primary";
    $("wkDel").hidden = !on;
  }
  async function loadWidget() {
    if (wk) return;
    try { wk = await api("GET", "/api/widget-key"); renderWidget(); } catch {}
  }
  $("wkNew").onclick = async () => {
    if (wk && wk.createdAt && !confirm("Créer un nouveau widget ? L'ancien script ne fonctionnera plus : il faudra le remplacer dans Scriptable.")) return;
    $("wkNew").disabled = true;
    try {
      if (!wkTpl) { const r = await fetch("/widget/pointeuse-widget.js", { cache: "no-store" }); if (!r.ok) throw { message: "Script introuvable. Réessayez." }; wkTpl = await r.text(); }
      const { key } = await api("POST", "/api/widget-key");
      $("wkScript").value = wkTpl.replace('"__URL__"', JSON.stringify(location.origin)).replace('"__KEY__"', JSON.stringify(key));
      $("wkBox").hidden = false;
      wk = { createdAt: Math.floor(Date.now() / 1000) }; renderWidget();
      $("wkBox").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) { toast(e.message || "Impossible de créer le widget."); }
    $("wkNew").disabled = false;
  };
  $("wkCopy").onclick = async () => {
    const ta = $("wkScript");
    try { await navigator.clipboard.writeText(ta.value); toast("Script copié : collez-le dans Scriptable"); }
    catch { ta.focus(); ta.select(); ta.setSelectionRange(0, ta.value.length); toast(document.execCommand("copy") ? "Script copié : collez-le dans Scriptable" : "Sélectionnez le texte et copiez-le"); }
  };
  $("wkDel").onclick = async () => {
    if (!confirm("Désactiver le widget ? Il affichera une erreur jusqu'à ce que vous en créiez un nouveau.")) return;
    try { await api("DELETE", "/api/widget-key"); wk = { createdAt: null }; $("wkBox").hidden = true; $("wkScript").value = ""; renderWidget(); toast("Widget désactivé"); }
    catch (e) { toast(e.message); }
  };

  let setTouched = false;
  $("sAlt").onchange = () => { setTouched = true; $("sSchoolF").hidden = !$("sAlt").checked; };
  $("sSave").onclick = () => {
    const wk = Math.max(0, Math.min(80, +$("sWeek").value || 0));
    const name = $("sName").value.trim().slice(0, 60);
    const school = Math.max(0, Math.min(60, +$("sSchool").value || 0));
    const cp = Math.max(0, Math.min(24, +$("sCp").value || 0));
    S.settings = { weekly: wk, school, cp, alt: $("sAlt").checked, ...(name ? { name } : {}) }; setTouched = false; persist("settings"); toast("Réglages enregistrés"); render();
  };

  // ---------- Rendu ----------
  function render() {
    if ($("app").hidden) return;
    if (tab === "badge") renderBadge(); else if (tab === "dash") renderDash(); else if (tab === "hist") renderHist(); else if (tab === "plan") renderPlan(); else if (tab === "team") renderTeam(); else renderSet();
  }

  tickBadge(); setInterval(() => { if (!$("app").hidden && tab === "badge") tickBadge(); }, 1000);
  setInterval(() => { if (!$("app").hidden && tab === "dash") renderDash(); }, 30000);
  setTab(tab); $("app").hidden = true;
  boot();
})();
