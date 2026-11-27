(() => {
  'use strict';

  const LS_STATE_KEY = 'attendos_state_v1';
  const THEME_KEY = 'attendos_theme_v1';

  let state = {
    subjects: [],
    history: [],
    settings: { defaultRequired: 75 }
  };

  let overviewFilter = 'all';
  let sortMode = 'priority';

  // --- Attendance Math ---
  function computeSubject(sub) {
    const conducted = Math.max(0, Math.floor(Number(sub.conducted) || 0));
    const attended = Math.max(0, Math.min(conducted, Math.floor(Number(sub.attended) || 0)));
    const required = Math.min(100, Math.max(1, Number(sub.required) || 75));

    if (conducted === 0) {
      return {
        conducted: 0,
        attended: 0,
        required,
        pct: 0,
        pctText: '0.0%',
        safeToSkip: 0,
        classesNeeded: 0,
        impossible100: false,
        status: 'unstarted',
        insight: 'No classes conducted yet. Mark your first class.'
      };
    }

    const pct = Math.min(100, Math.max(0, (attended / conducted) * 100));
    const pctText = `${pct.toFixed(1)}%`;
    const meets = pct + 1e-9 >= required;

    let safeToSkip = 0;
    let classesNeeded = 0;
    let impossible100 = false;

    if (meets) {
      safeToSkip = required < 100
        ? Math.max(0, Math.floor((100 * attended - required * conducted) / required))
        : 0;
    } else if (required >= 100 && attended < conducted) {
      impossible100 = true;
      classesNeeded = Infinity;
    } else {
      classesNeeded = Math.max(1, Math.ceil((required * conducted - 100 * attended) / (100 - required)));
    }

    let status = 'healthy';
    if (!meets) status = 'critical';
    else if (safeToSkip === 0 || pct < required + 5) status = 'warning';

    let insight = '';
    if (status === 'critical') {
      insight = impossible100
        ? '100% target cannot be recovered after a missed class.'
        : `Attend next ${classesNeeded} consecutive ${classesNeeded === 1 ? 'class' : 'classes'} to reach ${required}%`;
    } else if (safeToSkip === 0) {
      insight = `On the limit — attend next class to stay at or above ${required}%`;
    } else {
      insight = `Safe to skip ${safeToSkip} upcoming ${safeToSkip === 1 ? 'class' : 'classes'}`;
    }

    return {
      conducted,
      attended,
      required,
      pct,
      pctText,
      safeToSkip,
      classesNeeded,
      impossible100,
      status,
      insight
    };
  }

  function computeSummary(subjects) {
    if (!subjects.length) {
      return { total: 0, pct: 0, pctText: '—', attended: 0, conducted: 0, meeting: 0, attention: 0 };
    }

    let attended = 0;
    let conducted = 0;
    let meeting = 0;
    let attention = 0;

    for (const s of subjects) {
      const m = computeSubject(s);
      attended += m.attended;
      conducted += m.conducted;
      if (m.conducted > 0) {
        if (m.status === 'critical') attention++;
        else meeting++;
      }
    }

    const pct = conducted > 0 ? (attended / conducted) * 100 : 0;
    return {
      total: subjects.length,
      pct,
      pctText: conducted > 0 ? `${pct.toFixed(1)}%` : '0.0%',
      attended,
      conducted,
      meeting,
      attention
    };
  }

  // --- localStorage Persistence ---
  function normalize(raw) {
    return {
      subjects: Array.isArray(raw?.subjects) ? raw.subjects : [],
      history: Array.isArray(raw?.history) ? raw.history : [],
      settings: {
        defaultRequired: Math.min(100, Math.max(1, Number(raw?.settings?.defaultRequired) || 75))
      }
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(LS_STATE_KEY);
      if (raw) {
        return normalize(JSON.parse(raw));
      }
    } catch (_) {
      // Ignore corrupted JSON and start fresh
    }
    return normalize({});
  }

  function saveState() {
    try {
      localStorage.setItem(LS_STATE_KEY, JSON.stringify(normalize(state)));
    } catch (_) {
      toast('Unable to save changes to browser storage.');
    }
  }

  // --- Date Helper (YYYY-MM-DD in local time) ---
  function getDateKey(dateValue) {
    const d = new Date(dateValue);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  // --- Theme ---
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    const label = document.getElementById('theme-text-desktop');
    if (label) label.textContent = theme === 'dark' ? 'Light Theme' : 'Dark Theme';
  }

  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    const prefDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    applyTheme(saved || (prefDark ? 'dark' : 'light'));
  }

  function toggleTheme() {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    localStorage.setItem(THEME_KEY, next);
    applyTheme(next);
  }

  // --- UI Helpers ---
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));

  function toast(msg, onUndo = null) {
    const wrap = document.getElementById('toasts');
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = `<span>${esc(msg)}</span>`;
    if (onUndo) {
      const btn = document.createElement('button');
      btn.className = 'toast__undo';
      btn.type = 'button';
      btn.textContent = 'Undo';
      btn.onclick = () => {
        onUndo();
        el.remove();
      };
      el.appendChild(btn);
    }
    wrap.appendChild(el);
    setTimeout(() => {
      if (el.isConnected) el.remove();
    }, 4500);
  }

  function confirmDialog(title, msg) {
    return new Promise((resolve) => {
      const bg = document.getElementById('confirm-modal');
      document.getElementById('confirm-title').textContent = title;
      document.getElementById('confirm-msg').textContent = msg;
      bg.classList.add('is-open');
      bg.setAttribute('aria-hidden', 'false');

      const ok = document.getElementById('confirm-ok');
      const cancel = document.getElementById('confirm-cancel');
      const finish = (val) => {
        bg.classList.remove('is-open');
        bg.setAttribute('aria-hidden', 'true');
        ok.onclick = null;
        cancel.onclick = null;
        resolve(val);
      };
      ok.onclick = () => finish(true);
      cancel.onclick = () => finish(false);
    });
  }

  // --- Rendering ---
  function renderBento() {
    const sum = computeSummary(state.subjects);
    const r = 36;
    const circ = 2 * Math.PI * r;
    const offset = circ - (sum.pct / 100) * circ;

    document.getElementById('bento-summary').innerHTML = `
      <div class="bento__card bento__card--hero">
        <div class="ring-wrap" aria-hidden="true">
          <svg class="ring" width="92" height="92" viewBox="0 0 92 92">
            <circle class="ring__bg" cx="46" cy="46" r="${r}"></circle>
            <circle class="ring__fg" cx="46" cy="46" r="${r}" stroke-dasharray="${circ.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}"></circle>
          </svg>
        </div>
        <div>
          <span class="bento__label">Overall Attendance</span>
          <div class="bento__num bento__num--lg">${sum.pctText}</div>
          <p class="bento__meta">${sum.total ? `${sum.attended} / ${sum.conducted} classes attended` : 'Add subjects to get started'}</p>
        </div>
      </div>

      <div class="bento__card">
        <div>
          <span class="bento__label">Total Subjects</span>
          <div class="bento__num">${sum.total}</div>
        </div>
        <p class="bento__meta">${sum.meeting} meeting target</p>
      </div>

      <div class="bento__card">
        <div>
          <span class="bento__label">Needs Attention</span>
          <div class="bento__num" style="color:${sum.attention > 0 ? 'var(--critical)' : 'var(--healthy)'}">${sum.attention}</div>
        </div>
        <p class="bento__meta">${sum.attention > 0 ? 'Below required threshold' : 'No critical shortfalls'}</p>
      </div>
    `;
  }

  function subjectCardHTML(sub, idx) {
    const m = computeSubject(sub);
    return `
      <article class="card card--${m.status}" style="animation-delay:${Math.min(idx * 40, 280)}ms">
        <div class="card__top">
          <div>
            <div class="badges">
              ${sub.code ? `<span class="tag tag--code">${esc(sub.code)}</span>` : ''}
              <span class="tag">${esc(sub.type || 'Lecture')}</span>
              ${sub.credits !== null && sub.credits !== undefined ? `<span class="tag font-mono">${esc(sub.credits)} Cr</span>` : ''}
              <span class="tag font-mono">Req ${m.required}%</span>
            </div>
            <h3 class="card__title">${esc(sub.name)}</h3>
          </div>
          <button class="icon-btn" data-action="edit" data-id="${esc(sub.id)}" type="button" aria-label="Edit ${esc(sub.name)}">✎</button>
        </div>

        <div>
          <div class="card__metrics">
            <span class="card__pct">${m.pctText}</span>
            <span class="card__frac">${m.attended} / ${m.conducted} classes</span>
          </div>
          <div class="bar">
            <div class="bar__fill bar__fill--${m.status}" style="width:${m.pct.toFixed(1)}%"></div>
            <div class="bar__marker" style="left:${m.required}%" title="Required ${m.required}%"></div>
          </div>
        </div>

        <div class="insight insight--${m.status}">${esc(m.insight)}</div>

        <div class="card__actions">
          <button class="mark-btn mark-btn--present" data-action="present" data-id="${esc(sub.id)}" type="button">Present</button>
          <button class="mark-btn mark-btn--absent" data-action="absent" data-id="${esc(sub.id)}" type="button">Absent</button>
        </div>
      </article>
    `;
  }

  function emptyHTML(msg, showAdd = false) {
    return `
      <div class="empty">
        <h3 class="empty__title">${esc(msg)}</h3>
        <p class="empty__desc">Track sessions, see safe skips, and know how many classes bring you back on track.</p>
        ${showAdd ? '<button class="btn btn--primary" data-action="open-modal" type="button">+ Add Subject</button>' : ''}
      </div>
    `;
  }

  function renderHistory() {
    const selSub = document.getElementById('history-subject');
    const selStat = document.getElementById('history-status');
    const prevSub = selSub.value;

    selSub.innerHTML = `<option value="all">All Subjects</option>` +
      state.subjects.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('');
    selSub.value = state.subjects.some((s) => s.id === prevSub) ? prevSub : 'all';

    const subMap = new Map(state.subjects.map((s) => [s.id, s.name]));
    const items = state.history
      .filter((h) => selSub.value === 'all' || h.subjectId === selSub.value)
      .filter((h) => selStat.value === 'all' || h.status === selStat.value)
      .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

    const box = document.getElementById('history-list');
    if (!items.length) {
      box.innerHTML = emptyHTML('No attendance history yet');
      return;
    }

    box.innerHTML = items.map((h) => {
      const d = new Date(h.timestamp);
      const dt = `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })} · ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
      const isPresent = h.status === 'present';
      return `
        <div class="h-row">
          <div>
            <div class="h-row__title">${esc(subMap.get(h.subjectId) || h.subjectName || 'Subject')}</div>
            <div class="h-row__date">${esc(dt)}</div>
          </div>
          <div class="row-gap">
            <span class="chip ${isPresent ? 'chip--present' : 'chip--absent'}">${isPresent ? 'Present' : 'Absent'}</span>
            <button class="icon-btn" data-action="del-log" data-id="${esc(h.id)}" type="button" aria-label="Delete log">✕</button>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderAll() {
    document.getElementById('nav-count').textContent = state.subjects.length;
    renderBento();

    const filtered = state.subjects.filter((s) => {
      if (overviewFilter === 'all') return true;
      const m = computeSubject(s);
      if (overviewFilter === 'attention') return m.status === 'critical' || m.status === 'warning';
      if (overviewFilter === 'healthy') return m.status === 'healthy';
      return true;
    });

    document.getElementById('overview-cards').innerHTML = filtered.length
      ? filtered.map((s, i) => subjectCardHTML(s, i)).join('')
      : emptyHTML(state.subjects.length ? 'No subjects in this filter' : 'No subjects added yet', !state.subjects.length);

    const sorted = [...state.subjects].sort((a, b) => {
      const ma = computeSubject(a);
      const mb = computeSubject(b);
      if (sortMode === 'lowest') return ma.pct - mb.pct;
      if (sortMode === 'highest') return mb.pct - ma.pct;
      if (sortMode === 'name') return a.name.localeCompare(b.name);
      const rank = { critical: 0, warning: 1, healthy: 2, unstarted: 3 };
      return (rank[ma.status] - rank[mb.status]) || (ma.pct - mb.pct);
    });

    document.getElementById('all-cards').innerHTML = sorted.length
      ? sorted.map((s, i) => subjectCardHTML(s, i)).join('')
      : emptyHTML('No subjects added yet', true);

    renderHistory();
    document.getElementById('default-req-input').value = state.settings.defaultRequired;
  }

  // --- Modal & Form ---
  function openModal(sub = null) {
    const bg = document.getElementById('subject-modal');
    document.getElementById('subject-form').reset();
    document.querySelectorAll('.err').forEach((e) => (e.textContent = ''));

    const delBtn = document.getElementById('delete-sub-btn');
    if (sub) {
      document.getElementById('modal-heading').textContent = 'Edit Subject';
      document.getElementById('sub-id').value = sub.id;
      document.getElementById('sub-name').value = sub.name;
      document.getElementById('sub-code').value = sub.code || '';
      document.getElementById('sub-credits').value = sub.credits ?? '';
      document.getElementById('sub-type').value = sub.type || 'Lecture';
      document.getElementById('sub-req').value = sub.required ?? 75;
      document.getElementById('sub-conducted').value = sub.conducted ?? 0;
      document.getElementById('sub-attended').value = sub.attended ?? 0;
      delBtn.classList.remove('is-hidden');
    } else {
      document.getElementById('modal-heading').textContent = 'Add Subject';
      document.getElementById('sub-id').value = '';
      document.getElementById('sub-req').value = state.settings.defaultRequired;
      document.getElementById('sub-conducted').value = 0;
      document.getElementById('sub-attended').value = 0;
      delBtn.classList.add('is-hidden');
    }

    bg.classList.add('is-open');
    bg.setAttribute('aria-hidden', 'false');
    setTimeout(() => document.getElementById('sub-name').focus(), 30);
  }

  function closeModal() {
    const bg = document.getElementById('subject-modal');
    bg.classList.remove('is-open');
    bg.setAttribute('aria-hidden', 'true');
  }

  function onFormSubmit(e) {
    e.preventDefault();
    document.querySelectorAll('.err').forEach((el) => (el.textContent = ''));

    const id = document.getElementById('sub-id').value.trim();
    const name = document.getElementById('sub-name').value.trim();
    const code = document.getElementById('sub-code').value.trim();
    const credRaw = document.getElementById('sub-credits').value.trim();
    const type = document.getElementById('sub-type').value;
    const required = Number(document.getElementById('sub-req').value);
    const conducted = Number(document.getElementById('sub-conducted').value);
    const attended = Number(document.getElementById('sub-attended').value);

    let ok = true;
    if (!name) {
      document.getElementById('err-name').textContent = 'Subject name is required.';
      ok = false;
    }
    if (credRaw !== '' && (Number.isNaN(Number(credRaw)) || Number(credRaw) < 0)) {
      document.getElementById('err-credits').textContent = 'Must be 0 or higher.';
      ok = false;
    }
    if (Number.isNaN(required) || required < 1 || required > 100) {
      document.getElementById('err-req').textContent = 'Must be between 1 and 100.';
      ok = false;
    }
    if (!Number.isInteger(conducted) || conducted < 0) {
      document.getElementById('err-conducted').textContent = 'Enter a non-negative whole number.';
      ok = false;
    }
    if (!Number.isInteger(attended) || attended < 0) {
      document.getElementById('err-attended').textContent = 'Enter a non-negative whole number.';
      ok = false;
    } else if (attended > conducted) {
      document.getElementById('err-attended').textContent = 'Cannot exceed classes conducted.';
      ok = false;
    }
    if (!ok) return;

    const record = {
      id: id || `s_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name,
      code,
      credits: credRaw === '' ? null : Number(credRaw),
      type,
      required,
      conducted,
      attended
    };

    if (id) {
      const idx = state.subjects.findIndex((s) => s.id === id);
      if (idx !== -1) state.subjects[idx] = record;
      toast(`Updated ${name}`);
    } else {
      state.subjects.push(record);
      toast(`Added ${name}`);
    }

    closeModal();
    saveState();
    renderAll();
  }

  function markClass(id, status) {
    const sub = state.subjects.find((s) => s.id === id);
    if (!sub) return;

    const now = new Date();
    const todayKey = getDateKey(now);

    // Prevent duplicate attendance entries for the same subject and date
    const alreadyMarkedToday = state.history.some(
      (h) => h.subjectId === sub.id && (h.dateKey || getDateKey(h.timestamp)) === todayKey
    );

    if (alreadyMarkedToday) {
      toast(`Attendance already recorded today for ${sub.name}`);
      return;
    }

    const prevC = sub.conducted;
    const prevA = sub.attended;
    sub.conducted += 1;
    if (status === 'present') sub.attended += 1;

    const entry = {
      id: `h_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      subjectId: sub.id,
      subjectName: sub.name,
      status,
      dateKey: todayKey,
      timestamp: now.toISOString()
    };
    state.history.push(entry);

    saveState();
    renderAll();

    toast(`Marked ${status === 'present' ? 'Present' : 'Absent'} · ${sub.name}`, () => {
      sub.conducted = prevC;
      sub.attended = prevA;
      state.history = state.history.filter((x) => x.id !== entry.id);
      saveState();
      renderAll();
    });
  }

  function deleteHistoryEntry(logId) {
    const entry = state.history.find((h) => h.id === logId);
    if (!entry) return;

    // Recalculate corresponding subject's attendance totals
    const sub = state.subjects.find((s) => s.id === entry.subjectId);
    if (sub) {
      sub.conducted = Math.max(0, (Number(sub.conducted) || 0) - 1);
      if (entry.status === 'present') {
        sub.attended = Math.max(0, (Number(sub.attended) || 0) - 1);
      }
      sub.attended = Math.min(sub.attended, sub.conducted);
    }

    state.history = state.history.filter((h) => h.id !== logId);
    saveState();
    renderAll();
    toast('Log entry removed and attendance updated');
  }

  function switchView(view) {
    document.querySelectorAll('.view').forEach((v) => {
      const active = v.id === `view-${view}`;
      v.classList.toggle('is-active', active);
      v.hidden = !active;
    });
    document.querySelectorAll('[data-view]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.view === view);
    });
  }

  // --- Boot ---
  document.addEventListener('DOMContentLoaded', () => {
    initTheme();
    document.getElementById('today-label').textContent = new Date().toLocaleDateString(undefined, {
      weekday: 'long',
      month: 'long',
      day: 'numeric'
    });

    state = loadState();
    renderAll();

    document.getElementById('theme-toggle-desktop').onclick = toggleTheme;
    document.getElementById('theme-toggle-mobile').onclick = toggleTheme;
    document.getElementById('subject-form').onsubmit = onFormSubmit;

    document.addEventListener('click', (e) => {
      const nav = e.target.closest('[data-view]');
      if (nav) {
        switchView(nav.dataset.view);
        return;
      }

      const act = e.target.closest('[data-action]');
      if (!act) return;
      const { action, id } = act.dataset;

      if (action === 'open-modal') {
        openModal(null);
      } else if (action === 'close-modal') {
        closeModal();
      } else if (action === 'edit') {
        const sub = state.subjects.find((s) => s.id === id);
        if (sub) openModal(sub);
      } else if (action === 'present') {
        markClass(id, 'present');
      } else if (action === 'absent') {
        markClass(id, 'absent');
      } else if (action === 'del-log') {
        deleteHistoryEntry(id);
      }
    });

    document.getElementById('delete-sub-btn').onclick = async () => {
      const id = document.getElementById('sub-id').value;
      const sub = state.subjects.find((s) => s.id === id);
      if (!sub) return;
      const ok = await confirmDialog('Delete Subject?', `Remove "${sub.name}"?`);
      if (!ok) return;
      state.subjects = state.subjects.filter((s) => s.id !== id);
      closeModal();
      saveState();
      renderAll();
      toast(`Deleted ${sub.name}`);
    };

    document.getElementById('overview-pills').onclick = (e) => {
      const pill = e.target.closest('[data-filter]');
      if (!pill) return;
      overviewFilter = pill.dataset.filter;
      document.querySelectorAll('#overview-pills .pill').forEach((p) => p.classList.toggle('is-active', p === pill));
      renderAll();
    };

    document.getElementById('sort-select').onchange = (e) => {
      sortMode = e.target.value;
      renderAll();
    };
    document.getElementById('history-subject').onchange = renderHistory;
    document.getElementById('history-status').onchange = renderHistory;

    document.getElementById('save-default-btn').onclick = () => {
      const v = Number(document.getElementById('default-req-input').value);
      if (Number.isNaN(v) || v < 1 || v > 100) {
        toast('Enter a value between 1 and 100');
        return;
      }
      state.settings.defaultRequired = Math.round(v);
      saveState();
      renderAll();
      toast(`Default requirement set to ${state.settings.defaultRequired}%`);
    };

    document.getElementById('reset-btn').onclick = async () => {
      const ok = await confirmDialog('Clear All Data?', 'Delete all subjects and history from this browser?');
      if (!ok) return;
      state = { subjects: [], history: [], settings: { defaultRequired: 75 } };
      saveState();
      renderAll();
      toast('All data cleared');
    };

    document.getElementById('subject-modal').onclick = (e) => {
      if (e.target.id === 'subject-modal') closeModal();
    };
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeModal();
    });
  });
})();