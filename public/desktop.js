import RFB from '/vendor/novnc/core/rfb.js';

const $ = (id) => document.getElementById(id);

const state = {
  rfb: null,
  hosts: [],
  hostId: localStorage.getItem('ssh_ai_vnc_host') || 'local-default',
  port: Number(localStorage.getItem('ssh_ai_vnc_port')) || 5901,
  resizeSession: localStorage.getItem('ssh_ai_vnc_resize') !== '0', // default ON: auto match mobile screen!
  scaleViewport: true,
  dragViewport: false,
  uiHidden: false,
  inputFocused: false
};

let toastTimer = null;
function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2200);
}

function setStatus(kind, text) {
  const dot = $('status-dot');
  dot.className = `status-dot ${kind === 'connected' ? 'connected' : kind === 'error' ? 'error' : ''}`;
  $('status-text').textContent = text;
}

async function api(url, opts = {}) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts,
    body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    $('auth-screen').classList.remove('hidden');
    throw new Error('未登录');
  }
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
  return data;
}

function connectVnc() {
  if (state.rfb) {
    try { state.rfb.disconnect(); } catch {}
    state.rfb = null;
  }

  const container = $('vnc-screen');
  container.innerHTML = '';

  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const url = `${proto}//${location.host}/ws/vnc?hostId=${encodeURIComponent(state.hostId)}&port=${encodeURIComponent(state.port)}`;

  setStatus('connecting', '连接中...');

  try {
    const rfb = new RFB(container, url, { shared: true });
    rfb.scaleViewport = state.scaleViewport;
    rfb.clipViewport = !state.scaleViewport;
    rfb.dragViewport = state.dragViewport;
    rfb.resizeSession = state.resizeSession && !state.inputFocused;
    rfb.qualityLevel = 6;
    rfb.compressionLevel = 2;

    rfb.addEventListener('connect', () => {
      setStatus('connected', '已连接');
      if (state.resizeSession && !state.inputFocused) {
        // Trigger clean viewport fit right after initial framebuffer arrives
        setTimeout(() => {
          if (state.rfb === rfb && state.resizeSession && !state.inputFocused) {
            rfb.resizeSession = false;
            rfb.resizeSession = true;
          }
        }, 250);
      }
    });

    rfb.addEventListener('disconnect', (e) => {
      const clean = e.detail?.clean;
      setStatus('error', clean ? '已断开' : '连接中断');
    });

    rfb.addEventListener('clipboard', (e) => {
      if (e.detail?.text && navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(e.detail.text).catch(() => {});
      }
    });

    state.rfb = rfb;
  } catch (err) {
    setStatus('error', '初始化失败');
    showToast(err.message || '连接 VNC 失败');
  }
}

// ---- Topbar Controls ----
$('port-input').value = state.port;
$('port-input').addEventListener('change', () => {
  const p = Number($('port-input').value) || 5901;
  state.port = p;
  localStorage.setItem('ssh_ai_vnc_port', String(p));
  connectVnc();
});

$('host-select').addEventListener('change', () => {
  state.hostId = $('host-select').value;
  localStorage.setItem('ssh_ai_vnc_host', state.hostId);
  connectVnc();
});

$('btn-reconnect').addEventListener('click', connectVnc);

function syncResizeButton() {
  $('btn-fit-mobile').classList.toggle('active', state.resizeSession);
  $('btn-fit-mobile').textContent = state.resizeSession ? '📱 满屏适配' : '💻 固定分辨率';
}
syncResizeButton();

$('btn-fit-mobile').addEventListener('click', () => {
  state.resizeSession = !state.resizeSession;
  localStorage.setItem('ssh_ai_vnc_resize', state.resizeSession ? '1' : '0');
  syncResizeButton();
  if (state.rfb) {
    state.rfb.resizeSession = state.resizeSession && !state.inputFocused;
  }
  showToast(
    state.resizeSession
      ? '已开启满屏适配：远端桌面将自动变成手机竖屏比例'
      : '已关闭自动改分辨率（保持当前远端桌面大小）'
  );
});

// Freeze remote resize while mobile keyboard is open so desktop doesn't jump
$('remote-text-input').addEventListener('focus', () => {
  state.inputFocused = true;
  if (state.rfb) state.rfb.resizeSession = false;
});
$('remote-text-input').addEventListener('blur', () => {
  state.inputFocused = false;
  setTimeout(() => {
    if (!state.inputFocused && state.rfb && state.resizeSession) {
      state.rfb.resizeSession = true;
    }
  }, 300);
});

$('btn-scale').addEventListener('click', () => {
  state.scaleViewport = !state.scaleViewport;
  $('btn-scale').classList.toggle('active', state.scaleViewport);
  $('btn-scale').textContent = state.scaleViewport ? '适应' : '1:1';
  if (state.rfb) {
    state.rfb.scaleViewport = state.scaleViewport;
    state.rfb.clipViewport = !state.scaleViewport;
  }
  // When switching to 1:1, enable dragViewport automatically if user wants to pan around
  showToast(state.scaleViewport ? '已切换：适应屏幕' : '已切换：1:1 原始大小（可点“拖动画面”平移）');
});

$('btn-pan-mode').addEventListener('click', () => {
  state.dragViewport = !state.dragViewport;
  $('btn-pan-mode').classList.toggle('active', state.dragViewport);
  $('btn-pan-mode').textContent = state.dragViewport ? '✋ 拖动中' : '👆 拖动画面';
  if (state.rfb) {
    state.rfb.dragViewport = state.dragViewport;
  }
});

function setUiHidden(hidden) {
  state.uiHidden = hidden;
  $('vnc-topbar').classList.toggle('hidden', hidden);
  $('vnc-dock').classList.toggle('hidden', hidden);
  $('btn-restore-ui').classList.toggle('hidden', !hidden);
}

$('btn-fullscreen').addEventListener('click', () => setUiHidden(true));
$('btn-restore-ui').addEventListener('click', () => setUiHidden(false));

// ---- Quick X11 Keys / Scroll ----
document.querySelectorAll('[data-action]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const action = btn.dataset.action;
    try {
      await api(`/api/hosts/${encodeURIComponent(state.hostId)}/desktop/key`, {
        method: 'POST',
        body: { action }
      });
    } catch (err) {
      showToast(err.message);
    }
  });
});

// ---- Mobile Chinese / UTF-8 Text Input Bar ----
async function sendRemoteText(pressEnter) {
  const input = $('remote-text-input');
  const text = input.value;
  if (!text && !pressEnter) return;
  try {
    await api(`/api/hosts/${encodeURIComponent(state.hostId)}/desktop/type`, {
      method: 'POST',
      body: { text, pressEnter }
    });
    input.value = '';
    showToast(pressEnter ? '已输入并回车' : '已输入到光标处');
  } catch (err) {
    // Fallback to RFB clipboard paste for non-xdotool hosts
    if (state.rfb && text) {
      state.rfb.clipboardPasteFrom(text);
      showToast('已同步到远端剪贴板，请点 Ctrl+V 粘贴');
    } else {
      showToast(err.message);
    }
  }
}

$('btn-type-only').addEventListener('click', () => sendRemoteText(false));
$('text-form').addEventListener('submit', (e) => {
  e.preventDefault();
  sendRemoteText(true);
});

// Auto reconnect when returning to foreground on iPhone
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && $('status-text').textContent !== '已连接') {
    connectVnc();
  }
});

// ---- Auth & Bootstrap ----
$('auth-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('auth-error').classList.add('hidden');
  try {
    await api('/api/auth/login', {
      method: 'POST',
      body: { password: $('auth-password').value }
    });
    $('auth-password').value = '';
    $('auth-screen').classList.add('hidden');
    await bootstrap();
  } catch (err) {
    $('auth-error').textContent = err.message;
    $('auth-error').classList.remove('hidden');
  }
});

async function bootstrap() {
  const { hosts } = await api('/api/hosts');
  state.hosts = hosts || [];
  const sel = $('host-select');
  sel.innerHTML = '';
  for (const h of state.hosts) {
    const opt = document.createElement('option');
    opt.value = h.id;
    opt.textContent = h.name;
    sel.appendChild(opt);
  }
  if (!state.hosts.some((h) => h.id === state.hostId) && state.hosts[0]) {
    state.hostId = state.hosts[0].id;
  }
  sel.value = state.hostId;
  connectVnc();
}

async function init() {
  try {
    const auth = await api('/api/auth/status');
    if (auth.required && !auth.authenticated) {
      $('auth-screen').classList.remove('hidden');
      return;
    }
    await bootstrap();
  } catch (err) {
    showToast(err.message);
  }
}

init();
