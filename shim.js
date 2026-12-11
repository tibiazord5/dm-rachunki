/* DM Rachunki – warstwa łącząca aplikację z Supabase (baza, logowanie, zdjęcia, AI, mikrofon, głos, powiadomienia). */
(function () {
  const SB_URL = 'https://lkisogkmxibituimydrv.supabase.co';
  const SB_KEY = 'sb_publishable_naTqJAYMIUpCa9XTHl4b-Q_DSUBbrl_';
  const VAPID = 'BNsmEZTdQ7fvWMM-OPSuRTig8lyAMglA183TEly5x-w8CZHpvhKQ15mui5w1QeksB1ob15xktRo8X4lXRYMWSQY';
  const sb = window.supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  window.__sb = sb;
  let user = null, me = null, resolveReady;
  const ready = new Promise(r => (resolveReady = r));

  /* ---------- logowanie ---------- */
  const css = `#authGate{position:fixed;inset:0;z-index:100;background:#fff;display:flex;align-items:center;justify-content:center;padding:20px;font-family:'Open Sans',system-ui,sans-serif}
  #authGate .box{width:100%;max-width:380px;text-align:center}#authGate img{height:150px;margin-bottom:10px}
  #authGate h1{font:800 24px 'Open Sans',sans-serif;margin:6px 0 4px}#authGate p{color:#333;margin:0 0 16px}
  #authGate input{width:100%;min-height:52px;border:1.5px solid #dfe2e6;border-radius:12px;padding:0 14px;font-size:17px;margin-bottom:10px;box-sizing:border-box}
  #authGate button{width:100%;min-height:54px;border-radius:12px;border:0;background:#FA5A08;color:#fff;font:700 17px 'Open Sans',sans-serif;margin-top:4px;cursor:pointer}
  #authGate .alt{background:#fff;color:#000;border:1.5px solid #dfe2e6;margin-top:10px}
  #authGate .msg{min-height:1.4em;margin-top:12px;font-weight:600;color:#c4321f}#authGate .ok{color:#18804a}`;
  function gate(html) {
    let g = document.getElementById('authGate');
    if (!g) { const st = document.createElement('style'); st.textContent = css; document.head.append(st); g = document.createElement('div'); g.id = 'authGate'; document.body.append(g); }
    g.innerHTML = `<div class="box"><img src="logo.png" alt="DM Construction">${html}</div>`;
    return g;
  }
  function showLogin(note) {
    const g = gate(`<h1>Rachunki budowy</h1><p>Zaloguj się swoim e-mailem i hasłem.</p>
      <form id="lf"><input id="le" type="email" autocomplete="email" placeholder="E-mail" required><input id="lp" type="password" autocomplete="current-password" placeholder="Hasło (min. 6 znaków)" minlength="6" required>
      <button>Zaloguj się</button></form><button class="alt" id="lsu">Pierwszy raz? Załóż konto</button><div class="msg" id="lm"></div>`);
    if (note) { const m = g.querySelector('#lm'); m.textContent = note; m.className = 'msg ok'; }
    const msg = (t, ok) => { const m = g.querySelector('#lm'); m.textContent = t; m.className = 'msg' + (ok ? ' ok' : ''); };
    g.querySelector('#lf').onsubmit = async e => {
      e.preventDefault(); msg('Loguję…', true);
      const { error } = await sb.auth.signInWithPassword({ email: g.querySelector('#le').value.trim(), password: g.querySelector('#lp').value });
      if (error) msg(/confirm/i.test(error.message) ? 'Potwierdź najpierw e-mail – kliknij link w wiadomości od Supabase.' : 'Zły e-mail lub hasło.'); else boot();
    };
    g.querySelector('#lsu').onclick = async () => {
      const em = g.querySelector('#le').value.trim(), pw = g.querySelector('#lp').value;
      if (!em || pw.length < 6) { msg('Wpisz e-mail i hasło (min. 6 znaków), potem kliknij „Załóż konto”.'); return; }
      msg('Zakładam konto…', true);
      const { data, error } = await sb.auth.signUp({ email: em, password: pw, options: { emailRedirectTo: location.origin + location.pathname } });
      if (error) { msg('Nie udało się: ' + error.message); return; }
      if (data.session) boot(); else msg('Konto założone. Sprawdź skrzynkę e-mail i kliknij link potwierdzający, potem wróć tutaj i zaloguj się.', true);
    };
  }
  async function boot() {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { showLogin(); return; }
    user = session.user;
    const { data: ok } = await sb.rpc('is_member');
    if (!ok) {
      const g = gate(`<h1>Brak dostępu</h1><p>Konto ${user.email.replace(/[<>&"]/g, '')} nie jest na liście osób z dostępem do aplikacji.</p><button id="lo">Wyloguj</button>`);
      g.querySelector('#lo').onclick = async () => { await sb.auth.signOut(); location.reload(); };
      return;
    }
    const { data: au } = await sb.from('app_users').select('email,name,is_owner').ilike('email', user.email).maybeSingle();
    me = au || { email: user.email, name: '', is_owner: false };
    document.getElementById('authGate')?.remove();
    resolveReady();
  }

  /* ---------- baza (dokumenty + na żywo) ---------- */
  const cols = {};
  function col(name) {
    if (cols[name]) return cols[name];
    const c = cols[name] = { docs: new Map(), subs: new Set(), loaded: false };
    const load = async () => {
      const all = []; let from = 0;
      for (;;) { const { data, error } = await sb.from('docs').select('id,data').eq('collection', name).range(from, from + 999);
        if (error) { c.subs.forEach(s => s.e && s.e(error)); return; } all.push(...data); if (data.length < 1000) break; from += 1000; }
      c.docs = new Map(all.map(r => [r.id, r.data])); c.loaded = true; emit(name);
    };
    load();
    sb.channel('docs-' + name).on('postgres_changes', { event: '*', schema: 'public', table: 'docs', filter: 'collection=eq.' + name }, p => {
      if (p.eventType === 'DELETE') c.docs.delete(p.old.id); else c.docs.set(p.new.id, p.new.data); emit(name);
    }).subscribe(st => { if (st === 'SUBSCRIBED' && c.loaded) load(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && c.loaded) load(); });
    return c;
  }
  const snap = name => ({ metadata: { fromCache: false }, docs: [...cols[name].docs].map(([id, d]) => ({ id, exists: true, data: () => d })) });
  let emitT = {};
  function emit(name) { const c = cols[name]; if (!c.loaded) return; clearTimeout(emitT[name]); emitT[name] = setTimeout(() => { const s = snap(name); c.subs.forEach(x => x.f(s)); }, 30); }
  const db = {
    collection: name => ({
      onSnapshot(f, e) { const c = col(name), x = { f, e }; c.subs.add(x); if (c.loaded) f(snap(name)); return () => c.subs.delete(x); },
      doc: id => ({
        async set(data) { const c = col(name); const clean = JSON.parse(JSON.stringify(data)); c.docs.set(id, clean); emit(name);
          const { error } = await sb.from('docs').upsert({ collection: name, id, data: clean }); if (error) throw error; },
        async update(patch) { const c = col(name); let cur = c.docs.get(id);
          if (!cur) { const { data } = await sb.from('docs').select('data').eq('collection', name).eq('id', id).maybeSingle(); cur = data?.data; }
          if (!cur) throw new Error('not_found'); return this.set({ ...cur, ...patch }); },
        async delete() { const c = col(name); c.docs.delete(id); emit(name); const { error } = await sb.from('docs').delete().eq('collection', name).eq('id', id); if (error) throw error; },
        async get() { const { data } = await sb.from('docs').select('data').eq('collection', name).eq('id', id).maybeSingle(); return { exists: !!data, data: () => data?.data }; }
      })
    })
  };

  /* ---------- użytkownik ---------- */
  const userApi = { id: async () => user.id, me: async () => ({ id: user.id, name: me?.name || '' }), isOwner: async () => !!me?.is_owner, canEdit: async () => true, can: async () => true, profiles: async () => ({}) };

  /* ---------- zdjęcia (Supabase Storage, prywatne) ---------- */
  const urlCache = new Map(); const pend = new Set(); let pendT = null;
  async function signBatch() {
    const ids = [...pend]; pend.clear(); if (!ids.length) return;
    const { data } = await sb.storage.from('receipts').createSignedUrls(ids, 60 * 60 * 24 * 7);
    (data || []).forEach(r => { if (r.signedUrl) urlCache.set(r.path, r.signedUrl); });
    document.querySelectorAll('img[data-asset]').forEach(fillImg);
  }
  function fillImg(img) { const id = img.getAttribute('data-asset'); const u = urlCache.get(id); if (u) { if (img.src !== u) img.src = u; } else { pend.add(id); clearTimeout(pendT); pendT = setTimeout(signBatch, 40); } }
  window.assetUrl = async id => { if (!urlCache.has(id)) { pend.add(id); await signBatch(); } return urlCache.get(id) || ''; };
  new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) { if (n.nodeType !== 1) continue; if (n.matches?.('img[data-asset]')) fillImg(n); n.querySelectorAll?.('img[data-asset]').forEach(fillImg); } })
    .observe(document.documentElement, { childList: true, subtree: true });
  const assets = {
    async upload(blob) { const ext = (blob.type || '').includes('png') ? 'png' : 'jpg'; const path = `${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}.${ext}`;
      const { error } = await sb.storage.from('receipts').upload(path, blob, { contentType: blob.type || 'image/jpeg' }); if (error) throw error; return { id: path, url: '', sizeBytes: blob.size, contentType: blob.type }; },
    async delete(id) { await sb.storage.from('receipts').remove([id]); }
  };

  /* ---------- wywołanie funkcji na serwerze (czyste nagłówki ASCII) ---------- */
  async function fn(name, body) {
    let { data: { session } } = await sb.auth.getSession();
    if (!session) throw { code: 'not_granted', message: 'Zaloguj się ponownie.' };
    if (session.expires_at && session.expires_at * 1000 < Date.now() + 60000) { const r = await sb.auth.refreshSession(); session = r.data.session || session; }
    const doFetch = () => fetch(SB_URL + '/functions/v1/' + name, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + String(session.access_token).replace(/[^\x20-\x7e]/g, ''), 'apikey': SB_KEY }, body: JSON.stringify(body || {}) });
    let res; try { res = await doFetch(); } catch (e1) { await new Promise(z => setTimeout(z, 1200)); try { res = await doFetch(); } catch (e2) { throw { code: 'network', message: 'Brak połączenia z serwerem – sprawdź internet i spróbuj jeszcze raz.' }; } }
    let j = null; try { j = await res.json(); } catch (e) {}
    if (!res.ok) throw { code: j?.error || ('http_' + res.status), message: j?.message || ('Błąd serwera ' + res.status) };
    return j;
  }
  /* ---------- AI ---------- */
  const b64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
  async function callAI(messages, opts) {
    const images = []; for (const b of (opts.images || [])) images.push({ media_type: b.type || 'image/jpeg', data: await b64(b) });
    const r = await fn('ai', { messages, images, tier: opts.modelTier || 'default' });
    return String(r?.text || '');
  }
  const sample = async (input, opts = {}) => { const messages = typeof input === 'string' ? [{ role: 'user', content: input }] : input;
    if (opts.onText) opts.onText({ text: '', delta: '' }); const text = await callAI(messages, opts); if (opts.onText) opts.onText({ text, delta: text }); return { text, truncated: false }; };
  sample.json = async (input, opts = {}) => { const { text } = await sample(input, opts); const m = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/); if (!m) throw { code: 'bad_json', message: 'AI nie zwróciło danych' }; return JSON.parse(m[0]); };
  sample.limits = async () => ({ images: true });

  /* ---------- mikrofon (rozpoznawanie mowy Androida/Chrome) ---------- */
  function makeDictation() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition; if (!SR) return null;
    let rec = null, P = () => {}, F = () => {}, S = () => {}, stopRes = null, active = false;
    return {
      onPartial: f => (P = f), onFinal: f => (F = f), onState: f => (S = f),
      start() { return new Promise((res, rej) => {
        rec = new SR(); rec.lang = 'pl-PL'; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
        rec.onstart = () => { active = true; S({ state: 'listening' }); res(); };
        rec.onresult = e => { let interim = ''; for (let i = e.resultIndex; i < e.results.length; i++) { const r = e.results[i]; if (r.isFinal) F({ text: r[0].transcript.trim() }); else interim += r[0].transcript; } P({ text: interim.trim() }); };
        rec.onerror = e => { if (!active) rej({ code: e.error === 'not-allowed' ? 'not_granted' : 'failed' }); };
        rec.onend = () => { active = false; S({ state: 'idle', reason: 'stopped' }); if (stopRes) { stopRes(); stopRes = null; } };
        try { rec.start(); } catch (err) { rej({ code: 'failed' }); }
      }); },
      stop() { return new Promise(r => { if (!rec || !active) return r(); stopRes = r; rec.stop(); }); }
    };
  }

  /* ---------- czytanie na głos ---------- */
  const tts = ('speechSynthesis' in window) ? {
    speak(text) { return new Promise(res => { try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(String(text).slice(0, 1990)); u.lang = 'pl-PL';
      const v = speechSynthesis.getVoices().find(v => (v.lang || '').toLowerCase().startsWith('pl')); if (v) u.voice = v; u.onend = () => res(); u.onerror = () => res(); speechSynthesis.speak(u); } catch (e) { res(); } }); },
    stop() { try { speechSynthesis.cancel(); } catch (e) {} }, onState() {}
  } : null;

  /* ---------- pobieranie plików ---------- */
  const downloads = { async save({ filename, data }) { const blob = data instanceof Blob ? data : new Blob([data]); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); } };

  /* ---------- powiadomienia (Web Push) ---------- */
  const u8 = s => { const p = '='.repeat((4 - s.length % 4) % 4); const b = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from([...b].map(c => c.charCodeAt(0))); };
  window.pushSubscribe = async () => { try { return await pushSubscribeInner(); } catch (e) { return { ok: false, msg: 'Nie udało się włączyć powiadomień: ' + (e?.message || e) }; } };
  const pushSubscribeInner = async () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return { ok: false, msg: (/iPhone|iPad|iPod/.test(navigator.userAgent) ? 'Na iPhonie powiadomienia działają tylko w aplikacji otwartej z ikony na ekranie początkowym (iOS 16.4+). Zainstaluj ją: tibiazord5.github.io/dm-rachunki/instaluj.html' : 'Ten telefon/przeglądarka nie obsługuje powiadomień. Użyj Chrome na Androidzie.') };
    const perm = window.__permAsk ? await window.__permAsk : (Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission); window.__permAsk = null;
    if (perm !== 'granted') return { ok: false, msg: /iPhone|iPad|iPod/.test(navigator.userAgent) ? 'iPhone nie pozwolił na powiadomienia. Wejdź w Ustawienia iPhone’a → Powiadomienia → DM Rachunki → włącz „Zezwalaj na powiadomienia”, potem tu jeszcze raz kliknij Zapisz.' : 'Nie zezwolono na powiadomienia. Włącz je w ustawieniach telefonu: Aplikacje → DM Rachunki → Powiadomienia.' };
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: u8(VAPID) });
    const sj = sub.toJSON(); const c = col('members'); let cur = c.docs.get(user.id);
    if (!cur) { const { data } = await sb.from('docs').select('data').eq('collection', 'members').eq('id', user.id).maybeSingle(); cur = data?.data || {}; }
    const subs = (cur.pushSubs || []).filter(x => x.endpoint !== sj.endpoint); subs.push(sj);
    await db.collection('members').doc(user.id).set({ ...cur, pushSubs: subs.slice(-4) });
    return { ok: true };
  };
  window.pushTest = async () => { try { const data = await fn('remind', {}); return data?.sent ? 'Wysłano próbne powiadomienie.' : (data?.note || 'Brak zapisanego telefonu – najpierw zapisz ustawienie przypomnienia.'); } catch (e) { return 'Nie udało się wysłać testu: ' + (e.message || e.code); } };
  window.signOut = async () => { await sb.auth.signOut(); location.reload(); };
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

  /* ---------- wejście dla aplikacji ---------- */
  const NS = { db, user: userApi, assets, sample, dictation: makeDictation(), tts, downloads };
  window.claude = { use: async name => { await ready; return NS[name] ?? null; } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
