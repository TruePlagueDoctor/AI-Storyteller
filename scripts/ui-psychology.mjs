import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startStack } from '../test/harness.js';
import { reply, call } from '../test/fake-llm.js';

const browser = await chromium.launch({ executablePath: process.env.UI_CHROMIUM_PATH || undefined });
try {
  for (const width of [390, 1400]) {
    const stack = await startStack();
    try {
      const page = await browser.newPage({ viewport: { width, height: 850 } });
      page.setDefaultTimeout(6000);
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      stack.handlers.other = body => body.messages[0].content.includes('JSON-массив')
        ? reply(JSON.stringify([
          { feeling: 'Мне неловко.', action: 'Смотрю на ценник.', speech: 'Сколько с меня?' },
          { action: 'Улыбаюсь.', speech: 'Назовите цену.' }, { action: 'Киваю.' },
        ])) : reply('{"pride":85,"speech":"Лаконично"}');
      await page.goto(stack.base);
      await page.click('#startBtn');
      await page.waitForSelector('.entry.narrator');
      await page.click('#settingsBtn');
      await page.click('[data-target="set-rules"]');
      await page.check('#perceptionInput');
      await page.check('#psychologyInput');
      await page.click('#settingsSave');
      await page.waitForSelector('#settingsModal', { state: 'hidden' });
      if (width < 600) await page.click('#sheetToggle');
      await page.click('#charEditBtn');
      await page.fill('#charPersona', 'Гордый купец');
      await page.click('#heroPersonality > summary');
      await page.click('#fillProfile');
      await page.waitForFunction(() => document.getElementById('heroSpeech').value === 'Лаконично');
      await page.click('#charSave');
      await page.waitForSelector('#charModal', { state: 'hidden' });
      if (width < 600) await page.click('#sheetClose');
      assert.equal(await page.isChecked('#preserveSpeech'), false);
      await page.fill('#input', '«Сколько это стоит?»');
      await page.click('#suggestLine');
      await page.click('#heroLines button:nth-of-type(2)');
      assert.equal(await page.inputValue('#input'), 'Улыбаюсь. «Назовите цену.»');
      await page.check('#preserveSpeech');
      await page.click('#suggestLine');
      await page.click('#heroLines button:first-of-type');
      assert.equal(await page.inputValue('#input'), 'Мне неловко. Смотрю на ценник. «Назовите цену.»');
      await page.selectOption('#reactionMode', 'silent');
      assert.equal(await page.isVisible('#preserveSpeech'), false);
      await page.click('#suggestLine');
      await page.click('#heroLines button:first-of-type');
      assert.equal(await page.inputValue('#input'), 'Мне неловко. Смотрю на ценник.');
      await page.selectOption('#reactionMode', 'speech');
      await page.click('#suggestLine');
      await page.click('#heroLines button:nth-of-type(2)');
      assert.equal(await page.inputValue('#input'), '«Назовите цену.»');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      const saved = (await stack.api('GET', '/api/state')).data;
      assert.equal(saved.characters[0].profile.pride, 85);
      assert.ok(saved.psychology && saved.perception);
      assert.equal(saved.log.filter(e => e.role === 'narrator').length, 1);
      let first = true;
      stack.handlers.narrator = () => {
        if (!first) return reply('Купец смеётся над твоей одеждой.');
        first = false;
        return reply('', [call('emotional_event', { event: 'insult', source: 'Купец', reason: 'Насмешка', severity: 3 })]);
      };
      await page.click('#sendBtn');
      await page.waitForFunction(() => document.getElementById('heroMood').textContent.includes('Гнев'));
      if (width < 600) await page.click('#sheetToggle');
      await page.locator('#heroMood summary').first().click();
      await page.locator('#heroMood button').first().click();
      await page.waitForFunction(() => !document.getElementById('heroMood').textContent.includes('Гнев'));
      assert.deepEqual(errors, []);
      console.log(width, 'OK');
      await page.close();
    } finally { stack.stop(); }
  }
} finally { await browser.close(); }
