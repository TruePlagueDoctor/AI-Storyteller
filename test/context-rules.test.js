import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeState } from './helpers.js';
import { renderCodex, normalizeEntry } from '../src/codex.js';
import { storyMessages } from '../src/narrator.js';
import { exportLorebook, planLoreImport } from '../src/lore-transfer.js';
import * as S from '../src/state.js';

const rule = { priority: 2, sticky: 2, links: ['b'] };
const msg = (content, role = 'user') => ({ role, content });
const game = () => makeState({
  messages: [msg('Маяк'), msg('Вечер.', 'assistant'), msg('Жду')],
  lorebook: [
    normalizeEntry({ id: 'a', title: 'Маяк', content: 'Свет '.repeat(200) + 'Финал', brief: 'Башня', contextRule: rule }),
    normalizeEntry({ id: 'b', title: 'Смотритель', contextRule: { links: ['a','c'] } }),
    normalizeEntry({ id: 'c', title: 'Порт' }),
  ],
});

test('прямые связи без рекурсии, подробности после 600 знаков, истечение и откат', () => {
  const s = game();
  const r = renderCodex(s);
  assert.deepEqual(r.details.map(x => x.title), ['Маяк', 'Смотритель']);
  assert.match(r.text, /Финал/);
  s.messages.push(msg('Сплю'), msg('Слушаю'));
  assert.doesNotMatch(renderCodex(s).text, /Финал/);
  s.messages.pop();
  assert.match(renderCodex(s).text, /Финал/);
  Object.assign(s.messages[0], { hero: 'h2', with: [] });
  assert.doesNotMatch(renderCodex(s).text, /Финал/);
});

test('лимит кодекса и приоритет действуют и при переполнении', () => {
  const s = game();
  s.codexBudget = 800;
  for (let i = 0; i < 30; i++) s.lorebook.unshift(normalizeEntry({ always: true, title: 'Дом ' + i, content: 'текст '.repeat(300) }));
  const r = renderCodex(s);
  assert.equal(r.details[0].title, 'Маяк');
  assert.ok(r.text.length <= 800 * 3.2);
  assert.ok(r.details.some(x => x.mode === 'вне бюджета'));
});

test('сдвиг состояния мира не меняет историю и не дублирует данные', () => {
  const s = game();
  s.contextDepth = 1;
  const before = structuredClone(s.messages);
  const out = storyMessages(s);
  assert.match(out[1].content, /Финал/);
  assert.equal(out.at(-1).content, 'Жду');
  assert.deepEqual(s.messages, before);
});

test('правила переживают загрузку партии и перенос кодекса', async () => {
  await S.loadState();
  await S.updateSettings({ codexBudget: 1800, contextDepth: 1 });
  await S.addLoreEntry({ title: 'Маяк', contextRule: rule });
  const s = await S.loadState();
  assert.equal(s.codexBudget, 1800);
  assert.equal(s.contextDepth, 1);
  assert.deepEqual(s.lorebook.at(-1).contextRule, rule);
  const file = await exportLorebook(s.lorebook);
  assert.deepEqual(planLoreImport(file, []).added.at(-1).entry.contextRule, rule);
});

test('длинная статья использует свободное место сверх прежних 600 символов', () => {
  const s = game();
  s.codexBudget = 800;
  s.lorebook[0].content += ' Волны'.repeat(1000);
  const r = renderCodex(s);
  assert.match(r.text, /Финал/);
  assert.equal(r.details[0].mode, 'сокращено');
  assert.ok(r.text.length <= 800 * 3.2);
});
