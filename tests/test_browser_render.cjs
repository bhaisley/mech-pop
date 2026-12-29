// Optional smoke test. Run against a served checkout or an extracted web release.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const url = process.argv[2] || 'http://127.0.0.1:8740/';

async function run(browser, noFloat) {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 }, reducedMotion: 'no-preference'
  });
  const problems = [];
  page.on('pageerror', error => problems.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') problems.push(message.text());
  });
  page.on('response', response => {
    if (response.status() >= 400) problems.push(response.status() + ' ' + response.url());
  });
  if (noFloat) await page.addInitScript(() => {
    if (!window.WebGL2RenderingContext) return;
    const gl = WebGL2RenderingContext.prototype;
    const extension = gl.getExtension;
    gl.getExtension = function (name) {
      return /color_buffer_(half_)?float/i.test(name) ? null : extension.call(this, name);
    };
  });
  const graphics = () => page.evaluate(() => MechView.graphics());
  const button = name => page.getByRole('button', { name, exact: true });
  const quality = page.locator('#render-quality');
  const shutter = page.locator('#motion-blur');
  // Sample a presented frame before the browser clears the WebGL drawing buffer.
  // Requiring different colours catches blank output without a driver-specific hash.
  async function visibleFrame(selector) {
    await page.waitForFunction(mount => {
      const source = document.querySelector(mount + ' canvas');
      if (!source?.width || !source.getBoundingClientRect().width) return false;
      const sample = document.createElement('canvas');
      sample.width = 32;
      sample.height = 20;
      const context = sample.getContext('2d');
      context.drawImage(source, 0, 0, 32, 20);
      return new Set(new Uint32Array(context.getImageData(0, 0, 32, 20).data.buffer)).size > 32;
    }, selector);
  }
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.MechView?.graphics().probe === 'hangar');
    assert.equal(await page.locator('.pilot').count(), 12);
    await visibleFrame('#model-mount');
    await page.locator('#graphics-button').click();
    const initial = await graphics();
    assert.equal(initial.hdr, !noFloat, 'The full run requires WebGL 2 with float colour targets');
    if (noFloat) {
      assert.equal(initial.tier, 'light');
      assert.ok(await quality.isDisabled() && await shutter.isDisabled());
    } else {
      await quality.selectOption('high');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.waitForFunction(() => document.querySelector('#motion-blur').disabled);
      assert.equal(await shutter.inputValue(), 'off');
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.waitForFunction(() => !document.querySelector('#motion-blur').disabled);
      await shutter.selectOption('off');
      for (const tier of ['light', 'high', 'balanced']) {
        await quality.selectOption(tier);
        const state = await graphics();
        assert.equal(state.tier, tier);
        assert.equal(state.temporal, tier !== 'light');
        assert.equal(state.blur, false);
        assert.ok(state.width > 0 && state.height > 0);
      }
    }
    await button('Back to hangar').click();
    await page.reload();
    await page.waitForFunction(() => window.MechView?.graphics().probe === 'hangar');
    if (!noFloat) {
      assert.equal((await graphics()).quality, 'balanced');
      assert.equal((await graphics()).blur, false);
    }
    await page.locator('#next-stage').click();
    await page.locator('#start').click();
    await page.waitForFunction(() => MechView.graphics().probe === 'neon_alley', null, { timeout: 60000 });
    await visibleFrame('#battle-mount');
    await page.locator('#pause').click();
    await page.locator('dialog').getByRole('button', { name: 'Graphics', exact: true }).click();
    if (!noFloat) {
      await quality.selectOption('high');
      await shutter.selectOption('on');
    }
    await button('Back to match menu').click();
    await button('Resume match').click();
    await visibleFrame('#battle-mount');
    assert.equal((await graphics()).tier, noFloat ? 'light' : 'high');
    assert.deepEqual(problems, []);
    console.log('PASS', noFloat ? 'Light fallback' : 'HDR and temporal modes', 'hangar, Neon Alley and resume');
  } finally {
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.MECH_POP_BROWSER || undefined,
    args: process.env.MECH_POP_ANGLE ? ['--use-angle=' + process.env.MECH_POP_ANGLE] : []
  });
  try {
    await run(browser, false);
    await run(browser, true);
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
