import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../src/state.js';
import { resolveInfluence } from '../src/influence.js';

const capture = () => { S.captureTurnSnapshot(); return structuredClone(S.getState().lastSnapshot); };
const restore = snap => { S.getState().lastSnapshot = structuredClone(snap); S.restoreWorldSnapshot(); };

const args = { action: 'check', kind: 'magic', source: 'Зачарованное зеркало', reason: 'Герой смотрит в действующее зеркало', impulse: 'замереть перед зеркалом', strength: 'strong', ends_when: 'зеркало закрыто тканью' };

test('режим и влияние сохраняются; снимки откатывают эффект, ручное отключение переживает откат', async () => {
  await S.loadState();
  let s = S.getState();
  assert.equal(s.influenceMode, 'author');
  await S.updateSettings({ influenceMode: 'control' });
  const before = capture();
  resolveInfluence(s, args, new Map(), () => 0);
  const affected = capture();
  await S.saveState(); await S.loadState(); s = S.getState();
  assert.equal(s.influenceMode, 'control');
  assert.equal(s.characters[0].blocks[0].influence.control, true);
  restore(before);
  assert.equal(S.getState().characters[0].blocks.length, 0);
  restore(affected);
  assert.equal(S.getState().characters[0].blocks[0].influence.control, true);
  await S.updateSettings({ influenceMode: 'pressure' });
  assert.equal(S.getState().characters[0].blocks[0].influence.control, false);
  assert.equal(S.getState().characters[0].blocks[0].value, 'эмоциональное давление');
  await S.updateSettings({ influenceMode: 'author' });
  assert.equal(S.getState().characters[0].blocks.length, 0);
  restore(affected);
  assert.equal(S.getState().characters[0].blocks.length, 0, 'ручное отключение не воскресает при откате');
});

test('отключение кубиков снимает влияние; неизвестный режим не включает контроль', async () => {
  const s = S.getState();
  await S.updateSettings({ influenceMode: 'control', diceEnabled: true });
  resolveInfluence(s, args, new Map(), () => 0);
  await S.updateSettings({ diceEnabled: false });
  assert.equal(s.characters[0].blocks.length, 0);
  await S.updateSettings({ influenceMode: 'author', diceEnabled: true });
  await S.updateSettings({ influenceMode: 'invalid' });
  assert.equal(s.influenceMode, 'author');
});
