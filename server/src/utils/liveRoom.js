// غرفة اللايف في الذاكرة: حضور (presence) + صندوق رسائل الـ WebRTC signaling.
// بدون socket.io: المتصفح بيعمل poll كل ثانية. (سيرفر واحد؛ لو أكتر استخدمي Redis)
const PEER_TTL = 12_000;
const rooms = new Map();

const room = (id) => {
  const k = String(id);
  if (!rooms.has(k)) rooms.set(k, { peers: new Map(), queues: new Map(), seq: 0, closed: false, lastActivity: Date.now() });
  return rooms.get(k);
};

export function touch(id, peer) {
  const r = room(id);
  r.peers.set(String(peer.id), { ...peer, id: String(peer.id), lastSeen: Date.now() });
  r.lastActivity = Date.now();
}

export function peersOf(id, exceptId) {
  const r = room(id);
  const now = Date.now();
  const out = [];
  for (const [k, p] of r.peers) {
    if (now - p.lastSeen > PEER_TTL) { r.peers.delete(k); r.queues.delete(k); continue; }
    if (k !== String(exceptId)) out.push({ id: p.id, role: p.role, name: p.name });
  }
  return out;
}

export function activeCount(id) {
  return peersOf(id).filter((p) => p.role === 'student' || p.role === 'creator').length;
}

export function post(id, fromId, toId, kind, payload) {
  const r = room(id);
  const from = r.peers.get(String(fromId));
  if (!r.peers.has(String(toId))) return false;
  const q = r.queues.get(String(toId)) || [];
  q.push({ seq: ++r.seq, from: String(fromId), fromRole: from?.role, kind, payload });
  if (q.length > 400) q.splice(0, q.length - 400);
  r.queues.set(String(toId), q);
  r.lastActivity = Date.now();
  return true;
}

export function drain(id, userId, after = 0) {
  const r = room(id);
  const q = (r.queues.get(String(userId)) || []).filter((m) => m.seq > after);
  r.queues.set(String(userId), q);
  return q;
}

export const leave = (id, userId) => {
  const r = room(id);
  r.peers.delete(String(userId));
  r.queues.delete(String(userId));
};

export const close = (id) => { room(id).closed = true; };
export const isClosed = (id) => room(id).closed;
export const lastActivity = (id) => room(id).lastActivity;
export const dropRoom = (id) => rooms.delete(String(id));