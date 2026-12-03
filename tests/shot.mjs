// quick screenshot helper: node tests/shot.mjs <url> <out.png> [mobile]
import { chromium, devices } from 'playwright-core';
const [url, out, mode] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = mode === 'mobile' ? await browser.newContext({ ...devices['Pixel 7'] }) : await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
const logs = [];
page.on('console', m => logs.push(m.type() + ': ' + m.text()));
page.on('pageerror', e => logs.push('PAGEERROR: ' + e.message));
await page.goto(url);
await page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 60000 }).catch(e => logs.push('timeout ready'));
await page.waitForTimeout(Number(process.env.WAIT || 2500));
if (process.env.EVAL) console.log(JSON.stringify(await page.evaluate(process.env.EVAL)));
await page.screenshot({ path: out });
console.log(logs.slice(0, 30).join('\n'));
await browser.close();
