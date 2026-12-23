// Starts the real app and checks that its widgets open. GitHub's Windows has no wallpaper layer to put them in, so being
// behind the desktop's icons is only reported, not required. Meant for GitHub's throwaway Windows machine:
// on your own computer it would add a second Undertone to your wallpaper, so it only runs where CI is set.
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

if (!process.env.CI) {
  console.log('Only for GitHub: set CI=1 to run it here anyway.');
  process.exit(0);
}
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'walk-pictures');
fs.mkdirSync(OUT, { recursive: true });
const app = spawn(require('electron'), ['.'], {
  cwd: ROOT,
  env: { ...process.env, UT_DEV: OUT, UT_USERDATA: fs.mkdtempSync(path.join(os.tmpdir(), 'undertone-')) },
});
let said = '';
for (const s of [app.stdout, app.stderr]) s.on('data', (d) => (said += d));

const state = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(OUT, 'state.json'), 'utf8'));
  } catch {
    return null;
  }
};
const placed = (w) => w && w.visible && w.rect;
(async () => {
  let now = null;
  for (let i = 0; i < 60 && app.exitCode === null; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    now = state();
    if (now && placed(now.widgets.visualizer) && placed(now.widgets.clock)) break;
  }
  const good = app.exitCode === null && now && placed(now.widgets.visualizer) && placed(now.widgets.clock);
  console.log(good ? 'ok   the visualizer and the clock are open' : 'BAD  the widgets did not open');
  for (const [name, w] of Object.entries((now && now.widgets) || {})) console.log(`     ${name}: ${w.attached ? 'behind the icons' : 'in a window of its own'}, ${JSON.stringify(w.rect)}`);
  if (!good) console.log(said.slice(-3000));
  spawnSync('taskkill', ['/pid', String(app.pid), '/t', '/f']);
  process.exit(good ? 0 : 1);
})();
