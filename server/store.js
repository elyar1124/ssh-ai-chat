import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  isValidAgent,
  isAiAgent,
  normalizeEnabledAgents,
  parseEnvEnabledAgents
} from './agentRegistry.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DATA_DIR = path.join(__dirname, '..', 'data');

function resolveDataDir(dirOrOpts) {
  const override = typeof dirOrOpts === 'string' ? dirOrOpts : dirOrOpts?.dataDir;
  const raw = override ?? process.env.SSH_AI_DATA_DIR;
  if (raw && String(raw).trim()) {
    return path.resolve(String(raw).trim());
  }
  return DEFAULT_DATA_DIR;
}

function defaultState() {
  return {
    hosts: [
      {
        id: 'local-default',
        name: '本机 (Local)',
        type: 'local',
        host: 'localhost',
        port: 22,
        username: process.env.USER || 'root',
        authType: 'none',
        password: '',
        privateKey: '',
        passphrase: '',
        defaultCwd: process.env.HOME || '/root',
        createdAt: Date.now()
      }
    ],
    conversations: [],
    settings: {
      theme: 'auto'
    }
  };
}

export class Store {
  constructor(dirOrOpts) {
    this.dataDir = resolveDataDir(dirOrOpts);
    this.stateFile = path.join(this.dataDir, 'state.json');
    this._ensureDataDir();
    this.state = this._load();
  }

  _ensureDataDir() {
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    }
  }

  _load() {
    try {
      if (fs.existsSync(this.stateFile)) {
        const raw = fs.readFileSync(this.stateFile, 'utf8');
        const parsed = JSON.parse(raw);
        return {
          hosts: Array.isArray(parsed.hosts) && parsed.hosts.length > 0 ? parsed.hosts : defaultState().hosts,
          conversations: Array.isArray(parsed.conversations) ? parsed.conversations : [],
          settings: parsed.settings || { theme: 'auto' }
        };
      }
    } catch (err) {
      console.error('[Store] Failed to read state.json, starting fresh:', err.message);
    }
    const init = defaultState();
    this._save(init);
    return init;
  }

  _save(state = this.state) {
    this._ensureDataDir();
    const tmp = `${this.stateFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.stateFile);
  }

  // ---- Hosts ----

  listHosts() {
    return this.state.hosts.map((h) => this.sanitizeHost(h));
  }

  getHost(id) {
    return this.state.hosts.find((h) => h.id === id) || null;
  }

  sanitizeHost(h) {
    const isTokenUser = h.authType === 'token' && h.username && h.username.length > 10;
    return {
      id: h.id,
      name: h.name,
      type: h.type || 'ssh',
      host: h.host,
      port: Number(h.port) || 22,
      username: h.username,
      usernameMasked: isTokenUser
        ? `${h.username.slice(0, 10)}••••${h.username.slice(-4)}`
        : h.username,
      authType: h.authType || 'token',
      hasPassword: Boolean(h.password),
      hasPrivateKey: Boolean(h.privateKey),
      privateKeyPath: h.privateKeyPath || '',
      defaultCwd: h.defaultCwd || '~',
      projects: Array.isArray(h.projects) ? h.projects : [],
      projectOrder: Array.isArray(h.projectOrder) ? h.projectOrder : [],
      convOrder: Array.isArray(h.convOrder) ? h.convOrder : [],
      enabledAgents: normalizeEnabledAgents(h.enabledAgents) || (h.type === 'local' ? parseEnvEnabledAgents() : null),
      detectedAgents: h.detectedAgents && typeof h.detectedAgents === 'object' ? h.detectedAgents : null,
      createdAt: h.createdAt
    };
  }

  createHost(input) {
    const id = `host_${crypto.randomBytes(6).toString('hex')}`;
    const host = {
      id,
      name: String(input.name || input.host || 'New Host').trim(),
      type: input.type === 'local' ? 'local' : 'ssh',
      host: String(input.host || '').trim(),
      port: Number(input.port) || 22,
      username: String(input.username || '').trim(),
      authType: ['token', 'password', 'key', 'none'].includes(input.authType) ? input.authType : 'token',
      password: String(input.password || ''),
      privateKey: String(input.privateKey || ''),
      privateKeyPath: String(input.privateKeyPath || '').trim(),
      passphrase: String(input.passphrase || ''),
      defaultCwd: String(input.defaultCwd || '~').trim() || '~',
      projects: Array.isArray(input.projects) ? input.projects : [],
      enabledAgents: normalizeEnabledAgents(input.enabledAgents),
      detectedAgents: input.detectedAgents && typeof input.detectedAgents === 'object' ? input.detectedAgents : null,
      createdAt: Date.now()
    };
    this.state.hosts.push(host);
    this._save();
    return this.sanitizeHost(host);
  }

  updateHost(id, patch) {
    const existing = this.getHost(id);
    if (!existing) return null;

    if (patch.name !== undefined) existing.name = String(patch.name).trim();
    if (patch.type !== undefined) existing.type = patch.type === 'local' ? 'local' : 'ssh';
    if (patch.host !== undefined) existing.host = String(patch.host).trim();
    if (patch.port !== undefined) existing.port = Number(patch.port) || 22;
    if (patch.username !== undefined) existing.username = String(patch.username).trim();
    if (patch.authType !== undefined) existing.authType = patch.authType;
    if (patch.password) existing.password = String(patch.password);
    if (patch.clearPassword) existing.password = '';
    if (patch.privateKey) existing.privateKey = String(patch.privateKey);
    if (patch.clearPrivateKey) existing.privateKey = '';
    if (patch.privateKeyPath !== undefined) existing.privateKeyPath = String(patch.privateKeyPath).trim();
    if (patch.passphrase) existing.passphrase = String(patch.passphrase);
    if (patch.defaultCwd !== undefined) existing.defaultCwd = String(patch.defaultCwd).trim() || '~';
    if (patch.enabledAgents !== undefined) {
      existing.enabledAgents = normalizeEnabledAgents(patch.enabledAgents);
    }
    if (patch.detectedAgents !== undefined && patch.detectedAgents && typeof patch.detectedAgents === 'object') {
      existing.detectedAgents = patch.detectedAgents;
    }

    this._save();
    return this.sanitizeHost(existing);
  }

  setHostDetectedAgents(id, detectedAgents, { autoInitEnabled = true } = {}) {
    const existing = this.getHost(id);
    if (!existing || !detectedAgents || typeof detectedAgents !== 'object') return null;
    existing.detectedAgents = detectedAgents;
    if (autoInitEnabled && !normalizeEnabledAgents(existing.enabledAgents)) {
      const envAgents = existing.type === 'local' ? parseEnvEnabledAgents() : null;
      if (envAgents) {
        existing.enabledAgents = envAgents;
      } else {
        const detectedIds = Object.entries(detectedAgents)
          .filter(([, info]) => info && info.installed)
          .map(([aid]) => aid);
        if (!detectedIds.includes('shell')) detectedIds.push('shell');
        existing.enabledAgents = normalizeEnabledAgents(detectedIds) || ['agy', 'codex', 'shell'];
      }
    }
    this._save();
    return this.sanitizeHost(existing);
  }

  addHostProject(hostId, projectPath) {
    const existing = this.getHost(hostId);
    if (!existing) return null;
    const cleaned = String(projectPath || '').trim().replace(/\/+$/, '') || '/';
    if (!Array.isArray(existing.projects)) existing.projects = [];
    if (!existing.projects.includes(cleaned)) {
      existing.projects.unshift(cleaned);
      this._save();
    }
    return this.sanitizeHost(existing);
  }

  removeHostProject(hostId, projectPath) {
    const existing = this.getHost(hostId);
    if (!existing) return null;
    const cleaned = String(projectPath || '').trim().replace(/\/+$/, '') || '/';
    if (!Array.isArray(existing.projects)) existing.projects = [];
    existing.projects = existing.projects.filter((p) => p !== cleaned);
    if (Array.isArray(existing.projectOrder)) {
      existing.projectOrder = existing.projectOrder.filter((p) => p !== cleaned);
    }
    this._save();
    return this.sanitizeHost(existing);
  }

  updateHostOrder(hostId, { convOrder, projectOrder, moveConv } = {}) {
    const existing = this.getHost(hostId);
    if (!existing) return null;

    if (Array.isArray(convOrder)) {
      existing.convOrder = convOrder.map((id) => String(id)).filter(Boolean);
    }
    if (Array.isArray(projectOrder)) {
      existing.projectOrder = projectOrder
        .map((p) => String(p || '').trim().replace(/\/+$/, '') || '/')
        .filter(Boolean);
    }
    if (moveConv && moveConv.id && moveConv.cwd) {
      const conv = this.getConversation(String(moveConv.id));
      if (conv && conv.hostId === hostId) {
        conv.cwd = String(moveConv.cwd).trim() || '~';
      }
    }

    this._save();
    return this.sanitizeHost(existing);
  }

  deleteHost(id) {
    const idx = this.state.hosts.findIndex((h) => h.id === id);
    if (idx === -1) return false;
    this.state.hosts.splice(idx, 1);
    // Keep conversations or remove orphaned ones
    this.state.conversations = this.state.conversations.filter((c) => c.hostId !== id);
    this._save();
    return true;
  }

  // ---- Conversations ----

  listConversations(hostId = null, runtimeMeta = null) {
    const list = hostId
      ? this.state.conversations.filter((c) => c.hostId === hostId)
      : this.state.conversations;
    return list
      .slice()
      .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))
      .map((c) => {
        const running = Boolean(runtimeMeta?.runningIds?.has(c.id));
        const queueCount = Number(runtimeMeta?.queueCounts?.get(c.id)) || 0;
        const lastTurnAt = Number(c.lastTurnAt) || 0;
        const lastReadAt = Number(c.lastReadAt) || 0;
        const lastTurnStatus = c.lastTurnStatus || null;
        const unread = Boolean(
          !running &&
          lastTurnAt > 0 &&
          lastTurnAt > lastReadAt &&
          (lastTurnStatus === 'done' || lastTurnStatus === 'error')
        );
        let inboxState = 'idle';
        if (running) inboxState = 'running';
        else if (unread && lastTurnStatus === 'error') inboxState = 'error';
        else if (unread && lastTurnStatus === 'done') inboxState = 'done';
        else if (queueCount > 0) inboxState = 'paused_queue';

        return {
          id: c.id,
          hostId: c.hostId,
          title: c.title,
          agent: c.agent,
          cwd: c.cwd,
          remoteSessionId: c.remoteSessionId || null,
          options: c.options || {},
          messageCount: c.messages.length,
          lastMessagePreview: c.messages.length
            ? String(c.messages[c.messages.length - 1].content || '').slice(0, 80)
            : '',
          running,
          queueCount,
          unread,
          lastTurnStatus,
          lastTurnAt,
          lastReadAt,
          inboxState,
          createdAt: c.createdAt,
          updatedAt: c.updatedAt
        };
      });
  }

  markTurnFinished(convId, status) {
    const conv = this.getConversation(convId);
    if (!conv) return null;
    const now = Date.now();
    conv.lastTurnStatus = status || 'done';
    conv.lastTurnAt = now;
    conv.updatedAt = now;
    this._save();
    return conv;
  }

  markConversationRead(convId) {
    const conv = this.getConversation(convId);
    if (!conv) return null;
    const now = Date.now();
    const lastTurnAt = Number(conv.lastTurnAt) || 0;
    const prevReadAt = Number(conv.lastReadAt) || 0;
    if (prevReadAt >= lastTurnAt && prevReadAt > 0) {
      return conv;
    }
    conv.lastReadAt = Math.max(now, lastTurnAt);
    this._save();
    return conv;
  }

  getConversation(id) {
    return this.state.conversations.find((c) => c.id === id) || null;
  }

  createConversation(input) {
    const host = this.getHost(input.hostId);
    if (!host) throw new Error('Host not found');

    const fallbackAgent = normalizeEnabledAgents(host.enabledAgents)?.find((a) => isAiAgent(a)) || 'codex';
    const agent = isValidAgent(input.agent) ? input.agent : fallbackAgent;
    const id = `conv_${crypto.randomBytes(6).toString('hex')}`;
    const now = Date.now();
    const conv = {
      id,
      hostId: host.id,
      title: String(input.title || '新对话').trim(),
      agent,
      cwd: String(input.cwd || host.defaultCwd || '~').trim() || '~',
      remoteSessionId: null,
      agentSessions: {},
      agentOptions: {},
      contextFloorIndex: 0,
      options: {
        model: String(input.options?.model || '').trim(),
        effort: String(input.options?.effort || '').trim(),
        permissionMode: ['plan', 'safe', 'full'].includes(input.options?.permissionMode)
          ? input.options.permissionMode
          : (input.options?.autoApprove === false ? 'safe' : 'full'),
        agyMode: input.options?.agyMode || 'auto',
        autoApprove: input.options?.permissionMode
          ? input.options.permissionMode === 'full'
          : input.options?.autoApprove !== false
      },
      messages: [],
      createdAt: now,
      updatedAt: now
    };
    if (isAiAgent(agent)) {
      conv.agentOptions[agent] = {
        model: conv.options.model,
        effort: conv.options.effort
      };
    }
    this.state.conversations.push(conv);
    this._save();
    return conv;
  }

  ensureAgentState(conv) {
    if (!conv) return conv;
    if (!conv.agentSessions || typeof conv.agentSessions !== 'object') {
      conv.agentSessions = {};
    }
    if (!conv.agentOptions || typeof conv.agentOptions !== 'object') {
      conv.agentOptions = {};
    }
    if (typeof conv.contextFloorIndex !== 'number' || Number.isNaN(conv.contextFloorIndex)) {
      conv.contextFloorIndex = 0;
    }
    if (!conv.options || typeof conv.options !== 'object') {
      conv.options = { model: '', effort: '', agyMode: 'auto', autoApprove: true };
    }
    if (isAiAgent(conv.agent)) {
      if (conv.remoteSessionId && !conv.agentSessions[conv.agent]) {
        conv.agentSessions[conv.agent] = {
          sessionId: conv.remoteSessionId,
          lastSyncedIndex: Array.isArray(conv.messages) ? conv.messages.length : 0
        };
      }
      if (!conv.agentOptions[conv.agent]) {
        conv.agentOptions[conv.agent] = {
          model: conv.options.model || '',
          effort: conv.options.effort || ''
        };
      }
    }
    return conv;
  }

  getHandoffState(conv, msgCount = null) {
    if (!conv) {
      return { needed: false, mode: 'fresh', fromIndex: 0, resumeSessionId: null, pendingCount: 0 };
    }
    this.ensureAgentState(conv);
    const agent = conv.agent || 'codex';
    const total = msgCount === null ? (conv.messages?.length || 0) : msgCount;
    if (!isAiAgent(agent)) {
      return { needed: false, mode: 'shell', fromIndex: total, resumeSessionId: null, pendingCount: 0 };
    }

    const floor = Math.max(0, Math.min(total, Number(conv.contextFloorIndex) || 0));
    const slot = conv.agentSessions[agent] || null;
    if (slot && slot.sessionId) {
      const synced = Math.max(floor, Math.min(total, Number(slot.lastSyncedIndex) || 0));
      if (synced < total) {
        return {
          needed: true,
          mode: 'incremental',
          fromIndex: synced,
          resumeSessionId: slot.sessionId,
          pendingCount: total - synced
        };
      }
      return {
        needed: false,
        mode: 'native',
        fromIndex: total,
        resumeSessionId: slot.sessionId,
        pendingCount: 0
      };
    }

    const startIdx = Math.max(floor, Math.min(total, Number(slot?.lastSyncedIndex) || 0));
    if (startIdx < total) {
      return {
        needed: true,
        mode: 'full',
        fromIndex: startIdx,
        resumeSessionId: null,
        pendingCount: total - startIdx
      };
    }
    return {
      needed: false,
      mode: 'fresh',
      fromIndex: total,
      resumeSessionId: null,
      pendingCount: 0
    };
  }

  markAgentSynced(convId, agent, sessionId, syncedIndex) {
    const conv = this.getConversation(convId);
    if (!conv || !isAiAgent(agent)) return null;
    this.ensureAgentState(conv);
    const prev = conv.agentSessions[agent] || {};
    const finalSessionId = sessionId || prev.sessionId || null;
    if (!finalSessionId) return conv;

    conv.agentSessions[agent] = {
      sessionId: finalSessionId,
      lastSyncedIndex: Math.max(Number(syncedIndex) || 0, Number(conv.contextFloorIndex) || 0)
    };
    if (conv.agent === agent) {
      conv.remoteSessionId = finalSessionId;
    }
    conv.updatedAt = Date.now();
    this._save();
    return conv;
  }

  updateConversation(id, patch) {
    const conv = this.getConversation(id);
    if (!conv) return null;
    this.ensureAgentState(conv);

    if (patch.title !== undefined) conv.title = String(patch.title).trim();

    let agentSwitched = false;
    const prevAgent = conv.agent;
    const prevModel = conv.options?.model || '';

    if (patch.agent !== undefined && isValidAgent(patch.agent)) {
      if (conv.agent !== patch.agent) {
        agentSwitched = true;
        // Backfill legacy assistant messages with the previous agent before switching
        for (const m of conv.messages) {
          if (m.role === 'assistant' && !m.agent) {
            m.agent = prevAgent;
          }
        }
        // Save previous agent's model/effort preference
        if (isAiAgent(prevAgent)) {
          conv.agentOptions[prevAgent] = {
            model: conv.options?.model || '',
            effort: conv.options?.effort || ''
          };
          if (conv.remoteSessionId && !conv.agentSessions[prevAgent]) {
            conv.agentSessions[prevAgent] = {
              sessionId: conv.remoteSessionId,
              lastSyncedIndex: conv.messages.length
            };
          }
        }

        conv.agent = patch.agent;

        // Restore target agent's native session (if any) and model/effort options
        if (isAiAgent(patch.agent)) {
          conv.remoteSessionId = conv.agentSessions[patch.agent]?.sessionId || null;
          const savedOpts = conv.agentOptions[patch.agent] || { model: '', effort: '' };
          conv.options = {
            ...(conv.options || {}),
            model: savedOpts.model || '',
            effort: savedOpts.effort || ''
          };
        } else {
          conv.remoteSessionId = null;
        }
      }
    }

    if (patch.cwd !== undefined) conv.cwd = String(patch.cwd).trim() || '~';

    // Explicit context reset (e.g. clicking "重置远端会话上下文")
    if (patch.resetContext === true || (patch.remoteSessionId === null && !agentSwitched)) {
      conv.remoteSessionId = null;
      conv.agentSessions = {};
      conv.contextFloorIndex = conv.messages.length;
    } else if (patch.remoteSessionId !== undefined && patch.remoteSessionId !== null) {
      conv.remoteSessionId = patch.remoteSessionId;
      if (isAiAgent(conv.agent)) {
        const existing = conv.agentSessions[conv.agent] || { lastSyncedIndex: conv.contextFloorIndex || 0 };
        conv.agentSessions[conv.agent] = {
          sessionId: patch.remoteSessionId,
          lastSyncedIndex: existing.lastSyncedIndex
        };
      }
    }

    if (patch.options) {
      const nextOpts = { ...patch.options };
      // If user changed agent in the same settings form without editing model, don't carry old agent's model over
      if (agentSwitched && nextOpts.model !== undefined && nextOpts.model === prevModel) {
        delete nextOpts.model;
      }
      if (nextOpts.permissionMode !== undefined) {
        if (['plan', 'safe', 'full'].includes(nextOpts.permissionMode)) {
          nextOpts.autoApprove = nextOpts.permissionMode === 'full';
        } else {
          delete nextOpts.permissionMode;
        }
      } else if (nextOpts.autoApprove !== undefined) {
        nextOpts.permissionMode = nextOpts.autoApprove ? 'full' : 'safe';
      }
      conv.options = { ...(conv.options || {}), ...nextOpts };
      if (conv.agent === 'codex' || conv.agent === 'agy') {
        conv.agentOptions[conv.agent] = {
          model: conv.options.model || '',
          effort: conv.options.effort || ''
        };
      }
    }

    conv.updatedAt = Date.now();
    this._save();
    return conv;
  }

  appendMessage(convId, message) {
    const conv = this.getConversation(convId);
    if (!conv) return null;
    const msg = {
      id: message.id || `msg_${crypto.randomBytes(5).toString('hex')}`,
      role: message.role,
      agent: message.agent || (message.role === 'assistant' ? (conv.agent || 'codex') : undefined),
      model: message.model || undefined,
      handoff: message.handoff || null,
      steered: message.steered ? true : undefined,
      content: message.content || '',
      thinking: message.thinking || '',
      tools: Array.isArray(message.tools) ? message.tools : [],
      attachments: Array.isArray(message.attachments) ? message.attachments : [],
      files: Array.isArray(message.files) ? message.files : [],
      error: message.error || '',
      usage: message.usage || null,
      exitCode: message.exitCode ?? null,
      status: message.status || 'done',
      createdAt: message.createdAt || Date.now()
    };
    conv.messages.push(msg);
    if (conv.messages.length === 1 && msg.role === 'user' && (conv.title === '新对话' || !conv.title)) {
      const firstLabel = msg.content.replace(/\s+/g, ' ').trim()
        || (msg.attachments[0]?.name ? `文件: ${msg.attachments[0].name}` : '新对话');
      conv.title = firstLabel.slice(0, 32) || '新对话';
    }
    conv.updatedAt = Date.now();
    this._save();
    return msg;
  }

  updateMessage(convId, msgId, patch) {
    const conv = this.getConversation(convId);
    if (!conv) return null;
    const msg = conv.messages.find((m) => m.id === msgId);
    if (!msg) return null;
    Object.assign(msg, patch);
    conv.updatedAt = Date.now();
    this._save();
    return msg;
  }

  deleteConversation(id) {
    const idx = this.state.conversations.findIndex((c) => c.id === id);
    if (idx === -1) return false;
    this.state.conversations.splice(idx, 1);
    this._save();
    return true;
  }

  upsertSyncedConversation(hostId, detail) {
    const isNative = detail.resumableNative !== false;
    let conv = this.state.conversations.find(
      (c) =>
        c.hostId === hostId &&
        c.agent === detail.agent &&
        (c.remoteSessionId === detail.sessionId || c.syncedSourceId === detail.sessionId)
    );
    const now = Date.now();
    const mappedMsgs = (detail.messages || []).map((m, idx) => ({
      id: m.id || `sync_${idx}`,
      role: m.role === 'user' ? 'user' : 'assistant',
      agent: m.role === 'user' ? undefined : detail.agent,
      content: m.content || '',
      thinking: m.thinking || '',
      tools: Array.isArray(m.tools) ? m.tools : [],
      attachments: [],
      files: [],
      error: '',
      usage: m.usage || null,
      exitCode: null,
      status: 'done',
      createdAt: m.createdAt || now
    }));

    if (conv) {
      this.ensureAgentState(conv);
      conv.title = detail.title || conv.title;
      conv.cwd = detail.cwd || conv.cwd;
      if (detail.model) conv.options = { ...(conv.options || {}), model: detail.model };
      if (detail.effort) conv.options = { ...(conv.options || {}), effort: detail.effort };
      if (mappedMsgs.length >= conv.messages.length || mappedMsgs.length > 0) {
        conv.messages = mappedMsgs;
      }
      if (isNative) {
        conv.remoteSessionId = detail.sessionId;
        conv.agentSessions[detail.agent] = {
          sessionId: detail.sessionId,
          lastSyncedIndex: conv.messages.length
        };
      } else {
        conv.syncedSourceId = detail.sessionId;
      }
      conv.agentOptions[detail.agent] = {
        model: conv.options?.model || '',
        effort: conv.options?.effort || ''
      };
      conv.updatedAt = mappedMsgs.length
        ? Math.max(now, mappedMsgs[mappedMsgs.length - 1].createdAt || 0)
        : now;
      this._save();
      return conv;
    }

    const id = `conv_${crypto.randomBytes(6).toString('hex')}`;
    conv = {
      id,
      hostId,
      title: detail.title || `${detail.agent === 'agy' ? 'AGY' : 'Codex'} 会话`,
      agent: detail.agent,
      cwd: detail.cwd || '~',
      remoteSessionId: isNative ? detail.sessionId : null,
      syncedSourceId: detail.sessionId,
      agentSessions: isNative
        ? {
            [detail.agent]: {
              sessionId: detail.sessionId,
              lastSyncedIndex: mappedMsgs.length
            }
          }
        : {},
      agentOptions: {
        [detail.agent]: {
          model: detail.model || '',
          effort: detail.effort || ''
        }
      },
      contextFloorIndex: 0,
      options: {
        model: detail.model || '',
        effort: detail.effort || '',
        agyMode: 'auto',
        autoApprove: true
      },
      messages: mappedMsgs,
      createdAt: mappedMsgs[0]?.createdAt || now,
      updatedAt: mappedMsgs[mappedMsgs.length - 1]?.createdAt || now
    };
    this.state.conversations.push(conv);
    this._save();
    return conv;
  }
}

export const store = new Store();
