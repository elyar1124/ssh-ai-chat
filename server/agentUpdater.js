import { AGENT_REGISTRY, getAgentDef } from './agentRegistry.js';
import { testHost, execStream } from './sshManager.js';

const NPM_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const npmVersionCache = new Map(); // pkg -> { ts, version, error }

export function extractSemver(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/);
  return m ? m[1] : '';
}

export function compareSemver(a, b) {
  const sa = extractSemver(a);
  const sb = extractSemver(b);
  if (!sa || !sb) return null;

  const [mainA, preA = ''] = sa.split('-', 2);
  const [mainB, preB = ''] = sb.split('-', 2);
  const pa = mainA.split('.').map((n) => Number(n) || 0);
  const pb = mainB.split('.').map((n) => Number(n) || 0);

  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  if (preA === preB) return 0;
  if (!preA && preB) return 1;
  if (preA && !preB) return -1;
  return preA < preB ? -1 : 1;
}

async function fetchNpmLatestVersion(pkgName, { forceRefresh = false } = {}) {
  if (!pkgName) return { version: '', error: null };
  const cached = npmVersionCache.get(pkgName);
  if (!forceRefresh && cached && Date.now() - cached.ts < NPM_CACHE_TTL_MS) {
    return { version: cached.version, error: cached.error };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const encoded = encodeURIComponent(pkgName).replace('%40', '@');
    const res = await fetch(`https://registry.npmjs.org/${encoded}/latest`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    const version = extractSemver(data?.version || '');
    npmVersionCache.set(pkgName, { ts: Date.now(), version, error: null });
    return { version, error: null };
  } catch (err) {
    const error = err?.name === 'AbortError' ? '检查超时' : (err?.message || '检查失败');
    // Only cache transient errors briefly (2 minutes)
    npmVersionCache.set(pkgName, {
      ts: Date.now() - NPM_CACHE_TTL_MS + 120_000,
      version: cached?.version || '',
      error
    });
    return { version: cached?.version || '', error };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchAllLatestVersions({ forceRefresh = false } = {}) {
  const entries = await Promise.all(
    AGENT_REGISTRY.filter((a) => a.isAi && a.npmPackage).map(async (a) => {
      const res = await fetchNpmLatestVersion(a.npmPackage, { forceRefresh });
      return [a.id, res];
    })
  );
  return Object.fromEntries(entries);
}

export function resolveAgentActionCommand(agentDef, detectedInfo = {}, action = 'update') {
  if (!agentDef || !agentDef.isAi) return null;

  if (action === 'install') {
    if (agentDef.installCmd) return agentDef.installCmd;
    if (agentDef.npmPackage) return `npm install -g ${agentDef.npmPackage}@latest --include=optional`;
    return null;
  }

  // Update strategy based on detected installation method
  const method = detectedInfo?.installMethod || '';
  if (method === 'npm' && agentDef.npmPackage) {
    return `npm install -g ${agentDef.npmPackage}@latest --include=optional`;
  }
  if (method === 'bun' && agentDef.npmPackage) {
    return `bun add -g ${agentDef.npmPackage}@latest`;
  }
  if (agentDef.selfUpdateCmd) {
    return agentDef.selfUpdateCmd;
  }
  if (agentDef.npmPackage) {
    return `npm install -g ${agentDef.npmPackage}@latest --include=optional`;
  }
  return null;
}

export async function checkHostAgentStatus(hostConfig, { forceRefresh = false, busyAgentCounts = {} } = {}) {
  const [probe, latestMap] = await Promise.all([
    testHost(hostConfig),
    fetchAllLatestVersions({ forceRefresh })
  ]);

  const items = AGENT_REGISTRY.map((def) => {
    const det = probe.agents?.[def.id] || {
      installed: !def.isAi,
      path: '',
      realPath: '',
      installMethod: def.isAi ? '' : 'system',
      version: ''
    };
    const currentSemver = extractSemver(det.version);
    const latestInfo = latestMap[def.id] || { version: '', error: null };
    const latestSemver = latestInfo.version || '';
    const cmp = def.isAi && det.installed && currentSemver && latestSemver
      ? compareSemver(currentSemver, latestSemver)
      : null;

    const hasUpdate = cmp === -1;
    const isUpToDate = cmp === 0 || cmp === 1;
    const updateCmd = resolveAgentActionCommand(def, det, 'update');
    const installCmd = resolveAgentActionCommand(def, det, 'install');

    return {
      id: def.id,
      name: def.name,
      shortName: def.shortName,
      isAi: def.isAi,
      accent: def.accent,
      description: def.description,
      npmPackage: def.npmPackage || null,
      installed: Boolean(det.installed),
      path: det.path || '',
      installMethod: det.installMethod || '',
      versionRaw: det.version || '',
      currentVersion: currentSemver || det.version || '',
      latestVersion: latestSemver,
      checkError: latestInfo.error || null,
      hasUpdate,
      isUpToDate,
      selfUpdateOnly: Boolean(def.isAi && !def.npmPackage && def.selfUpdateCmd),
      canUpdate: Boolean(def.isAi && det.installed && updateCmd),
      canInstall: Boolean(def.isAi && !det.installed && installCmd),
      updateCommand: updateCmd,
      installCommand: installCmd,
      busyCount: Number(busyAgentCounts[def.id]) || 0
    };
  });

  const installedAiCount = items.filter((a) => a.isAi && a.installed).length;
  const updatableCount = items.filter((a) => a.isAi && a.installed && a.hasUpdate).length;

  return {
    checkedAt: Date.now(),
    latencyMs: probe.latencyMs,
    uname: probe.uname,
    probeAgents: probe.agents || {},
    agents: items,
    summary: {
      installedAiCount,
      updatableCount
    }
  };
}

export function runAgentUpdateStream(hostConfig, { agentId, action = 'update', detectedInfo = null, onLog, onComplete }) {
  const def = getAgentDef(agentId);
  if (!def || !def.isAi) {
    throw new Error(`不支持更新该 Agent: ${agentId}`);
  }
  const rawCmd = resolveAgentActionCommand(def, detectedInfo, action);
  if (!rawCmd) {
    throw new Error(`${def.name} 暂不支持自动${action === 'install' ? '安装' : '更新'}`);
  }

  const fullCmd = [
    'export PATH="$HOME/.local/bin:$HOME/.npm-global/bin:$HOME/.bun/bin:$HOME/.volta/bin:/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:$PATH"',
    '[ -d "$HOME/.nvm/versions/node" ] && for _v in $(ls -1 "$HOME/.nvm/versions/node" 2>/dev/null); do [ -d "$HOME/.nvm/versions/node/$_v/bin" ] && PATH="$HOME/.nvm/versions/node/$_v/bin:$PATH"; done',
    '[ -f "$HOME/.profile" ] && . "$HOME/.profile" 2>/dev/null || true',
    '[ -f "$HOME/.zprofile" ] && . "$HOME/.zprofile" 2>/dev/null || true',
    'if [ "$(uname -s 2>/dev/null)" = "Darwin" ] && [ -z "${https_proxy:-}${HTTPS_PROXY:-}${all_proxy:-}${ALL_PROXY:-}" ]; then eval "$(scutil --proxy 2>/dev/null | awk \'/HTTPEnable/{he=$3} /HTTPProxy/{hp=$3} /HTTPPort/{hpt=$3} /HTTPSEnable/{se=$3} /HTTPSProxy/{sp=$3} /HTTPSPort/{spt=$3} /SOCKSEnable/{ke=$3} /SOCKSProxy/{kp=$3} /SOCKSPort/{kpt=$3} END{if(he==1&&hp&&hpt) printf "export http_proxy=http://%s:%s HTTP_PROXY=http://%s:%s; ",hp,hpt,hp,hpt; if(se==1&&sp&&spt) printf "export https_proxy=http://%s:%s HTTPS_PROXY=http://%s:%s; ",sp,spt,sp,spt; if(ke==1&&kp&&kpt) printf "export all_proxy=socks5://%s:%s ALL_PROXY=socks5://%s:%s; ",kp,kpt,kp,kpt}\')"; fi',
    rawCmd
  ].join('; ');

  const handle = execStream(hostConfig, fullCmd, {
    onStdout: (chunk) => onLog?.(chunk, 'stdout'),
    onStderr: (chunk) => onLog?.(chunk, 'stderr'),
    onError: (err) => {
      onComplete?.({ ok: false, exitCode: 1, error: err.message || String(err), command: rawCmd });
    },
    onClose: (code, aborted) => {
      onComplete?.({
        ok: !aborted && code === 0,
        exitCode: code,
        aborted: Boolean(aborted),
        error: aborted ? '已中止' : (code !== 0 ? `命令退出码 ${code}` : ''),
        command: rawCmd
      });
    }
  });

  return { handle, command: rawCmd };
}
