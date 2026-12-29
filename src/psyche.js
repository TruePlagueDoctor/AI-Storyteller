import { influenceEnabled } from './influence.js';

// Постоянные склонности задаёт игрок. Событие сообщает рассказчик, числа считает движок.
export const axes = {
  social: 'Общительность', kindness: 'Доброжелательность', restraint: 'Самоконтроль',
  stability: 'Устойчивость к стрессу', curiosity: 'Любознательность', courage: 'Смелость',
  esteem: 'Самооценка', trust: 'Доверчивость', aggression: 'Агрессивность', pride: 'Гордость',
};
const clean = (s, n = 180) => typeof s === 'string' ? s.trim().slice(0, n) : '';
const clamp = (n, min = 0, max = 100) => Math.min(max, Math.max(min, n));
export function profile(raw) {
  const values = { speech: clean(raw?.speech, 500), focus: clean(raw?.focus, 500) };
  for (const id of Object.keys(axes)) values[id] = Number.isFinite(raw?.[id]) ? clamp(Math.round(raw[id])) : 50;
  values.sensitivity = {};
  for (const id of Object.keys(events)) {
    const n = raw?.sensitivity?.[id];
    if (Number.isFinite(n)) values.sensitivity[id] = clamp(Math.round(n), 0, 200);
  }
  return values;
}

// Пункты за игровой час. Веса показывают, какие склонности усиливают реакцию.
const emotions = {
  anger: ['Гнев', 12, { pride: .35, aggression: .45, restraint: -.3 }],
  fear: ['Страх', 24, { courage: -.65, stability: -.3 }],
  shame: ['Смущение', 30, { social: -.45, esteem: -.45 }],
  joy: ['Радость', 10, { social: .25, trust: .2 }],
  grief: ['Грусть', 2, { kindness: .35, stability: -.35 }],
  interest: ['Интерес', 15, { curiosity: .65 }],
  disgust: ['Отвращение', 25, { stability: -.4 }],
  guilt: ['Вина', 4, { kindness: .6 }],
  envy: ['Зависть', 8, { pride: .45, esteem: -.4 }],
  attraction: ['Влечение', 8, { social: .25, trust: .2 }],
};
export const events = {
  insult: { anger: 24, shame: 16 }, threat: { fear: 28, anger: 9 },
  praise: { joy: 18, shame: 9 }, betrayal: { grief: 23, anger: 24 },
  failure: { shame: 16, grief: 12 }, loss: { grief: 36 },
  discovery: { interest: 24 }, kindness: { joy: 20 }, success: { joy: 25 },
  injustice: { anger: 21, grief: 8 }, horror: { fear: 16, disgust: 24 },
  remorse: { guilt: 25 }, envy: { envy: 20 }, attraction: { attraction: 20 },
};
export const eventLabels = {
  insult: 'Оскорбление', threat: 'Угроза', praise: 'Похвала', betrayal: 'Предательство',
  failure: 'Неудача', loss: 'Утрата', discovery: 'Открытие', kindness: 'Забота',
  success: 'Успех', injustice: 'Несправедливость', horror: 'Жуткое зрелище',
  remorse: 'Раскаяние', envy: 'Зависть', attraction: 'Влечение',
};
export const EMOTION_TOOL = { type: 'function', function: {
  name: 'emotional_event',
  description: 'Одно новое значимое событие для активного героя до описания реакции. Не повторяй старое событие. Не приписывай вину, зависть или влечение без основания в заявке или персоне.',
  parameters: { type: 'object', properties: {
    event: { type: 'string', enum: Object.keys(events) },
    severity: { type: 'integer', enum: [1, 2, 3], description: '1 — слабое, 2 — обычное, 3 — исключительное' },
    source: { type: 'string' }, reason: { type: 'string', description: 'Что произошло, без домыслов о герое' },
    public: { type: 'boolean', description: 'При свидетелях' },
  }, required: ['event', 'severity', 'source', 'reason'] },
} };

export const heroOf = state => state.characters.find(c => c.id === state.activeCharacterId);
export function moodRows(c) {
  return Object.entries(c?.feelings || {}).filter(([id, f]) => Object.hasOwn(emotions, id) && f?.value > 0)
    .map(([id, f]) => {
      const value = clamp(Math.ceil(f.value));
      return { id, label: emotions[id][0], value, source: f.source, reason: f.reason,
        stage: ['след', 'слабая эмоция', 'заметная эмоция', 'сильная эмоция', 'пик эмоции'][Math.floor(Math.min(value, 99) / 20)] };
    }).sort((a, b) => b.value - a.value);
}
const moodText = c => moodRows(c).map(f => f.label + ' ' + f.value + '/100 (' + f.source + ' — ' + f.reason + ')').join('; ');
export function personaText(c) {
  const p = profile(c.profile);
  return [c.name, c.persona, c.social, p.speech && 'Речь: ' + p.speech, p.focus && 'Замечает: ' + p.focus,
    Object.entries(axes).filter(([id]) => p[id] !== 50).map(([id, label]) => label + ' ' + p[id] + '/100').join(', ')]
    .filter(Boolean).join('\n');
}
export function perspective(state) {
  const c = heroOf(state);
  if (!c || !(state.perception || state.psychology)) return '';
  const lines = ['Активный герой: ' + personaText(c)];
  if (state.perception) lines.push('Описывай мир через опыт и внимание этого героя. Выбирай характерные детали, сравнения и лексику. Сохрани факты, доступные улики и лицо повествования. Не раскрывай чужих мыслей, не сочиняй реплики или решения героя.');
  if (state.psychology) lines.push('Эмоциональный фон: ' + (moodText(c) || 'спокоен') +
    '. Один раз для нового значимого события вызови emotional_event до реакции. Не создавай дубли через block. Явная реакция игрока приоритетна. ' +
    (influenceEnabled(state) ? 'При сильной эмоции и реальном давлении используй influence_check по правилам влияния. Сама эмоция не даёт контроля.' :
      'Фон — только подсказка игроку. Не утверждай его мысли, чувства или поступки.'));
  return lines.join('\n');
}

export function react(state, args) {
  const c = heroOf(state);
  if (!state.psychology || !c) return 'Эмоции отключены.';
  const { event, severity } = args || {};
  const source = clean(args?.source), reason = clean(args?.reason);
  if (typeof event !== 'string' || !Object.hasOwn(events, event) || ![1, 2, 3].includes(severity) || !source || !reason) return 'Уточни событие, силу, источник и причину.';
  if (c.emotionTurn != null && c.emotionTurn === state.turn) return 'Событие уже учтено. ' + moodText(c);
  const p = profile(c.profile);
  const has = name => c.blocks.some(b => b.type === 'status' && b.name === name);
  const tired = has('Измотан') || has('Истощён');
  const feelings = { ...c.feelings };
  const sensitivity = p.sensitivity[event] ?? 100;
  if (!sensitivity) return 'Герой равнодушен к этому типу событий.';
  for (const [id, base] of Object.entries(events[event])) {
    let factor = 1;
    for (const [axis, weight] of Object.entries(emotions[id][2])) factor += weight * (p[axis] - 50) / 50;
    if (args.public === true && ['anger', 'shame'].includes(id)) factor += .35;
    if (id === 'anger' && has('Голоден')) factor += .3;
    if (['anger', 'fear', 'shame'].includes(id) && (tired || has('Ранен'))) factor += .25;
    if (id === 'fear' && has('Пьян')) factor -= .25;
    const gain = Math.round(base * severity / 2 * sensitivity / 100 * clamp(factor, .15, 2.5));
    if (!gain) continue;
    feelings[id] = { value: clamp((feelings[id]?.value || 0) + gain), source, reason, turn: state.turn };
  }
  c.feelings = feelings;
  c.emotionTurn = state.turn;
  return 'Реакция: ' + moodText(c) + '. Решения оставь игроку.';
}

export function coolDown(c, minutes, turn) {
  for (const [id, f] of Object.entries(c.feelings || {})) {
    if (!Object.hasOwn(emotions, id) || !f || f.turn === turn) continue;
    const pace = ['anger', 'fear', 'shame', 'grief'].includes(id) ? .5 + profile(c.profile).stability / 100 : 1;
    f.value -= emotions[id][1] * pace * minutes / 60;
    if (f.value <= 0) delete c.feelings[id];
  }
}

export function moodModifier(state, c, skill) {
  const result = { mod: 0, reasons: [] };
  if (!state.psychology || !influenceEnabled(state)) return result;
  const effects = { anger: { persuade: -1, intimidate: 1 }, fear: { intimidate: -1 }, shame: { deceive: -1 } };
  for (const f of moodRows(c)) {
    const sign = effects[f.id]?.[skill];
    if (!sign || f.value < 40) continue;
    const mod = sign * (f.value >= 60 ? 2 : 1);
    result.mod += mod;
    result.reasons.push(f.label + ' ' + (mod > 0 ? '+' : '') + mod);
  }
  return result;
}
