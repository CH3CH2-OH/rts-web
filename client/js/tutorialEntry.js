export function tutorialHallQuery(tutorialRoom) {
  if (!tutorialRoom || !tutorialRoom.roomId) return null;
  const query = new URLSearchParams();
  query.set('tutorialRoom', String(tutorialRoom.roomId));
  query.set('tutorialName', String(tutorialRoom.roomName || ''));
  query.set('tutorialCode', String(tutorialRoom.roomCode || ''));
  return query;
}

export function hallPathWithTutorial(uid, token, tutorialRoom, hallPath, offer) {
  const path = hallPath(uid, token);
  const extra = tutorialHallQuery(tutorialRoom);
  if (!extra && !offer) return path;
  const url = new URL(path, 'http://local');
  if (extra) {
    for (const [key, value] of extra) url.searchParams.set(key, value);
  } else {
    url.searchParams.set('tutorialOffer', '1');
  }
  return `${url.pathname}${url.search}`;
}
