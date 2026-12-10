// Проверка интерфейса в настоящем браузере: сервер с поддельной моделью,
// Playwright проходит основные действия и ловит ошибки в консоли.
// Запуск: npm run test:ui   (нужен Playwright: npm i -D playwright && npx playwright install chromium)
// Скриншоты — в папку, указанную в UI_SHOTS (по умолчанию не сохраняются).
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { startStack } from '../test/harness.js';
import { reply, call } from '../test/fake-llm.js';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch {
  console.log('Playwright не установлен — проверка интерфейса пропущена.\nУстановить: npm i -D playwright && npx playwright install chromium');
  process.exit(0);
}

const shots = process.env.UI_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const errors = [];
const step = (name) => console.log('  •', name);

const stack = await startStack();
stack.handlers.sync = () => reply('', [
  call('block', { type: 'stat', name: 'Здоровье', value: '8', max: 10 }),
  call('block', { type: 'item', name: 'Фляга' }),
  call('npc', { name: 'Ольт', attitude: 'насторожен', description: 'Стражник у ворот', wants: 'спокойной смены', voice_sample: 'Чего надо?', competence: 'профессионал', skills: ['стража'] }),
  call('scene', { location: 'Городские ворота', present: ['Ольт'], elapsed_minutes: 5 }),
  call('event', { type: 'debt', text: 'Ян должен Ольту пять монет', participants: ['Ян', 'Ольт'] }),
  call('block', { type: 'ability', name: 'Фехтование', value: 'опытный' }),
  call('block', { type: 'status', name: 'Отравлен' }),
  call('thread', { action: 'open', title: 'Попасть в город' }),
]);
const browser = await chromium.launch({ executablePath: process.env.UI_CHROMIUM_PATH || undefined });
try {
  for (const viewport of [{ width: 1400, height: 900, name: 'desktop' }, { width: 390, height: 844, name: 'mobile' }]) {
    console.log(`Экран ${viewport.name}:`);
    if (viewport.name === 'mobile') await stack.api('POST', '/api/reset');
    const page = await browser.newPage({ viewport });
    let aborting = false; // прерванный ход честно отвечает 502 — браузер пишет это в консоль
    let duplicating = false; // «такое имя уже есть» — ответ 409, тоже попадает в консоль
    page.on('console', (m) => { if (m.type() === 'error' && !(aborting && /502/.test(m.text())) && !(duplicating && /409/.test(m.text()))) errors.push(`[${viewport.name}] console: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`[${viewport.name}] ${e.message}`));
    await page.goto(stack.base + '/');
    await page.waitForSelector('#startBtn', { state: 'visible' });
    const version = await page.evaluate(() => document.title);
    step(`страница открылась (${version})`);

    await page.click('#startBtn');
    await page.waitForSelector('.entry.narrator');
    step('вступление пришло');

    stack.handlers.narrator = () => reply('Ольт смотрит на бумаги и кивает: «Проходи».');
    await page.fill('#input', 'Показываю бумаги');
    await page.press('#input', 'Enter');
    await page.waitForFunction(() => document.querySelectorAll('.entry.narrator').length === 2);
    step('ход игрока отыгран');

    stack.handlers.narrator = () => reply('Ольт хмурится: «Подделка», — и рвёт бумаги.');
    await page.click('.regen-btn:not(.swipe)');
    await page.waitForSelector('.swipe-count');
    step('регенерация дала второй вариант');
    await page.click('.regen-btn.swipe >> nth=0');
    await page.waitForFunction(() => /Проходи/.test(document.querySelector('.entry.narrator:last-of-type')?.textContent || document.body.textContent));
    step('свайп вернул прежний вариант');

    // Alt+← — к прежнему варианту и Alt+→ обратно.
    await page.keyboard.press('Alt+ArrowRight');
    await page.waitForFunction(() => /Подделка/.test(document.body.textContent));
    await page.keyboard.press('Alt+ArrowLeft');
    await page.waitForFunction(() => /Проходи/.test(document.body.textContent));
    step('варианты листаются клавишами');

    // Черновик переживает перезагрузку.
    await page.fill('#input', 'Черновик моего хода');
    await page.waitForTimeout(400);
    await page.reload();
    await page.waitForSelector('.entry.narrator');
    if (await page.inputValue('#input') !== 'Черновик моего хода') errors.push(`[${viewport.name}] черновик не сохранился`);
    await page.fill('#input', '');
    step('черновик пережил перезагрузку');
    await page.focus('#input');
    await page.keyboard.press('ArrowUp');
    await page.waitForSelector('.entry.editing');
    await page.click('.entry.editing .btn.ghost');
    step('↑ открывает правку своей реплики');

    // Поиск: Ctrl+K, находит, Enter прыгает к реплике, Esc закрывает окно.
    await page.keyboard.press('Control+k');
    await page.waitForSelector('#searchModal:not([hidden])');
    await page.fill('#searchInput', 'бумаги');
    await page.waitForSelector('.search-hit');
    await page.press('#searchInput', 'Enter');
    await page.waitForSelector('.entry.found');
    await page.keyboard.press('Control+k');
    await page.keyboard.press('Escape');
    if (!(await page.isHidden('#searchModal'))) errors.push(`[${viewport.name}] Esc не закрыл поиск`);
    step('поиск находит и переходит к реплике');

    if (viewport.name === 'mobile') { await page.click('#sheetToggle'); await page.waitForTimeout(300); }
    for (const tab of ['tabNpcs', 'tabLore', 'tabThreads', 'tabEvents', 'tabHeroes']) await page.click('#' + tab);
    // Кодекс: новая статья-существо, поля раздела, ✨ выжимка, фильтр по разделу.
    await page.click('#tabLore');
    await page.click('#loreAddBtn');
    await page.fill('#loreTitle', 'Упыри');
    await page.selectOption('#loreKind', 'creature');
    await page.waitForSelector('#loreKindFields [data-field="weaknesses"]');
    if (await page.isVisible('#loreRelationsField')) errors.push(`[${viewport.name}] у существа видно поле отношений народов`);
    await page.fill('#loreKindFields [data-field="weaknesses"]', 'огонь');
    await page.selectOption('#loreKindFields [data-field="danger"]', '3');
    await page.fill('#loreContent', 'Ночные трупоеды.');
    stack.handlers.other = () => reply('Ночные трупоеды, боятся огня.');
    await page.click('#loreBriefFill');
    await page.waitForFunction(() => document.querySelector('#loreBrief').value.length > 0);
    await page.click('#loreSave');
    await page.waitForSelector('#loreList .lore.kind-creature .lore-danger');
    await page.click('#codexFilter .codex-chip >> text=Бестиарий');
    step('кодекс: статья, поля раздела, ✨ выжимка');
    await page.click('#loreList .lore.kind-creature');
    await page.waitForSelector('#codexViewModal:not([hidden])');
    if (!/огонь/.test(await page.textContent('#codexViewBody'))) errors.push(`[${viewport.name}] в статье кодекса нет полей`);
    stack.handlers.other = () => reply('ghoul, undead, graveyard, night, full body');
    await page.click('#codexViewBody .codex-art-tools .codex-tool >> nth=0');
    await page.waitForSelector('#codexViewBody .codex-frame.has-image');
    step('иллюстрация статьи рисуется');
    await page.click('#codexViewEdit');
    await page.waitForSelector('#loreModal:not([hidden])');
    if (await page.inputValue('#loreKindFields [data-field="weaknesses"]') !== 'огонь') errors.push(`[${viewport.name}] поле статьи не сохранилось`);
    await page.click('#loreCancel');
    step('вкладки панели переключаются');
    await page.click('#tabNpcs');
    await page.click('#npcList .npc >> nth=0');
    await page.click('#npcList [data-act="view"]');
    await page.waitForSelector('#npcViewModal:not([hidden])');
    const npcSecs = await page.$$eval('#npcViewBody .dossier-section > h3', (h) => h.map((x) => x.textContent));
    if (!npcSecs.includes('Кто это')) errors.push(`[${viewport.name}] в досье НПС нет «Кто это»: ${npcSecs.join(', ')}`);
    await page.click('#npcViewEdit');
    await page.waitForSelector('#npcModal:not([hidden])');
    await page.keyboard.press('Escape');
    step('досье НПС для чтения и переход к правке');
    if (!/профессионал · стража/.test(await page.textContent('#npcList .npc-competence').catch(() => ''))) errors.push(`[${viewport.name}] в карточке НПС нет умелости`);
    if (shots) await page.screenshot({ path: join(shots, `${viewport.name}-npcs.png`), fullPage: false });
    await page.click('#tabHeroes');
    await page.click('#dossierBtn');
    await page.waitForSelector('#dossierModal:not([hidden])');
    const sections = await page.$$eval('#dossierBody .dossier-section > h3', (h) => h.map((x) => x.textContent));
    for (const want of ['Внешность', 'Состояние', 'Характеристики', 'Навыки', 'Снаряжение']) {
      if (!sections.includes(want)) errors.push(`[${viewport.name}] в досье нет раздела «${want}»: ${sections.join(', ')}`);
    }
    await page.click('#dossierClose');
    step('досье героя открывается');
    await page.click('#charEditBtn');
    await page.waitForSelector('#charModal:not([hidden])');
    await page.click('#charModal .lock-btn[data-lock="race"]');
    await page.click('#charSave');
    await page.waitForSelector('#charModal', { state: 'hidden' });
    const heroLocks = await page.evaluate(() => fetch('/api/state').then((r) => r.json()).then((d) => d.characters[0].locked));
    if (!heroLocks.includes('race')) errors.push(`[${viewport.name}] замок расы героя не сохранился: ${JSON.stringify(heroLocks)}`);
    await page.click('#charEditBtn');
    await page.waitForSelector('#charModal:not([hidden])');
    if ((await page.textContent('#charModal .lock-btn[data-lock="race"]')) !== '🔒') errors.push(`[${viewport.name}] замок расы не показан закрытым`);
    await page.click('#charModal .lock-btn[data-lock="race"]');
    await page.click('#charSave');
    await page.waitForSelector('#charModal', { state: 'hidden' });
    step('замки полей героя сохраняются');
    if (viewport.name === 'mobile') await page.click('#sheetClose').catch(() => {});

    await page.click('#diagBtn');
    await page.waitForSelector('#diagModal:not([hidden])');
    await page.click('#diagPrompt');
    await page.waitForSelector('.pb-row');
    step('состав промта показывается');
    await page.click('#diagClose');

    await page.click('#settingsBtn');
    await page.waitForSelector('#settingsModal:not([hidden])');
    if (await page.textContent('.settings-nav button.active') !== 'Модели') errors.push(`[${viewport.name}] при открытии настроек подсвечен не первый раздел`);
    await page.click('.settings-nav button[data-target="set-images"]');
    await page.waitForFunction(() => document.querySelector('.settings-nav button.active')?.dataset.target === 'set-images');
    step('разделы настроек переключаются');
    await page.click('#settingsCancel');
    await page.click('#slotsBtn');
    await page.waitForSelector('#slotsModal:not([hidden])');
    await page.click('#backupsBox > summary');
    await page.waitForSelector('#backupList .backup');
    step('резервные копии видны');
    await page.click('#slotsClose');
    step('настройки и список историй открываются');
    // Список заезженных оборотов в настройках: заполнен по умолчанию и уходит на сервер при сохранении.
    const cliches = (await stack.api('GET', '/api/state')).data.clichePhrases || [];
    if (!cliches.length) errors.push(`[${viewport.name}] список заезженных оборотов пуст по умолчанию`);
    if (!(await page.$('#clicheInput'))) errors.push(`[${viewport.name}] в настройках нет поля заезженных оборотов`);

    // Темп истории: по умолчанию спокойный, переключается и сохраняется.
    await page.click('#settingsBtn');
    await page.waitForSelector('#settingsModal:not([hidden])');
    await page.click('.settings-nav button[data-target="set-story"]').catch(() => {});
    if (!(await page.$('#paceSeg .seg.active[data-value="calm"]'))) errors.push(`[${viewport.name}] темп по умолчанию не «спокойный»`);
    await page.click('#paceSeg .seg[data-value="driven"]');
    if (shots) await page.screenshot({ path: join(shots, `${viewport.name}-pace.png`), fullPage: false });
    await page.click('#settingsSave');
    await page.waitForSelector('#settingsModal', { state: 'hidden' });
    if ((await stack.api('GET', '/api/state')).data.pace !== 'driven') errors.push(`[${viewport.name}] темп не сохранился`);
    await stack.api('POST', '/api/settings', { pace: 'calm' });
    step('темп истории: спокойный по умолчанию, переключается');

    await page.click('#settingsBtn');
    await page.waitForSelector('#settingsModal:not([hidden])');
    await page.click('.settings-nav button[data-target="set-rules"]');
    if (await page.inputValue('#influenceModeInput') !== 'author') errors.push(`[${viewport.name}] влияние включено без выбора игрока`);
    await page.selectOption('#influenceModeInput', 'control');
    await page.click('#settingsSave');
    await page.waitForSelector('#settingsModal', { state: 'hidden' });
    if ((await stack.api('GET', '/api/state')).data.influenceMode !== 'control') errors.push(`[${viewport.name}] режим влияния не сохранился`);
    await page.click('#settingsBtn');
    await page.waitForSelector('#settingsModal:not([hidden])');
    if (await page.inputValue('#influenceModeInput') !== 'control') errors.push(`[${viewport.name}] режим влияния не восстановился в настройках`);
    await page.click('#settingsCancel');
    await stack.api('POST', '/api/settings', { influenceMode: 'author' });
    step('влияние на героя: выбор режима сохраняется');


    // Характеристики и навыки: полоска на листе, редактор героя, досье, список навыков в настройках.
    const skHero = (await stack.api('GET', '/api/state')).data;
    await page.evaluate(() => openCharModal(activeChar()));
    await page.waitForSelector('#charModal:not([hidden])');
    await page.fill('#charAttrs input[data-attr="dex"]', '5');
    await page.click('#charSave');
    await page.waitForSelector('#charModal', { state: 'hidden' });
    const skAfter = (await stack.api('GET', '/api/state')).data.characters.find((c) => c.id === skHero.activeCharacterId);
    if (skAfter.attrs.dex !== 5 || !skAfter.attrsSet) errors.push(`[${viewport.name}] характеристика из редактора героя не сохранилась`);
    await stack.api('POST', `/api/characters/${skAfter.id}/blocks`, { type: 'ability', name: 'Взлом замков', value: 'опытный' });
    await stack.api('POST', `/api/characters/${skAfter.id}/blocks`, { type: 'ability', name: 'Дар медиума', value: 'ученик' });
    await page.evaluate(async () => { applyState(await api('/api/state')); openDossier(); });
    await page.waitForSelector('#dossierModal:not([hidden]) .attr-cell');
    if (await page.evaluate(() => document.querySelectorAll('#sheet .attr-chip').length) !== 5) errors.push(`[${viewport.name}] на листе нет пяти характеристик`);
    const dossierText = await page.textContent('#dossierBody');
    if (!/Навыки/.test(dossierText) || !/Взлом/.test(dossierText) || !/Особые таланты/.test(dossierText) || !/Дар медиума/.test(dossierText)) errors.push(`[${viewport.name}] в досье нет навыков или талантов`);
    if (/Взлом замков/.test(dossierText)) errors.push(`[${viewport.name}] умение не легло на навык из списка`);
    if (shots) await page.screenshot({ path: join(shots, `${viewport.name}-skills.png`), fullPage: false });
    await page.keyboard.press('Escape');
    await page.click('#settingsBtn');
    await page.waitForSelector('#settingsModal:not([hidden])');
    await page.click('.settings-nav button[data-target="set-rules"]');
    const listText = await page.inputValue('#skillCatalogInput');
    if (!/Скрытность — Ловкость/.test(listText)) errors.push(`[${viewport.name}] в настройках нет списка навыков`);
    await page.fill('#skillCatalogInput', listText.replace('Взлом —', 'Вскрытие —'));
    await page.click('#settingsSave');
    await page.waitForSelector('#settingsModal', { state: 'hidden' });
    const renamed = (await stack.api('GET', '/api/state')).data;
    if (!renamed.characters.find((c) => c.id === skAfter.id).blocks.some((b) => b.name === 'Вскрытие' && b.skill === 'lockpick')) errors.push(`[${viewport.name}] переименование навыка не дошло до листа героя`);
    await stack.api('POST', '/api/settings', { skillCatalogText: listText });
    step('характеристики и навыки: лист, редактор героя, досье, список в настройках');

    // Правки v59: «Заново» ушло из шапки в список историй; на телефоне место и время — строкой над лентой.
    if (await page.$('#resetBtn')) errors.push(`[${viewport.name}] кнопка «Заново» осталась в шапке`);
    if (!(await page.$('#slotList .slot.active [data-act="reset"]'))) errors.push(`[${viewport.name}] в списке историй нет «начать заново» у текущей`);
    const strip = await page.evaluate(() => { const e = document.getElementById('sceneStrip'); return { shown: getComputedStyle(e).display !== 'none', text: e.textContent }; });
    if (strip.shown !== (viewport.width <= 900)) errors.push(`[${viewport.name}] строка сцены: показана=${strip.shown}`);
    if (!/Городские ворота · день 1/.test(strip.text)) errors.push(`[${viewport.name}] в строке сцены нет места и времени: ${strip.text}`);
    step('«заново» в списке историй, строка сцены');

    // «Играет сам»: галочка в редакторе НПС, после хода под ответом — что персонаж решил.
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    const npcId = (await stack.api('GET', '/api/state')).data.npcs[0].id;
    await page.evaluate((id) => openNpcModal(app.npcs.find((n) => n.id === id)), npcId);
    await page.waitForSelector('#npcModal:not([hidden])');
    await page.check('#npcSelf');
    await page.click('#npcSave');
    await page.waitForSelector('#npcModal', { state: 'hidden' });
    if (!(await stack.api('GET', '/api/state')).data.npcs[0].self) errors.push(`[${viewport.name}] отметка «играет сам» не сохранилась`);
    await page.fill('#input', 'Ольт, что там за стеной?');
    await page.press('#input', 'Enter');
    await page.waitForSelector('.fx-voice', { timeout: 15000 });
    await page.click('.fx-voice summary >> nth=-1');
    if (!/Бумаги покажи/.test(await page.textContent('.fx-voice >> nth=-1'))) errors.push(`[${viewport.name}] решение персонажа не показано под ответом`);
    await page.evaluate(() => toast('Проверка уведомления: оно не должно закрывать текст истории'));
    const cover = await page.evaluate(() => {
      const t = document.getElementById('toast').getBoundingClientRect();
      return [...document.querySelectorAll('.entry.narrator, .entry.player')].filter((e) => {
        const r = e.getBoundingClientRect();
        return r.bottom > t.top && r.top < t.bottom && r.right > t.left && r.left < t.right;
      }).length;
    });
    if (viewport.width > 900 && cover) errors.push(`[${viewport.name}] уведомление закрывает реплики ленты: ${cover}`);
    if (shots) await page.screenshot({ path: join(shots, `${viewport.name}-voice.png`), fullPage: false });
    await stack.api('PUT', `/api/npcs/${npcId}`, { self: false });
    step('персонаж «играет сам»: отметка и решение под ответом');

    // Линии героев: новый герой «со своей историей» видит пустую ленту, прежние ходы — по кнопке «лента».
    const heroBefore = (await stack.api('GET', '/api/state')).data.activeCharacterId;
    await page.click('#addCharBtn').catch(() => page.evaluate(() => openCharModal(null)));
    await page.waitForSelector('#charModal:not([hidden])');
    const initialAttrs = await page.locator('#charAttrs input').evaluateAll((xs) => xs.map((x) => x.value));
    if (initialAttrs.join(',') !== '3,3,3,3,3') errors.push(`[${viewport.name}] характеристики новой героини: ${initialAttrs}`);
    await page.fill('#charAttrs input[data-attr="dex"]', '5');
    await page.fill('#charName', 'Мира');
    if (await page.isHidden('#charSeparateField')) errors.push(`[${viewport.name}] у нового героя нет выбора «своя отдельная история»`);
    await page.check('#charSeparate');
    await page.click('#charSave');
    await page.waitForSelector('#charModal', { state: 'hidden' });
    await page.waitForSelector('#emptyLog');
    const newAttrs = await page.evaluate(() => activeChar().attrs);
    if (newAttrs.dex !== 5 || ['str', 'int', 'wil', 'cha'].some((id) => newAttrs[id] !== 3)) errors.push(`[${viewport.name}] сохранены неверные характеристики новой героини`);
    if (!/У этого героя история ещё не начата/.test(await page.textContent('#emptyLog'))) errors.push(`[${viewport.name}] у новой героини не пустая лента`);
    if (!/лента: Мира/.test(await page.textContent('#scopeBtn'))) errors.push(`[${viewport.name}] нет кнопки ленты героя`);
    stack.handlers.narrator = () => reply('Мира сходит с корабля в порту. Над водой кричат чайки.');
    await page.click('#startBtn');
    await page.waitForFunction(() => document.querySelectorAll('.entry.narrator').length === 1 && !document.getElementById('thinkingEntry'));
    if (!(await page.$('.regen-bar'))) errors.push(`[${viewport.name}] у последнего ответа героини нет перегенерации`);
    await page.click('#scopeBtn');
    const all = await page.evaluate(() => ({ n: document.querySelectorAll('.entry.narrator').length, who: document.querySelectorAll('.entry[data-who]').length }));
    if (all.n < 3 || !all.who) errors.push(`[${viewport.name}] общая лента: ответов ${all.n}, подписанных чужих ${all.who}`);
    if (shots) await page.screenshot({ path: join(shots, `${viewport.name}-lines.png`), fullPage: false });
    // Назад к первому герою: его лента, без ходов Миры, и переиграть чужой последний ход нельзя.
    await page.evaluate((id) => switchChar(id), heroBefore);
    await page.waitForFunction(() => /лента: Герой/.test(document.getElementById('scopeBtn').textContent));
    const back = await page.evaluate(() => ({ text: document.getElementById('log').textContent, regen: Boolean(document.querySelector('.regen-bar')) }));
    if (/чайки/.test(back.text)) errors.push(`[${viewport.name}] в ленте первого героя видны ходы Миры`);
    if (back.regen) errors.push(`[${viewport.name}] предлагается переиграть ход другого героя`);
    const miraId = (await stack.api('GET', '/api/state')).data.characters.find((c) => c.name === 'Мира').id;
    await stack.api('DELETE', `/api/characters/${miraId}`);
    stack.handlers.narrator = () => reply('Ты стоишь у ворот. Стражник Ольт смотрит на тебя: «Чего надо?»'); // как по умолчанию — для следующего экрана
    step('линии героев: своя лента, общая по кнопке, чужой ход не переиграть');

    // Долгий ход: видно, что именно ждём, и его можно прервать — реплика остаётся «на повтор».
    await page.evaluate(() => { thinkingStopAfter = 3; });
    stack.handlers.narrator = () => new Promise(() => {}); // модель зависла
    await page.fill('#input', 'Жду развязки');
    await page.press('#input', 'Enter');
    await page.waitForSelector('#thinkingStage', { timeout: 15000 });
    if (!/пишет рассказчик · \d+ с/.test(await page.textContent('#thinkingStageText'))) errors.push(`[${viewport.name}] не видно, чего ждёт ход: ${await page.textContent('#thinkingStageText')}`);
    await page.waitForSelector('#thinkingStop:not([hidden])', { timeout: 15000 });
    if (shots) await page.screenshot({ path: join(shots, `${viewport.name}-waiting.png`), fullPage: false });
    aborting = true;
    await page.click('#thinkingStop');
    await page.waitForSelector('.fail-bar', { timeout: 15000 });
    if (!/Ход прерван/.test(await page.textContent('.fail-bar'))) errors.push(`[${viewport.name}] после прерывания нет пометки у реплики`);
    // Неотправленную реплику можно исправить: «Изменить» рядом с «Отправить снова», повтор уходит с новым текстом.
    await page.click('.fail-bar .fail-edit');
    await page.fill('.entry.editing .edit-area', 'Жду развязки у ворот');
    await page.click('.entry.editing .edit-bar .btn.primary');
    await page.waitForSelector('.fail-bar .retry-btn');
    let retried = '';
    stack.handlers.narrator = (body) => { retried = body.messages.at(-1).content; return reply('Ты стоишь у ворот. Стражник Ольт смотрит на тебя: «Чего надо?»'); };
    await page.click('.retry-btn');
    await page.waitForFunction(() => !document.querySelector('.fail-bar') && !document.getElementById('thinkingEntry'));
    if (!/Жду развязки у ворот/.test(retried)) errors.push(`[${viewport.name}] повтор ушёл со старым текстом: ${retried.slice(-80)}`);
    aborting = false;
    step('долгий ход: видно, чего ждём; прерывание, правка и повтор');

    // Кодекс «Магия и явления»: раздел с полями эффекта и механики; состояние с названием статьи берёт эффект из неё.
    await page.evaluate(() => openLoreModal(null));
    await page.waitForSelector('#loreModal:not([hidden])');
    await page.selectOption('#loreKind', 'magic');
    const magicFields = await page.$$eval('#loreKindFields [data-field]', (els) => els.map((e) => e.dataset.field));
    if (magicFields.join() !== 'group,effect,look,how,mech_roll,mech_tick,mech_turns') errors.push(`[${viewport.name}] поля раздела «Магия и явления»: ${magicFields.join()}`);
    await page.fill('#loreTitle', 'Руна голода');
    await page.fill('#loreKindFields [data-field="effect"]', 'Тянет силы каждый час');
    await page.fill('#loreKindFields [data-field="mech_roll"]', '−2');
    await page.click('#loreSave');
    await page.waitForSelector('#loreModal', { state: 'hidden' });
    const heroNow = (await stack.api('GET', '/api/state')).data;
    await stack.api('POST', `/api/characters/${heroNow.activeCharacterId}/blocks`, { type: 'status', name: 'Руна голода' });
    await page.reload();
    await page.waitForSelector('.entry.narrator');
    await page.click('#sheetToggle').catch(() => {});
    await page.click('#tabHeroes').catch(() => {});
    const sheet = await page.textContent('#sidebar');
    if (!/Руна голода/.test(sheet) || !/[-−]2 к броскам/.test(sheet)) errors.push(`[${viewport.name}] на листе нет эффекта руны из кодекса`);
    if (shots) await page.screenshot({ path: join(shots, `${viewport.name}-magic.png`), fullPage: false });
    // Группа: общая статья + разновидности сворачиваются в списке, в статье группы — ссылки на виды.
    const parentRes = await stack.api('POST', '/api/lore', { title: 'Лоно-руны', kind: 'magic', brief: 'Магия суккубов.' });
    const runeId = parentRes.data.lorebook.find((e) => e.title === 'Руна голода').id;
    const parentId = parentRes.data.lorebook.find((e) => e.title === 'Лоно-руны').id;
    await stack.api('PUT', `/api/lore/${runeId}`, { fields: { group: 'Лоно-руны', effect: 'Тянет силы каждый час', mech_roll: '−2' } });
    await page.reload();
    await page.waitForSelector('.entry.narrator');
    await page.click('#sheetToggle').catch(() => {});
    await page.click('#tabLore');
    if (!/Лоно-руны · 1/.test(await page.textContent('#panelLore .lore-group summary').catch(() => ''))) errors.push(`[${viewport.name}] разновидности не свернулись в группу`);
    await page.evaluate((id) => openCodexView(id), parentId);
    await page.waitForSelector('#codexViewModal:not([hidden])');
    if (!/Разновидности · 1[\s\S]*Руна голода/.test(await page.textContent('#codexViewBody'))) errors.push(`[${viewport.name}] в статье группы нет списка разновидностей`);
    if (shots) await page.screenshot({ path: join(shots, `${viewport.name}-group.png`), fullPage: false });
    await page.keyboard.press('Escape');
    await stack.api('DELETE', `/api/lore/${runeId}`);
    await stack.api('DELETE', `/api/lore/${parentId}`);
    step('кодекс «Магия и явления»: поля раздела, эффект состояния на листе');

    // Бестиарий: особый вариант свёрнут под типовым монстром, в статье типового — ссылки на особые виды.
    const typ = (await stack.api('POST', '/api/lore', { title: 'Волколак', kind: 'creature', brief: 'Оборотень.', fields: { danger: 3 } })).data.lorebook.find((e) => e.title === 'Волколак');
    const varId = (await stack.api('POST', '/api/lore', { title: 'Волколак-вожак', kind: 'creature', brief: 'Ведёт стаю.', fields: { group: 'Волколак' } })).data.lorebook.find((e) => e.title === 'Волколак-вожак').id;
    await page.reload();
    await page.waitForSelector('.entry.narrator');
    await page.click('#sheetToggle').catch(() => {});
    await page.click('#tabLore');
    if (!/Волколак · особые виды: 1/.test(await page.textContent('#panelLore .lore-group summary').catch(() => ''))) errors.push(`[${viewport.name}] особый вариант не свернулся под типовым`);
    await page.evaluate((id) => openCodexView(id), typ.id);
    await page.waitForSelector('#codexViewModal:not([hidden])');
    if (!/Особые виды · 1[\s\S]*Волколак-вожак/.test(await page.textContent('#codexViewBody'))) errors.push(`[${viewport.name}] в статье типового нет особых видов`);
    await page.evaluate((id) => openCodexView(id), varId);
    if (!/Особый вариант существа[\s\S]*Волколак/.test(await page.textContent('#codexViewBody'))) errors.push(`[${viewport.name}] в статье варианта нет ссылки на типового`);
    await page.keyboard.press('Escape');
    await stack.api('DELETE', `/api/lore/${varId}`);
    await stack.api('DELETE', `/api/lore/${typ.id}`);
    step('бестиарий: особые варианты существа');

    // Библиотека персонажей: сохранить НПС из досье, взять его же копией, убрать из библиотеки.
    const libNpc = (await stack.api('GET', '/api/state')).data.npcs[0];
    await page.keyboard.press('Escape');
    await page.evaluate((id) => openNpcView(id), libNpc.id);
    await page.waitForSelector('#npcViewModal:not([hidden])');
    await page.click('#npcViewToLibrary');
    await page.waitForFunction(() => /библиотек/i.test(document.getElementById('toast').textContent));
    await page.keyboard.press('Escape');
    await page.evaluate(() => openLibrary());
    await page.waitForSelector('#libraryList .lib-card');
    if (!(await page.textContent('#libraryList')).includes(libNpc.name)) errors.push(`[${viewport.name}] сохранённого персонажа нет в библиотеке`);
    if (shots) await page.screenshot({ path: join(shots, `${viewport.name}-library.png`), fullPage: false });
    duplicating = true;
    page.once('dialog', (d) => d.accept()); // такое имя уже есть в истории — «добавить ещё одного»
    await page.click('#libraryList .lib-card [data-act="npc"]');
    await page.waitForSelector('#libraryModal', { state: 'hidden' });
    const afterImport = (await stack.api('GET', '/api/state')).data.npcs.filter((n) => n.name === libNpc.name);
    if (afterImport.length !== 2) errors.push(`[${viewport.name}] копия из библиотеки не добавилась: ${afterImport.length}`);
    for (const extra of afterImport.filter((n) => n.id !== libNpc.id)) await stack.api('DELETE', `/api/npcs/${extra.id}`);
    for (const it of (await stack.api('GET', '/api/library')).data.items) await stack.api('DELETE', `/api/library/${it.id}`);
    duplicating = false;
    step('библиотека персонажей: сохранить, взять копией');

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 1) errors.push(`[${viewport.name}] горизонтальная прокрутка: лишние ${overflow}px`);
    await page.click('#toast').catch(() => {}); // щелчок убирает уведомление
    if (!(await page.evaluate(() => document.getElementById('toast').hidden))) errors.push(`[${viewport.name}] уведомление не убирается щелчком`);
    if (shots) await page.screenshot({ path: join(shots, `${viewport.name}.png`), fullPage: false });
    await page.close();
  }
} finally {
  await browser.close();
  stack.stop();
}
if (errors.length) {
  console.error('\nОШИБКИ:\n' + errors.join('\n'));
  process.exit(1);
}
console.log('\nИнтерфейс в порядке.');
