(() => {
  const socket = io();
  const $ = (sel) => document.querySelector(sel);
  const SCREENS = ['lobby', 'wait', 'draw', 'vote', 'result'];
  const state = { screen: 'lobby', submitted: false, voted: false, name: '' };

  function show(name) {
    SCREENS.forEach((n) => $('#screen-' + n).classList.toggle('active', n === name));
    state.screen = name;
    window.scrollTo(0, 0);
  }

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
  }

  /* ---------- 타이머 ---------- */
  const timers = {};
  function stopTimer(key) {
    clearInterval(timers[key]);
    delete timers[key];
  }
  function runTimer(key, ms, onTick, onDone) {
    stopTimer(key);
    const end = Date.now() + ms;
    const tick = () => {
      const left = Math.max(0, end - Date.now());
      onTick(left, ms);
      if (left <= 0) {
        stopTimer(key);
        if (onDone) onDone();
      }
    };
    tick();
    timers[key] = setInterval(tick, 200);
  }
  function setBar(barEl, fillEl, left, total) {
    fillEl.style.width = (total ? (left / total) * 100 : 0) + '%';
    barEl.classList.toggle('hot', left <= 10000);
  }
  const mmss = (ms) => {
    const s = Math.ceil(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };

  /* ---------- 로비 ---------- */
  const nickInput = $('#nickname');
  try { nickInput.value = localStorage.getItem('sd-nick') || ''; } catch (_) {}

  $('#btn-join').addEventListener('click', () => {
    if (!socket.connected) return toast('서버에 연결하는 중이에요. 잠시 후 다시 눌러 주세요.');
    state.name = nickInput.value.trim();
    try { localStorage.setItem('sd-nick', state.name); } catch (_) {}
    socket.emit('join', state.name);
  });
  nickInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#btn-join').click(); });

  $('#btn-leave').addEventListener('click', () => {
    socket.emit('leave');
    stopTimer('wait');
    show('lobby');
  });

  /* ---------- 대기실 ---------- */
  socket.on('room', (r) => {
    if (r.phase !== 'waiting' && r.phase !== 'countdown') return;
    if (state.screen !== 'lobby' && state.screen !== 'wait') return;
    show('wait');

    const list = $('#wait-players');
    list.replaceChildren();
    r.players.forEach((name) => {
      const li = document.createElement('li');
      li.textContent = name;
      list.appendChild(li);
    });
    // 내 닉네임(중복 시 번호가 붙어요)은 서버 이름과 정확히 같을 때만 강조
    [...list.children].forEach((li) => { if (li.textContent === state.name) li.classList.add('me'); });

    const count = $('#wait-count');
    if (r.phase === 'countdown') {
      $('#wait-title').textContent = '매칭 성공! 곧 시작해요';
      $('#wait-sub').textContent = `${r.players.length}/${r.max}명 참가 중. 시작 전까지 더 들어올 수 있어요.`;
      runTimer('wait', r.countdownMs, (left) => { count.textContent = Math.ceil(left / 1000); });
    } else {
      stopTimer('wait');
      count.textContent = '…';
      $('#wait-title').textContent = '상대를 찾는 중…';
      $('#wait-sub').textContent = `${r.min}명 이상 모이면 30초 뒤에 시작해요. (${r.players.length}/${r.max}명)`;
    }
  });

  /* ---------- 그림판 ---------- */
  const W = 800, H = 600;
  const cv = $('#canvas');
  const ctx = cv.getContext('2d');
  cv.width = W;
  cv.height = H;

  const COLORS = ['#101828', '#ff2e7e', '#ff8a00', '#ffd400', '#2bb673', '#29b6f6', '#5b4bff', '#8b5a2b', '#9aa3b2', '#ffffff'];
  const pen = { color: COLORS[0], size: 7, eraser: false };
  let strokes = [];
  let current = null;

  function drawStroke(s) {
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    ctx.lineWidth = s.size;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const p = s.pts;
    if (p.length === 1) {
      ctx.beginPath();
      ctx.arc(p[0][0], p[0][1], s.size / 2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.beginPath();
    ctx.moveTo(p[0][0], p[0][1]);
    for (let i = 1; i < p.length; i++) ctx.lineTo(p[i][0], p[i][1]);
    ctx.stroke();
  }
  function redraw() {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, H);
    strokes.forEach(drawStroke);
  }
  function point(e) {
    const r = cv.getBoundingClientRect();
    return [((e.clientX - r.left) * W) / r.width, ((e.clientY - r.top) * H) / r.height];
  }

  cv.addEventListener('pointerdown', (e) => {
    if (state.submitted || state.screen !== 'draw') return;
    e.preventDefault();
    cv.setPointerCapture(e.pointerId);
    current = {
      color: pen.eraser ? '#fff' : pen.color,
      size: pen.eraser ? pen.size * 2.2 : pen.size,
      pts: [point(e)],
    };
    strokes.push(current);
    drawStroke(current);
  });
  cv.addEventListener('pointermove', (e) => {
    if (!current) return;
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of events.length ? events : [e]) {
      const pt = point(ev);
      const last = current.pts[current.pts.length - 1];
      current.pts.push(pt);
      ctx.strokeStyle = current.color;
      ctx.lineWidth = current.size;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(last[0], last[1]);
      ctx.lineTo(pt[0], pt[1]);
      ctx.stroke();
    }
  });
  const endStroke = () => { current = null; };
  cv.addEventListener('pointerup', endStroke);
  cv.addEventListener('pointercancel', endStroke);

  // 도구 UI
  const colorBox = $('#colors');
  COLORS.forEach((c, i) => {
    const b = document.createElement('button');
    b.className = 'tool swatch' + (i === 0 ? ' active' : '');
    b.style.setProperty('--c', c);
    b.setAttribute('aria-label', '색 ' + c);
    b.addEventListener('click', () => {
      pen.color = c;
      pen.eraser = false;
      $('#btn-eraser').classList.remove('active');
      colorBox.querySelectorAll('.swatch').forEach((x) => x.classList.toggle('active', x === b));
    });
    colorBox.appendChild(b);
  });
  $('#sizes').addEventListener('click', (e) => {
    const b = e.target.closest('.size');
    if (!b) return;
    pen.size = Number(b.dataset.size);
    $('#sizes').querySelectorAll('.size').forEach((x) => x.classList.toggle('active', x === b));
  });
  $('#btn-eraser').addEventListener('click', (e) => {
    pen.eraser = !pen.eraser;
    e.currentTarget.classList.toggle('active', pen.eraser);
  });
  $('#btn-undo').addEventListener('click', () => { if (!state.submitted) { strokes.pop(); redraw(); } });
  $('#btn-clear').addEventListener('click', () => { if (!state.submitted && strokes.length) { strokes = []; redraw(); } });

  function setDrawLocked(locked) {
    $('#screen-draw').classList.toggle('locked', locked);
    document.querySelectorAll('#toolbar button').forEach((b) => { b.disabled = locked; });
    $('#btn-submit').disabled = locked;
  }

  function submitDrawing() {
    if (state.submitted) return;
    state.submitted = true;
    current = null;
    const image = strokes.length ? cv.toDataURL('image/jpeg', 0.82) : null;
    socket.emit('submit', image);
    setDrawLocked(true);
    $('#draw-status').textContent = image ? '제출했어요! 다른 사람을 기다리는 중…' : '빈 그림은 제출되지 않아요. 다른 사람을 기다리는 중…';
  }
  $('#btn-submit').addEventListener('click', submitDrawing);

  socket.on('drawStart', ({ topic, durationMs }) => {
    state.submitted = false;
    strokes = [];
    current = null;
    pen.eraser = false;
    $('#btn-eraser').classList.remove('active');
    redraw();
    setDrawLocked(false);
    $('#draw-status').textContent = '';
    $('#topic').textContent = topic;
    stopTimer('wait');
    show('draw');
    runTimer('draw', durationMs, (left, total) => {
      $('#draw-time').textContent = mmss(left);
      setBar($('#screen-draw .bar'), $('#draw-bar'), left, total);
    });
  });
  socket.on('drawTimeUp', () => {
    stopTimer('draw');
    $('#draw-time').textContent = '0:00';
    submitDrawing();
  });

  /* ---------- 투표 ---------- */
  const starButtons = [...document.querySelectorAll('#stars button')];

  socket.on('voteStart', () => {
    stopTimer('draw');
    // 서버가 먼저 투표를 시작한 경우(전원 제출)에도 그림은 이미 서버에 있어요
    state.submitted = true;
  });

  socket.on('showDrawing', ({ index, total, image, mine, durationMs, topic }) => {
    state.voted = false;
    show('vote');
    $('#vote-index').textContent = `${index + 1} / ${total}`;
    $('#vote-topic').textContent = topic;
    $('#vote-img').src = image;
    $('#vote-mine').hidden = !mine;
    starButtons.forEach((b) => {
      b.disabled = mine;
      b.classList.remove('picked');
    });
    $('#vote-status').textContent = mine ? '' : '점수를 골라 주세요. 누가 그렸는지는 마지막에 공개돼요.';
    runTimer('vote', durationMs, (left, tot) => setBar($('#screen-vote .bar'), $('#vote-bar'), left, tot));
  });

  starButtons.forEach((b) => {
    b.addEventListener('click', () => {
      if (state.voted) return;
      socket.emit('vote', Number(b.dataset.score));
    });
  });
  socket.on('voteAck', ({ score }) => {
    state.voted = true;
    starButtons.forEach((b) => {
      b.disabled = true;
      b.classList.toggle('picked', Number(b.dataset.score) === score);
    });
  });
  socket.on('voteProgress', ({ voted, total }) => {
    if (state.screen !== 'vote') return;
    const mine = !$('#vote-mine').hidden;
    const base = mine ? '다른 사람들이 투표하는 중이에요.' : state.voted ? '투표 완료!' : '점수를 골라 주세요.';
    $('#vote-status').textContent = `${base} (${voted}/${total}명 투표)`;
  });

  /* ---------- 결과 ---------- */
  const MEDAL = { 1: '🥇', 2: '🥈', 3: '🥉' };

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  socket.on('results', ({ topic, board }) => {
    stopTimer('vote');
    $('#result-topic').textContent = topic;
    const list = $('#board');
    list.replaceChildren();

    if (!board.some((b) => b.image)) {
      list.appendChild(el('li', 'banner', '제출된 그림이 없어서 순위를 만들지 못했어요.'));
    }
    board.forEach((b) => {
      const li = el('li', 'row' + (b.rank === 1 ? ' first' : '') + (b.mine ? ' mine' : ''));
      li.appendChild(el('div', 'rank', b.rank ? MEDAL[b.rank] || b.rank : '–'));

      if (b.image) {
        const img = el('img', 'thumb');
        img.src = b.image;
        img.alt = `${b.name}의 그림`;
        img.addEventListener('click', () => openLightbox(b.image));
        li.appendChild(img);
      } else {
        li.appendChild(el('div', 'thumb empty', '미제출'));
      }

      const who = el('div', 'who');
      who.appendChild(el('b', null, b.name + (b.mine ? ' (나)' : '')));
      who.appendChild(el('small', null, b.image ? `${b.count}명이 투표` : '그림을 내지 않았어요'));
      li.appendChild(who);

      const score = el('div', 'score', b.image && b.count ? b.avg.toFixed(2) : '–');
      if (b.image) score.appendChild(el('small', null, '평균 점수'));
      li.appendChild(score);
      list.appendChild(li);
    });
    show('result');
  });

  $('#btn-again').addEventListener('click', () => {
    socket.emit('leave');
    show('lobby');
    socket.emit('join', state.name);
  });

  function openLightbox(src) {
    const box = $('#lightbox');
    box.querySelector('img').src = src;
    box.hidden = false;
  }
  $('#lightbox').addEventListener('click', () => { $('#lightbox').hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#lightbox').hidden = true; });

  /* ---------- 연결 상태 ---------- */
  socket.on('disconnect', () => {
    ['wait', 'draw', 'vote'].forEach(stopTimer);
    if (state.screen !== 'lobby') {
      toast('연결이 끊어졌어요. 처음 화면으로 돌아갑니다.');
      show('lobby');
    }
  });
})();
