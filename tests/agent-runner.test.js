import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  resolvePermissionMode,
  buildAgyCommand,
  buildCodexCommand,
  buildClaudeCommand,
  buildOpenCodeCommand,
  buildGeminiCommand
} from '../server/agentRunner.js';

describe('resolvePermissionMode', () => {
  it('maps explicit plan / safe / full permission modes directly', () => {
    assert.equal(resolvePermissionMode({ permissionMode: 'plan' }), 'plan');
    assert.equal(resolvePermissionMode({ permissionMode: 'safe' }), 'safe');
    assert.equal(resolvePermissionMode({ permissionMode: 'full' }), 'full');
  });

  it('falls back cleanly for legacy autoApprove / agyMode options', () => {
    assert.equal(resolvePermissionMode({ autoApprove: false, agyMode: 'plan' }), 'plan');
    assert.equal(resolvePermissionMode({ autoApprove: false }), 'safe');
    assert.equal(resolvePermissionMode({ autoApprove: true }), 'full');
    assert.equal(resolvePermissionMode({}), 'full');
    assert.equal(resolvePermissionMode(), 'full');
  });
});

describe('CLI command builders', () => {
  it('buildAgyCommand maps permissions, session resume, model, effort, and escapes quotes', () => {
    const planCmd = buildAgyCommand({
      cwd: "/tmp/it's a dir",
      remoteSessionId: "conv'123",
      options: {
        permissionMode: 'plan',
        model: "gemini-4'neon",
        effort: 'high'
      }
    });
    assert.match(planCmd, /cd '\/tmp\/it'\\''s a dir'/);
    assert.match(planCmd, /--conversation 'conv'\\''123'/);
    assert.match(planCmd, /--mode plan/);
    assert.match(planCmd, /--model 'gemini-4'\\''neon'/);
    assert.match(planCmd, /--effort high/);
    assert.match(planCmd, /--output-format stream-json/);

    const safeCmd = buildAgyCommand({ cwd: '~', options: { permissionMode: 'safe', effort: 'invalid-effort' } });
    assert.match(safeCmd, /--mode accept-edits --sandbox/);
    assert.ok(!safeCmd.includes('--effort'));

    const fullCmd = buildAgyCommand({ cwd: '~', options: { permissionMode: 'full' } });
    assert.match(fullCmd, /--dangerously-skip-permissions/);
  });

  it('buildCodexCommand maps permissions, resume vs new, effort, and image-only attachments', () => {
    const newCmd = buildCodexCommand(
      {
        cwd: '/workspace/app',
        options: {
          permissionMode: 'plan',
          model: 'gpt-5-codex',
          effort: 'xhigh'
        }
      },
      [
        { path: "/tmp/img'1.png", isImage: true },
        { path: '/tmp/notes.txt', isImage: false }
      ]
    );
    assert.match(newCmd, /codex exec --json --skip-git-repo-check/);
    assert.match(newCmd, /-c 'sandbox_mode="read-only"'/);
    assert.match(newCmd, /-c 'approval_policy="never"'/);
    assert.match(newCmd, /-m 'gpt-5-codex'/);
    assert.match(newCmd, /-c 'model_reasoning_effort="xhigh"'/);
    assert.match(newCmd, /-i '\/tmp\/img'\\''1\.png'/);
    assert.ok(!newCmd.includes('notes.txt'), 'non-image attachments must not be passed via -i');
    assert.ok(newCmd.endsWith(' -'));

    const safeResumeCmd = buildCodexCommand({
      cwd: '/workspace/app',
      remoteSessionId: 'thread_abc; rm -rf /',
      options: { permissionMode: 'safe' }
    });
    assert.match(safeResumeCmd, /codex exec resume /);
    assert.match(safeResumeCmd, /-c 'sandbox_mode="workspace-write"'/);
    assert.match(safeResumeCmd, /'thread_abc; rm -rf \/' -$/);

    const fullCmd = buildCodexCommand({ cwd: '~', options: { permissionMode: 'full' } });
    assert.match(fullCmd, /--dangerously-bypass-approvals-and-sandbox/);
  });

  it('buildClaudeCommand maps permissions, resume, model, and effort accurately', () => {
    const planCmd = buildClaudeCommand({
      cwd: '/repo',
      remoteSessionId: 'claude-sess-1',
      options: { permissionMode: 'plan', model: 'claude-sonnet', effort: 'max' }
    });
    assert.match(planCmd, /claude -p "\$PROMPT" --output-format stream-json --verbose/);
    assert.match(planCmd, /--resume 'claude-sess-1'/);
    assert.match(planCmd, /--permission-mode plan/);
    assert.match(planCmd, /--model 'claude-sonnet'/);
    assert.match(planCmd, /--effort max/);

    const safeCmd = buildClaudeCommand({ cwd: '/repo', options: { permissionMode: 'safe' } });
    assert.match(safeCmd, /--permission-mode acceptEdits/);

    const fullCmd = buildClaudeCommand({ cwd: '/repo', options: { permissionMode: 'full' } });
    assert.match(fullCmd, /--dangerously-skip-permissions/);
  });

  it('buildOpenCodeCommand maps permissions, session, variant, and file attachments', () => {
    const cmd = buildOpenCodeCommand(
      {
        cwd: '/repo',
        remoteSessionId: 'oc-1',
        options: { permissionMode: 'plan', model: 'openai/o3', effort: 'minimal' }
      },
      [{ path: '/tmp/a b.pdf', isImage: false }]
    );
    assert.match(cmd, /opencode run --format json --thinking/);
    assert.match(cmd, /-s 'oc-1'/);
    assert.match(cmd, /--agent plan/);
    assert.match(cmd, /-m 'openai\/o3'/);
    assert.match(cmd, /--variant minimal/);
    assert.match(cmd, /-f '\/tmp\/a b\.pdf'/);

    const fullCmd = buildOpenCodeCommand({ cwd: '~', options: { permissionMode: 'full' } });
    assert.match(fullCmd, /--auto/);
  });

  it('buildGeminiCommand maps permissions, resume, and model', () => {
    const planCmd = buildGeminiCommand({
      cwd: '/repo',
      remoteSessionId: 'gem-1',
      options: { permissionMode: 'plan', model: 'gemini-2.5-pro' }
    });
    assert.match(planCmd, /gemini -p "\$PROMPT" --output-format stream-json/);
    assert.match(planCmd, /--resume 'gem-1'/);
    assert.match(planCmd, /--approval-mode plan/);
    assert.match(planCmd, /-m 'gemini-2\.5-pro'/);

    const safeCmd = buildGeminiCommand({ cwd: '~', options: { permissionMode: 'safe' } });
    assert.match(safeCmd, /--approval-mode auto_edit/);

    const fullCmd = buildGeminiCommand({ cwd: '~', options: { permissionMode: 'full' } });
    assert.match(fullCmd, /--yolo/);
  });
});
