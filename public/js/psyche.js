// Черновики живут только в открытом редакторе и поле ввода.
let profileRevision = 0;
let lineRevision = 0;
function showProfile(p = {}) {
  profileRevision++;
  $('heroFocus').value = p?.focus || '';
  $('heroSpeech').value = p?.speech || '';
  renderScales('heroAxes', app.axes, p, 100);
  renderScales('heroSensitivity', app.eventLabels, p?.sensitivity, 200);
}
function renderScales(container, labels, values, max) {
  $(container).replaceChildren();
  for (const [id, label] of Object.entries(labels || {})) {
    const row = document.createElement('label');
    const slider = document.createElement('input');
    const score = document.createElement('output');
    slider.type = 'range';
    slider.dataset.axis = id;
    slider.max = max;
    slider.value = values?.[id] ?? max / 2;
    slider.oninput = () => { score.value = slider.value; };
    slider.oninput();
    row.append(label, slider, score);
    $(container).append(row);
  }
}
function readProfile() {
  const values = { speech: $('heroSpeech').value, focus: $('heroFocus').value };
  for (const el of $('heroAxes').querySelectorAll('input')) values[el.dataset.axis] = Number(el.value);
  values.sensitivity = {};
  for (const el of $('heroSensitivity').querySelectorAll('input')) values.sensitivity[el.dataset.axis] = Number(el.value);
  return values;
}
function clearLines() {
  lineRevision++;
  $('heroLines').hidden = true;
  $('heroLines').replaceChildren();
}
function renderPsychology(data) {
  clearLines();
  if (data.eventLabels) app.eventLabels = data.eventLabels;
  if (data.axes) app.axes = data.axes;
  if (!data.mood) return;
  const panel = $('heroMood');
  panel.hidden = !data.mood.length;
  panel.replaceChildren();
  for (const f of data.mood) {
    const row = document.createElement('details');
    const title = document.createElement('summary');
    title.textContent = f.label + ' · ' + f.value + '/100';
    row.append(title, f.stage + ' · ', f.source + ' — ' + f.reason);
    const dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.className = 'link-btn';
    dismiss.textContent = 'Снять эмоцию';
    dismiss.onclick = async () => {
      if (sending) return;
      try {
        const updated = await api('/api/characters/' + app.activeCharacterId, {
          method: 'PUT', body: JSON.stringify({ dismissFeeling: f.id }),
        });
        applyState(updated);
      } catch (e) { toast(e.message); }
    };
    row.append(' ', dismiss);
    panel.append(row);
  }
}
async function requestHeroDraft(button, body) {
  const text = button.textContent;
  button.disabled = true;
  button.textContent = 'Подбираю…';
  try { return await api('/api/hero-draft', { method: 'POST', body: JSON.stringify(body) }); }
  catch (e) { toast(e.message); }
  finally { button.disabled = false; button.textContent = text; }
}
$('heroPersonality').addEventListener('input', () => profileRevision++);
$('fillProfile').onclick = async () => {
  const persona = $('charPersona').value.trim();
  if (!persona) return toast('Сначала заполни описание героя.');
  const rev = profileRevision;
  const data = await requestHeroDraft($('fillProfile'), { kind: 'profile', persona });
  if (data && rev === profileRevision && persona === $('charPersona').value.trim()) showProfile({ ...data.profile, sensitivity: readProfile().sensitivity });
};
function updateSpeechChoice() {
  $('preserveSpeechLabel').hidden = $('reactionMode').value === 'silent';
  clearLines();
}
updateSpeechChoice();
$('reactionMode').addEventListener('change', updateSpeechChoice);
$('preserveSpeech').addEventListener('change', clearLines);
inputEl.addEventListener('input', clearLines);
$('oocToggle').addEventListener('click', clearLines);
$('suggestLine').onclick = async () => {
  if (sending || oocMode) return toast('Реакции доступны между ходами в режиме игры.');
  if (!$('heroLines').hidden) return clearLines();
  const intent = inputEl.value;
  const rev = lineRevision;
  const data = await requestHeroDraft($('suggestLine'), { intent, mode: $('reactionMode').value, preserveSpeech: $('preserveSpeech').checked });
  if (!data || rev !== lineRevision || intent !== inputEl.value || sending || oocMode) return;
  const panel = $('heroLines');
  panel.hidden = false;
  panel.append('Выбери вариант для правки. Он заменит черновик.');
  for (const line of data.lines) {
    const option = document.createElement('button');
    option.type = 'button';
    option.textContent = line;
    option.onclick = () => {
      if (sending || oocMode || rev !== lineRevision) return;
      inputEl.value = line;
      inputEl.dispatchEvent(new Event('input', { bubbles: true }));
      inputEl.focus();
    };
    panel.append(option);
  }
};
