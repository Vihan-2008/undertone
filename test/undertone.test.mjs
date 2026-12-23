import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { STYLES } from '../src/renderer/shared/visualizers.js';
import { THEMES } from '../src/renderer/shared/palette.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);

test('the tray, the settings page and the drawings offer the same styles', () => {
  const ids = STYLES.map((s) => s.id);
  const main = read('src/main/main.js').match(/const STYLES = (\[.*\]);/)[1];
  assert.deepEqual([...main.matchAll(/\['(\w+)', '(.+?)'\]/g)].map((m) => [m[1], m[2]]), STYLES.map((s) => [s.id, s.name]));
  assert.deepEqual([...read('src/renderer/settings/index.html').matchAll(/name="visualizer.style" value="(\w+)"/g)].map((m) => m[1]), ids);
});

test('every colour set is offered everywhere, with the colours it shows', () => {
  const main = read('src/main/main.js').match(/const THEMES = (\[.*\]);/)[1];
  const html = read('src/renderer/settings/index.html');
  const order = read('src/renderer/fullscreen/fullscreen.js').match(/COLOUR_ORDER = \[(.*)\]/)[1];
  for (const [id, t] of Object.entries(THEMES)) {
    assert.ok(main.includes(`['${id}', '${t.name}']`), `${id} in the tray`);
    assert.ok(order.includes(`'${id}'`), `${id} in the player`);
    assert.ok(html.includes(`value="${id}"`) && html.includes(`--a:${t.stops[0]};--b:${t.stops[1]};--c:${t.stops[2]}`), `${id} in settings`);
  }
});

test('jumping sends whole milliseconds inside the song, and only when the player allows it', () => {
  const { Media } = require('../src/main/media.js');
  const m = new Media();
  const sent = [];
  m.proc = { stdin: { write: (s) => sent.push(s) } };
  const at = (canSeek) => (m.state.timeline = { canSeek, duration: 200 });
  at(false); m.command('seek', 10);
  at(true); m.command('seek', 12.3456); m.command('seek', 999); m.command('seek', -4);
  for (const bad of [NaN, '5\nnext', null, undefined, Infinity]) m.command('seek', bad);
  assert.deepEqual(sent, ['seek 12346\n', 'seek 199000\n', 'seek 0\n']);
});

test('titles from browsers are tidied and lyrics are read in order', () => {
  const { cleanQuery, parseLrc } = require('../src/main/lyrics.js');
  assert.deepEqual(cleanQuery({ title: 'Some Band - A Song (Official Video)', artist: 'SomeBandVEVO', app: 'chrome' }), { title: 'A Song', artist: 'Some Band', album: '' });
  assert.deepEqual(parseLrc('[00:12.50]two\n[00:03.00][00:20.00]one\nnot a line'), [{ t: 3, text: 'one' }, { t: 12.5, text: 'two' }, { t: 20, text: 'one' }]);
});
