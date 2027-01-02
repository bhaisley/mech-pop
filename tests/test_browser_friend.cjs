// Plays a Friend Duel between two isolated browser contexts over real WebRTC.
// The test relays signaling itself, so it does not contact PeerServer Cloud.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const url = process.argv[2] || 'http://127.0.0.1:8740/';
const sockets = new Map(), waiting = new Map();
function relay(socket) {
  const id = new URL(socket.url()).searchParams.get('id');
  sockets.set(id, socket);
  socket.onMessage(data => {
    const message = JSON.parse(String(data));
    if (message.type === 'HEARTBEAT') return;
    const text = JSON.stringify({ ...message, src: id });
    if (sockets.has(message.dst)) sockets.get(message.dst).send(text);
    else waiting.set(message.dst, [...(waiting.get(message.dst) || []), text]);
  });
  socket.send(JSON.stringify({ type: 'OPEN' }));
  for (const text of waiting.get(id) || []) socket.send(text);
}
(async () => {
  const browser = await chromium.launch({ args: [
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-features=WebRtcHideLocalIpsWithMdns',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'
  ] });
  const problems = [];
  async function open(address, name) {
    const page = await (await browser.newContext({ viewport: { width: 640, height: 480 } })).newPage();
    page.on('pageerror', error => problems.push(name + ': ' + error.message));
    page.on('console', message => message.type() === 'error' && problems.push(name + ': ' + message.text()));
    await page.routeWebSocket(/peerjs/, relay);
    await page.goto(address);
    await page.waitForFunction(() => window.MechView && window.MechBridge);
    await page.evaluate(() => {
      // This test checks the network and simulation. Drawing twice would only slow it down.
      MechView.setGraphics('light', false);
      MechView.draw = () => {};
      window.seen = {};
      const { frame } = MechBridge;
      MechBridge.frame = text => {
        window.last = JSON.parse(text);
        for (const event of window.last.events) {
          const key = event.kind + ':' + (event.fighter ?? event.attacker ?? '');
          seen[key] = (seen[key] || 0) + 1;
        }
        frame(text);
      };
    });
    return page;
  }
  try {
    const host = await open(url, 'host');
    await host.locator('#friend-button').click();
    const invite = await host.getByLabel('Friend invite').inputValue({ timeout: 30000 });
    const guest = await open(invite, 'guest');
    await guest.getByRole('button', { name: 'Join duel' }).click();
    const pages = [host, guest];
    for (const page of pages) await page.getByRole('button', { name: 'Ready up' }).click({ timeout: 40000 });
    for (const page of pages) await page.waitForFunction(() => window.last?.phase === 'fight', null, { timeout: 30000 });
    // Walk each fighter at the other and trade breakers. Overdrive fires as soon as either meter fills.
    await Promise.all(pages.map((page, me) => page.evaluate(me => {
      const key = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true }));
      let beat = 0, held = '';
      window.fighting = setInterval(() => {
        const [a, b] = me ? [last.fighters[1], last.fighters[0]] : last.fighters, gap = b.x - a.x;
        const want = gap > 0 ? 'KeyD' : 'KeyA';
        if (want !== held) {
          if (held) key('keyup', held);
          key('keydown', held = want);
        }
        const press = ['KeyE', 'KeyT', 'KeyQ', b.y < a.y - 60 ? 'Space' : 'KeyT'][beat++ % 4];
        key('keydown', press);
        setTimeout(() => key('keyup', press), 60);
      }, 110);
    }, me)));
    await host.waitForFunction(() => Object.keys(seen).some(key => key.startsWith('overdrive')) || last.phase === 'results', null, { timeout: 80000 });
    await guest.waitForFunction(() => Object.keys(seen).some(key => key.startsWith('overdrive')), null, { timeout: 5000 });
    const states = await Promise.all(pages.map(page => page.evaluate(() => {
      clearInterval(fighting);
      return { seen, time: last.time, fighters: last.fighters.map(f => ({ charge: f.charge, burn: f.burn })) };
    })));
    console.log(JSON.stringify(states));
    assert.ok(Math.max(...states[1].fighters.map(f => Math.max(f.charge, f.burn))) > 0, 'The guest receives meter state');
    assert.deepEqual(problems, []);
    console.log('PASS Friend Duel connects, fights and shares Overdrive');
  } catch (error) {
    console.log(error.stack, problems);
    process.exitCode = 1;
  }
  await browser.close();
})();
