/**
 * Central Agent Registry for SSH AI Chat.
 * Defines all built-in CLI coding agents, their detection metadata,
 * skills directories, model/effort capabilities, and defaults.
 */

export const AGENT_REGISTRY = [
  {
    id: 'agy',
    name: 'Antigravity',
    shortName: 'AGY',
    binary: 'agy',
    versionArgs: ['--version'],
    isAi: true,
    supportsModel: true,
    supportsEffort: true,
    supportsHandoff: true,
    supportsSkills: true,
    skillsRelDir: '.gemini/config/skills',
    accent: 'accent',
    description: 'Google Antigravity CLI Agent（内置多模型与工具流）',
    defaultEfforts: ['low', 'medium', 'high', 'max'],
    npmPackage: null,
    selfUpdateCmd: 'agy update',
    installCmd: null
  },
  {
    id: 'codex',
    name: 'Codex',
    shortName: 'Codex',
    binary: 'codex',
    versionArgs: ['--version'],
    isAi: true,
    supportsModel: true,
    supportsEffort: true,
    supportsHandoff: true,
    supportsSkills: true,
    skillsRelDir: '.codex/skills',
    accent: 'emerald',
    description: 'OpenAI Codex CLI Agent（支持沙箱与推理强度）',
    defaultEfforts: ['low', 'medium', 'high', 'xhigh'],
    npmPackage: '@openai/codex',
    selfUpdateCmd: null,
    installCmd: 'npm install -g @openai/codex@latest'
  },
  {
    id: 'claude',
    name: 'Claude Code',
    shortName: 'Claude',
    binary: 'claude',
    versionArgs: ['--version'],
    isAi: true,
    supportsModel: true,
    supportsEffort: true,
    supportsHandoff: true,
    supportsSkills: true,
    skillsRelDir: '.claude/skills',
    accent: 'amber',
    description: 'Anthropic Claude Code CLI（stream-json + 会话续接）',
    defaultEfforts: ['low', 'medium', 'high', 'max'],
    npmPackage: '@anthropic-ai/claude-code',
    selfUpdateCmd: 'claude update',
    installCmd: 'npm install -g @anthropic-ai/claude-code@latest'
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    shortName: 'OpenCode',
    binary: 'opencode',
    versionArgs: ['--version'],
    isAi: true,
    supportsModel: true,
    supportsEffort: true,
    supportsHandoff: true,
    supportsSkills: true,
    skillsRelDir: '.config/opencode/skills',
    accent: 'sky',
    description: '开源多模型 Coding Agent（DeepSeek / OpenRouter / Ollama 等）',
    defaultEfforts: ['low', 'medium', 'high', 'max'],
    npmPackage: 'opencode-ai',
    selfUpdateCmd: 'opencode upgrade',
    installCmd: 'npm install -g opencode-ai@latest'
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    shortName: 'Gemini',
    binary: 'gemini',
    versionArgs: ['--version'],
    isAi: true,
    supportsModel: true,
    supportsEffort: false,
    supportsHandoff: true,
    supportsSkills: true,
    skillsRelDir: '.gemini/skills',
    accent: 'accent',
    description: 'Google 开源 Gemini CLI Agent（stream-json + YOLO/沙箱模式）',
    defaultEfforts: [],
    npmPackage: '@google/gemini-cli',
    selfUpdateCmd: null,
    installCmd: 'npm install -g @google/gemini-cli@latest'
  },
  {
    id: 'shell',
    name: 'Shell',
    shortName: 'Shell',
    binary: 'bash',
    versionArgs: [],
    isAi: false,
    supportsModel: false,
    supportsEffort: false,
    supportsHandoff: false,
    supportsSkills: false,
    skillsRelDir: null,
    accent: 'neutral',
    description: '直接通过 SSH 在当前目录执行 Bash 命令',
    defaultEfforts: []
  }
];

export const AGENT_MAP = Object.fromEntries(AGENT_REGISTRY.map((a) => [a.id, a]));
export const VALID_AGENT_IDS = AGENT_REGISTRY.map((a) => a.id);
export const AI_AGENT_IDS = AGENT_REGISTRY.filter((a) => a.isAi).map((a) => a.id);
export const SKILL_AGENT_IDS = AGENT_REGISTRY.filter((a) => a.supportsSkills).map((a) => a.id);

export function getAgentDef(id) {
  return AGENT_MAP[id] || null;
}

export function isValidAgent(id) {
  return Boolean(AGENT_MAP[id]);
}

export function isAiAgent(id) {
  return Boolean(AGENT_MAP[id]?.isAi);
}

export function agentDisplayName(id) {
  return AGENT_MAP[id]?.name || String(id || 'Codex');
}

export function parseEnvEnabledAgents() {
  const raw = String(process.env.ENABLED_AGENTS || '').trim();
  if (!raw) return null;
  const list = raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((id) => isValidAgent(id));
  if (list.length === 0) return null;
  if (!list.includes('shell')) list.push('shell');
  return Array.from(new Set(list));
}

export function normalizeEnabledAgents(input) {
  if (!Array.isArray(input) || input.length === 0) return null;
  const clean = [];
  for (const raw of input) {
    const id = String(raw || '').trim().toLowerCase();
    if (isValidAgent(id) && !clean.includes(id)) {
      clean.push(id);
    }
  }
  return clean.length > 0 ? clean : null;
}
