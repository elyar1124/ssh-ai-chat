import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { Store } from '../server/store.js';
import { buildHandoffContext } from '../server/agentRunner.js';

const tempDirs = [];

function createTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ssh-ai-chat-store-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Store persistence, env override, and host sanitization', () => {
  it('supports SSH_AI_DATA_DIR env override and atomic write/reload', () => {
    const tmpDir = createTempDir();
    const prevEnv = process.env.SSH_AI_DATA_DIR;
    process.env.SSH_AI_DATA_DIR = tmpDir;

    try {
      const s1 = new Store();
      assert.equal(s1.dataDir, tmpDir);

      const created = s1.createHost({
        name: 'Prod Box',
        type: 'ssh',
        host: '10.0.0.9',
        port: 2222,
        username: 'deploy',
        authType: 'password',
        password: 'super-secret-password'
      });

      // Atomic write: state.json exists and no lingering .tmp file
      assert.equal(fs.existsSync(path.join(tmpDir, 'state.json')), true);
      assert.equal(fs.existsSync(path.join(tmpDir, 'state.json.tmp')), false);

      // Reload from disk in a brand-new Store instance
      const s2 = new Store();
      const reloaded = s2.getHost(created.id);
      assert.ok(reloaded);
      assert.equal(reloaded.name, 'Prod Box');
      assert.equal(reloaded.host, '10.0.0.9');
      assert.equal(reloaded.port, 2222);
      assert.equal(reloaded.password, 'super-secret-password');
    } finally {
      if (prevEnv === undefined) delete process.env.SSH_AI_DATA_DIR;
      else process.env.SSH_AI_DATA_DIR = prevEnv;
    }
  });

  it('sanitizes host secrets so password, privateKey, and passphrase are never leaked', () => {
    const tmpDir = createTempDir();
    const s = new Store({ dataDir: tmpDir });

    const created = s.createHost({
      name: 'Key Host',
      type: 'ssh',
      host: 'ssh.example.com',
      port: 22,
      username: 'ibssh_1234567890abcdef',
      authType: 'token',
      password: 'my-secret-password',
      privateKey: '-----BEGIN OPENSSH PRIVATE KEY-----\nSECRET\n-----END OPENSSH PRIVATE KEY-----',
      passphrase: 'key-passphrase-secret'
    });

    const sanitizedList = s.listHosts();
    const sanitized = sanitizedList.find((h) => h.id === created.id);
    assert.ok(sanitized);

    // Must not expose secret fields
    assert.equal('password' in sanitized, false);
    assert.equal('privateKey' in sanitized, false);
    assert.equal('passphrase' in sanitized, false);

    // Must expose boolean indicators & masked token username
    assert.equal(sanitized.hasPassword, true);
    assert.equal(sanitized.hasPrivateKey, true);
    assert.equal(sanitized.usernameMasked, 'ibssh_1234••••cdef');
  });
});

describe('Cross-agent handoff state & context generation', () => {
  it('handles fresh, full first-time handoff, native continuation, and incremental delta handoff', () => {
    const tmpDir = createTempDir();
    const s = new Store({ dataDir: tmpDir });

    const conv = s.createConversation({
      hostId: 'local-default',
      agent: 'codex',
      cwd: '/workspace/demo'
    });

    // 1. Fresh empty conversation -> no handoff needed
    const freshState = s.getHandoffState(conv);
    assert.equal(freshState.needed, false);
    assert.equal(freshState.mode, 'fresh');
    assert.equal(buildHandoffContext({ conversation: conv, historyMessages: conv.messages, handoffState: freshState }), null);

    // 2. Turn 1 on Codex (indices 0, 1) and mark Codex synced
    s.appendMessage(conv.id, {
      role: 'user',
      content: '请帮我初始化项目并检查 package.json'
    });
    s.appendMessage(conv.id, {
      role: 'assistant',
      agent: 'codex',
      content: '已完成项目初始化，创建了配置文件。',
      files: [{ path: '/workspace/demo/package.json', name: 'package.json' }]
    });
    s.markAgentSynced(conv.id, 'codex', 'codex-thread-001', 2);

    // Staying on Codex with no unsynced messages -> native resume, no handoff
    const codexNative = s.getHandoffState(s.getConversation(conv.id));
    assert.equal(codexNative.needed, false);
    assert.equal(codexNative.mode, 'native');
    assert.equal(codexNative.resumeSessionId, 'codex-thread-001');

    // 3. Switch to Antigravity (agy) for the first time -> full handoff
    s.updateConversation(conv.id, { agent: 'agy' });
    const convAgy = s.getConversation(conv.id);
    const fullState = s.getHandoffState(convAgy);
    assert.deepEqual(fullState, {
      needed: true,
      mode: 'full',
      fromIndex: 0,
      resumeSessionId: null,
      pendingCount: 2
    });

    const fullCtx = buildHandoffContext({
      conversation: convAgy,
      historyMessages: convAgy.messages,
      handoffState: fullState
    });
    assert.ok(fullCtx);
    assert.equal(fullCtx.meta.mode, 'full');
    assert.deepEqual(fullCtx.meta.fromAgents, ['codex']);
    assert.equal(fullCtx.meta.messageCount, 2);
    assert.match(fullCtx.text, /\[跨 Agent 会话接力上下文\]/);
    assert.match(fullCtx.text, /请帮我初始化项目并检查 package\.json/);
    assert.match(fullCtx.text, /\/workspace\/demo\/package\.json/);

    // 4. Turn 2 on AGY (indices 2, 3) and mark AGY synced
    s.appendMessage(conv.id, {
      role: 'user',
      content: '接下来请补充单元测试'
    });
    s.appendMessage(conv.id, {
      role: 'assistant',
      agent: 'agy',
      content: '已新增 tests/security.test.js 并运行通过。',
      files: [{ path: '/workspace/demo/tests/security.test.js', name: 'security.test.js' }]
    });
    s.markAgentSynced(conv.id, 'agy', 'agy-conv-999', 4);

    // 5. Switch back to Codex -> incremental delta handoff (only indices 2..3!)
    s.updateConversation(conv.id, { agent: 'codex' });
    const convBackToCodex = s.getConversation(conv.id);
    const deltaState = s.getHandoffState(convBackToCodex);
    assert.deepEqual(deltaState, {
      needed: true,
      mode: 'incremental',
      fromIndex: 2,
      resumeSessionId: 'codex-thread-001',
      pendingCount: 2
    });

    const deltaCtx = buildHandoffContext({
      conversation: convBackToCodex,
      historyMessages: convBackToCodex.messages,
      handoffState: deltaState
    });
    assert.ok(deltaCtx);
    assert.equal(deltaCtx.meta.mode, 'incremental');
    assert.deepEqual(deltaCtx.meta.fromAgents, ['agy']);
    assert.equal(deltaCtx.meta.messageCount, 2);
    assert.match(deltaCtx.text, /\[跨 Agent 增量接力上下文\]/);
    assert.match(deltaCtx.text, /接下来请补充单元测试/);
    assert.match(deltaCtx.text, /tests\/security\.test\.js/);
    // Earlier already-synced Turn 1 message must NOT be repeated in incremental delta
    assert.ok(!deltaCtx.text.includes('请帮我初始化项目并检查 package.json'));

    // 6. Explicit context reset clears sessions and raises floor index
    s.updateConversation(conv.id, { resetContext: true });
    const afterReset = s.getHandoffState(s.getConversation(conv.id));
    assert.equal(afterReset.needed, false);
    assert.equal(afterReset.mode, 'fresh');
    assert.equal(afterReset.resumeSessionId, null);
  });
});
