const express = require('express');
const http = require('http');
const crypto = require('crypto');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 64 * 1024 });
app.use(express.static('public'));

// STUN sempre; TURN (coturn com use-auth-secret) se configurado
app.get('/ice', (_req, res) => {
  const iceServers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  const { TURN_URL, TURN_SECRET } = process.env;
  if (TURN_URL && TURN_SECRET) {
    const username = String(Math.floor(Date.now() / 1000) + 3600);
    const credential = crypto.createHmac('sha1', TURN_SECRET).update(username).digest('base64');
    iceServers.push({ urls: TURN_URL.split(','), username, credential });
  }
  res.json({ iceServers });
});

const queue = [];          // ids em ordem de chegada (FIFO)
const reports = new Map(); // ip -> Set de ips denunciantes
const bans = new Map();    // ip -> expira em
const BLOCKED = ['idiota', 'otario', 'nude', 'pix']; // ajuste a sua lista

const normalize = t => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const blocked = t => normalize(t).split(/[^a-z0-9]+/).some(w => BLOCKED.includes(w));
const ipOf = s => (process.env.TRUST_PROXY &&
  s.handshake.headers['x-forwarded-for']?.split(',').pop().trim()) || s.handshake.address;

function allow(socket, key, max, ms) {
  const now = Date.now();
  const list = (socket.data.hits[key] || []).filter(t => now - t < ms);
  socket.data.hits[key] = list;
  if (list.length >= max) return false;
  list.push(now);
  return true;
}

const dequeue = id => { const i = queue.indexOf(id); if (i >= 0) queue.splice(i, 1); };
const same = (a, b) => a === 'any' || b === 'any' || a === b;
function compatible(a, b) {
  const recent = (x, y) => x.data.last === y.id && Date.now() - x.data.leftAt < 8000;
  return same(a.data.lang, b.data.lang) && same(a.data.region, b.data.region)
    && !recent(a, b) && !recent(b, a);
}

function match() {
  for (let i = 0; i < queue.length; i++) {
    const a = io.sockets.sockets.get(queue[i]);
    if (!a) { queue.splice(i--, 1); continue; }
    for (let j = i + 1; j < queue.length; j++) {
      const b = io.sockets.sockets.get(queue[j]);
      if (!b || !compatible(a, b)) continue;
      queue.splice(j, 1);
      queue.splice(i--, 1);
      const room = crypto.randomUUID();
      a.data.room = b.data.room = room;
      a.data.partner = b.id;
      b.data.partner = a.id;
      a.join(room); b.join(room);
      a.emit('matched', { room, initiator: true });
      b.emit('matched', { room, initiator: false });
      break;
    }
  }
}
setInterval(match, 1000);

// encerra a sala e avisa o parceiro, que volta à fila pelo cliente
function leave(socket) {
  dequeue(socket.id);
  const { room, partner } = socket.data;
  if (!room) return;
  const other = io.sockets.sockets.get(partner);
  for (const [s, peer] of [[socket, partner], [other, socket.id]]) {
    if (!s) continue;
    s.leave(room);
    Object.assign(s.data, { room: null, partner: null, last: peer, leftAt: Date.now() });
  }
  other?.emit('partner-left', { room });
}

io.on('connection', socket => {
  socket.data.hits = {};
  const ip = ipOf(socket);
  const inRoom = room => room && socket.data.room === room;

  socket.on('join', (p, ack) => {
    if (typeof ack !== 'function') return;
    if ((bans.get(ip) || 0) > Date.now()) return ack({ error: 'Acesso suspenso por denúncias.' });
    if (!p?.accepted) return ack({ error: 'Aceite os termos.' });
    if (!allow(socket, 'join', 15, 30000)) return ack({ error: 'Muitas trocas. Aguarde.' });
    leave(socket);
    socket.data.lang = ['pt', 'en', 'es'].includes(p.lang) ? p.lang : 'any';
    socket.data.region = ['br', 'latam', 'eu', 'na'].includes(p.region) ? p.region : 'any';
    queue.push(socket.id);
    ack({ ok: true });
    match();
  });

  socket.on('signal', m => {
    if (!inRoom(m?.room) || !allow(socket, 'signal', 200, 10000)) return;
    socket.to(m.room).emit('signal', { room: m.room, description: m.description, candidate: m.candidate });
  });

  socket.on('chat', (m, ack) => {
    if (typeof ack !== 'function') return;
    const text = typeof m?.text === 'string' ? m.text.trim().slice(0, 300) : '';
    if (!text || !inRoom(m.room)) return ack({ error: 'Sem parceiro.' });
    if (!allow(socket, 'chat', 5, 5000)) return ack({ error: 'Devagar! Espere alguns segundos.' });
    if (blocked(text)) return ack({ error: 'Mensagem bloqueada.' });
    socket.to(m.room).emit('chat', { room: m.room, text });
    ack({ ok: true, text });
  });

  socket.on('typing', m => {
    if (inRoom(m?.room) && allow(socket, 'typing', 20, 5000))
      socket.to(m.room).emit('typing', { room: m.room, on: !!m.on });
  });

  socket.on('report', () => {
    const other = io.sockets.sockets.get(socket.data.partner);
    if (!other) return;
    const target = ipOf(other);
    const set = reports.get(target) || new Set();
    reports.set(target, set.add(ip));
    console.log('[denuncia]', new Date().toISOString(), { target, total: set.size });
    leave(socket);
    if (set.size >= 3) {
      bans.set(target, Date.now() + 3600000);
      reports.delete(target);
      leave(other);
      other.disconnect(true);
    }
  });

  socket.on('stop', () => leave(socket));
  socket.on('disconnect', () => leave(socket));
});

server.listen(process.env.PORT || 3000, () => console.log('http://localhost:' + (process.env.PORT || 3000)));
