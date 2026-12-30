import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeState, hero } from './helpers.js';
import { call, installFakeFetch, reply } from './fake-llm.js';
import { executeTool } from '../src/tools.js';
import { syncNarration, syncWorthwhile, sheetForSync } from '../src/sync.js';
import { storyRequestParts } from '../src/narrator.js';

const record = (type, name, extra = {}) => ({ type, name, ...extra });
const block = (...args) => call('block', record(...args));
const turn = (state, narration) => syncNarration({ state, narration, apiKey: 'test' });

test('короткий ход учитывается по результату и действию игрока', () => {
  const s = makeState();
  for (const text of ['Ты отдал ключ.', 'Кровотечение остановилось.', 'Голод прошёл.', 'Ты выспался.']) {
    assert.equal(syncWorthwhile(s, text), true, text);
  }
  assert.equal(syncWorthwhile(s, 'Тихо.'), false);
  assert.equal(syncWorthwhile(s, 'Долгий ответ закончился, и наступила тишина над площадью.'), false);
  s.messages.push({ role: 'user', content: 'Отдаю ключ.' });
  assert.equal(syncWorthwhile(s, 'Он кивает.'), true);
});

test('три хода: создание, расход и изменение, снятие после неполного учёта', async () => {
  const s = makeState();
  const fake = installFakeFetch([
    reply('', [block('item', 'Бинт', { value: '2' }), block('status', 'Кровотечение', { description: 'Порез на предплечье' })]),
    reply('', [block('item', 'Бинт', { value: '1' }), block('status', 'Кровотечение', { value: 'слабое' })]),
    reply('', [block('stat', 'Здоровье', { value: '9', max: 10 }), block('item', 'Фляга')]),
    reply('', [block('status', 'Кровотечение', { action: 'remove' }), block('item', 'Бинт', { action: 'remove' })]),
  ]);
  try {
    assert.equal((await turn(s, 'Ты получил два бинта. Рука кровоточит.')).status, 'done');
    assert.match(sheetForSync(hero(s)), /Порез на предплечье/);
    assert.equal((await turn(s, 'Ты использовал бинт. Кровотечение ослабло.')).status, 'done');
    assert.equal(hero(s).blocks.length, 2);
    assert.match(Object.values(storyRequestParts(s)).join(' '), /Кровотечение.*слабое.*Порез на предплечье/);
    const result = await turn(s, 'Ушёл последний бинт. Кровотечение остановилось.');
    assert.equal(result.status, 'done');
    assert.equal(fake.requests.length, 4);
    const hint = fake.requests.at(-1).messages.at(-1).content;
    assert.match(hint, /без изменений item «Бинт»/);
    assert.match(hint, /без изменений status «Кровотечение»/);
    assert.match(hint, /Здоровье 9\/10/);
    assert.deepEqual(hero(s).blocks.map(b => b.name), ['Здоровье', 'Фляга']);
  } finally { fake.restore(); }
});

test('сверка не удаляет автоматически, сохраняет замки и чужую линию', async () => {
  const s = makeState();
  hero(s).blocks.push(record('status', 'Голоден'), record('item', 'Хлеб', { locked: true }));
  s.characters.push({ id: 'other', name: 'Лия', present: false, blocks: [record('item', 'Ключ')] });
  const before = structuredClone(s.characters);
  const fake = installFakeFetch([reply('', [call('nothing', {})]), reply('', [call('nothing', {})])]);
  try {
    const result = await turn(s, 'Путник отдал ключ и съел последний хлеб. Голод прошёл у путника.');
    assert.equal(result.status, 'done');
    assert.equal(fake.requests.length, 2);
    assert.doesNotMatch(fake.requests[1].messages.at(-1).content, /без изменений item/);
    assert.deepEqual(s.characters, before);
  } finally { fake.restore(); }
});

test('неизвестное действие не создаёт дубликат, delete не превращается в set', () => {
  const s = makeState();
  const run = (action, name) => executeTool('block', record('item', name, { action }), s);
  run('set', 'Фляга');
  assert.match(run('update', 'Бутылка'), /Ошибка/);
  assert.match(run('discard', 'Ключ'), /Ошибка/);
  assert.equal(hero(s).blocks.length, 1);
  assert.match(run('delete', 'Фляга'), /Удалён/);
  assert.equal(hero(s).blocks.length, 0);
});

test('проза вместо вызовов не мешает перепроверить исчезновение эффекта', async () => {
  const s = makeState();
  hero(s).blocks.push(record('status', 'Проклятие луны'));
  const fake = installFakeFetch([reply('Изменений нет.'), reply('', [block('status', 'Проклятие луны', { action: 'remove' })])]);
  try {
    assert.equal((await turn(s, 'Проклятие луны исчезло.')).status, 'done');
    assert.deepEqual(hero(s).blocks, []);
  } finally { fake.restore(); }
});
