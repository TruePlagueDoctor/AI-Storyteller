import { randomUUID } from 'node:crypto';
import { attrValue, attrMod } from './skillset.js';
import { partyOf } from './relations.js';

export const INFLUENCE_MODES = ['author', 'pressure', 'control'];
export const influenceMode = state => INFLUENCE_MODES.includes(state.influenceMode) ? state.influenceMode : 'author';
export const influenceEnabled = state => influenceMode(state) !== 'author' && state.diceEnabled !== false;
const strengths = { mild: 8, normal: 11, strong: 17 };
const labels = { fear: 'Страх', anger: 'Гнев', temptation: 'Соблазн', persuasion: 'Убеждение', magic: 'Внушение', environment: 'Давление среды' };
const text = v => String(v || '').trim().slice(0, 240);
export const influenceBlocks = c => (c.blocks || []).filter(b => b.type === 'status' && b.influence);

export const INFLUENCE_TOOL = {
  type: 'function', function: {
    name: 'influence_check',
    description: 'Воздействие на активного героя: check ДО описания внутренней реакции; resist — попытка героя освободиться; release — подтверждённое прекращение причины. Не более одной проверки за ход. Не применяй к обычной реплике без значимого воздействия.',
    parameters: { type: 'object', properties: {
      action: { type: 'string', enum: ['check', 'resist', 'release'] },
      id: { type: 'string', description: 'Для resist/release — id воздействия из листа.' },
      kind: { type: 'string', enum: Object.keys(labels) },
      source: { type: 'string', description: 'Конкретный НПС, явление или обстоятельство.' },
      reason: { type: 'string', description: 'Что произошло и почему затрагивает характер/уязвимость героя; для release — как выполнено условие окончания.' },
      impulse: { type: 'string', description: 'Одно конкретное краткое побуждение: отступить от призрака, замолчать, приблизиться к источнику. Не новая личность или цепочка решений.' },
      strength: { type: 'string', enum: Object.keys(strengths), description: 'mild — слабое, normal — значимое, strong — чрезвычайное/магическое; сильное требует основания в сцене.' },
      ends_when: { type: 'string', description: 'Наблюдаемое условие окончания: источник исчез, герой вышел из зала, союзник развеял чары.' },
      support: { type: 'string', description: 'Реальная опора из сцены/характера (убеждение, подготовка, союзник): +2 к Воле; без неё бонуса нет.' },
    }, required: ['action'] },
  },
};

export function influenceRules(state) {
  if (!influenceEnabled(state)) return '';
  return 'ВЛИЯНИЕ НА ГЕРОЯ: значимые угрозы, доводы, соблазны, магия и обстановка могут вызывать чувства и побуждения. ' +
    'Учитывай характер, привязанности и убеждения героя; не считай всякую речь воздействием. ' +
    'До описания результата вызови influence_check: причину, силу, побуждение и условие окончания обоснуй сценой. ' +
    'Успех сопротивления окончателен для этого эпизода; не повторяй воздействие перефразированием и не усиливай его ради провала. ' +
    'Провал создаёт давление. Для рискованного действия именно против записанного побуждения укажи against_influence в roll_check: штраф −2; к остальным действиям штрафа нет. ' +
    (influenceMode(state) === 'control'
      ? 'ИСКЛЮЧЕНИЕ из правила управления героем: только результат «ПОТЕРЯ КОНТРОЛЯ» разрешает описать одну короткую непроизвольную реакцию в рамках записанного побуждения. Это не разрешает менять личность, убеждения, давать обещания или проматывать цепочку поступков. '
      : 'Даже при провале осознанные поступки выбирает игрок; можно описать чувство и побуждение. ') +
    'Если игрок заявляет сопротивление/пытается действовать вопреки потере контроля — сначала resist по id; успех освобождает, неудача не продлевает срок. ' +
    'Выполнилось условие окончания — release с причиной. Обычным block не переписывай влияние и не создавай второе состояние с тем же эффектом. ' +
    'Без успешного вызова инструмента не объявляй принудительное действие. Потеря контроля не обязательна для сюжета и не требует нового события каждый ход.';
}

export function influenceContext(state) {
  if (!influenceEnabled(state)) return '';
  const c = state.characters.find(c => c.id === state.activeCharacterId);
  if (!c) return '';
  const lines = influenceBlocks(c).map(b => {
    const i = b.influence;
    const control = i.control && influenceMode(state) === 'control';
    return `[id:${b.id}] ${b.name}; источник: ${i.source}; причина: ${i.reason}; ` +
      (i.resisted ? 'герой уже устоял; не повторять тот же эпизод' : `побуждение: ${i.impulse}; ${control ? 'ПОТЕРЯ КОНТРОЛЯ' : 'давление, выбор за игроком'}; окончание: ${i.endsWhen}`) +
      `; осталось ходов: ${b.duration}.`;
  });
  return lines.length ? '=== ВЛИЯНИЕ НА АКТИВНОГО ГЕРОЯ ===\n' + lines.join('\n') : '';
}

// Контекст влияет на выбор относящегося к побуждению действия, арифметика — в коде.
export function influencePenalty(state, character, id) {
  if (!id || !influenceEnabled(state)) return { mod: 0, reasons: [] };
  const b = influenceBlocks(character).find(b => b.id === id && !b.influence.resisted);
  if (!b) throw new RangeError('Воздействие не найдено; сверь against_influence с id в листе.');
  if (b.influence.control && influenceMode(state) === 'control') throw new RangeError('Сначала influence_check action:resist; обычный бросок не снимает потерю контроля.');
  return { mod: -2, reasons: [`Против побуждения «${b.influence.impulse}» −2`] };
}

export function resolveInfluence(state, args, attempts = new Map(), random = Math.random) {
  if (!influenceEnabled(state)) return { text: 'Влияние отключено: чувства и действия героя остаются за игроком.' };
  const c = state.characters.find(c => c.id === state.activeCharacterId);
  if (!c || !partyOf(state).includes(c)) return { text: 'Ошибка: нет активного героя в сцене.' };
  const action = args.action;
  const blocks = influenceBlocks(c);
  let b = blocks.find(b => b.id === args.id);
  if (!['check', 'resist', 'release'].includes(action)) return { text: 'Ошибка: укажи check, resist или release.' };
  if (action !== 'check' && !b) return { text: 'Ошибка: воздействие не найдено; укажи id из листа.' };
  if (b?.locked || b?.descLocked) return { text: 'Воздействие закреплено игроком — не меняю.' };
  if (action === 'release') {
    if (!text(args.reason)) return { text: 'Ошибка: назови выполненное условие окончания.' };
    c.blocks = c.blocks.filter(x => x !== b);
    const result = { text: `Влияние снято: ${text(args.reason)}. Выбор снова за игроком. Не накладывай заново в этом ходу.` };
    attempts.set(c.id, result);
    return result;
  }
  if (attempts.has(c.id)) return { text: attempts.get(c.id).text };
  if (action === 'check' && blocks.length) return { text: `У героя уже есть запись влияния [id:${blocks[0].id}]. Не бросай повторно; для действующего эффекта используй resist/release.` };
  if (action === 'resist' && b.influence.resisted) return { text: 'Герой уже устоял. Повторный бросок не нужен.' };
  if (action === 'check' && (!Object.hasOwn(labels, args.kind) || !Object.hasOwn(strengths, args.strength) ||
      !['source', 'reason', 'impulse', 'ends_when'].every(k => text(args[k])))) {
    return { text: 'Ошибка: нужны kind, strength, source, reason, impulse и ends_when, обоснованные сценой.' };
  }
  const i = action === 'check' ? { source: text(args.source), reason: text(args.reason), impulse: text(args.impulse), endsWhen: text(args.ends_when), kind: args.kind, strength: args.strength } : b.influence;
  const target = strengths[i.strength] || 11;
  const roll = 1 + Math.floor(random() * 20);
  const am = attrMod(attrValue(c, 'wil'));
  const support = text(args.support);
  const total = roll + am + (support ? 2 : 0);
  const success = roll === 20 || (roll !== 1 && total >= target);
  const control = !success && influenceMode(state) === 'control' && i.strength === 'strong' && target - total >= 5;
  const outcome = success ? 'сопротивление успешно' : action === 'resist' ? 'влияние сохраняется' : control ? 'потеря контроля' : 'эмоциональное давление';
  const r = { skill: 'Сопротивление влиянию', attr: 'Воля', attrMod: am, roll, total, target, bonus: 0, penalty: 0, traitMod: 0,
    level: 'характеристика', difficulty: { mild: 'легко', normal: 'обычно', strong: 'очень сложно' }[i.strength], edge: support ? 2 : 0, edgeReason: support || undefined, outcome, success,
    influence: { source: i.source, reason: i.reason, impulse: i.impulse, endsWhen: i.endsWhen } };
  if (action === 'check') {
    b = { id: randomUUID(), type: 'status', name: success ? 'Устоял перед влиянием' : `Влияние: ${labels[i.kind]}`,
      value: outcome, desc: `${i.source}: ${i.reason}. Побуждение: ${i.impulse}. Окончание: ${i.endsWhen}.`,
      rollMod: 0, tick: null, duration: control || success ? 1 : 2, sinceTurn: state.turn || 0,
      influence: { ...i, control, resisted: success } };
    c.blocks.push(b);
  } else if (success) {
    // Короткая память успеха не позволяет снова наложить то же влияние в следующем вызове.
    b.influence = { ...i, control: false, resisted: true };
    b.name = 'Устоял перед влиянием'; b.value = outcome; b.duration = 1; b.sinceTurn = state.turn || 0;
  }
  const result = { roll: r, text: `Воля: d20 ${roll} ${am >= 0 ? '+' : ''}${am}${support ? ' +2 (' + support + ')' : ''} = ${total} против ${target}. ${outcome.toUpperCase()}. ` +
    (success ? 'Осознанные действия остаются за игроком.' : `Побуждение: ${i.impulse}. Условие окончания: ${i.endsWhen}. Осталось ходов: ${b.duration}. ` +
      (b.influence.control && influenceMode(state) === 'control' ? 'Разрешена только короткая реакция в рамках этого побуждения.' : 'Можно описать чувство; осознанный выбор остаётся за игроком.')) + ` [id:${b.id}]` };
  attempts.set(c.id, result);
  return result;
}
