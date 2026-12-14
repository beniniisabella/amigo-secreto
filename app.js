/* Amigo Secreto de Natal — front-end (JS puro, sem dependências).
   Toda a regra de negócio e segurança fica no banco (supabase/schema.sql);
   aqui só chamamos as funções RPC com o token de sessão do participante. */
(() => {
'use strict';

const CFG = window.APP_CONFIG || {};
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const app = $('#app');

let token = localStorage.getItem('as_token');   // só o token de sessão fica no aparelho
let state = null, view = 'auth', poll = null, autoShown = false, sig = '', curModal = null;

/* ---------- Ilustração (SVG) ---------- */
const ART = `<svg viewBox="0 0 320 260" role="img" aria-label="Presente com laço dourado, bolas natalinas e luzes">
<defs>
<linearGradient id="gR" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#E5303E"/><stop offset="1" stop-color="#850E18"/></linearGradient>
<linearGradient id="gG" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F4D58D"/><stop offset=".5" stop-color="#D6AC58"/><stop offset="1" stop-color="#9A7428"/></linearGradient>
<radialGradient id="bR" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#ff9a9a"/><stop offset=".45" stop-color="#C8101E"/><stop offset="1" stop-color="#5a0911"/></radialGradient>
<radialGradient id="bG" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#fff3c9"/><stop offset=".5" stop-color="#D6AC58"/><stop offset="1" stop-color="#7a5a1c"/></radialGradient>
</defs>
<path d="M-10 190 Q80 175 150 120" fill="none" stroke="#164B35" stroke-width="12" stroke-linecap="round"/>
<path d="M-10 190 Q80 175 150 120" fill="none" stroke="#2c7a56" stroke-width="30" stroke-dasharray="2 5" stroke-linecap="round" opacity=".85"/>
<path d="M330 200 Q250 185 190 125" fill="none" stroke="#164B35" stroke-width="12" stroke-linecap="round"/>
<path d="M330 200 Q250 185 190 125" fill="none" stroke="#2c7a56" stroke-width="30" stroke-dasharray="2 5" stroke-linecap="round" opacity=".85"/>
<path d="M0 34 Q80 84 160 46 T320 40" fill="none" stroke="#D6AC58" stroke-width="1.6"/>
<g fill="#FFE9A8"><circle class="twinkle" cx="22" cy="48" r="4"/><circle class="twinkle" cx="62" cy="66" r="4"/><circle class="twinkle" cx="108" cy="68" r="4"/>
<circle class="twinkle" cx="156" cy="46" r="4"/><circle class="twinkle" cx="206" cy="48" r="4"/><circle class="twinkle" cx="256" cy="62" r="4"/><circle class="twinkle" cx="300" cy="46" r="4"/></g>
<line x1="62" y1="70" x2="62" y2="96" stroke="#D6AC58"/><rect x="57" y="92" width="10" height="7" rx="2" fill="url(#gG)"/><circle cx="62" cy="122" r="25" fill="url(#bR)"/><ellipse cx="53" cy="112" rx="6" ry="4" fill="#fff" opacity=".55"/>
<line x1="256" y1="66" x2="256" y2="88" stroke="#D6AC58"/><rect x="251" y="84" width="10" height="7" rx="2" fill="url(#gG)"/><circle cx="256" cy="110" r="21" fill="url(#bG)"/><ellipse cx="249" cy="102" rx="5" ry="3.5" fill="#fff" opacity=".6"/>
<ellipse cx="160" cy="236" rx="100" ry="10" fill="#000" opacity=".3"/>
<rect x="100" y="148" width="120" height="86" rx="6" fill="url(#gR)"/><rect x="149" y="148" width="22" height="86" fill="url(#gG)"/>
<rect x="92" y="124" width="136" height="32" rx="6" fill="url(#gR)"/><rect x="149" y="124" width="22" height="32" fill="url(#gG)"/>
<ellipse cx="136" cy="112" rx="26" ry="14" transform="rotate(-24 136 112)" fill="url(#gG)"/><ellipse cx="184" cy="112" rx="26" ry="14" transform="rotate(24 184 112)" fill="url(#gG)"/>
<circle cx="160" cy="120" r="11" fill="url(#gG)"/></svg>`;

/* ---------- Utilitários ---------- */
async function rpc(fn, args = {}) {
  let r;
  try {
    r = await fetch(`${CFG.SUPABASE_URL}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: CFG.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + CFG.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(args)
    });
  } catch { throw new Error('Sem conexão. Verifique sua internet e tente novamente.'); }
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new Error((d && d.message) || 'Algo deu errado. Tente novamente.');
  if (d && d.error) throw new Error(d.error);
  return d;
}
function toast(msg, type = 'ok') {
  const t = document.createElement('div'); t.className = 'toast ' + type; t.textContent = msg;
  $('#toasts').appendChild(t); setTimeout(() => t.remove(), 4200);
}
async function run(btn, fn) {               // bloqueia o botão durante a chamada
  const old = btn.textContent; btn.disabled = true; btn.textContent = 'Aguarde…';
  try { return await fn(); } finally { btn.disabled = false; btn.textContent = old; }
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); }
  catch { const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); } catch {} t.remove(); }
}
function modal(html, opt = {}) {
  if (curModal) curModal.close();
  const root = $('#modal-root'), prev = document.activeElement;
  root.innerHTML = `<div class="overlay"><div class="dialog" role="dialog" aria-modal="true" tabindex="-1">${html}</div></div>`;
  const ov = $('.overlay', root), el = $('.dialog', root);
  const onKey = e => { if (e.key === 'Escape' && !opt.locked) m.close(); };
  const m = { el, close() {
    if (curModal !== m) return; curModal = null;
    root.innerHTML = ''; document.removeEventListener('keydown', onKey);
    if (prev && prev.focus) prev.focus(); if (opt.onClose) opt.onClose();
  } };
  curModal = m; document.addEventListener('keydown', onKey);
  if (!opt.locked) ov.addEventListener('mousedown', e => { if (e.target === ov) m.close(); });
  (el.querySelector('input,button') || el).focus();
  return m;
}
function confirmBox(title, text, ok = 'Confirmar') {
  return new Promise(res => {
    let done = false;
    const m = modal(`<h2>${esc(title)}</h2><p>${esc(text)}</p><button class="btn gold" id="y">${esc(ok)}</button><button class="link" id="n">Cancelar</button>`,
      { onClose() { if (!done) { done = true; res(false); } } });
    $('#y', m.el).onclick = () => { done = true; m.close(); res(true); };
    $('#n', m.el).onclick = () => m.close();
  });
}
const first = n => n.split(' ')[0];
const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;

/* ---------- Tela inicial: cadastro / login ---------- */
function renderAuth(mode = 'join') {
  view = 'auth'; sig = ''; stopPoll();
  const join = mode === 'join';
  app.innerHTML = `<section class="hero">
    <div class="art">${ART}</div>
    <div class="intro"><p class="kicker">Natal ${new Date().getFullYear()}</p>
      <h1>Amigo Secreto de <em>Natal</em></h1>
      <p class="sub">O Natal fica ainda mais especial quando compartilhamos momentos com quem amamos.</p></div>
    <div class="card">
      <form id="f" novalidate>
        <label for="n">Nome completo</label>
        <input id="n" autocomplete="name" maxlength="80" placeholder="Ex.: Isabella Souza">
        ${join
          ? `<label for="p">Crie um PIN secreto (4 a 6 números)</label>
             <input id="p" type="password" inputmode="numeric" autocomplete="off" maxlength="6">
             <p class="hint">Só você conhece este PIN. Ele protege o seu resultado: nem a organizadora vê quem você tirou. Não dá para recuperá-lo, então anote.</p>`
          : `<label for="p">Senha</label>
             <input id="p" type="password" autocomplete="current-password" maxlength="60">
             <p class="hint">É a senha que apareceu no seu cadastro.</p>`}
        <p class="err" id="e" role="alert"></p>
        <button class="btn gold big">${join ? 'Participar do Amigo Secreto' : 'Entrar'}</button>
      </form>
      <button class="link" id="sw">${join ? 'Já estou cadastrado' : 'Quero me cadastrar'}</button>
    </div></section>`;
  $('#sw').onclick = () => renderAuth(join ? 'login' : 'join');
  $('#f').onsubmit = async ev => {
    ev.preventDefault();
    const name = $('#n').value.trim(), p = $('#p').value.trim(), err = $('#e');
    err.textContent = '';
    if (name.length < 3 || !name.includes(' ')) { err.textContent = 'Informe seu nome completo (nome e sobrenome).'; return $('#n').focus(); }
    if (join && !/^\d{4,6}$/.test(p)) { err.textContent = 'O PIN deve ter de 4 a 6 números.'; return $('#p').focus(); }
    if (!join && !p) { err.textContent = 'Digite sua senha.'; return $('#p').focus(); }
    try {
      const d = await run($('#f button.btn'), () => join
        ? rpc('register', { p_name: name, p_pin: p })
        : rpc('login', { p_name: name, p_password: p }));
      token = d.token; localStorage.setItem('as_token', token);
      await enterHome();
      if (join) showCredentials(d.name, d.password); else toast(`Bem-vinda de volta, ${first(d.name)}!`);
    } catch (e) { err.textContent = e.message; }
  };
}
function showCredentials(name, pw) {
  const m = modal(`<h2>Cadastro confirmado!</h2><p>Que bom ter você aqui, ${esc(first(name))}.</p>
    <div class="cred"><small>Sua senha de acesso</small><code>${esc(pw)}</code></div>
    <button class="btn gold" id="cp">Copiar senha</button>
    <p class="hint">Guarde esta senha e o seu PIN: você precisa deles para entrar de novo.</p>
    <button class="btn ghost" id="ok">Entendi, ir para a sala</button>`, { locked: true });
  $('#cp', m.el).onclick = async () => { await copy(pw); toast('Senha copiada!'); };
  $('#ok', m.el).onclick = m.close;
}

/* ---------- Sala de espera / depois do sorteio ---------- */
function renderHome() {
  view = 'home';
  const s = state, me = s.me;
  const status = s.drawn ? 'Sorteio realizado!' : s.registration_open ? 'Aguardando o sorteio' : 'Cadastros encerrados, aguardando o sorteio';
  app.innerHTML = `<header class="top"><div class="brand">Amigo Secreto</div>
      <div class="top-actions"><button class="mini" id="adm">Administração</button><button class="mini" id="out">Sair</button></div></header>
    <div class="stack">
    <section class="panel"><h2>Olá, ${esc(first(me.name))}!</h2>
      <p class="pill"><i class="dot"></i>${status}</p>
      ${s.drawn
        ? `<p class="msg">Feliz Natal! Que esta data traga carinho, união e boas surpresas para você e para quem você ama.</p>
           <button class="btn gold big" id="rv">Revelar meu amigo secreto</button>
           <p class="msg" style="margin-top:16px">Faltam para o dia 22 de dezembro:</p><div id="cd"></div>`
        : `<p class="msg">Estamos esperando todos os participantes entrarem. Assim que o sorteio for realizado, você poderá descobrir quem será seu amigo secreto!</p>`}
    </section>
    <section class="panel"><h3>Participantes<span class="count">${plural(s.count, 'pessoa cadastrada', 'pessoas cadastradas')}</span></h3>
      <ul class="people">${s.participants.map(p => `<li class="person"><span class="avatar" aria-hidden="true">${esc([...p.name][0].toUpperCase())}</span>
        <span>${esc(p.name)}</span>${p.id === me.id ? '<span class="you">Você</span>' : ''}</li>`).join('')}</ul></section></div>`;
  $('#out').onclick = () => doLogout(true);
  $('#adm').onclick = openAdmin;
  if (s.drawn) { $('#rv').onclick = openReveal; tickCountdown(); }
}
function tickCountdown() {
  const el = $('#cd'); if (!el) return;
  const n = new Date(), y = n.getFullYear(), t = new Date(y, 11, 22);
  if (n >= t && n < new Date(y, 11, 23)) { el.innerHTML = '<p class="cd-today">É hoje! Feliz Natal!</p>'; return; }
  const ms = (n < t ? t : new Date(y + 1, 11, 22)) - n;
  const v = [Math.floor(ms / 864e5), Math.floor(ms / 36e5) % 24, Math.floor(ms / 6e4) % 60, Math.floor(ms / 1e3) % 60];
  el.innerHTML = `<div class="cd">${['dias', 'horas', 'min', 'seg'].map((l, i) => `<div><b>${String(v[i]).padStart(2, '0')}</b><span>${l}</span></div>`).join('')}</div>`;
}
setInterval(tickCountdown, 1000);

/* ---------- Revelação ---------- */
function openReveal() {
  const m = modal(`<h2>Seu presente chegou!</h2><p>Digite o seu PIN secreto para abrir.</p>
    <form id="pf" novalidate><label for="pin">Seu PIN</label>
    <input id="pin" type="password" inputmode="numeric" autocomplete="off" maxlength="6">
    <p class="err" id="pe" role="alert"></p><button class="btn gold">Abrir presente</button></form>
    <button class="link" id="later">Agora não</button>`);
  $('#later', m.el).onclick = m.close;
  $('#pf', m.el).onsubmit = async ev => {
    ev.preventDefault();
    const pin = $('#pin', m.el).value.trim(), pe = $('#pe', m.el);
    if (!/^\d{4,6}$/.test(pin)) { pe.textContent = 'Digite o PIN de 4 a 6 números.'; return; }
    try {
      const d = await run($('button', ev.target), () => rpc('reveal', { p_token: token, p_pin: pin }));
      showGift(m, d.name);
    } catch (e) { pe.textContent = e.message; }
  };
}
function showGift(m, name) {
  m.el.innerHTML = `<div id="wrap"><div class="gift" aria-hidden="true"><div class="glow"></div><div class="gbox"></div><div class="glid"></div></div>
    <h2 class="rv fx">Seu amigo secreto é...</h2><p class="who fx" id="who"></p>
    <p class="note fx">Agora é hora de preparar uma surpresa especial. Não conte para ninguém!</p>
    <button class="btn gold fx" id="keep">Guardar meu segredo</button></div>`;
  $('#who', m.el).textContent = name;
  $('#keep', m.el).onclick = m.close; $('#keep', m.el).focus();
  setTimeout(() => { $('#wrap', m.el).classList.add('open'); confetti(); }, 150);
}
function confetti() {
  const c = ['#C8101E', '#D6AC58', '#F4D58D', '#FBF4E8', '#2c7a56'];
  for (let i = 0; i < 36; i++) {
    const p = document.createElement('i'); p.className = 'confetti';
    p.style.cssText = `left:${Math.random() * 100}vw;background:${c[i % c.length]};animation-duration:${2.4 + Math.random() * 2}s;animation-delay:${Math.random() * .8}s;transform:rotate(${Math.random() * 360}deg)`;
    document.body.appendChild(p); setTimeout(() => p.remove(), 5500);
  }
}
function maybeAutoReveal() {
  if (state && state.drawn && !autoShown && view === 'home' && !curModal) { autoShown = true; openReveal(); }
}

/* ---------- Administração ---------- */
function openAdmin() {
  if (state && state.is_admin) return adminLoad(true);
  const m = modal(`<h2>Painel da organizadora</h2><p>Digite a senha administrativa.</p>
    <form id="af" novalidate><label for="ap">Senha administrativa</label><input id="ap" type="password" autocomplete="off">
    <p class="err" id="ae" role="alert"></p><button class="btn gold">Entrar no painel</button></form>`);
  $('#af', m.el).onsubmit = async ev => {
    ev.preventDefault();
    try {
      await run($('button', ev.target), () => rpc('admin_login', { p_token: token, p_password: $('#ap', m.el).value }));
      m.close(); await adminLoad(true);
    } catch (e) { $('#ae', m.el).textContent = e.message; }
  };
}
async function adminLoad(force) {
  try {
    const [s, list] = await Promise.all([rpc('get_state', { p_token: token }), rpc('admin_list', { p_token: token })]);
    state = s;
    const g = JSON.stringify([list, s.drawn, s.registration_open]);
    if (force || view !== 'admin' || (g !== sig && !curModal)) { sig = g; renderAdmin(list); }
  } catch (e) {
    if (/Sessão/.test(e.message)) return doLogout(false);
    if (/restrito/.test(e.message)) { state.is_admin = false; return refresh(true); }
    if (force) toast(e.message, 'err');
  }
}
function renderAdmin(list) {
  view = 'admin';
  const done = state.drawn, open = state.registration_open;
  app.innerHTML = `<header class="top"><div class="brand">Painel da organizadora</div>
      <div class="top-actions"><button class="mini" id="back">Minha área</button></div></header>
    <div class="stack"><section class="panel">
      <div class="stats"><div><b>${list.length}</b><span>participantes</span></div>
        <div><b>${done ? 'Realizado' : 'Pendente'}</b><span>sorteio</span></div>
        <div><b>${open && !done ? 'Abertos' : 'Encerrados'}</b><span>cadastros</span></div></div>
      <button class="btn gold big" id="draw" ${done || list.length < 2 ? 'disabled' : ''}>Realizar sorteio</button>
      <button class="btn ghost" id="reg" ${done ? 'disabled' : ''}>${open ? 'Encerrar cadastros' : 'Reabrir cadastros'}</button>
      <p class="hint" style="color:#f0cfc4">Por sigilo, este painel nunca mostra quem tirou quem. Você descobre o seu amigo secreto na sua área, como todo mundo.</p></section>
    <section class="panel"><h3>Participantes</h3><ul class="adm-list">${list.map(p => `
      <li class="adm-row"><div><strong>${esc(p.name)}</strong><br><span class="code">senha: ${esc(p.password)}</span></div>
      <div class="row-actions"><button class="mini" data-e="${esc(p.id)}" aria-label="Editar ${esc(p.name)}" ${done ? 'disabled' : ''}>Editar</button>
      ${p.id === state.me.id ? '' : `<button class="mini" data-d="${esc(p.id)}" aria-label="Excluir ${esc(p.name)}" ${done ? 'disabled' : ''}>Excluir</button>`}</div></li>`).join('')}</ul></section></div>`;
  const byId = id => list.find(p => p.id === id);
  $('#back').onclick = () => refresh(true);
  $('#reg').onclick = async () => {
    try { await rpc('admin_set_registration', { p_token: token, p_open: !open });
      toast(open ? 'Cadastros encerrados.' : 'Cadastros reabertos.'); adminLoad(true); } catch (e) { toast(e.message, 'err'); }
  };
  $('#draw').onclick = async () => {
    if (!await confirmBox('Realizar sorteio', 'Tem certeza de que deseja realizar o sorteio? Após a confirmação, os participantes poderão descobrir seus amigos secretos.', 'Sim, realizar sorteio')) return;
    try { await rpc('admin_draw', { p_token: token }); toast('Sorteio realizado com sucesso!'); adminLoad(true); } catch (e) { toast(e.message, 'err'); }
  };
  app.querySelectorAll('[data-e]').forEach(b => b.onclick = () => editPerson(byId(b.dataset.e)));
  app.querySelectorAll('[data-d]').forEach(b => b.onclick = async () => {
    const p = byId(b.dataset.d);
    if (!await confirmBox('Excluir participante', `Excluir ${p.name}? Esta ação não pode ser desfeita.`, 'Excluir')) return;
    try { await rpc('admin_delete', { p_token: token, p_id: p.id }); toast('Participante excluído.'); adminLoad(true); } catch (e) { toast(e.message, 'err'); }
  });
}
function editPerson(p) {
  const m = modal(`<h2>Editar nome</h2><form id="ef" novalidate><label for="en">Nome completo</label>
    <input id="en" maxlength="80" value="${esc(p.name)}"><p class="hint">A senha de acesso será atualizada conforme o primeiro nome.</p>
    <p class="err" id="ee" role="alert"></p><button class="btn gold">Salvar</button></form>`);
  $('#ef', m.el).onsubmit = async ev => {
    ev.preventDefault();
    try {
      await run($('button', ev.target), () => rpc('admin_rename', { p_token: token, p_id: p.id, p_name: $('#en', m.el).value }));
      m.close(); toast('Nome atualizado.'); adminLoad(true);
    } catch (e) { $('#ee', m.el).textContent = e.message; }
  };
}

/* ---------- Estado, atualização automática e sessão ---------- */
async function refresh(force) {
  let s;
  try { s = await rpc('get_state', { p_token: token }); }
  catch (e) { if (/Sessão/.test(e.message)) { toast('Sua sessão expirou. Entre novamente.', 'err'); doLogout(false); } return false; }
  state = s;
  const g = JSON.stringify([s.participants, s.drawn, s.registration_open]);
  if (force || view !== 'home' || g !== sig) { sig = g; renderHome(); }
  maybeAutoReveal();
  return true;
}
const tick = () => { if (!token || document.hidden) return; view === 'admin' ? adminLoad(false) : refresh(false); };
function startPoll() { stopPoll(); poll = setInterval(tick, 4000); }   // atualiza a cada 4 s, sem recarregar
function stopPoll() { clearInterval(poll); poll = null; }
document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });

async function enterHome() { await refresh(true); startPoll(); }
function doLogout(call) {
  if (call && token) rpc('logout', { p_token: token }).catch(() => {});
  token = null; state = null; autoShown = false; localStorage.removeItem('as_token');
  if (curModal) curModal.close(); renderAuth();
}
function renderOffline() {
  app.innerHTML = `<section class="hero"><div class="card"><h2>Sem conexão</h2><p>Não conseguimos falar com o servidor. Verifique sua internet.</p>
    <button class="btn gold" id="retry">Tentar de novo</button></div></section>`;
  $('#retry').onclick = init;
}

async function init() {
  if (!CFG.SUPABASE_URL || /SEU-PROJETO/.test(CFG.SUPABASE_URL)) {
    app.innerHTML = '<section class="hero"><div class="card"><h2>Falta configurar</h2><p>Preencha a URL e a anon key do Supabase em <code>js/config.js</code>.</p></div></section>';
    return;
  }
  if (!token) return renderAuth();
  if (await refresh(true)) startPoll(); else if (token) renderOffline();
}
init();
})();
