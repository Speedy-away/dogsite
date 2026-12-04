/* Local overlay QA. External requests are blocked; no sibling writes. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const Module = require('node:module');
const toolSite = path.resolve(__dirname, '..');
const repo = path.resolve(process.env.SCOOBY_PS4_ROOT || (fs.existsSync(path.resolve('Base/Auth/ERROR-CODES.md')) ? process.cwd() : path.resolve(toolSite, '../scooby-ps4')));
const source = path.resolve(process.env.SCOOBY_SITE_ROOT || (fs.existsSync(path.join(toolSite, 'package.json')) ? toolSite : path.resolve(repo, '../dogsite')));
const stage = path.resolve(process.env.SCOOBY_SITE_STAGE || toolSite);
const { isPublic } = require(path.join(source, 'tools/site-layout.cjs'));
function local(relative) {
  for (const root of [stage, source]) {
    const file = path.resolve(root, relative);
    assert.ok(file === root || file.startsWith(root + path.sep));
    if (fs.existsSync(file)) return file;
  }
  return path.resolve(stage, relative);
}
const read = relative => fs.readFileSync(local(relative), 'utf8');
const guideFiles = ['auth', 'rdr2', 'r6', 'overwatch', 'gta5', 'fortnite'].map(id => 'guides/ps4/' + id + '/index.html').concat('guides/index.html');
function staticChecks() {
  const html = read(guideFiles[0]);
  const documented = new Set(fs.readFileSync(path.join(repo, 'Base/Auth/ERROR-CODES.md'), 'utf8').match(/\bSC[AN]-\d{3}\b/g));
  const shown = [...html.matchAll(/data-auth-code="(SC[AN]-\d{3})"/g)].map(m => m[1]);
  assert.equal(shown.length, 64); assert.equal(new Set(shown).size, shown.length);
  assert.deepEqual(new Set(shown), documented, 'every documented code has one remedy');
  for (const code of shown) assert.match(html, new RegExp('id="' + code.toLowerCase() + '"'));
  const topics = JSON.parse(read('assets/data/guide-search.json'));
  const previous = JSON.parse(fs.readFileSync(path.join(source, 'assets/data/guide-search.json'), 'utf8')).filter(t => !t.href.startsWith('/guides/ps4/auth/'));
  assert.deepEqual(topics.filter(t => !t.href.startsWith('/guides/ps4/auth/')), previous, 'PC wiki search remains intact');
  assert.equal(topics.filter(t => t.href.startsWith('/guides/ps4/auth/')).length, 64);
  const metadataPath = require.resolve(path.join(source, 'tools/seo-console-metadata.cjs'));
  const shim = new Module(metadataPath); shim.filename = metadataPath; shim.loaded = true;
  shim.exports = require(path.join(stage, 'tools/seo-console-metadata.cjs')); require.cache[metadataPath] = shim;
  const { applyMetadata } = require(path.join(source, 'tools/seo-metadata.js'));
  for (const file of guideFiles) {
    const existing = read(file), applied = applyMetadata(file, existing);
    assert.ok(applied === existing, file + ' metadata is current and idempotent');
  }
  const versions = JSON.parse(fs.readFileSync(path.join(repo, 'release/versions.json'), 'utf8'));
  for (const id of ['rdr2', 'r6', 'overwatch', 'gta5', 'fortnite']) {
    const version = versions[id];
    assert.ok(shim.exports['console/products/' + id + '/index.html'].title.includes(version), id + ' SEO generator keeps current release version');
    assert.match(html, new RegExp('/data/Scooby/' + id + '-auth-result.txt'));
  }
  const { rows } = require(path.join(source, 'tools/seo-sitemap.js')).buildSitemap({ root: stage, dateFor: () => '2026-12-04' });
  for (const slug of ['auth', 'fortnite']) assert.ok(rows.some(r => r.loc === 'https://scoobymenu.cc/guides/ps4/' + slug + '/'), slug + ' is discovered by sitemap generator');
  console.log('PASS static: 64 source codes, 80 preserved search topics, seven idempotent guide metadata entries, five product versions and new sitemap routes.');
}
const server = http.createServer((req, res) => {
  try {
    let relative = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, '');
    if (!isPublic(relative)) { res.writeHead(404).end(); return; }
    let file = local(relative);
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = local(path.join(relative, 'index.html'));
    if (!fs.existsSync(file)) { res.writeHead(404).end(); return; }
    res.setHeader('Content-Type', ({ '.html':'text/html', '.css':'text/css', '.js':'text/javascript', '.json':'application/json', '.svg':'image/svg+xml', '.webp':'image/webp', '.png':'image/png', '.jpg':'image/jpeg' })[path.extname(file)] || 'application/octet-stream');
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  } catch { res.writeHead(400).end(); }
});
async function main() {
  staticChecks();
  const { chromium } = require(path.join(source, 'node_modules/playwright'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ channel:'msedge', headless:true });
  const shots = path.join(repo, 'build/release-20261204/screenshots'); fs.mkdirSync(shots, { recursive:true });
  try {
    const context = await browser.newContext({ viewport:{ width:1440,height:1000 } });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.fulfill({ body:'', contentType:'text/plain' }));
    const page = await context.newPage(), errors = [], missing = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('response', response => { if (response.url().startsWith(origin) && response.status() === 404) missing.push(response.url()); });
    await page.goto(origin + '/guides/ps4/auth/');
    const input = page.locator('#auth-code-search');
    const visible = page.locator('[data-auth-code]:visible');
    assert.equal(await visible.count(), 64);
    assert.equal(await page.locator('input[type=password]').count(), 0);
    await input.fill('SCA010'); assert.equal(await visible.count(), 1); assert.equal(await visible.getAttribute('data-auth-code'), 'SCA-010');
    await input.fill('scn-020'); assert.equal(await visible.count(), 1); assert.match(await visible.innerText(), /restart/i);
    await input.fill('password'); assert.ok(await visible.count() > 0);
    for (const text of await visible.allTextContents()) assert.match(text, /password/i);
    await input.fill('nothing matches this string'); assert.equal(await visible.count(), 0); assert.ok(await page.locator('#auth-code-empty').isVisible());
    await page.locator('#auth-code-clear').click(); assert.equal(await visible.count(), 64); assert.ok(await input.evaluate(el => el === document.activeElement));
    await page.locator('[data-auth-family=scn]').click(); assert.equal(await visible.count(), 22);
    await page.locator('[data-auth-family=sca]').click(); assert.equal(await visible.count(), 42);
    await page.locator('#auth-code-clear').click();
    for (const code of ['sca-055', 'scn-020']) {
      await page.goto(origin + '/guides/ps4/auth/#' + code);
      assert.equal(await visible.count(), 1); assert.equal(await input.inputValue(), code.toUpperCase());
    }
    for (const width of [1440,390,320]) {
      await page.setViewportSize({ width,height:1000 });
      await page.locator('#auth-code-clear').click();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'auth guide fits ' + width);
      await input.fill('SCA-010'); await page.locator('#code-lookup').scrollIntoViewIfNeeded();
      assert.ok(await page.locator('.auth-code-table caption').evaluate(el => el.getBoundingClientRect().width > 200), 'caption stays readable at ' + width);
      if (width !== 390) await page.screenshot({ path:path.join(shots, 'ps4-auth-' + width + '.png') });
    }
    for (const id of ['rdr2','r6','overwatch','gta5','fortnite']) {
      await page.goto(origin + '/guides/ps4/' + id + '/');
      assert.ok(await page.locator('a[href="/guides/ps4/auth/"]').count());
      assert.ok((await page.locator('#auth-errors').innerText()).includes('/data/Scooby/' + id + '-auth-result.txt'));
      for (const width of [1440,390,320]) {
        await page.setViewportSize({ width,height:1000 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), id + ' guide fits ' + width);
      }
    }
    await page.goto(origin + '/guides/#console');
    await page.locator('#console-game-filter').fill('auth');
    assert.equal(await page.locator('[data-console-guide]:visible').count(), 1);
    assert.equal(await page.locator('[data-console-guide]:visible').getAttribute('href'), '/guides/ps4/auth/');
    await page.locator('#console-game-filter').fill('Fortnite');
    assert.equal(await page.locator('[data-console-guide]:visible').count(), 1);
    assert.equal(await page.locator('[data-console-guide]:visible').getAttribute('href'), '/guides/ps4/fortnite/');
    await page.locator('#console-game-filter').fill('');
    await page.locator('[data-console-category-filter=help]').click(); assert.equal(await page.locator('[data-console-guide]:visible').count(), 1);
    for (const width of [1440,390,320]) {
      await page.setViewportSize({ width,height:1000 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Console catalogue fits ' + width);
    }
    await page.locator('[data-search-open]').click();
    await page.locator('#guide-search').fill('SCN020');
    const wikiResult = page.locator('#guide-results a');
    await wikiResult.first().waitFor(); assert.equal(await wikiResult.count(), 1);
    assert.equal(await wikiResult.getAttribute('href'), '/guides/ps4/auth/#scn-020');
    await page.locator('#guide-search').press('Enter');
    await page.waitForURL('**/guides/ps4/auth/#scn-020');
    assert.equal(await page.locator('[data-auth-code]:visible').count(), 1);
    assert.deepEqual(errors, []); assert.deepEqual(missing, []);
    await context.close();
    const noJs = await browser.newContext({ javaScriptEnabled:false, viewport:{width:320,height:900} });
    const plain = await noJs.newPage(); await plain.goto(origin + '/guides/ps4/auth/');
    assert.equal(await plain.locator('[data-auth-code]:visible').count(), 64);
    await noJs.close();
    console.log('PASS browser: code/keyword/family filtering, compact codes, deep links, clear focus, all five guide links, Console filters, no-JS fallback, no missing assets/errors, 1440/390/320 layouts.');
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => server.close());
