/* Read-only local console release checks. External requests, payments and sponsor pages are stubbed. --feeds-only validates local binaries/packages without starting a browser. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const site = path.resolve(process.env.SCOOBY_SITE_ROOT || path.resolve(__dirname, '..'));
const stage = process.env.SCOOBY_SITE_STAGE && path.resolve(process.env.SCOOBY_SITE_STAGE);
const update = path.resolve(process.env.SCOOBY_UPDATE_ROOT || path.resolve(site, '../scooby-manager-update'));
const { isPublic } = require(path.join(site, 'tools/site-layout.cjs'));
const products = [
  { id: 'r6', binary: 'ScoobyR6' },
  { id: 'rdr2', binary: 'ScoobyRDR2' },
  { id: 'gta5', binary: 'ScoobyGTA' },
  { id: 'overwatch', binary: 'ScoobyOverwatch' },
  { id: 'fortnite', binary: 'ScoobyFortnite' }
];
const expectedLogoHash = 'd55b6bbd770db28242f9e7501574cfee3313f385b42106e078b6bbf5cfead486';
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function confined(root, relative) {
  const result = path.resolve(root, relative);
  assert.ok(result === root || result.startsWith(root + path.sep), 'path stays within its release root');
  return result;
}
function local(relative) {
  const overlay = stage && confined(stage, relative);
  return overlay && fs.existsSync(overlay) ? overlay : confined(site, relative);
}
function urlFile(value, origin = 'https://scoobymenu.cc') {
  const url = new URL(value, origin);
  if (url.hostname === 'scoobymenu.cc' || url.origin === origin) {
    return local(decodeURIComponent(url.pathname).replace(/^\/+/, ''));
  }
  assert.equal(url.origin, 'https://scoobyp98.github.io', 'release URLs use the approved HTTPS origin');
  assert.ok(url.pathname.startsWith('/scooby-manager-update/'), 'update URL has its expected root');
  return confined(update, decodeURIComponent(url.pathname.replace(/^\/scooby-manager-update\//, '')));
}
function bytesFor(value, origin) {
  return fs.readFileSync(urlFile(value, origin));
}
function canonicalVersion(value) {
  assert.match(value, /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/);
  const parts = value.split('.').map(Number);
  assert.ok(parts.every(n => n <= 255));
  return parts.reduce((total, n) => total * 256 + n, 0);
}
function zipEntries(bytes) {
  const entries = new Map();
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65557); --at) {
    if (bytes.readUInt32LE(at) === 0x06054b50 && at + 22 + bytes.readUInt16LE(at + 20) === bytes.length) { end = at; break; }
  }
  assert.ok(end >= 0, 'ZIP end directory is present');
  assert.equal(bytes.readUInt16LE(end + 4), 0); assert.equal(bytes.readUInt16LE(end + 6), 0);
  const count = bytes.readUInt16LE(end + 10), centralSize = bytes.readUInt32LE(end + 12), centralStart = bytes.readUInt32LE(end + 16);
  assert.equal(bytes.readUInt16LE(end + 8), count); assert.ok(count > 0 && count <= 128);
  assert.ok(centralStart + centralSize <= end, 'ZIP central directory is bounded');
  let at = centralStart;
  for (let entry = 0; entry < count; ++entry) {
    assert.ok(at + 46 <= centralStart + centralSize && bytes.readUInt32LE(at) === 0x02014b50, 'ZIP central header is complete');
    const flags = bytes.readUInt16LE(at + 8), method = bytes.readUInt16LE(at + 10);
    const packed = bytes.readUInt32LE(at + 20), unpacked = bytes.readUInt32LE(at + 24);
    const nameSize = bytes.readUInt16LE(at + 28), extraSize = bytes.readUInt16LE(at + 30), commentSize = bytes.readUInt16LE(at + 32);
    const localAt = bytes.readUInt32LE(at + 42);
    assert.equal(flags & 1, 0, 'release ZIP is not encrypted');
    assert.ok(nameSize && at + 46 + nameSize + extraSize + commentSize <= centralStart + centralSize);
    const name = bytes.subarray(at + 46, at + 46 + nameSize).toString();
    assert.ok(!name.startsWith('/') && !name.includes('\\') && !name.split('/').includes('..'), 'ZIP name is confined');
    assert.ok(!entries.has(name), 'ZIP entries are unique: ' + name);
    assert.ok(localAt + 30 <= centralStart && bytes.readUInt32LE(localAt) === 0x04034b50, 'ZIP local header is bounded');
    assert.equal(bytes.readUInt16LE(localAt + 8), method);
    const localNameSize = bytes.readUInt16LE(localAt + 26), localExtraSize = bytes.readUInt16LE(localAt + 28);
    assert.equal(bytes.subarray(localAt + 30, localAt + 30 + localNameSize).toString(), name);
    const start = localAt + 30 + localNameSize + localExtraSize;
    assert.ok(start <= centralStart && packed <= centralStart - start && unpacked <= 128 * 1024 * 1024, 'ZIP entry data is bounded');
    const packedBytes = bytes.subarray(start, start + packed);
    assert.ok(method === 0 || method === 8, 'ZIP uses a supported compression method');
    const data = method === 0 ? Buffer.from(packedBytes) : zlib.inflateRawSync(packedBytes, { maxOutputLength: 128 * 1024 * 1024 });
    assert.equal(data.length, unpacked, 'ZIP unpacked size matches for ' + name);
    entries.set(name, data);
    at += 46 + nameSize + extraSize + commentSize;
  }
  assert.equal(at, centralStart + centralSize, 'ZIP central directory contains exactly its declared entries');
  return entries;
}
function checkPackage(product, feed, archive) {
  const entries = zipEntries(archive);
  const { id, binary } = product;
  assert.deepEqual(JSON.parse(entries.get('Scooby/account.example.json')), { username: '', password: '' });
  assert.ok(![...entries.keys()].some(name => /(^|\/)(account\.json|device\.id)$/.test(name)), id + ' package excludes private identity files');
  const pluginPath = entries.has('GoldHEN/plugins/' + binary + '.sprx') ? 'GoldHEN/plugins/' + binary + '.sprx' : binary + '.sprx';
  assert.equal(digest(entries.get(pluginPath)), feed.sha256, id + ' package contains its exact feed SPRX');
  const ini = entries.get('GoldHEN/plugins.ini') || entries.get('plugins.ini');
  assert.ok(ini, id + ' package includes plugins.ini');
  assert.ok(ini.toString().includes('[' + feed.title_id + ']') && ini.toString().includes('/data/GoldHEN/plugins/' + binary + '.sprx'), id + ' config targets its feed title/plugin');
  assert.ok(entries.has('AUTH-HELP.txt') && entries.get('AUTH-HELP.txt').toString().includes('/data/Scooby/' + id + '-auth-result.txt'), id + ' package includes the auth support guide');
  const logo = entries.get('user/data/Scooby/assets/notification/scooby-d55b6bbd770db282.png');
  if (logo) assert.equal(digest(logo), expectedLogoHash, id + ' includes the canonical notification logo');
  if (id !== 'r6') assert.ok(logo, id + ' normal install ZIP includes its notification logo');
  return entries;
}
function checkFeeds() {
  const feeds = new Map();
  for (const product of products) {
    const { id, binary } = product;
    const feed = JSON.parse(fs.readFileSync(path.join(update, 'games', id, 'version.json')));
    assert.equal(feed.schema, 1); assert.equal(feed.platform, 'ps4'); assert.equal(feed.game, id);
    assert.equal(feed.product, binary); assert.equal(feed.channel, 'beta'); assert.equal(feed.on_console_tested, false);
    assert.equal(feed.stable_release_ready, false);
    const current = canonicalVersion(feed.version);
    assert.ok(canonicalVersion(feed.minimum_version) <= current, id + ' minimum is no newer than its release');
    assert.match(feed.title_id, /^CUSA\d{5}$/); assert.match(feed.app_version, /^\d{2}\.\d{2}$/);
    assert.match(feed.sha256, /^[0-9a-f]{64}$/); assert.ok(Number.isSafeInteger(feed.bytes) && feed.bytes > 32);
    const plugin = bytesFor(feed.url); assert.equal(plugin.length, feed.bytes); assert.equal(digest(plugin), feed.sha256);
    assert.equal(plugin.readUInt32LE(0), 0x1d3d154f, id + ' plugin is a SELF container');
    const prefix = '/scooby-manager-update/games/' + id + '/sprx/' + feed.version + '/' + feed.sha256.slice(0, 12) + '/';
    assert.equal(new URL(feed.url).pathname, prefix + binary + '.sprx');
    assert.ok(Array.isArray(feed.files));
    const names = new Set();
    for (const file of feed.files) {
      assert.ok(!names.has(file.name), id + ' has unique feed assets'); names.add(file.name);
      assert.ok(!file.name.includes('/') && !file.name.includes('\\'));
      assert.equal(new URL(file.url).pathname, prefix + file.name);
      const bytes = bytesFor(file.url); assert.equal(bytes.length, file.bytes); assert.equal(digest(bytes), file.sha256);
    }
    const pluginEntry = feed.files.find(file => file.name === binary + '.sprx');
    assert.ok(pluginEntry && pluginEntry.sha256 === feed.sha256 && pluginEntry.bytes === feed.bytes);
    const zip = feed.files.find(file => file.name === binary + '-PS4.zip');
    assert.ok(zip, id + ' normal install ZIP is in the feed');
    checkPackage(product, feed, bytesFor(zip.url));
    const companion = feed.files.find(file => file.name === 'ScoobyPS4-Resources.zip');
    assert.ok(companion, id + ' includes the notification resource companion');
    const resources = zipEntries(bytesFor(companion.url));
    assert.equal(digest(resources.get('user/data/Scooby/assets/notification/scooby-d55b6bbd770db282.png')), expectedLogoHash);
    feeds.set(id, { ...feed, zip });
  }
  const compatibility = JSON.parse(fs.readFileSync(path.join(update, 'games/r6/03.71/version.json')));
  assert.equal(compatibility.game, 'r6'); assert.equal(compatibility.app_version, '03.71');
  assert.equal(compatibility.version, feeds.get('r6').version);
  assert.notEqual(compatibility.sha256, feeds.get('r6').sha256);
  assert.ok(new URL(compatibility.url).pathname.startsWith('/scooby-manager-update/games/r6/sprx/'));
  for (const file of compatibility.files) {
    const bytes = bytesFor(file.url); assert.equal(bytes.length, file.bytes); assert.equal(digest(bytes), file.sha256);
  }
  const compatibilityZip = compatibility.files.find(file => file.name === 'ScoobyR6-PS4.zip');
  checkPackage({ id: 'r6', binary: 'ScoobyR6' }, compatibility, bytesFor(compatibilityZip.url));
  feeds.set('r6-0371', { ...compatibility, zip: compatibilityZip });
  console.log('PASS: all five Beta feeds and separate R6 03.71 feed, minimum versions, immutable URLs, byte counts, SHA-256s, SELF plugins, exact ZIP payloads, blank account examples, auth guides and notification companions.');
  return feeds;
}
const server = http.createServer((request, response) => {
  try {
    const relative = decodeURIComponent(new URL(request.url, 'http://localhost').pathname).replace(/^\/+/, '');
    if (!isPublic(relative)) { response.writeHead(404).end(); return; }
    let file = local(relative);
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = local(path.join(relative, 'index.html'));
    if (!fs.existsSync(file)) { response.writeHead(404).end(); return; }
    response.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' })[path.extname(file)] || 'application/octet-stream');
    fs.createReadStream(file).on('error', () => response.destroy()).pipe(response);
  } catch { response.writeHead(400).end(); }
});
async function checkWidths(page, label) {
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 950 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), label + ' fits ' + width);
  }
}
async function main() {
  const feeds = checkFeeds();
  if (process.argv.includes('--feeds-only')) return;
  const { chromium } = require(path.join(site, 'node_modules/playwright'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.request().resourceType() === 'media' ? route.abort() : route.continue();
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>External request blocked by test</title>' });
    });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    for (const product of products) {
      const { id, binary } = product, feed = feeds.get(id);
      await page.goto(origin + '/console/products/' + id + '/');
      const labels = (await page.locator('.product-heading, .price-label').allTextContents()).join(' ');
      assert.ok(labels.includes(feed.version) && /Beta/i.test(labels), id + ' release labels match its Beta feed: ' + labels);
      const releasePath = '/console/downloads/' + id + '/' + feed.version + '/' + feed.sha256.slice(0, 12) + '/';
      const direct = page.locator('.purchase-card a[href="' + releasePath + binary + '.sprx"]');
      const zip = page.locator('.purchase-card a[href="' + releasePath + binary + '-PS4.zip"]');
      assert.equal(await direct.count(), 1); assert.equal(await zip.count(), 1);
      assert.match(await zip.innerText(), /ZIP/i);
      assert.equal(await direct.getAttribute('download'), binary + '.sprx');
      assert.equal(await zip.getAttribute('download'), binary + '-PS4.zip');
      const expectedPrefix = '/console/downloads/' + id + '/' + feed.version + '/' + feed.sha256.slice(0, 12) + '/';
      const directHref = await direct.getAttribute('href'), zipHref = await zip.getAttribute('href');
      assert.equal(new URL(directHref, origin).pathname, expectedPrefix + binary + '.sprx');
      assert.equal(new URL(zipHref, origin).pathname, expectedPrefix + binary + '-PS4.zip');
      assert.equal(digest(bytesFor(directHref, origin)), feed.sha256);
      assert.equal(digest(bytesFor(zipHref, origin)), feed.zip.sha256, id + ' website/feed ZIPs are identical');
      checkPackage(product, feed, bytesFor(zipHref, origin));
      const pending = page.waitForEvent('download'); await zip.click(); const download = await pending;
      assert.equal(download.suggestedFilename(), binary + '-PS4.zip');
      assert.equal(digest(fs.readFileSync(await download.path())), feed.zip.sha256, id + ' real local download matches its feed');
      await checkWidths(page, id + ' product');
      if (id === 'r6') {
        const compatibility = feeds.get('r6-0371'), block = page.locator('[data-r6-compat]');
        assert.equal(await block.count(), 1); assert.equal(await block.isVisible(), true);
        assert.ok((await block.innerText()).includes('03.71'));
        const expected = '/console/downloads/r6/' + compatibility.version + '/' + compatibility.sha256.slice(0, 12) + '/';
        assert.equal(await block.locator('a[download$=".sprx"]').getAttribute('href'), expected + 'ScoobyR6.sprx');
        assert.equal(await block.locator('a[download$=".zip"]').getAttribute('href'), expected + 'ScoobyR6-PS4.zip');
      }
      if (process.env.SCOOBY_RELEASE_SCREENSHOTS) {
        fs.mkdirSync(process.env.SCOOBY_RELEASE_SCREENSHOTS, { recursive: true });
        await page.setViewportSize({ width: 1440, height: 1100 });
        await page.locator('.purchase-card').screenshot({ path: path.join(process.env.SCOOBY_RELEASE_SCREENSHOTS, id + '-card.png') });
      }
    }
    await page.goto(origin + '/console/products/rdr2/');
    const trigger = page.locator('[data-payment-open]').first(), modal = page.locator('#paymentModal'), close = modal.locator('[data-payment-close]');
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 850 }); await trigger.focus(); await page.keyboard.press('Enter');
      await page.waitForFunction(() => getComputedStyle(document.querySelector('#paymentModal .payment-modal-content')).opacity === '1');
      assert.equal(await modal.getAttribute('aria-hidden'), 'false');
      const bounds = await modal.locator('.payment-modal-content').boundingBox();
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.y >= 0 && bounds.y + bounds.height <= 850);
      assert.equal(await close.evaluate(element => element === document.activeElement), true);
      await page.keyboard.press('Escape'); assert.equal(await modal.isVisible(), false);
      assert.equal(await trigger.evaluate(element => element === document.activeElement), true);
    }
    await page.goto(origin + '/download/#console');
    assert.equal(await page.locator('.console-download a[download$="-PS4.zip"]').count(), products.length);
    for (const { id, binary } of products) {
      const feed = feeds.get(id), zip = page.locator('.console-download a[download="' + binary + '-PS4.zip"]');
      assert.equal(await zip.count(), 1);
      assert.equal(digest(bytesFor(await zip.getAttribute('href'), origin)), feed.zip.sha256, id + ' download hub matches the feed');
    }
    await checkWidths(page, 'download hub');
    await page.goto(origin + '/console/');
    for (const { id } of products) {
      const card = page.locator('.catalog-card[href="/console/products/' + id + '/"]');
      assert.equal(await card.count(), 1);
      const status = await card.locator('.catalog-status').innerText();
      assert.match(status, /Beta/i); assert.doesNotMatch(status, /coming soon|online/i);
      assert.ok(await card.evaluate(element => {
        let before = element.parentElement.previousElementSibling;
        while (before && !before.matches('.products-label')) before = before.previousElementSibling;
        return !before || !/coming soon/i.test(before.textContent);
      }), id + ' Beta card is outside the Coming Soon group');
    }
    await checkWidths(page, 'console catalogue');
    // Preserve existing setup-guide/mobile coverage without constraining unrelated artwork placeholders.
    for (const id of ['rdr2', 'overwatch', 'r6']) {
      const feed = feeds.get(id);
      await page.goto(origin + '/guides/ps4/' + id + '/'); assert.equal(await page.locator('h1').count(), 1);
      const text = await page.locator('main').innerText();
      assert.ok(text.includes(feed.title_id) && text.includes('/data/GoldHEN/plugins/') && text.includes(feed.product + '.sprx'));
      assert.ok(text.includes('R1') && text.includes('Square') && text.includes('X:') && text.includes('O:'));
      assert.equal(await page.locator('#premium').count(), id === 'rdr2' ? 1 : 0);
      if (id === 'rdr2') assert.ok(text.includes('/data/Scooby/account.json') && text.includes('without sending a PS4 installation ID') && text.includes('CUSA03041'));
      else assert.ok(text.includes('free-only'));
      await checkWidths(page, id + ' guide');
      if (process.env.SCOOBY_RELEASE_SCREENSHOTS) {
        await page.setViewportSize({ width: 390, height: 950 });
        await page.screenshot({ path: path.join(process.env.SCOOBY_RELEASE_SCREENSHOTS, id + '-guide-mobile.png'), fullPage: true });
      }
    }
    await page.goto(origin + '/guides/#console');
    assert.equal(await page.locator('#catalog-console-view').isVisible(), true);
    for (const id of ['rdr2', 'r6', 'overwatch']) assert.equal(await page.locator('#catalog-console-view a[href="/guides/ps4/' + id + '/"]').count(), 1);
    await page.locator('#console-game-filter').fill('overwatch');
    assert.equal(await page.locator('#console-guide-count').innerText(), '1 guide');
    assert.equal(await page.locator('a[href="/guides/ps4/overwatch/"]').isVisible(), true);
    assert.deepEqual(errors, []); await context.close();
    console.log('PASS: all five Beta product/download/catalogue pages, exact feed-linked local ZIP downloads, responsive desktop/mobile layouts, preserved RDR2 purchase dialog and existing PS4 setup-guide/filter checks.');
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { if (server.listening) server.close(); });
