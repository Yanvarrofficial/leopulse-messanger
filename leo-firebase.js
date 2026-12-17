/* Leopulse ⇄ Firebase adapter.
   Gives the messenger the same small API it had on claude.ai (window.claude.use: db, user, assets, room),
   but backed by Firebase: Authentication (Google + login/password), Firestore (data, presence, files) and,
   optionally, Cloud Storage for files. Also draws the sign-in screen. */
/* Сторож запуска: если основной скрипт мессенджера не запустился (старый браузер, ошибка), вместо вечной загрузки
   показываем причину и кнопку «Обновить». Этот файл загружается раньше мессенджера, поэтому ловит и его ошибки. */
(function () {
  var errs = window.__leoErrs = [];
  addEventListener('error', function (e) { errs.push(String(e && (e.message || (e.error && e.error.message)) || 'error') + (e && e.lineno ? ' (строка ' + e.lineno + ')' : '')); });
  addEventListener('unhandledrejection', function (e) { var r = e && e.reason; errs.push('promise: ' + String(r && (r.message || r.code) || r)); });
  window.__leoWatch = function () {
    setTimeout(function () {
      if (window.__leoUp) return;
      var ios = (navigator.userAgent.match(/OS (\d+)_(\d+)/) || []).slice(1).join('.');
      var d = document.createElement('div');
      d.style.cssText = 'position:fixed;inset:0;z-index:100000;background:#111;color:#fff;font:15px/1.45 system-ui,-apple-system,sans-serif;padding:24px;display:flex;flex-direction:column;justify-content:center;gap:12px;overflow:auto';
      var h = '<b style="font-size:19px">Мессенджер не запустился в этом браузере</b>';
      h += '<div>' + (!window.__leoMain ? 'Браузер не смог прочитать код приложения — обычно это слишком старая версия.' : 'Во время запуска произошла ошибка.') + '</div>';
      if (ios) h += '<div>Версия iOS: ' + ios + (parseFloat(ios) < 15 ? ' — нужна iOS 15 или новее.' : '') + '</div>';
      h += '<div style="opacity:.75;font:12px/1.4 ui-monospace,monospace;white-space:pre-wrap;word-break:break-word;background:#222;padding:10px;border-radius:8px">' + (errs.length ? errs.slice(0, 5).join('\n') : 'ошибок не поймано') + '\n' + navigator.userAgent + '</div>';
      h += '<div>Сделайте скриншот этого экрана и отправьте разработчику.</div><button type="button" style="font:inherit;font-weight:600;padding:12px;border:0;border-radius:12px;background:#7c5cff;color:#fff">Обновить</button>';
      d.innerHTML = h; d.querySelector('button').onclick = function () { location.reload(); };
      (document.body || document.documentElement).appendChild(d);
    }, 9000);
  };
})();
(function () {
  'use strict';
  const C = window.LEO_CONFIG || {};
  window.LEO_SITE = true;
  if (C.iceServers) window.LEO_ICE = { iceServers: C.iceServers };
  if (!C.aiUrl) C.aiUrl = 'https://leo-ai.bogdik990.workers.dev';

  if (!window.firebase || !C.firebase || !C.firebase.apiKey || /ВСТАВЬТЕ/.test(C.firebase.apiKey)) {
    document.addEventListener('DOMContentLoaded', () => {
      document.body.insertAdjacentHTML('afterbegin', '<div style="position:fixed;inset:0;z-index:9999;display:grid;place-items:center;background:#111;color:#fff;font:16px system-ui;padding:24px;text-align:center"><div><h2>Leopulse не настроен</h2><p>Откройте файл <b>firebase-config.js</b> и вставьте настройки своего проекта Firebase.</p></div></div>');
    });
    return;
  }

  firebase.initializeApp(C.firebase);
  const auth = firebase.auth();
  const fs = firebase.firestore();
  try { fs.settings({ ignoreUndefinedProperties: true, merge: true }); } catch (e) {}
  // локальная копия базы в браузере: после перезагрузки страницы чаты и сообщения появляются сразу, без ожидания сети
  try { fs.enablePersistence({ synchronizeTabs: true }).catch(() => {}); } catch (e) {}
  const FP = firebase.firestore.FieldPath;
  const USE_STORAGE = !!C.useStorage && !!firebase.storage;
  const LOGIN_DOMAIN = 'users.leopulse.app';

  /* ---------- Firestore wrapper: update() merges nested objects like the claude.ai store did ---------- */
  const plain = v => v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
  function flat(obj, prefix, out) {
    for (const k of Object.keys(obj)) {
      const v = obj[k], path = prefix.concat(k);
      if (plain(v) && Object.keys(v).length) flat(v, path, out);
      else out.push(new FP(...path), v);
    }
    return out;
  }
  function wrapDoc(ref) {
    return {
      id: ref.id, path: ref.path, _ref: ref,
      get: (...a) => ref.get(...a),
      set: (d, o) => ref.set(d, o),
      delete: () => ref.delete(),
      update: d => { const a = flat(d || {}, [], []); return a.length ? ref.update(...a) : Promise.resolve(); },
      onSnapshot: (...a) => ref.onSnapshot(...a),
      collection: p => wrapQ(ref.collection(p)),
    };
  }
  function wrapQ(q) {
    return {
      _q: q,
      doc: (...a) => wrapDoc(q.doc(...a)),
      where: (...a) => wrapQ(q.where(...a)),
      orderBy: (...a) => wrapQ(q.orderBy(...a)),
      limit: (...a) => wrapQ(q.limit(...a)),
      get: (...a) => q.get(...a),
      onSnapshot: (...a) => q.onSnapshot(...a),
    };
  }
  const db = { collection: p => wrapQ(fs.collection(p)), doc: p => wrapDoc(fs.doc(p)),
    batch() { const b = fs.batch(); const o = { update(p, d) { const a = flat(d || {}, [], []); if (a.length) b.update(fs.doc(p), ...a); return o; }, set(p, d) { b.set(fs.doc(p), d); return o; }, commit: () => b.commit() }; return o; } };

  /* ---------- helpers ---------- */
  const rid = (n = 20) => { const a = crypto.getRandomValues(new Uint8Array(n)), c = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'; return Array.from(a, x => c[x % c.length]).join(''); };
  const uid = () => auth.currentUser && auth.currentUser.uid;
  const isOwner = () => { const e = (auth.currentUser && auth.currentUser.email || '').toLowerCase(); return !!e && e === String(C.ownerEmail || '').toLowerCase(); };

  /* ---------- user ---------- */
  const nameCache = {};
  const user = {
    id: async () => uid(),
    isOwner: async () => isOwner(),
    canEdit: async () => true,
    can: async () => true,
    async profiles(ids) {
      const out = {};
      await Promise.all([...new Set(ids)].filter(Boolean).map(async id => {
        if (!(id in nameCache)) { try { const x = await fs.doc('people/' + id).get(); nameCache[id] = x.exists ? String(x.data().name || '') : ''; } catch (e) { nameCache[id] = ''; } }
        out[id] = { name: nameCache[id] };
      }));
      return out;
    },
    async search(q) {
      q = String(q || '').trim().toLowerCase(); if (!q) return [];
      let s; try { s = await fs.collection('people').limit(500).get(); } catch (e) { return []; }
      return s.docs.filter(d => { const x = d.data(); return String(x.name || '').toLowerCase().includes(q) || String(x.uname || '').toLowerCase().includes(q); })
        .slice(0, 20).map(d => ({ id: d.id, name: d.data().name || '' }));
    },
  };

  /* ---------- files: Cloud Storage (if enabled) or chunks inside Firestore (works on the free plan) ---------- */
  const CHUNK = 700000; // base64 characters per document (< 1 MiB Firestore limit)
  const blobUrls = new Map(), loading = new Map();
  const b64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = no; r.readAsDataURL(blob); });
  async function loadBlob(id) {
    if (blobUrls.has(id)) return blobUrls.get(id);
    if (loading.has(id)) return loading.get(id);
    const p = (async () => {
      let url = '';
      if (USE_STORAGE) { url = await firebase.storage().ref('media/' + id).getDownloadURL(); }
      else {
        const meta = await fs.doc('media/' + id).get(); if (!meta.exists) throw new Error('missing');
        const m = meta.data(), parts = [];
        const cs = await fs.collection('media/' + id + '/c').get();
        cs.docs.sort((a, b) => Number(a.id) - Number(b.id)).forEach(d => parts.push(d.data().d || ''));
        const bin = atob(parts.join('')), u8 = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        url = URL.createObjectURL(new Blob([u8], { type: m.type || 'application/octet-stream' }));
      }
      blobUrls.set(id, url); return url;
    })();
    loading.set(id, p);
    p.catch(() => loading.delete(id));
    return p;
  }
  window.LEO_LOAD_MEDIA = id => { blobUrls.delete(id); loading.delete(id); return loadBlob(id); };
  const assets = {
    async upload(blob, o) {
      const type = (o && o.type) || blob.type || 'application/octet-stream';
      if (blob.size > (USE_STORAGE ? 32 : 15) * 1024 * 1024) throw { code: 'too_large' };
      if (!/^(image|video|audio|font)\//.test(type)) throw { code: 'unsupported_type' };
      const id = rid();
      if (USE_STORAGE) {
        await firebase.storage().ref('media/' + id).put(blob, { contentType: type, customMetadata: { by: uid() } });
      } else {
        const data = await b64(blob), n = Math.ceil(data.length / CHUNK) || 1;
        await fs.doc('media/' + id).set({ type, n, size: blob.size, by: uid(), at: Date.now() });
        for (let i = 0; i < n; i++) await fs.doc('media/' + id + '/c/' + i).set({ d: data.slice(i * CHUNK, (i + 1) * CHUNK) });
      }
      blobUrls.set(id, URL.createObjectURL(blob));
      return { id };
    },
    async delete(id) {
      if (USE_STORAGE) { await firebase.storage().ref('media/' + id).delete(); return; }
      const cs = await fs.collection('media/' + id + '/c').get();
      await Promise.all(cs.docs.map(d => d.ref.delete())); await fs.doc('media/' + id).delete();
    },
  };
  // The app points media at /_blob/<id> (claude.ai address). Swap those for real file URLs as they appear.
  const BLOB = /^\/_blob\/([A-Za-z0-9_-]{8,64})$/;
  function fixEl(el) {
    for (const attr of ['src', 'data-src']) {
      const v = el.getAttribute && el.getAttribute(attr); if (!v) continue;
      const m = BLOB.exec(v.split('#')[0]); if (!m) continue;
      el.setAttribute(attr, ''); if (attr === 'src') el.classList.add('leo-loading');
      loadBlob(m[1]).then(u => { el.setAttribute(attr, u + (attr === 'src' && el.tagName === 'VIDEO' ? '#t=0.1' : '')); el.classList.remove('leo-loading'); })
        .catch(() => { el.classList.remove('leo-loading'); el.setAttribute('alt', 'Файл недоступен'); });
    }
  }
  function scan(root) { if (root.nodeType !== 1) return; fixEl(root); root.querySelectorAll && root.querySelectorAll('[src^="/_blob/"],[data-src^="/_blob/"]').forEach(fixEl); }
  new MutationObserver(ms => { for (const m of ms) { if (m.type === 'attributes') fixEl(m.target); else m.addedNodes.forEach(scan); } })
    .observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'data-src'] });

  /* ---------- room: who is online / typing (Firestore "presence") ---------- */
  function room() {
    const me = uid(); let cur = { chat: null, typing: false }, peersCb = null, list = [];
    const ref = fs.doc('presence/' + me);
    const beat = () => ref.set({ chat: cur.chat || null, typing: !!cur.typing, updatedAt: Date.now(), last: Date.now() }).catch(() => {});
    beat(); setInterval(() => { if (!document.hidden) beat(); }, 25000);
    document.addEventListener('visibilitychange', () => { if (document.hidden) ref.set({ chat: null, typing: false, updatedAt: 0, last: Date.now() }).catch(() => {}); else beat(); });
    addEventListener('pagehide', () => { ref.set({ chat: null, typing: false, updatedAt: 0, last: Date.now() }).catch(() => {}); });
    const emitPeers = () => { if (!peersCb) return; const now = Date.now();
      peersCb({ peers: list.filter(p => now - p.updatedAt < 70000) }); };
    const W = new Map(), P = new Map(), L = new Map();
    window.leoLastSeen = id => L.get(id) || 0;
    const watch = ids => { for (const id of ids || []) { if (W.has(id) || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) continue;
      W.set(id, fs.doc('presence/' + id).onSnapshot(x => { const d = x.exists ? x.data() : null;
        if (d) { P.set(id, { by: id, peer: id, kind: 'viewer', isMe: id === me, presence: { chat: d.chat || null, typing: !!d.typing }, updatedAt: Number(d.updatedAt) || 0 }); L.set(id, Math.max(Number(d.last) || 0, Number(d.updatedAt) || 0)); } else P.delete(id);
        list = [...P.values()]; emitPeers(); }, () => {})); } };
    watch([me]);
    setInterval(emitPeers, 15000);
    return {
      presence: async o => { cur = { chat: o && o.chat || null, typing: !!(o && o.typing) }; await beat(); },
      onPeers: (cb) => { peersCb = cb; emitPeers(); },
      emit: async () => {}, on: () => {}, connected: () => true, watch,
    };
  }

  /* ---------- поиск по имени пользователя и личные контакты ---------- */
  window.leoFind = async uname => {
    const x = await fs.doc('unames/' + String(uname).toLowerCase()).get(); if (!x.exists) return null;
    const id = x.data().uid; const p = await fs.doc('people/' + id).get(); return p.exists ? { ...p.data(), id } : null;
  };
  /* логин и пароль при регистрации: без служебных имён (root, admin…) и без мусора, похожего на взлом (SQL, скрипты) */
  const BADW = /(root|admin|moderator|support|system|leopulse|leo_?ai|official|null|undefined|select|insert|update|delete|drop|union|script|eval|sudo)/;
  window.leoBadLogin = l => { l = String(l || '').toLowerCase(); if (!/^[a-z0-9_]{3,24}$/.test(l)) return 'Логин: латиница, цифры и _, от 3 до 24 символов';
    if (BADW.test(l)) return 'Такой логин занят служебным словом (root, admin, system и т. п.) — выберите другой'; if (/^_|_$|__/.test(l)) return 'Логин не может начинаться или заканчиваться на _ и содержать __ подряд'; return ''; };
  window.leoBadPass = (p, l) => { p = String(p || ''); if (p.length < 8) return 'Пароль — от 8 символов'; if (p.length > 128) return 'Слишком длинный пароль';
    if (/^(.)\1+$/.test(p) || /^(12345678|123456789|1234567890|password|qwerty123|qwertyui|11111111|00000000|iloveyou|admin123|root1234)$/i.test(p)) return 'Слишком простой пароль — придумайте сложнее';
    if (l && p.toLowerCase().includes(String(l).toLowerCase())) return 'Пароль не должен содержать логин';
    if (/(--|;\s*(drop|delete|select|insert|update)\b|'\s*or\s+'?\d|<\s*script|\$\{|\bunion\s+select\b|\x00)/i.test(p)) return 'В пароле есть недопустимое сочетание символов';
    if (/^\s|\s$/.test(p)) return 'Пароль не должен начинаться или заканчиваться пробелом'; return ''; };
  window.leoUname = {
    async claim(nu, old) {
      nu = String(nu || '').toLowerCase(); if (!/^[a-z0-9_]{3,24}$/.test(nu)) throw new Error('bad');
      const ref = fs.doc('unames/' + nu), x = await ref.get();
      if (x.exists && x.data().uid !== uid()) throw new Error('taken');
      if (!x.exists) { // два человека одновременно: второй получит отказ правил — значит, имя уже заняли
        try { await ref.set({ uid: uid(), at: Date.now() }); }
        catch (e) { const y = await ref.get().catch(() => null); if (!y || !y.exists || y.data().uid !== uid()) throw new Error('taken'); } }
      if (old && old !== nu) { try { const o = await fs.doc('unames/' + old).get(); if (o.exists && o.data().uid === uid()) await o.ref.delete(); } catch (e) {} }
    },
  };
  window.leoContacts = {
    async load() { const x = await fs.doc('contacts/' + uid()).get(); return x.exists ? (x.data().ids || []) : []; },
    async save(ids) { await fs.doc('contacts/' + uid()).set({ ids: (ids || []).slice(-500) }); },
  };

  /* ---------- sign-in ---------- */
  let ready, readyRes; ready = new Promise(r => readyRes = r);
  let roomObj = null;
  window.claude = {
    use: async name => {
      await ready;
      if (name === 'db') return db;
      if (name === 'user') return user;
      if (name === 'assets') return assets;
      if (name === 'room') return roomObj || (roomObj = room());
      return null;
    },
  };
  window.leoAuth = {
    guest: () => !!(auth.currentUser && auth.currentUser.isAnonymous),
    signedAt: () => { const u = auth.currentUser; const t = u && u.metadata && Date.parse(u.metadata.lastSignInTime || u.metadata.creationTime || ''); return t || 0; },
    label: () => { const u = auth.currentUser; if (!u) return ''; if (u.isAnonymous) return 'Гостевой аккаунт (без почты)'; const e = u.email || ''; return e.endsWith('@' + LOGIN_DOMAIN) ? 'Логин: ' + e.split('@')[0] : e; },
    token: () => auth.currentUser ? auth.currentUser.getIdToken() : Promise.reject(new Error('Нужно войти')),
    signOut: async () => { try { await fs.doc('presence/' + uid()).set({ chat: null, typing: false, updatedAt: 0 }); } catch (e) {} await auth.signOut(); },
  };

  const ERR = {
    'auth/invalid-credential': 'Неверный логин или пароль', 'auth/wrong-password': 'Неверный логин или пароль', 'auth/user-not-found': 'Такого логина нет — зарегистрируйтесь',
    'auth/invalid-login-credentials': 'Неверный логин или пароль', 'auth/email-already-in-use': 'Этот логин уже занят', 'auth/weak-password': 'Пароль слишком простой — минимум 6 символов',
    'auth/too-many-requests': 'Слишком много попыток. Подождите немного', 'auth/popup-closed-by-user': 'Окно входа закрыто', 'auth/network-request-failed': 'Нет связи с сервером',
    'auth/operation-not-allowed': 'Вход по почте выключен. Владельцу: Firebase → Authentication → Sign-in method → Email/Password → Enable',
    'auth/invalid-email': 'Неверный адрес почты', 'auth/missing-password': 'Введите пароль', 'auth/missing-email': 'Введите почту',
    'auth/user-disabled': 'Этот аккаунт отключён', 'auth/internal-error': 'Сервер входа не ответил. Попробуйте ещё раз', 'auth/unauthorized-domain': 'Этот адрес сайта не добавлен в Firebase → Authentication → Settings → Authorized domains',
  };
  const CSS = `.leo-auth{position:fixed;inset:0;z-index:300;display:flex;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;padding:20px;box-sizing:border-box;background:radial-gradient(circle at 20% 10%,#ffffff,#d9dde3 60%,#9aa1ab);color:#16181c;font-family:Inter,system-ui,sans-serif}
  @media (prefers-color-scheme:dark){.leo-auth{background:radial-gradient(circle at 20% 10%,#3a3f47,#16181c 70%);color:#f2f3f5}.leo-card{background:rgb(24 27 31/.86)!important}.leo-auth input{background:#22262c!important;color:#f2f3f5!important}.leo-tabs{background:#22262c!important}.leo-tabs button.on{background:#3a3f47!important;color:#fff!important}.leo-g{background:#22262c!important;color:#f2f3f5!important}}
  .leo-card{margin:auto;width:min(380px,100%);box-sizing:border-box;background:rgb(255 255 255/.86);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);border-radius:28px;padding:28px 22px 22px;box-shadow:0 24px 70px rgb(0 0 0/.25);text-align:center}
  .leo-logo{width:96px;height:96px;margin:0 auto 6px}.leo-card h1{font-size:26px;margin:0}.leo-card>p{margin:4px 0 18px;opacity:.7;font-size:14.5px}
  .leo-g{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;height:50px;border-radius:25px;border:0;background:#fff;color:#16181c;font-weight:600;font-size:16px;font-family:inherit;box-shadow:0 2px 10px rgb(0 0 0/.12);cursor:pointer}
  .leo-or{display:flex;align-items:center;gap:10px;margin:16px 0;opacity:.55;font-size:13px}.leo-or:before,.leo-or:after{content:"";flex:1;height:1px;background:currentColor;opacity:.4}
  .leo-tabs{display:grid;grid-template-columns:1fr 1fr;gap:4px;background:#eef0f2;padding:4px;border-radius:14px;margin-bottom:12px}.leo-tabs button{height:38px;border:0;border-radius:10px;background:none;font-weight:500;font-size:14.5px;font-family:inherit;color:inherit;cursor:pointer}.leo-tabs button.on{background:#fff;font-weight:700;box-shadow:0 2px 8px rgb(0 0 0/.1)}
  .leo-auth input{width:100%;height:48px;border:0;border-radius:14px;background:#eef0f2;color:#16181c;font-size:16px;font-family:inherit;padding:0 14px;margin:0 0 10px;box-sizing:border-box}
  .leo-go{width:100%;height:50px;border:0;border-radius:25px;background:linear-gradient(140deg,#4b525c,#2b2f36);color:#fff;font-weight:700;font-size:16px;font-family:inherit;cursor:pointer;margin-top:4px}.leo-go[disabled],.leo-g[disabled]{opacity:.6}
  .leo-err{min-height:20px;color:#e5383b;font-size:14px;margin:8px 0 0}.leo-err.ok{color:#2f9e55}.leo-guest{display:block;width:100%;margin-top:14px;height:44px;border-radius:22px;border:1.5px dashed currentColor;background:none;color:inherit;opacity:.75;font:inherit;font-weight:600;cursor:pointer}#leoGF{margin-top:12px}.leo-fg{border:0;background:none;color:inherit;opacity:.65;font:inherit;font-size:14px;margin-top:10px;cursor:pointer;text-decoration:underline}.leo-hint{font-size:12.5px;opacity:.6;margin:2px 0 10px;text-align:left}
  .leo-loading{opacity:.35}
.leo-row{display:flex;gap:8px}.leo-row input{flex:1;min-width:0}.leo-sm{width:auto!important;padding:0 14px!important;margin:0!important;white-space:nowrap}
#leoSF{display:grid;gap:8px;margin-top:10px;text-align:left}#leoSF[hidden]{display:none}#leoSS{width:100%;border-radius:12px;padding:6px;font:inherit;font-size:14px;border:1px solid rgb(0 0 0/.15);background:#fff;color:#16181c}`;
  const LOGO = `<svg class="leo-logo" viewBox="0 0 64 64"><defs><linearGradient id="tg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#9aa1ab"/><stop offset="1" stop-color="#fff"/></linearGradient><linearGradient id="lg" gradientUnits="userSpaceOnUse" x1="10" y1="8" x2="112" y2="68"><stop offset="0" stop-color="#3a3f47"/><stop offset=".55" stop-color="#7c838e"/><stop offset="1" stop-color="#c9ced6"/></linearGradient></defs><rect width="64" height="64" rx="16" fill="url(#tg)"/><g transform="translate(3 13) scale(.49)" fill="url(#lg)"><path d="M30 37 C19 38 10 33 6 23" stroke="url(#lg)" stroke-width="6.5" fill="none" stroke-linecap="round"/><path d="M38 46 L26 54 L15 54M44 49 L38 61 L28 64M82 44 L95 52 L105 51M76 46 L84 58 L94 61" stroke="url(#lg)" stroke-width="8.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/><ellipse cx="59" cy="38" rx="29" ry="13"/><circle cx="39" cy="40" r="13.5"/><circle cx="81" cy="35" r="13.5"/><path d="M85 29 C89 22 93 19 98 18 L102 31 L89 41z"/><circle cx="98" cy="26" r="11"/><ellipse cx="107" cy="30" rx="6.5" ry="5.2"/><circle cx="92.5" cy="16" r="4.6"/><circle cx="101" cy="24" r="2" fill="#fff"/><path d="M26 6 20 17h5l-3 10L33 13h-5l3-7z" fill="#fff" stroke="#3a3f47" stroke-width="1.6"/><path d="M110 8 104 19h5l-3 10L117 15h-5l3-7z" fill="#fff" stroke="#3a3f47" stroke-width="1.6"/></g></svg>`;
  const GIC = '<svg width="20" height="20" viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';

  /* ---------- проверка почты ---------- */
  let regBusy = false, vTimer = 0, vCheck = null, vVis = false, pendExtra = null;
  const TYPO = { 'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gmail.co': 'gmail.com', 'gamil.com': 'gmail.com', 'gmail.con': 'gmail.com', 'gmail.cm': 'gmail.com', 'gmaill.com': 'gmail.com', 'gnail.com': 'gmail.com',
    'mail.r': 'mail.ru', 'mail.ry': 'mail.ru', 'maill.ru': 'mail.ru', 'mail.rU': 'mail.ru', 'mial.ru': 'mail.ru', 'yandex.r': 'yandex.ru', 'yandeks.ru': 'yandex.ru', 'yndex.ru': 'yandex.ru', 'yandex.ry': 'yandex.ru', 'ya.r': 'ya.ru',
    'rambler.r': 'rambler.ru', 'icloud.co': 'icloud.com', 'iclod.com': 'icloud.com', 'outlok.com': 'outlook.com', 'hotmial.com': 'hotmail.com', 'yahooo.com': 'yahoo.com', 'bk.r': 'bk.ru', 'inbox.r': 'inbox.ru', 'list.r': 'list.ru' };
  const TEMP = /(^|\.)(mailinator|yopmail|10minutemail|guerrillamail|guerrillamailblock|sharklasers|temp-mail|tempmail|tempmailo|tempail|tmpmail|trashmail|getnada|dispostable|maildrop|mohmal|emailondeck|fakemail|throwawaymail|mintemail|mailnesia|burnermail|1secmail|minuteinbox|spamgourmet|mailcatch|moakt|dropmail|emailfake|crazymailing|tempr|mail-temp|disposablemail|10mail|20minutemail|33mail|inboxkitten|mytemp|tempinbox)\./i;
  async function dns(name, type) { const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 4000);
    try { const r = await fetch('https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent(name) + '&type=' + type, { headers: { accept: 'application/dns-json' }, signal: ctl.signal }); return r.ok ? await r.json() : null; } catch (e) { return null; } finally { clearTimeout(t); } }
  async function mailCheck(mail) {
    const dom = mail.split('@')[1] || '';
    if (TYPO[dom]) return { typo: mail.split('@')[0] + '@' + TYPO[dom] };
    if (TEMP.test(dom + '.')) return { bad: 'Одноразовые почтовые ящики не подходят. Укажите свою постоянную почту.' };
    const mx = await dns(dom, 'MX'); if (!mx) return {}; // нет связи с DNS — не мешаем, всё равно будет письмо с подтверждением
    if (mx.Status === 3) return { bad: 'Почтового домена «' + dom + '» не существует. Проверьте адрес.' };
    if ((mx.Answer || []).some(a => a.type === 15)) return {};
    const a = await dns(dom, 'A'); if (a && a.Status === 0 && !(a.Answer || []).length) return { bad: 'На домен «' + dom + '» нельзя получить почту. Проверьте адрес.' };
    return {};
  }
  const needVerify = u => !!u && !u.emailVerified && (u.providerData || []).some(p => p && p.providerId === 'password') && !/@users\.leopulse\.app$/i.test(String(u.email || ''));
  async function sendVerify(u) { try { auth.languageCode = 'ru'; } catch (e) {} const back = location.origin + location.pathname;
    try { await u.sendEmailVerification({ url: back }); } catch (e) { if (e && e.code === 'auth/unauthorized-continue-uri' || e && e.code === 'auth/invalid-continue-uri') await u.sendEmailVerification(); else throw e; }
    try { localStorage.setItem('golub:vSent', String(Date.now())); } catch (e) {} }
  function showVerify(u, fresh) {
    showAuth(); const el = document.getElementById('leoAuth'); if (!el) return; clearInterval(vTimer);
    const card = el.querySelector('.leo-card'), mail = String(u.email || '');
    card.innerHTML = `${LOGO}<h1>Подтвердите почту</h1><p>Мы отправили письмо на <b>${mail.replace(/[<>&"]/g, '')}</b>. Откройте его и нажмите на ссылку — потом вернитесь сюда.</p>
      <p class="leo-hint" style="text-align:center">Письма нет? Загляните в «Спам» и «Промоакции».</p>
      <button type="button" class="leo-go" id="leoVok">Я подтвердил(а)</button>
      <button type="button" class="leo-g" id="leoVre" style="margin-top:10px">Отправить письмо ещё раз</button>
      <button type="button" class="leo-fg" id="leoVout">Указать другую почту</button><p class="leo-err" id="leoE" role="alert"></p>`;
    const $ = s => card.querySelector(s), err = (t, ok) => { $('#leoE').textContent = t || ''; $('#leoE').classList.toggle('ok', !!ok); };
    const left = () => 60 - Math.floor((Date.now() - Number(localStorage.getItem('golub:vSent') || 0)) / 1000);
    const cd = () => { const n = left(), b = $('#leoVre'); if (!b) return; b.disabled = n > 0; b.textContent = n > 0 ? 'Отправить ещё раз через ' + n + ' с' : 'Отправить письмо ещё раз'; };
    cd(); if (fresh) err('Письмо отправлено ✉️', true);
    const check = async (manual) => { const cu = auth.currentUser; if (!cu) return; try { await cu.reload(); } catch (e) { if (manual) err(ERR[e && e.code] || 'Нет связи, попробуйте ещё раз'); return; }
      if (auth.currentUser && auth.currentUser.emailVerified) { clearInterval(vTimer); try { await auth.currentUser.getIdToken(true); } catch (e) {} err('Почта подтверждена ✓', true); enter(auth.currentUser); }
      else if (manual) err('Почта ещё не подтверждена. Нажмите на ссылку в письме и попробуйте снова.'); };
    let tick = 0; vTimer = setInterval(() => { cd(); if (++tick % 4 === 0 && !document.hidden) check(false); }, 1000);
    vCheck = check; if (!vVis) { vVis = true; document.addEventListener('visibilitychange', () => { if (!document.hidden && document.getElementById('leoVok') && vCheck) vCheck(false); }); }
    $('#leoVok').onclick = () => check(true);
    $('#leoVre').onclick = async () => { if (left() > 0) return; $('#leoVre').disabled = true; try { await sendVerify(auth.currentUser || u); err('Письмо отправлено ещё раз ✉️', true); } catch (e) { err(e && e.code === 'auth/too-many-requests' ? 'Слишком часто. Подождите пару минут.' : ERR[e && e.code] || 'Не удалось отправить: ' + (e && e.message || e)); } cd(); };
    $('#leoVout').onclick = async () => { clearInterval(vTimer); const cu = auth.currentUser; try { localStorage.removeItem('golub:pendReg'); } catch (e) {}
      if (cu && !cu.emailVerified) { try { await cu.delete(); } catch (e) { try { await auth.signOut(); } catch (x) {} } } else { try { await auth.signOut(); } catch (x) {} }
      el.remove(); showAuth(); const t = document.querySelector('#leoAuth .leo-tabs [data-t=up]'); if (t) t.click(); };
  }

  function showAuth() {
    if (document.getElementById('leoAuth')) return;
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    const el = document.createElement('div'); el.className = 'leo-auth'; el.id = 'leoAuth';
    el.innerHTML = `<div class="leo-card">${LOGO}<h1>Leopulse</h1><p>Быстрый мессенджер для своих</p>
      <button type="button" class="leo-g" id="leoG">${GIC}Войти через Google</button>
      <div class="leo-or">или по почте</div>
      <div class="leo-tabs"><button type="button" data-t="in" class="on">Вход</button><button type="button" data-t="up">Регистрация</button></div>
      <form id="leoF" autocomplete="on">
        <input id="leoName" placeholder="Ваше имя" maxlength="40" autocomplete="name" hidden>
        <input id="leoM" type="email" placeholder="Почта" maxlength="120" autocomplete="email" autocapitalize="off" spellcheck="false" inputmode="email" hidden>
        <input id="leoL" placeholder="Почта или логин" maxlength="120" autocomplete="username" autocapitalize="off" spellcheck="false" required>
        <p class="leo-hint" id="leoLh" hidden>Логин: латиница, цифры и _, от 3 до 24 символов. По нему вас найдут и упомянут через @. Входить можно по почте.</p>
        <input id="leoP" type="password" placeholder="Пароль" autocomplete="current-password" minlength="6" required>
        <input id="leoP2" type="password" placeholder="Повторите пароль" autocomplete="new-password" hidden>
        <button class="leo-go" id="leoGo">Войти</button>
      </form><button type="button" class="leo-fg" id="leoFg">Забыли пароль?</button>
      <button type="button" class="leo-guest" id="leoGu">Войти без почты</button>
      <button type="button" class="leo-guest" id="leoSch">🏫 Школа: учитель или школьное устройство</button>
      <div id="leoSF" hidden><div class="leo-tabs" id="leoST"><button type="button" data-s="dev" class="on">Школьное устройство</button><button type="button" data-s="tea">Учитель</button></div>
        <p class="leo-hint" id="leoSH">Аккаунт для школьного компьютера или планшета. Он сам получит имя SchoolAccount и номер, контакты всех устройств и учителей этой школы. Игры — только с разрешения учителя.</p>
        <div class="leo-row"><input id="leoCity" placeholder="Город, например Пермь" maxlength="60" autocomplete="address-level2"><button type="button" class="leo-go leo-sm" id="leoCityGo">Найти школы</button></div>
        <input id="leoSQ" placeholder="Фильтр: номер или название школы" maxlength="60" hidden autocomplete="off"><select id="leoSS" size="6" hidden></select>
        <p class="leo-hint" id="leoSI"></p>
        <div id="leoSDev"><input id="leoSP" type="password" placeholder="Пароль устройства" autocomplete="new-password" minlength="6"><input id="leoSP2" type="password" placeholder="Повторите пароль" autocomplete="new-password">
          <button type="button" class="leo-go" id="leoSGo">Создать аккаунт устройства</button></div>
        <button type="button" class="leo-go" id="leoSTea" hidden>Дальше — данные учителя</button></div>
      <form id="leoGF" hidden><p class="leo-hint">Гостевой аккаунт: без почты и пароля. Нельзя менять имя, создавать каналы, меняться в Лео дропе, ставить код-пароль и выходить из аккаунта — выйдете, и аккаунт пропадёт.</p>
        <input id="leoGN" placeholder="Ваше имя (потом не поменять)" maxlength="40" autocomplete="off">
        <input id="leoGL" placeholder="Логин, например leo_2026" maxlength="24" autocapitalize="off" spellcheck="false" autocomplete="off">
        <button class="leo-go" id="leoGGo">Войти как гость</button></form>
      <p class="leo-err" id="leoE" role="alert"></p></div>`;
    document.body.appendChild(el);
    let mode = 'in';
    const $ = s => el.querySelector(s), err = (t, ok) => { $('#leoE').textContent = t || ''; $('#leoE').classList.toggle('ok', !!ok); }, busy = b => { $('#leoGo').disabled = b; $('#leoG').disabled = b; $('#leoFg').disabled = b; };
    el.querySelector('.leo-tabs').addEventListener('click', e => {
      const b = e.target.closest('[data-t]'); if (!b) return; mode = b.dataset.t;
      el.querySelectorAll('.leo-tabs button').forEach(x => x.classList.toggle('on', x === b));
      const up = mode === 'up'; $('#leoName').hidden = !up; $('#leoP2').hidden = !up; $('#leoLh').hidden = !up; $('#leoM').hidden = !up; $('#leoFg').hidden = up;
      $('#leoName').required = up; $('#leoP2').required = up; $('#leoM').required = up;
      $('#leoL').placeholder = up ? 'Логин, например leo_2026' : 'Почта или логин'; $('#leoL').maxLength = up ? 24 : 120;
      $('#leoP').autocomplete = up ? 'new-password' : 'current-password'; $('#leoGo').textContent = up ? 'Создать аккаунт' : 'Войти'; err('');
    });
    $('#leoG').onclick = async () => {
      err(''); busy(true);
      const pr = new firebase.auth.GoogleAuthProvider();
      try { await auth.signInWithPopup(pr); }
      catch (e) {
        if (e && (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment')) { try { await auth.signInWithRedirect(pr); return; } catch (x) { e = x; } }
        err(ERR[e && e.code] || 'Не удалось войти: ' + (e && e.message || e)); busy(false);
      }
    };
    const MAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    $('#leoFg').onclick = async () => {
      const v = $('#leoL').value.trim();
      if (!v.includes('@')) { err('Впишите в первое поле почту, на которую регистрировались. Аккаунтам, созданным только по логину, пароль восстановить нельзя.'); $('#leoL').focus(); return; }
      if (!MAIL.test(v)) { err('Неверный адрес почты'); return; }
      busy(true); err('');
      try { try { auth.languageCode = 'ru'; } catch (x) {} await auth.sendPasswordResetEmail(v); err('Если аккаунт с этой почтой есть, мы отправили письмо со ссылкой для нового пароля. Проверьте и папку «Спам».', true); }
      catch (x) { if (x && x.code === 'auth/user-not-found') err('Если аккаунт с этой почтой есть, мы отправили письмо со ссылкой для нового пароля. Проверьте и папку «Спам».', true); else err(ERR[x && x.code] || 'Не удалось отправить письмо: ' + (x && x.message || x)); }
      busy(false);
    };
    $('#leoGu').onclick = () => { const f = $('#leoGF'); f.hidden = !f.hidden; err(''); if (!f.hidden) $('#leoGN').focus(); };

    // ---------- школа: поиск школ через воркер (данные OpenStreetMap) ----------
    let sch = null, schList = [], schMode = 'dev';
    const schApi = async b => { const r = await fetch(String(C.aiUrl).replace(/\/+$/, '') + '/school', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || ('ошибка ' + r.status)); return j; };
    const h5 = s => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36).slice(0, 5); };
    const schFill = () => { const q = $('#leoSQ').value.trim().toLowerCase(), l = schList.filter(x => !q || (x.name + ' ' + x.addr).toLowerCase().includes(q)).slice(0, 300); $('#leoSS').innerHTML = l.map(x => `<option value="${x.id}">${x.name.replace(/</g, '&lt;')}${x.addr ? ' — ' + x.addr.replace(/</g, '&lt;') : ''}</option>`).join(''); };
    $('#leoSch').onclick = () => { const f = $('#leoSF'); f.hidden = !f.hidden; err(''); if (!f.hidden) $('#leoCity').focus(); };
    $('#leoST').addEventListener('click', e => { const b = e.target.closest('[data-s]'); if (!b) return; schMode = b.dataset.s; $('#leoST').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      $('#leoSDev').hidden = schMode !== 'dev'; $('#leoSTea').hidden = schMode !== 'tea';
      $('#leoSH').textContent = schMode === 'dev' ? 'Аккаунт для школьного компьютера или планшета. Он сам получит имя SchoolAccount и номер, контакты всех устройств и учителей этой школы. Игры — только с разрешения учителя.' : 'Аккаунт учителя: видит активность школьных устройств, может блокировать их на 40 минут, запрещать писать и давать доступ к играм. Первый учитель школы регистрируется сразу, следующих подтверждает первый — по коду.'; });
    $('#leoCityGo').onclick = async () => { const city = $('#leoCity').value.trim(); if (city.length < 2) { err('Напишите город'); return; } err('Ищем школы…', true); $('#leoCityGo').disabled = true;
      try { const j = await schApi({ city }); schList = (j.schools || []).map(x => ({ ...x, city: j.city || city })); if (!schList.length) { err('Город «' + city + '» не найден или в нём нет школ на карте. Проверьте написание.'); $('#leoSS').hidden = $('#leoSQ').hidden = true; }
        else { err(''); $('#leoSI').textContent = 'Найдено школ: ' + schList.length + '. Выберите свою.'; $('#leoSS').hidden = $('#leoSQ').hidden = false; schFill(); } }
      catch (x) { err('Не удалось найти школы: ' + (x.message || x)); } $('#leoCityGo').disabled = false; };
    $('#leoCity').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('#leoCityGo').click(); } });
    $('#leoSQ').addEventListener('input', schFill);
    $('#leoSS').addEventListener('change', () => { sch = schList.find(x => x.id === $('#leoSS').value) || null; $('#leoSI').textContent = sch ? 'Школа: ' + sch.name + (sch.addr ? ' (' + sch.addr + ')' : '') : ''; });
    $('#leoSTea').onclick = () => { if (!sch) { err('Сначала найдите и выберите школу'); return; } pendExtra = { role: 'teacher', school: { id: sch.id, name: sch.name, city: sch.city } };
      $('#leoSF').hidden = true; const t = el.querySelector('.leo-tabs [data-t=up]'); if (t) t.click(); err('Регистрация учителя: ' + sch.name + '. Заполните имя, почту, логин и пароль.', true); $('#leoName').focus(); };
    $('#leoSGo').onclick = async () => { if (!sch) { err('Сначала найдите и выберите школу'); return; } const pass = $('#leoSP').value; if (pass.length < 6) { err('Пароль — минимум 6 символов'); return; } if (pass !== $('#leoSP2').value) { err('Пароли не совпадают'); return; }
      $('#leoSGo').disabled = true; err('Создаём аккаунт устройства…', true); regBusy = true;
      try { const info = await schApi({ id: sch.id }); let k = (Number(info.dev) || 0) + 1, u = null, uname = '';
        for (let t = 0; t < 8 && !u; t++) { uname = 'schoolaccount' + k + '_' + h5(sch.id); try { u = (await auth.createUserWithEmailAndPassword(uname + '@' + LOGIN_DOMAIN, pass)).user; } catch (x) { if (x && x.code === 'auth/email-already-in-use') { k++; continue; } throw x; } }
        if (!u) throw new Error('не удалось подобрать номер');
        const ref = fs.doc('schools/' + sch.id); let n = k;
        await fs.runTransaction(async tr => { const d0 = await tr.get(ref); if (!d0.exists) { n = 1; tr.set(ref, { name: sch.name.slice(0, 120), city: String(sch.city).slice(0, 60), teachers: {}, members: { [u.uid]: { n: 'SchoolAccount1', r: 'd' } }, dev: 1 }); }
          else { const d = d0.data(); n = (Number(d.dev) || 0) + 1; tr.update(ref, { dev: n, ['members.' + u.uid]: { n: 'SchoolAccount' + n, r: 'd' } }); } });
        try { await u.updateProfile({ displayName: 'SchoolAccount' + n }); } catch (x) {}
        try { localStorage.setItem('golub:pendReg', JSON.stringify({ uid: u.uid, name: 'SchoolAccount' + n, uname, role: 'device', school: { id: sch.id, name: sch.name, city: sch.city }, n })); } catch (x) {}
        regBusy = false; $('#leoSF').innerHTML = `<p class="leo-hint" style="font-size:15px"><b>Готово: SchoolAccount${n}</b><br>Логин для входа: <b>${uname}</b><br>Пароль — тот, что вы ввели. Запишите их: они понадобятся, если устройство выйдет из аккаунта.</p><button type="button" class="leo-go" id="leoSEnter">Войти</button>`;
        err(''); $('#leoSEnter').onclick = () => enter(u); }
      catch (x) { regBusy = false; $('#leoSGo').disabled = false; err('Не получилось: ' + (ERR[x && x.code] || x.message || x)); } };
    $('#leoGF').addEventListener('submit', async e => {
      e.preventDefault(); err('');
      const name = $('#leoGN').value.trim(), login = $('#leoGL').value.trim().toLowerCase().replace(/^@/, '');
      if (!name) { err('Напишите имя'); return; }
      { const bl = window.leoBadLogin(login); if (bl) { err(bl); return; } }
      busy(true); $('#leoGGo').disabled = true; regBusy = true;
      try {
        const cr = await auth.signInAnonymously(), u = cr.user;
        let taken = false; try { const x = await fs.doc('unames/' + login).get(); taken = x.exists && x.data().uid !== u.uid; } catch (x) {}
        if (taken) { try { await u.delete(); } catch (x) { try { await auth.signOut(); } catch (y) {} } regBusy = false; err('Логин @' + login + ' уже занят — выберите другой'); busy(false); $('#leoGGo').disabled = false; return; }
        try { localStorage.setItem('golub:pendReg', JSON.stringify({ uid: u.uid, name: name.slice(0, 40), uname: login })); } catch (x) {}
        regBusy = false; enter(u);
      } catch (x) { regBusy = false; err(x && x.code === 'auth/operation-not-allowed' ? 'Вход без почты выключен. Владельцу: Firebase → Authentication → Sign-in method → Anonymous → Enable' : ERR[x && x.code] || 'Ошибка: ' + (x && x.message || x)); busy(false); $('#leoGGo').disabled = false; }
    });
    $('#leoF').addEventListener('submit', async e => {
      e.preventDefault(); err('');
      const raw = $('#leoL').value.trim(), pass = $('#leoP').value;
      if (pass.length < 6) { err('Пароль — минимум 6 символов'); return; }
      if (mode === 'up') {
        const name = $('#leoName').value.trim(), mail = $('#leoM').value.trim().toLowerCase(), login = raw.toLowerCase().replace(/^@/, '');
        if (!name) { err('Напишите имя'); return; }
        if (!MAIL.test(mail)) { err('Проверьте адрес почты'); $('#leoM').focus(); return; }
        if (mail.endsWith('@' + LOGIN_DOMAIN)) { err('Укажите свою настоящую почту'); return; }
        { const bl = window.leoBadLogin(login); if (bl) { err(bl); $('#leoL').focus(); return; } }
        { const bp = window.leoBadPass(pass, login); if (bp) { err(bp); return; } }
        if (pass !== $('#leoP2').value) { err('Пароли не совпадают'); return; }
        busy(true); err('Проверяем почту…', true);
        const chk = await mailCheck(mail);
        if (chk.typo && $('#leoM').dataset.typo !== mail) { $('#leoM').dataset.typo = mail; err('Возможно, вы имели в виду ' + chk.typo + '? Исправьте или нажмите ещё раз, если всё верно.'); busy(false); return; }
        if (chk.bad) { err(chk.bad); busy(false); $('#leoM').focus(); return; }
        err(''); regBusy = true;
        try {
          try { auth.languageCode = 'ru'; } catch (x) {}
          const cr = await auth.createUserWithEmailAndPassword(mail, pass), u = cr.user;
          let taken = false; try { const x = await fs.doc('unames/' + login).get(); taken = x.exists && x.data().uid !== u.uid; } catch (x) {}
          if (taken) { try { await u.delete(); } catch (x) { try { await auth.signOut(); } catch (y) {} } regBusy = false; err('Логин @' + login + ' уже занят — выберите другой'); busy(false); $('#leoL').focus(); return; }
          try { await u.updateProfile({ displayName: name.slice(0, 40) }); } catch (x) {}
          try { localStorage.setItem('golub:pendReg', JSON.stringify({ uid: u.uid, name: name.slice(0, 40), uname: login, ...(pendExtra || {}) })); } catch (x) {}
          regBusy = false; if (!needVerify(u)) { enter(u); return; } await sendVerify(u); showVerify(u, true);
        } catch (x) { regBusy = false; err(x && x.code === 'auth/email-already-in-use' ? 'На эту почту уже есть аккаунт — откройте «Вход»' : ERR[x && x.code] || 'Ошибка: ' + (x && x.message || x)); busy(false); }
        return;
      }
      let email;
      if (raw.includes('@') && !raw.startsWith('@')) { if (!MAIL.test(raw)) { err('Неверный адрес почты'); return; } email = raw.toLowerCase(); }
      else { const login = raw.toLowerCase().replace(/^@/, ''); if (!/^[a-z0-9_]{3,24}$/.test(login)) { err('Введите почту или логин'); return; } email = login + '@' + LOGIN_DOMAIN; }
      busy(true);
      try { await auth.signInWithEmailAndPassword(email, pass); }
      catch (x) { const bad = /invalid-credential|invalid-login-credentials|wrong-password|user-not-found/.test(String(x && x.code));
        err(bad && !raw.includes('@') ? 'Неверный логин или пароль. Если регистрировались с почтой — впишите почту.' : bad ? 'Неверная почта или пароль' : ERR[x && x.code] || 'Ошибка: ' + (x && x.message || x)); busy(false); }
    });
  }

  async function ensureProfile(u) {
    const ref = fs.doc('people/' + u.uid);
    let x = null; try { x = await ref.get(); } catch (e) {}
    const cur = x && x.exists ? x.data() : {};
    const add = {};
    let pend = null; try { pend = JSON.parse(localStorage.getItem('golub:pendReg') || 'null'); } catch (e) {}
    if (pend && pend.uid !== u.uid) pend = null; if (pend) { try { localStorage.removeItem('golub:pendReg'); } catch (e) {} }
    if (pend && !window.__leoNew) window.__leoNew = { name: pend.name, uname: pend.uname, role: pend.role, school: pend.school, n: pend.n };
    if (window.__leoNew) { const nw = window.__leoNew; window.__leoNew = null;
      try { await window.leoUname.claim(nw.uname); }
      catch (e) { if (String(e && e.message) === 'taken') { try { await u.delete(); } catch (x) {} const er = new Error('taken'); er.code = 'leo/uname-taken'; er.uname = nw.uname; throw er; } }
      add.name = nw.name; add.uname = nw.uname;
      if ((nw.role === 'device' || nw.role === 'teacher') && nw.school && nw.school.id) { add.role = nw.role; add.school = { id: String(nw.school.id), name: String(nw.school.name || '').slice(0, 120), city: String(nw.school.city || '').slice(0, 60) }; if (nw.n) add.n = Number(nw.n) || 0; } }
    else if (!cur.name && u.displayName) add.name = String(u.displayName).slice(0, 40);
    if (u.isAnonymous && cur.guest !== true) add.guest = true;
    if (!x || !x.exists || Object.keys(add).length) await ref.set({ ...cur, ...add, seen: Date.now() });
    if (isOwner()) { try { await fs.doc('admin/config').set({ owner: u.uid }, { merge: true }); } catch (e) {} }
    const un = String((add.uname || cur.uname || '')).toLowerCase();
    if (un) { try { await window.leoUname.claim(un); } catch (e) {} }
  }


  /* ---------- push-уведомления ---------- */
  const PUSH_URL = () => String(C.pushUrl || (C.aiUrl ? C.aiUrl.replace(/\/+$/, '') + '/notify' : ''));
  const hstr = t => { let h = 2166136261; for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); } return 't' + (h >>> 0).toString(36); };
  const pushOK = () => !!(firebase.messaging && 'serviceWorker' in navigator && 'Notification' in window && window.isSecureContext && C.vapidKey && PUSH_URL());
  let msgInst = null; const messaging = () => msgInst || (msgInst = firebase.messaging());
  async function saveToken() {
    const reg = await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready;
    const tok = await messaging().getToken({ vapidKey: C.vapidKey, serviceWorkerRegistration: reg });
    if (!tok) throw new Error('нет токена');
    const k = hstr(tok), old = localStorage.getItem('golub:pushKey');
    const up = {}; up['fcm.' + k] = tok; if (old && old !== k) up['fcm.' + old] = firebase.firestore.FieldValue.delete();
    await fs.doc('people/' + uid()).update(up); localStorage.setItem('golub:pushKey', k); return true;
  }
  window.leoPush = {
    supported: pushOK,
    state: () => !pushOK() ? 'off' : Notification.permission === 'denied' ? 'denied' : Notification.permission === 'granted' && localStorage.getItem('golub:pushKey') ? 'on' : 'ask',
    async enable() { if (!pushOK()) throw new Error('Уведомления не настроены'); const p = await Notification.requestPermission(); if (p !== 'granted') throw new Error(p === 'denied' ? 'denied' : 'dismissed'); return saveToken(); },
    async disable() { const k = localStorage.getItem('golub:pushKey'); try { await messaging().deleteToken(); } catch (e) {}
      if (k) { const up = {}; up['fcm.' + k] = firebase.firestore.FieldValue.delete(); try { await fs.doc('people/' + uid()).update(up); } catch (e) {} } localStorage.removeItem('golub:pushKey'); },
    async setMuted(list) { try { await fs.doc('people/' + uid()).update({ mute: (list || []).slice(-300) }); } catch (e) {} },
    async diag() { // пошаговая проверка для экрана «Проверить уведомления»
      const r = { secure: !!window.isSecureContext, sw: 'serviceWorker' in navigator, notif: 'Notification' in window, fcm: !!firebase.messaging, vapid: !!C.vapidKey, url: !!PUSH_URL(),
        perm: 'Notification' in window ? Notification.permission : 'none', key: !!localStorage.getItem('golub:pushKey'), reg: false, active: false, token: '', tokenErr: '', saved: false,
        standalone: matchMedia('(display-mode: standalone)').matches || document.referrer.startsWith('android-app://'), ua: navigator.userAgent };
      try { const cu = auth.currentUser, tr = await cu.getIdTokenResult(); r.acct = { email: cu.email || '', prov: (tr.claims.firebase || {}).sign_in_provider || '', verified: !!cu.emailVerified, claim: !!tr.claims.email_verified, legacy: legacy(cu) };
        if (r.acct.prov === 'password' && !r.acct.legacy && r.acct.verified && !r.acct.claim) { await cu.getIdToken(true); r.acct.claim = true; r.acct.refreshed = true; } } catch (e) {}
      try { const ps = await fs.doc('admin/pushstat').get({ source: 'server' }); r.cron = ps.exists ? ps.data() : null; } catch (e) { r.cron = undefined; }
      try { await fs.doc('people/' + uid()).update({ seen: Date.now() }); r.db = true; } catch (e) { r.db = false; r.dbErr = String(e && (e.code || e.message) || e); }
      try { const g = await navigator.serviceWorker.getRegistration(); r.reg = !!g; r.active = !!(g && g.active); r.scope = g ? g.scope : ''; } catch (e) {}
      if (r.perm === 'granted' && pushOK()) { try { await saveToken(); r.saved = true; r.token = 'ok'; } catch (e) { r.tokenErr = String(e && (e.code || e.message) || e).slice(0, 200); } }
      return r; },
    async test() { if (!PUSH_URL() || !auth.currentUser) throw new Error('нет адреса воркера'); const t = await auth.currentUser.getIdToken();
      const lim = (p, ms) => { const c = new AbortController(); return Promise.race([p(c.signal), new Promise((_, x) => setTimeout(() => { c.abort(); x(new Error('timeout')); }, ms))]); };
      let res;
      try { res = await lim(sg => fetch(PUSH_URL(), { signal: sg, method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t }, body: JSON.stringify({ test: true }) }), 10000); }
      catch (e) { // сеть или CORS: проверяем, доходит ли запрос до воркера вообще
        const [reach, ai] = await Promise.all([
          lim(sg => fetch(PUSH_URL().replace(/\/notify$/, '/ping'), { mode: 'no-cors', cache: 'no-store', signal: sg }), 5000).then(() => true, () => false),
          lim(sg => fetch(String(C.aiUrl).replace(/\/+$/, '') + '/turn', { method: 'POST', headers: { Authorization: 'Bearer ' + t }, signal: sg }), 5000).then(r => r.status, () => 0)]);
        return { ok: false, step: 'net', reach, ai, url: PUSH_URL(), origin: location.origin, error: String(e && e.message || e) }; }
      let j = {}; try { j = await Promise.race([res.json(), new Promise((_, x) => setTimeout(() => x(new Error('timeout')), 8000))]); } catch (e) {} if (!res.ok && !('ok' in j)) return { ok: false, step: 'worker', error: j.error || ('воркер ответил ' + res.status) }; return j; },
    async notify(o) { if (!PUSH_URL() || !auth.currentUser) return; try { const t = await auth.currentUser.getIdToken();
      await fetch(PUSH_URL(), { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t }, body: JSON.stringify(o), keepalive: true }); } catch (e) {} },
  };
  function pushStart() {
    if (!pushOK()) return;
    if (Notification.permission === 'granted' && localStorage.getItem('golub:pushKey')) saveToken().catch(() => {});
    try { messaging().onMessage(p => window.dispatchEvent(new CustomEvent('leo-push', { detail: (p && p.data) || {} }))); } catch (e) {}
    navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.leoOpenChat) window.dispatchEvent(new CustomEvent('leo-open-chat', { detail: e.data.leoOpenChat })); });
  }

  let started = false;
  const whenBody = f => { if (document.body) f(); else document.addEventListener('DOMContentLoaded', f); };
  auth.onAuthStateChanged(async u => {
    if (!u) { if (started) location.reload(); else whenBody(showAuth); return; }
    if (regBusy) return; // регистрация сама решит, что показать
    if (needVerify(u)) { whenBody(() => showVerify(u, false)); return; }
    enter(u);
  });
  let entering = false;
  const legacy = u => /@users\.leopulse\.app$/i.test(String(u && u.email || ''));
  const isPass = u => !!u && (u.providerData || []).some(p => p && p.providerId === 'password');
  async function enter(u) {
    if (entering || started) return; entering = true;
    // правила базы смотрят на «почта подтверждена» в токене: сверяем и при надобности обновляем токен
    if (isPass(u) && !legacy(u)) {
      try { await u.reload(); } catch (e) {} const cu = auth.currentUser || u;
      if (!cu.emailVerified) { entering = false; whenBody(() => showVerify(cu, false)); return; }
      try { const tr = await cu.getIdTokenResult(); if (!tr.claims.email_verified) await cu.getIdToken(true); } catch (e) {}
    }
    try { await ensureProfile(u); } catch (e) {
      if (e && e.code === 'leo/uname-taken') { const p = document.getElementById('leoE'); if (p) { p.textContent = 'Логин @' + e.uname + ' уже занят — выберите другой'; p.classList.remove('ok'); } ['leoGo', 'leoG', 'leoFg'].forEach(i => { const b = document.getElementById(i); if (b) b.disabled = false; }); entering = false; return; }
      console.warn('profile', e); }
    const a = document.getElementById('leoAuth'); if (a) a.remove();
    entering = false;
    if (!started) { started = true; readyRes(); try { pushStart(); } catch (e) {} try { window.__leoWatch && window.__leoWatch(); } catch (e) {} }
  }
  auth.getRedirectResult().catch(e => { const p = document.getElementById('leoE'); if (p) p.textContent = ERR[e && e.code] || ''; });
})();
