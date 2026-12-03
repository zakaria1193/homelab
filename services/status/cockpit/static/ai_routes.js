// List view and page lifecycle for AI Routes. State, lookups, quota maths,
// edits, and API persistence live in ai_routes_state.js.

if (new URLSearchParams(window.location.search).get('embedded') === '1') {
  document.body.classList.add('embedded');
}

let quotaRetryTimer = null;

function banner(msg, isErr) {
  const b = document.getElementById('msgBanner');
  b.className = 'msg-banner ' + (isErr ? 'err' : 'ok');
  b.textContent = msg;
  b.style.display = 'block';
  setTimeout(() => { b.style.display = 'none'; }, 4000);
}

// One chip per meter: Claude's two bars, then each agy model group's.
function quotaChips(u) {
  const { chips: items, reserve, reserveYieldAt } = quotaChipsData(u);
  const chips = items.map(c => {
    const reserveTag = c.inReserve ? ' <span style="font-size: 10px; opacity: 0.85;">(in reserve)</span>' : '';
    const title = (c.reset ? 'resets ' + c.reset : '') + (c.inReserve ? ' · standard classes yielded at ' + c.reserveYieldAt + '%' : '');
    return `<span class="qchip ${c.level}" title="${esc(title)}">${esc(c.label)} <strong>${c.pct}%</strong>${reserveTag}</span>`;
  });
  if (reserve > 0) {
    chips.push(`<span class="qchip reserve-chip" style="background: rgba(59, 130, 246, 0.12); color: #60a5fa; border: 1px solid rgba(59, 130, 246, 0.3); font-weight: 500;" title="20% quota headroom (80%–97%) reserved exclusively for critical classes (maintenance, managerial-audit). Standard dev yields at 80%.">🛡️ ${reserve}% Reserve (${reserveYieldAt}% cap)</span>`);
  }
  return chips;
}

function renderQuota(usage) {
  state.usage = usage || state.usage;
  const u = state.usage;
  const warnEl = document.getElementById('quotaWarningBanner');
  if (!u) return;
  const claudeOk = u.claude && u.claude.state === 'ok';
  const agyOk = u.agy && u.agy.state === 'ok';
  const strip = document.getElementById('quotaStrip');
  if (strip) {
    const chips = quotaChips(u);
    strip.innerHTML = chips.length ? chips.join('') : '<span class="muted">Plan usage unknown</span>';
  }

  const warnings = [
    ...((u.claude && u.claude.warnings) || []),
    ...((u.agy && u.agy.warnings) || [])
  ];
  if (warnEl) {
    if (warnings.length > 0) {
      warnEl.textContent = '⚠️ CLI Quota Parser Warning: ' + warnings.join(' | ');
      warnEl.style.display = 'block';
    } else {
      warnEl.style.display = 'none';
    }
  }

  if (strip && !(claudeOk && agyOk)) {
    const detail = (!claudeOk && u.claude && u.claude.detail) || (!agyOk && u.agy && u.agy.detail) || 'refreshing';
    strip.insertAdjacentHTML('beforeend', `<span class="muted">probing (${esc(detail)})…</span>`);
  }
}

async function pollQuota(force) {
  try {
    const url = '/api/usage' + (force ? '?refresh=1' : '');
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return;
    const u = await res.json();
    if (u) {
      const wasDegraded = !state.usage || (state.usage.claude && state.usage.claude.state !== 'ok') || (state.usage.agy && state.usage.agy.state !== 'ok');
      renderQuota(u);
      renderClasses();
      if (typeof renderBoard === 'function') renderBoard();
      const isDegraded = !u.claude || u.claude.state !== 'ok' || !u.agy || u.agy.state !== 'ok';
      if (isDegraded || force) {
        clearTimeout(quotaRetryTimer);
        quotaRetryTimer = setTimeout(() => pollQuota(false), 3000);
      } else if (wasDegraded) {
        loadRoutes(false);
      }
    } else {
      clearTimeout(quotaRetryTimer);
      quotaRetryTimer = setTimeout(() => pollQuota(false), 2500);
    }
  } catch (e) {
    // ignore transient poll error
  }
}

function setClassAllowanceOverride(name) {
  const cls = state.classes[name];
  if (!cls) return;
  const cur = classPrimaryAt(name, cls);
  const raw = prompt(`Temporary 5h-slot allowance % for "${name}" (1-100):`, String(cur));
  if (raw === null) return;
  const res = setClassAllowanceOverrideValue(name, raw);
  if (!res.ok) {
    alert(res.error);
    return;
  }
  setDirty(true);
  renderClasses();
  if (typeof renderBoard === 'function') renderBoard();
}

function clearClassAllowanceOverride(name) {
  if (!clearClassAllowanceOverrideValue(name)) return;
  setDirty(true);
  renderClasses();
  if (typeof renderBoard === 'function') renderBoard();
}

function renderClassLiveCell(cell, name, c) {
  const info = computeClassLiveState(name, c);
  cell.innerHTML = `
    <div><span class="state-pill ${info.state}">${esc(info.pillText)}</span></div>
    <div><span class="badge model-tag class-model">${esc(info.effectiveText)}</span></div>
    <div class="state-sub">${info.subText}</div>
  `;
}

function fallbackModelOptionsHtml(fbTool, selectedModel) {
  if (!fbTool) return '<option value="">(no fallback)</option>';
  const list = (state.available_models && state.available_models[fbTool]) || [];
  const defaultModel = fbTool === 'agy' ? 'gemini-4-argon-medium' : 'claude-sonnet-5';
  const target = selectedModel && list.includes(selectedModel) ? selectedModel : defaultModel;
  return list.map(m => `<option value="${esc(m)}" ${m === target ? 'selected' : ''}>${esc(m)}</option>`).join('');
}

function renderClasses() {
  const tbody = document.getElementById('classesTbody');
  if (!tbody) return;
  tbody.innerHTML = '';
  const entries = Object.entries(state.classes).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" style="text-align: center; color: var(--muted); padding: 20px;">No classes configured.</td></tr>';
    return;
  }

  for (const [name, c] of entries) {
    const tr = document.createElement('tr');
    tr.dataset.className = name;
    const fbStep = getFirstFallbackStep(c);
    const fbTool = fbStep ? fbStep.tool : '';
    const fbModel = fbStep ? fbStep.model : '';
    const isStale = state.stale.classes.includes(name);
    const isOverridden = state.overridden.classes.includes(name);
    const overrideTag = isStale
      ? ` <button type="button" class="btn secondary small" title="Override refers to a class aicli.toml no longer defines" onclick="resetRoute('classes', '${esc(name)}')">stale override · Remove</button>`
      : isOverridden
        ? ` <button type="button" class="btn secondary small" onclick="resetRoute('classes', '${esc(name)}')">overridden · Reset</button>`
        : '';

    tr.innerHTML = `
      <td><span class="badge class-name">${esc(name)}</span>${c.priority === 'critical' ? ' <span class="chip priority-critical" style="color: #f87171; border-color: rgba(239, 68, 68, 0.4);">critical</span>' : ''}${overrideTag}</td>
      <td>
        <div><strong>${esc(c.description || '')}</strong></div>
        <div style="color: var(--muted); font-size: 11px; margin-top: 2px;">Frequency: ${esc(c.frequency || 'N/A')}</div>
      </td>
      <td>
        <div class="route-controls">
          <select class="form-control class-tool" title="Primary CLI tool" onchange="onClassChange(this.closest('tr'))">
            <option value="claude" ${c.tool === 'claude' ? 'selected' : ''}>Claude Code</option>
            <option value="agy" ${c.tool === 'agy' ? 'selected' : ''}>Gemini (agy)</option>
          </select>
          <select class="form-control class-tier" title="Primary tier" onchange="onClassChange(this.closest('tr'))">
            <option value="low" ${c.tier === 'low' ? 'selected' : ''}>low</option>
            <option value="default" ${(!c.tier || c.tier === 'default') ? 'selected' : ''}>default</option>
            <option value="deep" ${c.tier === 'deep' ? 'selected' : ''}>deep</option>
          </select>
          <select class="form-control class-effort" title="Primary reasoning effort" onchange="onClassChange(this.closest('tr'))">
            <option value="low" ${c.effort === 'low' ? 'selected' : ''}>effort: low</option>
            <option value="medium" ${(!c.effort || c.effort === 'medium') ? 'selected' : ''}>effort: medium</option>
            <option value="high" ${c.effort === 'high' ? 'selected' : ''}>effort: high</option>
          </select>
          <select class="form-control class-priority" title="Workload priority (critical gets full quota ceiling; standard yields at reserve threshold)" onchange="onClassChange(this.closest('tr'))">
            <option value="standard" ${c.priority !== 'critical' ? 'selected' : ''}>standard</option>
            <option value="critical" ${c.priority === 'critical' ? 'selected' : ''}>critical</option>
          </select>
        </div>
        <div class="state-sub">Primary model: <code>${esc(classPrimaryModel(c))}</code></div>
        ${(c.allowance || activeAllowanceOverride(name, c)) ? (() => {
          const ov = activeAllowanceOverride(name, c);
          const jn = esc(JSON.stringify(name));
          const cap = c.allowance ? `<span class="badge">${esc(c.allowance)}% cap</span>` : '';
          const ovBadge = ov
            ? ` <span class="badge">Override: ${esc(ov.pct)}%${ov.expires_at ? ` until ${esc(formatReset(ov.expires_at, 'five_hour') || ov.expires_at)}` : ''}</span> <button type="button" class="btn secondary small" onclick="clearClassAllowanceOverride(${jn})">Clear override</button>`
            : '';
          return `<div class="state-sub">${cap}${ovBadge} <button type="button" class="btn secondary small" onclick="setClassAllowanceOverride(${jn})">Override 5h cap</button></div>`;
        })() : ''}
      </td>
      <td>
        <div class="route-controls">
          <select class="form-control class-fb-tool" title="Fallback tool when primary quota >= 95%" onchange="onFallbackToolChange(this.closest('tr'))">
            <option value="" ${!fbTool ? 'selected' : ''}>No fallback</option>
            <option value="agy" ${fbTool === 'agy' ? 'selected' : ''}>Fallback: agy</option>
            <option value="claude" ${fbTool === 'claude' ? 'selected' : ''}>Fallback: claude</option>
          </select>
          <select class="form-control class-fb-model" title="Fallback model" style="${fbTool ? '' : 'display:none;'}" onchange="onClassChange(this.closest('tr'))">
            ${fallbackModelOptionsHtml(fbTool, fbModel)}
          </select>
        </div>
      </td>
      <td class="class-live-cell"></td>
    `;
    renderClassLiveCell(tr.querySelector('.class-live-cell'), name, c);
    tbody.appendChild(tr);
  }
}

function onFallbackToolChange(tr) {
  const fbTool = tr.querySelector('.class-fb-tool').value;
  const fbModelSel = tr.querySelector('.class-fb-model');
  if (!fbTool) {
    fbModelSel.style.display = 'none';
    fbModelSel.innerHTML = '<option value="">(no fallback)</option>';
  } else {
    fbModelSel.style.display = '';
    fbModelSel.innerHTML = fallbackModelOptionsHtml(fbTool, '');
  }
  onClassChange(tr);
}

function onClassChange(tr) {
  const className = tr.dataset.className;
  const tool = tr.querySelector('.class-tool').value;
  const tier = tr.querySelector('.class-tier').value;
  const effort = tr.querySelector('.class-effort').value;
  const prioritySel = tr.querySelector('.class-priority');
  const priority = prioritySel ? prioritySel.value : '';
  const fbTool = tr.querySelector('.class-fb-tool').value;
  const fbModel = tr.querySelector('.class-fb-model').value;

  setClassTool(className, tool);
  setClassTier(className, tier);
  setClassEffort(className, effort);
  setClassPriority(className, priority);
  if (fbTool && fbModel) {
    setClassFallbackStep(className, 0, fbTool, fbModel);
  } else {
    clearClassFallback(className);
  }
  setDirty(true);
  renderClassLiveCell(tr.querySelector('.class-live-cell'), className, state.classes[className]);
}

function renderClients() {
  const tbody = document.getElementById('clientsTbody');
  tbody.innerHTML = '';
  const modelList = document.getElementById('modelList');
  if (modelList) {
    const all = Object.values(state.available_models || {}).flat();
    modelList.innerHTML = [...new Set(all)].map(m => `<option value="${esc(m)}"></option>`).join('');
  }
  const entries = Object.entries(state.clients).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; color: var(--muted); padding: 16px;">No clients configured.</td></tr>';
    return;
  }

  for (const [clientId, c] of entries) {
    const tr = document.createElement('tr');
    tr.dataset.client = clientId;
    const descText = c.description ? esc(c.description) : '<span style="color:var(--muted); font-style:italic;">Default client</span>';
    const freqText = c.frequency ? `<div style="font-size: 11px; color: var(--muted); margin-top: 2px;">${esc(c.frequency)}</div>` : '';
    const hasModelOvr = Boolean(c.temporary_override || c.model);
    const toolTitle = hasModelOvr ? 'Follows the temporary override; clear the temporary override to pick a tool.' : '';
    const tierTitle = hasModelOvr ? 'Follows the temporary override; clear the temporary override to pick a tier.' : '';
    tr.innerHTML = `
      <td><code>${esc(clientId)}</code></td>
      <td>
        <div>${descText}</div>
        ${freqText}
      </td>
      <td>
        <select class="form-control client-class" onchange="onClientClassChange(this.closest('tr'))">
          <option value="">(none)</option>
          ${Object.keys(state.classes).map(k => `<option value="${esc(k)}" ${c.class === k ? 'selected' : ''}>${esc(k)}</option>`).join('')}
        </select>
      </td>
      <td>
        <select class="form-control client-tool" onchange="onClientToolTierChange(this.closest('tr'))"${hasModelOvr ? ' disabled' : ''}${toolTitle ? ` title="${esc(toolTitle)}"` : ''}>
          <option value="" ${!c.tool ? 'selected' : ''}>Inherit from class</option>
          <option value="claude" ${c.tool === 'claude' ? 'selected' : ''}>Claude Code</option>
          <option value="agy" ${c.tool === 'agy' ? 'selected' : ''}>Gemini (agy)</option>
        </select>
      </td>
      <td>
        <select class="form-control client-tier" onchange="onClientToolTierChange(this.closest('tr'))"${hasModelOvr ? ' disabled' : ''}${tierTitle ? ` title="${esc(tierTitle)}"` : ''}>
          <option value="" ${!c.tier ? 'selected' : ''}>Inherit from class</option>
          <option value="low" ${c.tier === 'low' ? 'selected' : ''}>low</option>
          <option value="default" ${c.tier === 'default' ? 'selected' : ''}>default</option>
          <option value="deep" ${c.tier === 'deep' ? 'selected' : ''}>deep</option>
        </select>
      </td>
      <td>
        <input type="text" class="form-control client-model client-temporary-override" list="modelList" placeholder="temporary_override (5h max)"
               title="temporary_override lasts up to 5 hours. Reuse an existing class or define one in aicli.toml instead of using permanent overrides."
               value="${esc(c.temporary_override || c.model || '')}" onchange="onClientModelChange(this.closest('tr'))">
        ${(c.temporary_override || c.model) && (c.temporary_override_expires_at || c.model_expires_at) ? `<div style="font-size: 11px; color: var(--accent); margin-top: 2px;" title="${esc(c.temporary_override_expires_at || c.model_expires_at)}">⏳ temporary_override: expires ${esc(formatReset(c.temporary_override_expires_at || c.model_expires_at, 'five_hour') || (c.temporary_override_expires_at || c.model_expires_at))}</div>` : ''}
      </td>
      <td style="text-align: right;">
        <button type="button" class="btn danger small" onclick="removeClient(this.closest('tr').dataset.client)">${state.default_clients.includes(clientId) ? 'Reset' : 'Remove'}</button>
      </td>
    `;
    tbody.appendChild(tr);
  }
}

// Drops a class's or client's whole state-file override - "Reset" for a
// row aicli.toml still defines (back to its default), "Remove" for one that
// only exists because the cockpit or `aicli route` added it. Applied right
// away, not deferred to Save, since there is no "undo" edit to batch here.
async function resetRoute(section, name) {
  const data = await postResetRoute(section, name);
  if (data.ok === false) {
    banner("Failed to reset " + name + ": " + (data.message || "request failed"), true);
    return;
  }
  banner((state.default_classes.includes(name) || state.default_clients.includes(name) ? "Reset " : "Removed ") + name + ".");
  loadRoutes(false);
}

function onClientClassChange(tr) {
  const clientId = tr.dataset.client;
  const cls = tr.querySelector('.client-class').value;
  const res = setClientClass(clientId, cls);
  if (!res.ok) {
    if (res.error) banner(res.error, true);
    renderClients();
    return;
  }
  if (!res.changed) return;
  setDirty(true);
  renderAll();
}

function onClientToolTierChange(tr) {
  const clientId = tr.dataset.client;
  const tool = tr.querySelector('.client-tool').value;
  const tier = tr.querySelector('.client-tier').value;
  setClientToolTier(clientId, tool, tier);
  setDirty(true);
  if (typeof renderBoard === 'function') renderBoard();
}

function onClientModelChange(tr) {
  const clientId = tr.dataset.client;
  const overrideVal = (tr.querySelector('.client-temporary-override') || tr.querySelector('.client-model')).value;
  setClientModel(clientId, overrideVal);
  setDirty(true);
  renderAll();
}

function addClientRow() {
  const clientId = prompt("Enter client identifier (e.g. pjm:auto-execute, or pjm:auto-spec@deep-spec to pin it for one class):");
  if (!clientId || !clientId.trim()) return;
  const res = addClient(clientId);
  if (!res.ok) {
    if (res.error) alert(res.error);
    return;
  }
  setDirty(true);
  renderAll();
}

function removeClient(clientId) {
  resetRoute('clients', clientId);
}

// Both views draw from `state`; the board lives in ai_routes_board.js.
function renderAll() {
  renderClasses();
  renderClients();
  renderProjects();
  if (typeof renderBoard === 'function') renderBoard();
}

function setDirty(on) {
  const tag = document.getElementById('dirtyTag');
  if (tag) tag.style.display = on ? '' : 'none';
  const fab = document.getElementById('saveFab');
  if (fab) {
    fab.classList.toggle('dirty', !!on);
    fab.title = fab.ariaLabel = on ? 'Save all routes (unsaved changes)' : 'Save all routes';
  }
}

// Feedback beside the floating Save, where the eye already is.
let saveToastTimer = null;
function saveFeedback(kind, msg) {
  const fab = document.getElementById('saveFab');
  const t = document.getElementById('saveToast');
  if (fab) {
    fab.classList.remove('saving', 'ok', 'err');
    if (kind) fab.classList.add(kind);
    fab.disabled = kind === 'saving';
  }
  if (!t) return;
  clearTimeout(saveToastTimer);
  t.className = 'save-toast' + (msg ? ' show ' + kind : '');
  t.textContent = msg || '';
  if (kind === 'ok' || kind === 'err') {
    saveToastTimer = setTimeout(() => {
      t.classList.remove('show');
      if (fab) fab.classList.remove('ok', 'err');
    }, kind === 'err' ? 6000 : 2500);
  }
}

function renderProjects() {
  const container = document.getElementById('projectsList');
  if (!container) return;
  container.innerHTML = '';
  const names = Object.keys(state.project_registry).sort();
  if (names.length === 0) {
    container.innerHTML = '<span style="color: var(--muted); font-size: 13px;">No projects registered.</span>';
    return;
  }
  for (const name of names) {
    const enabled = state.project_registry[name].enabled;
    const n = projectClients(name).length;
    const row = document.createElement('div');
    row.dataset.project = name;
    row.style.cssText = 'display:flex; align-items:center; gap:12px; padding:6px 0;' + (enabled ? '' : ' opacity:0.6;');
    row.innerHTML = `
      <label style="display:flex; align-items:center; gap:8px; flex:1; cursor:pointer;">
        <input type="checkbox" ${enabled ? 'checked' : ''} onchange="setProjectEnabled(this.closest('[data-project]').dataset.project, this.checked)">
        🖥️ <strong>${esc(name)}</strong>
        <span style="font-size:12px; color:var(--muted);">${enabled ? 'enabled' : 'disabled'} · ${n} client ID${n === 1 ? '' : 's'} kept</span>
      </label>
      <button type="button" class="btn secondary small" onclick="removeProject(this.closest('[data-project]').dataset.project)">Unregister</button>`;
    container.appendChild(row);
  }
}

function addProject() {
  const name = prompt("Project name to register (runs on OptiPlex with aicli access):");
  if (!name || !name.trim()) return;
  const res = addProjectEntry(name);
  if (!res.ok) {
    if (res.error) alert(res.error);
    return;
  }
  setDirty(true);
  renderAll();
}

function setProjectEnabled(name, enabled) {
  setProjectEnabledState(name, enabled);
  setDirty(true);
  renderAll();
}

function removeProject(name) {
  // Only the registry entry goes; its client IDs and overrides stay in the table above.
  removeProjectEntry(name);
  setDirty(true);
  renderAll();
}

async function loadRoutes(forceRefresh) {
  try {
    fetchAuthStatus();
    const data = await fetchRoutes(forceRefresh);
    renderQuota(data.usage);
    renderAll();
    setDirty(false);
    if (forceRefresh || !data.usage || !data.usage.claude || data.usage.claude.state !== 'ok') {
      clearTimeout(quotaRetryTimer);
      quotaRetryTimer = setTimeout(() => pollQuota(false), 3000);
    }
  } catch (err) {
    banner("Failed to load routes: " + err.message, true);
  }
}

async function saveRoutes() {
  saveFeedback('saving', 'Saving…');
  const data = await postSaveRoutes();
  if (data.ok === false && !data.routes) {
    saveFeedback('err', "Save failed: " + (data.message || "request failed"));
    banner("Failed to save routes: " + (data.message || "request failed"), true);
    return;
  }
  saveFeedback('ok', 'Saved');
  banner("Routes & fallback configuration saved! Applied immediately across homelab and aicli.");
  loadRoutes(false);
}

document.addEventListener('DOMContentLoaded', () => {
  loadRoutes(false);
  fetchAuthStatus();
  setInterval(() => {
    pollQuota(false);
    fetchAuthStatus();
  }, 30000);
});
