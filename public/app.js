/* SSH AI Chat - Mobile-First PWA Client */
(() => {
  const $ = (id) => document.getElementById(id);

  // ---- App State ----
  const state = {
    hosts: [],
    agentRegistry: [
      { id: 'agy', name: 'Antigravity', shortName: 'AGY', isAi: true, supportsModel: true, supportsEffort: true, accent: 'accent', defaultEfforts: ['low', 'medium', 'high', 'max'] },
      { id: 'codex', name: 'Codex', shortName: 'Codex', isAi: true, supportsModel: true, supportsEffort: true, accent: 'emerald', defaultEfforts: ['low', 'medium', 'high', 'xhigh'] },
      { id: 'claude', name: 'Claude Code', shortName: 'Claude', isAi: true, supportsModel: true, supportsEffort: true, accent: 'amber', defaultEfforts: ['low', 'medium', 'high', 'max'] },
      { id: 'opencode', name: 'OpenCode', shortName: 'OpenCode', isAi: true, supportsModel: true, supportsEffort: true, accent: 'sky', defaultEfforts: ['low', 'medium', 'high', 'max'] },
      { id: 'gemini', name: 'Gemini CLI', shortName: 'Gemini', isAi: true, supportsModel: true, supportsEffort: false, accent: 'accent', defaultEfforts: [] },
      { id: 'shell', name: 'Shell', shortName: 'Shell', isAi: false, supportsModel: false, supportsEffort: false, accent: 'neutral', defaultEfforts: [] }
    ],
    conversations: [],
    selectedHostId: localStorage.getItem('ssh_ai_host') || null,
    selectedConvId: localStorage.getItem('ssh_ai_conv') || null,
    activeConv: null,
    activeHandoff: null,
    activeQueue: [],
    runningSendMode: 'queue', // 'queue' | 'steer'
    runningConvIds: new Set(),
    pendingAttachments: [], // [{ path, name, size, isImage, uploading }]
    hostModels: {}, // hostId -> { codex: {...}, agy: {...} }
    activeTab: 'chat', // 'chat' | 'files' | 'terminal'
    convViewMode: localStorage.getItem('ssh_ai_conv_view') || 'grouped', // 'grouped' | 'recent'
    collapsedProjects: new Set((() => {
      try { return JSON.parse(localStorage.getItem('ssh_ai_collapsed_projects') || '[]'); } catch { return []; }
    })()),
    filesDir: '~',
    filesParent: null,
    chatWs: null,
    termWs: null,
    term: null,
    fitAddon: null,
    termFontSize: Number(localStorage.getItem('ssh_ai_term_font')) || 14,
    theme: localStorage.getItem('ssh_ai_theme') || 'dark'
  };

  // ---- iOS Standalone PWA Viewport Fix + Keyboard Resize ----
  if (window.navigator.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches) {
    document.documentElement.classList.add('is-standalone');
  }
  if (window.visualViewport) {
    const syncViewportHeight = () => {
      const appEl = $('app');
      if (!appEl) return;
      const vv = window.visualViewport;
      const kbOpen = window.innerHeight - vv.height > 120;
      if (kbOpen) {
        appEl.style.setProperty('height', `${vv.height}px`, 'important');
      } else {
        appEl.style.removeProperty('height');
      }
    };
    window.visualViewport.addEventListener('resize', syncViewportHeight);
  }

  // ---- Crisp Unified Linear SVG Icon Library ----
  const SVG = {
    server: '<svg class="ic ic-sm" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><line x1="7" y1="7.5" x2="7.01" y2="7.5"/><line x1="7" y1="16.5" x2="7.01" y2="16.5"/></svg>',
    monitor: '<svg class="ic ic-sm" viewBox="0 0 24 24"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>',
    more: '<svg class="ic ic-sm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/></svg>',
    trash: '<svg class="ic ic-sm" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
    plus: '<svg class="ic ic-sm" viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
    list: '<svg class="ic ic-sm" viewBox="0 0 24 24"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>',
    folderSm: '<svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>',
    chevRight: '<svg class="ic ic-sm chev" viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg>',
    folder: '<svg class="ic" viewBox="0 0 24 24"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>',
    image: '<svg class="ic" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>',
    code: '<svg class="ic" viewBox="0 0 24 24"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>',
    fileText: '<svg class="ic" viewBox="0 0 24 24"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>',
    archive: '<svg class="ic" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8"/><line x1="10" y1="12" x2="14" y2="12"/></svg>',
    paperclip: '<svg class="ic ic-sm" viewBox="0 0 24 24"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>',
    download: '<svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    check: '<svg class="ic ic-sm" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>',
    edit: '<svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>',
    close: '<svg class="ic ic-sm" viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    steer: '<svg class="ic ic-sm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/></svg>',
    play: '<svg class="ic ic-sm" viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
    handoff: '<svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M17 2l4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>',
    cornerRight: '<svg class="ic ic-sm" viewBox="0 0 24 24"><polyline points="15 10 20 15 15 20"/><path d="M4 4v7a4 4 0 0 0 4 4h12"/></svg>',
    clock: '<svg class="ic ic-sm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 15"/></svg>',
    codex: '<svg class="ic ic-sm" viewBox="0 0 24 24"><polygon points="12 2 20 7 20 17 12 22 4 17 4 7 12 2"/><circle cx="12" cy="12" r="2.5"/></svg>',
    agy: '<svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M12 3l2.1 6.2L20 11.3l-5.9 2.1L12 19.6l-2.1-6.2L4 11.3l5.9-2.1z"/></svg>',
    claude: '<svg class="ic ic-sm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>',
    opencode: '<svg class="ic ic-sm" viewBox="0 0 24 24"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/><line x1="14" y1="4" x2="10" y2="20"/></svg>',
    gemini: '<svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M12 2C12 7.5 16.5 12 22 12C16.5 12 12 16.5 12 22C12 16.5 7.5 12 2 12C7.5 12 12 7.5 12 2Z"/></svg>',
    shell: '<svg class="ic ic-sm" viewBox="0 0 24 24"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>',
    eye: '<svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>',
    shield: '<svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
    zap: '<svg class="ic ic-sm" viewBox="0 0 24 24"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>'
  };

  function getAgentDef(agent) {
    return state.agentRegistry.find((a) => a.id === agent) || null;
  }

  function agentLabelOf(agent) {
    return getAgentDef(agent)?.name || String(agent || 'Codex');
  }

  function agentShortLabel(agent) {
    return getAgentDef(agent)?.shortName || agentLabelOf(agent);
  }

  function agentColorVar(agent) {
    const accent = getAgentDef(agent)?.accent;
    if (accent === 'accent') return 'var(--accent)';
    if (accent === 'emerald') return 'var(--emerald)';
    if (accent === 'amber') return 'var(--amber)';
    if (accent === 'sky') return 'var(--sky)';
    return 'var(--text-secondary)';
  }

  function agentIconSvg(agent) {
    if (SVG[agent]) return SVG[agent];
    return SVG.codex;
  }

  function getHostEnabledAgents(host = null) {
    const h = host || getSelectedHost();
    const validIds = state.agentRegistry.map((a) => a.id);
    if (h && Array.isArray(h.enabledAgents) && h.enabledAgents.length > 0) {
      const list = h.enabledAgents.filter((id) => validIds.includes(id));
      if (list.length > 0) return list;
    }
    if (h && h.detectedAgents && typeof h.detectedAgents === 'object') {
      const detected = validIds.filter((id) => h.detectedAgents[id]?.installed);
      if (detected.length > 0) {
        if (!detected.includes('shell')) detected.push('shell');
        return detected;
      }
    }
    return ['agy', 'codex', 'shell'];
  }

  // ---- Theme ----
  function applyTheme(theme) {
    state.theme = theme;
    localStorage.setItem('ssh_ai_theme', theme);
    document.documentElement.setAttribute('data-theme', theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.content = theme === 'light' ? '#f8f9fb' : '#09090b';
  }
  applyTheme(state.theme);

  // ---- Toast ----
  let toastTimer = null;
  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
  }

  // ---- Formatting Helpers ----
  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  function fileIconFor(name, isDir) {
    if (isDir) return SVG.folder;
    const lower = String(name || '').toLowerCase();
    if (/\.(png|jpe?g|gif|webp|svg|bmp|heic)$/.test(lower)) return SVG.image;
    if (/\.(zip|tar|gz|7z|rar)$/.test(lower)) return SVG.archive;
    if (/\.(js|ts|jsx|tsx|py|go|rs|java|c|cpp|h|sh|json|yml|yaml|html|css|sql)$/.test(lower)) return SVG.code;
    return SVG.fileText;
  }

  function fileIconKind(name, isDir) {
    if (isDir) return 'dir';
    const lower = String(name || '').toLowerCase();
    if (/\.(js|ts|jsx|tsx|py|go|rs|java|c|cpp|h|sh|json|yml|yaml|html|css|sql)$/.test(lower)) return 'code';
    return '';
  }

  function isPreviewableInBrowser(name) {
    return /\.(pdf|md|txt|log|json|csv|html|htm|png|jpe?g|gif|webp|svg)$/i.test(String(name || ''));
  }

  function buildFileDownloadUrl(hostId, filePath, inline = false) {
    return `/api/hosts/${encodeURIComponent(hostId)}/files/download?path=${encodeURIComponent(filePath)}${inline ? '&inline=1' : ''}`;
  }

  // ---- API Helper ----
  async function api(url, opts = {}) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts,
      body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      showAuthScreen();
      throw new Error(data.error || '未登录');
    }
    if (!res.ok) {
      throw new Error(data.error || `请求失败 (${res.status})`);
    }
    return data;
  }

  async function uploadRawFile(hostId, dir, file, mode = 'chat') {
    const url = `/api/hosts/${encodeURIComponent(hostId)}/files/upload?dir=${encodeURIComponent(dir || '~')}&mode=${encodeURIComponent(mode)}`;
    const res = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-File-Name': encodeURIComponent(file.name || `upload_${Date.now()}.bin`)
      },
      body: file
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      showAuthScreen();
      throw new Error('未登录');
    }
    if (!res.ok) {
      throw new Error(data.error || `上传失败 (${res.status})`);
    }
    return data.file;
  }

  // ---- Markdown Setup ----
  const renderer = new marked.Renderer();
  renderer.code = function (codeArg, langArg) {
    const codeText = typeof codeArg === 'object' ? (codeArg.text || '') : String(codeArg || '');
    const lang = typeof codeArg === 'object' ? (codeArg.lang || '') : String(langArg || '');
    const escaped = escapeHtml(codeText);
    const label = escapeHtml(lang || 'code');
    const encoded = encodeURIComponent(codeText);
    return `
      <div class="code-block-wrap">
        <div class="code-block-header">
          <span>${label}</span>
          <button type="button" class="copy-code-btn" data-copy="${encoded}">复制</button>
        </div>
        <pre><code>${escaped}</code></pre>
      </div>
    `;
  };
  marked.setOptions({ gfm: true, breaks: true, renderer });

  const DOMPURIFY_CONFIG = {
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'style'],
    ADD_ATTR: ['class', 'type', 'data-copy', 'href', 'download', 'target', 'rel']
  };

  if (typeof DOMPurify !== 'undefined' && typeof DOMPurify.addHook === 'function') {
    DOMPurify.addHook('afterSanitizeAttributes', (node) => {
      for (const attr of ['href', 'src', 'xlink:href']) {
        if (node.hasAttribute && node.hasAttribute(attr)) {
          const normalized = String(node.getAttribute(attr) || '')
            .replace(/[\x00-\x20]+/g, '')
            .toLowerCase();
          if (normalized.startsWith('javascript:') || normalized.startsWith('data:text/html')) {
            node.removeAttribute(attr);
          }
        }
      }
      if (node.tagName === 'A' && node.getAttribute('target') === '_blank') {
        const existingRel = String(node.getAttribute('rel') || '')
          .split(/\s+/)
          .filter(Boolean);
        const relSet = new Set(existingRel.map((r) => r.toLowerCase()));
        relSet.add('noopener');
        relSet.add('noreferrer');
        node.setAttribute('rel', Array.from(relSet).join(' '));
      }
    });
  }

  function isSafeFileRewritePath(p) {
    return typeof p === 'string' && p.length > 0 && !/[\x00-\x1f\x7f"'<>]/.test(p);
  }

  function preprocessCjkBold(md) {
    if (!md || !md.includes('**')) return md;
    const saved = [];
    const stash = (m) => {
      const idx = saved.length;
      saved.push(m);
      return `\uE000${idx}\uE001`;
    };
    // Protect closed fenced code blocks, unclosed streaming fences, and inline code spans
    let work = String(md)
      .replace(/^([ \t]*`{3,}[\s\S]*?^[ \t]*`{3,}[ \t]*$)/gm, stash)
      .replace(/^([ \t]*`{3,}[\s\S]*)$/m, stash)
      .replace(/(`{2,})([^\n]+?)\1/g, stash)
      .replace(/`([^`\n]+?)`/g, stash);
    // Fix CommonMark flanking-delimiter failure for **...** adjacent to CJK punctuation/code spans
    work = work.replace(
      /(?<!\*)\*\*(?!\s|\*)([^\n*]+?)(?<!\s|\*)\*\*(?!\*)/g,
      '<strong>$1</strong>'
    );
    return work.replace(/\uE000(\d+)\uE001/g, (_m, i) => saved[Number(i)]);
  }

  function renderMarkdown(text, hostId = null) {
    if (!text) return '';
    try {
      let html = marked.parse(preprocessCjkBold(text));
      const hid = hostId || state.activeConv?.hostId || state.selectedHostId;
      if (hid && html.includes('file://')) {
        html = html.replace(/href="file:\/\/([^"]+)"/g, (_m, rawPath) => {
          let decoded = rawPath;
          try { decoded = decodeURIComponent(rawPath); } catch {}
          const cleanPath = decoded.replace(/#L\d+(?:-L?\d+)?$/i, '');
          if (!isSafeFileRewritePath(cleanPath)) {
            return 'href="#"';
          }
          const dlUrl = buildFileDownloadUrl(hid, cleanPath, false);
          if (!isSafeFileRewritePath(dlUrl)) {
            return 'href="#"';
          }
          const fname = cleanPath.split('/').pop() || 'file';
          return `href="${escapeHtml(dlUrl)}" download="${escapeHtml(fname)}"`;
        });
      }
      if (typeof DOMPurify !== 'undefined' && typeof DOMPurify.sanitize === 'function') {
        return DOMPurify.sanitize(html, DOMPURIFY_CONFIG);
      }
      return `<pre>${escapeHtml(text)}</pre>`;
    } catch {
      return `<pre>${escapeHtml(text)}</pre>`;
    }
  }

  // ---- Image Preview Lightbox ----
  function openImagePreview(hostId, filePath, fileName) {
    const inlineUrl = buildFileDownloadUrl(hostId, filePath, true);
    const dlUrl = buildFileDownloadUrl(hostId, filePath, false);
    $('preview-title').textContent = fileName || '图片预览';
    $('preview-img').src = inlineUrl;
    $('preview-download-link').href = dlUrl;
    $('preview-download-link').setAttribute('download', fileName || 'image');
    $('preview-modal').classList.remove('hidden');
  }

  // ---- Auth ----
  function showAuthScreen() {
    $('auth-screen').classList.remove('hidden');
    $('auth-password').focus();
  }

  function hideAuthScreen() {
    $('auth-screen').classList.add('hidden');
  }

  $('auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('auth-error');
    errEl.classList.add('hidden');
    try {
      await api('/api/auth/login', {
        method: 'POST',
        body: { password: $('auth-password').value }
      });
      $('auth-password').value = '';
      hideAuthScreen();
      $('btn-logout').classList.remove('hidden');
      await bootstrapApp();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  });

  $('btn-logout').addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' });
    location.reload();
  });

  // ---- Drawer Control ----
  function openDrawer() {
    $('sidebar').classList.add('open');
    $('drawer-backdrop').classList.remove('hidden');
  }

  function closeDrawer() {
    $('sidebar').classList.remove('open');
    $('drawer-backdrop').classList.add('hidden');
  }

  $('btn-menu').addEventListener('click', openDrawer);
  $('btn-close-drawer').addEventListener('click', closeDrawer);
  $('drawer-backdrop').addEventListener('click', closeDrawer);

  // ---- Theme Toggle ----
  $('btn-toggle-theme').addEventListener('click', () => {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark');
  });

  // ---- Chat WebSocket (with Heartbeat & Fast Mobile Reconnect) ----
  let chatPingTimer = null;
  let chatPongTimeout = null;
  let chatReconnectTimer = null;

  function stopChatHeartbeat() {
    clearInterval(chatPingTimer);
    clearTimeout(chatPongTimeout);
    chatPingTimer = null;
    chatPongTimeout = null;
  }

  function connectChatWs(force = false) {
    if (!force && state.chatWs && (state.chatWs.readyState === 0 || state.chatWs.readyState === 1)) return;
    if (force && state.chatWs) {
      try { state.chatWs.close(); } catch {}
      state.chatWs = null;
    }
    clearTimeout(chatReconnectTimer);
    stopChatHeartbeat();

    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/ws/chat`);
    state.chatWs = ws;

    ws.onopen = () => {
      stopChatHeartbeat();
      chatPingTimer = setInterval(() => {
        if (ws.readyState !== 1) return;
        try { ws.send(JSON.stringify({ type: 'ping' })); } catch {}
        clearTimeout(chatPongTimeout);
        chatPongTimeout = setTimeout(() => {
          if (state.chatWs === ws) {
            try { ws.close(); } catch {}
          }
        }, 8000);
      }, 20000);
    };

    ws.onmessage = (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }

      if (msg.type === 'pong') {
        clearTimeout(chatPongTimeout);
        return;
      }

      if (msg.type === 'error') {
        showToast(msg.error || '发生错误');
        return;
      }

      if (msg.type === 'queue.updated') {
        if (state.activeConv && state.activeConv.id === msg.conversationId) {
          state.activeQueue = Array.isArray(msg.queue) ? msg.queue : [];
          renderQueuedPrompts();
        }
        const convItem = state.conversations.find((c) => c.id === msg.conversationId);
        if (convItem) {
          convItem.queueCount = msg.queueCount ?? (Array.isArray(msg.queue) ? msg.queue.length : 0);
          convItem.inboxState = computeConvInboxState(convItem);
          renderConvList();
        }
        return;
      }

      if (msg.type === 'conversation.read') {
        const convItem = state.conversations.find((c) => c.id === msg.conversationId);
        if (convItem) {
          convItem.unread = false;
          convItem.lastReadAt = msg.lastReadAt || Date.now();
          convItem.inboxState = computeConvInboxState(convItem);
          renderConvList();
        }
        return;
      }

      if (msg.type === 'turn.steering') {
        if (state.activeConv && state.activeConv.id === msg.conversationId) {
          const lbl = $('running-mode-label');
          if (lbl) lbl.textContent = '正在转向引导...';
        }
        return;
      }

      if (msg.type === 'turn.started') {
        state.runningConvIds.add(msg.conversationId);
        const convItem = state.conversations.find((c) => c.id === msg.conversationId);
        if (convItem) {
          convItem.running = true;
          convItem.unread = false;
          if (msg.queueCount !== undefined) convItem.queueCount = msg.queueCount;
          convItem.inboxState = 'running';
          renderConvList();
        }
        if (state.activeConv && state.activeConv.id === msg.conversationId) {
          state.activeConv.title = msg.title || state.activeConv.title;
          state.activeConv.messages.push(msg.userMessage, msg.assistantMessage);
          const lbl = $('running-mode-label');
          if (lbl) lbl.textContent = 'AI 执行中';
          renderMessages(true);
          renderTopbar();
          renderComposerMeta();
          renderQueuedPrompts();
          updateSendButton();
        }
        refreshConversations();
        return;
      }

      if (msg.type === 'turn.update') {
        if (state.activeConv && state.activeConv.id === msg.conversationId) {
          if (msg.remoteSessionId) state.activeConv.remoteSessionId = msg.remoteSessionId;
          const m = state.activeConv.messages.find((x) => x.id === msg.messageId);
          if (m) {
            m.content = msg.content || '';
            m.thinking = msg.thinking || '';
            m.tools = msg.tools || [];
            m.files = msg.files || [];
            m.error = msg.error || '';
            m.usage = msg.usage || null;
            updateAssistantMessageDom(m);
          }
        }
        return;
      }

      if (msg.type === 'turn.completed') {
        state.runningConvIds.delete(msg.conversationId);
        const isViewingActive = Boolean(
          state.activeConv &&
          state.activeConv.id === msg.conversationId &&
          state.activeTab === 'chat' &&
          document.visibilityState === 'visible'
        );

        if (state.activeConv && state.activeConv.id === msg.conversationId) {
          if (msg.remoteSessionId) state.activeConv.remoteSessionId = msg.remoteSessionId;
          if (msg.handoffState) state.activeHandoff = msg.handoffState;
          const idx = state.activeConv.messages.findIndex((x) => x.id === msg.message.id);
          if (idx !== -1) {
            state.activeConv.messages[idx] = msg.message;
          }
          if (!msg.steeringNext) {
            state.runningSendMode = 'queue';
          }
          updateAssistantMessageDom(msg.message);
          renderComposerMeta();
          renderQueuedPrompts();
          updateSendButton();
          if (isViewingActive && !msg.steeringNext) {
            sendConversationRead(msg.conversationId);
          }
        } else if (!msg.steeringNext && (msg.message?.status === 'done' || msg.message?.status === 'error')) {
          const other = state.conversations.find((c) => c.id === msg.conversationId);
          const label = other?.title || '后台对话';
          if (msg.message.status === 'error') {
            showToast(`⚠️ 「${label}」执行出错`);
          } else if (msg.queueCount > 0) {
            showToast(`⏳ 「${label}」完成一轮，继续执行队列...`);
          } else {
            showToast(`✅ 「${label}」已完成回复`);
          }
        }
        refreshConversations();
      }
    };

    ws.onclose = () => {
      if (state.chatWs === ws) {
        stopChatHeartbeat();
        chatReconnectTimer = setTimeout(() => connectChatWs(false), 1800);
      }
    };
  }

  function sendConversationRead(convId) {
    if (!convId) return;
    if (state.chatWs && state.chatWs.readyState === 1) {
      try {
        state.chatWs.send(JSON.stringify({ type: 'conversation.read', conversationId: convId }));
      } catch {}
    } else {
      api(`/api/conversations/${encodeURIComponent(convId)}/read`, { method: 'POST' }).catch(() => {});
    }
  }

  function markActiveConversationReadIfVisible() {
    if (!state.activeConv || state.activeTab !== 'chat' || document.visibilityState !== 'visible') return;
    if (state.runningConvIds.has(state.activeConv.id)) return;
    const item = state.conversations.find((c) => c.id === state.activeConv.id);
    if (item && item.unread) {
      sendConversationRead(state.activeConv.id);
    }
  }

  // Reconnect immediately when returning to the app on iOS/mobile or recovering network
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (!state.chatWs || state.chatWs.readyState !== 1) {
        connectChatWs(true);
      } else {
        try { state.chatWs.send(JSON.stringify({ type: 'ping' })); } catch {}
      }
      if (state.activeConv && state.runningConvIds.has(state.activeConv.id)) {
        selectConversation(state.activeConv.id).catch(() => {});
      } else {
        markActiveConversationReadIfVisible();
        refreshConversations().catch(() => {});
      }
    }
  });

  window.addEventListener('online', () => {
    connectChatWs(true);
  });

  // ---- Hosts Rendering & Management ----
  function getSelectedHost() {
    return state.hosts.find((h) => h.id === state.selectedHostId) || state.hosts[0] || null;
  }

  function renderHostList() {
    const container = $('host-list');
    container.innerHTML = '';

    for (const h of state.hosts) {
      const active = h.id === state.selectedHostId;
      const el = document.createElement('div');
      el.className = `list-item ${active ? 'active' : ''}`;
      el.innerHTML = `
        <div class="host-icon-wrap">
          ${h.type === 'local' ? SVG.server : SVG.monitor}
          ${active ? '<span class="host-live-dot"></span>' : ''}
        </div>
        <div class="list-item-main">
          <div class="list-item-title">${escapeHtml(h.name)}</div>
          <div class="list-item-sub">${h.type === 'local' ? '本机运行' : escapeHtml(`${h.usernameMasked}@${h.host}:${h.port}`)}</div>
        </div>
        <button class="item-action-btn" data-edit-host="${h.id}" title="编辑主机" aria-label="编辑主机">${SVG.more}</button>
      `;

      el.addEventListener('click', async (e) => {
        if (e.target.closest('[data-edit-host]')) {
          openHostModal(h);
          return;
        }
        await selectHost(h.id);
        closeDrawer();
      });

      container.appendChild(el);
    }
  }

  async function selectHost(hostId) {
    state.selectedHostId = hostId;
    state.pendingAttachments = [];
    renderPendingAttachments();
    localStorage.setItem('ssh_ai_host', hostId);
    renderHostList();
    await refreshConversations();

    const hostConvs = state.conversations;
    if (hostConvs.length > 0) {
      const keep = hostConvs.find((c) => c.id === state.selectedConvId);
      await selectConversation((keep || hostConvs[0]).id);
    } else {
      await createNewConversation('codex');
    }

    const host = getSelectedHost();
    state.filesDir = state.activeConv?.cwd || host?.defaultCwd || '~';
    if (state.activeTab === 'files') {
      loadFilesDir(state.filesDir);
    } else if (state.activeTab === 'terminal') {
      reconnectTerminal();
    }

    // Auto-probe installed CLI agents on first selection if never probed yet
    if (host && !host.detectedAgents) {
      api(`/api/hosts/${encodeURIComponent(host.id)}/probe-agents`, {
        method: 'POST',
        body: { autoInitEnabled: true }
      }).then(({ host: updatedHost }) => {
        if (!updatedHost) return;
        const idx = state.hosts.findIndex((h) => h.id === updatedHost.id);
        if (idx !== -1) state.hosts[idx] = updatedHost;
        renderComposerMeta();
      }).catch(() => {});
    }
  }

  // ---- Conversations Rendering & Management ----
  function computeConvInboxState(c) {
    if (c.running || state.runningConvIds.has(c.id)) return 'running';
    if (c.unread && c.lastTurnStatus === 'error') return 'error';
    if (c.unread && c.lastTurnStatus === 'done') return 'done';
    if (Number(c.queueCount) > 0) return 'paused_queue';
    return 'idle';
  }

  function renderInboxIndicators() {
    let runningCount = 0;
    let unreadCount = 0;
    let otherRunning = 0;
    let otherDone = 0;
    let otherError = 0;

    for (const c of state.conversations) {
      const st = computeConvInboxState(c);
      const isOther = c.id !== state.selectedConvId;
      if (st === 'running') {
        runningCount++;
        if (isOther) otherRunning++;
      } else if (st === 'error') {
        unreadCount++;
        if (isOther) otherError++;
      } else if (st === 'done') {
        unreadCount++;
        if (isOther) otherDone++;
      }
    }

    const summaryEl = $('inbox-summary');
    if (summaryEl) {
      const parts = [];
      if (runningCount > 0) parts.push(`${runningCount} 运行中`);
      if (unreadCount > 0) parts.push(`${unreadCount} 未读`);
      if (parts.length > 0) {
        summaryEl.textContent = parts.join(' · ');
        summaryEl.classList.remove('hidden');
      } else {
        summaryEl.classList.add('hidden');
      }
    }

    const dotEl = $('menu-inbox-dot');
    if (dotEl) {
      const totalOther = otherError + otherRunning + otherDone;
      dotEl.className = 'menu-inbox-dot';
      if (totalOther === 0) {
        dotEl.classList.add('hidden');
        dotEl.textContent = '';
      } else {
        if (otherError > 0) dotEl.classList.add('error');
        else if (otherRunning > 0) dotEl.classList.add('running');
        else dotEl.classList.add('done');

        if (totalOther > 1) {
          dotEl.classList.add('has-count');
          dotEl.textContent = totalOther > 9 ? '9+' : String(totalOther);
        } else {
          dotEl.textContent = '';
        }
      }
    }
  }

  async function refreshConversations() {
    const host = getSelectedHost();
    if (!host) {
      state.conversations = [];
      renderConvList();
      return;
    }
    const data = await api(`/api/conversations?hostId=${encodeURIComponent(host.id)}`);
    state.conversations = data.conversations || [];
    for (const c of state.conversations) {
      if (c.running) state.runningConvIds.add(c.id);
      else state.runningConvIds.delete(c.id);
    }
    renderConvList();
  }

  function saveCollapsedProjects() {
    try {
      localStorage.setItem('ssh_ai_collapsed_projects', JSON.stringify(Array.from(state.collapsedProjects)));
    } catch {}
  }

  function getHostHomePath(host) {
    const def = String(host?.defaultCwd || '').trim().replace(/\/+$/, '');
    if (def && def.startsWith('/')) return def;
    if (host?.username === 'root') return '/root';
    if (host?.username && !host.username.startsWith('ibssh_')) return `/home/${host.username}`;
    return '~';
  }

  function normalizeProjectPath(rawPath, host) {
    const home = getHostHomePath(host);
    let p = String(rawPath || '').trim();
    if (p.length > 1) p = p.replace(/\/+$/, '');
    if (!p || p === '~' || p === home) return home;
    if (p.startsWith('~/') && home.startsWith('/')) {
      return `${home}/${p.slice(2)}`.replace(/\/+$/, '') || '/';
    }
    return p;
  }

  function projectDisplayInfo(normPath, host) {
    const home = getHostHomePath(host);
    if (normPath === home || normPath === '~') {
      return { name: '主目录', subtitle: normPath, isHome: true };
    }
    const parts = normPath.split('/').filter(Boolean);
    return {
      name: parts[parts.length - 1] || normPath,
      subtitle: normPath,
      isHome: false
    };
  }

  function syncConvViewToggleBtn() {
    const btn = $('btn-toggle-conv-view');
    if (!btn) return;
    const isGrouped = state.convViewMode === 'grouped';
    btn.innerHTML = isGrouped ? SVG.folderSm : SVG.list;
    btn.style.color = isGrouped ? 'var(--accent)' : '';
    btn.title = isGrouped ? '当前：按项目分组（点击切为按时间平铺）' : '当前：按时间平铺（点击切为按项目分组）';
  }

  let suppressConvClickUntil = 0;

  function sortConvsByOrder(list, convOrder = []) {
    if (!Array.isArray(convOrder) || convOrder.length === 0) return list.slice();
    const rank = new Map(convOrder.map((id, i) => [id, i]));
    return list.slice().sort((a, b) => {
      const ra = rank.has(a.id) ? rank.get(a.id) : -1;
      const rb = rank.has(b.id) ? rank.get(b.id) : -1;
      if (ra !== -1 && rb !== -1) return ra - rb;
      if (ra === -1 && rb !== -1) return -1; // newly created chats stay at top
      if (ra !== -1 && rb === -1) return 1;
      return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
    });
  }

  function sortGroupsByOrder(groups, projectOrder = [], host) {
    const normOrder = (Array.isArray(projectOrder) ? projectOrder : []).map((p) => normalizeProjectPath(p, host));
    const rank = new Map(normOrder.map((p, i) => [p, i]));
    return groups.slice().sort((a, b) => {
      const ra = rank.has(a.path) ? rank.get(a.path) : -1;
      const rb = rank.has(b.path) ? rank.get(b.path) : -1;
      if (ra !== -1 && rb !== -1) return ra - rb;
      if (ra === -1 && rb !== -1) {
        const aEmptyPinned = a.pinned && a.convs.length === 0;
        return aEmptyPinned ? -1 : 1;
      }
      if (ra !== -1 && rb === -1) {
        const bEmptyPinned = b.pinned && b.convs.length === 0;
        return bEmptyPinned ? 1 : -1;
      }
      const aEmptyPinned = a.pinned && a.convs.length === 0;
      const bEmptyPinned = b.pinned && b.convs.length === 0;
      if (aEmptyPinned !== bEmptyPinned) return aEmptyPinned ? -1 : 1;
      return (b.latestAt || 0) - (a.latestAt || 0);
    });
  }

  function buildConvItemElement(c, showCwdInSub, host) {
    const active = c.id === state.selectedConvId;
    const agentLabel = agentLabelOf(c.agent);
    const inboxState = computeConvInboxState(c);
    const qCount = Number(c.queueCount) || 0;

    let pillHtml = '';
    if (inboxState === 'running') {
      pillHtml = `<span class="conv-status-pill running">${qCount > 0 ? `执行中·排队${qCount}` : '执行中'}</span>`;
    } else if (inboxState === 'error') {
      pillHtml = `<span class="conv-status-pill error">出错</span>`;
    } else if (inboxState === 'done') {
      pillHtml = `<span class="conv-status-pill done">新回复</span>`;
    } else if (inboxState === 'paused_queue') {
      pillHtml = `<span class="conv-status-pill paused_queue">队列 ${qCount}</span>`;
    }

    const subText = showCwdInSub
      ? `${agentLabel} · ${c.cwd || '~'}`
      : `${agentLabel}${c.messageCount ? ` · ${c.messageCount} 条` : ''}`;

    const el = document.createElement('div');
    el.className = `list-item ${active ? 'active' : ''}`;
    el.dataset.convId = c.id;
    el.dataset.convCwd = normalizeProjectPath(c.cwd || '~', host);
    el.innerHTML = `
      <span class="conv-status-dot ${inboxState}"></span>
      <div class="list-item-main">
        <div class="conv-title-row">
          <div class="list-item-title">${escapeHtml(c.title || '新对话')}</div>
          ${pillHtml}
        </div>
        <div class="list-item-sub">${escapeHtml(subText)}</div>
      </div>
      <button class="item-action-btn" data-del-conv="${c.id}" title="删除" aria-label="删除对话">${SVG.trash}</button>
    `;

    el.addEventListener('click', async (e) => {
      if (Date.now() < suppressConvClickUntil) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (e.target.closest('[data-del-conv]')) {
        if (confirm('确定删除这条对话记录？')) {
          await deleteConversation(c.id);
        }
        return;
      }
      await selectConversation(c.id);
      closeDrawer();
    });

    return el;
  }

  function renderConvList() {
    const container = $('conv-list');
    container.innerHTML = '';
    renderInboxIndicators();
    syncConvViewToggleBtn();

    const host = getSelectedHost();
    const pinnedList = Array.isArray(host?.projects) ? host.projects : [];
    const customConvOrder = Array.isArray(host?.convOrder) ? host.convOrder : [];

    if (state.conversations.length === 0 && pinnedList.length === 0) {
      container.innerHTML = `<div class="empty-muted">暂无对话，点击右上角「+」开始</div>`;
      return;
    }

    const sortedConvs = sortConvsByOrder(state.conversations, customConvOrder);

    if (state.convViewMode === 'recent') {
      for (const c of sortedConvs) {
        container.appendChild(buildConvItemElement(c, true, host));
      }
      return;
    }

    // Grouped by normalized project folder (cwd)
    const groupMap = new Map();
    const ensureGroup = (rawPath, pinned = false) => {
      const norm = normalizeProjectPath(rawPath, host);
      let g = groupMap.get(norm);
      if (!g) {
        g = { path: norm, rawPinnedPath: pinned ? rawPath : null, pinned, convs: [], latestAt: 0 };
        groupMap.set(norm, g);
      } else if (pinned) {
        g.pinned = true;
        g.rawPinnedPath = rawPath;
      }
      return g;
    };

    for (const p of pinnedList) {
      ensureGroup(p, true);
    }
    for (const c of sortedConvs) {
      const g = ensureGroup(c.cwd || '~', false);
      g.convs.push(c);
      const ts = c.updatedAt || c.createdAt || 0;
      if (ts > g.latestAt) g.latestAt = ts;
    }

    const groups = sortGroupsByOrder(Array.from(groupMap.values()), host?.projectOrder, host);
    const hostId = host?.id || 'default';

    for (const g of groups) {
      const info = projectDisplayInfo(g.path, host);
      const collapseKey = `${hostId}::${g.path}`;
      const isCollapsed = state.collapsedProjects.has(collapseKey);
      const hasActive = g.convs.some((c) => c.id === state.selectedConvId);

      let groupStatus = 'idle';
      for (const c of g.convs) {
        const st = computeConvInboxState(c);
        if (st === 'running') { groupStatus = 'running'; break; }
        if (st === 'error') groupStatus = 'error';
        else if (st === 'done' && groupStatus !== 'error') groupStatus = 'done';
        else if (st === 'paused_queue' && groupStatus === 'idle') groupStatus = 'paused_queue';
      }

      const groupEl = document.createElement('div');
      groupEl.className = `project-group ${isCollapsed ? 'collapsed' : 'open'} ${hasActive ? 'has-active' : ''}`;
      groupEl.dataset.projectPath = g.path;

      const unpinBtn = g.pinned && g.convs.length === 0
        ? `<button type="button" class="item-action-btn" data-proj-unpin="1" title="移除该项目组" aria-label="移除项目">${SVG.close}</button>`
        : '';

      const collapsedDot = isCollapsed && groupStatus !== 'idle'
        ? `<span class="conv-status-dot ${groupStatus}"></span>`
        : '';

      const header = document.createElement('div');
      header.className = 'project-group-header';
      header.dataset.projectPath = g.path;
      header.title = info.subtitle;
      header.innerHTML = `
        <span class="project-chevron">${SVG.chevRight}</span>
        <span class="project-folder-icon">${SVG.folderSm}</span>
        <span class="project-group-name">${escapeHtml(info.name)}</span>
        ${collapsedDot}
        <span class="project-group-count">${g.convs.length}</span>
        <div class="project-group-actions">
          ${unpinBtn}
          <button type="button" class="item-action-btn" data-proj-new="1" title="在 ${escapeHtml(info.name)} 下新建对话" aria-label="新建对话">${SVG.plus}</button>
        </div>
      `;

      header.addEventListener('click', async (e) => {
        if (Date.now() < suppressConvClickUntil) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (e.target.closest('[data-proj-new]')) {
          e.stopPropagation();
          state.collapsedProjects.delete(collapseKey);
          saveCollapsedProjects();
          const currentAgent = state.activeConv?.agent || 'codex';
          await createNewConversation(currentAgent, g.path);
          closeDrawer();
          return;
        }
        if (e.target.closest('[data-proj-unpin]')) {
          e.stopPropagation();
          if (host) {
            const { host: updatedHost } = await api(
              `/api/hosts/${encodeURIComponent(host.id)}/projects?path=${encodeURIComponent(g.rawPinnedPath || g.path)}`,
              { method: 'DELETE' }
            );
            const idx = state.hosts.findIndex((h) => h.id === host.id);
            if (idx !== -1) state.hosts[idx] = updatedHost;
            renderConvList();
            showToast(`已移除项目组 ${info.name}`);
          }
          return;
        }
        if (state.collapsedProjects.has(collapseKey)) {
          state.collapsedProjects.delete(collapseKey);
        } else {
          state.collapsedProjects.add(collapseKey);
        }
        saveCollapsedProjects();
        renderConvList();
      });

      const itemsWrap = document.createElement('div');
      itemsWrap.className = 'project-group-items';
      itemsWrap.dataset.projectPath = g.path;
      if (g.convs.length === 0) {
        itemsWrap.innerHTML = `<div class="project-empty-hint">暂无对话，点右侧 + 开始</div>`;
      } else {
        for (const c of g.convs) {
          itemsWrap.appendChild(buildConvItemElement(c, false, host));
        }
      }

      groupEl.appendChild(header);
      groupEl.appendChild(itemsWrap);
      container.appendChild(groupEl);
    }
  }

  // ---- Long-Press Drag Reordering for Conversations & Project Folders (iOS Touch + Desktop Mouse) ----
  function setupSidebarLongPressDrag() {
    const listEl = $('conv-list');
    if (!listEl) return;

    const LONG_PRESS_MS = 300;
    const MOVE_CANCEL_PX = 8;

    let timer = null;
    let startX = 0;
    let startY = 0;
    let lastY = 0;
    let pointerType = null; // 'touch' | 'mouse'
    let candidate = null; // { kind: 'conv' | 'project', el, convId, origProject }
    let activeDrag = null; // { kind, el, ghost, offsetY, convId, origProject, dropCollapsedProject, origOrderSig }
    let autoScrollRaf = null;

    const cancelTimer = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const stopAutoScroll = () => {
      if (autoScrollRaf) {
        cancelAnimationFrame(autoScrollRaf);
        autoScrollRaf = null;
      }
    };

    const runAutoScroll = () => {
      if (!activeDrag) return;
      const rect = listEl.getBoundingClientRect();
      const edge = 46;
      if (lastY < rect.top + edge) {
        listEl.scrollTop -= Math.max(3, Math.round((rect.top + edge - lastY) * 0.25));
      } else if (lastY > rect.bottom - edge) {
        listEl.scrollTop += Math.max(3, Math.round((lastY - (rect.bottom - edge)) * 0.25));
      }
      autoScrollRaf = requestAnimationFrame(runAutoScroll);
    };

    const clearHoverTargets = () => {
      listEl.querySelectorAll('.drop-target-hover').forEach((n) => n.classList.remove('drop-target-hover'));
    };

    const beginDrag = () => {
      if (!candidate) return;
      const { kind, el, convId, origProject } = candidate;
      const visualSource = kind === 'project' ? el.querySelector('.project-group-header') : el;
      if (!visualSource) return;

      const rect = visualSource.getBoundingClientRect();
      const ghost = visualSource.cloneNode(true);
      ghost.classList.add('drag-ghost');
      ghost.style.left = `${rect.left}px`;
      ghost.style.top = `${rect.top}px`;
      ghost.style.width = `${rect.width}px`;
      document.body.appendChild(ghost);

      el.classList.add('drag-placeholder');
      listEl.classList.add('is-dragging');
      if (navigator.vibrate) {
        try { navigator.vibrate(12); } catch {}
      }

      const origOrderSig = kind === 'conv'
        ? Array.from(listEl.querySelectorAll('.list-item[data-conv-id]')).map((n) => `${n.dataset.convId}@${n.closest('.project-group-items')?.dataset.projectPath || ''}`).join('|')
        : Array.from(listEl.querySelectorAll('.project-group[data-project-path]')).map((n) => n.dataset.projectPath).join('|');

      activeDrag = {
        kind,
        el,
        ghost,
        offsetY: startY - rect.top,
        convId,
        origProject,
        dropCollapsedProject: null,
        origOrderSig
      };
      autoScrollRaf = requestAnimationFrame(runAutoScroll);
    };

    const updateDragPosition = (clientY) => {
      if (!activeDrag) return;
      lastY = clientY;
      activeDrag.ghost.style.top = `${clientY - activeDrag.offsetY}px`;
      clearHoverTargets();
      activeDrag.dropCollapsedProject = null;

      if (activeDrag.kind === 'project') {
        const siblings = Array.from(listEl.querySelectorAll(':scope > .project-group')).filter((n) => n !== activeDrag.el);
        let inserted = false;
        for (const sib of siblings) {
          const r = sib.getBoundingClientRect();
          if (clientY < r.top + r.height / 2) {
            listEl.insertBefore(activeDrag.el, sib);
            inserted = true;
            break;
          }
        }
        if (!inserted) listEl.appendChild(activeDrag.el);
        return;
      }

      // Conversation drag
      if (state.convViewMode === 'recent') {
        const siblings = Array.from(listEl.querySelectorAll(':scope > .list-item[data-conv-id]')).filter((n) => n !== activeDrag.el);
        let inserted = false;
        for (const sib of siblings) {
          const r = sib.getBoundingClientRect();
          if (clientY < r.top + r.height / 2) {
            listEl.insertBefore(activeDrag.el, sib);
            inserted = true;
            break;
          }
        }
        if (!inserted) listEl.appendChild(activeDrag.el);
        return;
      }

      // Grouped mode: allow dropping onto a collapsed project header OR live-reordering inside any expanded project
      const headers = Array.from(listEl.querySelectorAll('.project-group-header[data-project-path]'));
      for (const h of headers) {
        const groupEl = h.closest('.project-group');
        const r = h.getBoundingClientRect();
        if (clientY >= r.top && clientY <= r.bottom) {
          const isCollapsed = groupEl?.classList.contains('collapsed');
          const hasOnlyHint = groupEl?.querySelectorAll('.list-item[data-conv-id]').length === 0;
          if (isCollapsed || hasOnlyHint) {
            h.classList.add('drop-target-hover');
            activeDrag.dropCollapsedProject = h.dataset.projectPath;
            return;
          }
        }
      }

      // Find best expanded .project-group-items container for clientY
      const containers = Array.from(listEl.querySelectorAll('.project-group.open > .project-group-items'));
      let targetContainer = null;
      let bestDist = Infinity;
      for (const c of containers) {
        const r = c.getBoundingClientRect();
        if (clientY >= r.top - 10 && clientY <= r.bottom + 10) {
          targetContainer = c;
          break;
        }
        const dist = clientY < r.top ? r.top - clientY : clientY - r.bottom;
        if (dist < bestDist) {
          bestDist = dist;
          targetContainer = c;
        }
      }
      if (!targetContainer) return;

      const emptyHint = targetContainer.querySelector('.project-empty-hint');
      if (emptyHint) emptyHint.remove();

      const siblings = Array.from(targetContainer.querySelectorAll(':scope > .list-item[data-conv-id]')).filter((n) => n !== activeDrag.el);
      let inserted = false;
      for (const sib of siblings) {
        const r = sib.getBoundingClientRect();
        if (clientY < r.top + r.height / 2) {
          targetContainer.insertBefore(activeDrag.el, sib);
          inserted = true;
          break;
        }
      }
      if (!inserted) targetContainer.appendChild(activeDrag.el);
    };

    const finishDrag = async () => {
      cancelTimer();
      stopAutoScroll();
      candidate = null;
      pointerType = null;

      if (!activeDrag) return;
      const drag = activeDrag;
      activeDrag = null;
      suppressConvClickUntil = Date.now() + 300;

      drag.ghost.remove();
      drag.el.classList.remove('drag-placeholder');
      listEl.classList.remove('is-dragging');
      clearHoverTargets();

      const host = getSelectedHost();
      if (!host) {
        renderConvList();
        return;
      }

      if (drag.kind === 'project') {
        const newProjectOrder = Array.from(listEl.querySelectorAll(':scope > .project-group[data-project-path]'))
          .map((n) => n.dataset.projectPath);
        const newSig = newProjectOrder.join('|');
        if (newSig === drag.origOrderSig) return;

        host.projectOrder = newProjectOrder;
        renderConvList();
        try {
          const { host: updated } = await api(`/api/hosts/${encodeURIComponent(host.id)}/order`, {
            method: 'PUT',
            body: { projectOrder: newProjectOrder }
          });
          const idx = state.hosts.findIndex((h) => h.id === host.id);
          if (idx !== -1) state.hosts[idx] = updated;
          showToast('已保存项目排序');
        } catch (err) {
          showToast(`保存排序失败：${err.message}`);
        }
        return;
      }

      // Conversation drop
      let targetProject = drag.dropCollapsedProject ||
        drag.el.closest('.project-group-items')?.dataset.projectPath ||
        null;

      let newConvOrder = Array.from(listEl.querySelectorAll('.list-item[data-conv-id]'))
        .map((n) => n.dataset.convId);

      // Include any conversations hidden inside collapsed groups so order list stays complete
      const domSet = new Set(newConvOrder);
      const prevOrdered = sortConvsByOrder(state.conversations, host.convOrder);
      for (const c of prevOrdered) {
        if (!domSet.has(c.id)) newConvOrder.push(c.id);
      }

      if (drag.dropCollapsedProject) {
        // Place moved conv right before the first conv in the target project (or top)
        newConvOrder = newConvOrder.filter((id) => id !== drag.convId);
        const firstInTargetIdx = newConvOrder.findIndex((id) => {
          const item = state.conversations.find((c) => c.id === id);
          return item && normalizeProjectPath(item.cwd || '~', host) === drag.dropCollapsedProject;
        });
        if (firstInTargetIdx === -1) newConvOrder.unshift(drag.convId);
        else newConvOrder.splice(firstInTargetIdx, 0, drag.convId);
      }

      const movedAcrossProject = Boolean(targetProject && targetProject !== drag.origProject);
      const newSig = Array.from(listEl.querySelectorAll('.list-item[data-conv-id]'))
        .map((n) => `${n.dataset.convId}@${n.closest('.project-group-items')?.dataset.projectPath || ''}`).join('|');

      if (!movedAcrossProject && newSig === drag.origOrderSig) return;

      // Optimistic local update
      host.convOrder = newConvOrder;
      const body = { convOrder: newConvOrder };
      if (movedAcrossProject) {
        body.moveConv = { id: drag.convId, cwd: targetProject };
        const convItem = state.conversations.find((c) => c.id === drag.convId);
        if (convItem) convItem.cwd = targetProject;
        if (state.activeConv && state.activeConv.id === drag.convId) {
          state.activeConv.cwd = targetProject;
          renderTopbar();
        }
      }

      renderConvList();

      try {
        const { host: updated } = await api(`/api/hosts/${encodeURIComponent(host.id)}/order`, {
          method: 'PUT',
          body
        });
        const idx = state.hosts.findIndex((h) => h.id === host.id);
        if (idx !== -1) state.hosts[idx] = updated;
        if (movedAcrossProject) {
          const info = projectDisplayInfo(targetProject, host);
          showToast(`已移入「${info.name}」`);
        } else {
          showToast('已保存会话排序');
        }
      } catch (err) {
        showToast(`保存排序失败：${err.message}`);
        refreshConversations().catch(() => {});
      }
    };

    const startCandidate = (type, target, clientX, clientY) => {
      if (target.closest('button')) return;
      const convEl = target.closest('.list-item[data-conv-id]');
      const projHeader = !convEl ? target.closest('.project-group-header[data-project-path]') : null;
      if (!convEl && !projHeader) return;

      pointerType = type;
      startX = clientX;
      startY = clientY;
      lastY = clientY;

      if (convEl) {
        candidate = {
          kind: 'conv',
          el: convEl,
          convId: convEl.dataset.convId,
          origProject: convEl.dataset.convCwd || ''
        };
      } else {
        const groupEl = projHeader.closest('.project-group');
        if (!groupEl) return;
        candidate = {
          kind: 'project',
          el: groupEl,
          convId: null,
          origProject: groupEl.dataset.projectPath || ''
        };
      }

      cancelTimer();
      timer = setTimeout(() => {
        timer = null;
        beginDrag();
      }, LONG_PRESS_MS);
    };

    // Touch events (iOS Safari / Android)
    listEl.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      startCandidate('touch', e.target, t.clientX, t.clientY);
    }, { passive: true });

    listEl.addEventListener('touchmove', (e) => {
      if (pointerType !== 'touch' || e.touches.length !== 1) return;
      const t = e.touches[0];
      if (!activeDrag) {
        if (Math.hypot(t.clientX - startX, t.clientY - startY) > MOVE_CANCEL_PX) {
          cancelTimer();
          candidate = null;
          pointerType = null;
        }
        return;
      }
      e.preventDefault();
      updateDragPosition(t.clientY);
    }, { passive: false });

    listEl.addEventListener('touchend', () => {
      if (pointerType === 'touch') finishDrag();
    }, { passive: true });

    listEl.addEventListener('touchcancel', () => {
      if (pointerType === 'touch') finishDrag();
    }, { passive: true });

    // Mouse events (Desktop)
    listEl.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || pointerType === 'touch') return;
      startCandidate('mouse', e.target, e.clientX, e.clientY);
    });

    window.addEventListener('mousemove', (e) => {
      if (pointerType !== 'mouse') return;
      if (!activeDrag) {
        if (Math.hypot(e.clientX - startX, e.clientY - startY) > MOVE_CANCEL_PX) {
          cancelTimer();
          candidate = null;
          pointerType = null;
        }
        return;
      }
      e.preventDefault();
      updateDragPosition(e.clientY);
    });

    window.addEventListener('mouseup', () => {
      if (pointerType === 'mouse') finishDrag();
    });
  }

  setupSidebarLongPressDrag();

  $('btn-toggle-conv-view')?.addEventListener('click', () => {
    state.convViewMode = state.convViewMode === 'grouped' ? 'recent' : 'grouped';
    localStorage.setItem('ssh_ai_conv_view', state.convViewMode);
    renderConvList();
    showToast(state.convViewMode === 'grouped' ? '已切换：按项目文件夹分组' : '已切换：按最近时间平铺');
  });

  async function createNewConversation(agent = 'codex', cwdOverride = null) {
    const host = getSelectedHost();
    if (!host) {
      openHostModal(null);
      return;
    }
    const sameHostCwd = state.activeConv?.hostId === host.id ? state.activeConv.cwd : null;
    const targetCwd = cwdOverride || sameHostCwd || host.defaultCwd || '~';
    const { conversation } = await api('/api/conversations', {
      method: 'POST',
      body: {
        hostId: host.id,
        agent,
        cwd: targetCwd
      }
    });
    const norm = normalizeProjectPath(conversation.cwd, host);
    state.collapsedProjects.delete(`${host.id}::${norm}`);
    saveCollapsedProjects();
    await refreshConversations();
    await selectConversation(conversation.id);
  }

  // ---- New Chat / Project Directory Picker & Folder Creator Modal ----
  const projectPickerState = {
    mode: 'new-chat', // 'new-chat' | 'add-project'
    baseDir: '~',
    homeDir: '~',
    parentDir: null,
    dirs: [],
    query: '',
    busy: false
  };

  async function addAndOpenProject(projectPath, { pinProject = true } = {}) {
    const host = getSelectedHost();
    if (!host) return;
    const cleaned = String(projectPath || '').trim();
    if (!cleaned) return;

    let updatedHost = host;
    const isHome = cleaned === '~' || cleaned === projectPickerState.homeDir || cleaned === (host.defaultCwd || '~');
    if (pinProject && !isHome) {
      const res = await api(`/api/hosts/${encodeURIComponent(host.id)}/projects`, {
        method: 'POST',
        body: { path: cleaned }
      });
      updatedHost = res.host;
      const idx = state.hosts.findIndex((h) => h.id === host.id);
      if (idx !== -1) state.hosts[idx] = updatedHost;
    }

    const norm = normalizeProjectPath(cleaned, updatedHost);
    state.collapsedProjects.delete(`${host.id}::${norm}`);
    saveCollapsedProjects();
    $('project-modal').classList.add('hidden');
    closeDrawer();

    const currentAgent = state.activeConv?.agent || 'codex';
    await createNewConversation(currentAgent, norm);
    const info = projectDisplayInfo(norm, updatedHost);
    showToast(`已在「${info.name}」中新建对话`);
  }

  function renderProjectQuickChips() {
    const host = getSelectedHost();
    const wrap = $('project-quick-chips');
    if (!wrap || !host) return;

    const chips = [];
    const seen = new Set();
    const pushChip = (pathStr, label, isPrimary = false) => {
      const norm = normalizeProjectPath(pathStr, host);
      if (!norm || seen.has(norm)) return;
      seen.add(norm);
      chips.push({ path: norm, label, isPrimary });
    };

    const sameHostCwd = state.activeConv?.hostId === host.id ? state.activeConv.cwd : null;
    if (sameHostCwd && sameHostCwd !== '~' && sameHostCwd !== projectPickerState.homeDir) {
      const info = projectDisplayInfo(sameHostCwd, host);
      pushChip(sameHostCwd, `当前 · ${info.name}`, true);
    }
    pushChip('~', '主目录 (~)', chips.length === 0);

    for (const p of (host.projects || [])) {
      const info = projectDisplayInfo(p, host);
      pushChip(p, info.name, false);
      if (chips.length >= 10) break;
    }

    wrap.innerHTML = chips.map((c) => `
      <button type="button" class="project-quick-chip ${c.isPrimary ? 'primary-chip' : ''}" data-quick-project="${escapeHtml(c.path)}" title="${escapeHtml(c.path)}">
        ${SVG.folderSm}
        <span>${escapeHtml(c.label)}</span>
      </button>
    `).join('');

    wrap.querySelectorAll('[data-quick-project]').forEach((btn) => {
      btn.addEventListener('click', () => addAndOpenProject(btn.dataset.quickProject));
    });
  }

  function renderProjectScanList() {
    const host = getSelectedHost();
    const listEl = $('project-scan-list');
    if (!listEl || !host) return;

    const existingSet = new Set([
      ...(host.projects || []).map((p) => normalizeProjectPath(p, host)),
      ...state.conversations.map((c) => normalizeProjectPath(c.cwd, host))
    ]);

    const q = projectPickerState.query.trim().toLowerCase();
    const filtered = (projectPickerState.dirs || []).filter((d) => {
      if (!q) return true;
      return String(d.name || '').toLowerCase().includes(q) || String(d.path || '').toLowerCase().includes(q);
    });

    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="empty-muted" style="padding:14px;text-align:center;">${q ? '没有匹配的文件夹' : '当前目录下暂无子文件夹，可在上方直接新建'}</div>`;
      return;
    }

    listEl.innerHTML = filtered.map((d) => {
      const norm = normalizeProjectPath(d.path, host);
      const added = existingSet.has(norm);
      return `
        <div class="project-dir-row">
          <button type="button" class="model-option ${added ? 'active' : ''}" data-pick-project="${escapeHtml(d.path)}">
            <span class="file-card-icon dir" style="width:32px;height:32px;">${SVG.folderSm}</span>
            <div class="model-option-main">
              <div style="display:flex;align-items:center;gap:6px;">
                <span class="model-option-name">${escapeHtml(d.name)}</span>
                ${d.isGit ? '<span class="git-pill">git</span>' : ''}
              </div>
              <div class="model-option-id">${escapeHtml(d.path)}</div>
            </div>
            ${added ? `<span class="model-check" title="已在侧边栏中">${SVG.check}</span>` : ''}
          </button>
          <button type="button" class="project-dir-enter-btn" data-enter-dir="${escapeHtml(d.path)}" title="进入查看下一级目录" aria-label="进入目录">
            ${SVG.chevRight}
          </button>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('[data-pick-project]').forEach((btn) => {
      btn.addEventListener('click', () => addAndOpenProject(btn.dataset.pickProject));
    });
    listEl.querySelectorAll('[data-enter-dir]').forEach((btn) => {
      btn.addEventListener('click', () => loadProjectScanDir(btn.dataset.enterDir));
    });
  }

  async function loadProjectScanDir(dirPath = null) {
    const host = getSelectedHost();
    if (!host) return;
    const listEl = $('project-scan-list');
    const target = dirPath || projectPickerState.baseDir || host.defaultCwd || '~';
    listEl.innerHTML = `<div class="empty-muted" style="padding:16px;text-align:center;">正在扫描 ${escapeHtml(target)} ...</div>`;

    try {
      const data = await api(`/api/hosts/${encodeURIComponent(host.id)}/projects/scan?dir=${encodeURIComponent(target)}`);
      projectPickerState.homeDir = data.homeDir || '~';
      projectPickerState.baseDir = data.baseDir || target;
      projectPickerState.parentDir = data.parentDir || null;
      projectPickerState.dirs = data.dirs || [];
      projectPickerState.permissionDenied = Boolean(data.permissionDenied);

      const displayPath = projectPickerState.baseDir === projectPickerState.homeDir
        ? `~ (${projectPickerState.homeDir})`
        : projectPickerState.baseDir.startsWith(projectPickerState.homeDir + '/')
          ? `~${projectPickerState.baseDir.slice(projectPickerState.homeDir.length)}`
          : projectPickerState.baseDir;

      $('project-browse-path').textContent = displayPath;
      $('project-browse-path').title = projectPickerState.baseDir;
      $('btn-project-up').disabled = !projectPickerState.parentDir;
      $('new-folder-label').textContent = `在 ${displayPath} 下新建文件夹并开始对话`;
      renderProjectQuickChips();
      if (projectPickerState.permissionDenied) {
        listEl.innerHTML = `
          <div style="padding:14px;border-radius:12px;background:var(--amber-soft);border:1px solid rgba(251,191,36,0.3);color:var(--text);font-size:12.5px;line-height:1.55;">
            <strong style="color:var(--amber);">无权读取该目录（macOS 磁盘访问限制）</strong><br/>
            请在 Mac mini 打开：<b>系统设置 → 通用 → 共享 → 远程登录右侧「i」→ 开启「允许远程用户完全访问磁盘」</b>，开启后点右上角刷新即可正常访问文稿 / 桌面 / 下载目录。
          </div>
        `;
      } else {
        renderProjectScanList();
      }
    } catch (err) {
      listEl.innerHTML = `<div style="padding:14px;color:var(--rose);">扫描失败：${escapeHtml(err.message)}</div>`;
    }
  }

  async function openProjectModal(mode = 'add-project') {
    const host = getSelectedHost();
    if (!host) {
      showToast('请先选择主机');
      return;
    }
    projectPickerState.mode = mode;
    projectPickerState.query = '';
    projectPickerState.baseDir = host.defaultCwd || '~';
    $('project-modal-title').textContent = mode === 'new-chat' ? '新建对话 · 选择项目目录' : '添加项目文件夹';
    $('project-modal-host').textContent = host.name;
    if ($('new-folder-name')) $('new-folder-name').value = '';
    if ($('project-search-input')) $('project-search-input').value = '';
    $('project-modal').classList.remove('hidden');
    renderProjectQuickChips();
    await loadProjectScanDir(host.defaultCwd || '~');
  }

  async function handleCreateNewFolder() {
    const host = getSelectedHost();
    if (!host || projectPickerState.busy) return;
    const input = $('new-folder-name');
    const btn = $('btn-create-new-folder');
    const raw = (input?.value || '').trim();
    if (!raw) {
      showToast('请输入新文件夹名称或路径');
      input?.focus();
      return;
    }

    projectPickerState.busy = true;
    btn.disabled = true;
    btn.textContent = '创建中...';
    try {
      const created = await api(`/api/hosts/${encodeURIComponent(host.id)}/projects/mkdir`, {
        method: 'POST',
        body: {
          parentDir: projectPickerState.baseDir || '~',
          name: raw,
          pin: true
        }
      });
      if (created.host) {
        const idx = state.hosts.findIndex((h) => h.id === created.host.id);
        if (idx !== -1) state.hosts[idx] = created.host;
      }
      input.value = '';
      await addAndOpenProject(created.path, { pinProject: false });
      showToast(created.existed ? `已打开目录「${created.name}」并新建对话` : `已新建文件夹「${created.name}」并开始对话`);
    } catch (err) {
      showToast(`创建失败：${err.message}`);
    } finally {
      projectPickerState.busy = false;
      btn.disabled = false;
      btn.textContent = '新建并开始';
    }
  }

  $('btn-add-project')?.addEventListener('click', () => {
    closeDrawer();
    openProjectModal('add-project');
  });
  $('btn-refresh-projects')?.addEventListener('click', () => loadProjectScanDir(projectPickerState.baseDir));
  $('btn-project-up')?.addEventListener('click', () => {
    if (projectPickerState.parentDir) loadProjectScanDir(projectPickerState.parentDir);
  });
  $('btn-pick-current-browse-dir')?.addEventListener('click', () => {
    addAndOpenProject(projectPickerState.baseDir || '~');
  });
  $('btn-create-new-folder')?.addEventListener('click', handleCreateNewFolder);
  $('new-folder-name')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleCreateNewFolder();
    }
  });
  $('project-search-input')?.addEventListener('input', (e) => {
    projectPickerState.query = e.target.value || '';
    renderProjectScanList();
  });

  async function selectConversation(convId) {
    const data = await api(`/api/conversations/${encodeURIComponent(convId)}`);
    state.selectedConvId = convId;
    localStorage.setItem('ssh_ai_conv', convId);
    state.activeConv = data.conversation;
    state.activeHandoff = data.handoffState || null;
    state.activeQueue = Array.isArray(data.queue) ? data.queue : [];
    state.runningSendMode = 'queue';
    state.pendingAttachments = [];
    renderPendingAttachments();
    if (data.running) state.runningConvIds.add(convId);
    else state.runningConvIds.delete(convId);

    const convItem = state.conversations.find((c) => c.id === convId);
    if (convItem && !data.running) {
      convItem.unread = false;
      convItem.inboxState = computeConvInboxState(convItem);
    }

    renderConvList();
    renderTopbar();
    renderComposerMeta();
    renderQueuedPrompts();
    renderMessages(true);
    updateSendButton();
  }

  async function deleteConversation(convId) {
    await api(`/api/conversations/${encodeURIComponent(convId)}`, { method: 'DELETE' });
    await refreshConversations();
    if (state.selectedConvId === convId) {
      if (state.conversations.length > 0) {
        await selectConversation(state.conversations[0].id);
      } else {
        await createNewConversation('codex');
      }
    }
  }

  $('btn-new-chat').addEventListener('click', () => {
    closeDrawer();
    openProjectModal('new-chat');
  });

  // ---- Topbar & Composer Meta ----
  function renderTopbar() {
    const host = getSelectedHost();
    const conv = state.activeConv;
    $('topbar-title').textContent = conv ? (conv.title || '新对话') : 'SSH AI Chat';
    $('topbar-subtitle').textContent = host
      ? `${host.name}${conv?.cwd ? ` · ${conv.cwd}` : ''}`
      : '点击左上角添加 SSH 主机';
  }

  const PERMISSION_MODES = [
    {
      id: 'plan',
      pill: '只读',
      name: '只读 / 规划模式',
      desc: '只查看、分析代码与出方案，不修改文件，也不执行破坏性命令。',
      flags: 'Codex: read-only · AGY: --mode plan',
      icon: SVG.eye,
      badgeStyle: 'background:var(--sky-soft);color:var(--sky);border-color:rgba(56,189,248,0.28);'
    },
    {
      id: 'safe',
      pill: '沙箱',
      name: '沙箱编辑模式',
      desc: '允许在当前工作目录内安全编辑文件，限制越权写入与高危命令。',
      flags: 'Codex: workspace-write · AGY: accept-edits + sandbox',
      icon: SVG.shield,
      badgeStyle: 'background:var(--emerald-soft);color:var(--emerald);border-color:rgba(52,211,153,0.28);'
    },
    {
      id: 'full',
      pill: '全自动',
      name: '全自动放行（默认）',
      desc: '跳过权限确认与沙箱限制，全程自动执行（适合可信开发机/沙箱）。',
      flags: 'Codex: bypass-sandbox · AGY: skip-permissions',
      icon: SVG.zap,
      badgeStyle: 'background:var(--amber-soft);color:var(--amber);border-color:rgba(251,191,36,0.28);'
    }
  ];

  function resolvePermissionMode(opts = {}) {
    if (['plan', 'safe', 'full'].includes(opts?.permissionMode)) return opts.permissionMode;
    if (opts?.autoApprove === false) return opts?.agyMode === 'plan' ? 'plan' : 'safe';
    return 'full';
  }

  function renderComposerMeta() {
    const conv = state.activeConv;
    const agent = conv?.agent || 'codex';

    // Update unified Agent + Model chip in Command Dock
    const agentIconEl = $('agent-chip-icon');
    const agentNameEl = $('agent-chip-name');
    const agentModelEl = $('agent-chip-model');
    if (agentIconEl) {
      agentIconEl.innerHTML = agentIconSvg(agent);
      agentIconEl.style.color = agentColorVar(agent);
    }
    if (agentNameEl) {
      agentNameEl.textContent = agentLabelOf(agent);
    }

    const permPill = $('btn-perm-pill');
    if (agent === 'shell') {
      if (agentModelEl) agentModelEl.textContent = '';
      permPill?.classList.add('hidden');
    } else {
      const m = conv?.options?.model || '';
      const eff = conv?.options?.effort || '';
      const hostCatalog = state.hostModels[conv?.hostId || state.selectedHostId];
      const agentCatalog = hostCatalog?.[agent];
      let label = m;
      if (!label) {
        if (agentCatalog?.defaultModel) {
          label = agentCatalog.defaultModel;
        } else {
          label = '默认';
        }
      } else if (agentCatalog?.models) {
        const found = (agentCatalog.models || []).find((x) => x.id === m);
        if (found?.name) label = found.name;
      }
      if (agentModelEl) {
        agentModelEl.textContent = `· ${label}${eff ? ` (${eff})` : ''}`;
      }

      if (permPill) {
        const perm = resolvePermissionMode(conv?.options);
        const cfg = PERMISSION_MODES.find((p) => p.id === perm) || PERMISSION_MODES[2];
        permPill.classList.remove('hidden', 'perm-plan', 'perm-safe', 'perm-full');
        permPill.classList.add(`perm-${perm}`);
        const iconWrap = $('perm-chip-icon');
        const labelWrap = $('perm-chip-label');
        if (iconWrap) iconWrap.innerHTML = cfg.icon;
        if (labelWrap) labelWrap.textContent = cfg.pill;
      }
    }

    const canSync = Boolean(conv?.remoteSessionId && (conv.agent === 'codex' || conv.agent === 'agy'));
    $('btn-sync-conv')?.classList.toggle('hidden', !canSync);
    const input = $('prompt-input');
    const handoff = state.activeHandoff;
    const isRunning = Boolean(conv && state.runningConvIds.has(conv.id));
    if (isRunning) {
      input.placeholder = state.runningSendMode === 'steer'
        ? '输入引导指令，发送后将立即中止当前轮并转向...'
        : '当前执行中，输入内容可加入追问队列...';
    } else if (agent === 'shell') {
      input.placeholder = '输入要在远端执行的 Shell 命令...';
    } else {
      const lbl = agentLabelOf(agent);
      if (handoff?.needed && handoff.mode === 'incremental') {
        input.placeholder = `给 ${lbl} 发指令（将续接原会话并同步中间记录）...`;
      } else if (handoff?.needed) {
        input.placeholder = `给 ${lbl} 发指令（将自动接力前文上下文）...`;
      } else {
        input.placeholder = `给 ${lbl} 发指令，或点 + 上传图片/文件...`;
      }
    }
  }

  async function switchConversationAgent(nextAgent) {
    if (!state.activeConv || state.activeConv.agent === nextAgent) return;
    const { conversation, handoffState } = await api(`/api/conversations/${state.activeConv.id}`, {
      method: 'PATCH',
      body: { agent: nextAgent }
    });
    state.activeConv = conversation;
    state.activeHandoff = handoffState || null;
    renderTopbar();
    renderComposerMeta();
    renderMessages(false);
    refreshConversations();

    const agentLabel = nextAgent === 'shell' ? 'Shell 模式' : agentLabelOf(nextAgent);
    if (handoffState?.needed && handoffState.mode === 'incremental') {
      showToast(`已切回 ${agentLabel}（将续接原会话并同步中间记录）`);
    } else if (handoffState?.needed && handoffState.mode === 'full') {
      showToast(`已切换为 ${agentLabel}（下一条消息将自动接力上下文）`);
    } else if (handoffState?.mode === 'native') {
      showToast(`已切回 ${agentLabel}（继续原有会话）`);
    } else {
      showToast(`已切换为 ${agentLabel}`);
    }
  }

  function renderAgentSegGrid() {
    const grid = $('agent-seg-grid');
    if (!grid) return;
    const conv = state.activeConv;
    const currentAgent = conv?.agent || 'codex';
    const host = state.hosts.find((h) => h.id === (conv?.hostId || state.selectedHostId)) || getSelectedHost();
    const enabled = getHostEnabledAgents(host).slice();
    if (currentAgent && !enabled.includes(currentAgent)) {
      enabled.unshift(currentAgent);
    }

    grid.innerHTML = enabled.map((id) => {
      const def = getAgentDef(id);
      const label = def?.shortName || agentLabelOf(id);
      const active = id === currentAgent;
      return `
        <button type="button" class="agent-seg-item ${active ? 'active' : ''}" data-agent="${escapeHtml(id)}">
          <span style="display:inline-flex;color:${agentColorVar(id)}">${agentIconSvg(id)}</span>
          <span>${escapeHtml(label)}</span>
        </button>
      `;
    }).join('');

    grid.querySelectorAll('.agent-seg-item').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nextAgent = btn.dataset.agent;
        await switchConversationAgent(nextAgent);
        const hostId = state.activeConv?.hostId || state.selectedHostId;
        renderModelPickerBody(state.hostModels[hostId] || null);
        if (nextAgent !== 'shell' && hostId && !state.hostModels[hostId]) {
          try {
            const catalog = await ensureHostModels(hostId, false);
            renderModelPickerBody(catalog);
          } catch {}
        }
      });
    });
  }

  // ---- Chat Attachment Uploads ----
  function renderPendingAttachments() {
    const strip = $('pending-attachments');
    if (state.pendingAttachments.length === 0) {
      strip.classList.add('hidden');
      strip.innerHTML = '';
      return;
    }
    strip.classList.remove('hidden');
    const hostId = state.activeConv?.hostId || state.selectedHostId;

    strip.innerHTML = state.pendingAttachments.map((att, idx) => {
      const thumb = att.isImage && att.path && !att.uploading
        ? `<img src="${buildFileDownloadUrl(hostId, att.path, true)}" alt="" />`
        : `<span style="display:inline-flex;align-items:center;color:var(--text-secondary);">${att.uploading ? SVG.clock : fileIconFor(att.name, false)}</span>`;
      return `
        <div class="pending-chip">
          ${thumb}
          <div class="pending-chip-info">
            <div class="pending-chip-name">${escapeHtml(att.name)}</div>
            <div class="pending-chip-size">${att.uploading ? '上传中...' : formatBytes(att.size)}</div>
          </div>
          <button type="button" class="pending-chip-remove" data-remove-att="${idx}" aria-label="移除">${SVG.close}</button>
        </div>
      `;
    }).join('');

    strip.querySelectorAll('[data-remove-att]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.pendingAttachments.splice(Number(btn.dataset.removeAtt), 1);
        renderPendingAttachments();
      });
    });
  }

  async function handleChatFilesSelected(fileList) {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;
    const host = getSelectedHost();
    if (!host) {
      showToast('请先选择主机');
      return;
    }
    const targetDir = state.activeConv?.cwd || host.defaultCwd || '~';

    for (const f of files) {
      const placeholder = {
        name: f.name || `image_${Date.now()}.png`,
        size: f.size,
        isImage: f.type?.startsWith('image/') || /\.(png|jpe?g|gif|webp|heic)$/i.test(f.name || ''),
        uploading: true,
        path: ''
      };
      state.pendingAttachments.push(placeholder);
      renderPendingAttachments();

      try {
        const uploaded = await uploadRawFile(host.id, targetDir, f, 'chat');
        Object.assign(placeholder, uploaded, { uploading: false });
        renderPendingAttachments();
      } catch (err) {
        const idx = state.pendingAttachments.indexOf(placeholder);
        if (idx !== -1) state.pendingAttachments.splice(idx, 1);
        renderPendingAttachments();
        showToast(`上传失败: ${err.message}`);
      }
    }
  }

  // Attach menu toggle
  $('btn-attach').addEventListener('click', (e) => {
    e.stopPropagation();
    $('attach-menu').classList.toggle('hidden');
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#attach-menu') && !e.target.closest('#btn-attach')) {
      $('attach-menu').classList.add('hidden');
    }
  });

  $('btn-pick-image').addEventListener('click', () => {
    $('attach-menu').classList.add('hidden');
    $('input-image-file').value = '';
    $('input-image-file').click();
  });

  $('btn-pick-file').addEventListener('click', () => {
    $('attach-menu').classList.add('hidden');
    $('input-any-file').value = '';
    $('input-any-file').click();
  });

  $('btn-pick-remote').addEventListener('click', () => {
    $('attach-menu').classList.add('hidden');
    switchTab('files');
  });

  $('input-image-file').addEventListener('change', (e) => handleChatFilesSelected(e.target.files));
  $('input-any-file').addEventListener('change', (e) => handleChatFilesSelected(e.target.files));

  // Support pasting screenshots/files directly into the textarea
  $('prompt-input').addEventListener('paste', (e) => {
    const items = e.clipboardData?.files;
    if (items && items.length > 0) {
      e.preventDefault();
      handleChatFilesSelected(items);
    }
  });

  // ---- Messages Rendering ----
  function buildOutputFilesHtml(files, hostId) {
    if (!Array.isArray(files) || files.length === 0 || !hostId) return '';

    const cards = files.map((f) => {
      const dlUrl = buildFileDownloadUrl(hostId, f.path, false);
      const inlineUrl = buildFileDownloadUrl(hostId, f.path, true);
      const encodedPath = encodeURIComponent(f.path);
      const encodedName = encodeURIComponent(f.name);

      if (f.isImage) {
        return `
          <div class="file-card" style="flex-direction:column;align-items:stretch;">
            <div style="display:flex;align-items:center;gap:10px;">
              <div class="file-card-icon">${SVG.image}</div>
              <div class="file-card-info">
                <div class="file-card-name">${escapeHtml(f.name)}</div>
                <div class="file-card-meta">${formatBytes(f.size)} · ${escapeHtml(f.path)}</div>
              </div>
              <div class="file-card-actions">
                <a class="file-action-link primary" href="${dlUrl}" download="${escapeHtml(f.name)}">${SVG.download}<span>下载</span></a>
              </div>
            </div>
            <img class="output-image-preview" src="${inlineUrl}" data-preview-path="${encodedPath}" data-preview-name="${encodedName}" alt="${escapeHtml(f.name)}" loading="lazy" />
          </div>
        `;
      }

      const previewBtn = isPreviewableInBrowser(f.name)
        ? `<a class="file-action-link secondary" href="${inlineUrl}" target="_blank" rel="noopener">预览</a>`
        : '';

      return `
        <div class="file-card">
          <div class="file-card-icon ${fileIconKind(f.name, false)}">${fileIconFor(f.name, false)}</div>
          <div class="file-card-info">
            <div class="file-card-name">${escapeHtml(f.name)}</div>
            <div class="file-card-meta">${formatBytes(f.size)} · ${escapeHtml(f.path)}</div>
          </div>
          <div class="file-card-actions">
            ${previewBtn}
            <a class="file-action-link primary" href="${dlUrl}" download="${escapeHtml(f.name)}">${SVG.download}<span>下载</span></a>
          </div>
        </div>
      `;
    }).join('');

    return `
      <div class="output-files-box">
        <div class="output-files-title">${SVG.paperclip}<span>生成 / 相关文件</span></div>
        ${cards}
      </div>
    `;
  }

  function buildAssistantInnerHtml(msg, agent, hostId) {
    const parts = [];

    if (msg.thinking) {
      const openAttr = msg.status === 'streaming' && !msg.content ? 'open' : '';
      parts.push(`
        <details class="thinking-box" ${openAttr}>
          <summary>${SVG.chevRight}<span>思考过程</span></summary>
          <div class="thinking-body">${escapeHtml(msg.thinking)}</div>
        </details>
      `);
    }

    if (Array.isArray(msg.tools) && msg.tools.length > 0) {
      for (const t of msg.tools) {
        const bodyParts = [];
        if (t.input) bodyParts.push(`$ ${t.input}`);
        if (t.output) bodyParts.push(t.output);
        const bodyText = bodyParts.join('\n\n') || '(无输出)';
        parts.push(`
          <details class="tool-card">
            <summary>
              <span class="tool-status-dot ${t.status || 'done'}"></span>
              <span class="tool-name">${escapeHtml(t.name || 'Tool')}</span>
              <span class="tool-title">${escapeHtml(t.title || '')}</span>
              ${SVG.chevRight}
            </summary>
            <div class="tool-body">${escapeHtml(bodyText)}</div>
          </details>
        `);
      }
    }

    if (msg.content) {
      if (agent === 'shell') {
        const encoded = encodeURIComponent(msg.content);
        parts.push(`
          <div class="code-block-wrap">
            <div class="code-block-header">
              <span>stdout</span>
              <button type="button" class="copy-code-btn" data-copy="${encoded}">复制</button>
            </div>
            <pre><code>${escapeHtml(msg.content)}</code></pre>
          </div>
        `);
      } else {
        parts.push(`<div class="md-content">${renderMarkdown(msg.content, hostId)}</div>`);
      }
    }

    // Auto-detected generated / referenced files with download buttons
    if (Array.isArray(msg.files) && msg.files.length > 0) {
      parts.push(buildOutputFilesHtml(msg.files, hostId));
    }

    if (msg.status === 'streaming') {
      parts.push(`
        <div class="streaming-indicator">
          <span class="streaming-dots"><span></span><span></span><span></span></span>
          <span>${msg.tools?.some((t) => t.status === 'running') ? '正在远端执行工具...' : '正在思考并输出...'}</span>
        </div>
      `);
    }

    if (msg.status === 'steered') {
      parts.push(`<div class="msg-steered-note">${SVG.cornerRight}<span>本轮已由后续引导指令提前中止并转向</span></div>`);
    }

    if (msg.error) {
      parts.push(`<div class="msg-error-box">${escapeHtml(msg.error)}</div>`);
    }

    const meta = [];
    if (msg.status !== 'streaming') {
      if (msg.exitCode !== null && msg.exitCode !== undefined && agent === 'shell') {
        meta.push(`退出码: ${msg.exitCode}`);
      }
      if (msg.usage) {
        const inTok = msg.usage.input_tokens ?? msg.usage.inputTokens;
        const outTok = msg.usage.output_tokens ?? msg.usage.outputTokens;
        if (inTok || outTok) meta.push(`Tokens: ${inTok || 0} in / ${outTok || 0} out`);
      }
    }
    if (meta.length) {
      parts.push(`<div class="msg-meta-footer">${meta.map((m) => `<span>${escapeHtml(m)}</span>`).join('')}</div>`);
    }

    return parts.join('');
  }

  function buildUserAttachmentsHtml(attachments, hostId) {
    if (!Array.isArray(attachments) || attachments.length === 0 || !hostId) return '';
    const items = attachments.map((att) => {
      const inlineUrl = buildFileDownloadUrl(hostId, att.path, true);
      const dlUrl = buildFileDownloadUrl(hostId, att.path, false);
      if (att.isImage) {
        return `<img class="user-att-img" src="${inlineUrl}" data-preview-path="${encodeURIComponent(att.path)}" data-preview-name="${encodeURIComponent(att.name)}" alt="${escapeHtml(att.name)}" loading="lazy" />`;
      }
      return `<a class="user-att-file" href="${dlUrl}" download="${escapeHtml(att.name)}"><span>${fileIconFor(att.name, false)}</span><span>${escapeHtml(att.name)}</span></a>`;
    }).join('');
    return `<div class="user-attachments">${items}</div>`;
  }

  function renderMessages(scrollToBottom = false) {
    const container = $('messages-container');
    const conv = state.activeConv;
    const host = getSelectedHost();

    if (!conv || conv.messages.length === 0) {
      const hostName = host ? host.name : '未配置主机';
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-brand-mark">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="5 8 10 12 5 16"></polyline>
              <line x1="12" y1="16" x2="18" y2="16"></line>
              <path d="M17.5 4.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" fill="#38bdf8" stroke="none"></path>
            </svg>
          </div>
          <h3>随时随地指挥远端 AI</h3>
          <p>当前主机：<strong>${escapeHtml(hostName)}</strong><br/>支持点左下角 <strong>+</strong> 上传图片或文档，AI 生成的 Word/PDF/图片会自动出现预览与下载卡片，也可在顶部「文件」页随时互传。</p>
          <div class="quick-chips">
            <button class="quick-chip" data-prompt="查看当前目录结构和 git 状态">查看项目状态</button>
            <button class="quick-chip" data-prompt="帮我检查当前服务器磁盘、内存和运行中的服务">检查服务器状态</button>
            <button class="quick-chip" data-prompt="列出当前目录中最近修改的文档文件">查看最新文档</button>
          </div>
        </div>
      `;
      container.querySelectorAll('.quick-chip').forEach((chip) => {
        chip.addEventListener('click', () => {
          $('prompt-input').value = chip.dataset.prompt;
          sendPrompt();
        });
      });
      return;
    }

    container.innerHTML = '';
    const fallbackAgent = conv.agent || 'codex';
    const hostId = conv.hostId;

    for (const msg of conv.messages) {
      const row = document.createElement('div');
      row.className = `msg-row ${msg.role}`;
      row.dataset.msgId = msg.id;

      if (msg.role === 'user') {
        const attHtml = buildUserAttachmentsHtml(msg.attachments, hostId);
        const textHtml = msg.content ? `<div class="msg-bubble-user">${escapeHtml(msg.content)}</div>` : '';
        row.innerHTML = `${attHtml}${textHtml}`;
      } else {
        const msgAgent = msg.agent || fallbackAgent;
        const handoffBadge = buildHandoffBadgeHtml(msg.handoff);
        const steerBadge = msg.steered ? `<span class="steer-badge">${SVG.steer}<span>中途引导</span></span>` : '';
        const modelTag = msg.model ? `<span class="assistant-model-tag">${escapeHtml(msg.model)}</span>` : '';
        row.innerHTML = `
          <div class="msg-assistant-header">
            <span class="assistant-avatar ${msgAgent}">${agentIconSvg(msgAgent)}</span>
            <span>${agentLabelOf(msgAgent)}</span>
            ${modelTag}
            ${steerBadge}
            ${handoffBadge}
          </div>
          <div class="msg-assistant-body">${buildAssistantInnerHtml(msg, msgAgent, hostId)}</div>
        `;
      }
      container.appendChild(row);
    }

    if (scrollToBottom) {
      container.scrollTop = container.scrollHeight;
    }
  }

  function buildHandoffBadgeHtml(handoff) {
    if (!handoff) return '';
    const fromText = Array.isArray(handoff.fromAgents) && handoff.fromAgents.length
      ? handoff.fromAgents.map((a) => agentLabelOf(a)).join(' / ')
      : '前文';
    const prefix = handoff.mode === 'incremental' ? '增量接力自' : '接力自';
    const count = handoff.messageCount ? `（已交接 ${handoff.messageCount} 条记录）` : '';
    return `<span class="handoff-badge" title="${escapeHtml(`${prefix} ${fromText}${count}`)}">${SVG.handoff}<span>${escapeHtml(prefix)} ${escapeHtml(fromText)}</span></span>`;
  }

  function updateAssistantMessageDom(msg) {
    const container = $('messages-container');
    const wasNearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 140;
    const row = container.querySelector(`.msg-row[data-msg-id="${msg.id}"]`);
    const agent = msg.agent || state.activeConv?.agent || 'codex';
    const hostId = state.activeConv?.hostId;

    if (row) {
      const body = row.querySelector('.msg-assistant-body');
      if (body) body.innerHTML = buildAssistantInnerHtml(msg, agent, hostId);
    } else {
      renderMessages(true);
      return;
    }

    if (wasNearBottom) {
      container.scrollTop = container.scrollHeight;
    }
  }

  // Copy code block & image preview delegation inside messages
  $('messages-container').addEventListener('click', async (e) => {
    const previewImg = e.target.closest('[data-preview-path]');
    if (previewImg) {
      const hostId = state.activeConv?.hostId || state.selectedHostId;
      openImagePreview(
        hostId,
        decodeURIComponent(previewImg.dataset.previewPath),
        decodeURIComponent(previewImg.dataset.previewName || 'image')
      );
      return;
    }

    const btn = e.target.closest('.copy-code-btn');
    if (!btn) return;
    const text = decodeURIComponent(btn.dataset.copy || '');
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = '已复制';
      setTimeout(() => { btn.textContent = '复制'; }, 1400);
    } catch {
      showToast('复制失败，请手动选中复制');
    }
  });

  // ---- Queued Follow-Up Prompts UI ----
  function syncDockTrayVisibility() {
    const tray = $('dock-status-tray');
    if (!tray) return;
    const isRunning = Boolean(state.activeConv && state.runningConvIds.has(state.activeConv.id));
    const hasQueue = Boolean(state.activeConv && (state.activeQueue || []).length > 0);
    tray.classList.toggle('hidden', !isRunning && !hasQueue);
    const lbl = $('running-mode-label');
    if (lbl && isRunning) {
      const qLen = (state.activeQueue || []).length;
      if (lbl.textContent !== '正在转向引导...') {
        lbl.textContent = qLen > 0 ? `AI 执行中 · 队列 ${qLen} 条` : 'AI 执行中';
      }
    }
  }

  function renderQueuedPrompts() {
    const wrap = $('queued-prompts');
    if (!wrap) return;
    const conv = state.activeConv;
    const list = state.activeQueue || [];
    if (!conv || list.length === 0) {
      wrap.classList.add('hidden');
      wrap.innerHTML = '';
      syncDockTrayVisibility();
      return;
    }

    const isRunning = state.runningConvIds.has(conv.id);
    wrap.classList.remove('hidden');

    const pausedHeader = !isRunning
      ? `
        <div class="queued-header">
          <span>队列已暂停 · ${list.length} 条待发送</span>
          <div class="queued-header-actions">
            <button type="button" class="queued-action-btn primary" data-q-run="1">继续发送</button>
            <button type="button" class="queued-action-btn" data-q-clear="1">清空</button>
          </div>
        </div>
      `
      : '';

    const itemsHtml = list.map((item, idx) => {
      const attCount = Array.isArray(item.attachments) ? item.attachments.length : 0;
      const preview = (item.prompt || '').replace(/\s+/g, ' ').trim() || (attCount > 0 ? `[发送 ${attCount} 个附件]` : '');
      const attBadge = attCount > 0 ? `<span class="queued-item-att">${SVG.paperclip}${attCount}</span>` : '';
      const steerBtn = isRunning
        ? `<button type="button" class="queued-steer-btn" data-q-steer="${escapeHtml(item.id)}" title="立即发出引导（中止当前轮并优先执行此条）">${SVG.steer}<span>引导</span></button>`
        : `<button type="button" class="queued-steer-btn" data-q-steer="${escapeHtml(item.id)}" title="立即发送此条">${SVG.play}<span>发送</span></button>`;
      return `
        <div class="queued-item" data-q-id="${escapeHtml(item.id)}">
          <span class="queued-item-num">${idx + 1}</span>
          <span class="queued-item-text">${escapeHtml(preview)}</span>
          ${attBadge}
          <div class="queued-item-btns">
            ${steerBtn}
            <button type="button" class="ghost-icon-btn" data-q-edit="${escapeHtml(item.id)}" title="拉回输入框编辑" aria-label="编辑">${SVG.edit}</button>
            <button type="button" class="ghost-icon-btn" data-q-remove="${escapeHtml(item.id)}" title="移出队列" aria-label="移除">${SVG.close}</button>
          </div>
        </div>
      `;
    }).join('');

    wrap.innerHTML = `${pausedHeader}<div class="queued-list">${itemsHtml}</div>`;
    syncDockTrayVisibility();

    wrap.querySelector('[data-q-run]')?.addEventListener('click', () => {
      if (!state.chatWs || state.chatWs.readyState !== 1) {
        connectChatWs(true);
        showToast('连接正在恢复，请稍后再试');
        return;
      }
      state.chatWs.send(JSON.stringify({ type: 'queue.run_next', conversationId: conv.id }));
    });

    wrap.querySelector('[data-q-clear]')?.addEventListener('click', () => {
      state.chatWs?.send(JSON.stringify({ type: 'queue.clear', conversationId: conv.id }));
    });

    wrap.querySelectorAll('[data-q-steer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!state.chatWs || state.chatWs.readyState !== 1) {
          connectChatWs(true);
          showToast('连接正在恢复，请稍后再试');
          return;
        }
        state.chatWs.send(JSON.stringify({
          type: 'queue.steer',
          conversationId: conv.id,
          itemId: btn.dataset.qSteer
        }));
        showToast(isRunning ? '🎯 正在中止当前轮并立即引导转向...' : '正在发送该条消息...');
      });
    });

    wrap.querySelectorAll('[data-q-remove]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.chatWs?.send(JSON.stringify({
          type: 'queue.remove',
          conversationId: conv.id,
          itemId: btn.dataset.qRemove
        }));
      });
    });

    wrap.querySelectorAll('[data-q-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = list.find((x) => x.id === btn.dataset.qEdit);
        if (!item) return;
        const input = $('prompt-input');
        input.value = item.prompt || '';
        autoResizeInput();
        input.focus();
        if (Array.isArray(item.attachments) && item.attachments.length > 0) {
          for (const att of item.attachments) {
            if (!state.pendingAttachments.some((p) => p.path === att.path)) {
              state.pendingAttachments.push({ ...att, uploading: false });
            }
          }
          renderPendingAttachments();
        }
        state.chatWs?.send(JSON.stringify({
          type: 'queue.remove',
          conversationId: conv.id,
          itemId: item.id
        }));
        showToast('已拉回输入框编辑');
      });
    });
  }

  // ---- Composer Send & Stop ----
  document.querySelectorAll('.running-mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.runningMode === 'steer' ? 'steer' : 'queue';
      state.runningSendMode = next;
      updateSendButton();
      renderComposerMeta();
      $('prompt-input')?.focus();
    });
  });

  function updateSendButton() {
    const isRunning = Boolean(state.activeConv && state.runningConvIds.has(state.activeConv.id));
    const isSteerMode = isRunning && state.runningSendMode === 'steer';
    const isQueueMode = isRunning && !isSteerMode;
    const stopBtn = $('btn-stop');
    const sendBtn = $('btn-send');
    const modeBar = $('running-mode-bar');

    stopBtn?.classList.toggle('hidden', !isRunning);
    modeBar?.classList.toggle('hidden', !isRunning);
    syncDockTrayVisibility();
    document.querySelectorAll('.running-mode-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.runningMode === state.runningSendMode);
    });

    sendBtn.classList.toggle('queue-mode', isQueueMode);
    sendBtn.classList.toggle('steer-mode', isSteerMode);
    $('icon-send').classList.toggle('hidden', isRunning);
    $('icon-queue')?.classList.toggle('hidden', !isQueueMode);
    $('icon-steer')?.classList.toggle('hidden', !isSteerMode);
    const label = isSteerMode ? '立即发出引导' : isQueueMode ? '加入追问队列' : '发送';
    sendBtn.title = label;
    sendBtn.setAttribute('aria-label', label);
  }

  function autoResizeInput() {
    const el = $('prompt-input');
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }

  $('prompt-input').addEventListener('input', autoResizeInput);
  $('prompt-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      if (window.innerWidth >= 768) {
        e.preventDefault();
        sendPrompt();
      }
    }
  });

  function abortActiveRun() {
    if (!state.activeConv) return;
    const convId = state.activeConv.id;
    if (!state.runningConvIds.has(convId)) return;
    state.chatWs?.send(JSON.stringify({ type: 'abort', conversationId: convId }));
    showToast('正在停止执行...');
  }

  function sendPrompt() {
    if (!state.activeConv) return;
    const convId = state.activeConv.id;
    const isRunning = state.runningConvIds.has(convId);

    if (state.pendingAttachments.some((a) => a.uploading)) {
      showToast('附件还在上传中，请稍候...');
      return;
    }

    const input = $('prompt-input');
    const text = input.value.trim();
    const attachments = state.pendingAttachments.map(({ path, name, size, isImage }) => ({
      path,
      name,
      size,
      isImage
    }));

    if (!text && attachments.length === 0) {
      if (isRunning) {
        showToast(
          state.runningSendMode === 'steer'
            ? '请输入引导指令后再发送，或点红色按钮直接停止'
            : '输入内容可加入追问队列，或点红色按钮停止'
        );
      }
      return;
    }

    if (!state.chatWs || state.chatWs.readyState !== 1) {
      connectChatWs();
      showToast('连接正在恢复，请稍后再试');
      return;
    }

    input.value = '';
    autoResizeInput();
    state.pendingAttachments = [];
    renderPendingAttachments();

    if (isRunning && state.runningSendMode === 'steer') {
      state.runningSendMode = 'queue';
      updateSendButton();
      renderComposerMeta();
      state.chatWs.send(JSON.stringify({
        type: 'steer',
        conversationId: convId,
        prompt: text,
        attachments
      }));
      showToast('🎯 正在中止当前轮并立即引导转向...');
      return;
    }

    state.chatWs.send(JSON.stringify({
      type: 'send',
      conversationId: convId,
      prompt: text,
      attachments
    }));

    if (isRunning) {
      showToast('已加入追问队列，本轮完成后自动发送');
    }
  }

  $('btn-send').addEventListener('click', sendPrompt);
  $('btn-stop')?.addEventListener('click', abortActiveRun);

  // ---- Mode Switch (Chat <-> Files <-> Terminal) ----
  function switchTab(tab) {
    state.activeTab = tab;
    $('tab-chat').classList.toggle('active', tab === 'chat');
    $('tab-files').classList.toggle('active', tab === 'files');
    $('tab-terminal').classList.toggle('active', tab === 'terminal');

    $('chat-view').classList.toggle('active', tab === 'chat');
    $('files-view').classList.toggle('active', tab === 'files');
    $('terminal-view').classList.toggle('active', tab === 'terminal');

    if (tab === 'chat') {
      markActiveConversationReadIfVisible();
    } else if (tab === 'files') {
      const host = getSelectedHost();
      const target = state.filesDir || state.activeConv?.cwd || host?.defaultCwd || '~';
      loadFilesDir(target);
    } else if (tab === 'terminal') {
      if (!state.termWs || state.termWs.readyState !== 1) {
        reconnectTerminal();
      } else {
        setTimeout(() => fitTerminal(), 50);
      }
    }
  }

  $('tab-chat').addEventListener('click', () => switchTab('chat'));
  $('tab-files').addEventListener('click', () => switchTab('files'));
  $('tab-terminal').addEventListener('click', () => switchTab('terminal'));

  // ---- Remote File Manager ----
  async function loadFilesDir(dirPath) {
    const host = getSelectedHost();
    const listEl = $('files-list');
    if (!host) {
      listEl.innerHTML = `<div style="padding:20px;text-align:center;color:var(--text-muted);">请先添加主机</div>`;
      return;
    }

    listEl.innerHTML = `<div style="padding:20px;text-align:center;color:var(--text-muted);">正在读取远端目录...</div>`;
    try {
      const data = await api(`/api/hosts/${encodeURIComponent(host.id)}/files?path=${encodeURIComponent(dirPath || '~')}`);
      state.filesDir = data.dir;
      state.filesParent = data.parent;
      $('files-current-path').textContent = data.dir;
      $('btn-files-up').disabled = !data.parent;

      if (!data.entries || data.entries.length === 0) {
        listEl.innerHTML = `<div style="padding:28px;text-align:center;color:var(--text-muted);">空目录</div>`;
        return;
      }

      listEl.innerHTML = '';
      for (const item of data.entries) {
        const row = document.createElement('div');
        row.className = `file-row ${item.isDir ? 'dir' : ''}`;

        const timeStr = item.mtime ? new Date(item.mtime).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';

        if (item.isDir) {
          row.innerHTML = `
            <div class="file-card-icon dir">${SVG.folder}</div>
            <div class="file-card-info">
              <div class="file-card-name">${escapeHtml(item.name)}</div>
              <div class="file-card-meta">文件夹 · ${timeStr}</div>
            </div>
            <span style="color:var(--text-tertiary);display:inline-flex;">${SVG.chevRight}</span>
          `;
          row.addEventListener('click', () => loadFilesDir(item.path));
        } else {
          const dlUrl = buildFileDownloadUrl(host.id, item.path, false);
          const inlineUrl = buildFileDownloadUrl(host.id, item.path, true);
          const iconInner = item.isImage
            ? `<img src="${inlineUrl}" alt="" loading="lazy" />`
            : fileIconFor(item.name, false);

          row.innerHTML = `
            <div class="file-card-icon ${fileIconKind(item.name, false)}">${iconInner}</div>
            <div class="file-card-info">
              <div class="file-card-name">${escapeHtml(item.name)}</div>
              <div class="file-card-meta">${formatBytes(item.size)} · ${timeStr}</div>
            </div>
            <div class="file-row-btns">
              <button type="button" class="file-action-link secondary" data-send-ai="1">发给 AI</button>
              <a class="file-action-link primary" href="${dlUrl}" download="${escapeHtml(item.name)}">下载</a>
              <button type="button" class="item-action-btn" data-del-file="1" title="删除" aria-label="删除文件">${SVG.trash}</button>
            </div>
          `;

          if (item.isImage) {
            row.querySelector('.file-card-icon').addEventListener('click', () => {
              openImagePreview(host.id, item.path, item.name);
            });
          } else if (isPreviewableInBrowser(item.name)) {
            row.querySelector('.file-card-info').style.cursor = 'pointer';
            row.querySelector('.file-card-info').addEventListener('click', () => {
              window.open(inlineUrl, '_blank', 'noopener');
            });
          }

          row.querySelector('[data-send-ai]').addEventListener('click', () => {
            state.pendingAttachments.push({
              path: item.path,
              name: item.name,
              size: item.size,
              isImage: item.isImage,
              uploading: false
            });
            renderPendingAttachments();
            switchTab('chat');
            showToast(`已附加 ${item.name} 到输入框`);
          });

          row.querySelector('[data-del-file]').addEventListener('click', async () => {
            if (!confirm(`确定删除远端文件 "${item.name}"？`)) return;
            try {
              await api(`/api/hosts/${encodeURIComponent(host.id)}/files?path=${encodeURIComponent(item.path)}`, {
                method: 'DELETE'
              });
              showToast('已删除');
              loadFilesDir(state.filesDir);
            } catch (err) {
              showToast(err.message);
            }
          });
        }

        listEl.appendChild(row);
      }
    } catch (err) {
      listEl.innerHTML = `
        <div style="padding:20px;display:flex;flex-direction:column;align-items:flex-start;gap:10px;">
          <div style="color:var(--rose);font-size:13px;">读取失败：${escapeHtml(err.message)}</div>
          <div style="color:var(--text-tertiary);font-size:12px;">若在 macOS 上访问桌面/文稿/下载目录受限，请在「系统设置 → 隐私与安全性 → 完全磁盘访问权限」开启远程登录（sshd）。</div>
          <button type="button" id="btn-files-go-home" class="btn-secondary sm">回到主目录 (~)</button>
        </div>
      `;
      $('btn-files-go-home')?.addEventListener('click', () => loadFilesDir('~'));
    }
  }

  $('btn-files-up').addEventListener('click', () => {
    if (state.filesParent) loadFilesDir(state.filesParent);
  });

  $('btn-files-refresh').addEventListener('click', () => {
    loadFilesDir(state.filesDir);
  });

  $('btn-files-set-cwd').addEventListener('click', async () => {
    if (!state.activeConv || !state.filesDir) return;
    const { conversation } = await api(`/api/conversations/${state.activeConv.id}`, {
      method: 'PATCH',
      body: { cwd: state.filesDir }
    });
    state.activeConv = conversation;
    renderTopbar();
    renderComposerMeta();
    refreshConversations();
    showToast(`已将对话目录设为 ${state.filesDir}`);
  });

  $('btn-files-upload').addEventListener('click', () => {
    $('input-dir-upload').value = '';
    $('input-dir-upload').click();
  });

  $('input-dir-upload').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    const host = getSelectedHost();
    if (!host) return;

    showToast(`正在上传 ${files.length} 个文件...`);
    let okCount = 0;
    for (const f of files) {
      try {
        await uploadRawFile(host.id, state.filesDir || '~', f, 'dir');
        okCount++;
      } catch (err) {
        showToast(`${f.name} 上传失败: ${err.message}`);
      }
    }
    if (okCount > 0) {
      showToast(`成功上传 ${okCount} 个文件`);
      loadFilesDir(state.filesDir);
    }
  });

  // ---- Interactive Xterm.js Terminal (Lazy-Loaded for Fast Initial Page Load) ----
  let xtermLoadPromise = null;

  function loadScriptOnce(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error(`加载 ${src} 失败`));
      document.body.appendChild(s);
    });
  }

  function ensureXtermLoaded() {
    if (window.Terminal && window.FitAddon) return Promise.resolve();
    if (xtermLoadPromise) return xtermLoadPromise;

    xtermLoadPromise = (async () => {
      if (!document.querySelector('link[href="/vendor/xterm.css"]')) {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = '/vendor/xterm.css';
        document.head.appendChild(link);
      }
      await loadScriptOnce('/vendor/xterm.js');
      await loadScriptOnce('/vendor/addon-fit.js');
    })().catch((err) => {
      xtermLoadPromise = null;
      throw err;
    });

    return xtermLoadPromise;
  }

  async function initTerminalIfNeeded() {
    if (state.term) return;
    $('term-status-text').textContent = '正在加载终端组件...';
    await ensureXtermLoaded();
    const term = new window.Terminal({
      cursorBlink: true,
      fontSize: state.termFontSize,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      theme: {
        background: '#0d1117',
        foreground: '#e6edf3',
        cursor: '#38bdf8'
      },
      scrollback: 3000
    });
    const fitAddon = new window.FitAddon.FitAddon();
    term.loadAddon(fitAddon);
    term.open($('xterm-container'));
    fitAddon.fit();

    term.onData((data) => {
      if (state.termWs && state.termWs.readyState === 1) {
        state.termWs.send(JSON.stringify({ type: 'input', data }));
      }
    });

    window.addEventListener('resize', () => {
      if (state.activeTab === 'terminal') fitTerminal();
    });

    state.term = term;
    state.fitAddon = fitAddon;
  }

  function fitTerminal() {
    if (!state.fitAddon || !state.term) return;
    try {
      state.fitAddon.fit();
      if (state.termWs && state.termWs.readyState === 1) {
        state.termWs.send(JSON.stringify({
          type: 'resize',
          cols: state.term.cols,
          rows: state.term.rows
        }));
      }
    } catch {}
  }

  async function reconnectTerminal() {
    try {
      await initTerminalIfNeeded();
    } catch (err) {
      $('term-status-text').textContent = err.message || '加载终端组件失败';
      return;
    }
    if (state.termWs) {
      try { state.termWs.close(); } catch {}
      state.termWs = null;
    }

    const host = getSelectedHost();
    if (!host) {
      $('term-status-text').textContent = '请先添加主机';
      return;
    }

    state.term.clear();
    fitTerminal();
    $('term-status-text').textContent = `正在连接 ${host.name}...`;

    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const cwd = state.activeConv?.cwd || host.defaultCwd || '';
    const url = `${proto}//${location.host}/ws/terminal?hostId=${encodeURIComponent(host.id)}&cwd=${encodeURIComponent(cwd)}&cols=${state.term.cols}&rows=${state.term.rows}`;

    const ws = new WebSocket(url);
    state.termWs = ws;

    ws.onmessage = (e) => {
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      if (msg.type === 'output') {
        state.term.write(msg.data);
      } else if (msg.type === 'ready') {
        $('term-status-text').textContent = `已连接 · ${host.name}`;
        fitTerminal();
        state.term.focus();
      } else if (msg.type === 'status') {
        $('term-status-text').textContent = msg.message;
      } else if (msg.type === 'error') {
        $('term-status-text').textContent = `连接失败: ${msg.error}`;
        state.term.writeln(`\r\n\x1b[31m[错误] ${msg.error}\x1b[0m`);
      } else if (msg.type === 'exit') {
        $('term-status-text').textContent = '连接已断开';
      }
    };

    ws.onclose = () => {
      if ($('term-status-text').textContent.startsWith('已连接')) {
        $('term-status-text').textContent = '连接已断开（点右上角重连）';
      }
    };
  }

  $('btn-term-reconnect').addEventListener('click', reconnectTerminal);
  $('btn-term-font-inc').addEventListener('click', () => {
    state.termFontSize = Math.min(24, state.termFontSize + 2);
    localStorage.setItem('ssh_ai_term_font', String(state.termFontSize));
    if (state.term) { state.term.options.fontSize = state.termFontSize; fitTerminal(); }
  });
  $('btn-term-font-dec').addEventListener('click', () => {
    state.termFontSize = Math.max(10, state.termFontSize - 2);
    localStorage.setItem('ssh_ai_term_font', String(state.termFontSize));
    if (state.term) { state.term.options.fontSize = state.termFontSize; fitTerminal(); }
  });

  const KEY_MAP = {
    esc: '\x1b',
    tab: '\t',
    'ctrl-c': '\x03',
    'ctrl-d': '\x04',
    up: '\x1b[A',
    down: '\x1b[B',
    right: '\x1b[C',
    left: '\x1b[D',
    enter: '\r'
  };

  document.querySelectorAll('.key-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const seq = KEY_MAP[btn.dataset.key];
      if (seq && state.termWs && state.termWs.readyState === 1) {
        state.termWs.send(JSON.stringify({ type: 'input', data: seq }));
        state.term?.focus();
      }
    });
  });

  // ---- Modals Helper ----
  document.querySelectorAll('.modal-close').forEach((btn) => {
    btn.addEventListener('click', () => $(btn.dataset.close).classList.add('hidden'));
  });
  document.querySelectorAll('.modal-overlay').forEach((overlay) => {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) overlay.classList.add('hidden');
    });
  });

  // ---- Host Modal ----
  function syncHostFormVisibility() {
    const isLocal = $('host-type').value === 'local';
    $('ssh-fields').classList.toggle('hidden', isLocal);
    const auth = $('host-auth-type').value;
    $('auth-password-row').classList.toggle('hidden', auth !== 'password');
    $('auth-key-rows').classList.toggle('hidden', auth !== 'key');
  }

  $('host-type').addEventListener('change', syncHostFormVisibility);
  $('host-auth-type').addEventListener('change', syncHostFormVisibility);

  let hostModalDetectedAgents = null;
  let hostModalSelectedAgents = new Set(['agy', 'codex', 'shell']);

  function renderHostAgentChecklist() {
    const box = $('host-agents-checklist');
    if (!box) return;
    const detected = hostModalDetectedAgents || {};
    box.innerHTML = state.agentRegistry.map((a) => {
      const info = detected[a.id];
      const checked = hostModalSelectedAgents.has(a.id);
      const installed = a.id === 'shell' ? true : Boolean(info?.installed);
      const statusText = a.id === 'shell'
        ? '内置 Bash'
        : info
          ? (installed ? `✓ ${info.version || '已安装'}` : '未检测到')
          : '点“扫描本主机”探测';
      return `
        <label class="host-agent-card ${checked ? 'checked' : ''}" data-host-agent-card="${escapeHtml(a.id)}">
          <input type="checkbox" value="${escapeHtml(a.id)}" ${checked ? 'checked' : ''} />
          <div class="host-agent-card-main">
            <div class="host-agent-card-top">
              <span style="display:inline-flex;color:${agentColorVar(a.id)}">${agentIconSvg(a.id)}</span>
              <span>${escapeHtml(a.name)}</span>
            </div>
            <div class="host-agent-card-sub ${installed && info ? 'installed' : ''}" title="${escapeHtml(info?.path || statusText)}">${escapeHtml(statusText)}</div>
          </div>
        </label>
      `;
    }).join('');

    box.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const id = cb.value;
        if (cb.checked) {
          hostModalSelectedAgents.add(id);
        } else {
          if (hostModalSelectedAgents.size <= 1) {
            cb.checked = true;
            showToast('至少保留一个可用 Agent');
            return;
          }
          hostModalSelectedAgents.delete(id);
        }
        cb.closest('.host-agent-card')?.classList.toggle('checked', cb.checked);
      });
    });
  }

  function openHostModal(host = null) {
    $('host-modal-title').textContent = host ? '编辑主机' : '添加 SSH 主机';
    $('host-id').value = host?.id || '';
    $('host-type').value = host?.type || 'ssh';
    $('host-name').value = host?.name || '';
    $('host-addr').value = host?.host || '';
    $('host-port').value = host?.port || 2222;
    $('host-user').value = host?.username || '';
    $('host-auth-type').value = host?.authType || 'token';
    $('host-password').value = '';
    $('host-key-path').value = host?.privateKeyPath || '';
    $('host-key-text').value = '';
    $('host-passphrase').value = '';
    $('host-cwd').value = host?.defaultCwd || '~';
    $('ssh-paste-input').value = '';
    $('host-test-result').classList.add('hidden');
    $('btn-delete-host').classList.toggle('hidden', !host || state.hosts.length <= 1);
    $('btn-host-open-agents')?.classList.toggle('hidden', !host);
    hostModalDetectedAgents = host?.detectedAgents ? { ...host.detectedAgents } : null;
    hostModalSelectedAgents = new Set(host ? getHostEnabledAgents(host) : ['agy', 'codex', 'claude', 'shell']);
    renderHostAgentChecklist();
    syncHostFormVisibility();
    $('host-modal').classList.remove('hidden');
  }

  $('btn-add-host').addEventListener('click', () => {
    closeDrawer();
    openHostModal(null);
  });

  async function doParseSshPaste() {
    const raw = $('ssh-paste-input').value.trim();
    if (!raw) return;
    try {
      const { parsed } = await api('/api/hosts/parse-ssh', {
        method: 'POST',
        body: { command: raw }
      });
      $('host-type').value = 'ssh';
      if (!$('host-name').value) $('host-name').value = parsed.name;
      $('host-addr').value = parsed.host;
      $('host-port').value = parsed.port;
      $('host-user').value = parsed.username;
      $('host-auth-type').value = parsed.authType;
      syncHostFormVisibility();
      showToast('已自动识别主机、端口与 Token！');
    } catch (err) {
      showToast(err.message);
    }
  }

  $('btn-parse-ssh').addEventListener('click', doParseSshPaste);
  $('ssh-paste-input').addEventListener('paste', () => {
    setTimeout(doParseSshPaste, 50);
  });

  function collectHostFormData() {
    return {
      id: $('host-id').value || undefined,
      type: $('host-type').value,
      name: $('host-name').value.trim(),
      host: $('host-addr').value.trim(),
      port: Number($('host-port').value) || 22,
      username: $('host-user').value.trim(),
      authType: $('host-auth-type').value,
      password: $('host-password').value,
      privateKeyPath: $('host-key-path').value.trim(),
      privateKey: $('host-key-text').value,
      passphrase: $('host-passphrase').value,
      defaultCwd: $('host-cwd').value.trim() || '~',
      enabledAgents: Array.from(hostModalSelectedAgents),
      detectedAgents: hostModalDetectedAgents || undefined
    };
  }

  async function runHostProbeAndUpdateUI({ autoSelectDetected = false } = {}) {
    const box = $('host-test-result');
    box.className = 'test-result';
    box.textContent = '正在连接主机并扫描已安装的 AI Agent...';
    box.classList.remove('hidden');

    try {
      const { result } = await api('/api/hosts/test-raw', {
        method: 'POST',
        body: collectHostFormData()
      });
      if (result.agents) {
        hostModalDetectedAgents = result.agents;
        if (autoSelectDetected || !$('host-id').value) {
          const foundIds = state.agentRegistry
            .filter((a) => a.id === 'shell' || result.agents[a.id]?.installed)
            .map((a) => a.id);
          if (foundIds.length > 0) {
            hostModalSelectedAgents = new Set(foundIds);
          }
        }
        renderHostAgentChecklist();
      }
      const lines = [
        `✅ 连接成功 (${result.latencyMs}ms) · ${result.uname || 'Linux'}`
      ];
      for (const a of state.agentRegistry) {
        if (!a.isAi) continue;
        const info = result.agents?.[a.id];
        lines.push(
          `${a.name}：${info?.installed ? `✓ 已安装${info.version ? ` (${info.version})` : ''}` : '未检测到'}`
        );
      }
      box.className = 'test-result ok';
      box.textContent = lines.join('\n');
    } catch (err) {
      box.className = 'test-result err';
      box.textContent = `❌ 连接失败：${err.message}`;
    }
  }

  $('btn-test-host').addEventListener('click', () => runHostProbeAndUpdateUI({ autoSelectDetected: false }));
  $('btn-probe-host-agents')?.addEventListener('click', () => runHostProbeAndUpdateUI({ autoSelectDetected: true }));

  $('host-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = collectHostFormData();
    try {
      let saved;
      if (payload.id) {
        const res = await api(`/api/hosts/${payload.id}`, { method: 'PUT', body: payload });
        saved = res.host;
      } else {
        const res = await api('/api/hosts', { method: 'POST', body: payload });
        saved = res.host;
      }
      const listRes = await api('/api/hosts');
      state.hosts = listRes.hosts;
      $('host-modal').classList.add('hidden');
      await selectHost(saved.id);
      showToast('主机已保存');
    } catch (err) {
      showToast(err.message);
    }
  });

  $('btn-delete-host').addEventListener('click', async () => {
    const id = $('host-id').value;
    if (!id || !confirm('确定删除这台主机及其下所有对话？')) return;
    await api(`/api/hosts/${id}`, { method: 'DELETE' });
    const listRes = await api('/api/hosts');
    state.hosts = listRes.hosts;
    $('host-modal').classList.add('hidden');
    if (state.hosts.length > 0) {
      await selectHost(state.hosts[0].id);
    }
    showToast('已删除主机');
  });

  // ---- Model & Effort Picker Modal ----
  async function ensureHostModels(hostId, forceRefresh = false) {
    if (!forceRefresh && state.hostModels[hostId]) {
      return state.hostModels[hostId];
    }
    const { models } = await api(
      `/api/hosts/${encodeURIComponent(hostId)}/models${forceRefresh ? '?refresh=1' : ''}`
    );
    state.hostModels[hostId] = models;
    return models;
  }

  function renderModelPickerBody(catalog) {
    const conv = state.activeConv;
    if (!conv) return;
    const agent = conv.agent || 'codex';
    const currentModel = conv.options?.model || '';
    const currentEffort = conv.options?.effort || '';

    renderAgentSegGrid();

    const isShell = agent === 'shell';
    $('agent-model-panel')?.classList.toggle('hidden', isShell);
    $('agent-shell-panel')?.classList.toggle('hidden', !isShell);
    $('btn-refresh-models')?.classList.toggle('hidden', isShell);
    if (isShell) return;

    $('custom-model-input').value = currentModel;

    const agentDef = getAgentDef(agent);
    const agentCatalog = catalog?.[agent] || {};
    const list = Array.isArray(agentCatalog.models) ? agentCatalog.models : [];
    const defaultModelHint = agentCatalog.defaultModel
      ? agentCatalog.defaultModel
      : `${agentLabelOf(agent)} 默认`;

    // Determine supported reasoning efforts
    let effortChoices = Array.isArray(agentDef?.defaultEfforts) ? agentDef.defaultEfforts : [];
    if (agent === 'codex') {
      effortChoices = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
      const targetId = currentModel || agentCatalog.defaultModel;
      const found = list.find((m) => m.id === targetId);
      if (found && Array.isArray(found.efforts) && found.efforts.length > 0) {
        effortChoices = found.efforts;
      }
    } else if (agent === 'agy') {
      effortChoices = ['low', 'medium', 'high', 'xhigh', 'max'];
    } else if (list.length > 0) {
      const found = list.find((m) => m.id === currentModel);
      if (found && Array.isArray(found.efforts) && found.efforts.length > 0) {
        effortChoices = found.efforts;
      }
    }

    const effortSection = $('effort-section');
    const showEffort = effortChoices.length > 0;
    effortSection?.classList.toggle('hidden', !showEffort);

    if (showEffort) {
      const effortWrap = $('effort-pills');
      const defaultEffortLabel = agent === 'codex' && catalog?.codex?.defaultEffort
        ? `默认 (${catalog.codex.defaultEffort})`
        : '默认';

      effortWrap.innerHTML = [
        `<button type="button" class="effort-pill ${!currentEffort ? 'active' : ''}" data-effort="">${escapeHtml(defaultEffortLabel)}</button>`,
        ...effortChoices.map(
          (ef) => `<button type="button" class="effort-pill ${currentEffort === ef ? 'active' : ''}" data-effort="${escapeHtml(ef)}">${escapeHtml(ef)}</button>`
        )
      ].join('');

      effortWrap.querySelectorAll('.effort-pill').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const nextEffort = btn.dataset.effort;
          const { conversation } = await api(`/api/conversations/${conv.id}`, {
            method: 'PATCH',
            body: { options: { effort: nextEffort } }
          });
          state.activeConv = conversation;
          renderComposerMeta();
          renderModelPickerBody(catalog);
          showToast(nextEffort ? `推理强度已设为 ${nextEffort}` : '已恢复默认推理强度');
        });
      });
    }

    // Render model cards
    const listEl = $('model-list');
    const items = [
      { id: '', name: `默认模型 (${defaultModelHint})`, subtitle: '跟随远端 CLI 默认配置' },
      ...list.map((m) => ({
        id: m.id,
        name: m.name || m.id,
        subtitle: m.id
      }))
    ];

    listEl.innerHTML = items.map((m) => {
      const active = m.id === currentModel;
      return `
        <button type="button" class="model-option ${active ? 'active' : ''}" data-model-id="${escapeHtml(m.id)}">
          <div class="model-option-main">
            <div class="model-option-name">${escapeHtml(m.name)}</div>
            <div class="model-option-id">${escapeHtml(m.subtitle)}</div>
          </div>
          ${active ? `<span class="model-check">${SVG.check}</span>` : ''}
        </button>
      `;
    }).join('');

    listEl.querySelectorAll('.model-option').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nextModel = btn.dataset.modelId;
        const { conversation } = await api(`/api/conversations/${conv.id}`, {
          method: 'PATCH',
          body: { options: { model: nextModel } }
        });
        state.activeConv = conversation;
        renderComposerMeta();
        renderModelPickerBody(catalog);
        $('model-modal').classList.add('hidden');
        showToast(nextModel ? `已切换模型：${nextModel}` : '已恢复默认模型');
      });
    });
  }

  async function openModelPicker(forceRefresh = false) {
    if (!state.activeConv) return;
    const hostId = state.activeConv.hostId || state.selectedHostId;
    if (!hostId) return;

    $('model-modal').classList.remove('hidden');
    if (state.activeConv.agent === 'shell') {
      renderModelPickerBody(state.hostModels[hostId] || null);
      return;
    }

    if (forceRefresh || !state.hostModels[hostId]) {
      renderModelPickerBody(null);
      $('model-list').innerHTML = `<div class="empty-muted">正在从远端主机拉取模型列表...</div>`;
    } else {
      renderModelPickerBody(state.hostModels[hostId]);
    }

    try {
      const catalog = await ensureHostModels(hostId, forceRefresh);
      renderModelPickerBody(catalog);
    } catch (err) {
      $('model-list').innerHTML = `<div style="padding:14px;color:var(--danger);">拉取失败：${escapeHtml(err.message)}</div>`;
    }
  }

  $('btn-model-pill').addEventListener('click', () => openModelPicker(false));
  $('btn-refresh-models').addEventListener('click', () => openModelPicker(true));
  $('btn-manage-host-agents')?.addEventListener('click', () => {
    const host = getSelectedHost();
    if (!host) return;
    $('model-modal').classList.add('hidden');
    openAgentsModal(host.id, false);
  });

  $('btn-host-open-agents')?.addEventListener('click', () => {
    const hostId = $('host-id').value;
    if (!hostId) return;
    $('host-modal').classList.add('hidden');
    openAgentsModal(hostId, false);
  });

  // ---- Agent Manager & Streaming Version Updater Modal ----
  const agentsModalState = {
    hostId: null,
    status: null,
    running: false,
    runningAgentId: null
  };

  function appendAgentLog(text) {
    const box = $('agent-update-log-box');
    const pre = $('agent-update-log-pre');
    if (!box || !pre) return;
    box.classList.remove('hidden');
    pre.textContent += text;
    pre.scrollTop = pre.scrollHeight;
  }

  function setAgentLogHeader(title, stateCls = 'running') {
    const box = $('agent-update-log-box');
    const dot = $('agent-log-dot');
    const titleEl = $('agent-log-title');
    if (!box) return;
    box.classList.remove('hidden');
    if (dot) dot.className = `agent-log-dot ${stateCls}`;
    if (titleEl) titleEl.textContent = title;
  }

  function renderAgentsModal() {
    const status = agentsModalState.status;
    if (!status) return;
    const host = state.hosts.find((h) => h.id === agentsModalState.hostId) || getSelectedHost();
    const enabledSet = new Set(getHostEnabledAgents(host));

    $('agents-host-label').textContent = host ? host.name : '当前主机';

    const installedCnt = status.summary?.installedAiCount || 0;
    const updatableCnt = status.summary?.updatableCount || 0;
    $('agents-hero-title').textContent = updatableCnt > 0
      ? `已安装 ${installedCnt} 个 AI Agent · ${updatableCnt} 个有新版本`
      : `已安装 ${installedCnt} 个 AI Agent · 均为最新`;
    $('agents-hero-sub').textContent = status.uname
      ? `${status.uname} · 自动识别安装方式并流式升级`
      : '自动识别安装方式并支持实时流式升级';

    const updateAllBtn = $('btn-update-all-agents');
    const updateAllLabel = $('btn-update-all-label');
    updateAllBtn.disabled = agentsModalState.running || updatableCnt === 0;
    updateAllLabel.textContent = updatableCnt > 0 ? `一键更新全部 (${updatableCnt})` : '已是最新';

    const listEl = $('agents-manager-list');
    listEl.innerHTML = '';

    for (const a of (status.agents || [])) {
      const card = document.createElement('div');
      card.className = 'agent-mgr-card';
      const isEnabled = enabledSet.has(a.id);
      const isThisRunning = agentsModalState.running && agentsModalState.runningAgentId === a.id;

      const methodLabel = a.installMethod === 'npm'
        ? 'npm'
        : a.installMethod === 'bun'
          ? 'bun'
          : a.installMethod === 'brew'
            ? 'brew'
            : a.installMethod === 'binary'
              ? '独立二进制'
              : a.installMethod === 'system'
                ? '系统内置'
                : '';

      let versionHtml = '';
      if (!a.isAi) {
        versionHtml = `<span class="agent-ver-badge latest">系统内置</span>`;
      } else if (!a.installed) {
        versionHtml = `<span class="agent-ver-badge missing">未安装</span>` +
          (a.latestVersion ? `<span>最新 v${escapeHtml(a.latestVersion)}</span>` : '');
      } else if (a.hasUpdate) {
        versionHtml = `<span>v${escapeHtml(a.currentVersion)} → <strong>v${escapeHtml(a.latestVersion)}</strong></span>` +
          `<span class="agent-ver-badge update">可更新</span>`;
      } else if (a.isUpToDate) {
        versionHtml = `<span>v${escapeHtml(a.currentVersion)}</span>` +
          `<span class="agent-ver-badge latest">✓ 最新</span>`;
      } else if (a.selfUpdateOnly) {
        versionHtml = `<span>v${escapeHtml(a.currentVersion || '已安装')}</span>` +
          `<span class="agent-ver-badge self">自带更新</span>`;
      } else {
        versionHtml = `<span>${escapeHtml(a.currentVersion ? `v${a.currentVersion}` : '已安装')}</span>` +
          (a.checkError ? `<span class="quota-sub">(${escapeHtml(a.checkError)})</span>` : '');
      }

      if (a.busyCount > 0) {
        versionHtml += `<span class="agent-ver-badge busy">对话运行中 (${a.busyCount})</span>`;
      }

      let actionBtnHtml = '';
      if (a.isAi) {
        if (a.installed && a.canUpdate) {
          const btnCls = a.hasUpdate ? 'btn-primary sm' : 'btn-secondary sm';
          const btnText = isThisRunning
            ? '更新中...'
            : a.hasUpdate
              ? '更新'
              : a.selfUpdateOnly
                ? '检查并更新'
                : '重装最新';
          actionBtnHtml = `<button type="button" class="${btnCls}" data-agent-act="update" data-agent-id="${escapeHtml(a.id)}" ${agentsModalState.running ? 'disabled' : ''} title="${escapeHtml(a.updateCommand || '')}">${btnText}</button>`;
        } else if (!a.installed && a.canInstall) {
          const btnText = isThisRunning ? '安装中...' : '一键安装';
          actionBtnHtml = `<button type="button" class="btn-secondary sm" data-agent-act="install" data-agent-id="${escapeHtml(a.id)}" ${agentsModalState.running ? 'disabled' : ''} title="${escapeHtml(a.installCommand || '')}">${btnText}</button>`;
        } else if (!a.installed) {
          actionBtnHtml = `<span class="quota-sub">需手动安装</span>`;
        }
      }

      card.innerHTML = `
        <div class="agent-mgr-top">
          <div class="agent-mgr-ident">
            <span style="display:inline-flex;color:${agentColorVar(a.id)}">${agentIconSvg(a.id)}</span>
            <span class="agent-mgr-name">${escapeHtml(a.name)}</span>
            ${methodLabel ? `<span class="agent-method-pill">${escapeHtml(methodLabel)}</span>` : ''}
          </div>
          <label class="agent-enable-switch" title="控制该 Agent 是否在当前主机的切换栏中显示">
            <input type="checkbox" data-agent-enable="${escapeHtml(a.id)}" ${isEnabled ? 'checked' : ''} />
            <span>接入</span>
          </label>
        </div>
        <div class="agent-mgr-desc">${escapeHtml(a.description || '')}</div>
        <div class="agent-mgr-bottom">
          <div class="agent-ver-wrap">${versionHtml}</div>
          ${actionBtnHtml}
        </div>
      `;

      // Toggle host enabledAgents
      const toggleCb = card.querySelector('[data-agent-enable]');
      if (toggleCb) {
        toggleCb.addEventListener('change', async () => {
          const h = state.hosts.find((x) => x.id === agentsModalState.hostId);
          if (!h) return;
          const next = new Set(getHostEnabledAgents(h));
          if (toggleCb.checked) {
            next.add(a.id);
          } else {
            if (next.size <= 1) {
              toggleCb.checked = true;
              showToast('至少保留一个接入的 Agent');
              return;
            }
            next.delete(a.id);
          }
          try {
            const { host: updated } = await api(`/api/hosts/${encodeURIComponent(h.id)}`, {
              method: 'PUT',
              body: { enabledAgents: Array.from(next) }
            });
            const idx = state.hosts.findIndex((x) => x.id === updated.id);
            if (idx !== -1) state.hosts[idx] = updated;
            renderComposerMeta();
            showToast(toggleCb.checked ? `已为当前主机启用 ${a.name}` : `已隐藏 ${a.name}`);
          } catch (err) {
            toggleCb.checked = !toggleCb.checked;
            showToast(`保存失败：${err.message}`);
          }
        });
      }

      // Update / Install button
      const actBtn = card.querySelector('[data-agent-act]');
      if (actBtn) {
        actBtn.addEventListener('click', () => {
          runSingleAgentAction(agentsModalState.hostId, actBtn.dataset.agentId, actBtn.dataset.agentAct);
        });
      }

      listEl.appendChild(card);
    }
  }

  async function openAgentsModal(hostId = null, forceRefresh = false) {
    const targetHostId = hostId || getSelectedHost()?.id;
    if (!targetHostId) {
      showToast('请先选择主机');
      return;
    }
    agentsModalState.hostId = targetHostId;
    const host = state.hosts.find((h) => h.id === targetHostId);
    $('agents-modal').classList.remove('hidden');
    $('agents-host-label').textContent = host ? host.name : '当前主机';
    if (!agentsModalState.status || forceRefresh) {
      $('agents-hero-title').textContent = '正在扫描主机 Agent 并检查最新版本...';
      $('agents-manager-list').innerHTML = `<div class="empty-muted" style="padding:20px;text-align:center;">正在探测主机版本并查询 npm 最新版本...</div>`;
    }
    try {
      const { status, host: updatedHost } = await api(
        `/api/hosts/${encodeURIComponent(targetHostId)}/agents/status${forceRefresh ? '?refresh=1' : ''}`
      );
      if (updatedHost) {
        const idx = state.hosts.findIndex((h) => h.id === updatedHost.id);
        if (idx !== -1) state.hosts[idx] = updatedHost;
      }
      agentsModalState.status = status;
      renderAgentsModal();
    } catch (err) {
      $('agents-manager-list').innerHTML = `<div style="padding:16px;color:var(--rose);">检查失败：${escapeHtml(err.message)}</div>`;
    }
  }

  async function runSingleAgentAction(hostId, agentId, action = 'update', { force = false, clearLog = true } = {}) {
    if (!hostId || agentsModalState.running) return false;
    const pre = $('agent-update-log-pre');
    if (clearLog && pre) pre.textContent = '';

    agentsModalState.running = true;
    agentsModalState.runningAgentId = agentId;
    renderAgentsModal();

    const label = agentLabelOf(agentId);
    const actName = action === 'install' ? '安装' : '更新';
    setAgentLogHeader(`正在${actName} ${label}...`, 'running');

    try {
      const res = await fetch(`/api/hosts/${encodeURIComponent(hostId)}/agents/action`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId, action, force })
      });

      if (res.status === 409) {
        const data = await res.json().catch(() => ({}));
        agentsModalState.running = false;
        agentsModalState.runningAgentId = null;
        renderAgentsModal();
        if (data.busyCount > 0 && confirm(`${data.error}\n\n确定仍要强制更新吗？`)) {
          return runSingleAgentAction(hostId, agentId, action, { force: true, clearLog });
        }
        setAgentLogHeader(`${label} ${actName}已取消`, 'err');
        appendAgentLog(`${data.error || '操作冲突'}\n`);
        showToast(data.error || '当前有任务运行中');
        return false;
      }

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `请求失败 (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let finalOk = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const parts = buf.split('\n\n');
        buf = parts.pop() || '';
        for (const chunk of parts) {
          const line = chunk.trim();
          if (!line.startsWith('data:')) continue;
          let evt;
          try {
            evt = JSON.parse(line.slice(5).trim());
          } catch {
            continue;
          }
          if (evt.type === 'start') {
            setAgentLogHeader(`$ ${evt.command}`, 'running');
            appendAgentLog(`$ ${evt.command}\n`);
          } else if (evt.type === 'log' && evt.chunk) {
            appendAgentLog(evt.chunk);
          } else if (evt.type === 'done') {
            finalOk = Boolean(evt.ok);
            if (evt.host) {
              const idx = state.hosts.findIndex((h) => h.id === evt.host.id);
              if (idx !== -1) state.hosts[idx] = evt.host;
            }
            if (evt.status) {
              agentsModalState.status = evt.status;
            }
            // Invalidate cached host models so next picker fetches fresh models for newly updated/installed agent
            delete state.hostModels[hostId];
            if (finalOk) {
              const updatedItem = evt.status?.agents?.find((x) => x.id === agentId);
              const verHint = updatedItem?.currentVersion ? ` (v${updatedItem.currentVersion})` : '';
              setAgentLogHeader(`✓ ${label} ${actName}完成${verHint}`, 'ok');
              appendAgentLog(`\n✓ ${label} ${actName}成功${verHint}\n`);
              showToast(`${label} ${actName}成功${verHint}`);
            } else {
              setAgentLogHeader(`✗ ${label} ${actName}失败`, 'err');
              appendAgentLog(`\n✗ ${actName}失败：${evt.error || `退出码 ${evt.exitCode}`}\n`);
              showToast(`${label} ${actName}失败：${evt.error || ''}`);
            }
          }
        }
      }

      return finalOk;
    } catch (err) {
      setAgentLogHeader(`✗ ${label} ${actName}失败`, 'err');
      appendAgentLog(`错误：${err.message}\n`);
      showToast(`${label} ${actName}失败：${err.message}`);
      return false;
    } finally {
      agentsModalState.running = false;
      agentsModalState.runningAgentId = null;
      renderAgentsModal();
      renderComposerMeta();
    }
  }

  $('btn-refresh-agents-status')?.addEventListener('click', () => {
    openAgentsModal(agentsModalState.hostId, true);
  });

  $('btn-clear-agent-log')?.addEventListener('click', () => {
    $('agent-update-log-box')?.classList.add('hidden');
  });

  $('btn-update-all-agents')?.addEventListener('click', async () => {
    const status = agentsModalState.status;
    if (!status || agentsModalState.running) return;
    const targets = (status.agents || []).filter((a) => a.isAi && a.installed && a.hasUpdate);
    if (targets.length === 0) return;

    const pre = $('agent-update-log-pre');
    if (pre) pre.textContent = '';

    let okCount = 0;
    for (const item of targets) {
      if (item.busyCount > 0) {
        appendAgentLog(`⚠ 跳过 ${item.name}（当前有 ${item.busyCount} 个对话运行中）\n\n`);
        continue;
      }
      appendAgentLog(`=== 更新 ${item.name} (v${item.currentVersion} -> v${item.latestVersion}) ===\n`);
      const ok = await runSingleAgentAction(agentsModalState.hostId, item.id, 'update', {
        force: false,
        clearLog: false
      });
      if (ok) okCount++;
      appendAgentLog('\n');
    }
    showToast(`批量更新完成：成功 ${okCount} / ${targets.length}`);
  });
  $('btn-apply-custom-model').addEventListener('click', async () => {
    if (!state.activeConv) return;
    const nextModel = $('custom-model-input').value.trim();
    const { conversation } = await api(`/api/conversations/${state.activeConv.id}`, {
      method: 'PATCH',
      body: { options: { model: nextModel } }
    });
    state.activeConv = conversation;
    renderComposerMeta();
    $('model-modal').classList.add('hidden');
    showToast(nextModel ? `已应用模型：${nextModel}` : '已恢复默认模型');
  });

  // ---- Usage & Quota Dashboard Modal ----
  function formatTokens(n) {
    const num = Number(n) || 0;
    if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
    if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
    return String(num);
  }

  function formatResetEta(epochSec) {
    if (!epochSec) return '';
    const diffMs = epochSec * 1000 - Date.now();
    if (diffMs <= 0) return '即将重置';
    const totalMin = Math.floor(diffMs / 60000);
    const days = Math.floor(totalMin / 1440);
    const hours = Math.floor((totalMin % 1440) / 60);
    const mins = totalMin % 60;
    if (days > 0) return `${days}天${hours}小时后重置`;
    if (hours > 0) return `${hours}小时${mins}分后重置`;
    return `${mins}分钟后重置`;
  }

  function barClass(pct) {
    if (pct >= 85) return 'danger';
    if (pct >= 60) return 'warn';
    return '';
  }

  function renderQuotaRow(title, usedPct, subtitle) {
    const pct = Math.max(0, Math.min(100, Number(usedPct) || 0));
    const remain = Math.max(0, 100 - pct);
    return `
      <div class="quota-row">
        <div class="quota-label-row">
          <span><strong>${escapeHtml(title)}</strong> · 已用 ${pct.toFixed(1)}%（剩 ${remain.toFixed(1)}%）</span>
          <span class="quota-sub">${escapeHtml(subtitle)}</span>
        </div>
        <div class="progress-track">
          <div class="progress-fill ${barClass(pct)}" style="width:${pct}%"></div>
        </div>
      </div>
    `;
  }

  function renderUsageBody(data) {
    const body = $('usage-body');
    const codex = data.remote?.codex;
    const agy = data.remote?.agy;
    const convUsage = data.app?.conversation;
    const hostTotal = data.app?.hostTotal;
    const sections = [];

    // 1. Antigravity CLI Usage Card
    if (agy) {
      const sess = agy.currentSession || agy.latestSession;
      const d24 = agy.last24h || {};
      const all = agy.allTime || {};
      const sessTotalIn = (sess?.inputTokens || 0) + (sess?.cacheReadTokens || 0);
      const sessCacheRate = sessTotalIn > 0
        ? `${(((sess?.cacheReadTokens || 0) / sessTotalIn) * 100).toFixed(0)}%`
        : '0%';

      const modelRows = (agy.byModel || []).map((m) => {
        const tot = (m.inputTokens || 0) + (m.cacheReadTokens || 0) + (m.outputTokens || 0);
        return `
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;padding:4px 0;border-top:1px solid var(--border);">
            <span style="font-family:ui-monospace,Menlo,monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:60%;">${escapeHtml(m.model)}</span>
            <span class="quota-sub">${m.steps} 步 · ${formatTokens(tot)}</span>
          </div>
        `;
      }).join('');

      sections.push(`
        <div class="usage-card">
          <div class="usage-card-header">
            <span class="usage-card-title">Antigravity CLI 用量</span>
            <span class="plan-badge" style="background:rgba(168,85,247,0.18);color:#c084fc;">${agy.totalSessions} 个会话</span>
          </div>
          ${sess ? `
            <div class="quota-sub" style="margin-bottom:8px;">
              ${agy.currentSession ? '当前会话' : '最近会话'}：<strong>${escapeHtml(sess.model || '默认模型')}</strong> · 缓存命中 ${sessCacheRate}
            </div>
            <div class="usage-stats-grid" style="margin-bottom:10px;">
              <div class="stat-tile">
                <div class="stat-tile-label">最近上下文窗口</div>
                <div class="stat-tile-val">${formatTokens(sess.lastContextTokens)}</div>
              </div>
              <div class="stat-tile">
                <div class="stat-tile-label">会话输出 (Output)</div>
                <div class="stat-tile-val">${formatTokens(sess.outputTokens)}</div>
              </div>
              <div class="stat-tile">
                <div class="stat-tile-label">近 24h 消耗</div>
                <div class="stat-tile-val">${formatTokens((d24.inputTokens || 0) + (d24.cacheReadTokens || 0) + (d24.outputTokens || 0))}</div>
              </div>
              <div class="stat-tile">
                <div class="stat-tile-label">历史总计 (${all.steps || 0} 步)</div>
                <div class="stat-tile-val">${formatTokens((all.inputTokens || 0) + (all.cacheReadTokens || 0) + (all.outputTokens || 0))}</div>
              </div>
            </div>
          ` : ''}
          ${modelRows ? `<div style="margin-top:6px;"><div class="quota-sub" style="margin-bottom:4px;">按模型分布</div>${modelRows}</div>` : ''}
          <div style="margin-top:10px;display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:8px;border-top:1px solid var(--border);">
            <span class="quota-sub">实时剩余额度百分比需在交互式 TUI 查看（<code>/usage</code>）</span>
            <button type="button" id="btn-open-agy-quota-term" class="btn-secondary sm" style="flex-shrink:0;">切终端看 /usage</button>
          </div>
        </div>
      `);
    }

    // 2. Codex Account Rate Limits & Context Window
    if (codex) {
      const rl = codex.rateLimits || {};
      const plan = rl.plan_type ? String(rl.plan_type) : 'Codex';
      const updatedStr = codex.updatedAt
        ? new Date(codex.updatedAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
        : '';

      const rows = [];
      if (rl.primary) {
        const hrs = Math.round((rl.primary.window_minutes || 300) / 60);
        rows.push(renderQuotaRow(`${hrs}小时窗口额度`, rl.primary.used_percent, formatResetEta(rl.primary.resets_at)));
      }
      if (rl.secondary) {
        const days = Math.round((rl.secondary.window_minutes || 10080) / 1440);
        rows.push(renderQuotaRow(`${days}天周期额度`, rl.secondary.used_percent, formatResetEta(rl.secondary.resets_at)));
      }

      const sessInfo = (codex.currentSession || codex.latestSession)?.info;
      if (sessInfo && sessInfo.model_context_window && sessInfo.last_token_usage) {
        const usedCtx = sessInfo.last_token_usage.total_tokens || sessInfo.last_token_usage.input_tokens || 0;
        const maxCtx = sessInfo.model_context_window;
        const ctxPct = (usedCtx / maxCtx) * 100;
        const ctxLabel = codex.currentSession ? '当前会话上下文' : '最近 Codex 会话上下文';
        rows.push(
          renderQuotaRow(
            ctxLabel,
            ctxPct,
            `${formatTokens(usedCtx)} / ${formatTokens(maxCtx)}`
          )
        );
      }

      sections.push(`
        <div class="usage-card">
          <div class="usage-card-header">
            <span class="usage-card-title">Codex 账号额度</span>
            <span class="plan-badge">${escapeHtml(plan)}</span>
          </div>
          ${rows.join('') || '<div class="quota-sub">暂无配额明细</div>'}
          ${updatedStr ? `<div class="quota-sub" style="margin-top:8px;">最近同步时间：${escapeHtml(updatedStr)}</div>` : ''}
        </div>
      `);

      // Latest Codex session detailed token breakdown
      if (sessInfo?.total_token_usage) {
        const t = sessInfo.total_token_usage;
        const cacheRate = t.input_tokens > 0
          ? `${((t.cached_input_tokens / t.input_tokens) * 100).toFixed(0)}%`
          : '0%';
        sections.push(`
          <div class="usage-card">
            <div class="usage-card-header">
              <span class="usage-card-title">${codex.currentSession ? '当前 Codex 会话 Token' : '最近 Codex 会话 Token'}</span>
              <span class="quota-sub">缓存命中 ${cacheRate}</span>
            </div>
            <div class="usage-stats-grid">
              <div class="stat-tile">
                <div class="stat-tile-label">总输入 (Input)</div>
                <div class="stat-tile-val">${formatTokens(t.input_tokens)}</div>
              </div>
              <div class="stat-tile">
                <div class="stat-tile-label">缓存命中 (Cached)</div>
                <div class="stat-tile-val">${formatTokens(t.cached_input_tokens)}</div>
              </div>
              <div class="stat-tile">
                <div class="stat-tile-label">总输出 (Output)</div>
                <div class="stat-tile-val">${formatTokens(t.output_tokens)}</div>
              </div>
              <div class="stat-tile">
                <div class="stat-tile-label">推理思考 (Reasoning)</div>
                <div class="stat-tile-val">${formatTokens(t.reasoning_output_tokens)}</div>
              </div>
            </div>
          </div>
        `);
      }
    }

    // 2. Active conversation usage in SSH AI Chat
    if (convUsage) {
      sections.push(`
        <div class="usage-card">
          <div class="usage-card-header">
            <span class="usage-card-title">当前对话统计</span>
            <span class="quota-sub">${escapeHtml(convUsage.agent.toUpperCase())}${convUsage.model ? ` · ${escapeHtml(convUsage.model)}` : ''}</span>
          </div>
          <div class="usage-stats-grid">
            <div class="stat-tile">
              <div class="stat-tile-label">对话轮数</div>
              <div class="stat-tile-val">${convUsage.turns}</div>
            </div>
            <div class="stat-tile">
              <div class="stat-tile-label">累计 Tokens</div>
              <div class="stat-tile-val">${formatTokens(convUsage.totalTokens)}</div>
            </div>
            <div class="stat-tile">
              <div class="stat-tile-label">Input / Cached</div>
              <div class="stat-tile-val">${formatTokens(convUsage.inputTokens)} / ${formatTokens(convUsage.cachedTokens)}</div>
            </div>
            <div class="stat-tile">
              <div class="stat-tile-label">Output</div>
              <div class="stat-tile-val">${formatTokens(convUsage.outputTokens)}</div>
            </div>
          </div>
        </div>
      `);
    }

    // 3. Host total inside this app
    if (hostTotal) {
      sections.push(`
        <div class="usage-card">
          <div class="usage-card-header">
            <span class="usage-card-title">本主机对话累计</span>
            <span class="quota-sub">${hostTotal.conversations} 个对话</span>
          </div>
          <div class="usage-stats-grid">
            <div class="stat-tile">
              <div class="stat-tile-label">总回复次数</div>
              <div class="stat-tile-val">${hostTotal.turns}</div>
            </div>
            <div class="stat-tile">
              <div class="stat-tile-label">累计 Tokens</div>
              <div class="stat-tile-val">${formatTokens(hostTotal.totalTokens)}</div>
            </div>
          </div>
        </div>
      `);
    }

    body.innerHTML = sections.join('') || '<div style="padding:20px;text-align:center;color:var(--text-muted);">暂无用量数据，发送一条消息后再查看</div>';

    const agyTermBtn = $('btn-open-agy-quota-term');
    if (agyTermBtn) {
      agyTermBtn.addEventListener('click', () => {
        $('usage-modal').classList.add('hidden');
        switchTab('terminal');
        showToast('在终端运行 agy 后输入 /usage 即可查看实时配额');
      });
    }
  }

  async function openUsageModal() {
    const host = getSelectedHost();
    if (!host) return;
    $('usage-modal').classList.remove('hidden');
    $('usage-body').innerHTML = `<div style="padding:24px;text-align:center;color:var(--text-muted);">正在拉取远端配额与 Token 用量...</div>`;
    try {
      const convId = state.activeConv?.id || '';
      const data = await api(
        `/api/hosts/${encodeURIComponent(host.id)}/usage${convId ? `?conversationId=${encodeURIComponent(convId)}` : ''}`
      );
      renderUsageBody(data);
    } catch (err) {
      $('usage-body').innerHTML = `<div style="padding:16px;color:var(--danger);">拉取失败：${escapeHtml(err.message)}</div>`;
    }
  }

  $('btn-usage').addEventListener('click', openUsageModal);
  $('btn-refresh-usage').addEventListener('click', openUsageModal);

  // ---- Remote Computer CLI Session Sync ----
  let cachedRemoteSessions = [];
  let syncFilter = 'all';
  let syncQuery = '';

  function renderRemoteSessionList() {
    const listEl = $('sync-session-list');
    const allCount = cachedRemoteSessions.length;
    const codexCount = cachedRemoteSessions.filter((s) => s.agent === 'codex').length;
    const agyCount = cachedRemoteSessions.filter((s) => s.agent === 'agy').length;
    if ($('sync-cnt-all')) $('sync-cnt-all').textContent = String(allCount);
    if ($('sync-cnt-codex')) $('sync-cnt-codex').textContent = String(codexCount);
    if ($('sync-cnt-agy')) $('sync-cnt-agy').textContent = String(agyCount);

    const q = syncQuery.trim().toLowerCase();
    const filtered = cachedRemoteSessions.filter((s) => {
      if (syncFilter !== 'all' && s.agent !== syncFilter) return false;
      if (!q) return true;
      return (
        String(s.title || '').toLowerCase().includes(q) ||
        String(s.cwd || '').toLowerCase().includes(q) ||
        String(s.model || '').toLowerCase().includes(q) ||
        String(s.sourceLabel || '').toLowerCase().includes(q)
      );
    });

    if (filtered.length === 0) {
      listEl.innerHTML = `<div style="padding:24px;text-align:center;color:var(--text-muted);">未检测到匹配的电脑端会话</div>`;
      return;
    }

    listEl.innerHTML = '';
    for (const s of filtered) {
      const card = document.createElement('div');
      card.className = 'sync-card';
      const timeStr = s.updatedAt
        ? new Date(s.updatedAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
        : '';
      const badgeCls = s.agent === 'agy' ? 'agy' : 'codex';
      const badgeLabel = s.sourceLabel || (s.agent === 'agy' ? 'AGY' : 'Codex');
      const actionText = s.importedConvId ? '更新同步' : (s.resumableNative === false ? '导入接力' : '同步继续');
      const shortCwd = s.cwd && s.cwd !== '~' ? s.cwd.split('/').filter(Boolean).slice(-1)[0] : '';

      card.innerHTML = `
        <div class="sync-card-main">
          <div class="sync-card-title">${escapeHtml(s.title)}</div>
          <div class="sync-card-meta">
            <span class="agent-badge ${badgeCls}">${escapeHtml(badgeLabel)}</span>
            ${timeStr ? `<span>${timeStr}</span>` : ''}
            ${s.messageCount ? `<span>${s.messageCount} 条/步</span>` : ''}
            ${shortCwd ? `<span>${escapeHtml(shortCwd)}</span>` : ''}
            ${s.model ? `<span>${escapeHtml(s.model)}</span>` : ''}
          </div>
        </div>
        <button type="button" class="btn-primary sm" style="flex-shrink:0;">${actionText}</button>
      `;

      card.addEventListener('click', async () => {
        const host = getSelectedHost();
        if (!host) return;
        const btn = card.querySelector('button');
        btn.disabled = true;
        btn.textContent = '同步中...';
        try {
          const { conversation, host: updatedHost } = await api(
            `/api/hosts/${encodeURIComponent(host.id)}/remote-sessions/import`,
            {
              method: 'POST',
              body: { agent: s.agent, sessionId: s.sessionId, storageRoot: s.storageRoot || '', cwd: s.cwd || '' }
            }
          );
          if (updatedHost) {
            const idx = state.hosts.findIndex((h) => h.id === updatedHost.id);
            if (idx !== -1) state.hosts[idx] = updatedHost;
          }
          $('sync-modal').classList.add('hidden');
          closeDrawer();
          await refreshConversations();
          await selectConversation(conversation.id);
          switchTab('chat');
          showToast(
            s.resumableNative === false
              ? `已导入桌面版会话（${conversation.messages.length} 条），下条消息将自动接力上下文`
              : `已同步会话（共 ${conversation.messages.length} 条记录），可直接继续对话`
          );
        } catch (err) {
          btn.disabled = false;
          btn.textContent = actionText;
          showToast(`同步失败：${err.message}`);
        }
      });

      listEl.appendChild(card);
    }
  }

  $('sync-search-input')?.addEventListener('input', (e) => {
    syncQuery = e.target.value || '';
    renderRemoteSessionList();
  });

  async function openSyncModal() {
    const host = getSelectedHost();
    if (!host) {
      showToast('请先选择主机');
      return;
    }
    $('sync-modal').classList.remove('hidden');
    $('sync-session-list').innerHTML = `<div style="padding:24px;text-align:center;color:var(--text-muted);">正在扫描主机上的 Codex / Antigravity 会话...</div>`;
    try {
      const { sessions } = await api(`/api/hosts/${encodeURIComponent(host.id)}/remote-sessions`);
      cachedRemoteSessions = sessions || [];
      renderRemoteSessionList();
    } catch (err) {
      $('sync-session-list').innerHTML = `<div style="padding:16px;color:var(--danger);">扫描失败：${escapeHtml(err.message)}</div>`;
    }
  }

  $('btn-open-sync').addEventListener('click', () => {
    closeDrawer();
    openSyncModal();
  });
  $('btn-refresh-sync').addEventListener('click', openSyncModal);

  document.querySelectorAll('[data-sync-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncFilter = btn.dataset.syncFilter;
      document.querySelectorAll('[data-sync-filter]').forEach((b) => {
        b.classList.toggle('active', b.dataset.syncFilter === syncFilter);
      });
      renderRemoteSessionList();
    });
  });

  // One-tap sync active conversation to pull latest computer messages
  $('btn-sync-conv').addEventListener('click', async () => {
    if (!state.activeConv || !state.activeConv.remoteSessionId) return;
    showToast('正在同步该会话最新消息...');
    try {
      const { conversation } = await api(`/api/conversations/${encodeURIComponent(state.activeConv.id)}/sync`, {
        method: 'POST'
      });
      state.activeConv = conversation;
      renderTopbar();
      renderComposerMeta();
      renderMessages(true);
      refreshConversations();
      showToast(`同步完成（共 ${conversation.messages.length} 条消息）`);
    } catch (err) {
      showToast(`同步失败：${err.message}`);
    }
  });

  // ---- Cross-Agent Skills Sync & Management Modal ----
  const skillsState = {
    data: null,
    filter: 'custom', // 'custom' | 'unsynced' | 'system'
    targets: (() => {
      try {
        const saved = JSON.parse(localStorage.getItem('ssh_ai_skill_targets') || 'null');
        if (Array.isArray(saved) && saved.length > 0) return saved;
      } catch {}
      return null; // initialized from host installed agents on first scan
    })(),
    includePlugins: localStorage.getItem('ssh_ai_skill_include_plugins') !== '0',
    busy: false
  };

  const SKILL_AGENT_SHORT = { agy: 'AGY', codex: 'Codex', claude: 'Claude', opencode: 'OpenCode', gemini: 'Gemini' };

  function getActiveSkillTargets() {
    if (Array.isArray(skillsState.targets) && skillsState.targets.length > 0) {
      return skillsState.targets;
    }
    const agents = skillsState.data?.agents || [];
    const installed = agents.filter((a) => a.installed).map((a) => a.id);
    return installed.length > 0 ? installed : ['agy', 'codex', 'claude'];
  }

  function isSkillUnsyncedForTargets(skill, targets) {
    return targets.some((aid) => !skill.presence?.[aid]?.linked);
  }

  function renderSkillsModal() {
    const data = skillsState.data;
    if (!data) return;

    const host = getSelectedHost();
    $('skills-host-label').textContent = host ? host.name : '当前主机';
    $('skills-hub-path').textContent = data.hubDir || '~/.agents/skills';

    const includePluginsEl = $('skills-include-plugins');
    if (includePluginsEl) includePluginsEl.checked = skillsState.includePlugins;

    const targets = getActiveSkillTargets();
    const targetsEl = $('skills-target-chips');
    targetsEl.innerHTML = (data.agents || []).map((a) => {
      const selected = targets.includes(a.id);
      const title = a.installed
        ? `${a.label}（已检测安装）· ${a.dir}`
        : `${a.label}（未检测到 CLI，仍可预建软链）· ${a.dir}`;
      return `
        <button type="button" class="skill-target-chip ${selected ? 'selected' : ''}" data-skill-target="${a.id}" title="${escapeHtml(title)}">
          <span class="skill-target-dot ${a.installed ? 'installed' : ''}"></span>
          <span>${escapeHtml(a.label)}</span>
        </button>
      `;
    }).join('');

    targetsEl.querySelectorAll('[data-skill-target]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.skillTarget;
        const curr = new Set(getActiveSkillTargets());
        if (curr.has(id)) {
          if (curr.size === 1) {
            showToast('至少保留一个同步目标 Agent');
            return;
          }
          curr.delete(id);
        } else {
          curr.add(id);
        }
        skillsState.targets = Array.from(curr);
        localStorage.setItem('ssh_ai_skill_targets', JSON.stringify(skillsState.targets));
        renderSkillsModal();
      });
    });

    const customSkills = data.skills || [];
    const systemSkills = data.systemSkills || [];
    const syncPool = customSkills.filter((s) => skillsState.includePlugins || s.sourceKind !== 'plugin');
    const unsyncedPool = syncPool.filter((s) => isSkillUnsyncedForTargets(s, targets));

    $('skills-count-custom').textContent = String(customSkills.length);
    $('skills-count-unsynced').textContent = String(unsyncedPool.length);
    $('skills-count-system').textContent = String(systemSkills.length);

    const syncAllBtn = $('btn-sync-all-skills');
    const syncAllLabel = $('btn-sync-all-label');
    syncAllBtn.disabled = skillsState.busy || syncPool.length === 0;
    if (unsyncedPool.length > 0) {
      syncAllLabel.textContent = `一键同步 (${unsyncedPool.length})`;
    } else if (syncPool.length > 0) {
      syncAllLabel.textContent = '已全部同步';
    } else {
      syncAllLabel.textContent = '一键全部同步';
    }

    document.querySelectorAll('[data-skills-filter]').forEach((b) => {
      b.classList.toggle('active', b.dataset.skillsFilter === skillsState.filter);
    });

    const listEl = $('skills-list');
    let items = [];
    if (skillsState.filter === 'system') {
      items = systemSkills;
    } else if (skillsState.filter === 'unsynced') {
      items = unsyncedPool;
    } else {
      items = customSkills;
    }

    if (items.length === 0) {
      const emptyMsg = skillsState.filter === 'unsynced'
        ? '所选目标 Agent 的 Skill 已全部同步完成'
        : skillsState.filter === 'system'
          ? '未检测到系统内置 Skills'
          : '暂未发现自定义 Skill，可在下方输入 GitHub 仓库一键安装';
      listEl.innerHTML = `<div class="empty-muted" style="padding:20px 12px;text-align:center;">${emptyMsg}</div>`;
      return;
    }

    listEl.innerHTML = '';
    for (const s of items) {
      const card = document.createElement('div');
      card.className = 'skill-card';

      const sourceBadgeCls = s.sourceKind === 'hub'
        ? 'hub'
        : s.sourceKind === 'workspace'
          ? 'workspace'
          : s.sourceKind === 'plugin'
            ? 'plugin'
            : s.isSystem
              ? 'system'
              : '';

      const canDelete = !s.isSystem && s.sourceKind !== 'plugin' && s.sourceKind !== 'workspace';
      const missingTargets = !s.isSystem ? targets.filter((aid) => !s.presence?.[aid]?.linked) : [];

      const agentPillsHtml = (data.agents || []).map((a) => {
        const p = s.presence?.[a.id] || {};
        const linked = Boolean(p.linked);
        const broken = Boolean(p.broken);
        const isReadOnlyPill = s.isSystem || (p.mode === 'plugin' && a.id === 'agy');
        const modeTag = p.mode === 'plugin'
          ? '插件'
          : p.mode === 'system'
            ? '内置'
            : p.mode === 'dir'
              ? '实体'
              : broken
                ? '断链'
                : '';
        const pillTitle = s.isSystem
          ? `${a.label} 系统内置 Skill（只读）`
          : p.mode === 'plugin'
            ? '由 Antigravity 插件自动加载'
            : linked
              ? `点击取消 ${a.label} 的软链接`
              : `点击软链接同步到 ${a.label}`;
        return `
          <button
            type="button"
            class="skill-agent-pill ${linked ? `linked ${a.id}` : ''} ${broken ? 'broken' : ''}"
            data-toggle-skill="${escapeHtml(s.name)}"
            data-toggle-agent="${a.id}"
            data-toggle-next="${linked ? '0' : '1'}"
            title="${escapeHtml(pillTitle)}"
            ${isReadOnlyPill ? 'disabled' : ''}
          >
            <span>${linked ? '✓' : broken ? '!' : '+'}</span>
            <span>${SKILL_AGENT_SHORT[a.id] || a.label}</span>
            ${modeTag ? `<span class="skill-pill-tag">${modeTag}</span>` : ''}
          </button>
        `;
      }).join('');

      card.innerHTML = `
        <div class="skill-card-head">
          <div class="skill-card-title-wrap">
            <span class="skill-card-name">${escapeHtml(s.name)}</span>
            <span class="skill-source-badge ${sourceBadgeCls}">${escapeHtml(s.sourceLabel || '自定义')}</span>
          </div>
          <div class="skill-card-actions">
            <button type="button" class="ghost-icon-btn" data-view-skill="${escapeHtml(s.name)}" title="查看 SKILL.md">
              ${SVG.eye}
            </button>
            ${canDelete ? `<button type="button" class="ghost-icon-btn" data-delete-skill="${escapeHtml(s.name)}" title="删除该 Skill">${SVG.trash}</button>` : ''}
          </div>
        </div>
        ${s.description ? `<div class="skill-card-desc">${escapeHtml(s.description)}</div>` : ''}
        <div class="skill-sync-row">
          <div class="skill-agent-pills">${agentPillsHtml}</div>
          ${!s.isSystem ? (
            missingTargets.length > 0
              ? `<button type="button" class="skill-sync-one-btn" data-sync-one="${escapeHtml(s.name)}">同步</button>`
              : `<span class="skill-synced-label">✓ 已同步</span>`
          ) : `<span class="quota-sub">只读</span>`}
        </div>
      `;

      // Per-agent toggle
      card.querySelectorAll('[data-toggle-skill]').forEach((btn) => {
        if (btn.disabled) return;
        btn.addEventListener('click', async () => {
          const host = getSelectedHost();
          if (!host || skillsState.busy) return;
          const skillName = btn.dataset.toggleSkill;
          const agent = btn.dataset.toggleAgent;
          const enabled = btn.dataset.toggleNext === '1';
          skillsState.busy = true;
          btn.disabled = true;
          try {
            const nextData = await api(`/api/hosts/${encodeURIComponent(host.id)}/skills/toggle`, {
              method: 'POST',
              body: { skillName, agent, enabled }
            });
            skillsState.data = nextData;
            showToast(enabled ? `已将 ${skillName} 同步到 ${SKILL_AGENT_SHORT[agent] || agent}` : `已取消 ${SKILL_AGENT_SHORT[agent] || agent} 的 ${skillName}`);
          } catch (err) {
            showToast(`操作失败：${err.message}`);
          } finally {
            skillsState.busy = false;
            renderSkillsModal();
          }
        });
      });

      // Sync single skill to selected targets
      const syncOneBtn = card.querySelector('[data-sync-one]');
      if (syncOneBtn) {
        syncOneBtn.addEventListener('click', async () => {
          const host = getSelectedHost();
          if (!host || skillsState.busy) return;
          const skillName = syncOneBtn.dataset.syncOne;
          skillsState.busy = true;
          syncOneBtn.disabled = true;
          syncOneBtn.textContent = '同步中...';
          try {
            const nextData = await api(`/api/hosts/${encodeURIComponent(host.id)}/skills/sync`, {
              method: 'POST',
              body: { skillName, targets: getActiveSkillTargets(), includePlugins: true }
            });
            skillsState.data = nextData;
            const c = nextData.changes || {};
            showToast(`${skillName} 已同步（新增 ${c.linked || 0} 条软链接）`);
          } catch (err) {
            showToast(`同步失败：${err.message}`);
          } finally {
            skillsState.busy = false;
            renderSkillsModal();
          }
        });
      }

      // View SKILL.md detail
      const viewBtn = card.querySelector('[data-view-skill]');
      if (viewBtn) {
        viewBtn.addEventListener('click', () => openSkillDetailModal(viewBtn.dataset.viewSkill));
      }

      // Delete custom skill
      const delBtn = card.querySelector('[data-delete-skill]');
      if (delBtn) {
        delBtn.addEventListener('click', async () => {
          const host = getSelectedHost();
          if (!host || skillsState.busy) return;
          const skillName = delBtn.dataset.deleteSkill;
          if (!confirm(`确定删除 Skill「${skillName}」及其在各 Agent 的软链接？`)) return;
          skillsState.busy = true;
          try {
            const nextData = await api(
              `/api/hosts/${encodeURIComponent(host.id)}/skills/${encodeURIComponent(skillName)}`,
              { method: 'DELETE' }
            );
            skillsState.data = nextData;
            showToast(`已删除 Skill：${skillName}`);
          } catch (err) {
            showToast(`删除失败：${err.message}`);
          } finally {
            skillsState.busy = false;
            renderSkillsModal();
          }
        });
      }

      listEl.appendChild(card);
    }
  }

  async function openSkillDetailModal(skillName) {
    const host = getSelectedHost();
    if (!host) return;
    $('skill-detail-title').textContent = skillName;
    $('skill-detail-path').textContent = '正在读取 SKILL.md...';
    $('skill-detail-files').innerHTML = '';
    $('skill-detail-content').textContent = '加载中...';
    $('skill-detail-modal').classList.remove('hidden');
    try {
      const info = await api(
        `/api/hosts/${encodeURIComponent(host.id)}/skills/content?name=${encodeURIComponent(skillName)}`
      );
      $('skill-detail-title').textContent = info.title || info.name || skillName;
      $('skill-detail-path').textContent = info.path || '';
      $('skill-detail-files').innerHTML = (info.files || [])
        .map((f) => `<span class="skill-file-chip">${escapeHtml(f)}</span>`)
        .join('');
      $('skill-detail-content').textContent = info.content || '(SKILL.md 为空)';
    } catch (err) {
      $('skill-detail-content').textContent = `读取失败：${err.message}`;
    }
  }

  async function openSkillsModal() {
    const host = getSelectedHost();
    if (!host) {
      showToast('请先选择主机');
      return;
    }
    $('skills-modal').classList.remove('hidden');
    $('skills-host-label').textContent = host.name;
    $('skills-list').innerHTML = `<div class="empty-muted" style="padding:24px;text-align:center;">正在扫描主机上的 Antigravity / Codex / Claude Skills...</div>`;
    const statusEl = $('skill-install-status');
    if (statusEl) statusEl.classList.add('hidden');
    try {
      const data = await api(`/api/hosts/${encodeURIComponent(host.id)}/skills`);
      skillsState.data = data;
      renderSkillsModal();
    } catch (err) {
      $('skills-list').innerHTML = `<div style="padding:16px;color:var(--rose);">扫描失败：${escapeHtml(err.message)}</div>`;
    }
  }

  $('btn-open-skills')?.addEventListener('click', () => {
    closeDrawer();
    openSkillsModal();
  });
  $('btn-host-skills')?.addEventListener('click', () => {
    closeDrawer();
    openSkillsModal();
  });
  $('btn-refresh-skills')?.addEventListener('click', openSkillsModal);

  $('skills-include-plugins')?.addEventListener('change', (e) => {
    skillsState.includePlugins = Boolean(e.target.checked);
    localStorage.setItem('ssh_ai_skill_include_plugins', skillsState.includePlugins ? '1' : '0');
    renderSkillsModal();
  });

  document.querySelectorAll('[data-skills-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      skillsState.filter = btn.dataset.skillsFilter;
      renderSkillsModal();
    });
  });

  $('btn-sync-all-skills')?.addEventListener('click', async () => {
    const host = getSelectedHost();
    if (!host || skillsState.busy) return;
    skillsState.busy = true;
    const btn = $('btn-sync-all-skills');
    const lbl = $('btn-sync-all-label');
    btn.disabled = true;
    lbl.textContent = '同步中...';
    try {
      const nextData = await api(`/api/hosts/${encodeURIComponent(host.id)}/skills/sync`, {
        method: 'POST',
        body: {
          targets: getActiveSkillTargets(),
          includePlugins: skillsState.includePlugins
        }
      });
      skillsState.data = nextData;
      const c = nextData.changes || {};
      const parts = [];
      if (c.promoted) parts.push(`迁移 ${c.promoted} 个至公共库`);
      if (c.linked) parts.push(`新增 ${c.linked} 条软链接`);
      if (c.skipped) parts.push(`跳过 ${c.skipped} 项`);
      showToast(parts.length ? `同步完成：${parts.join('，')}` : '所有所选目标 Agent 均已是最新同步状态');
    } catch (err) {
      showToast(`同步失败：${err.message}`);
    } finally {
      skillsState.busy = false;
      renderSkillsModal();
    }
  });

  async function handleInstallSkill() {
    const host = getSelectedHost();
    if (!host || skillsState.busy) return;
    const input = $('skill-install-source');
    const statusEl = $('skill-install-status');
    const btn = $('btn-install-skill');
    const source = (input.value || '').trim();
    if (!source) {
      showToast('请输入 GitHub 仓库（如 owner/repo）');
      return;
    }
    skillsState.busy = true;
    btn.disabled = true;
    btn.textContent = '安装中...';
    statusEl.className = 'skills-install-status';
    statusEl.textContent = '正在通过 git 克隆并扫描 SKILL.md...';
    statusEl.classList.remove('hidden');
    try {
      const nextData = await api(`/api/hosts/${encodeURIComponent(host.id)}/skills/install`, {
        method: 'POST',
        body: {
          source,
          targets: getActiveSkillTargets()
        }
      });
      skillsState.data = nextData;
      const ir = nextData.installResult || {};
      const installed = ir.installed || [];
      const skipped = ir.skipped || [];
      input.value = '';
      if (installed.length > 0) {
        statusEl.className = 'skills-install-status ok';
        statusEl.textContent = `已安装并同步：${installed.join(', ')}${skipped.length ? `（已存在跳过：${skipped.join(', ')}）` : ''}`;
        showToast(`已安装 ${installed.length} 个 Skill 并同步`);
      } else if (skipped.length > 0) {
        statusEl.className = 'skills-install-status ok';
        statusEl.textContent = `本地已存在（已补齐软链接）：${skipped.join(', ')}`;
        showToast('Skill 已存在，已补齐目标软链接');
      }
    } catch (err) {
      statusEl.className = 'skills-install-status err';
      statusEl.textContent = `安装失败：${err.message}`;
      showToast(`安装失败：${err.message}`);
    } finally {
      skillsState.busy = false;
      btn.disabled = false;
      btn.textContent = '安装';
      renderSkillsModal();
    }
  }

  $('btn-install-skill')?.addEventListener('click', handleInstallSkill);
  $('skill-install-source')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleInstallSkill();
    }
  });

  // ---- Permission Mode Picker Modal ----
  function renderPermPicker() {
    const conv = state.activeConv;
    if (!conv) return;
    const current = resolvePermissionMode(conv.options);
    const listEl = $('perm-options-list');
    listEl.innerHTML = PERMISSION_MODES.map((m) => {
      const active = m.id === current;
      return `
        <button type="button" class="model-option ${active ? 'active' : ''}" data-perm-mode="${m.id}">
          <span class="assistant-avatar" style="${m.badgeStyle}">${m.icon}</span>
          <div class="model-option-main">
            <div class="model-option-name">${escapeHtml(m.name)}</div>
            <div class="perm-option-desc">${escapeHtml(m.desc)}</div>
            <div class="perm-option-flags">${escapeHtml(m.flags)}</div>
          </div>
          ${active ? `<span class="model-check">${SVG.check}</span>` : ''}
        </button>
      `;
    }).join('');

    listEl.querySelectorAll('[data-perm-mode]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nextMode = btn.dataset.permMode;
        const { conversation, handoffState } = await api(`/api/conversations/${conv.id}`, {
          method: 'PATCH',
          body: { options: { permissionMode: nextMode } }
        });
        state.activeConv = conversation;
        if (handoffState) state.activeHandoff = handoffState;
        renderComposerMeta();
        $('perm-modal').classList.add('hidden');
        const cfg = PERMISSION_MODES.find((p) => p.id === nextMode);
        showToast(`权限模式已切换为：${cfg?.pill || nextMode}`);
      });
    });
  }

  $('btn-perm-pill')?.addEventListener('click', () => {
    if (!state.activeConv) return;
    renderPermPicker();
    $('perm-modal').classList.remove('hidden');
  });

  // ---- Chat Settings Modal ----
  function openChatSettings() {
    if (!state.activeConv) return;
    const c = state.activeConv;
    const host = state.hosts.find((h) => h.id === c.hostId) || getSelectedHost();
    const enabled = getHostEnabledAgents(host).slice();
    if (c.agent && !enabled.includes(c.agent)) enabled.unshift(c.agent);
    $('cs-agent').innerHTML = enabled.map((id) => {
      const def = getAgentDef(id);
      const label = def ? `${def.name}${def.isAi ? ` (${def.binary})` : '（Bash 命令）'}` : id;
      return `<option value="${escapeHtml(id)}">${escapeHtml(label)}</option>`;
    }).join('');
    $('cs-title').value = c.title || '';
    $('cs-agent').value = c.agent || 'codex';
    $('cs-cwd').value = c.cwd || '~';
    $('cs-model').value = c.options?.model || '';
    $('cs-perm-mode').value = resolvePermissionMode(c.options);
    $('cs-session-id').textContent = c.remoteSessionId || '尚未建立';
    $('chat-settings-modal').classList.remove('hidden');
  }

  $('btn-chat-opts').addEventListener('click', openChatSettings);
  $('btn-open-chat-settings').addEventListener('click', openChatSettings);

  $('cs-agent').addEventListener('change', () => {
    const c = state.activeConv;
    if (!c) return;
    const nextAgent = $('cs-agent').value;
    const savedModel = nextAgent === c.agent
      ? (c.options?.model || '')
      : (c.agentOptions?.[nextAgent]?.model || '');
    const savedSid = nextAgent === c.agent
      ? (c.remoteSessionId || '')
      : (c.agentSessions?.[nextAgent]?.sessionId || '');
    $('cs-model').value = savedModel;
    $('cs-session-id').textContent = savedSid || (c.messages?.length ? '尚未建立（发送将自动接力上下文）' : '尚未建立');
  });

  $('btn-reset-session').addEventListener('click', async () => {
    if (!state.activeConv) return;
    const { conversation, handoffState } = await api(`/api/conversations/${state.activeConv.id}`, {
      method: 'PATCH',
      body: { remoteSessionId: null, resetContext: true }
    });
    state.activeConv = conversation;
    state.activeHandoff = handoffState || null;
    $('cs-session-id').textContent = '已重置（下一条消息将开启全新上下文）';
    renderComposerMeta();
    showToast('已重置远端会话上下文');
  });

  $('chat-settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.activeConv) return;
    const { conversation, handoffState } = await api(`/api/conversations/${state.activeConv.id}`, {
      method: 'PATCH',
      body: {
        title: $('cs-title').value.trim() || '新对话',
        agent: $('cs-agent').value,
        cwd: $('cs-cwd').value.trim() || '~',
        options: {
          model: $('cs-model').value.trim(),
          permissionMode: $('cs-perm-mode').value
        }
      }
    });
    state.activeConv = conversation;
    state.activeHandoff = handoffState || null;
    $('chat-settings-modal').classList.add('hidden');
    renderTopbar();
    renderComposerMeta();
    renderMessages(false);
    refreshConversations();
    showToast('对话设置已保存');
  });

  $('btn-delete-conv').addEventListener('click', async () => {
    if (!state.activeConv) return;
    if (!confirm('确定删除当前对话？')) return;
    const id = state.activeConv.id;
    $('chat-settings-modal').classList.add('hidden');
    await deleteConversation(id);
  });

  // ---- Bootstrap ----
  async function bootstrapApp() {
    connectChatWs();
    try {
      const reg = await api('/api/agents/registry');
      if (Array.isArray(reg?.agents) && reg.agents.length > 0) {
        state.agentRegistry = reg.agents;
      }
    } catch {}
    const { hosts } = await api('/api/hosts');
    state.hosts = hosts || [];
    if (!state.selectedHostId || !state.hosts.some((h) => h.id === state.selectedHostId)) {
      state.selectedHostId = state.hosts[0]?.id || null;
    }
    renderHostList();
    if (state.selectedHostId) {
      await selectHost(state.selectedHostId);
    } else {
      renderTopbar();
      renderMessages();
    }
  }

  async function init() {
    try {
      const auth = await api('/api/auth/status');
      if (auth.required && !auth.authenticated) {
        showAuthScreen();
        return;
      }
      if (auth.required) {
        $('btn-logout').classList.remove('hidden');
      }
      await bootstrapApp();
    } catch (err) {
      showToast(err.message);
    }
  }

  init();
})();
