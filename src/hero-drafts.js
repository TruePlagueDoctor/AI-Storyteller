import { callOpenRouter, stripToolMarkup } from './llm.js';
import { axes, heroOf, moodRows, personaText, profile } from './psyche.js';
import { visibleTo } from './lines.js';

// Оба запроса возвращают черновик. Не записываем в ход, переписку и лист героя.
export async function heroDraft(state, apiKey, body) {
  const fill = body?.kind === 'profile';
  const c = heroOf(state);
  const recent = (state.log || []).filter(e => ['player', 'narrator'].includes(e.role) && !e.ooc && visibleTo(e, c.id))
    .slice(-6).map(e => e.text.slice(-1400));
  const system = fill
    ? 'По описанию героя предложи JSON-объект. Числа от 0 до 100 (50 если неизвестно): ' + JSON.stringify(axes) +
      '. Добавь speech (манера речи и короткий пример) и focus (на что обращает внимание). Только JSON.'
    : 'Предложи три разные короткие реплики от лица активного героя в его манере речи на русском. ' +
      'Сохрани намерение черновика во всех вариантах, если он задан. Без черновика предложи разные естественные ответы на текущую сцену. ' +
      'Только прямая речь без ремарок, без новых фактов и ответов собеседника. Верни JSON-массив строк. Это варианты, выбор за игроком.';
  const data = fill ? { persona: String(body.persona || '').slice(0, 5000) } : {
    hero: personaText(c), mood: state.psychology ? moodRows(c) : [], recent,
    location: state.scene?.location, intent: String(body?.intent || '').slice(0, 2500),
  };
  const response = await callOpenRouter({
    purpose: fill ? 'личность героя' : 'реплики героя', model: state.model,
    fallbackModel: state.fallbackModel, apiKey, temperature: fill ? .3 : .8,
    messages: [{ role: 'system', content: system }, { role: 'user', content: JSON.stringify(data) }],
  });
  const raw = stripToolMarkup(response?.choices?.[0]?.message?.content || '');
  let parsed;
  try { parsed = JSON.parse(raw.slice(raw.indexOf(fill ? '{' : '['), raw.lastIndexOf(fill ? '}' : ']') + 1)); } catch {}
  if (fill && parsed && Object.keys(axes).some(k => Number.isFinite(parsed[k]))) return { profile: profile(parsed) };
  if (!fill && Array.isArray(parsed)) {
    const lines = [...new Set(parsed.filter(x => typeof x === 'string').map(x => x.trim().slice(0, 500)).filter(Boolean))].slice(0, 3);
    if (lines.length) return { lines };
  }
  throw new Error('Модель не вернула подходящий черновик. Попробуй ещё раз.');
}
