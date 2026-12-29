// Вкладки героев и лист активного героя.
// Обычный (не модульный) скрипт: общие const/let и функции видны всем файлам из public/js.

// ---- Вкладки героев ----
function renderTabs() {
  charTabsEl.innerHTML = '';
  // Переключатель нужен, только когда героев больше одного.
  $('heroSwitch').hidden = app.characters.length < 2;
  for (const c of app.characters) {
    const tab = document.createElement('button');
    tab.className = 'char-tab' + (c.id === app.activeCharacterId ? ' active' : '');
    if (c.avatar) {
      const av = document.createElement('span');
      av.className = 'tab-avatar';
      av.style.backgroundImage = `url('/avatars/${c.avatar}')`;
      tab.appendChild(av);
    }
    tab.appendChild(document.createTextNode(c.name));
    const near = heroNear(c);
    const solo = (app.soloHeroes || []).includes(c.id) && app.characters.length > 1;
    if (!near) tab.classList.add('absent');
    tab.title = (c.persona || c.name) + (near ? '' : solo ? ' · своя отдельная история' : ' · не рядом с героем');

    // Глазок прямо на вкладке: убрать героя из истории можно, не переключаясь
    // на него — иначе он стал бы активным, а активного убрать нельзя.
    if (c.id !== app.activeCharacterId) {
      const eye = document.createElement('span');
      eye.className = 'tab-eye';
      eye.dataset.id = c.id;
      eye.textContent = near ? '\u25CF' : '\u25CB';
      eye.title = near ? 'Рядом с героем — убрать из сцены' : 'Присоединить к герою: он окажется рядом, история станет общей';
      eye.addEventListener('click', (ev) => {
        ev.stopPropagation();   // не переключаться на героя при клике по глазку
        togglePresence(c.id, !near);
      });
      tab.appendChild(eye);
    }
    tab.addEventListener('click', () => switchChar(c.id));
    if (changedChars.has(c.id) && c.id !== app.activeCharacterId) {
      const dot = document.createElement('span');
      dot.className = 'dot';
      tab.appendChild(dot);
    }
    charTabsEl.appendChild(tab);
  }
}

async function togglePresence(id, present) {
  try {
    const data = await api(`/api/characters/${id}/presence`, { method: 'POST', body: JSON.stringify({ present }) });
    applyState(data);
  } catch (err) { toast(err.message); }
}

async function switchChar(id) {
  if (id === app.activeCharacterId) return;
  changedChars.delete(id);
  try {
    const data = await api(`/api/characters/${id}/activate`, { method: 'POST' });
    // Переключение листа — без анимации «впечатывания».
    blockSignatures = {};
    applyState(data, { animate: false });
    // Зафиксировать сигнатуры активного листа, чтобы дальше ловить изменения.
    for (const b of activeChar().blocks) blockSignatures[b.id] = blockSig(b);
  } catch (err) { toast(err.message); }
}

// ---- Лист активного героя ----
function renderSheet(character, animate) {
  const blocks = character ? character.blocks : [];
  const attrStrip = () => {
    const strip = document.createElement('div');
    strip.className = 'attr-strip';
    for (const a of (app.attributes || [])) {
      const v = heroAttr(character, a.id);
      const cell = document.createElement('span');
      cell.className = 'attr-chip' + (v > 3 ? ' high' : v < 3 ? ' low' : '');
      cell.title = `${a.name}: ${a.hint}. К броску: ${v === 3 ? '±0' : (v > 3 ? '+' : '−') + Math.abs(v - 3)}`;
      cell.innerHTML = `<i>${a.name.slice(0, 3)}</i><b>${v}</b>`;
      strip.appendChild(cell);
    }
    return strip;
  };
  if (!blocks.length) {
    sheetEl.innerHTML = '';
    if (character) sheetEl.appendChild(attrStrip());
    sheetEl.appendChild(sheetEmpty);
    sheetEmpty.style.display = '';
    if (!animate) blockSignatures = {};
    return;
  }
  sheetEl.innerHTML = '';
  sheetEl.appendChild(attrStrip());
  const nextSigs = {};
  const types = Object.keys(TYPE_META).sort((a, b) => TYPE_META[a].order - TYPE_META[b].order);
  for (const type of types) {
    const items = blocks.filter((b) => b.type === type);
    if (!items.length) continue;
    const group = document.createElement('div');
    group.className = 'group';
    const title = document.createElement('p');
    title.className = 'group-title';
    title.textContent = TYPE_META[type].label;
    group.appendChild(title);
    // Раздел — одна карточка со строками, как страница учётной книги: плотнее, чем карточка на каждый блок.
    const rows = document.createElement('div');
    rows.className = 'group-rows';
    rows.style.setProperty('--type-color', TYPE_META[type].color || 'var(--brass)');
    for (const b of items) {
      const sig = blockSig(b);
      nextSigs[b.id] = sig;
      const changed = animate && blockSignatures[b.id] !== sig;
      rows.appendChild(renderBlock(b, changed));
    }
    group.appendChild(rows);
    sheetEl.appendChild(group);
  }
  blockSignatures = nextSigs;
}

function renderBlock(b, animate) {
  const meta = TYPE_META[b.type] || {};
  const el = document.createElement('div');
  el.className = 'block' + (animate ? ' inscribed' : '');
  el.style.setProperty('--type-color', meta.color || 'var(--brass)');

  const row = document.createElement('div');
  row.className = 'block-row';
  const nameWrap = document.createElement('span');
  nameWrap.innerHTML = `<span class="block-glyph">${meta.glyph || '•'}</span>`;
  const name = document.createElement('span');
  name.className = 'block-name';
  name.textContent = b.name;
  nameWrap.appendChild(name);
  if (app.scaleEnabled && b.power) {
    const info = document.createElement('small');
    info.className = 'block-talent';
    info.textContent = [b.power.kind, b.power.tier, b.power.when, b.power.charges != null ? 'заряды ' + b.power.charges : null].filter((v) => v != null).join(' · ');
    nameWrap.appendChild(info);
  }
  if (b.type === 'ability' && !b.skill) { name.title = 'Особый талант — вне списка навыков истории'; nameWrap.insertAdjacentHTML('beforeend', '<span class="block-talent">талант</span>'); }
  if (b.locked || b.descLocked) {
    const lock = document.createElement('span');
    lock.className = 'block-lock';
    lock.title = b.locked ? 'Закреплено игроком' : 'Описание закреплено — значение меняется';
    lock.textContent = b.locked ? '🔒' : '📌';
    nameWrap.appendChild(lock);
  }
  el.dataset.id = b.id;
  row.appendChild(nameWrap);

  if (b.type === 'status') {
    const def = (app.statusEffective || app.statusCatalog || []).find((d) => d.name.toLowerCase() === b.name.toLowerCase());
    const bits = [];
    const rm = b.rollMod ?? def?.rollMod;
    const tk = b.tick ?? def?.tick;
    if (rm) bits.push((rm > 0 ? '+' : '') + rm + (def?.skills?.length ? ' · ' + def.skills.join(', ') : ' к броскам'));
    if (b.minutesLeft ?? def?.minutes) bits.push((b.minutesLeft ?? def.minutes) + ' мин');
    if (tk && tk.stat) bits.push(tk.stat + ' ' + (tk.delta > 0 ? '+' : '') + tk.delta + '/ход');
    if (b.duration != null) bits.push(b.duration + ' х.');
    if (bits.length) {
      // Эффект — второй строкой: справа от названия он переносился кашей.
      el.dataset.fx = bits.join(' · ');
    }
  } else if (b.value != null && b.value !== '') {
    const val = document.createElement('span');
    const numeric = b.type === 'stat' && b.max != null;
    val.className = 'block-value' + (numeric ? ' numeric' : '');
    if (numeric) val.innerHTML = `${esc(b.value)}<span class="block-max">/${esc(b.max)}</span>`;
    else val.textContent = b.value;
    row.appendChild(val);
    if (numeric) {
      const ratio = Number(b.value) / b.max;
      if (Number.isFinite(ratio) && ratio <= 0.25) el.classList.add('low');
    }
  }
  el.appendChild(row);
  if (el.dataset.fx) {
    const fx = document.createElement('div');
    fx.className = 'block-fx';
    fx.textContent = el.dataset.fx;
    el.appendChild(fx);
    delete el.dataset.fx;
  }

  if (b.type === 'stat' && b.max != null) {
    const num = Number(b.value);
    if (Number.isFinite(num) && b.max > 0) {
      const bar = document.createElement('div');
      bar.className = 'block-bar';
      const fill = document.createElement('span');
      fill.style.width = Math.max(0, Math.min(100, (num / b.max) * 100)) + '%';
      bar.appendChild(fill);
      el.appendChild(bar);
    }
  }
  if (b.description) {
    const desc = document.createElement('div');
    desc.className = 'block-desc';
    desc.textContent = b.description;
    el.appendChild(desc);
  }
  const del = document.createElement('button');
  del.className = 'block-del';
  del.title = 'Удалить блок';
  del.textContent = '✕';
  del.dataset.id = b.id;
  el.appendChild(del);
  return el;
}
