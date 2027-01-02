'use strict';
// Kompakt rejim: ekranda yalnız səhnə və aşağıda lazımi düymə qalır.
// Çat, rol, qeydlər və tarixçə toxunanda açılan pəncərəyə köçür. Yalnız görünüşdür.
const Compact = (() => {
  let enabled = local.get('compact') !== '0';
  let on = false;
  let sheet = null; // 'chat' | 'info' | null
  let dockHeight = 0;
  let seen = 0;
  let unread = 0;
  let newsKey = '';
  let tickerTimer;
  let newsTimer;
  const moved = []; // [element, əvvəlki yerini saxlayan işarə]

  const dock = $('dock');
  const panelBox = $('sheet');
  const body = document.body;

  const chatPanel = () => $('chatLog').closest('section');
  const historyPanel = () => $('history').closest('section');

  function move(node, to) {
    const mark = document.createComment('');
    node.before(mark);
    moved.push([node, mark]);
    to.append(node);
  }

  function enter() {
    on = true;
    body.classList.add('play');
    move(chatPanel(), $('sheetChat'));
    for (const node of [$('roleCard'), $('sheetNotes'), $('voteResult'), $('nextBottom'), $('specBox'), historyPanel()]) move(node, $('sheetInfo'));
    seen = state?.chat.at(-1)?.n ?? 0;
    unread = 0;
  }

  function exit() {
    on = false;
    open(null);
    body.classList.remove('play', 'menu', 'rx');
    dock.classList.remove('more');
    while (moved.length) {
      const [node, mark] = moved.pop();
      mark.replaceWith(node);
    }
    $('ticker').classList.add('hidden');
  }

  function open(name) {
    sheet = name;
    panelBox.classList.toggle('hidden', !name);
    panelBox.dataset.tab = name ?? '';
    if (name === 'chat') {
      unread = 0;
      $('ticker').classList.add('hidden');
      $('chatLog').scrollTop = $('chatLog').scrollHeight;
    }
    if (name) body.classList.remove('rx', 'menu');
    labels();
  }

  function labels() {
    if (!state) return;
    const set = (id, icon, key, badge) => {
      const b = $(id);
      b.replaceChildren(el('span', '', icon), el('small', '', t(key)));
      if (badge) b.append(el('i', 'count', String(badge)));
    };
    const role = state.me.role && !roleHidden ? roleIcon(state.me.role) : 'ℹ️';
    set('toolChat', '💬', 'cmp.chat', unread || 0);
    set('toolInfo', role, 'cmp.info');
    set('toolReact', '😀', 'cmp.react');
    set('toolMore', dock.classList.contains('more') ? '▼' : '▲', 'cmp.more');
    set('toolMenu', '☰', 'cmp.menu');
    set('toolFull', '⤢', 'cmp.exit');
    $('sheetTitle').textContent = t(sheet === 'chat' ? 'cmp.chat' : 'cmp.info');
    $('compactOn').textContent = `⛶ ${t('cmp.enter')}`;
  }

  function notes() {
    const box = $('sheetNotes');
    const nodes = [];
    const playing = state.phase !== 'lobby' && state.phase !== 'ended';
    if (playing && state.me.mission && !roleHidden) nodes.push(card(t('mis.title'), el('div', '', t(state.me.mission.k, state.me.mission.p))));
    if (state.me.notes.length) {
      nodes.push(card(t('notes.title'), ...state.me.notes.map((n) => el('div', n.bad ? 'bad' : 'good', `${n.round}. ${t(n.k, n.p)}`))));
    }
    box.replaceChildren(...nodes);
  }

  // Bağlı çatda yeni mesaj aşağıda bir neçə saniyə görünür
  function ticker() {
    const fresh = state.chat.filter((m) => m.n > seen && !m.sys);
    seen = state.chat.at(-1)?.n ?? seen;
    if (!fresh.length || sheet === 'chat') return;
    unread += fresh.filter((m) => m.from !== myName()).length;
    const m = fresh.at(-1);
    const box = $('ticker');
    box.replaceChildren(el('b', '', `${m.from}: `), el('span', '', m.text ?? t(m.k, m.p)));
    box.classList.remove('hidden');
    clearTimeout(tickerTimer);
    tickerTimer = setTimeout(() => box.classList.add('hidden'), 4000);
  }

  // Xəbər ("filankəs öldürüldü") bir müddət sonra səhnədən çəkilir
  function news() {
    const key = `${state.phase}:${state.round}:${state.news.map((n) => n.k).join()}`;
    if (key === newsKey) return;
    newsKey = key;
    $('announce').classList.remove('old');
    clearTimeout(newsTimer);
    newsTimer = setTimeout(() => $('announce').classList.add('old'), 4500);
  }

  // Oyunçular çəkilməzdən əvvəl çağırılır
  function before() {
    if (enabled && !on) enter();
    if (!enabled && on) exit();
    $('compactOn').classList.toggle('hidden', on);
  }

  function after() {
    if (!on) return;
    news();
    notes();
    ticker();
    labels();
  }

  // Səhnə üçün qalan hündürlük; dok açılanda səhnə kiçilmir
  function stageHeight() {
    if (!on) return null;
    // Yan tutulmuş telefonda düymələr sağ tərəfdədir, səhnə bütün hündürlüyü tutur
    if (side.matches) return window.innerHeight;
    if (!dock.classList.contains('more')) dockHeight = dock.offsetHeight;
    return Math.max(300, window.innerHeight - dockHeight);
  }

  const side = window.matchMedia('(orientation: landscape) and (max-height: 500px)');
  let lastHeight = 0;
  const relayout = () => {
    if (!on || !state) return;
    const height = stageHeight();
    if (height === lastHeight) return;
    lastHeight = height;
    renderPlayers();
  };
  new ResizeObserver(() => requestAnimationFrame(relayout)).observe(dock);
  window.addEventListener('resize', relayout);

  const toggle = (name) => () => open(sheet === name ? null : name);
  $('toolChat').onclick = toggle('chat');
  $('toolInfo').onclick = toggle('info');
  $('sheetClose').onclick = () => open(null);
  // Səhnəyə toxunanda açıq pəncərə bağlanır
  $('players').addEventListener('click', () => { if (sheet) open(null); });
  $('toolReact').onclick = () => { body.classList.toggle('rx'); dock.classList.remove('more'); body.classList.remove('menu'); labels(); };
  $('toolMore').onclick = () => { dock.classList.toggle('more'); body.classList.remove('rx', 'menu'); labels(); };
  $('toolMenu').onclick = () => { body.classList.toggle('menu'); body.classList.remove('rx'); };
  $('toolFull').onclick = () => { enabled = false; local.set('compact', '0'); render(); };
  $('compactOn').onclick = () => { enabled = true; local.set('compact', '1'); window.scrollTo(0, 0); render(); };
  // Reaksiya seçiləndən sonra sıra yığışır
  $('reactions').addEventListener('click', () => body.classList.remove('rx'));
  document.querySelector('header nav').addEventListener('click', () => body.classList.remove('menu'));

  return window.Compact = { before, after, stageHeight, off: () => { if (on) exit(); $('compactOn').classList.add('hidden'); } };
})();
