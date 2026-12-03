// Claude Code and Antigravity (AGY) re-authentication modals & auth-status tags.

let currentAuthStatus = null;

async function fetchAuthStatus() {
  try {
    const res = await fetch('/api/ai/reauth/status', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    currentAuthStatus = data;
    const claudeTag = document.getElementById('claudeAuthStatusTag');
    if (claudeTag && data.claude) {
      if (data.claude.authenticated) {
        claudeTag.className = 'auth-status-tag ok';
        claudeTag.textContent = 'Active';
      } else {
        claudeTag.className = 'auth-status-tag expired';
        claudeTag.textContent = 'Session Expired';
      }
    }
    const agyTag = document.getElementById('agyAuthStatusTag');
    if (agyTag && data.agy) {
      if (data.agy.authenticated) {
        agyTag.className = 'auth-status-tag ok';
        agyTag.textContent = 'Active' + (data.agy.account ? ' (' + data.agy.account + ')' : '');
      } else {
        agyTag.className = 'auth-status-tag expired';
        agyTag.textContent = 'Not Signed In';
      }
    }
  } catch (e) {
    console.error('Failed fetching auth status:', e);
  }
}

async function openClaudeReauth() {
  const modal = document.getElementById('claudeReauthModal');
  const loading = document.getElementById('claudeReauthLoading');
  const step = document.getElementById('claudeReauthStep');
  const footer = document.getElementById('claudeReauthFooter');
  const errBox = document.getElementById('claudeReauthError');
  const link = document.getElementById('claudeOAuthLink');
  const input = document.getElementById('claudeAuthCodeInput');

  if (!modal) return;
  modal.style.display = 'flex';
  loading.textContent = 'Starting Claude login…';
  loading.style.display = 'block';
  step.style.display = 'none';
  footer.style.display = 'none';
  if (errBox) errBox.style.display = 'none';
  if (input) input.value = '';

  try {
    const res = await postJSON('/api/ai/reauth/claude/start', {});
    if (res && res.ok && res.auth_url) {
      link.href = res.auth_url;
      loading.style.display = 'none';
      step.style.display = 'block';
      footer.style.display = 'flex';
      setTimeout(() => { if (input) input.focus(); }, 100);
      try {
        window.open(res.auth_url, '_blank');
      } catch (e) {}
    } else {
      loading.innerHTML = '<p class="err" style="color:var(--down); margin:0;">Failed to start login: ' + esc(res && res.error || 'unknown error') + '</p>';
      footer.style.display = 'flex';
    }
  } catch (err) {
    loading.innerHTML = '<p class="err" style="color:var(--down); margin:0;">Network error: ' + esc(err.message) + '</p>';
    footer.style.display = 'flex';
  }
}

async function closeClaudeReauth() {
  const modal = document.getElementById('claudeReauthModal');
  if (modal) modal.style.display = 'none';
  try {
    await postJSON('/api/ai/reauth/claude/cancel', {});
  } catch (e) {}
}

async function submitClaudeCode() {
  const input = document.getElementById('claudeAuthCodeInput');
  const errBox = document.getElementById('claudeReauthError');
  const btn = document.getElementById('btnSubmitClaudeCode');
  const code = (input && input.value || '').trim();

  if (!code) {
    if (errBox) {
      errBox.textContent = 'Please enter the authorization code from Claude.';
      errBox.style.display = 'block';
    }
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Verifying…';
  }
  if (errBox) errBox.style.display = 'none';

  try {
    const res = await postJSON('/api/ai/reauth/claude/submit', { code: code });
    if (res && res.ok) {
      const modal = document.getElementById('claudeReauthModal');
      if (modal) modal.style.display = 'none';
      banner('🎉 ' + (res.message || 'Claude Code re-authenticated successfully!'));
      fetchAuthStatus();
      pollQuota(true);
      loadRoutes(true);
    } else {
      if (errBox) {
        errBox.textContent = 'Authentication failed: ' + (res && res.error || 'Code rejected');
        errBox.style.display = 'block';
      }
    }
  } catch (err) {
    if (errBox) {
      errBox.textContent = 'Request failed: ' + err.message;
      errBox.style.display = 'block';
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Complete Sign-In';
    }
  }
}

const AGY_LINK_POLL_INTERVAL_MS = 2000;
const AGY_LINK_POLL_TIMEOUT_MS = 120000;
let agyLinkPollTimer = null;
let agyLinkPollDeadline = 0;

async function openAgyReauth() {
  const modal = document.getElementById('agyReauthModal');
  const text = document.getElementById('agyModalStatusText');
  const loading = document.getElementById('agyReauthLoading');
  const linkBox = document.getElementById('agyReauthLink');
  const codeStep = document.getElementById('agyReauthCodeStep');
  const codeInput = document.getElementById('agyAuthCodeInput');
  const submitBtn = document.getElementById('btnSubmitAgyCode');
  const errBox = document.getElementById('agyReauthError');
  if (!modal) return;
  modal.style.display = 'flex';
  if (text) {
    if (currentAuthStatus && currentAuthStatus.agy && currentAuthStatus.agy.authenticated) {
      text.innerHTML = '<strong>Status:</strong> Active &amp; Authenticated.<br>Account: <code>' + esc(currentAuthStatus.agy.account || 'Google') + '</code>';
    } else {
      text.innerHTML = '<strong>Status:</strong> <span style="color:var(--down); font-weight:600;">Not Signed In</span>.';
    }
  }
  if (loading) loading.style.display = 'block';
  if (linkBox) linkBox.style.display = 'none';
  if (codeStep) codeStep.style.display = 'none';
  if (codeInput) codeInput.value = '';
  if (submitBtn) submitBtn.style.display = 'none';
  if (errBox) errBox.style.display = 'none';

  try {
    const res = await postJSON('/api/ai/reauth/agy/start', {});
    if (!res || !res.ok) {
      if (loading) loading.style.display = 'none';
      if (errBox) {
        errBox.textContent = 'Failed to start AGY sign-in session: ' + (res && res.error || 'unknown error');
        errBox.style.display = 'block';
      }
      return;
    }
  } catch (err) {
    if (loading) loading.style.display = 'none';
    if (errBox) {
      errBox.textContent = 'Failed to start AGY sign-in session: ' + err.message;
      errBox.style.display = 'block';
    }
    return;
  }

  startAgyLinkPoll();
}

function stopAgyLinkPoll() {
  clearTimeout(agyLinkPollTimer);
  agyLinkPollTimer = null;
}

function startAgyLinkPoll() {
  stopAgyLinkPoll();
  agyLinkPollDeadline = Date.now() + AGY_LINK_POLL_TIMEOUT_MS;
  pollAgyLink();
}

async function pollAgyLink() {
  const modal = document.getElementById('agyReauthModal');
  if (!modal || modal.style.display === 'none') {
    stopAgyLinkPoll();
    return;
  }
  const loading = document.getElementById('agyReauthLoading');
  const linkBox = document.getElementById('agyReauthLink');
  const link = document.getElementById('agyOAuthLink');
  const codeStep = document.getElementById('agyReauthCodeStep');
  const submitBtn = document.getElementById('btnSubmitAgyCode');
  const errBox = document.getElementById('agyReauthError');

  try {
    const res = await fetch('/api/ai/reauth/agy/link', { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (data && data.url) {
        if (link) link.href = data.url;
        if (loading) loading.style.display = 'none';
        if (linkBox) linkBox.style.display = 'block';
        if (codeStep) codeStep.style.display = 'block';
        if (submitBtn) submitBtn.style.display = 'inline-block';
        if (errBox) errBox.style.display = 'none';
        setTimeout(() => {
          const input = document.getElementById('agyAuthCodeInput');
          if (input) input.focus();
        }, 100);
        stopAgyLinkPoll();
        return;
      }
    }
  } catch (e) {
    // transient poll error, keep trying until the timeout
  }

  if (Date.now() >= agyLinkPollDeadline) {
    if (loading) loading.style.display = 'none';
    if (linkBox) linkBox.style.display = 'none';
    if (errBox) {
      errBox.textContent = "No sign-in link showed up yet. Open the setup terminal below to finish signing in.";
      errBox.style.display = 'block';
    }
    stopAgyLinkPoll();
    return;
  }

  agyLinkPollTimer = setTimeout(pollAgyLink, AGY_LINK_POLL_INTERVAL_MS);
}

async function submitAgyCode() {
  const input = document.getElementById('agyAuthCodeInput');
  const errBox = document.getElementById('agyReauthError');
  const btn = document.getElementById('btnSubmitAgyCode');
  const code = (input && input.value || '').trim();

  if (!code) {
    if (errBox) {
      errBox.textContent = 'Please enter the authorization code from Google.';
      errBox.style.display = 'block';
    }
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Verifying…';
  }
  if (errBox) errBox.style.display = 'none';

  try {
    const res = await postJSON('/api/ai/reauth/agy/submit', { code: code });
    if (res && res.ok) {
      const modal = document.getElementById('agyReauthModal');
      if (modal) modal.style.display = 'none';
      banner('🎉 ' + (res.message || 'agy re-authenticated successfully!'));
      fetchAuthStatus();
      pollQuota(true);
      loadRoutes(true);
    } else {
      if (res && res.auth_url) {
        const link = document.getElementById('agyOAuthLink');
        if (link) link.href = res.auth_url;
      }
      if (errBox) {
        errBox.textContent = 'Authentication failed: ' + (res && res.error || 'Code rejected');
        errBox.style.display = 'block';
      }
    }
  } catch (err) {
    if (errBox) {
      errBox.textContent = 'Request failed: ' + err.message;
      errBox.style.display = 'block';
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Complete Sign-In';
    }
  }
}

function copyAgyLink() {
  const link = document.getElementById('agyOAuthLink');
  const url = link && link.getAttribute('href');
  if (!url || url === '#') return;
  if (!navigator.clipboard || !navigator.clipboard.writeText) {
    banner('Copy is not supported in this browser.', true);
    return;
  }
  navigator.clipboard.writeText(url).then(
    () => banner('Link copied.'),
    () => banner('Could not copy link.', true)
  );
}

async function closeAgyReauth() {
  const modal = document.getElementById('agyReauthModal');
  if (modal) modal.style.display = 'none';
  stopAgyLinkPoll();
  try {
    await postJSON('/api/ai/reauth/agy/cancel', {});
  } catch (e) {}
  fetchAuthStatus();
}

function launchAgyTerminal() {
  window.open('/terminal?session=cockpit-agy-reauth', '_blank');
}
