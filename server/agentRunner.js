import { execStream } from './sshManager.js';
import { detectOutputFiles } from './fileManager.js';
import { agentDisplayName, isAiAgent } from './agentRegistry.js';

function shellSingleQuote(str) {
  return `'${String(str).replace(/'/g, "'\\''")}'`;
}

function envPrelude(cwd) {
  const parts = [
    'export PATH="$HOME/.local/bin:$HOME/.npm-global/bin:$HOME/.bun/bin:$HOME/.volta/bin:/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:$PATH"',
    '[ -d "$HOME/.nvm/versions/node" ] && for _v in $(ls -1 "$HOME/.nvm/versions/node" 2>/dev/null); do [ -d "$HOME/.nvm/versions/node/$_v/bin" ] && PATH="$HOME/.nvm/versions/node/$_v/bin:$PATH"; done',
    '[ -f "$HOME/.profile" ] && . "$HOME/.profile" 2>/dev/null || true',
    '[ -f "$HOME/.zprofile" ] && . "$HOME/.zprofile" 2>/dev/null || true',
    'if [ "$(uname -s 2>/dev/null)" = "Darwin" ] && [ -z "${https_proxy:-}${HTTPS_PROXY:-}${all_proxy:-}${ALL_PROXY:-}" ]; then eval "$(scutil --proxy 2>/dev/null | awk \'/HTTPEnable/{he=$3} /HTTPProxy/{hp=$3} /HTTPPort/{hpt=$3} /HTTPSEnable/{se=$3} /HTTPSProxy/{sp=$3} /HTTPSPort/{spt=$3} /SOCKSEnable/{ke=$3} /SOCKSProxy/{kp=$3} /SOCKSPort/{kpt=$3} END{if(he==1&&hp&&hpt) printf "export http_proxy=http://%s:%s HTTP_PROXY=http://%s:%s; ",hp,hpt,hp,hpt; if(se==1&&sp&&spt) printf "export https_proxy=http://%s:%s HTTPS_PROXY=http://%s:%s; ",sp,spt,sp,spt; if(ke==1&&kp&&kpt) printf "export all_proxy=socks5://%s:%s ALL_PROXY=socks5://%s:%s; ",kp,kpt,kp,kpt}\')"; fi'
  ];
  if (cwd && cwd !== '~') {
    parts.push(`cd ${shellSingleQuote(cwd)} 2>/dev/null || true`);
  } else {
    parts.push('cd "$HOME" 2>/dev/null || true');
  }
  return parts.join('; ');
}

function enrichPromptWithAttachments(prompt, attachments = []) {
  if (!Array.isArray(attachments) || attachments.length === 0) return prompt;
  const lines = attachments.map(
    (a) => `- ${a.name} (${a.isImage ? '图片' : '文件'}): ${a.path}`
  );
  const header = `[用户已上传以下文件到远端主机，请直接读取或处理]\n${lines.join('\n')}`;
  return prompt ? `${header}\n\n${prompt}` : header;
}

const MAX_HANDOFF_CHARS = 12000;

function clipText(str, maxLen) {
  const s = String(str || '').trim();
  if (!s || s.length <= maxLen) return s;
  const headLen = Math.floor(maxLen * 0.65);
  const tailLen = Math.max(0, maxLen - headLen - 28);
  const omitted = s.length - headLen - tailLen;
  return `${s.slice(0, headLen)}\n...[已省略 ${omitted} 字符]...\n${tailLen > 0 ? s.slice(-tailLen) : ''}`;
}

function formatMessageForHandoff(msg, fallbackAgent) {
  if (msg.role === 'user') {
    const lines = ['[用户]'];
    if (msg.content && msg.content.trim()) {
      lines.push(clipText(msg.content, 2200));
    }
    if (Array.isArray(msg.attachments) && msg.attachments.length > 0) {
      const attLines = msg.attachments
        .filter((a) => a && a.path)
        .map((a) => `- 上传${a.isImage ? '图片' : '文件'}: ${a.name || a.path} (${a.path})`);
      if (attLines.length) lines.push(attLines.join('\n'));
    }
    return lines.join('\n');
  }

  const msgAgent = msg.agent || fallbackAgent || 'codex';
  const lines = [`[${agentDisplayName(msgAgent)}]`];

  if (Array.isArray(msg.tools) && msg.tools.length > 0) {
    const toolLines = msg.tools.slice(0, 6).map((t) => {
      const name = t.name || 'Tool';
      const detail = name === 'File Change' && t.input
        ? clipText(String(t.input).replace(/\s+/g, ' '), 200)
        : clipText(String(t.title || t.input || '').replace(/\s+/g, ' '), 140);
      const st = t.status && t.status !== 'done' ? ` [${t.status}]` : '';
      return `- 工具 ${name}: ${detail}${st}`;
    });
    if (msg.tools.length > 6) {
      toolLines.push(`- ... 其余 ${msg.tools.length - 6} 次工具调用`);
    }
    lines.push(toolLines.join('\n'));
  }

  if (msg.content && msg.content.trim()) {
    const limit = msgAgent === 'shell' ? 1400 : 2800;
    lines.push(clipText(msg.content, limit));
  }

  if (msg.error && msg.error.trim() && !msg.content?.trim()) {
    lines.push(`[执行错误: ${clipText(msg.error, 400)}]`);
  }

  if (Array.isArray(msg.files) && msg.files.length > 0) {
    const fileLines = msg.files
      .filter((f) => f && f.path)
      .slice(0, 8)
      .map((f) => `- 产物文件: ${f.name || f.path} (${f.path})`);
    if (fileLines.length) lines.push(fileLines.join('\n'));
  }

  return lines.join('\n');
}

/**
 * Build a budget-bounded cross-agent handoff prompt from conversation history.
 * Returns { text, meta } or null if no handoff is needed.
 */
export function buildHandoffContext({ conversation, historyMessages, handoffState }) {
  if (!handoffState || !handoffState.needed) return null;
  const targetAgent = conversation?.agent || 'codex';
  if (!isAiAgent(targetAgent)) return null;

  const list = Array.isArray(historyMessages) ? historyMessages : [];
  const slice = list.slice(Math.max(0, Number(handoffState.fromIndex) || 0));

  const meaningful = slice.filter((m) => {
    if (!m) return false;
    if (m.role === 'user') {
      return Boolean((m.content && m.content.trim()) || (m.attachments && m.attachments.length > 0));
    }
    return Boolean(
      (m.content && m.content.trim()) ||
      (m.tools && m.tools.length > 0) ||
      (m.files && m.files.length > 0)
    );
  });

  if (meaningful.length === 0) return null;

  const fromAgentSet = new Set();
  const fileMap = new Map();

  for (const m of meaningful) {
    if (m.role === 'assistant') {
      const a = m.agent || 'codex';
      if (a !== targetAgent || handoffState.mode === 'full') {
        fromAgentSet.add(a);
      }
    }
    if (Array.isArray(m.attachments)) {
      for (const a of m.attachments) {
        if (a?.path) fileMap.set(a.path, a.name || a.path);
      }
    }
    if (Array.isArray(m.files)) {
      for (const f of m.files) {
        if (f?.path) fileMap.set(f.path, f.name || f.path);
      }
    }
  }

  const fromAgents = Array.from(fromAgentSet);
  const sameAgentRecovery = fromAgents.length === 0;
  const fromLabel = fromAgents.length
    ? fromAgents.map(agentDisplayName).join(' / ')
    : agentDisplayName(targetAgent);

  const formatted = meaningful.map((m) => formatMessageForHandoff(m, fromAgents[0] || 'codex'));

  // Pack from newest to oldest within MAX_HANDOFF_CHARS budget
  const selected = [];
  let used = 0;
  let firstSelectedIdx = formatted.length;

  for (let i = formatted.length - 1; i >= 0; i--) {
    const block = formatted[i];
    const cost = block.length + 2;
    if (selected.length > 0 && used + cost > MAX_HANDOFF_CHARS) {
      break;
    }
    selected.push(block);
    used += cost;
    firstSelectedIdx = i;
  }
  selected.reverse();

  // For full handoff, preserve the original user goal if it fell outside the sliding window
  const headerBlocks = [];
  if (firstSelectedIdx > 0) {
    if (handoffState.mode === 'full') {
      const firstUserIdx = meaningful.findIndex((m) => m.role === 'user');
      if (firstUserIdx !== -1 && firstUserIdx < firstSelectedIdx) {
        const goalText = clipText(meaningful[firstUserIdx].content || '', 900);
        if (goalText) {
          headerBlocks.push(`[原始任务目标]\n${goalText}`);
        }
      }
    }
    const omittedCount = firstSelectedIdx;
    headerBlocks.push(`...（此前省略 ${omittedCount} 条较早记录）...`);
  }

  const fileEntries = Array.from(fileMap.entries()).slice(-10);
  const fileSection = fileEntries.length > 0
    ? `\n\n[会话涉及的远端文件]\n${fileEntries.map(([p, name]) => `- ${name}: ${p}`).join('\n')}`
    : '';

  const transcript = [...headerBlocks, ...selected].join('\n\n');
  const cwd = conversation?.cwd || '~';
  const isIncremental = handoffState.mode === 'incremental';

  const text = isIncremental
    ? [
        sameAgentRecovery ? '[会话增量同步上下文]' : '[跨 Agent 增量接力上下文]',
        sameAgentRecovery
          ? `以下是此前尚未同步到当前会话的交互记录（工作目录: ${cwd}）。`
          : `在你上次回复之后，用户切换到了 ${fromLabel} 并进行了以下交互（工作目录: ${cwd}）。`,
        '请结合你原有的会话记忆与下方新增记录无缝继续响应用户最新消息，无需复述本段交接说明。',
        '',
        '<新增交互记录>',
        transcript,
        '</新增交互记录>'
      ].join('\n') + fileSection
    : [
        '[跨 Agent 会话接力上下文]',
        `你正在接手同一对话中此前由 ${fromLabel} 进行的会话（工作目录: ${cwd}）。`,
        '请基于以下历史记录无缝继续，不要重复已完成的工作，也无需向用户复述本段交接说明。',
        '',
        '<历史对话记录>',
        transcript,
        '</历史对话记录>'
      ].join('\n') + fileSection;

  return {
    text,
    meta: {
      mode: handoffState.mode,
      fromAgents,
      messageCount: meaningful.length,
      includedCount: selected.length
    }
  };
}

export function resolvePermissionMode(opts = {}) {
  if (['plan', 'safe', 'full'].includes(opts?.permissionMode)) {
    return opts.permissionMode;
  }
  if (opts?.autoApprove === false) {
    return opts?.agyMode === 'plan' ? 'plan' : 'safe';
  }
  return 'full';
}

export function buildAgyCommand(conv) {
  const opts = conv.options || {};
  const permMode = resolvePermissionMode(opts);
  const flags = ['-p "$PROMPT"', '--output-format', 'stream-json'];

  if (conv.remoteSessionId) {
    flags.push('--conversation', shellSingleQuote(conv.remoteSessionId));
  }
  if (permMode === 'plan') {
    flags.push('--mode', 'plan');
  } else if (permMode === 'safe') {
    flags.push('--mode', 'accept-edits', '--sandbox');
  } else {
    flags.push('--dangerously-skip-permissions');
  }
  if (opts.model) {
    flags.push('--model', shellSingleQuote(opts.model));
  }
  if (opts.effort && ['low', 'medium', 'high', 'xhigh', 'max'].includes(opts.effort)) {
    flags.push('--effort', opts.effort);
  }

  return `${envPrelude(conv.cwd)}; PROMPT=$(cat); agy ${flags.join(' ')} </dev/null`;
}

export function buildCodexCommand(conv, attachments = []) {
  const opts = conv.options || {};
  const permMode = resolvePermissionMode(opts);
  const commonFlags = ['--json', '--skip-git-repo-check'];

  if (permMode === 'plan') {
    commonFlags.push('-c', shellSingleQuote('sandbox_mode="read-only"'));
    commonFlags.push('-c', shellSingleQuote('approval_policy="never"'));
  } else if (permMode === 'safe') {
    commonFlags.push('-c', shellSingleQuote('sandbox_mode="workspace-write"'));
    commonFlags.push('-c', shellSingleQuote('approval_policy="never"'));
  } else {
    commonFlags.push('--dangerously-bypass-approvals-and-sandbox');
  }
  if (opts.model) {
    commonFlags.push('-m', shellSingleQuote(opts.model));
  }
  if (opts.effort && ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'].includes(opts.effort)) {
    commonFlags.push('-c', shellSingleQuote(`model_reasoning_effort="${opts.effort}"`));
  }

  // Pass uploaded images natively via codex -i <FILE>
  for (const att of attachments) {
    if (att && att.isImage && att.path) {
      commonFlags.push('-i', shellSingleQuote(att.path));
    }
  }

  if (conv.remoteSessionId) {
    return `${envPrelude(conv.cwd)}; codex exec resume ${commonFlags.join(' ')} ${shellSingleQuote(conv.remoteSessionId)} -`;
  }
  return `${envPrelude(conv.cwd)}; codex exec ${commonFlags.join(' ')} -`;
}

export function buildClaudeCommand(conv) {
  const opts = conv.options || {};
  const permMode = resolvePermissionMode(opts);
  const flags = ['-p "$PROMPT"', '--output-format', 'stream-json', '--verbose'];

  if (conv.remoteSessionId) {
    flags.push('--resume', shellSingleQuote(conv.remoteSessionId));
  }
  if (permMode === 'plan') {
    flags.push('--permission-mode', 'plan');
  } else if (permMode === 'safe') {
    flags.push('--permission-mode', 'acceptEdits');
  } else {
    flags.push('--dangerously-skip-permissions');
  }
  if (opts.model) {
    flags.push('--model', shellSingleQuote(opts.model));
  }
  if (opts.effort && ['low', 'medium', 'high', 'max'].includes(opts.effort)) {
    flags.push('--effort', opts.effort);
  }

  return `${envPrelude(conv.cwd)}; PROMPT=$(cat); claude ${flags.join(' ')} </dev/null`;
}

export function buildOpenCodeCommand(conv, attachments = []) {
  const opts = conv.options || {};
  const permMode = resolvePermissionMode(opts);
  const flags = ['run', '--format', 'json', '--thinking'];

  if (conv.remoteSessionId) {
    flags.push('-s', shellSingleQuote(conv.remoteSessionId));
  }
  if (permMode === 'plan') {
    flags.push('--agent', 'plan');
  } else if (permMode === 'full') {
    flags.push('--auto');
  }
  if (opts.model) {
    flags.push('-m', shellSingleQuote(opts.model));
  }
  if (opts.effort && ['minimal', 'low', 'medium', 'high', 'max'].includes(opts.effort)) {
    flags.push('--variant', opts.effort);
  }
  for (const att of attachments) {
    if (att && att.path) {
      flags.push('-f', shellSingleQuote(att.path));
    }
  }

  return `${envPrelude(conv.cwd)}; PROMPT=$(cat); opencode ${flags.join(' ')} "$PROMPT" </dev/null`;
}

export function buildGeminiCommand(conv) {
  const opts = conv.options || {};
  const permMode = resolvePermissionMode(opts);
  const flags = ['-p "$PROMPT"', '--output-format', 'stream-json'];

  if (conv.remoteSessionId) {
    flags.push('--resume', shellSingleQuote(conv.remoteSessionId));
  }
  if (permMode === 'plan') {
    flags.push('--approval-mode', 'plan');
  } else if (permMode === 'safe') {
    flags.push('--approval-mode', 'auto_edit');
  } else {
    flags.push('--yolo');
  }
  if (opts.model) {
    flags.push('-m', shellSingleQuote(opts.model));
  }

  return `${envPrelude(conv.cwd)}; PROMPT=$(cat); gemini ${flags.join(' ')} </dev/null`;
}

function buildShellCommand(prompt, conv) {
  return `${envPrelude(conv.cwd)}; ${prompt}`;
}

function safeDecodeUri(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * Extract likely file paths from assistant Markdown text and tool outputs
 * (supports Chinese filenames, spaces, parentheses, and long URL-encoded file:// URIs).
 */
function extractMentionedPaths(text = '') {
  const found = new Set();
  const str = String(text || '');

  const addPath = (raw) => {
    const cleaned = safeDecodeUri(String(raw || '').trim())
      .replace(/^file:\/\//i, '')
      .replace(/#L\d+(?:-L?\d+)?$/i, '')
      .trim();
    if (!cleaned || cleaned.includes('://') || cleaned.startsWith('-')) return;
    if (/\.[a-zA-Z0-9]{1,8}$/.test(cleaned)) {
      found.add(cleaned);
    }
  };

  // 1) Backtick-wrapped paths like `report.docx` or `/Users/elyar/没有个性的人 (...).epub`
  for (const m of str.matchAll(/`([^`\n]{2,500}\.[a-zA-Z0-9]{1,8})`/g)) {
    addPath(m[1]);
  }

  // 2) Markdown angle-bracket file links: [label](<file:///path with spaces & ).epub>)
  for (const m of str.matchAll(/\]\(<((?:file:\/\/)?\/[^>\n]{2,1500}\.[a-zA-Z0-9]{1,8}(?:#[^>\n]*)?)>\)/g)) {
    addPath(m[1]);
  }

  // 3) Markdown file links: [label](file:///...) or [label](/path/to/file.ext)
  // Allow URL-encoded UTF-8 up to 1500 chars AND spaces/parentheses inside filename before final .ext)
  for (const m of str.matchAll(/\]\(((?:file:\/\/)?\/[^\n]{2,1500}?\.[a-zA-Z0-9]{1,8}(?:#[^)\s\n]*)?)\)/g)) {
    addPath(m[1]);
  }
  for (const m of str.matchAll(/\]\(([^()\s\n]{2,500}\.[a-zA-Z0-9]{1,8})\)/g)) {
    if (!/^https?:\/\//i.test(m[1]) && !/^mailto:/i.test(m[1])) {
      addPath(m[1]);
    }
  }

  // 4) Bare absolute paths on a line (supports spaces & parens up to common document/book/media extensions)
  for (const m of str.matchAll(/(?:^|[\s"'：(（])(\/[^\n"'`<>]{2,360}\.(?:epub|pdf|docx?|xlsx?|pptx?|mobi|azw3|txt|md|csv|json|zip|tar\.gz|tgz|png|jpe?g|webp|gif|svg|mp3|mp4|wav|m4a))\b/gi)) {
    addPath(m[1]);
  }

  // 5) General bare absolute paths without spaces
  for (const m of str.matchAll(/(?:^|[\s"'：(（])(\/[^\s"'`<>()（）,，;；:：]{2,300}\.[a-zA-Z0-9]{1,8})/g)) {
    addPath(m[1]);
  }

  return Array.from(found);
}

/**
 * Helper to create a clean streaming state accumulator for a turn.
 */
function createTurnState(onEmit) {
  const state = {
    content: '',
    thinking: '',
    tools: [],
    files: [],
    error: '',
    usage: null,
    remoteSessionId: null
  };
  const candidateFiles = new Set();

  const emit = () => {
    onEmit({
      content: state.content,
      thinking: state.thinking,
      tools: state.tools,
      files: state.files,
      error: state.error,
      usage: state.usage,
      remoteSessionId: state.remoteSessionId
    });
  };

  const upsertTool = (tool) => {
    const idx = state.tools.findIndex((t) => t.id === tool.id);
    if (idx === -1) {
      state.tools.push(tool);
    } else {
      state.tools[idx] = { ...state.tools[idx], ...tool };
    }
  };

  return { state, candidateFiles, emit, upsertTool };
}

function handleCodexLine(line, turn) {
  const trimmed = line.trim();
  if (!trimmed) return;

  let evt;
  try {
    evt = JSON.parse(trimmed);
  } catch {
    return;
  }

  const { state, candidateFiles, emit, upsertTool } = turn;

  if (evt.type === 'thread.started' && evt.thread_id) {
    state.remoteSessionId = evt.thread_id;
    emit();
    return;
  }

  if (evt.type === 'item.started' || evt.type === 'item.updated' || evt.type === 'item.completed') {
    const item = evt.item || {};
    const done = evt.type === 'item.completed';

    if (item.type === 'reasoning') {
      const text = item.text || (Array.isArray(item.summary) ? item.summary.join('\n') : '');
      if (text) {
        if (!turn._reasoningMap) turn._reasoningMap = new Map();
        turn._reasoningMap.set(item.id || 'r', text);
        state.thinking = Array.from(turn._reasoningMap.values()).join('\n\n');
        emit();
      }
      return;
    }

    if (item.type === 'agent_message') {
      const text = item.text || '';
      if (text) {
        if (!turn._msgMap) turn._msgMap = new Map();
        turn._msgMap.set(item.id || `m_${turn._msgMap.size}`, text);
        state.content = Array.from(turn._msgMap.values()).join('\n\n');
        emit();
      }
      return;
    }

    if (item.type === 'command_execution') {
      const status = done
        ? (item.exit_code && item.exit_code !== 0 ? 'error' : 'done')
        : 'running';
      upsertTool({
        id: item.id || `cmd_${state.tools.length}`,
        name: 'Shell',
        title: item.command || '执行命令',
        input: item.command || '',
        output: item.aggregated_output || '',
        exitCode: item.exit_code ?? null,
        status
      });
      emit();
      return;
    }

    if (item.type === 'file_change') {
      if (Array.isArray(item.changes)) {
        for (const c of item.changes) {
          if (c?.path) candidateFiles.add(c.path);
        }
      }
      const changes = Array.isArray(item.changes)
        ? item.changes.map((c) => `${c.kind || 'edit'}: ${c.path}`).join('\n')
        : JSON.stringify(item, null, 2);
      upsertTool({
        id: item.id || `file_${state.tools.length}`,
        name: 'File Change',
        title: Array.isArray(item.changes)
          ? `修改 ${item.changes.length} 个文件`
          : '文件变更',
        input: changes,
        output: item.status || '',
        status: done ? (item.status === 'failed' ? 'error' : 'done') : 'running'
      });
      emit();
      return;
    }

    if (item.type) {
      upsertTool({
        id: item.id || `tool_${state.tools.length}`,
        name: item.type,
        title: item.name || item.query || item.type,
        input: typeof item.arguments === 'string' ? item.arguments : JSON.stringify(item.arguments || item.input || '', null, 2),
        output: typeof item.result === 'string' ? item.result : (item.output || ''),
        status: done ? 'done' : 'running'
      });
      emit();
    }
    return;
  }

  if (evt.type === 'turn.completed' && evt.usage) {
    state.usage = evt.usage;
    emit();
    return;
  }

  if (evt.type === 'error' || evt.type === 'turn.failed') {
    const errMsg = evt.message || evt.error?.message || JSON.stringify(evt);
    state.error = state.error ? `${state.error}\n${errMsg}` : errMsg;
    emit();
  }
}

function handleAgyLine(line, turn) {
  const trimmed = line.trim();
  if (!trimmed) return;

  let evt;
  try {
    evt = JSON.parse(trimmed);
  } catch {
    turn.state.content += (turn.state.content ? '\n' : '') + trimmed;
    turn.emit();
    return;
  }

  const { state, candidateFiles, emit, upsertTool } = turn;

  // Capture conversation/session id from top-level or nested envelopes
  const sid =
    evt.conversation_id ||
    evt.conversationId ||
    evt.session_id ||
    evt.sessionId ||
    evt.step_update?.conversation_id ||
    evt.result?.conversation_id;
  if (sid && !state.remoteSessionId) {
    state.remoteSessionId = sid;
  }

  // ---- Native Antigravity CLI stream-json format (uses `event`) ----
  if (evt.event === 'init') {
    emit();
    return;
  }

  if (evt.event === 'step_update' && evt.step_update) {
    const su = evt.step_update;

    if (su.step_type === 'agent_response') {
      if (typeof su.thinking_delta === 'string' && su.thinking_delta) {
        state.thinking += su.thinking_delta;
      }
      if (typeof su.thought_delta === 'string' && su.thought_delta) {
        state.thinking += su.thought_delta;
      }
      if (typeof su.text_delta === 'string' && su.text_delta) {
        state.content += su.text_delta;
      }
      if (su.usage) {
        state.usage = su.usage;
      }
      emit();
      return;
    }

    if (su.step_type === 'thinking' || su.step_type === 'thought') {
      const t = su.thinking_delta || su.text_delta || su.text || '';
      if (t) {
        state.thinking += t;
        emit();
      }
      return;
    }

    if (su.step_type === 'tool') {
      const info = su.tool_info || {};
      const params = info.parameters || {};
      const toolName = su.tool_name || info.name || 'Tool';
      const filePath = params.Path || params.TargetFile || params.path || params.file_path;
      if (filePath && /write|edit|replace|create|image/i.test(String(toolName))) {
        candidateFiles.add(filePath);
      }
      const title =
        params.CommandLine ||
        params.command ||
        filePath ||
        params.query ||
        params.Query ||
        toolName;
      const stUpper = String(su.state || '').toUpperCase();
      const status =
        stUpper === 'ACTIVE' || stUpper === 'RUNNING'
          ? 'running'
          : stUpper === 'ERROR' || stUpper === 'FAILED'
            ? 'error'
            : 'done';

      upsertTool({
        id: `agy_step_${su.step_index ?? state.tools.length}`,
        name: toolName,
        title: String(title).slice(0, 120),
        input: Object.keys(params).length ? JSON.stringify(params, null, 2) : '',
        output: typeof info.output === 'string' ? info.output.slice(0, 6000) : '',
        status
      });
      emit();
      return;
    }

    return;
  }

  if (evt.event === 'result' && evt.result) {
    const r = evt.result;
    if (r.status && String(r.status).toUpperCase() !== 'SUCCESS') {
      state.error = r.error || r.message || `执行状态: ${r.status}`;
    } else if (typeof r.response === 'string' && r.response && !state.content.trim()) {
      state.content = r.response;
    }
    if (r.usage) state.usage = r.usage;
    for (const t of state.tools) {
      if (t.status === 'running') t.status = 'done';
    }
    emit();
    return;
  }

  if (evt.event === 'error') {
    state.error = evt.error?.message || evt.message || JSON.stringify(evt);
    emit();
    return;
  }

  // ---- Fallback: Claude/OpenAI-style `type` envelopes ----
  if (evt.type === 'content_block_delta' || evt.type === 'delta') {
    const delta = evt.delta || evt;
    if (delta.type === 'text_delta' || typeof delta.text === 'string') {
      state.content += delta.text || '';
      emit();
      return;
    }
    if (delta.type === 'thinking_delta' || typeof delta.thinking === 'string') {
      state.thinking += delta.thinking || '';
      emit();
      return;
    }
  }

  if (evt.type === 'assistant' || evt.role === 'assistant') {
    const msg = evt.message || evt;
    const blocks = Array.isArray(msg.content) ? msg.content : null;

    if (blocks) {
      for (const b of blocks) {
        if (!b) continue;
        if (b.type === 'text' && b.text) {
          if (!state.content.endsWith(b.text)) {
            state.content += (state.content ? '\n\n' : '') + b.text;
          }
        } else if ((b.type === 'thinking' || b.type === 'thought') && (b.thinking || b.text)) {
          const t = b.thinking || b.text;
          if (!state.thinking.endsWith(t)) {
            state.thinking += (state.thinking ? '\n\n' : '') + t;
          }
        } else if (b.type === 'tool_use' || b.type === 'function_call') {
          const inputObj = b.input ?? b.args ?? {};
          const filePath = inputObj.Path || inputObj.path || inputObj.file_path;
          if (filePath && /write|edit|create/i.test(String(b.name || ''))) {
            candidateFiles.add(filePath);
          }
          const title =
            inputObj.CommandLine ||
            inputObj.command ||
            filePath ||
            inputObj.query ||
            b.name ||
            'Tool';
          upsertTool({
            id: b.id || `tool_${state.tools.length}`,
            name: b.name || 'Tool',
            title: String(title).slice(0, 120),
            input: typeof inputObj === 'string' ? inputObj : JSON.stringify(inputObj, null, 2),
            output: '',
            status: 'running'
          });
        }
      }
      emit();
      return;
    }

    if (typeof msg.content === 'string' && msg.content) {
      if (!state.content.endsWith(msg.content)) {
        state.content += (state.content ? '\n\n' : '') + msg.content;
      }
      emit();
      return;
    }
  }

  if (evt.type === 'result') {
    if (evt.is_error) {
      state.error = evt.result || evt.error || '执行出错';
    } else if (typeof evt.result === 'string' && evt.result && !state.content) {
      state.content = evt.result;
    }
    if (evt.usage) state.usage = evt.usage;
    for (const t of state.tools) {
      if (t.status === 'running') t.status = 'done';
    }
    emit();
    return;
  }

  if (evt.type === 'error') {
    state.error = evt.error?.message || evt.message || JSON.stringify(evt);
    emit();
  }
}

function handleClaudeLine(line, turn) {
  const trimmed = line.trim();
  if (!trimmed) return;

  let evt;
  try {
    evt = JSON.parse(trimmed);
  } catch {
    turn.state.content += (turn.state.content ? '\n' : '') + trimmed;
    turn.emit();
    return;
  }

  const { state, candidateFiles, emit, upsertTool } = turn;

  const sid = evt.session_id || evt.sessionId;
  if (sid && !state.remoteSessionId) {
    state.remoteSessionId = sid;
  }

  if (evt.type === 'system') {
    emit();
    return;
  }

  // Claude stream_event wrapper
  if (evt.type === 'stream_event' && evt.event) {
    const inner = evt.event;
    if (inner.type === 'content_block_delta' && inner.delta) {
      if (inner.delta.type === 'text_delta' && inner.delta.text) {
        state.content += inner.delta.text;
        emit();
      } else if (inner.delta.type === 'thinking_delta' && inner.delta.thinking) {
        state.thinking += inner.delta.thinking;
        emit();
      }
    }
    return;
  }

  // Tool results come back in `type: "user"` blocks
  if (evt.type === 'user' && evt.message && Array.isArray(evt.message.content)) {
    let changed = false;
    for (const b of evt.message.content) {
      if (b && b.type === 'tool_result' && b.tool_use_id) {
        const outText = typeof b.content === 'string'
          ? b.content
          : Array.isArray(b.content)
            ? b.content.map((c) => (typeof c === 'string' ? c : c?.text || '')).join('\n')
            : JSON.stringify(b.content || '');
        upsertTool({
          id: b.tool_use_id,
          output: outText.slice(0, 6000),
          status: b.is_error ? 'error' : 'done'
        });
        changed = true;
      }
    }
    if (changed) emit();
    return;
  }

  // Reuse AGY's Claude/OpenAI-style assistant/result/error parser
  handleAgyLine(trimmed, turn);
}

function handleOpenCodeLine(line, turn) {
  const trimmed = line.trim();
  if (!trimmed) return;

  let evt;
  try {
    evt = JSON.parse(trimmed);
  } catch {
    turn.state.content += (turn.state.content ? '\n' : '') + trimmed;
    turn.emit();
    return;
  }

  const { state, candidateFiles, emit, upsertTool } = turn;

  const sid = evt.sessionID || evt.session_id || evt.sessionId || evt.part?.sessionID;
  if (sid && !state.remoteSessionId) {
    state.remoteSessionId = sid;
  }

  const part = evt.part || evt;
  const type = evt.type || part.type;

  if (type === 'text') {
    const txt = part.text || evt.text || '';
    if (txt) {
      if (!turn._ocTextMap) turn._ocTextMap = new Map();
      const key = part.id || `t_${turn._ocTextMap.size}`;
      turn._ocTextMap.set(key, txt);
      state.content = Array.from(turn._ocTextMap.values()).join('\n\n');
      emit();
    }
    return;
  }

  if (type === 'reasoning' || type === 'thinking') {
    const t = part.text || part.thinking || evt.text || '';
    if (t) {
      if (!turn._ocThinkMap) turn._ocThinkMap = new Map();
      const key = part.id || `r_${turn._ocThinkMap.size}`;
      turn._ocThinkMap.set(key, t);
      state.thinking = Array.from(turn._ocThinkMap.values()).join('\n\n');
      emit();
    }
    return;
  }

  if (type === 'tool_use' || type === 'tool') {
    const st = part.state || {};
    const toolName = part.tool || part.name || 'Tool';
    const inputObj = st.input || part.input || {};
    const filePath = inputObj.filePath || inputObj.path || inputObj.file_path || inputObj.Path;
    if (filePath && /write|edit|patch|create/i.test(String(toolName))) {
      candidateFiles.add(filePath);
    }
    const title = st.title || inputObj.command || filePath || toolName;
    const rawStatus = String(st.status || 'completed').toLowerCase();
    const status = rawStatus === 'running' || rawStatus === 'pending'
      ? 'running'
      : rawStatus === 'error' || rawStatus === 'failed'
        ? 'error'
        : 'done';
    upsertTool({
      id: part.callID || part.id || `oc_tool_${state.tools.length}`,
      name: toolName,
      title: String(title).slice(0, 120),
      input: typeof inputObj === 'string' ? inputObj : JSON.stringify(inputObj, null, 2),
      output: typeof st.output === 'string' ? st.output.slice(0, 6000) : (st.error || ''),
      status
    });
    emit();
    return;
  }

  if (type === 'step_finish') {
    if (part.tokens) {
      state.usage = part.tokens;
    }
    for (const t of state.tools) {
      if (t.status === 'running') t.status = 'done';
    }
    emit();
    return;
  }

  if (type === 'error') {
    const errMsg = evt.error?.data?.message || evt.error?.message || evt.message || JSON.stringify(evt);
    state.error = state.error ? `${state.error}\n${errMsg}` : errMsg;
    emit();
  }
}

function handleGeminiLine(line, turn) {
  const trimmed = line.trim();
  if (!trimmed) return;

  let evt;
  try {
    evt = JSON.parse(trimmed);
  } catch {
    turn.state.content += (turn.state.content ? '\n' : '') + trimmed;
    turn.emit();
    return;
  }

  const { state, candidateFiles, emit, upsertTool } = turn;

  const sid = evt.session_id || evt.sessionId;
  if (sid && !state.remoteSessionId) {
    state.remoteSessionId = sid;
  }

  if (evt.type === 'init') {
    emit();
    return;
  }

  if (evt.type === 'message' && evt.role === 'assistant') {
    if (typeof evt.content === 'string' && evt.content) {
      if (evt.delta) {
        state.content += evt.content;
      } else if (!state.content.endsWith(evt.content)) {
        state.content += (state.content ? '\n\n' : '') + evt.content;
      }
      emit();
    }
    return;
  }

  if (evt.type === 'tool_use') {
    const params = evt.parameters || evt.input || {};
    const toolName = evt.tool_name || evt.name || 'Tool';
    const filePath = params.file_path || params.path || params.target_file;
    if (filePath && /write|edit|replace|create/i.test(String(toolName))) {
      candidateFiles.add(filePath);
    }
    const title = params.command || filePath || params.query || toolName;
    upsertTool({
      id: evt.tool_id || evt.id || `gem_tool_${state.tools.length}`,
      name: toolName,
      title: String(title).slice(0, 120),
      input: typeof params === 'string' ? params : JSON.stringify(params, null, 2),
      output: '',
      status: 'running'
    });
    emit();
    return;
  }

  if (evt.type === 'tool_result') {
    upsertTool({
      id: evt.tool_id || evt.id || `gem_tool_${Math.max(0, state.tools.length - 1)}`,
      output: typeof evt.output === 'string' ? evt.output.slice(0, 6000) : JSON.stringify(evt.output || ''),
      status: evt.status === 'error' ? 'error' : 'done'
    });
    emit();
    return;
  }

  if (evt.type === 'result') {
    if (evt.status && evt.status !== 'success') {
      state.error = evt.error?.message || evt.message || `执行状态: ${evt.status}`;
    }
    if (evt.stats) state.usage = evt.stats;
    for (const t of state.tools) {
      if (t.status === 'running') t.status = 'done';
    }
    emit();
    return;
  }

  if (evt.type === 'error') {
    state.error = evt.error?.message || evt.message || JSON.stringify(evt);
    emit();
  }
}

export function buildSteerPrefix(interruptedSummary = '') {
  const parts = [
    '[用户中途引导（Steer）]',
    '用户刚刚主动中止了你上一轮尚未完成的执行，并给出了新的引导/修正指令。请立即调整方向，直接按照下方用户最新引导执行，无需向用户道歉或复述本段说明。'
  ];
  const summary = clipText(interruptedSummary, 900);
  if (summary) {
    parts.push('', '<被中止轮次的已产出片段>', summary, '</被中止轮次的已产出片段>');
  }
  return parts.join('\n');
}

export function runAgentTurn({
  hostConfig,
  conversation,
  prompt,
  attachments = [],
  handoffText = '',
  steerText = '',
  onUpdate,
  onComplete
}) {
  const agent = conversation.agent || 'codex';
  const turn = createTurnState(onUpdate);
  const turnStartedAt = Date.now();

  let cmd;
  let stdin = null;

  if (isAiAgent(agent)) {
    const userPayload = enrichPromptWithAttachments(prompt, attachments);
    const prefixes = [handoffText, steerText].filter(Boolean);
    const finalPrompt = prefixes.length
      ? `${prefixes.join('\n\n')}\n\n[用户最新消息]\n${userPayload}`
      : userPayload;
    if (agent === 'codex') cmd = buildCodexCommand(conversation, attachments);
    else if (agent === 'agy') cmd = buildAgyCommand(conversation);
    else if (agent === 'claude') cmd = buildClaudeCommand(conversation);
    else if (agent === 'opencode') cmd = buildOpenCodeCommand(conversation, attachments);
    else if (agent === 'gemini') cmd = buildGeminiCommand(conversation);
    stdin = finalPrompt;
  } else {
    cmd = buildShellCommand(prompt, conversation);
  }

  const dispatchLine = (line) => {
    if (agent === 'codex') handleCodexLine(line, turn);
    else if (agent === 'agy') handleAgyLine(line, turn);
    else if (agent === 'claude') handleClaudeLine(line, turn);
    else if (agent === 'opencode') handleOpenCodeLine(line, turn);
    else if (agent === 'gemini') handleGeminiLine(line, turn);
  };

  let stdoutBuf = '';
  let stderrText = '';

  const handle = execStream(hostConfig, cmd, {
    stdin,
    onStdout(chunk) {
      if (agent === 'shell') {
        turn.state.content += chunk;
        turn.emit();
        return;
      }
      stdoutBuf += chunk;
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() || '';
      for (const line of lines) {
        dispatchLine(line);
      }
    },
    onStderr(chunk) {
      stderrText += chunk;
      if (agent === 'shell') {
        turn.state.error += chunk;
        turn.emit();
      }
    },
    onError(err) {
      turn.state.error = err.message || String(err);
      for (const t of turn.state.tools) {
        if (t.status === 'running') t.status = 'error';
      }
      onComplete({
        ...turn.state,
        exitCode: 1,
        status: 'error'
      });
    },
    async onClose(code, aborted) {
      if (stdoutBuf.trim() && agent !== 'shell') {
        dispatchLine(stdoutBuf);
      }

      for (const t of turn.state.tools) {
        if (t.status === 'running') t.status = aborted ? 'error' : 'done';
      }

      if (aborted) {
        turn.state.error = turn.state.error || '已手动停止';
      } else if (code !== 0 && !turn.state.error && stderrText.trim()) {
        turn.state.error = stderrText.trim().slice(-2000);
      } else if (!turn.state.content && !turn.state.error && stderrText.trim() && agent !== 'shell') {
        turn.state.error = stderrText.trim().slice(-2000);
      }

      // Detect newly created/modified or mentioned files on the remote host so the user
      // gets instant one-tap download/preview cards right in the chat bubble!
      if (!aborted) {
        for (const p of extractMentionedPaths(turn.state.content)) {
          turn.candidateFiles.add(p);
        }
        // Also scan tool outputs/inputs (e.g. zlib download saving into ~/Documents/...)
        for (const t of turn.state.tools) {
          if (t?.output) {
            for (const p of extractMentionedPaths(t.output)) {
              turn.candidateFiles.add(p);
            }
          }
          if (t?.input) {
            for (const p of extractMentionedPaths(t.input)) {
              turn.candidateFiles.add(p);
            }
          }
        }
        try {
          const uploadedPaths = new Set((attachments || []).map((a) => a.path));
          const detected = await detectOutputFiles(
            hostConfig,
            conversation.cwd,
            Array.from(turn.candidateFiles),
            turnStartedAt
          );
          turn.state.files = detected.filter((f) => !uploadedPaths.has(f.path));
        } catch {
          turn.state.files = [];
        }
      }

      onComplete({
        ...turn.state,
        exitCode: code,
        status: aborted ? 'aborted' : (code === 0 && !turn.state.error ? 'done' : 'error')
      });
    }
  });

  return handle;
}
