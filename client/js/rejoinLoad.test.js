import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('对局重连确认后先进入预加载，不先露出主公选择', () => {
  const picker = fs.readFileSync(new URL('./modules/roomPicker.js', import.meta.url), 'utf8');
  const lobbyJs = fs.readFileSync(new URL('./modules/lobby.js', import.meta.url), 'utf8');
  const loadJs = fs.readFileSync(new URL('./modules/matchLoad.js', import.meta.url), 'utf8');
  const session = fs.readFileSync(new URL('./modules/session.js', import.meta.url), 'utf8');

  assert.match(loadJs, /export function holdMatchLoad/);
  assert.match(picker, /import \{[^}]*holdMatchLoad[^}]*\} from '\.\/matchLoad\.js'/);
  assert.match(
    picker,
    /if \(info\.phase === 'playing' \|\| info\.phase === 'result'\) \{\s*rejoinLoad\.pending = true;\s*holdMatchLoad\(\);\s*\}/,
  );
  assert.match(picker, /setLobbyBodyVisible\(!rejoinLoad\.pending\)/);
  assert.match(lobbyJs, /rejoinLoad\.pending \|\| isMatchLoading\(\)/);
  assert.match(session, /if \(ok\) reveal\(\)/);
});
