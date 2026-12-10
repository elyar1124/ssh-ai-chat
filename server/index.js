import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';

import { store } from './store.js';
import { AGENT_REGISTRY, isAiAgent, parseEnvEnabledAgents } from './agentRegistry.js';
import { testHost, openPtyShell, parseSshCommand, connectSSH, execOnce } from './sshManager.js';
import { runAgentTurn, buildHandoffContext, buildSteerPrefix } from './agentRunner.js';
import {
  listDirectory,
  uploadFile,
  streamFileToResponse,
  deleteFile
} from './fileManager.js';
import {
  fetchHostModels,
  fetchRemoteUsage,
  summarizeAppUsage
} from './metaManager.js';
import {
  listRemoteSessions,
  fetchRemoteSessionDetail
} from './sessionSync.js';
import {
  scanHostSkills,
  syncHostSkills,
  toggleHostSkill,
  readHostSkillContent,
  deleteHostSkill,
  installHostSkillFromGit
} from './skills.js';
import {
  checkHostAgentStatus,
  runAgentUpdateStream
} from './agentUpdater.js';
import {
  createLoginRateLimiter,
  getClientIp,
  resolveBindHost,
  isSecureRequest,
  buildSessionCookie,
  buildClearSessionCookie
} from './security.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const NM_DIR = path.join(ROOT_DIR, 'node_modules');

const PORT = Number(process.env.PORT) || 3456;
const APP_PASSWORD = (process.env.APP_PASSWORD || '').trim();
const RAW_ENV_HOST = (process.env.HOST || '').trim();
const HOST = resolveBindHost({ envHost: RAW_ENV_HOST, appPassword: APP_PASSWORD });
const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 30;
const loginRateLimiter = createLoginRateLimiter();

const validSessions = new Set();

function parseCookies(cookieHeader = '') {
  const out = {};
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function isAuthenticated(req) {
  if (!APP_PASSWORD) return true;
  const cookies = parseCookies(req.headers.cookie);
  return Boolean(cookies.ssh_ai_sid && validSessions.has(cookies.ssh_ai_sid));
}

function safeEqual(a, b) {
  const ab = Buffer.from(String(a), 'utf8');
  const bb = Buffer.from(String(b), 'utf8');
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

const app = express();
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});
app.use(express.json({ limit: '2mb' }));

// ---- Built-in Gzip / Brotli Compression (for fast weak-network loads) ----
const compressedFileCache = new Map(); // cacheKey -> { mtimeMs, br, gzip, raw }

function pickEncoding(req) {
  const ae = String(req.headers['accept-encoding'] || '');
  if (ae.includes('br')) return 'br';
  if (ae.includes('gzip')) return 'gzip';
  return 'identity';
}

function sendStaticAsset(req, res, filePath, contentType, cacheControl) {
  try {
    const stat = fs.statSync(filePath);
    let entry = compressedFileCache.get(filePath);
    if (!entry || entry.mtimeMs !== stat.mtimeMs) {
      const raw = fs.readFileSync(filePath);
      entry = {
        mtimeMs: stat.mtimeMs,
        raw,
        gzip: zlib.gzipSync(raw, { level: 6 }),
        br: zlib.brotliCompressSync(raw, {
          params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 }
        })
      };
      compressedFileCache.set(filePath, entry);
    }

    const enc = pickEncoding(req);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', cacheControl);
    res.setHeader('Vary', 'Accept-Encoding');

    if (enc === 'br') {
      res.setHeader('Content-Encoding', 'br');
      res.end(entry.br);
    } else if (enc === 'gzip') {
      res.setHeader('Content-Encoding', 'gzip');
      res.end(entry.gzip);
    } else {
      res.end(entry.raw);
    }
  } catch {
    res.status(404).end('Not Found');
  }
}

// Compress JSON API responses >= 1KB
app.use((req, res, next) => {
  if (!req.path.startsWith('/api/') || req.path.endsWith('/files/download')) {
    return next();
  }
  const origJson = res.json.bind(res);
  res.json = (body) => {
    const str = JSON.stringify(body);
    const buf = Buffer.from(str, 'utf8');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Vary', 'Accept-Encoding');
    if (buf.length >= 1024) {
      const enc = pickEncoding(req);
      if (enc === 'br') {
        res.setHeader('Content-Encoding', 'br');
        return res.end(zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } }));
      }
      if (enc === 'gzip') {
        res.setHeader('Content-Encoding', 'gzip');
        return res.end(zlib.gzipSync(buf, { level: 5 }));
      }
    }
    return res.end(buf);
  };
  next();
});

// ---- Auth Routes ----
app.get('/api/auth/status', (req, res) => {
  res.json({
    required: Boolean(APP_PASSWORD),
    authenticated: isAuthenticated(req)
  });
});

app.post('/api/auth/login', (req, res) => {
  if (!APP_PASSWORD) {
    return res.json({ ok: true });
  }
  const clientIp = getClientIp(req);
  const limitStatus = loginRateLimiter.check(clientIp);
  if (!limitStatus.allowed) {
    res.setHeader('Retry-After', String(limitStatus.retryAfterSec));
    return res.status(429).json({
      error: `登录尝试过于频繁，请 ${limitStatus.retryAfterSec} 秒后再试`
    });
  }

  const password = String(req.body?.password || '');
  if (!safeEqual(password, APP_PASSWORD)) {
    const failStatus = loginRateLimiter.recordFailure(clientIp);
    if (!failStatus.allowed) {
      res.setHeader('Retry-After', String(failStatus.retryAfterSec));
      return res.status(429).json({
        error: `登录失败次数过多，请 ${failStatus.retryAfterSec} 秒后再试`
      });
    }
    return res.status(401).json({ error: '访问密码不正确' });
  }

  loginRateLimiter.reset(clientIp);
  const sid = crypto.randomBytes(24).toString('hex');
  validSessions.add(sid);
  res.setHeader(
    'Set-Cookie',
    buildSessionCookie(sid, {
      secure: isSecureRequest(req),
      maxAgeSec: SESSION_MAX_AGE_SEC
    })
  );
  return res.json({ ok: true });
});

app.post('/api/auth/logout', (req, res) => {
  const cookies = parseCookies(req.headers.cookie);
  if (cookies.ssh_ai_sid) validSessions.delete(cookies.ssh_ai_sid);
  res.setHeader(
    'Set-Cookie',
    buildClearSessionCookie({ secure: isSecureRequest(req) })
  );
  res.json({ ok: true });
});

// ---- Auth Middleware for /api/* ----
app.use('/api', (req, res, next) => {
  if (req.path.startsWith('/auth/')) return next();
  if (!isAuthenticated(req)) {
    return res.status(401).json({ error: '未登录或会话已过期' });
  }
  next();
});

// ---- Agent Registry API ----
app.get('/api/agents/registry', (_req, res) => {
  res.json({
    agents: AGENT_REGISTRY,
    envEnabledAgents: parseEnvEnabledAgents()
  });
});

// ---- Host APIs ----
app.get('/api/hosts', (_req, res) => {
  res.json({ hosts: store.listHosts() });
});

app.post('/api/hosts/parse-ssh', (req, res) => {
  const parsed = parseSshCommand(req.body?.command);
  if (!parsed) {
    return res.status(400).json({ error: '无法解析 SSH 命令，请检查格式（例如 ssh -p 2222 user@host）' });
  }
  res.json({ parsed });
});

app.post('/api/hosts', (req, res) => {
  const body = req.body || {};
  if (body.type !== 'local' && (!body.host || !body.username)) {
    return res.status(400).json({ error: '请填写主机地址和用户名' });
  }
  const host = store.createHost(body);
  res.status(201).json({ host });
});

app.put('/api/hosts/:id', (req, res) => {
  const host = store.updateHost(req.params.id, req.body || {});
  if (!host) return res.status(404).json({ error: '主机不存在' });
  res.json({ host });
});

app.delete('/api/hosts/:id', (req, res) => {
  const ok = store.deleteHost(req.params.id);
  if (!ok) return res.status(404).json({ error: '主机不存在' });
  res.json({ ok: true });
});

app.post('/api/hosts/test-raw', async (req, res) => {
  try {
    const body = req.body || {};
    let config = { ...body };
    // If editing an existing host and password/key left empty, fall back to saved credentials
    if (body.id) {
      const saved = store.getHost(body.id);
      if (saved) {
        if (!config.password) config.password = saved.password;
        if (!config.privateKey) config.privateKey = saved.privateKey;
        if (!config.passphrase) config.passphrase = saved.passphrase;
      }
    }
    const result = await testHost(config);
    res.json({ result });
  } catch (err) {
    res.status(400).json({ error: err.message || '连接失败' });
  }
});

app.post('/api/hosts/:id/test', async (req, res) => {
  const host = store.getHost(req.params.id);
  if (!host) return res.status(404).json({ error: '主机不存在' });
  try {
    const result = await testHost(host);
    const updatedHost = result.agents
      ? store.setHostDetectedAgents(host.id, result.agents, { autoInitEnabled: req.body?.autoInitEnabled !== false })
      : store.sanitizeHost(host);
    res.json({ result, host: updatedHost });
  } catch (err) {
    res.status(400).json({ error: err.message || '连接失败' });
  }
});

app.post('/api/hosts/:id/probe-agents', async (req, res) => {
  const host = store.getHost(req.params.id);
  if (!host) return res.status(404).json({ error: '主机不存在' });
  try {
    const result = await testHost(host);
    const updatedHost = result.agents
      ? store.setHostDetectedAgents(host.id, result.agents, { autoInitEnabled: req.body?.autoInitEnabled !== false })
      : store.sanitizeHost(host);
    res.json({ result, host: updatedHost });
  } catch (err) {
    res.status(400).json({ error: err.message || '探测 Agent 失败' });
  }
});

// ---- Host Agent Version Check & Streaming Update/Install APIs ----
const activeAgentUpdates = new Set(); // `${hostId}:${agentId}`

function getBusyAgentCountsForHost(hostId) {
  const counts = {};
  for (const convId of activeRuns.keys()) {
    const conv = store.getConversation(convId);
    if (conv && conv.hostId === hostId && conv.agent) {
      counts[conv.agent] = (counts[conv.agent] || 0) + 1;
    }
  }
  return counts;
}

app.get('/api/hosts/:id/agents/status', async (req, res) => {
  const host = store.getHost(req.params.id);
  if (!host) return res.status(404).json({ error: '主机不存在' });
  try {
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const busyAgentCounts = getBusyAgentCountsForHost(host.id);
    const status = await checkHostAgentStatus(host, { forceRefresh, busyAgentCounts });
    const updatedHost = status.probeAgents
      ? store.setHostDetectedAgents(host.id, status.probeAgents, { autoInitEnabled: true })
      : store.sanitizeHost(host);
    res.json({ status, host: updatedHost });
  } catch (err) {
    res.status(400).json({ error: err.message || '检查 Agent 状态失败' });
  }
});

app.post('/api/hosts/:id/agents/action', async (req, res) => {
  const host = store.getHost(req.params.id);
  if (!host) return res.status(404).json({ error: '主机不存在' });

  const body = req.body || {};
  const agentId = String(body.agentId || '').trim().toLowerCase();
  const action = body.action === 'install' ? 'install' : 'update';
  const force = Boolean(body.force);

  if (!isAiAgent(agentId)) {
    return res.status(400).json({ error: '无效的 Agent 类型' });
  }

  const lockKey = `${host.id}:${agentId}`;
  if (activeAgentUpdates.has(lockKey)) {
    return res.status(409).json({ error: '该 Agent 正在更新/安装中，请稍候' });
  }

  const busyCounts = getBusyAgentCountsForHost(host.id);
  if (action === 'update' && (busyCounts[agentId] || 0) > 0 && !force) {
    return res.status(409).json({
      error: `当前有 ${busyCounts[agentId]} 个对话正在运行此 Agent，请等待完成或停止后再更新`,
      busyCount: busyCounts[agentId]
    });
  }

  // Prepare SSE response
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const sendEvent = (obj) => {
    if (!res.writableEnded) {
      res.write(`data: ${JSON.stringify(obj)}\n\n`);
    }
  };

  activeAgentUpdates.add(lockKey);
  let finished = false;
  let streamHandle = null;
  const keepalive = setInterval(() => {
    if (!res.writableEnded) {
      res.write(': ping\n\n');
    }
  }, 15000);

  const cleanup = () => {
    clearInterval(keepalive);
    activeAgentUpdates.delete(lockKey);
  };

  // Use res 'close' (not req 'close', which fires immediately after POST body is consumed in Node 18+)
  res.on('close', () => {
    if (!finished && !res.writableEnded && streamHandle) {
      try { streamHandle.abort(); } catch {}
    }
  });

  try {
    const detectedInfo = host.detectedAgents?.[agentId] || null;
    const { handle, command } = runAgentUpdateStream(host, {
      agentId,
      action,
      detectedInfo,
      onLog(chunk, stream) {
        sendEvent({ type: 'log', stream, chunk });
      },
      async onComplete(outcome) {
        finished = true;
        cleanup();
        let nextStatus = null;
        let updatedHost = store.sanitizeHost(host);
        try {
          const busyAfter = getBusyAgentCountsForHost(host.id);
          nextStatus = await checkHostAgentStatus(host, { forceRefresh: false, busyAgentCounts: busyAfter });
          if (nextStatus.probeAgents) {
            updatedHost = store.setHostDetectedAgents(host.id, nextStatus.probeAgents, { autoInitEnabled: true });
          }
          // If install succeeded, automatically include the newly installed agent in host.enabledAgents
          if (outcome.ok && action === 'install' && nextStatus.probeAgents?.[agentId]?.installed) {
            const currEnabled = Array.isArray(updatedHost.enabledAgents) ? [...updatedHost.enabledAgents] : [];
            if (!currEnabled.includes(agentId)) {
              currEnabled.push(agentId);
              updatedHost = store.updateHost(host.id, { enabledAgents: currEnabled }) || updatedHost;
            }
          }
        } catch {}

        sendEvent({
          type: 'done',
          ok: outcome.ok,
          exitCode: outcome.exitCode,
          error: outcome.error || '',
          command,
          status: nextStatus,
          host: updatedHost
        });
        if (!res.writableEnded) res.end();
      }
    });
    streamHandle = handle;
    sendEvent({ type: 'start', agentId, action, command });
  } catch (err) {
    finished = true;
    cleanup();
    sendEvent({ type: 'done', ok: false, exitCode: 1, error: err.message || '执行失败' });
    if (!res.writableEnded) res.end();
  }
});

// ---- Host Project Folder APIs ----
app.post('/api/hosts/:id/projects', (req, res) => {
  const projectPath = String(req.body?.path || '').trim();
  if (!projectPath) return res.status(400).json({ error: '请填写项目目录路径' });
  const host = store.addHostProject(req.params.id, projectPath);
  if (!host) return res.status(404).json({ error: '主机不存在' });
  res.json({ host });
});

app.delete('/api/hosts/:id/projects', (req, res) => {
  const projectPath = String(req.query.path || req.body?.path || '').trim();
  if (!projectPath) return res.status(400).json({ error: '缺少项目目录路径' });
  const host = store.removeHostProject(req.params.id, projectPath);
  if (!host) return res.status(404).json({ error: '主机不存在' });
  res.json({ host });
});

app.put('/api/hosts/:id/order', (req, res) => {
  const host = store.updateHostOrder(req.params.id, req.body || {});
  if (!host) return res.status(404).json({ error: '主机不存在' });
  res.json({ host });
});

app.get('/api/hosts/:id/projects/scan', async (req, res) => {
  const host = store.getHost(req.params.id);
  if (!host) return res.status(404).json({ error: '主机不存在' });
  try {
    const baseDir = String(req.query.dir || host.defaultCwd || '~').trim() || '~';
    const b64Base = Buffer.from(baseDir, 'utf8').toString('base64');
    const pyScript = [
      'import os, json, base64',
      `raw = base64.b64decode('${b64Base}').decode('utf-8', 'ignore').strip()`,
      'home = os.path.abspath(os.path.expanduser("~"))',
      'base = os.path.abspath(os.path.expanduser(raw or "~"))',
      'if not os.path.isdir(base): base = home',
      'parent_dir = os.path.dirname(base) if base != "/" else None',
      'skip_home = {"Library", "Applications", "Movies", "Music", "Pictures", "Public"}',
      'dirs = []',
      'perm_denied = False',
      'if os.path.isdir(base):',
      '    try:',
      '        entries = sorted(os.scandir(base), key=lambda e: e.name.lower())',
      '    except PermissionError:',
      '        entries = []',
      '        perm_denied = True',
      '    for entry in entries:',
      '        if entry.name.startswith("."):',
      '            continue',
      '        if base == home and entry.name in skip_home:',
      '            continue',
      '        try:',
      '            if not entry.is_dir(follow_symlinks=True):',
      '                continue',
      '            full = os.path.abspath(entry.path)',
      '            is_git = os.path.exists(os.path.join(full, ".git"))',
      '            mtime = int(entry.stat(follow_symlinks=True).st_mtime * 1000)',
      '            dirs.append({"name": entry.name, "path": full, "isGit": is_git, "mtime": mtime})',
      '        except Exception:',
      '            pass',
      'dirs.sort(key=lambda d: (0 if d["isGit"] else 1, -d["mtime"]))',
      'print(json.dumps({"homeDir": home, "baseDir": base, "parentDir": parent_dir, "permissionDenied": perm_denied, "dirs": dirs[:120]}, ensure_ascii=False))'
    ].join('\n');
    const b64Py = Buffer.from(pyScript, 'utf8').toString('base64');
    const cmd = `python3 -c "import base64; exec(base64.b64decode('${b64Py}'))"`;
    const r = await execOnce(host, cmd, 12000);
    if (r.code !== 0) {
      return res.status(400).json({ error: r.stderr.trim() || '扫描项目目录失败' });
    }
    const parsed = JSON.parse(r.stdout.trim() || '{}');
    res.json(parsed);
  } catch (err) {
    res.status(400).json({ error: err.message || '扫描项目目录失败' });
  }
});

app.post('/api/hosts/:id/projects/mkdir', async (req, res) => {
  const host = store.getHost(req.params.id);
  if (!host) return res.status(404).json({ error: '主机不存在' });
  try {
    const body = req.body || {};
    const parentDir = String(body.parentDir || host.defaultCwd || '~').trim() || '~';
    const rawName = String(body.name || '').trim();
    const rawPath = String(body.path || '').trim();
    if (!rawName && !rawPath) {
      return res.status(400).json({ error: '请输入新文件夹名称或路径' });
    }
    if (/[\x00]/.test(rawName) || /[\x00]/.test(rawPath)) {
      return res.status(400).json({ error: '路径包含非法字符' });
    }
    if (rawName && (rawName === '.' || rawName === '..' || rawName.split('/').includes('..'))) {
      return res.status(400).json({ error: '文件夹名称不能包含 ..' });
    }

    const payloadB64 = Buffer.from(
      JSON.stringify({ parentDir, name: rawName, path: rawPath }),
      'utf8'
    ).toString('base64');

    const pyScript = [
      'import os, json, base64',
      `cfg = json.loads(base64.b64decode('${payloadB64}').decode('utf-8'))`,
      'home = os.path.abspath(os.path.expanduser("~"))',
      'raw_path = (cfg.get("path") or "").strip()',
      'raw_name = (cfg.get("name") or "").strip()',
      'parent_raw = (cfg.get("parentDir") or "~").strip() or "~"',
      'parent = os.path.abspath(os.path.expanduser(parent_raw))',
      'if not os.path.isdir(parent): parent = home',
      'if raw_path:',
      '    target = os.path.abspath(os.path.expanduser(raw_path))',
      'elif raw_name.startswith("/") or raw_name.startswith("~"):',
      '    target = os.path.abspath(os.path.expanduser(raw_name))',
      'else:',
      '    target = os.path.abspath(os.path.join(parent, raw_name))',
      'if target == "/":',
      '    raise SystemExit("不能直接以根目录作为新文件夹")',
      'existed = os.path.isdir(target)',
      'if os.path.exists(target) and not existed:',
      '    raise SystemExit("目标路径已存在同名文件")',
      'os.makedirs(target, exist_ok=True)',
      'print(json.dumps({"path": target, "name": os.path.basename(target), "parentDir": os.path.dirname(target), "existed": existed}, ensure_ascii=False))'
    ].join('\n');

    const b64Py = Buffer.from(pyScript, 'utf8').toString('base64');
    const cmd = `python3 -c "import base64; exec(base64.b64decode('${b64Py}'))"`;
    const r = await execOnce(host, cmd, 12000);
    if (r.code !== 0) {
      return res.status(400).json({ error: (r.stderr || r.stdout || '').trim() || '创建文件夹失败' });
    }
    const created = JSON.parse((r.stdout || '').trim() || '{}');
    let updatedHost = store.sanitizeHost(host);
    if (body.pin !== false && created.path) {
      updatedHost = store.addHostProject(host.id, created.path) || updatedHost;
    }
    res.status(201).json({ ...created, host: updatedHost });
  } catch (err) {
    res.status(400).json({ error: err.message || '创建文件夹失败' });
  }
});

// ---- Cross-Agent Skills Sync & Management APIs ----
app.get('/api/hosts/:id/skills', async (req, res) => {
  const host = store.getHost(req.params.id);
  if (!host) return res.status(404).json({ error: '主机不存在' });
  try {
    const data = await scanHostSkills(host);
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err.message || '扫描 Skills 失败' });
  }
});

app.post('/api/hosts/:id/skills/sync', async (req, res) => {
  const host = store.getHost(req.params.id);
  if (!host) return res.status(404).json({ error: '主机不存在' });
  try {
    const body = req.body || {};
    const data = await syncHostSkills(host, {
      skillName: body.skillName || null,
      targets: body.targets || null,
      includePlugins: body.includePlugins !== false
    });
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err.message || '同步 Skills 失败' });
  }
});

app.post('/api/hosts/:id/skills/toggle', async (req, res) => {
  const host = store.getHost(req.params.id);
  if (!host) return res.status(404).json({ error: '主机不存在' });
  try {
    const body = req.body || {};
    const data = await toggleHostSkill(host, {
      skillName: body.skillName,
      agent: body.agent,
      enabled: Boolean(body.enabled)
    });
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err.message || '切换 Skill 同步状态失败' });
  }
});

app.get('/api/hosts/:id/skills/content', async (req, res) => {
  const host = store.getHost(req.params.id);
  if (!host) return res.status(404).json({ error: '主机不存在' });
  try {
    const data = await readHostSkillContent(host, req.query.name);
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err.message || '读取 SKILL.md 失败' });
  }
});

app.post('/api/hosts/:id/skills/install', async (req, res) => {
  const host = store.getHost(req.params.id);
  if (!host) return res.status(404).json({ error: '主机不存在' });
  try {
    const body = req.body || {};
    const data = await installHostSkillFromGit(host, {
      source: body.source,
      targets: body.targets || null,
      overwrite: Boolean(body.overwrite)
    });
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err.message || '安装 Skill 失败' });
  }
});

app.delete('/api/hosts/:id/skills/:name', async (req, res) => {
  const host = store.getHost(req.params.id);
  if (!host) return res.status(404).json({ error: '主机不存在' });
  try {
    const data = await deleteHostSkill(host, req.params.name);
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err.message || '删除 Skill 失败' });
  }
});

// ---- File Transfer & Remote Browser APIs ----
app.get('/api/hosts/:id/files', async (req, res) => {
  const host = store.getHost(req.params.id);
  if (!host) return res.status(404).json({ error: '主机不存在' });
  try {
    const targetPath = req.query.path ? String(req.query.path) : (host.defaultCwd || '~');
    const listing = await listDirectory(host, targetPath);
    res.json(listing);
  } catch (err) {
    res.status(400).json({ error: err.message || '读取目录失败' });
  }
});

app.post(
  '/api/hosts/:id/files/upload',
  express.raw({ type: '*/*', limit: '50mb' }),
  async (req, res) => {
    const host = store.getHost(req.params.id);
    if (!host) return res.status(404).json({ error: '主机不存在' });
    try {
      const dir = req.query.dir ? String(req.query.dir) : (host.defaultCwd || '~');
      const mode = req.query.mode === 'dir' ? 'dir' : 'chat';
      const rawHeader = req.headers['x-file-name'] || req.query.name || 'upload.bin';
      let fileName = 'upload.bin';
      try {
        fileName = decodeURIComponent(String(rawHeader));
      } catch {
        fileName = String(rawHeader);
      }
      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
      if (buffer.length === 0) {
        return res.status(400).json({ error: '上传文件内容为空' });
      }
      const uploaded = await uploadFile(host, dir, fileName, buffer, { mode });
      res.status(201).json({ file: uploaded });
    } catch (err) {
      res.status(400).json({ error: err.message || '上传文件失败' });
    }
  }
);

app.get('/api/hosts/:id/files/download', async (req, res) => {
  const host = store.getHost(req.params.id);
  if (!host) return res.status(404).json({ error: '主机不存在' });
  const filePath = req.query.path ? String(req.query.path) : '';
  if (!filePath) return res.status(400).json({ error: '缺少文件路径' });
  const inline = req.query.inline === '1' || req.query.inline === 'true';
  try {
    await streamFileToResponse(host, filePath, res, { inline });
  } catch (err) {
    if (!res.headersSent) {
      res.status(400).json({ error: err.message || '下载文件失败' });
    }
  }
});

app.delete('/api/hosts/:id/files', async (req, res) => {
  const host = store.getHost(req.params.id);
  if (!host) return res.status(404).json({ error: '主机不存在' });
  const filePath = req.query.path ? String(req.query.path) : '';
  if (!filePath) return res.status(400).json({ error: '缺少文件路径' });
  try {
    await deleteFile(host, filePath);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message || '删除文件失败' });
  }
});

// ---- Models & Usage APIs ----
app.get('/api/hosts/:id/models', async (req, res) => {
  const host = store.getHost(req.params.id);
  if (!host) return res.status(404).json({ error: '主机不存在' });
  try {
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const models = await fetchHostModels(host, { forceRefresh });
    res.json({ models });
  } catch (err) {
    res.status(400).json({ error: err.message || '获取模型列表失败' });
  }
});

app.get('/api/hosts/:id/usage', async (req, res) => {
  const host = store.getHost(req.params.id);
  if (!host) return res.status(404).json({ error: '主机不存在' });
  try {
    const conversationId = req.query.conversationId ? String(req.query.conversationId) : null;
    const conv = conversationId ? store.getConversation(conversationId) : null;
    const remote = await fetchRemoteUsage(host, conv?.remoteSessionId || '');
    const appUsage = summarizeAppUsage(store, host.id, conversationId);
    res.json({ remote, app: appUsage });
  } catch (err) {
    res.status(400).json({ error: err.message || '获取用量失败' });
  }
});

// ---- Remote CLI Session Sync APIs ----
app.get('/api/hosts/:id/remote-sessions', async (req, res) => {
  const host = store.getHost(req.params.id);
  if (!host) return res.status(404).json({ error: '主机不存在' });
  try {
    const sessions = await listRemoteSessions(host);
    const map = new Map();
    for (const c of store.state.conversations) {
      if (c.hostId !== host.id) continue;
      if (c.remoteSessionId) map.set(`${c.agent}:${c.remoteSessionId}`, c.id);
      if (c.agentSessions && typeof c.agentSessions === 'object') {
        for (const [ag, info] of Object.entries(c.agentSessions)) {
          if (info?.sessionId) map.set(`${ag}:${info.sessionId}`, c.id);
        }
      }
    }
    const enriched = sessions.map((s) => ({
      ...s,
      importedConvId: map.get(`${s.agent}:${s.sessionId}`) || null
    }));
    res.json({ sessions: enriched });
  } catch (err) {
    res.status(400).json({ error: err.message || '读取远端会话失败' });
  }
});

app.post('/api/hosts/:id/remote-sessions/import', async (req, res) => {
  const host = store.getHost(req.params.id);
  if (!host) return res.status(404).json({ error: '主机不存在' });
  const { agent, sessionId, storageRoot, cwd } = req.body || {};
  if (!['codex', 'agy'].includes(agent) || !sessionId) {
    return res.status(400).json({ error: '缺少 agent 或 sessionId 参数' });
  }
  try {
    const detail = await fetchRemoteSessionDetail(host, agent, String(sessionId), String(storageRoot || ''), String(cwd || ''));
    const conversation = store.upsertSyncedConversation(host.id, detail);
    // Automatically pin non-home workspace directory into host.projects so synced session lands in its own project folder
    let updatedHost = store.sanitizeHost(host);
    if (conversation?.cwd && conversation.cwd !== '~' && conversation.cwd !== (host.defaultCwd || '~')) {
      updatedHost = store.addHostProject(host.id, conversation.cwd) || updatedHost;
    }
    res.json({ conversation, host: updatedHost });
  } catch (err) {
    res.status(400).json({ error: err.message || '同步会话失败' });
  }
});

app.post('/api/conversations/:id/sync', async (req, res) => {
  const conv = store.getConversation(req.params.id);
  if (!conv) return res.status(404).json({ error: '对话不存在' });
  if (!conv.remoteSessionId || !['codex', 'agy'].includes(conv.agent)) {
    return res.status(400).json({ error: '当前对话尚未关联远端 CLI 会话' });
  }
  const host = store.getHost(conv.hostId);
  if (!host) return res.status(404).json({ error: '关联主机不存在' });
  try {
    const detail = await fetchRemoteSessionDetail(host, conv.agent, conv.remoteSessionId);
    const updated = store.upsertSyncedConversation(host.id, detail);
    res.json({ conversation: updated });
  } catch (err) {
    res.status(400).json({ error: err.message || '同步最新记录失败' });
  }
});

// ---- Runtime State for Active Runs & Prompt Queues ----
const activeRuns = new Map(); // conversationId -> { handle, messageId }
const pendingQueues = new Map(); // conversationId -> [{ id, prompt, attachments, createdAt }]
const MAX_QUEUE_PER_CONV = 20;

function getQueue(conversationId) {
  return pendingQueues.get(conversationId) || [];
}

function getRuntimeMeta() {
  const queueCounts = new Map();
  for (const [cid, list] of pendingQueues.entries()) {
    if (list.length > 0) queueCounts.set(cid, list.length);
  }
  return {
    runningIds: new Set(activeRuns.keys()),
    queueCounts
  };
}

// ---- Conversation APIs ----
app.get('/api/conversations', (req, res) => {
  const hostId = req.query.hostId ? String(req.query.hostId) : null;
  res.json({ conversations: store.listConversations(hostId, getRuntimeMeta()) });
});

app.post('/api/conversations', (req, res) => {
  try {
    const conv = store.createConversation(req.body || {});
    res.status(201).json({ conversation: conv });
  } catch (err) {
    res.status(400).json({ error: err.message || '创建对话失败' });
  }
});

app.get('/api/conversations/:id', (req, res) => {
  const conv = store.getConversation(req.params.id);
  if (!conv) return res.status(404).json({ error: '对话不存在' });
  const running = activeRuns.has(conv.id);
  if (req.query.markRead !== '0' && !running) {
    const prevRead = Number(conv.lastReadAt) || 0;
    store.markConversationRead(conv.id);
    if (conv.lastReadAt && conv.lastReadAt !== prevRead) {
      broadcastChat({
        type: 'conversation.read',
        conversationId: conv.id,
        lastReadAt: conv.lastReadAt
      });
    }
  }
  res.json({
    conversation: conv,
    running,
    queue: getQueue(conv.id),
    handoffState: store.getHandoffState(conv)
  });
});

app.post('/api/conversations/:id/read', (req, res) => {
  const conv = store.markConversationRead(req.params.id);
  if (!conv) return res.status(404).json({ error: '对话不存在' });
  broadcastChat({
    type: 'conversation.read',
    conversationId: conv.id,
    lastReadAt: conv.lastReadAt
  });
  res.json({ ok: true, lastReadAt: conv.lastReadAt });
});

app.patch('/api/conversations/:id', (req, res) => {
  const conv = store.updateConversation(req.params.id, req.body || {});
  if (!conv) return res.status(404).json({ error: '对话不存在' });
  res.json({ conversation: conv, handoffState: store.getHandoffState(conv) });
});

app.delete('/api/conversations/:id', (req, res) => {
  const run = activeRuns.get(req.params.id);
  if (run) {
    run.handle.abort();
    activeRuns.delete(req.params.id);
  }
  pendingQueues.delete(req.params.id);
  const ok = store.deleteConversation(req.params.id);
  if (!ok) return res.status(404).json({ error: '对话不存在' });
  res.json({ ok: true });
});

// ---- Desktop Helper API (UTF-8 Chinese/Text input & scroll for mobile VNC) ----
app.post('/api/hosts/:id/desktop/type', async (req, res) => {
  const host = store.getHost(req.params.id);
  if (!host) return res.status(404).json({ error: '主机不存在' });
  const text = String(req.body?.text || '');
  const pressEnter = Boolean(req.body?.pressEnter);
  const display = String(req.body?.display || ':1').replace(/[^0-9:.a-zA-Z_-]/g, '') || ':1';
  if (!text && !pressEnter) return res.status(400).json({ error: '输入内容为空' });

  try {
    const b64 = Buffer.from(text, 'utf8').toString('base64');
    const cmds = [`export DISPLAY='${display}'`];
    if (text) {
      cmds.push(`TXT=$(printf '%s' '${b64}' | (base64 -d 2>/dev/null || base64 -D))`);
      cmds.push('xdotool type --clearmodifiers --delay 8 -- "$TXT"');
    }
    if (pressEnter) {
      cmds.push('sleep 0.08 && xdotool key Return');
    }
    const r = await execOnce(host, cmds.join('; '), 15000);
    if (r.code !== 0) {
      return res.status(400).json({ error: r.stderr.trim() || 'xdotool 执行失败' });
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message || '发送文字失败' });
  }
});

app.post('/api/hosts/:id/desktop/key', async (req, res) => {
  const host = store.getHost(req.params.id);
  if (!host) return res.status(404).json({ error: '主机不存在' });
  const action = String(req.body?.action || '');
  const display = String(req.body?.display || ':1').replace(/[^0-9:.a-zA-Z_-]/g, '') || ':1';

  const ACTION_MAP = {
    scroll_up: 'xdotool click 4 click 4 click 4',
    scroll_down: 'xdotool click 5 click 5 click 5',
    right_click: 'xdotool click 3',
    backspace: 'xdotool key --clearmodifiers BackSpace',
    enter: 'xdotool key --clearmodifiers Return',
    escape: 'xdotool key --clearmodifiers Escape',
    paste: 'xdotool key --clearmodifiers ctrl+v',
    select_all_del: 'xdotool key --clearmodifiers ctrl+a && sleep 0.05 && xdotool key --clearmodifiers BackSpace',
    browser_fullscreen: 'xdotool key --clearmodifiers F11',
    win_maximize: 'xdotool key --clearmodifiers alt+F10',
    zoom_out: 'xdotool key --clearmodifiers ctrl+minus',
    zoom_in: 'xdotool key --clearmodifiers ctrl+plus',
    zoom_reset: 'xdotool key --clearmodifiers ctrl+0',
    reset_input: 'xdotool mouseup 1 mouseup 2 mouseup 3 keyup Shift_L Shift_R Control_L Control_R Alt_L Alt_R'
  };
  const cmd = ACTION_MAP[action];
  if (!cmd) return res.status(400).json({ error: '不支持的快捷操作' });

  try {
    const r = await execOnce(host, `export DISPLAY='${display}'; ${cmd}`, 8000);
    if (r.code !== 0) return res.status(400).json({ error: r.stderr.trim() || '执行失败' });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message || '执行失败' });
  }
});

// ---- Vendor Static Assets (Zero External CDN, Compressed & Immutable Cache) ----
const IMMUTABLE_CACHE = 'public, max-age=31536000, immutable';
const NO_STORE_CACHE = 'no-store, no-cache, must-revalidate';

app.get('/vendor/marked.umd.js', (req, res) => {
  sendStaticAsset(req, res, path.join(NM_DIR, 'marked', 'lib', 'marked.umd.js'), 'application/javascript; charset=utf-8', IMMUTABLE_CACHE);
});
app.get('/vendor/purify.min.js', (req, res) => {
  sendStaticAsset(req, res, path.join(NM_DIR, 'dompurify', 'dist', 'purify.min.js'), 'application/javascript; charset=utf-8', IMMUTABLE_CACHE);
});
app.get('/vendor/xterm.js', (req, res) => {
  sendStaticAsset(req, res, path.join(NM_DIR, '@xterm', 'xterm', 'lib', 'xterm.js'), 'application/javascript; charset=utf-8', IMMUTABLE_CACHE);
});
app.get('/vendor/xterm.css', (req, res) => {
  sendStaticAsset(req, res, path.join(NM_DIR, '@xterm', 'xterm', 'css', 'xterm.css'), 'text/css; charset=utf-8', IMMUTABLE_CACHE);
});
app.get('/vendor/addon-fit.js', (req, res) => {
  sendStaticAsset(req, res, path.join(NM_DIR, '@xterm', 'addon-fit', 'lib', 'addon-fit.js'), 'application/javascript; charset=utf-8', IMMUTABLE_CACHE);
});
app.get('/vendor/hljs-dark.css', (req, res) => {
  sendStaticAsset(req, res, path.join(NM_DIR, 'highlight.js', 'styles', 'github-dark.min.css'), 'text/css; charset=utf-8', IMMUTABLE_CACHE);
});
app.get('/vendor/hljs-light.css', (req, res) => {
  sendStaticAsset(req, res, path.join(NM_DIR, 'highlight.js', 'styles', 'github.min.css'), 'text/css; charset=utf-8', IMMUTABLE_CACHE);
});

// Serve @novnc/novnc ES modules cleanly with Brotli/Gzip + immutable cache
const NOVNC_ROOT = path.join(NM_DIR, '@novnc', 'novnc');
app.get('/vendor/novnc/*', (req, res) => {
  const rel = String(req.params[0] || '');
  const resolved = path.resolve(NOVNC_ROOT, rel);
  if (!resolved.startsWith(NOVNC_ROOT + path.sep)) {
    return res.status(403).end('Forbidden');
  }
  const ext = path.extname(resolved).toLowerCase();
  const ct =
    ext === '.js' ? 'application/javascript; charset=utf-8'
      : ext === '.css' ? 'text/css; charset=utf-8'
        : ext === '.svg' ? 'image/svg+xml'
          : 'application/octet-stream';
  sendStaticAsset(req, res, resolved, ct, IMMUTABLE_CACHE);
});

function getAssetVersion(relFile) {
  try {
    return String(Math.trunc(fs.statSync(path.join(PUBLIC_DIR, relFile)).mtimeMs));
  } catch {
    return String(Date.now());
  }
}

function sendVersionedHtml(req, res, htmlFile) {
  const htmlPath = path.join(PUBLIC_DIR, htmlFile);
  const cssVer = getAssetVersion('styles.css');
  const appVer = getAssetVersion('app.js');
  const deskVer = getAssetVersion('desktop.js');
  const html = fs
    .readFileSync(htmlPath, 'utf8')
    .replace('/styles.css', `/styles.css?v=${cssVer}`)
    .replace('/app.js', `/app.js?v=${appVer}`)
    .replace('/desktop.js', `/desktop.js?v=${deskVer}`);
  const buf = Buffer.from(html, 'utf8');
  const enc = pickEncoding(req);
  res.setHeader('Cache-Control', NO_STORE_CACHE);
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Vary', 'Accept-Encoding');
  if (enc === 'br') {
    res.setHeader('Content-Encoding', 'br');
    return res.end(zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }));
  }
  if (enc === 'gzip') {
    res.setHeader('Content-Encoding', 'gzip');
    return res.end(zlib.gzipSync(buf, { level: 6 }));
  }
  return res.end(buf);
}

app.get(['/', '/index.html'], (req, res) => sendVersionedHtml(req, res, 'index.html'));
app.get(['/desktop', '/desktop.html'], (req, res) => sendVersionedHtml(req, res, 'desktop.html'));

app.get('/app.js', (req, res) => {
  const cache = req.query.v ? IMMUTABLE_CACHE : NO_STORE_CACHE;
  sendStaticAsset(req, res, path.join(PUBLIC_DIR, 'app.js'), 'application/javascript; charset=utf-8', cache);
});

app.get('/desktop.js', (req, res) => {
  const cache = req.query.v ? IMMUTABLE_CACHE : NO_STORE_CACHE;
  sendStaticAsset(req, res, path.join(PUBLIC_DIR, 'desktop.js'), 'application/javascript; charset=utf-8', cache);
});

app.get('/styles.css', (req, res) => {
  const cache = req.query.v ? IMMUTABLE_CACHE : NO_STORE_CACHE;
  sendStaticAsset(req, res, path.join(PUBLIC_DIR, 'styles.css'), 'text/css; charset=utf-8', cache);
});

app.use(
  express.static(PUBLIC_DIR, {
    maxAge: '1d'
  })
);

// ---- HTTP + WebSocket Server ----
const server = http.createServer(app);
const chatWss = new WebSocketServer({ noServer: true });
const termWss = new WebSocketServer({ noServer: true });
const vncWss = new WebSocketServer({ noServer: true });

// Connected chat WebSockets
const chatClients = new Set();

function broadcastChat(payload) {
  const data = JSON.stringify(payload);
  for (const ws of chatClients) {
    if (ws.readyState === 1) {
      ws.send(data);
    }
  }
}

function broadcastQueue(conversationId) {
  const queue = getQueue(conversationId);
  broadcastChat({
    type: 'queue.updated',
    conversationId,
    queue,
    queueCount: queue.length
  });
}

function enqueuePrompt(conversationId, prompt, attachments) {
  let queue = pendingQueues.get(conversationId);
  if (!queue) {
    queue = [];
    pendingQueues.set(conversationId, queue);
  }
  if (queue.length >= MAX_QUEUE_PER_CONV) {
    return null;
  }
  const item = {
    id: `q_${crypto.randomBytes(4).toString('hex')}`,
    prompt,
    attachments,
    createdAt: Date.now()
  };
  queue.push(item);
  broadcastQueue(conversationId);
  return item;
}

function shiftNextQueued(conversationId) {
  const queue = pendingQueues.get(conversationId);
  if (!queue || queue.length === 0) return null;
  const next = queue.shift();
  if (queue.length === 0) {
    pendingQueues.delete(conversationId);
  }
  broadcastQueue(conversationId);
  return next;
}

function summarizeInterruptedTurn(finalState) {
  const parts = [];
  if (Array.isArray(finalState?.tools) && finalState.tools.length > 0) {
    const tLines = finalState.tools.slice(0, 5).map((t) => `- ${t.name || 'Tool'}: ${String(t.title || '').slice(0, 100)}`);
    parts.push(`已执行工具：\n${tLines.join('\n')}`);
  }
  if (finalState?.content && finalState.content.trim()) {
    parts.push(`已输出内容：\n${finalState.content.trim()}`);
  }
  return parts.join('\n\n');
}

function triggerSteer(conversationId, prompt, attachments, originWs = null) {
  const run = activeRuns.get(conversationId);
  if (!run) {
    // Active turn already ended right before steer arrived -> start directly!
    return startAgentTurn(conversationId, prompt, attachments, originWs, { isSteer: true });
  }
  run.pendingSteer = { prompt, attachments, originWs };
  broadcastChat({
    type: 'turn.steering',
    conversationId,
    messageId: run.messageId
  });
  run.handle.abort();
  return true;
}

function startAgentTurn(conversationId, text, safeAttachments, originWs = null, opts = {}) {
  const conv = store.getConversation(conversationId);
  if (!conv) {
    originWs?.send(JSON.stringify({ type: 'error', conversationId, error: '对话不存在' }));
    return false;
  }

  const hostConfig = store.getHost(conv.hostId);
  if (!hostConfig) {
    originWs?.send(JSON.stringify({ type: 'error', conversationId, error: '关联主机不存在' }));
    return false;
  }

  const isSteer = Boolean(opts.isSteer);
  const turnAgent = conv.agent || 'codex';
  const turnModel = conv.options?.model || '';
  const historySnapshot = conv.messages.slice();
  const handoffState = store.getHandoffState(conv, historySnapshot.length);
  const handoff = buildHandoffContext({
    conversation: conv,
    historyMessages: historySnapshot,
    handoffState
  });
  const steerText = isSteer && isAiAgent(turnAgent)
    ? buildSteerPrefix(opts.interruptedSummary || '')
    : '';

  const userMsg = store.appendMessage(conversationId, {
    role: 'user',
    steered: isSteer,
    content: text,
    attachments: safeAttachments,
    status: 'done'
  });

  const assistantMsg = store.appendMessage(conversationId, {
    role: 'assistant',
    agent: turnAgent,
    model: turnModel || undefined,
    handoff: handoff?.meta || null,
    steered: isSteer,
    content: '',
    thinking: '',
    tools: [],
    files: [],
    error: '',
    status: 'streaming'
  });

  broadcastChat({
    type: 'turn.started',
    conversationId,
    title: conv.title,
    userMessage: userMsg,
    assistantMessage: assistantMsg,
    queueCount: getQueue(conversationId).length
  });

  let lastEmit = 0;
  let pendingTimer = null;
  let latestState = null;

  const flushUpdate = () => {
    if (!latestState) return;
    lastEmit = Date.now();
    if (latestState.remoteSessionId && latestState.remoteSessionId !== conv.remoteSessionId && conv.agent === turnAgent) {
      store.updateConversation(conversationId, { remoteSessionId: latestState.remoteSessionId });
    }
    store.updateMessage(conversationId, assistantMsg.id, {
      content: latestState.content,
      thinking: latestState.thinking,
      tools: latestState.tools,
      files: latestState.files || [],
      error: latestState.error,
      usage: latestState.usage,
      status: 'streaming'
    });
    broadcastChat({
      type: 'turn.update',
      conversationId,
      messageId: assistantMsg.id,
      remoteSessionId: latestState.remoteSessionId || conv.remoteSessionId,
      ...latestState
    });
  };

  const handle = runAgentTurn({
    hostConfig,
    conversation: conv,
    prompt: text,
    attachments: safeAttachments,
    handoffText: handoff?.text || '',
    steerText,
    onUpdate(st) {
      latestState = st;
      const now = Date.now();
      if (now - lastEmit >= 70) {
        if (pendingTimer) {
          clearTimeout(pendingTimer);
          pendingTimer = null;
        }
        flushUpdate();
      } else if (!pendingTimer) {
        pendingTimer = setTimeout(() => {
          pendingTimer = null;
          flushUpdate();
        }, 70);
      }
    },
    onComplete(finalState) {
      if (pendingTimer) {
        clearTimeout(pendingTimer);
        pendingTimer = null;
      }
      const currentRun = activeRuns.get(conversationId);
      const steerReq = currentRun?.pendingSteer || null;
      activeRuns.delete(conversationId);

      // If this turn was intentionally interrupted by a user Steer, mark it cleanly as 'steered'
      const resolvedStatus = steerReq ? 'steered' : finalState.status;
      const resolvedError = steerReq ? '' : finalState.error;

      const effectiveSessionId =
        finalState.remoteSessionId ||
        handoffState.resumeSessionId ||
        (conv.agent === turnAgent ? conv.remoteSessionId : null);

      if (isAiAgent(turnAgent) && effectiveSessionId) {
        if (resolvedStatus === 'done' || (finalState.content && finalState.content.trim())) {
          store.markAgentSynced(conversationId, turnAgent, effectiveSessionId, conv.messages.length);
        } else if (conv.agent === turnAgent) {
          store.updateConversation(conversationId, { remoteSessionId: effectiveSessionId });
        }
      }

      const saved = store.updateMessage(conversationId, assistantMsg.id, {
        content: finalState.content,
        thinking: finalState.thinking,
        tools: finalState.tools,
        files: finalState.files || [],
        error: resolvedError,
        usage: finalState.usage,
        exitCode: finalState.exitCode,
        status: resolvedStatus
      });

      store.markTurnFinished(conversationId, resolvedStatus);

      const queueBeforeDispatch = getQueue(conversationId);
      const willAutoDispatch = !steerReq && resolvedStatus === 'done' && queueBeforeDispatch.length > 0;

      broadcastChat({
        type: 'turn.completed',
        conversationId,
        message: saved,
        remoteSessionId: effectiveSessionId || conv.remoteSessionId,
        handoffState: store.getHandoffState(conv),
        queueCount: queueBeforeDispatch.length,
        steeringNext: Boolean(steerReq),
        lastTurnStatus: conv.lastTurnStatus,
        lastTurnAt: conv.lastTurnAt
      });

      if (steerReq) {
        const interruptedSummary = summarizeInterruptedTurn(finalState);
        setImmediate(() => {
          if (!activeRuns.has(conversationId) && store.getConversation(conversationId)) {
            startAgentTurn(conversationId, steerReq.prompt, steerReq.attachments, steerReq.originWs, {
              isSteer: true,
              interruptedSummary
            });
          }
        });
        return;
      }

      // Automatically dispatch the next queued prompt when a turn completes normally
      if (willAutoDispatch) {
        const next = shiftNextQueued(conversationId);
        if (next) {
          setImmediate(() => {
            if (!activeRuns.has(conversationId) && store.getConversation(conversationId)) {
              startAgentTurn(conversationId, next.prompt, next.attachments, null);
            }
          });
        }
      }
    }
  });

  activeRuns.set(conversationId, { handle, messageId: assistantMsg.id, pendingSteer: null });
  return true;
}

server.on('upgrade', (req, socket, head) => {
  if (!isAuthenticated(req)) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
    return;
  }

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname === '/ws/chat') {
    chatWss.handleUpgrade(req, socket, head, (ws) => {
      chatWss.emit('connection', ws, req);
    });
  } else if (url.pathname === '/ws/terminal') {
    termWss.handleUpgrade(req, socket, head, (ws) => {
      termWss.emit('connection', ws, req, url);
    });
  } else if (url.pathname === '/ws/vnc') {
    vncWss.handleUpgrade(req, socket, head, (ws) => {
      vncWss.emit('connection', ws, req, url);
    });
  } else {
    socket.destroy();
  }
});

// ---- Chat WebSocket ----
chatWss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  chatClients.add(ws);

  ws.on('close', () => {
    chatClients.delete(ws);
  });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString('utf8'));
    } catch {
      return;
    }

    if (msg.type === 'ping') {
      ws.isAlive = true;
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
      return;
    }

    if (msg.type === 'abort') {
      const run = activeRuns.get(msg.conversationId);
      if (run) {
        run.handle.abort();
      }
      return;
    }

    if (msg.type === 'conversation.read') {
      const convId = msg.conversationId;
      if (!convId) return;
      const conv = store.markConversationRead(convId);
      if (conv) {
        broadcastChat({
          type: 'conversation.read',
          conversationId: conv.id,
          lastReadAt: conv.lastReadAt
        });
      }
      return;
    }

    if (msg.type === 'queue.remove') {
      const { conversationId, itemId } = msg;
      const queue = pendingQueues.get(conversationId);
      if (queue && itemId) {
        const idx = queue.findIndex((x) => x.id === itemId);
        if (idx !== -1) {
          queue.splice(idx, 1);
          if (queue.length === 0) pendingQueues.delete(conversationId);
          broadcastQueue(conversationId);
        }
      }
      return;
    }

    if (msg.type === 'queue.clear') {
      const { conversationId } = msg;
      if (conversationId && pendingQueues.has(conversationId)) {
        pendingQueues.delete(conversationId);
        broadcastQueue(conversationId);
      }
      return;
    }

    if (msg.type === 'queue.run_next') {
      const { conversationId } = msg;
      if (!conversationId || activeRuns.has(conversationId)) return;
      const next = shiftNextQueued(conversationId);
      if (next) {
        startAgentTurn(conversationId, next.prompt, next.attachments, ws);
      }
      return;
    }

    if (msg.type === 'queue.steer') {
      const { conversationId, itemId } = msg;
      const queue = pendingQueues.get(conversationId);
      if (!queue || !itemId) return;
      const idx = queue.findIndex((x) => x.id === itemId);
      if (idx === -1) return;
      const [item] = queue.splice(idx, 1);
      if (queue.length === 0) pendingQueues.delete(conversationId);
      broadcastQueue(conversationId);
      triggerSteer(conversationId, item.prompt, item.attachments || [], ws);
      return;
    }

    if (msg.type === 'steer') {
      const { conversationId, prompt, attachments } = msg;
      const text = String(prompt || '').trim();
      const safeAttachments = Array.isArray(attachments)
        ? attachments.filter((a) => a && a.path && a.name).slice(0, 12)
        : [];
      if (!conversationId || (!text && safeAttachments.length === 0)) return;
      triggerSteer(conversationId, text, safeAttachments, ws);
      return;
    }

    if (msg.type === 'send') {
      const { conversationId, prompt, attachments } = msg;
      const text = String(prompt || '').trim();
      const safeAttachments = Array.isArray(attachments)
        ? attachments.filter((a) => a && a.path && a.name).slice(0, 12)
        : [];
      if (!conversationId || (!text && safeAttachments.length === 0)) return;

      if (activeRuns.has(conversationId)) {
        const queued = enqueuePrompt(conversationId, text, safeAttachments);
        if (!queued) {
          ws.send(JSON.stringify({ type: 'error', conversationId, error: `追问队列已满（最多 ${MAX_QUEUE_PER_CONV} 条）` }));
        }
        return;
      }

      startAgentTurn(conversationId, text, safeAttachments, ws);
    }
  });
});

// ---- Interactive Terminal WebSocket ----
termWss.on('connection', async (ws, _req, url) => {
  const hostId = url.searchParams.get('hostId');
  const cwd = url.searchParams.get('cwd') || '';
  const cols = Number(url.searchParams.get('cols')) || 80;
  const rows = Number(url.searchParams.get('rows')) || 24;

  const hostConfig = store.getHost(hostId);
  if (!hostConfig) {
    ws.send(JSON.stringify({ type: 'error', error: '主机不存在' }));
    ws.close();
    return;
  }

  let shell = null;
  try {
    ws.send(JSON.stringify({ type: 'status', message: `正在连接 ${hostConfig.name}...` }));
    shell = await openPtyShell(hostConfig, {
      cols,
      rows,
      cwd,
      onData(data) {
        if (ws.readyState === 1) {
          ws.send(JSON.stringify({ type: 'output', data }));
        }
      },
      onClose() {
        if (ws.readyState === 1) {
          ws.send(JSON.stringify({ type: 'exit' }));
          ws.close();
        }
      },
      onError(err) {
        if (ws.readyState === 1) {
          ws.send(JSON.stringify({ type: 'error', error: err.message || '终端连接异常' }));
        }
      }
    });
    if (ws.readyState === 1) {
      ws.send(JSON.stringify({ type: 'ready' }));
    }
  } catch (err) {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify({ type: 'error', error: err.message || 'SSH 连接失败' }));
      ws.close();
    }
    return;
  }

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString('utf8'));
    } catch {
      return;
    }
    if (msg.type === 'ping') {
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
      return;
    }
    if (msg.type === 'input' && typeof msg.data === 'string') {
      shell?.write(msg.data);
    } else if (msg.type === 'resize') {
      shell?.resize(Number(msg.cols) || 80, Number(msg.rows) || 24);
    }
  });

  ws.on('close', () => {
    shell?.close();
  });
});

// ---- VNC WebSocket-to-TCP Bridge (Local & SSH Tunnel) ----
vncWss.on('connection', async (ws, _req, url) => {
  const hostId = url.searchParams.get('hostId') || 'local-default';
  const rawPort = Number(url.searchParams.get('port')) || 5901;
  const vncPort = Math.min(65535, Math.max(1024, rawPort));
  const hostConfig = store.getHost(hostId) || store.listHosts()[0];

  if (!hostConfig) {
    ws.close(1008, 'Host not found');
    return;
  }

  let closed = false;
  let tcp = null;
  let sshConn = null;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    try { tcp?.destroy(); } catch {}
    try { sshConn?.end(); } catch {}
    try { if (ws.readyState === 1 || ws.readyState === 0) ws.close(); } catch {}
  };

  const attachStream = (stream) => {
    tcp = stream;
    stream.on('data', (chunk) => {
      if (ws.readyState === 1) {
        ws.send(chunk, { binary: true });
      }
    });
    stream.on('error', () => cleanup());
    stream.on('close', () => cleanup());

    ws.on('message', (data) => {
      if (closed) return;
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
      try { stream.write(buf); } catch {}
    });
    ws.on('close', cleanup);
    ws.on('error', cleanup);
  };

  if (hostConfig.type === 'local') {
    const sock = net.connect({ host: '127.0.0.1', port: vncPort });
    sock.setNoDelay(true);
    attachStream(sock);
    return;
  }

  // Remote SSH host: tunnel to remote 127.0.0.1:<vncPort>
  try {
    sshConn = await connectSSH(hostConfig);
    if (closed) {
      sshConn.end();
      return;
    }
    sshConn.forwardOut('127.0.0.1', 0, '127.0.0.1', vncPort, (err, stream) => {
      if (err) {
        cleanup();
        return;
      }
      attachStream(stream);
    });
    sshConn.on('error', cleanup);
    sshConn.on('close', cleanup);
  } catch {
    cleanup();
  }
});

// Periodic server-side WS keepalive ping (detects silent NAT/mobile drops)
setInterval(() => {
  for (const ws of chatClients) {
    if (ws.isAlive === false) {
      try { ws.terminate(); } catch {}
      continue;
    }
    ws.isAlive = false;
    try { ws.ping(); } catch {}
  }
}, 25000).unref();

server.listen(PORT, HOST, () => {
  const displayHost = HOST === '0.0.0.0' ? 'localhost' : HOST;
  console.log(`\n🚀 SSH AI Chat 已启动: http://${displayHost}:${PORT} (实际监听: ${HOST}:${PORT})`);
  console.log(`🔒 访问密码保护: ${APP_PASSWORD ? '已开启 (APP_PASSWORD)' : '未开启（可设置环境变量 APP_PASSWORD 开启）'}`);
  if (!APP_PASSWORD && (HOST === '0.0.0.0' || HOST === '::')) {
    console.warn(`⚠️  [安全警告] 当前显式监听 ${HOST} 且未设置 APP_PASSWORD，任何可达客户端均可直接访问本机与已配置 SSH 主机！建议设置 APP_PASSWORD 或改回 HOST=127.0.0.1。`);
  }
  console.log('');
});
