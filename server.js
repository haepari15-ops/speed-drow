const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const TOPICS = require('./topics');

const num = (key, fallback) => Number(process.env[key]) || fallback;

// 게임 설정 (환경변수로 덮어쓸 수 있어요. 테스트할 때 시간을 줄이기 좋아요)
const CFG = {
  MIN_PLAYERS: num('MIN_PLAYERS', 2),
  MAX_PLAYERS: num('MAX_PLAYERS', 8),
  COUNTDOWN_MS: num('COUNTDOWN_SEC', 30) * 1000, // 매칭 성사 후 추가 대기
  DRAW_MS: num('DRAW_SEC', 90) * 1000, // 그리는 시간 1:30
  GRACE_MS: 3000, // 시간 종료 후 자동 제출을 기다리는 시간
  VOTE_MS: num('VOTE_SEC', 15) * 1000, // 그림 한 장당 투표 시간
  MAX_IMAGE_LEN: 1_500_000,
};

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 3e6 });

app.get('/healthz', (_req, res) => res.send('ok'));
app.use(express.static(path.join(__dirname, 'public')));

/* ---------- 방 관리 ---------- */
// phase: waiting → countdown → drawing → voting → results
const rooms = new Map();
let roomSeq = 0;

function createRoom() {
  const room = {
    id: `room-${++roomSeq}`,
    phase: 'waiting',
    players: new Map(), // socketId -> { name, submitted }
    names: new Map(), // 게임 시작 시점 참가자 스냅샷 (나간 사람 포함)
    timer: null,
    countdownEnd: 0,
    topic: null,
    drawings: new Map(), // socketId -> image dataURL
    order: [],
    idx: -1,
  };
  rooms.set(room.id, room);
  return room;
}

function setRoomTimer(room, fn, ms) {
  clearTimeout(room.timer);
  room.timer = setTimeout(fn, ms);
}

function destroyRoom(room) {
  clearTimeout(room.timer);
  rooms.delete(room.id);
}

function findOpenRoom() {
  for (const room of rooms.values()) {
    if ((room.phase === 'waiting' || room.phase === 'countdown') && room.players.size < CFG.MAX_PLAYERS) {
      return room;
    }
  }
  return null;
}

function emitRoom(room) {
  io.to(room.id).emit('room', {
    phase: room.phase,
    players: [...room.players.values()].map((p) => p.name),
    min: CFG.MIN_PLAYERS,
    max: CFG.MAX_PLAYERS,
    countdownMs: room.phase === 'countdown' ? Math.max(0, room.countdownEnd - Date.now()) : null,
  });
}

function cleanName(raw, room) {
  let name = String(raw ?? '')
    .replace(/[\u0000-\u001f<>]/g, '')
    .trim()
    .slice(0, 12);
  if (!name) name = `익명${Math.floor(Math.random() * 900 + 100)}`;
  const taken = new Set([...room.players.values()].map((p) => p.name));
  let candidate = name;
  for (let i = 2; taken.has(candidate); i++) candidate = `${name} (${i})`;
  return candidate;
}

const shuffle = (arr) => {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
};

/* ---------- 매칭 → 카운트다운 ---------- */
function startCountdown(room) {
  room.phase = 'countdown';
  room.countdownEnd = Date.now() + CFG.COUNTDOWN_MS;
  setRoomTimer(room, () => startGame(room), CFG.COUNTDOWN_MS);
}

function startGame(room) {
  if (room.players.size < CFG.MIN_PLAYERS) {
    room.phase = 'waiting';
    emitRoom(room);
    return;
  }
  room.phase = 'drawing';
  room.topic = TOPICS[Math.floor(Math.random() * TOPICS.length)];
  room.drawings = new Map();
  room.names = new Map();
  for (const [sid, p] of room.players) {
    p.submitted = false;
    room.names.set(sid, p.name);
  }
  io.to(room.id).emit('drawStart', { topic: room.topic, durationMs: CFG.DRAW_MS });

  setRoomTimer(
    room,
    () => {
      io.to(room.id).emit('drawTimeUp'); // 클라이언트가 현재 그림을 자동 제출
      setRoomTimer(room, () => beginVoting(room), CFG.GRACE_MS);
    },
    CFG.DRAW_MS
  );
}

function checkAllSubmitted(room) {
  if (room.phase !== 'drawing' || room.players.size === 0) return;
  if ([...room.players.values()].every((p) => p.submitted)) beginVoting(room);
}

/* ---------- 투표 ---------- */
function beginVoting(room) {
  if (room.phase !== 'drawing') return;
  clearTimeout(room.timer);
  room.phase = 'voting';
  room.order = shuffle(
    [...room.drawings.entries()].map(([ownerId, image]) => ({ ownerId, image, votes: new Map() }))
  );
  room.idx = -1;
  io.to(room.id).emit('voteStart', { total: room.order.length });
  nextDrawing(room);
}

function voteCounts(room) {
  const cur = room.order[room.idx];
  if (!cur) return null;
  const voters = [...room.players.keys()].filter((id) => id !== cur.ownerId);
  return { voted: voters.filter((id) => cur.votes.has(id)).length, total: voters.length };
}

function emitVoteProgress(room) {
  const c = voteCounts(room);
  if (c) io.to(room.id).emit('voteProgress', c);
}

function checkAllVoted(room) {
  if (room.phase !== 'voting') return;
  const c = voteCounts(room);
  if (c && c.voted >= c.total) {
    setRoomTimer(room, () => nextDrawing(room), c.total === 0 ? 2500 : 1200);
  }
}

function nextDrawing(room) {
  if (room.phase !== 'voting') return;
  room.idx += 1;
  if (room.idx >= room.order.length) return showResults(room);

  const cur = room.order[room.idx];
  // 작성자는 알려주지 않고, "내 그림인지" 여부만 본인에게 알려줘요
  for (const sid of room.players.keys()) {
    io.to(sid).emit('showDrawing', {
      index: room.idx,
      total: room.order.length,
      image: cur.image,
      mine: sid === cur.ownerId,
      durationMs: CFG.VOTE_MS,
      topic: room.topic,
    });
  }
  emitVoteProgress(room);
  setRoomTimer(room, () => nextDrawing(room), CFG.VOTE_MS);
  checkAllVoted(room);
}

/* ---------- 결과 ---------- */
function showResults(room) {
  room.phase = 'results';

  const entries = room.order.map((d) => {
    const vals = [...d.votes.values()];
    const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
    return {
      ownerId: d.ownerId,
      name: room.names.get(d.ownerId) || '???',
      image: d.image,
      avg: Math.round(avg * 100) / 100,
      count: vals.length,
    };
  });
  entries.sort((a, b) => b.avg - a.avg || b.count - a.count || a.name.localeCompare(b.name));
  entries.forEach((e, i) => {
    const prev = entries[i - 1];
    e.rank = prev && prev.avg === e.avg && prev.count === e.count ? prev.rank : i + 1;
  });

  // 그림을 내지 않은 참가자는 맨 아래에
  const missing = [...room.names.entries()]
    .filter(([sid]) => !room.drawings.has(sid))
    .map(([sid, name]) => ({ ownerId: sid, name, image: null, avg: null, count: 0, rank: null }));
  const board = [...entries, ...missing];

  for (const sid of room.players.keys()) {
    io.to(sid).emit('results', {
      topic: room.topic,
      board: board.map(({ ownerId, ...rest }) => ({ ...rest, mine: ownerId === sid })),
    });
  }
  // 결과 화면을 오래 켜둔 방은 정리
  setRoomTimer(room, () => destroyRoom(room), 10 * 60 * 1000);
}

/* ---------- 소켓 ---------- */
function getRoom(socket) {
  return socket.data.roomId ? rooms.get(socket.data.roomId) : null;
}

function removePlayer(socket) {
  const room = getRoom(socket);
  socket.data.roomId = null;
  if (!room) return;
  room.players.delete(socket.id);
  socket.leave(room.id);

  if (room.players.size === 0) return destroyRoom(room);

  if (room.phase === 'countdown' && room.players.size < CFG.MIN_PLAYERS) {
    clearTimeout(room.timer);
    room.phase = 'waiting';
  } else if (room.phase === 'drawing') {
    checkAllSubmitted(room);
  } else if (room.phase === 'voting') {
    emitVoteProgress(room);
    checkAllVoted(room);
  }
  emitRoom(room);
}

io.on('connection', (socket) => {
  socket.data.roomId = null;

  socket.on('join', (rawName) => {
    if (getRoom(socket)) return;
    const room = findOpenRoom() || createRoom();
    const name = cleanName(rawName, room);
    room.players.set(socket.id, { name, submitted: false });
    socket.data.roomId = room.id;
    socket.join(room.id);

    // 매칭 성사 → 30초 카운트다운 시작 (이후 들어오는 사람도 같은 방에 합류)
    if (room.phase === 'waiting' && room.players.size >= CFG.MIN_PLAYERS) startCountdown(room);
    emitRoom(room);
  });

  socket.on('leave', () => removePlayer(socket));

  socket.on('submit', (image) => {
    const room = getRoom(socket);
    const player = room?.players.get(socket.id);
    if (!room || !player || room.phase !== 'drawing' || player.submitted) return;

    const valid =
      typeof image === 'string' && image.startsWith('data:image/jpeg;base64,') && image.length <= CFG.MAX_IMAGE_LEN;
    if (valid) room.drawings.set(socket.id, image);
    player.submitted = true;
    socket.emit('submitAck', { ok: valid || image == null });
    checkAllSubmitted(room);
  });

  socket.on('vote', (score) => {
    const room = getRoom(socket);
    if (!room || room.phase !== 'voting') return;
    const cur = room.order[room.idx];
    const s = Math.round(Number(score));
    if (!cur || cur.ownerId === socket.id || cur.votes.has(socket.id) || !(s >= 1 && s <= 5)) return;

    cur.votes.set(socket.id, s);
    socket.emit('voteAck', { score: s });
    emitVoteProgress(room);
    checkAllVoted(room);
  });

  socket.on('disconnect', () => removePlayer(socket));
});

server.listen(process.env.PORT || 3000, () => {
  console.log(`Speed Drawing 서버 실행 중: http://localhost:${process.env.PORT || 3000}`);
  console.log(`주제 ${TOPICS.length}개 / 설정`, CFG);
});
