import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executeTool } from '../src/tools.js';
import { chronicleBlock, chronicleForSync, normalizeEvents } from '../src/chronicle.js';
import { syncNarration } from '../src/sync.js';
import { makeState } from './helpers.js';
import { installFakeFetch, reply, call } from './fake-llm.js';

const event = (s, args) => executeTool('event', args, s);
const thread = (s, args) => executeTool('thread', args, s);

test('пересказ факта дополняет знания, не стирая прежних свидетелей', () => {
  const s = makeState();
  event(s, { text: 'Барон умер в лаборатории', participants: ['Ян'], known_by: ['Ян'] });
  event(s, { action: 'update', id: '#1', known_by: ['Элизабет', 'элизабет'], participants: ['Ян', 'Барон'] });
  assert.deepEqual(s.events[0].knownBy, ['Ян', 'Элизабет']);
  assert.deepEqual(s.events[0].participants, ['Ян', 'Барон']);
  assert.doesNotMatch(chronicleBlock(s.events, { sceneNames: ['Ян', 'Элизабет'] }), /НЕ знают: Элизабет/);
  event(s, { action: 'close', id: '#1', known_by: ['Марта'] });
  assert.ok(s.events[0].knownBy.includes('Марта'));
  event(s, { action: 'update', id: '#1', known_by: ['Ольт'] });
  assert.equal(s.events[0].status, 'done', 'передача знания не возобновляет событие');
  s.events[0].locked = true;
  event(s, { action: 'update', id: '#1', known_by: ['Рейн'] });
  assert.ok(!s.events[0].knownBy.includes('Рейн'));
});

test('отрицание, другой срок и новый эпизод не исчезают как дубли', () => {
  const s = makeState();
  for (const text of ['Элизабет доверяет Яну', 'Элизабет не доверяет Яну']) event(s, { text });
  assert.equal(s.events.length, 2);
  event(s, { action: 'close', text: 'Элизабет совсем не доверяет Яну' });
  assert.ok(s.events.every(e => e.status === 'open'), 'похожий текст не разрешает менять запись');
  event(s, { type: 'plan', text: 'Встреча у маяка', when: 'в полдень' });
  event(s, { type: 'plan', text: 'Встреча у маяка', when: 'вечером' });
  assert.equal(s.events.length, 4);
  event(s, { action: 'close', id: '#1' });
  event(s, { text: 'Элизабет доверяет Яну' });
  assert.equal(s.events.length, 5, 'новое событие после закрытого сохраняется отдельно');
});

test('разные цели одного НПС — разные нити; изменения адресованы по id', () => {
  const s = makeState();
  thread(s, { action: 'open', title: 'Цель визита Элизабет' });
  thread(s, { action: 'open', title: 'Помочь Элизабет найти записи' });
  assert.equal(s.threads.length, 2);
  thread(s, { action: 'done', id: s.threads[0].id });
  assert.equal(s.threads[0].status, 'done');
  assert.equal(s.threads[1].status, 'open');
  const before = structuredClone(s.threads);
  assert.match(thread(s, { action: 'update', id: 'missing', title: s.threads[1].title, progress: 'ошибка' }), /Ошибка/);
  assert.deepEqual(s.threads, before);
  assert.match(thread(s, { action: 'update', title: 'Поиск записей Элизабет' }), /Ошибка/);
  assert.deepEqual(s.threads, before);
});

test('учётчик видит знания и старый факт, о котором снова заговорили', () => {
  const events = normalizeEvents([
    { text: 'Барон погиб в подземной лаборатории', knownBy: ['Ян'], participants: ['Барон'] },
    ...Array.from({ length: 35 }, (_, i) => ({ text: `Отдельная запись ${i}` })),
  ]);
  const text = chronicleForSync(events, null, { recentText: 'Ян рассказал Элизабет, что барон погиб в подземной лаборатории' });
  assert.match(text, /#1 .*Барон погиб/);
  assert.match(text, /знают: Ян/);
  assert.match(text, /участники: Барон/);
  assert.ok(text.split('\n').filter(l => l.startsWith('#')).length <= 30);
});

test('сквозной учёт: знания обновлены, загадка закрыта, новая цель отдельная', async () => {
  const s = makeState();
  event(s, { text: 'Элизабет ищет записи алхимика', known_by: ['Элизабет'] });
  thread(s, { action: 'open', title: 'Цель визита Элизабет', notes: 'Зачем она приехала, Ян ещё не знает.' });
  const id = s.threads[0].id;
  const fake = installFakeFetch([body => {
    const text = body.messages.map(m => m.content || '').join('\n');
    assert.ok(text.includes(id));
    assert.ok(text.includes(s.threads[0].notes));
    assert.match(text, /знают: Элизабет/);
    return reply('', [
      call('event', { action: 'update', id: '#1', known_by: ['Ян'] }),
      call('thread', { action: 'done', id }),
      call('thread', { action: 'open', title: 'Помочь Элизабет найти записи', progress: 'Ян согласился помочь' }),
    ]);
  }]);
  try {
    const result = await syncNarration({ state: s, narration: 'Элизабет призналась Яну, что ищет записи алхимика. Ян согласился помочь.', apiKey: 'k', force: true });
    assert.equal(result.status, 'done', result.error);
    assert.deepEqual(s.events[0].knownBy, ['Элизабет', 'Ян']);
    assert.equal(s.threads[0].status, 'done');
    assert.equal(s.threads[1].status, 'open');
  } finally { fake.restore(); }
});
