// Gauntlet and Overdrive interface test. The simulation supplies every frame.
// Result screens rewrite only the final frame, so a software renderer stays quick.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const url = process.argv[2] || 'http://127.0.0.1:8740/', shots = process.argv[3];
const runKey = 'mechpop.gauntlet.run.v1', recordKey = 'mechpop.gauntlet.records.v1';

async function open(browser, options = {}, seed = {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, ...options });
  page.problems = [];
  page.on('pageerror', error => page.problems.push(error.message));
  page.on('console', message => message.type() === 'error' && page.problems.push(message.text()));
  await page.addInitScript(values => {
    if (sessionStorage.seeded) return;
    sessionStorage.seeded = 1;
    for (const [key, value] of Object.entries(values)) localStorage.setItem(key, JSON.stringify(value));
  }, seed);
  await page.goto(url);
  await page.waitForFunction(() => window.MechView?.graphics().probe === 'hangar');
  await page.evaluate(() => {
    MechView.setGraphics('light', false);
    window.started = [];
    window.edit = null;
    const { ready, frame } = MechBridge;
    MechBridge.ready = (call, ...rest) => ready(text => {
      const message = JSON.parse(text);
      window.started.push(message);
      return call(text);
    }, ...rest);
    MechBridge.frame = text => {
      const data = JSON.parse(text);
      if (window.edit) window.edit(data);
      window.last = data;
      frame(JSON.stringify(data));
    };
  });
  return page;
}
const button = (page, name) => page.getByRole('button', { name });
const playing = page => page.waitForFunction(() => window.last?.phase === 'fight', null, { timeout: 60000 });
async function end(page, patch) {
  await playing(page);
  await page.evaluate(patch => {
    window.edit = frame => {
      frame.phase = 'results';
      Object.assign(frame, patch.frame);
      Object.assign(frame.fighters[0], patch.me);
      window.edit = null;
    };
  }, patch);
  await page.waitForFunction(() => document.querySelector('dialog').open, null, { timeout: 30000 });
  await page.evaluate(() => { window.last = null; });
}
const title = page => page.locator('dialog h2').first().innerText();
const saved = (page, key) => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
const shot = (page, name) => shots && page.screenshot({ path: shots + '/' + name + '.png' });
const run = (bout, lives, more) => ({ [runKey]: { mech: 'nova', bout, lives, perks: {}, score: 4000, charge: 50, ...more } });

const tests = {
  async clear(browser) {
    const page = await open(browser);
    await page.locator('#gauntlet-button').click();
    await button(page, /^Start with/).click();
    await end(page, { frame: { outcome: 'clear', winners: [0], stocks: [3, 0] }, me: { weapon: ['pile_cannon', 14], steals: 1 } });
    assert.match(await title(page), /bout cleared/i);
    assert.equal(await page.locator('.perk').count(), 3);
    await shot(page, 'clear');
    await page.locator('.perk').first().click();
    await playing(page);
    const next = await page.evaluate(() => window.started.filter(m => m.mode === 'gauntlet').at(-1));
    assert.equal(next.bout, 1);
    assert.equal(next.weapon[0], 'pile_cannon', 'A stolen arm carries into the next bout');
    assert.equal(Object.keys(next.perks).length, 1);
    await page.waitForFunction(() => window.last?.fighters[0].weapon[0] === 'pile_cannon');
    return page;
  },
  async timeout(browser) {
    const page = await open(browser, {}, run(3, 2));
    await page.locator('#gauntlet-button').click();
    await button(page, /^Continue/).click();
    await end(page, { frame: { outcome: 'time', winners: [], stocks: [2, 1, 1] } });
    assert.match(await title(page), /out of time/i);
    await shot(page, 'timeout');
    assert.equal((await saved(page, runKey)).lives, 1);
    await button(page, /^Retry bout 4/).click();
    await end(page, { frame: { outcome: 'out', winners: [1], stocks: [0, 1, 1] } });
    assert.match(await title(page), /run over/i);
    await shot(page, 'over');
    assert.equal(await saved(page, runKey), null);
    assert.equal((await saved(page, recordKey)).bout, 3);
    return page;
  },
  async titan(browser) {
    const page = await open(browser, {}, run(7, 2));
    await page.locator('#gauntlet-button').click();
    await button(page, /^Continue/).click();
    await end(page, { frame: { outcome: 'clear', winners: [0], stocks: [2, 0] } });
    assert.match(await title(page), /titan down/i);
    await shot(page, 'titan');
    assert.equal((await saved(page, recordKey)).clears.nova, 1);
    await button(page, 'Return to hangar').click();
    return page;
  },
  async overdrive(browser) {
    const page = await open(browser, {}, run(1, 3, { charge: 100 }));
    await page.locator('#gauntlet-button').click();
    await button(page, /^Continue/).click();
    await playing(page);
    await page.waitForFunction(() => window.last.fighters[0].charge >= 100);
    await page.keyboard.down('t');
    await page.waitForFunction(() => window.last.fighters[0].burn > 0, null, { timeout: 30000 });
    await page.keyboard.up('t');
    return page;
  },
  async podium(browser) {
    const page = await open(browser);
    await page.locator('#start').click();
    await playing(page);
    await page.evaluate(() => {
      window.edit = frame => {
        frame.phase = 'results';
        frame.winners = [2];
        frame.fighters.forEach((f, i) => Object.assign(f, { score: [4, 1, 7, 2][i], pops: [3, 1, 5, 2][i], steals: [6, 0, 2, 1][i], breaks: [2, 8, 3, 1][i] }));
        window.edit = null;
      };
    });
    await page.waitForFunction(() => document.querySelector('dialog').open, null, { timeout: 30000 });
    await page.waitForTimeout(500);
    await shot(page, 'podium');
    return page;
  },
  async touch(browser) {
    const page = await open(browser, { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }, run(1, 3, { charge: 100 }));
    await page.locator('#gauntlet-button').tap();
    await button(page, /^Continue/).tap();
    await playing(page);
    const power = page.locator('#touch-overdrive');
    await power.waitFor({ state: 'visible', timeout: 30000 });
    await shot(page, 'touch');
    await power.tap();
    await page.waitForFunction(() => window.last.fighters[0].burn > 0, null, { timeout: 30000 });
    await page.waitForFunction(() => !document.querySelector('#touch-overdrive').getBoundingClientRect().width);
    return page;
  },
  async controls(browser) {
    const page = await open(browser);
    await page.locator('#help-button').click();
    await page.waitForTimeout(300);
    await shot(page, 'controls');
    assert.match(await page.locator('dialog').innerText(), /overdrive/i);
    return page;
  }
};
(async () => {
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const names = process.argv[4] ? process.argv[4].split(',') : Object.keys(tests);
  let failed = 0;
  for (const name of names) {
    try {
      const page = await tests[name](browser);
      assert.deepEqual(page.problems, []);
      await page.close();
      console.log('ok   ' + name);
    } catch (error) {
      failed++;
      console.log('FAIL ' + name + '\n' + error.stack);
    }
  }
  await browser.close();
  process.exitCode = failed ? 1 : 0;
})();
