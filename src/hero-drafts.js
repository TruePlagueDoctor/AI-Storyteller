import { callOpenRouter, stripToolMarkup } from './llm.js';
import { axes, heroOf, moodRows, personaText, profile } from './psyche.js';
import { visibleTo } from './lines.js';

const styles = {
  mixed: 'Предложи разные способы поступить. Если позволяет намерение, дай хотя бы один вариант без слов и один с прямой речью. В одиночестве или при просьбе молчать все варианты могут быть без слов.',
  silent: 'Все варианты без слов. Поле speech пустое. Вырази намерение действием, паузой, мимикой или внутренней реакцией.',
  speech: 'Только прямая речь в поле speech, без ремарок. Остальные поля пустые.',
};

// Сохраняем вместе с кавычками и пунктуацией, даже если модель перепишет speech.
function directSpeech(intent) {
  return (intent.match(/^[ \t]*[—–-][ \t]+[^\r\n]+|«[^»]+»|"[^"]+"|„[^“]+“|“[^”]+”/gmu) || [])
    .map(line => line.trim()).join('\n');
}

function reactionPrompt(mode, fixed, hasSpeech) {
  let style = styles[mode];
  if (fixed) {
    style = 'Прямая речь уже задана и будет добавлена кодом. Оставь speech пустым. Предложи три разных сочетания действий и переживаний к этим словам.';
  } else if (hasSpeech) {
    style = (mode === 'speech' ? styles.speech : 'Добавь уместные жесты или чувства. ') +
      'Во всех вариантах переформулируй прямую речь черновика в манере героя, даже в кавычках. Сохрани смысл и цель. Заполни speech в каждом варианте.';
  }
  return [
    'Предложи три коротких варианта одного хода игрока на русском, от первого лица, в настоящем времени. Учитывай характер, речь, самочувствие, ограничения и отношения, видимые в сцене.',
    'Если задано намерение, сохрани его во всех вариантах, включая запреты, факты, имена и степень уверенности. Иначе предложи разные естественные реакции на последнюю сцену. Не решай, что сделают другие и удалась ли попытка. Не вводи новые факты.',
    style,
    'Верни JSON-массив объектов с полями feeling (личное ощущение или мысль), action (видимое действие или жест), speech (сказанное вслух без кавычек). Все поля — строки. Ненужные оставляй пустыми. Достаточно одного жеста. Не вставляй речь в другие поля. Различай то, что герой переживает, и то, что он показывает. До трёх коротких предложений на вариант.',
  ].join(' ');
}

function formatReaction(item, mode, fixed, hasSpeech) {
  if (!item || typeof item !== 'object') return '';
  const part = x => typeof x === 'string' ? x.trim() : '';
  const parts = [];
  if (mode !== 'speech') {
    for (const text of [part(item.feeling), part(item.action)]) {
      if (text && !/[«»"]|(?:^|\n)\s*[—–-]\s/u.test(text)) parts.push(text);
    }
  }
  const speech = part(item.speech);
  if (fixed) parts.push(fixed);
  else if (mode !== 'silent' && hasSpeech && !speech) return '';
  else if (speech && mode !== 'silent') parts.push(/^[«"—]/.test(speech) ? speech : '«' + speech + '»');
  const line = parts.join(' ');
  return line.length <= 800 + fixed.length ? line : '';
}

// Оба запроса возвращают черновик. Не записываем в ход, переписку и лист героя.
export async function heroDraft(state, apiKey, body) {
  const fill = body?.kind === 'profile';
  const c = heroOf(state);
  const mode = typeof body?.mode === 'string' && Object.hasOwn(styles, body.mode) ? body.mode : null;
  const intent = String(body?.intent || '');
  const speech = mode && !fill && mode !== 'silent' ? directSpeech(intent) : '';
  const fixed = body?.preserveSpeech === true ? speech : '';
  if (fixed && mode === 'speech') return { lines: [fixed] };
  const recent = (state.log || []).filter(e => ['player', 'narrator'].includes(e.role) && !e.ooc && visibleTo(e, c.id))
    .slice(-6).map(e => ({ role: e.role, hero: state.characters.find(h => h.id === e.hero)?.name, text: e.text.slice(-1400) }));
  const system = fill
    ? 'По описанию героя предложи JSON-объект. Числа от 0 до 100 (50 если неизвестно): ' + JSON.stringify(axes) +
      '. Добавь speech (манера речи и короткий пример) и focus (на что обращает внимание). Только JSON.'
    : mode ? reactionPrompt(mode, fixed, !!speech)
    : 'Предложи три разные короткие реплики от лица активного героя в его манере речи на русском. ' +
      'Сохрани намерение черновика во всех вариантах, если он задан. Без черновика предложи разные естественные ответы на текущую сцену. ' +
      'Только прямая речь без ремарок, без новых фактов и ответов собеседника. Верни JSON-массив строк. Это варианты, выбор за игроком.';
  const data = fill ? { persona: String(body.persona || '').slice(0, 5000) } : {
    hero: personaText(c), mood: state.psychology ? moodRows(c) : [], recent,
    conditions: c.blocks.filter(b => b.type === 'status').map(b => b.name).slice(0, 15),
    location: state.scene?.location, intent: intent.slice(0, 2500),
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
    const variants = parsed.map(item => mode ? formatReaction(item, mode, fixed, !!speech)
      : typeof item === 'string' ? item.trim().slice(0, 500) : '');
    const lines = [...new Set(variants.filter(Boolean))].slice(0, 3);
    if (lines.length) return { lines };
  }
  throw new Error('Модель не вернула подходящий черновик. Попробуй ещё раз.');
}
