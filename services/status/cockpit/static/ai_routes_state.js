// Shared AI Routes state, lookups, quota maths, edits, and API persistence.
// Runs in the browser (before the view scripts) and under Node without a DOM.

let state = {
  classes: {},
  clients: {},
  optiplex_projects: [],
  project_registry: {},
  overridden: { classes: [], clients: [] },
  stale: { classes: [], clients: [] },
  default_classes: [],
  default_clients: [],
  usage: null,
  fallback_status: { at: 95, classes: {} },
  models: {
    claude: { low: "claude-haiku-5-5", default: "claude-sonnet-5", deep: "claude-opus-5-5" },
    agy: { low: "gemini-3.8-flash-low", default: "gemini-3.8-flash-high", deep: "gemini-3.8-flash-high" }
  },
  available_models: {
    claude: ["claude-haiku-5-5", "claude-sonnet-5", "claude-opus-5-5"],
    agy: [
      "gemini-4-hydrogen-low", "gemini-4-hydrogen-medium", "gemini-4-hydrogen-high", "gemini-4-hydrogen-xhigh",
      "gemini-4-argon-low", "gemini-4-argon-medium", "gemini-4-argon-high",
      "gemini-4-neon-low", "gemini-4-neon-medium", "gemini-4-neon-high", "gemini-4-neon-xhigh",
      "gemini-3.8-flash-low", "gemini-3.8-flash-medium", "gemini-3.8-flash-high",
      "claude-sonnet-5-5-low", "claude-sonnet-5-5-medium", "claude-sonnet-5-5-high",
      "claude-opus-5-5-low", "claude-opus-5-5-medium", "claude-opus-5-5-high",
      "gpt-oss-120b-medium",
      "gemini-pro-orchestrator-neon", "gemini-pro-orchestrator-g1-pro"
    ]
  }
};

// --- lookups ----------------------------------------------------------------

function inferAgyGroup(model) {
  if (!model) return "Gemini Models";
  const m = String(model).toLowerCase();
  if (m.startsWith("gemini-4-argon")) return "Gemini 4 Argon";
  if (m.startsWith("gemini-")) return "Gemini Models";
  if (m.startsWith("claude-") || m.startsWith("gpt-")) return "Claude and GPT models";
  return "Gemini Models";
}

function parseResetDate(raw) {
  if (!raw) return null;
  let d = new Date(raw);
  if (!isNaN(d.getTime())) return d;

  const m = String(raw).match(/^([A-Za-z]+)\s+(\d+),\s*(\d+)(?::(\d+))?\s*(am|pm)?/i);
  if (m) {
    const monthNames = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    const monthIdx = monthNames.indexOf(m[1].toLowerCase().slice(0, 3));
    if (monthIdx !== -1) {
      const day = parseInt(m[2], 10);
      let hour = parseInt(m[3], 10);
      const min = m[4] ? parseInt(m[4], 10) : 0;
      const ampm = m[5] ? m[5].toLowerCase() : null;
      if (ampm === "pm" && hour < 12) hour += 12;
      if (ampm === "am" && hour === 12) hour = 0;

      const now = new Date();
      let year = now.getFullYear();
      d = new Date(year, monthIdx, day, hour, min, 0);
      if (d.getTime() < now.getTime() - 180 * 86400 * 1000) {
        d = new Date(year + 1, monthIdx, day, hour, min, 0);
      }
      if (!isNaN(d.getTime())) return d;
    }
  }
  return null;
}

function formatReset(reset, period) {
  if (!reset) return "";
  const d = parseResetDate(reset);
  if (!d) return reset;
  if (period === "five_hour") {
    const ms = d.getTime() - Date.now();
    if (ms <= 0) return "any moment";
    const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000);
    return h > 0 ? `in ${h}h ${m}m` : `in ${m}m`;
  }
  return d.toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function getModelName(tool, tier) {
  if (state.models && state.models[tool] && state.models[tool][tier]) {
    return state.models[tool][tier];
  }
  return tier || '';
}

// Live-state reader: skips steps without a tool.
function getFallbackSteps(c) {
  if (!c || !c.fallback) return [];
  if (Array.isArray(c.fallback)) return c.fallback.filter(s => s && s.tool);
  if (typeof c.fallback === 'object' && c.fallback.tool) return [c.fallback];
  return [];
}

function getFirstFallbackStep(c) {
  return getFallbackSteps(c)[0] || null;
}

// Editing reader: preserves the stored list and its indexes, even if a step has no tool.
function getClassFallbackSteps(c) {
  if (!c || !c.fallback) return [];
  if (Array.isArray(c.fallback)) return c.fallback;
  if (typeof c.fallback === 'object' && c.fallback.tool) return [c.fallback];
  return [];
}

function meterFromUsage(tool, group) {
  const u = state.usage && state.usage[tool];
  if (!u || u.state !== 'ok') return { pct: null, reset: '' };
  const bars = group ? ((u.groups && u.groups[group]) || {}) : (u.bars || {});
  let top = null;
  for (const b of Object.values(bars)) {
    if (b && typeof b.pct === 'number') {
      if (!top || b.pct > top.pct) top = b;
    }
  }
  return top ? { pct: top.pct, reset: top.reset || '' } : { pct: null, reset: '' };
}

function classPrimaryModel(c) {
  return (c && c.model) || getModelName((c && c.tool) || 'claude', (c && c.tier) || 'default');
}

function modelTool(model, hint) {
  const avail = state.available_models || {};
  if (hint && (avail[hint] || []).includes(model)) return hint;
  for (const [tool, list] of Object.entries(avail)) {
    if ((list || []).includes(model)) return tool;
  }
  return hint || (String(model).startsWith('gemini-') ? 'agy' : 'claude');
}

function splitClient(id) {
  const at = id.indexOf('@');
  const base = at === -1 ? id : id.slice(0, at);
  const scope = at === -1 ? '' : id.slice(at + 1);
  const colon = base.indexOf(':');
  const project = colon === -1 ? base : base.slice(0, colon);
  const label = colon === -1 ? base : base.slice(colon + 1);
  return { base, scope, project, label };
}

// The class a client runs as: its own `class`, else the one its @scope names.
function clientClass(id, c) {
  return (c && c.class) || splitClient(id).scope || '';
}

function projectClients(name) {
  return Object.keys(state.clients).filter(id => id === name || id.startsWith(name + ':'));
}

// --- quota maths ------------------------------------------------------------

function activeAllowanceOverride(name, c) {
  const fbCls = (state.fallback_status && state.fallback_status.classes && state.fallback_status.classes[name]) || {};
  const ov = (c && 'allowance_override' in c) ? c.allowance_override : fbCls.allowance_override;
  if (!ov || typeof ov !== 'object') return null;
  const pct = Number(ov.pct);
  if (!Number.isInteger(pct) || pct < 1 || pct > 100) return null;
  if (ov.expires_at) {
    const exp = parseResetDate(ov.expires_at);
    if (!exp || Date.now() >= exp.getTime()) return null;
  }
  return { pct, expires_at: ov.expires_at || '' };
}

function toolHasCriticalClasses(tool) {
  return Object.values(state.classes || {}).some(c => (c.tool || 'claude') === tool && c.priority === 'critical');
}

function classPrimaryAt(name, c) {
  const ov = activeAllowanceOverride(name, c);
  if (ov) return ov.pct;
  const base = Number(c && c.allowance);
  if (Number.isInteger(base) && base >= 1 && base <= 100) return base;
  const at = (state.fallback_status && state.fallback_status.at) || 95;
  const reserve = Number(state.fallback_status && state.fallback_status.reserve) || 0;
  const tool = (c && c.tool) || 'claude';
  if (reserve > 0 && (!c || c.priority !== 'critical') && toolHasCriticalClasses(tool)) {
    return Math.min(at, Math.max(1, 100 - reserve));
  }
  return at;
}

function computeClassLiveState(name, c) {
  const at = (state.fallback_status && state.fallback_status.at) || 95;
  const primaryAt = classPrimaryAt(name, c);
  const tool = c.tool || 'claude';
  const effort = c.effort || '';
  const primaryModel = classPrimaryModel(c);
  const primaryGroup = tool === 'agy' ? inferAgyGroup(primaryModel) : null;
  const pMeter = meterFromUsage(tool, primaryGroup);
  const pExhausted = typeof pMeter.pct === 'number' && pMeter.pct >= primaryAt;
  const fbSteps = getFallbackSteps(c);
  const fbStep = fbSteps[0] || null;
  const reserve = Number(state.fallback_status && state.fallback_status.reserve) || 0;
  const isCritical = c && c.priority === 'critical';
  const hasAllowance = (c && c.allowance) || activeAllowanceOverride(name, c);
  const capNote = hasAllowance
    ? ` (${primaryAt}% allowance)`
    : (reserve > 0 && !isCritical && toolHasCriticalClasses(tool) ? ` (${primaryAt}% cap, ${reserve}% reserve)` : (primaryAt !== at ? ` (${primaryAt}% cap)` : ''));

  if (!pExhausted) {
    const pPctStr = typeof pMeter.pct === 'number' ? ` (${pMeter.pct}% used${primaryAt !== at ? `, ${primaryAt}% cap` : ''})` : (primaryAt !== at ? ` (${primaryAt}% cap)` : '');
    const fbNote = fbStep
      ? `Fallback ready: <code>${esc(fbStep.tool)}/${esc(fbStep.model)}</code>`
      : 'No fallback configured';
    return {
      state: 'ok',
      pillText: '✓ PRIMARY ACTIVE',
      effectiveText: `${tool} / ${primaryModel}` + (effort ? ` (${effort})` : ''),
      subText: `Primary${pPctStr} · ${fbNote}`
    };
  }

  const resetFmt = formatReset(pMeter.reset, 'weekly') || pMeter.reset || 'reset window';
  let lastFbMeter = null;
  for (const step of fbSteps) {
    if (!step.tool || !step.model) continue;
    const fbGroup = step.group || (step.tool === 'agy' ? inferAgyGroup(step.model) : null);
    const fbMeter = meterFromUsage(step.tool, fbGroup);
    const stepAt = typeof step.at === 'number' ? step.at : at;
    const fbExhausted = typeof fbMeter.pct === 'number' && fbMeter.pct >= stepAt;
    lastFbMeter = fbMeter;
    if (!fbExhausted) {
      const fbPctStr = typeof fbMeter.pct === 'number' ? ` (${fbMeter.pct}% used)` : '';
      return {
        state: 'fallback',
        pillText: '⚡ ON FALLBACK',
        effectiveText: `${step.tool} / ${step.model}${fbPctStr}`,
        subText: `Primary ${esc(primaryModel)} at ${pMeter.pct}%${capNote} · retests primary at ${esc(resetFmt)}`
      };
    }
  }
  if (lastFbMeter !== null) {
    const fbLabel = fbSteps.length > 1 ? `all ${fbSteps.length} fallbacks (${lastFbMeter.pct}%)` : `fallback (${lastFbMeter.pct}%)`;
    return {
      state: 'blocked',
      pillText: '⛔ ALL EXHAUSTED',
      effectiveText: `${tool} / ${primaryModel}`,
      subText: `Primary (${pMeter.pct}%${capNote}) & ${fbLabel} full · next OK: ${esc(resetFmt)}`
    };
  }

  return {
    state: 'blocked',
    pillText: '⛔ QUOTA FULL (NO FALLBACK)',
    effectiveText: `${tool} / ${primaryModel} (paused)`,
    subText: `${tool} at ${pMeter.pct}%${capNote} · no fallback · next OK: ${esc(resetFmt)}`
  };
}

function quotaChipsData(u) {
  const chips = [];
  const reserve = Number(state.fallback_status && state.fallback_status.reserve) || 0;
  const reserveYieldAt = reserve > 0 ? Math.max(1, 100 - reserve) : null;
  const levelFor = (p, isReserveGroup) => {
    if (p >= 95) return 'danger';
    if (isReserveGroup && reserveYieldAt && p >= reserveYieldAt) return 'warn';
    return p >= 75 ? 'warn' : 'safe';
  };
  const pushChip = (label, b, period, isReserveGroup) => {
    if (!b || typeof b.pct !== 'number') return;
    const reset = formatReset(b.reset, period);
    const inReserve = Boolean(isReserveGroup && reserveYieldAt && b.pct >= reserveYieldAt);
    chips.push({
      label,
      pct: b.pct,
      level: levelFor(b.pct, isReserveGroup),
      reset,
      inReserve,
      reserveYieldAt
    });
  };
  if (u && u.claude && u.claude.state === 'ok') {
    pushChip('Claude 5h', (u.claude.bars || {}).five_hour, 'five_hour', false);
    pushChip('Claude week', (u.claude.bars || {}).weekly, 'weekly', false);
  }
  if (u && u.agy && u.agy.state === 'ok') {
    for (const [group, bars] of Object.entries(u.agy.groups || {})) {
      const name = 'agy ' + group.replace(/ models?$/i, '');
      const isGeminiGroup = group.toLowerCase().includes('gemini');
      pushChip(name + ' 5h', bars.five_hour, 'five_hour', isGeminiGroup);
      pushChip(name + ' week', bars.weekly, 'weekly', isGeminiGroup);
    }
  }
  return { chips, reserve, reserveYieldAt };
}

// --- shared edits -----------------------------------------------------------

function setClassTool(name, tool) {
  const c = state.classes[name];
  if (!c) return false;
  c.tool = tool;
  return true;
}

function setClassTier(name, tier) {
  const c = state.classes[name];
  if (!c) return false;
  c.tier = tier;
  return true;
}

function setClassEffort(name, effort) {
  const c = state.classes[name];
  if (!c) return false;
  if (effort) c.effort = effort;
  else delete c.effort;
  return true;
}

function setClassPriority(name, priority) {
  const c = state.classes[name];
  if (!c) return false;
  if (priority === 'critical') c.priority = 'critical';
  else delete c.priority;
  return true;
}

function addClassFallbackStep(name) {
  const c = state.classes[name];
  if (!c) return false;
  const steps = [...getClassFallbackSteps(c)];
  const defaultTool = (c.tool === 'claude') ? 'agy' : 'claude';
  const defaultModel = defaultTool === 'agy' ? 'gemini-4-argon-medium' : 'claude-sonnet-5';
  const step = { tool: defaultTool, model: defaultModel, effort: 'medium' };
  if (defaultTool === 'agy') step.group = inferAgyGroup(defaultModel);
  steps.push(step);
  c.fallback = steps;
  return true;
}

function setClassFallbackStep(name, index, tool, model) {
  const c = state.classes[name];
  if (!c) return false;
  const steps = [...getClassFallbackSteps(c)];
  if (!steps[index] && index !== 0) return false;
  const cur = steps[index] || {};
  const finalTool = tool || cur.tool || 'agy';
  const finalModel = model || (tool ? (finalTool === 'agy' ? 'gemini-4-argon-medium' : 'claude-sonnet-5') : (cur.model || ''));
  const next = { ...cur, tool: finalTool, model: finalModel };
  if (finalTool === 'agy') {
    next.group = inferAgyGroup(finalModel);
  } else {
    delete next.group;
  }
  steps[index] = next;
  c.fallback = steps;
  return true;
}

function setClassFallbackEffort(name, index, effort) {
  const c = state.classes[name];
  if (!c) return false;
  const steps = [...getClassFallbackSteps(c)];
  if (!steps[index]) return false;
  steps[index] = { ...steps[index], effort: effort || 'medium' };
  c.fallback = steps;
  return true;
}

function removeClassFallbackStep(name, index) {
  const c = state.classes[name];
  if (!c) return false;
  const steps = [...getClassFallbackSteps(c)];
  steps.splice(index, 1);
  c.fallback = steps.length ? steps : null;
  return true;
}

function clearClassFallback(name) {
  const c = state.classes[name];
  if (!c) return false;
  c.fallback = null;
  return true;
}

function setClassAllowanceOverrideValue(name, rawPct) {
  const cls = state.classes[name];
  if (!cls) return { ok: false, error: 'Unknown class.' };
  const pct = Number(String(rawPct).trim());
  if (!Number.isInteger(pct) || pct < 1 || pct > 100) {
    return { ok: false, error: 'Allowance percentage must be an integer between 1 and 100.' };
  }
  cls.allowance_override = { pct };
  return { ok: true };
}

function clearClassAllowanceOverrideValue(name) {
  const cls = state.classes[name];
  if (!cls) return false;
  cls.allowance_override = null;
  if (state.fallback_status && state.fallback_status.classes && state.fallback_status.classes[name]) {
    state.fallback_status.classes[name].allowance_override = null;
  }
  return true;
}

function setClientClass(id, className) {
  const c = state.clients[id];
  if (!c) return { ok: false, changed: false };
  const p = splitClient(id);
  if (p.scope) {
    if (!className) {
      if (!('class' in c)) return { ok: true, changed: false, id };
      delete c.class;
      return { ok: true, changed: true, id };
    }
    const newId = p.base + '@' + className;
    if (newId === id) return { ok: true, changed: false, id };
    if (state.clients[newId]) {
      return { ok: false, changed: false, error: `${newId} already exists.` };
    }
    state.clients[newId] = c;
    delete state.clients[id];
    return { ok: true, changed: true, id: newId };
  }
  if (className) {
    if (c.class === className) return { ok: true, changed: false, id };
    c.class = className;
    return { ok: true, changed: true, id };
  }
  if (!('class' in c)) return { ok: true, changed: false, id };
  delete c.class;
  return { ok: true, changed: true, id };
}

function setClientToolTier(id, tool, tier) {
  const c = state.clients[id];
  if (!c) return false;
  if (tool) c.tool = tool;
  else delete c.tool;
  if (tier) c.tier = tier;
  else delete c.tier;
  return true;
}

function setClientModel(id, rawModel) {
  const c = state.clients[id];
  if (!c) return false;
  const v = String(rawModel ?? '').trim();
  if (v) {
    c.model = v;
    c.temporary_override = v;
    c.tool = modelTool(v, c.tool);
    delete c.tier;
    delete c.model_expires_at;
    delete c.temporary_override_expires_at;
  } else {
    delete c.model;
    delete c.temporary_override;
    delete c.model_expires_at;
    delete c.temporary_override_expires_at;
  }
  return true;
}

function setClientEffort(id, effort) {
  const c = state.clients[id];
  if (!c) return false;
  if (effort) c.effort = effort;
  else delete c.effort;
  return true;
}

function clearClientOverride(id) {
  const c = state.clients[id];
  if (!c) return false;
  delete c.tool;
  delete c.tier;
  delete c.model;
  delete c.model_expires_at;
  delete c.temporary_override;
  delete c.temporary_override_expires_at;
  return true;
}

function addClient(rawId) {
  const cleanId = String(rawId ?? '').trim();
  if (!cleanId) return { ok: false, error: '' };
  if (state.clients[cleanId]) return { ok: false, error: 'Client already exists.' };
  state.clients[cleanId] = { class: 'maintenance' };
  return { ok: true, id: cleanId };
}

function deleteClient(id) {
  if (!state.clients[id]) return false;
  delete state.clients[id];
  return true;
}

function addProjectEntry(rawName) {
  const clean = String(rawName ?? '').trim();
  if (!clean) return { ok: false, error: '' };
  if (state.project_registry[clean]) return { ok: false, error: 'Project already registered.' };
  state.project_registry[clean] = { enabled: true };
  return { ok: true, name: clean };
}

function setProjectEnabledState(name, enabled) {
  state.project_registry[name] = { enabled: !!enabled };
  return true;
}

function removeProjectEntry(name) {
  if (!(name in state.project_registry)) return false;
  delete state.project_registry[name];
  return true;
}

// --- persistence ------------------------------------------------------------

function applyRoutesData(data) {
  state.classes = data.classes || {};
  state.clients = data.clients || {};
  state.optiplex_projects = data.optiplex_projects || [];
  state.project_registry = data.project_registry || {};
  state.overridden = data.overridden || { classes: [], clients: [] };
  state.stale = data.stale || { classes: [], clients: [] };
  state.default_classes = data.default_classes || [];
  state.default_clients = data.default_clients || [];
  state.fallback_status = data.fallback_status || { at: 95, classes: {} };
  if (data.models) state.models = data.models;
  if (data.available_models && Object.keys(data.available_models).length > 0) {
    state.available_models = data.available_models;
  }
  if ('usage' in data) state.usage = data.usage;
  return state;
}

function buildSavePayload() {
  return {
    classes: state.classes,
    clients: state.clients,
    project_registry: state.project_registry
  };
}

async function fetchRoutes(forceRefresh) {
  const url = '/api/ai-routes' + (forceRefresh ? '?refresh=1' : '');
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const data = await res.json();
  applyRoutesData(data);
  return data;
}

async function postSaveRoutes() {
  return await postJSON('/api/ai-routes', buildSavePayload());
}

async function postResetRoute(section, name) {
  return await postJSON('/api/ai-routes', { reset: { [section]: [name] } });
}
