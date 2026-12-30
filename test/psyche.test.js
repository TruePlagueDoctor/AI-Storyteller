import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeState, hero } from './helpers.js';
import { reply, call, installFakeFetch } from './fake-llm.js';
import { startStack } from './harness.js';
import { react, profile, moodModifier, perspective } from '../src/psyche.js';
import { statusRollMod, normalizeStatusCatalog } from '../src/statuses.js';
import { executeTool } from '../src/tools.js';
import { narrate } from '../src/narrator.js';
import { heroDraft } from '../src/hero-drafts.js';

const insult = { event: 'insult', source: 'Торговец', severity: 3, reason: 'Высмеял одежду', public: true };
const enabled = () => makeState({ psychology: true });

test('характер, физическое состояние и чувствительность к событиям меняют реакцию', () => {
  const count = (p, hungry) => {
    const s = enabled();
    hero(s).profile = profile(p);
    if (hungry) hero(s).blocks.push({ type: 'status', name: 'Голоден' });
    react(s, insult);
    return hero(s).feelings?.anger.value || 0;
  };
  assert.ok(count({ pride: 90 }) > count({ pride: 10 }));
  assert.ok(count({}, true) > count({}));
  assert.equal(count({ sensitivity: { insult: 0 } }), 0);
  assert.equal(profile({ pride: 200 }).pride, 100);
  assert.equal(perspective(makeState()), '');
});

test('выборочные эффекты, однократное течение времени и заблокированные часы', () => {
  const s = enabled();
  const c = hero(s);
  s.statusCatalog = normalizeStatusCatalog([{ name: 'Туман', minutes: 90, skills: ['Стрельба'], rollMod: -3 }]);
  c.blocks.push({ type: 'status', name: 'Туман' });
  assert.equal(statusRollMod(s.statusCatalog, c, 'стрельба').mod, -3);
  assert.equal(statusRollMod(s.statusCatalog, c, 'Знания').mod, 0);
  react(s, insult);
  const initial = c.feelings.anger.value;
  s.turn++;
  const advance = elapsed_minutes => executeTool('scene', { elapsed_minutes }, s);
  s.scene.locked = ['clock'];
  advance(120);
  assert.equal(c.feelings.anger.value, initial);
  s.scene.locked = [];
  advance(60);
  assert.equal(c.feelings.anger.value, initial - 12);
  assert.equal(c.blocks[0].minutesLeft, 30);
  advance(30);
  assert.equal(c.blocks.length, 0);
  advance(480);
  assert.deepEqual(c.feelings, {});
});

test('эмоции не навязывают штрафы в авторском режиме', () => {
  const s = enabled();
  hero(s).profile = { pride: 100, aggression: 100 };
  react(s, insult);
  const mod = skill => moodModifier(s, hero(s), skill).mod;
  assert.equal(mod('persuade'), 0);
  s.influenceMode = 'pressure';
  assert.equal(mod('persuade'), -2);
  assert.equal(mod('intimidate'), 2);
  assert.equal(mod('lore'), 0);
});

test('повтор события и ошибка модели не изменяют мир дважды', async () => {
  const s = enabled();
  const fake = installFakeFetch([reply('', [call('emotional_event', insult)]), new Error('offline')]);
  try { await assert.rejects(narrate(s, 'k', false)); } finally { fake.restore(); }
  assert.equal(hero(s).feelings, undefined);
  react(s, insult);
  const initial = structuredClone(hero(s).feelings);
  react(s, insult);
  assert.deepEqual(hero(s).feelings, initial);
});

test('реплики учитывают только доступные герою события и не меняют историю', async () => {
  const s = enabled();
  hero(s).profile = { speech: 'На вы' };
  s.log.push({ role: 'player', text: 'Чужой секрет', hero: 'other', with: [] });
  const before = structuredClone(s);
  const fake = installFakeFetch([body => {
    const context = body.messages[1].content;
    assert.doesNotMatch(context, /Чужой секрет/);
    assert.match(context, /На вы/);
    assert.match(context, /цена/);
    return reply('["Сколько вы хотите?"]');
  }]);
  try {
    assert.deepEqual((await heroDraft(s, 'k', { intent: 'цена' })).lines, ['Сколько вы хотите?']);
    assert.deepEqual(s, before);
  } finally { fake.restore(); }
});

test('сервер: повторный учёт, откат, варианты и перенос личности без эмоций', async () => {
  const stack = await startStack();
  const api = async (method, path, body) => {
    const r = await stack.api(method, '/api/' + path, body);
    assert.equal(r.status, 200, r.data.error);
    return r.data;
  };
  try {
    const { activeCharacterId: id } = await api('GET', 'state');
    await api('PUT', 'characters/' + id, { profile: { focus: 'Крой одежды' } });
    await api('POST', 'settings', { psychology: true, perception: true, diceEnabled: false });
    let count = 0;
    stack.handlers.narrator = body => {
      assert.match(JSON.stringify(body.messages), /Крой одежды/);
      if (count++ === 0) return reply('', [call('emotional_event', insult), call('emotional_event', insult)]);
      return reply('Торговец громко смеётся над твоей одеждой.');
    };
    stack.handlers.sync = () => reply('', [call('scene', { elapsed_minutes: 5 })]);
    const first = await api('POST', 'action', { text: 'Вхожу в лавку.' });
    assert.equal(first.mood[0].value, 49);
    assert.deepEqual((await api('POST', 'resync', {})).mood, first.mood);
    assert.deepEqual((await api('POST', 'regenerate', {})).mood, []);
    const index = first.log.length - 1;
    assert.deepEqual((await api('POST', 'log/' + index + '/swipe', { dir: -1 })).mood, first.mood);
    const library = await api('POST', 'library', { kind: 'hero', id });
    const copy = await api('POST', 'library/' + library.items[0].id + '/import', { as: 'hero', force: true });
    assert.equal(copy.characters.at(-1).profile.focus, 'Крой одежды');
    assert.deepEqual(copy.mood, []);
  } finally { stack.stop(); }
});

test('форматы хода отделяют действие и переживание от произнесённых слов', async () => {
  const s = enabled();
  const variants = [
    { feeling: 'Становится тепло.', action: 'Улыбаюсь.', speech: 'Здравствуй.' },
    { action: 'Отвожу взгляд.' },
    { speech: '«Здравствуй.»' }, null, { action: 'Отвожу взгляд.' },
  ];
  const fake = installFakeFetch(Array.from({ length: 3 }, () => reply(JSON.stringify(variants))));
  try {
    const lines = async mode => (await heroDraft(s, 'k', { mode, intent: 'Встречаю знакомого' })).lines;
    assert.deepEqual(await lines('mixed'), ['Становится тепло. Улыбаюсь. «Здравствуй.»', 'Отвожу взгляд.', '«Здравствуй.»']);
    assert.deepEqual(await lines('silent'), ['Становится тепло. Улыбаюсь.', 'Отвожу взгляд.']);
    assert.deepEqual(await lines('speech'), ['«Здравствуй.»']);
    assert.equal(s.log.length, 0);
  } finally { fake.restore(); }
});

test('без слов: если модель прислала одну речь, не заменяем ею действие', async () => {
  const fake = installFakeFetch([reply('[{"speech":"Привет!"},{"action":"— Привет!"}]')]);
  try { await assert.rejects(heroDraft(enabled(), 'k', { mode: 'silent' }), /черновик/); }
  finally { fake.restore(); }
});

test('реакции стилизуют цитату по умолчанию, при фиксации код возвращает исходные слова', async () => {
  const s = enabled();
  const intent = 'Улыбаюсь. «Рада встрече!»';
  const response = reply('[{"action":"Улыбаюсь.","speech":"Как я вам рада!"}]');
  const fake = installFakeFetch([response, response, response]);
  try {
    const draft = (mode, preserveSpeech) => heroDraft(s, 'k', { mode, intent, preserveSpeech });
    assert.deepEqual((await draft('mixed')).lines, ['Улыбаюсь. «Как я вам рада!»']);
    assert.match(fake.requests[0].messages[0].content, /переформулируй/);
    assert.deepEqual((await draft('mixed', true)).lines, [intent]);
    assert.deepEqual((await draft('silent', true)).lines, ['Улыбаюсь.']);
    assert.deepEqual((await draft('speech', true)).lines, ['«Рада встрече!»']);
    assert.equal(fake.requests.length, 3);
  } finally { fake.restore(); }
});

test('прямая речь сохраняет кавычки, порядок и строки с тире', async () => {
  const intent = 'Смотрю. "Да." Потом «Нет!»\n— Подождите…\nКиваю.';
  const result = await heroDraft(enabled(), 'k', { mode: 'speech', preserveSpeech: true, intent });
  assert.deepEqual(result.lines, ['"Да."\n«Нет!»\n— Подождите…']);
});
