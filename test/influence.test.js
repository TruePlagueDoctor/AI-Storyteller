import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveInfluence, influenceContext, influencePenalty } from '../src/influence.js';
import { advanceStatuses } from '../src/statuses.js';
import { executeTool } from '../src/tools.js';
import { narrate, storyRequestParts } from '../src/narrator.js';
import { makeState } from './helpers.js';
import { installFakeFetch, reply, call } from './fake-llm.js';

const args = { action: 'check', kind: 'fear', source: 'Призрак у двери', reason: 'Призрак воплотил давний страх героя', impulse: 'отступить от двери', strength: 'strong', ends_when: 'герой покинул зал' };
const state = over => makeState({ influenceMode: 'control', ...over });
const hero = s => s.characters[0];

test('режим по умолчанию и отключённые кубики не разрешают влияние', () => {
  for (const s of [makeState(), state({ diceEnabled: false })]) {
    assert.match(resolveInfluence(s, args).text, /отключено/);
    assert.equal(hero(s).blocks.length, 0);
    assert.equal(influenceContext(s), '');
  }
});

test('сильный провал: контроль только в выбранном режиме; слабое воздействие не принуждает', () => {
  for (const mode of ['pressure', 'control']) {
    const s = state({ influenceMode: mode });
    const r = resolveInfluence(s, args, new Map(), () => 0);
    assert.equal(r.roll.roll, 1);
    assert.equal(hero(s).blocks[0].influence.control, mode === 'control');
    assert.equal(hero(s).blocks[0].rollMod, 0, 'нет общего штрафа ко всем действиям');
    assert.match(influenceContext(s), /Призрак у двери/);
  }
  const s = state();
  resolveInfluence(s, { ...args, strength: 'mild' }, new Map(), () => 0);
  assert.equal(hero(s).blocks[0].influence.control, false);
});

test('Воля и обоснованная опора влияют на исход; успех не даёт перебрасывать эпизод', () => {
  const s = state(); hero(s).attrs = { wil: 6 };
  const attempts = new Map();
  const r = resolveInfluence(s, { ...args, support: 'Союзник держит за руку' }, attempts, () => .55);
  assert.equal(r.roll.total, 17);
  assert.equal(r.roll.success, true);
  assert.equal(hero(s).blocks[0].influence.resisted, true);
  assert.equal(resolveInfluence(s, { ...args, source: 'Другое название' }, attempts, () => 0).roll, undefined);
  assert.equal(resolveInfluence(s, args, new Map(), () => 0).roll, undefined, 'память успеха переживает новый запрос');
});

test('сопротивление не продлевает срок; успех возвращает управление', () => {
  const s = state(); resolveInfluence(s, args, new Map(), () => 0);
  const b = hero(s).blocks[0];
  const duration = b.duration;
  resolveInfluence(s, { action: 'resist', id: b.id }, new Map(), () => 0);
  assert.equal(b.duration, duration);
  resolveInfluence(s, { action: 'resist', id: b.id }, new Map(), () => .99);
  assert.equal(b.influence.control, false);
  assert.equal(b.influence.resisted, true);
});

test('давление штрафует только указанное противодействие; контроль требует сопротивления', () => {
  const s = state({ influenceMode: 'pressure' }); resolveInfluence(s, args, new Map(), () => 0);
  const b = hero(s).blocks[0];
  assert.equal(influencePenalty(s, hero(s)).mod, 0);
  assert.equal(influencePenalty(s, hero(s), b.id).mod, -2);
  assert.throws(() => influencePenalty(s, hero(s), 'missing'), /не найдено/);
  b.influence.control = true; s.influenceMode = 'control';
  assert.throws(() => influencePenalty(s, hero(s), b.id), /Сначала/);
});

test('прекращение причины и истечение срока снимают эффект; учётчик не переписывает его', () => {
  const s = state(); resolveInfluence(s, args, new Map(), () => 0);
  const b = hero(s).blocks[0];
  executeTool('block', { action: 'remove', type: 'status', name: b.name }, s);
  assert.equal(hero(s).blocks.length, 1);
  assert.match(resolveInfluence(s, { action: 'release', id: b.id }).text, /Ошибка/);
  b.locked = true;
  resolveInfluence(s, { action: 'release', id: b.id, reason: 'Герой вышел из зала' });
  assert.equal(hero(s).blocks.length, 1);
  b.locked = false;
  resolveInfluence(s, { action: 'release', id: b.id, reason: 'Герой вышел из зала' });
  assert.equal(hero(s).blocks.length, 0);
  resolveInfluence(s, args, new Map(), () => 0);
  s.turn++; advanceStatuses(s);
  assert.equal(hero(s).blocks.length, 1);
  s.turn++; advanceStatuses(s);
  assert.equal(hero(s).blocks.length, 0);
});

test('неполные аргументы не создают состояние; чужой герой не затрагивается', () => {
  const s = state(); s.characters.push({ id: 'h2', name: 'Мира', blocks: [], present: false });
  assert.match(resolveInfluence(s, { action: 'check' }).text, /Ошибка/);
  assert.equal(hero(s).blocks.length, 0);
  resolveInfluence(s, args, new Map(), () => 0);
  assert.equal(s.characters[1].blocks.length, 0);
});

test('рассказчик получает инструмент и результат до текста; повтор не создаёт лишний бросок', async () => {
  const s = state({ messages: [{ role: 'user', content: 'Подхожу к двери' }] });
  const fake = installFakeFetch([
    body => {
      assert.ok(body.tools.some(t => t.function.name === 'influence_check'));
      return reply('', [call('influence_check', args), call('influence_check', args)]);
    },
    body => {
      assert.match(body.messages.filter(m => m.role === 'tool')[0].content, /Воля: d20/);
      return reply('Призрак выступает из стены.');
    },
  ]);
  try {
    const r = await narrate(s, 'k', false);
    assert.equal(r.rolls.length, 1);
    assert.equal(hero(s).blocks.length, 1);
    assert.match(storyRequestParts(s).system, /influence_check/);
  } finally { fake.restore(); }
});

test('сбой рассказчика после проверки не сохраняет влияние', async () => {
  const s = state();
  const fake = installFakeFetch([reply('', [call('influence_check', args)]), new Error('test failure')]);
  try {
    await assert.rejects(narrate(s, 'k', false));
    assert.equal(hero(s).blocks.length, 0);
  } finally { fake.restore(); }
});

test('OOC не получает инструмент влияния и не исполняет присланный вызов', async () => {
  const s = state();
  const fake = installFakeFetch([body => {
    assert.ok(!(body.tools || []).some(t => t.function.name === 'influence_check'));
    return reply('Служебное обсуждение.', [call('influence_check', args)]);
  }]);
  try {
    await narrate(s, 'k', false, { allowDice: false });
    assert.equal(hero(s).blocks.length, 0);
  } finally { fake.restore(); }
});
