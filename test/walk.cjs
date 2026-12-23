// Goes through Undertone's own pages in Chrome as a person would, with the app's bridge and the music pretended.
// Needs playwright-core and Chrome; .github/workflows/tests.yml shows how.
const { chromium } = require('playwright-core');
const http = require('http'),
  fs = require('fs'),
  path = require('path');
const ROOT = path.resolve(__dirname, '..');
const PICTURES = path.join(ROOT, 'walk-pictures');
const MT = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' };
const srv = http
  .createServer((q, r) => {
    const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]));
    fs.readFile(f, (e, d) => {
      if (e) {
        r.writeHead(404);
        return r.end();
      }
      r.writeHead(200, { 'content-type': MT[path.extname(f)] || 'application/octet-stream' });
      r.end(d);
    });
  })
  .listen(0);
const bad = [];
const ok = (n, c, x = '') => {
  console.log(c ? 'ok  ' : 'BAD ', n, c ? '' : x);
  if (!c) bad.push(n);
};
const bridge = (o) => {
  const S = o.settings;
  const L = {};
  const on = (k) => (cb) => {
    (L[k] = L[k] || []).push(cb);
    return () => {};
  };
  const fire = (k, ...a) => (L[k] || []).forEach((f) => f(...a));
  window.__sent = [];
  window.__fire = fire;
  window.__S = S;
  const mg = (b, v) => {
    for (const k in v) b[k] && typeof b[k] === 'object' && v[k] && typeof v[k] === 'object' ? mg(b[k], v[k]) : (b[k] = v[k]);
  };
  const info = {
    packaged: false,
    output: { id: 'x', name: 'Speakers', loud: true, elsewhere: [] },
    hotkeys: { fullscreen: 'ok', arrange: 'ok', toggleWidgets: 'ok', nextStyle: 'ok' },
    run: { hidden: false, paused: false },
    version: '0.2.0',
  };
  const media = {
    available: true,
    track: o.track,
    timeline: { status: 'Playing', position: 62, duration: 214, updatedAt: Date.now(), canSeek: o.canSeek !== false },
    error: null,
  };
  window.__media = media;
  window.undertone = {
    role: '',
    param: () => null,
    settings: {
      get: async () => S,
      set: (p) => {
        window.__sent.push(['set', p]);
        mg(S, p);
        fire('s', structuredClone(S), p);
      },
      reset() {},
      onChange: on('s'),
    },
    media: {
      get: async () => ({ ...media, cover: o.cover, lyrics: o.lyrics }),
      command: (c, a) => window.__sent.push([c, a]),
      onState: on('ms'),
      onCover: on('mc'),
      onLyrics: on('ml'),
    },
    app: new Proxy(
      {
        info: async () => ({ ...info }),
        onInfo: on('i'),
        wallpaper: async () => ({
          url: null,
          colour: '#1c2a3a',
          visualizer: { x: 0, y: 0, w: 800, h: 300 },
          clock: { x: 0, y: 0, w: 300, h: 200 },
          tone: 'paper',
          w: 1920,
          h: 1080,
        }),
        onWallpaper: on('w'),
        onOpen: on('o'),
        setLaunchAtLogin: async () => ({}),
      },
      { get: (t, k) => t[k] || (k === 'then' ? undefined : (...a) => window.__sent.push([k, ...a])) },
    ),
    widget: { onRun: on('run'), onTone: on('tone'), onAlign: on('al'), reportSize() {} },
    arrange: { pointer() {}, key() {}, action() {}, onState() {} },
  };
};
const cover =
  'data:image/svg+xml;base64,' +
  Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640"><defs><linearGradient id="a" x2="1" y2="1"><stop stop-color="#1d2b64"/><stop offset=".55" stop-color="#d4567a"/><stop offset="1" stop-color="#ffc371"/></linearGradient></defs><rect width="640" height="640" fill="url(#a)"/><circle cx="420" cy="250" r="130" fill="#ffe6b8"/><path d="M0 470Q160 390 320 460T640 430V640H0Z" fill="#1a1640"/></svg>',
  ).toString('base64');
const words = [
  'Lights along the water',
  'Count them as they go',
  'Every window singing',
  'Something soft and low',
  'Hold the evening open',
  'Let the river run',
  'We were only waiting',
  'For the night to come',
  'Turn the record over',
  'Play the other side',
  'Morning in the distance',
  'Nothing left to hide',
];
const lyrics = { key: 'k', status: 'ready', synced: true, lines: words.map((text, i) => ({ t: 44 + i * 7, text })) };
const track = { app: 'demo', title: 'Evening Lines', artist: 'The Test Pressing', album: 'Demo', key: 'k' };
const openPage = async (b, page, opt = {}, vp = { width: 1920, height: 1080 }) => {
  const { DEFAULTS } = require(path.resolve(ROOT, 'src/main/settings.js'));
  const s = structuredClone(DEFAULTS);
  s.clock.hour24 = true;
  s.lyrics.enabled = true;
  for (const k in opt.settings || {}) Object.assign(s[k], opt.settings[k]);
  const c = await b.newContext({ viewport: vp });
  const p = await c.newPage();
  p.errs = [];
  p.on('pageerror', (e) => p.errs.push(e.message));
  p.on('console', (m) => m.type() === 'error' && p.errs.push(m.text()));
  await p.addInitScript(bridge, { settings: s, track, cover, lyrics, ...opt, settings: s });
  // the music: a test signal instead of this computer's sound
  await p.route('**/shared/audio.js', async (r) => {
    const x = await r.fetch();
    let t = await x.text();
    t = t.replace(
      'export class AudioTap {',
      'export class AudioTap {\n  async start(){this.status="live"} configure(){} followOutput(){} resume(){} suspend(){} onStatus(){}\n  read(f,dt){this.t=(this.t||3)+dt;window.__synth&&window.__synth(f,this.t,dt)}\n}\nclass RealTap {',
    );
    r.fulfill({ response: x, body: t });
  });
  await p.goto(`http://127.0.0.1:${srv.address().port}/src/renderer/${page}/index.html`);
  await p.evaluate(async () => {
    const m = await import('/src/renderer/shared/stage.js');
    window.__synth = m.synthFrame;
  });
  return p;
};

// Styles whose small picture has next to nothing drawn in it.
const emptyTiles = (p) =>
  p.evaluate(() =>
    [...document.querySelectorAll('.style-tile')]
      .filter((l) => {
        const c = l.querySelector('.ut-main');
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let i = 3; i < d.length; i += 4) n += d[i] > 20;
        return n < c.width * 3;
      })
      .map((l) => l.querySelector('input').value),
  );
(async () => {
  fs.mkdirSync(PICTURES, { recursive: true });
  const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' });
  const settings = async () => {
    const p = await openPage(b, 'settings', {}, { width: 960, height: 680 });
    await p.waitForTimeout(900);
    await p.screenshot({ path: PICTURES + '/ut_set.png' });
    ok('14 styles, 12 colours', (await p.locator('.style-tile').count()) === 14 && (await p.locator('.swatch').count()) === 12);
    for (const s of ['groove', 'silk', 'stars']) {
      await p.locator(`.style-tile:has([value=${s}])`).click();
      ok('picks ' + s, (await p.evaluate(() => window.__S.visualizer.style)) === s);
    }
    await p.locator('.swatch:has([value=dusk])').click();
    ok('no style tile is empty', (await emptyTiles(p)).length === 0, await emptyTiles(p));
    ok('picks Dusk', (await p.evaluate(() => window.__S.visualizer.theme)) === 'dusk');
    await p.waitForTimeout(900);
    await p.evaluate(() => {
      document.querySelector('#panel-visualizer .panel__pick').scrollTop = 0;
    });
    await p.waitForTimeout(200);
    await p.screenshot({ path: PICTURES + '/ut_set2.png' });
    const sw = p.locator('#visualizer-new-each-song');
    await sw.scrollIntoViewIfNeeded();
    await sw.click();
    ok(
      'new style each song on',
      (await p.evaluate(() => window.__S.visualizer.newEachSong)) === true &&
        (await p.locator('output[for=visualizer-new-each-song]').innerText()) === 'On',
    );
    const lab = await p.locator('label[for=visualizer-new-each-song]').boundingBox();
    ok('its label fits', lab.height < 44, lab.height);
    await p.screenshot({ path: PICTURES + '/ut_set3.png' });
    const o = await p.evaluate(() => {
      const x = document.querySelector('#panel-visualizer .panel__pick');
      return [x.scrollHeight, x.clientHeight, document.documentElement.scrollWidth];
    });
    ok('all styles show without scrolling', o[0] <= o[1], o);
    await p.setViewportSize({ width: 960, height: 520 });
    await p.locator('.style-tile:has([value=meters])').scrollIntoViewIfNeeded();
    ok('last style reachable on a short screen', await p.locator('.style-tile:has([value=meters])').isVisible());
    await p.screenshot({ path: PICTURES + '/ut_short.png' });
    ok('settings: no errors', !p.errs.length, p.errs.join('|'));
  };
  const player = async () => {
    const p = await openPage(b, 'fullscreen', { settings: { fullscreen: { style: 'silk', theme: 'cover' } } });
    await p.mouse.move(400, 400);
    await p.waitForTimeout(1500);
    await p.screenshot({ path: PICTURES + '/ut_full.png' });
    const bar = p.locator('.progress__bar');
    ok('bar can be moved', (await bar.getAttribute('role')) === 'slider');
    const r = await bar.boundingBox();
    await p.mouse.move(r.x + r.width * 0.5, r.y + 9);
    await p.waitForTimeout(200);
    await p.screenshot({ path: PICTURES + '/ut_bar.png', clip: { x: r.x - 60, y: r.y - 60, width: r.width + 120, height: 140 } });
    await p.mouse.down();
    await p.mouse.move(r.x + r.width * 0.75, r.y + 3);
    ok('nothing is sent while dragging', await p.evaluate(() => !__sent.some((x) => x[0] === 'seek')));
    await p.mouse.up();
    let s = await p.evaluate(() => __sent.filter((x) => x[0] === 'seek'));
    ok('drag jumps', s.length === 1 && Math.abs(s[0][1] - 160) < 3, JSON.stringify(s));
    ok('shown at once', /^2:(39|40|41)/.test(await p.locator('.progress__at').innerText()), await p.locator('.progress__at').innerText());
    await p.locator('.lyrics__line').nth(10).click();
    s = await p.evaluate(() => __sent.filter((x) => x[0] === 'seek'));
    ok('lyric jumps', Math.abs(s[1][1] - 114) < 0.2, JSON.stringify(s[1]));
    await p.waitForTimeout(700);
    ok('that line is current', (await p.locator('.lyrics__line[aria-current]').innerText()) === 'Morning in the distance');
    await bar.focus();
    await p.keyboard.press('ArrowRight');
    s = await p.evaluate(() => __sent.filter((x) => x[0] === 'seek' || x[0] === 'next'));
    ok('arrows move 5 s with the bar focused', s.length === 3 && s[2][0] === 'seek' && s[2][1] > 118);
    await bar.blur();
    await p.keyboard.press('ArrowRight');
    ok('otherwise the next song', (await p.evaluate(() => __sent.at(-1)[0])) === 'next');
    await p.keyboard.press('v');
    await p.keyboard.press('c');
    ok('V and C change', await p.evaluate(() => __S.fullscreen.style === 'stars' && __S.fullscreen.theme === 'ember'));
    await p.evaluate(() => {
      __fire('ms', { ...__media, timeline: { ...__media.timeline, updatedAt: Date.now(), canSeek: false } });
    });
    await p.waitForTimeout(300);
    const n = await p.evaluate(() => __sent.length);
    const q = await bar.boundingBox();
    await p.mouse.click(q.x + 50, q.y);
    await p
      .locator('.lyrics__line')
      .nth(4)
      .click({ force: true })
      .catch(() => {});
    ok(
      'a player that does not allow it: nothing happens',
      (await p.evaluate(() => !__sent.slice(-1).some((x) => x[0] === 'seek'))) &&
        (await bar.getAttribute('role')) === 'progressbar' &&
        n === (await p.evaluate(() => __sent.length)),
    );
    ok('player: no errors', !p.errs.length, p.errs.join('|'));
  };
  const widget = async () => {
    for (const [s, t] of [
      ['groove', 'violet'],
      ['silk', 'glacier'],
      ['stars', 'dusk'],
      ['bars', 'neon'],
      ['mirror', 'ember'],
    ]) {
      const p = await openPage(b, 'widget', { settings: { visualizer: { style: s, theme: t } } }, { width: 900, height: 340 });
      await p.evaluate(() => {
        document.documentElement.style.setProperty('background', 'linear-gradient(#22314d,#0b1018)', 'important');
        __fire('run', { covered: false, paused: false });
      });
      await p.waitForTimeout(3500);
      await p.screenshot({ path: `${PICTURES}/ut_w_${s}.png` });
      await p.evaluate(() => __fire('run', { covered: false, paused: true }));
      await p.waitForTimeout(900);
      if (s === 'groove') await p.screenshot({ path: `${PICTURES}/ut_w_rest.png` });
      ok('widget ' + s, !p.errs.length, p.errs.join('|'));
      await p.context().close();
    }
  };
  await Promise.all(
    [settings, player, widget].map((f) =>
      f().catch((e) => {
        ok(f.name + ' went all the way through', false, e.message.slice(0, 500));
      }),
    ),
  );
  console.log(bad.length ? `${bad.length} went wrong` : 'all ok');
  await b.close();
  srv.close();
  process.exit(bad.length ? 1 : 0);
})();
