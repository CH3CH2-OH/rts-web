import { actionEntry, diffFrame, matchReplayId } from './replayFormat.js';

export function replayBeginInput(room, participants, enabled, map, startedAt) {
  const people = (participants || []).map((player) => ({
    uid: Number(player.uid),
    name: player.name || '',
  }));
  return {
    roomId: room && room.id,
    roomName: (room && room.name) || '',
    startedAt,
    players: people,
    recipientUids: people.filter((player) => enabled(player.uid)).map((player) => player.uid),
    map,
  };
}

export function createReplaySession(input) {
  const recipients = new Set((input.recipientUids || []).map((uid) => Number(uid)));
  let prev = null;
  const frames = [];
  const actions = [];
  let file = null;
  let open = true;

  function snapshot() {
    return {
      v: 1,
      matchId: matchReplayId(input.roomId, input.startedAt),
      roomName: input.roomName || '',
      startedAt: Number(input.startedAt) || 0,
      players: input.players || [],
      map: input.map || { cities: [] },
      frames: frames.slice(),
      actions: actions.slice(),
    };
  }

  return {
    get recording() { return open && !file && recipients.size > 0; },
    recipientUids() { return [...recipients]; },
    sample(world, at) {
      if (!this.recording) return;
      const next = {
        t: Math.max(0, Number(at) - Number(input.startedAt)),
        day: world.day,
        cities: world.cities || [],
        marches: world.marches || [],
        battles: world.battles || [],
        resources: world.resources || [],
      };
      const frame = diffFrame(prev, next);
      frames.push(frame);
      prev = {
        ...next,
        full: true,
        cities: next.cities,
        marches: next.marches,
        battles: next.battles,
        resources: next.resources,
      };
    },
    action({ uid, text, x, y, at }) {
      if (!this.recording) return;
      actions.push(actionEntry({
        t: Math.max(0, Number(at) - Number(input.startedAt)),
        uid, text, x, y,
      }));
    },
    cut(uid) {
      const id = Number(uid);
      if (!open || file || !recipients.has(id)) return false;
      recipients.delete(id);
      return true;
    },
    finish() {
      if (file || !open || recipients.size === 0) return file && open ? file : null;
      file = snapshot();
      return file;
    },
    claim(uid) {
      if (!open || !file || !recipients.has(Number(uid))) return null;
      return file;
    },
    drop() {
      open = false;
      file = null;
    },
  };
}
