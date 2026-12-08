import { execOnce } from './sshManager.js';
import { SKILL_AGENT_IDS } from './agentRegistry.js';

const VALID_AGENTS = SKILL_AGENT_IDS;
const VALID_SKILL_NAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

function sanitizeTargets(targets) {
  if (!Array.isArray(targets) || targets.length === 0) {
    return [...VALID_AGENTS];
  }
  const filtered = targets.filter((t) => VALID_AGENTS.includes(t));
  return filtered.length > 0 ? Array.from(new Set(filtered)) : [...VALID_AGENTS];
}

function assertSkillName(name) {
  const s = String(name || '').trim();
  if (!VALID_SKILL_NAME.test(s) || s === '.' || s === '..') {
    throw new Error('无效的 Skill 名称');
  }
  return s;
}

async function runPythonJson(host, pyCode, payload = {}, timeoutMs = 20000) {
  const enrichedPayload = {
    projectDirs: Array.isArray(host?.projects) ? host.projects : [],
    enabledAgents: Array.isArray(host?.enabledAgents) ? host.enabledAgents : null,
    ...payload
  };
  const payloadB64 = Buffer.from(JSON.stringify(enrichedPayload), 'utf8').toString('base64');
  const script = `import base64, json\nPAYLOAD = json.loads(base64.b64decode('${payloadB64}').decode('utf-8'))\n` + pyCode;
  const scriptB64 = Buffer.from(script, 'utf8').toString('base64');
  const cmd = `python3 -c "import base64; exec(base64.b64decode('${scriptB64}'))"`;
  const res = await execOnce(host, cmd, timeoutMs);
  if (res.code !== 0) {
    const errText = (res.stderr || res.stdout || '').trim();
    throw new Error(errText || '远端 Skills 操作失败');
  }
  const out = (res.stdout || '').trim();
  if (!out) return {};
  try {
    return JSON.parse(out);
  } catch {
    const lines = out.split('\n').filter(Boolean);
    return JSON.parse(lines[lines.length - 1]);
  }
}

// Shared Python helper block for scanning skills consistently across scan/sync/toggle/delete/install
const PY_SCAN_HELPERS = `
import os, re, shutil, subprocess

HOME = os.path.expanduser('~')
HUB_DIR = os.path.join(HOME, '.agents', 'skills')
ALL_AGENT_IDS = ('agy', 'codex', 'claude', 'opencode', 'gemini')
AGENT_DIRS = {
    'agy': os.path.join(HOME, '.gemini', 'config', 'skills'),
    'codex': os.path.join(HOME, '.codex', 'skills'),
    'claude': os.path.join(HOME, '.claude', 'skills'),
    'opencode': os.path.join(HOME, '.config', 'opencode', 'skills'),
    'gemini': os.path.join(HOME, '.gemini', 'skills'),
}
AGENT_LABELS = {
    'agy': 'Antigravity',
    'codex': 'Codex',
    'claude': 'Claude',
    'opencode': 'OpenCode',
    'gemini': 'Gemini',
}
AGENT_BINS = {
    'agy': 'agy',
    'codex': 'codex',
    'claude': 'claude',
    'opencode': 'opencode',
    'gemini': 'gemini',
}

def parse_skill_md(skill_dir):
    md_path = os.path.join(skill_dir, 'SKILL.md')
    if not os.path.isfile(md_path):
        return None
    try:
        with open(md_path, 'r', encoding='utf-8', errors='replace') as f:
            text = f.read(16000)
    except Exception:
        return None
    name = os.path.basename(skill_dir.rstrip('/'))
    desc = ''
    m = re.match(r'^---\\s*\\n([\\s\\S]*?)\\n---', text)
    if m:
        fm = m.group(1)
        lines = fm.splitlines()
        i = 0
        while i < len(lines):
            line = lines[i]
            km = re.match(r'^([a-zA-Z0-9_-]+)\\s*:\\s*(.*)$', line)
            if km:
                key = km.group(1).strip().lower()
                val = km.group(2).strip()
                if val in ('>', '>-', '|', '|-'):
                    block = []
                    i += 1
                    while i < len(lines) and (lines[i].startswith(' ') or lines[i].startswith('\\t') or lines[i].strip() == ''):
                        block.append(lines[i].strip())
                        i += 1
                    val = ' '.join([b for b in block if b]).strip()
                else:
                    val = val.strip('"').strip("'").strip()
                    i += 1
                if key == 'name' and val:
                    name = val
                elif key == 'description' and val:
                    desc = val
                continue
            i += 1
    if not desc:
        body = re.sub(r'^---\\s*\\n[\\s\\S]*?\\n---\\s*', '', text).strip()
        for line in body.splitlines():
            s = line.strip()
            if s and not s.startswith('#') and not s.startswith('<!--'):
                desc = s
                break
    return {
        'title': name,
        'description': desc[:260],
        'hasSkillMd': True,
    }

def is_valid_skill_dir(path):
    return os.path.isdir(path) and os.path.isfile(os.path.join(path, 'SKILL.md'))

def safe_realpath(path):
    try:
        return os.path.realpath(path)
    except Exception:
        return os.path.abspath(path)

def list_subdirs(base_dir, skip_hidden=True):
    out = []
    if not os.path.isdir(base_dir):
        return out
    try:
        for entry in sorted(os.scandir(base_dir), key=lambda e: e.name.lower()):
            if skip_hidden and entry.name.startswith('.'):
                continue
            full = os.path.join(base_dir, entry.name)
            is_link = os.path.islink(full)
            exists = os.path.exists(full)
            is_dir = os.path.isdir(full) if exists else False
            if is_dir or is_link:
                out.append((entry.name, full, is_link, exists, is_dir))
    except Exception:
        pass
    return out

def scan_all_skills():
    import glob
    nvm_bins = sorted(glob.glob(os.path.expanduser('~/.nvm/versions/node/*/bin')), reverse=True)
    extra_p = [os.path.expanduser('~/.local/bin'), os.path.expanduser('~/.npm-global/bin'), os.path.expanduser('~/.bun/bin'), os.path.expanduser('~/.volta/bin'), '/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin'] + nvm_bins[:2]
    env_path = ':'.join(extra_p) + ':' + os.environ.get('PATH', '')
    enabled_set = set(PAYLOAD.get('enabledAgents') or []) if PAYLOAD.get('enabledAgents') else None
    agents_info = []
    for aid in ALL_AGENT_IDS:
        adir = AGENT_DIRS[aid]
        installed = shutil.which(AGENT_BINS[aid], path=env_path) is not None
        if not installed and aid == 'agy':
            installed = os.path.isfile(os.path.join(HOME, '.local', 'bin', 'agy'))
        dir_exists = os.path.isdir(adir)
        # Keep core agents (agy/codex/claude) or any agent that is installed, enabled, or already has a skills dir
        if aid in ('agy', 'codex', 'claude') or installed or dir_exists or (enabled_set and aid in enabled_set):
            agents_info.append({
                'id': aid,
                'label': AGENT_LABELS[aid],
                'dir': adir,
                'installed': installed,
                'dirExists': dir_exists,
            })

    # Collect custom/hub/plugin skills by folder name
    records = {}

    def ensure_rec(name):
        if name not in records:
            records[name] = {
                'name': name,
                'title': name,
                'description': '',
                'canonicalPath': '',
                'inHub': False,
                'sourceKind': 'agent',
                'sourceLabel': '',
                'pluginName': None,
                'isSystem': False,
                'syncable': True,
                'presence': {
                    aid: {'linked': False, 'mode': None, 'path': None, 'broken': False, 'target': None}
                    for aid in ALL_AGENT_IDS
                },
            }
        return records[name]

    # 1. Hub ~/.agents/skills
    for name, full, is_link, exists, is_dir in list_subdirs(HUB_DIR, skip_hidden=True):
        if not is_dir or not is_valid_skill_dir(full):
            continue
        meta = parse_skill_md(full) or {}
        rec = ensure_rec(name)
        rec['title'] = meta.get('title') or name
        rec['description'] = meta.get('description') or rec['description']
        rec['inHub'] = True
        rpath = safe_realpath(full) if is_link else full
        rec['canonicalPath'] = rpath
        if is_link and not rpath.startswith(os.path.abspath(HUB_DIR) + os.sep):
            short_p = rpath.replace(HOME, '~', 1) if rpath.startswith(HOME) else rpath
            rec['sourceKind'] = 'workspace'
            rec['sourceLabel'] = '本地目录 · ' + short_p
        else:
            rec['sourceKind'] = 'hub'
            rec['sourceLabel'] = '~/.agents/skills'

    # 2. Antigravity plugin skills (~/.gemini/config/plugins/*/skills/*)
    plugins_root = os.path.join(HOME, '.gemini', 'config', 'plugins')
    if os.path.isdir(plugins_root):
        for pname, pdir, _, pexists, pis_dir in list_subdirs(plugins_root, skip_hidden=True):
            if not pis_dir:
                continue
            pskills_dir = os.path.join(pdir, 'skills')
            for sname, sfull, is_link, exists, is_dir in list_subdirs(pskills_dir, skip_hidden=True):
                if not is_dir or not is_valid_skill_dir(sfull):
                    continue
                meta = parse_skill_md(sfull) or {}
                rec = ensure_rec(sname)
                if not rec['description']:
                    rec['description'] = meta.get('description') or ''
                if rec['title'] == sname and meta.get('title'):
                    rec['title'] = meta['title']
                if not rec['canonicalPath']:
                    rec['canonicalPath'] = safe_realpath(sfull)
                    rec['sourceKind'] = 'plugin'
                    rec['sourceLabel'] = 'AGY 插件 · ' + pname
                    rec['pluginName'] = pname
                rec['presence']['agy'] = {
                    'linked': True,
                    'mode': 'plugin',
                    'path': sfull,
                    'broken': False,
                    'target': safe_realpath(sfull),
                    'pluginName': pname,
                }

    # 3. Each agent global skills dir
    for aid in ALL_AGENT_IDS:
        adir = AGENT_DIRS[aid]
        for name, full, is_link, exists, is_dir in list_subdirs(adir, skip_hidden=True):
            if is_link and not exists:
                # Broken symlink
                if name in records:
                    records[name]['presence'][aid] = {
                        'linked': False,
                        'mode': 'broken',
                        'path': full,
                        'broken': True,
                        'target': os.readlink(full),
                    }
                continue
            if not is_dir or not is_valid_skill_dir(full):
                continue
            meta = parse_skill_md(full) or {}
            rec = ensure_rec(name)
            if not rec['description']:
                rec['description'] = meta.get('description') or ''
            if rec['title'] == name and meta.get('title'):
                rec['title'] = meta['title']
            rpath = safe_realpath(full)
            if not rec['canonicalPath']:
                rec['canonicalPath'] = rpath
                rec['sourceKind'] = 'agent'
                rec['sourceLabel'] = AGENT_LABELS[aid] + ' 独占'
            rec['presence'][aid] = {
                'linked': True,
                'mode': 'symlink' if is_link else 'dir',
                'path': full,
                'broken': False,
                'target': rpath,
            }

    # 3b. Local workspace / project-level skill directories (e.g. ~/shenlun-fanwen-jingdu/SKILL.md or <proj>/.agents/skills/*)
    ws_candidates = []
    seen_ws_paths = set()
    def add_ws_candidate(folder_path):
        if not folder_path:
            return
        rpath = safe_realpath(folder_path)
        if rpath in seen_ws_paths:
            return
        if not is_valid_skill_dir(rpath):
            return
        seen_ws_paths.add(rpath)
        ws_candidates.append(rpath)

    # Scan direct non-hidden subdirs of HOME
    for name, full, is_link, exists, is_dir in list_subdirs(HOME, skip_hidden=True):
        if is_dir:
            add_ws_candidate(full)
            for rel_sub in ('.agents/skills', '.codex/skills', '.claude/skills'):
                sub_root = os.path.join(full, rel_sub)
                for sname, sfull, _, _, sis_dir in list_subdirs(sub_root, skip_hidden=True):
                    if sis_dir:
                        add_ws_candidate(sfull)

    # Scan configured host projectDirs
    for raw_proj in (PAYLOAD.get('projectDirs') or []):
        try:
            pfull = os.path.abspath(os.path.expanduser(str(raw_proj).strip()))
        except Exception:
            continue
        if not os.path.isdir(pfull):
            continue
        add_ws_candidate(pfull)
        for rel_sub in ('.agents/skills', '.codex/skills', '.claude/skills'):
            sub_root = os.path.join(pfull, rel_sub)
            for sname, sfull, _, _, sis_dir in list_subdirs(sub_root, skip_hidden=True):
                if sis_dir:
                    add_ws_candidate(sfull)

    for wpath in ws_candidates:
        wname = os.path.basename(wpath.rstrip('/'))
        if not wname or wname.startswith('.'):
            continue
        meta = parse_skill_md(wpath) or {}
        rec = ensure_rec(wname)
        if not rec['description']:
            rec['description'] = meta.get('description') or ''
        if rec['title'] == wname and meta.get('title'):
            rec['title'] = meta['title']
        if not rec['canonicalPath']:
            rec['canonicalPath'] = wpath
            short_p = wpath.replace(HOME, '~', 1) if wpath.startswith(HOME) else wpath
            rec['sourceKind'] = 'workspace'
            rec['sourceLabel'] = '本地目录 · ' + short_p
        elif safe_realpath(rec['canonicalPath']) == wpath:
            short_p = wpath.replace(HOME, '~', 1) if wpath.startswith(HOME) else wpath
            rec['sourceKind'] = 'workspace'
            rec['sourceLabel'] = '本地目录 · ' + short_p

    # 4. System built-in skills (read-only info)
    system_skills = []
    # 4a. Codex .system
    codex_sys_dir = os.path.join(HOME, '.codex', 'skills', '.system')
    for name, full, is_link, exists, is_dir in list_subdirs(codex_sys_dir, skip_hidden=True):
        if not is_dir or not is_valid_skill_dir(full):
            continue
        meta = parse_skill_md(full) or {}
        system_skills.append({
            'name': name,
            'title': meta.get('title') or name,
            'description': meta.get('description') or '',
            'canonicalPath': full,
            'inHub': False,
            'sourceKind': 'system',
            'sourceLabel': 'Codex 内置',
            'isSystem': True,
            'syncable': False,
            'systemAgent': 'codex',
            'presence': {
                'agy': {'linked': False, 'mode': None, 'path': None, 'broken': False},
                'codex': {'linked': True, 'mode': 'system', 'path': full, 'broken': False},
                'claude': {'linked': False, 'mode': None, 'path': None, 'broken': False},
            },
        })

    # 4b. Antigravity built-in
    agy_sys_dir = os.path.join(HOME, '.gemini', 'antigravity-cli', 'builtin', 'skills')
    for name, full, is_link, exists, is_dir in list_subdirs(agy_sys_dir, skip_hidden=True):
        if not is_dir or not is_valid_skill_dir(full):
            continue
        meta = parse_skill_md(full) or {}
        system_skills.append({
            'name': name,
            'title': meta.get('title') or name,
            'description': meta.get('description') or '',
            'canonicalPath': full,
            'inHub': False,
            'sourceKind': 'system',
            'sourceLabel': 'AGY 内置',
            'isSystem': True,
            'syncable': False,
            'systemAgent': 'agy',
            'presence': {
                'agy': {'linked': True, 'mode': 'system', 'path': full, 'broken': False},
                'codex': {'linked': False, 'mode': None, 'path': None, 'broken': False},
                'claude': {'linked': False, 'mode': None, 'path': None, 'broken': False},
            },
        })

    custom_list = sorted(records.values(), key=lambda x: (0 if x['sourceKind'] == 'hub' else (1 if x['sourceKind'] == 'workspace' else (2 if x['sourceKind'] == 'agent' else 3)), x['name'].lower()))
    installed_ids = [a['id'] for a in agents_info if a['installed']] or ['agy', 'codex', 'claude']
    unsynced = 0
    for rec in custom_list:
        linked_cnt = sum(1 for aid in installed_ids if rec['presence'][aid]['linked'])
        rec['syncedCount'] = linked_cnt
        rec['totalTargets'] = len(installed_ids)
        rec['fullySynced'] = linked_cnt == len(installed_ids)
        if not rec['fullySynced']:
            unsynced += 1

    return {
        'homeDir': HOME,
        'hubDir': HUB_DIR,
        'agents': agents_info,
        'skills': custom_list,
        'systemSkills': system_skills,
        'summary': {
            'totalCustom': len(custom_list),
            'unsyncedCustom': unsynced,
            'systemCount': len(system_skills),
        },
    }
`;

async function scanHostSkills(host) {
  const py = PY_SCAN_HELPERS + `
print(json.dumps(scan_all_skills(), ensure_ascii=False))
`;
  return runPythonJson(host, py, {}, 15000);
}

async function syncHostSkills(host, { skillName = null, targets = null, includePlugins = true } = {}) {
  const safeTargets = sanitizeTargets(targets);
  const safeName = skillName ? assertSkillName(skillName) : null;
  const py = PY_SCAN_HELPERS + `
os.makedirs(HUB_DIR, exist_ok=True)
targets = PAYLOAD['targets']
only_name = PAYLOAD['skillName']
include_plugins = bool(PAYLOAD['includePlugins'])

snapshot = scan_all_skills()
changes = {'linked': 0, 'promoted': 0, 'skipped': 0, 'details': []}

for rec in snapshot['skills']:
    name = rec['name']
    if only_name and name != only_name:
        continue
    if rec['sourceKind'] == 'plugin' and not include_plugins and not only_name:
        continue

    canonical = rec['canonicalPath']
    if not canonical or not os.path.isdir(canonical):
        changes['skipped'] += 1
        continue

    # If it is a standalone real dir in a single agent (not in hub and not a plugin/workspace), promote to ~/.agents/skills/<name>
    if rec['sourceKind'] == 'agent' and not rec['inHub']:
        hub_target = os.path.join(HUB_DIR, name)
        if not os.path.exists(hub_target) and not os.path.islink(hub_target):
            shutil.move(canonical, hub_target)
            # Replace original agent path with symlink back to hub
            for aid in ALL_AGENT_IDS:
                p = rec['presence'][aid]
                if p.get('mode') == 'dir' and p.get('path') == canonical:
                    os.symlink(hub_target, canonical)
                    break
            canonical = hub_target
            changes['promoted'] += 1
            changes['details'].append('迁移至公共库: ' + name)
    elif rec['sourceKind'] == 'workspace' and not rec['inHub']:
        # Link workspace skill into ~/.agents/skills/<name> without moving the original folder
        hub_target = os.path.join(HUB_DIR, name)
        if not os.path.exists(hub_target) and not os.path.islink(hub_target):
            os.symlink(canonical, hub_target)

    # Create symlinks in each requested target agent dir
    for aid in targets:
        p = rec['presence'].get(aid, {})
        # If Antigravity already loads this skill via plugin, do not create duplicate symlink in ~/.gemini/config/skills
        if aid == 'agy' and p.get('mode') == 'plugin':
            continue
        adir = AGENT_DIRS[aid]
        os.makedirs(adir, exist_ok=True)
        dest = os.path.join(adir, name)
        if os.path.islink(dest):
            if os.path.exists(dest) and safe_realpath(dest) == safe_realpath(canonical):
                continue
            os.unlink(dest)
            os.symlink(canonical, dest)
            changes['linked'] += 1
            changes['details'].append(name + ' -> ' + AGENT_LABELS[aid])
        elif os.path.exists(dest):
            # Real dir already exists there; do not overwrite silently
            if safe_realpath(dest) != safe_realpath(canonical):
                changes['skipped'] += 1
            continue
        else:
            os.symlink(canonical, dest)
            changes['linked'] += 1
            changes['details'].append(name + ' -> ' + AGENT_LABELS[aid])

result = scan_all_skills()
result['changes'] = changes
print(json.dumps(result, ensure_ascii=False))
`;
  return runPythonJson(host, py, { skillName: safeName, targets: safeTargets, includePlugins }, 20000);
}

async function toggleHostSkill(host, { skillName, agent, enabled }) {
  const safeName = assertSkillName(skillName);
  if (!VALID_AGENTS.includes(agent)) {
    throw new Error('无效的 Agent 类型');
  }
  const py = PY_SCAN_HELPERS + `
name = PAYLOAD['skillName']
aid = PAYLOAD['agent']
enabled = bool(PAYLOAD['enabled'])
snapshot = scan_all_skills()
rec = next((s for s in snapshot['skills'] if s['name'] == name), None)
if not rec:
    raise SystemExit('未找到 Skill: ' + name)

adir = AGENT_DIRS[aid]
dest = os.path.join(adir, name)
p = rec['presence'].get(aid, {})

if enabled:
    canonical = rec['canonicalPath']
    if not canonical or not os.path.isdir(canonical):
        raise SystemExit('Skill 源目录不存在')
    if aid == 'agy' and p.get('mode') == 'plugin':
        pass
    else:
        os.makedirs(HUB_DIR, exist_ok=True)
        # Promote single-agent real dir to hub first so symlinks point to stable hub path
        if rec['sourceKind'] == 'agent' and not rec['inHub']:
            hub_target = os.path.join(HUB_DIR, name)
            if not os.path.exists(hub_target) and not os.path.islink(hub_target):
                shutil.move(canonical, hub_target)
                for other_id in ALL_AGENT_IDS:
                    op = rec['presence'][other_id]
                    if op.get('mode') == 'dir' and op.get('path') == canonical:
                        os.symlink(hub_target, canonical)
                        break
                canonical = hub_target
        os.makedirs(adir, exist_ok=True)
        if os.path.islink(dest):
            os.unlink(dest)
            os.symlink(canonical, dest)
        elif os.path.exists(dest):
            if safe_realpath(dest) != safe_realpath(canonical):
                raise SystemExit(AGENT_LABELS[aid] + ' 目录已存在同名实体目录，请先手动处理')
        else:
            os.symlink(canonical, dest)
else:
    if p.get('mode') == 'plugin':
        raise SystemExit('该 Skill 来自 Antigravity 插件，无法单独取消 AGY 挂载')
    if os.path.islink(dest):
        os.unlink(dest)
    elif os.path.exists(dest):
        raise SystemExit('该目录是实体文件夹（非软链接），为避免误删请先同步到公共库或直接删除 Skill')

result = scan_all_skills()
print(json.dumps(result, ensure_ascii=False))
`;
  return runPythonJson(host, py, { skillName: safeName, agent, enabled: Boolean(enabled) }, 15000);
}

async function readHostSkillContent(host, skillName) {
  const safeName = assertSkillName(skillName);
  const py = PY_SCAN_HELPERS + `
name = PAYLOAD['skillName']
snapshot = scan_all_skills()
rec = next((s for s in snapshot['skills'] if s['name'] == name), None)
if not rec:
    rec = next((s for s in snapshot['systemSkills'] if s['name'] == name), None)
if not rec:
    raise SystemExit('未找到 Skill: ' + name)

canonical = rec['canonicalPath']
md_path = os.path.join(canonical, 'SKILL.md')
content = ''
if os.path.isfile(md_path):
    with open(md_path, 'r', encoding='utf-8', errors='replace') as f:
        content = f.read(65536)

files = []
for root, dirs, fnames in os.walk(canonical):
    dirs[:] = [d for d in sorted(dirs) if not d.startswith('.') and d != '__pycache__']
    for fn in sorted(fnames):
        if fn.startswith('.'):
            continue
        rel = os.path.relpath(os.path.join(root, fn), canonical)
        files.append(rel)
        if len(files) >= 60:
            break
    if len(files) >= 60:
        break

print(json.dumps({
    'name': rec['name'],
    'title': rec['title'],
    'path': canonical,
    'sourceLabel': rec['sourceLabel'],
    'content': content,
    'files': files,
}, ensure_ascii=False))
`;
  return runPythonJson(host, py, { skillName: safeName }, 12000);
}

async function deleteHostSkill(host, skillName) {
  const safeName = assertSkillName(skillName);
  const py = PY_SCAN_HELPERS + `
name = PAYLOAD['skillName']
snapshot = scan_all_skills()
rec = next((s for s in snapshot['skills'] if s['name'] == name), None)
if not rec:
    raise SystemExit('未找到可删除的自定义 Skill: ' + name)
if rec['sourceKind'] in ('plugin', 'workspace'):
    raise SystemExit('本地项目目录或插件内置 Skill 不可直接删除，可单独关闭各 Agent 的软链接')

# 1. Remove symlinks in agent dirs (and real dir if it was agent-only)
for aid in ALL_AGENT_IDS:
    dest = os.path.join(AGENT_DIRS[aid], name)
    if os.path.islink(dest):
        os.unlink(dest)
    elif os.path.isdir(dest) and rec['sourceKind'] == 'agent' and safe_realpath(dest) == safe_realpath(rec['canonicalPath']):
        shutil.rmtree(dest)

# 2. Remove from hub
hub_path = os.path.join(HUB_DIR, name)
if os.path.islink(hub_path):
    os.unlink(hub_path)
elif os.path.isdir(hub_path):
    shutil.rmtree(hub_path)

result = scan_all_skills()
print(json.dumps(result, ensure_ascii=False))
`;
  return runPythonJson(host, py, { skillName: safeName }, 15000);
}

function parseGitHubSource(rawInput) {
  const raw = String(rawInput || '').trim();
  if (!raw) throw new Error('请输入 GitHub 仓库（如 owner/repo 或完整链接）');
  if (/[\s;&|`$<>]/.test(raw)) {
    throw new Error('仓库地址包含非法字符');
  }

  // Case 1: owner/repo or owner/repo/subpath
  const shortMatch = raw.match(/^([a-zA-Z0-9._-]+)\/([a-zA-Z0-9._-]+)(?:\/(.+))?$/);
  if (shortMatch) {
    const owner = shortMatch[1];
    const repo = shortMatch[2].replace(/\.git$/, '');
    const subpath = (shortMatch[3] || '').replace(/^\/+|\/+$/g, '');
    return {
      repoUrl: `https://github.com/${owner}/${repo}.git`,
      branch: null,
      subpath
    };
  }

  // Case 2: https://github.com/owner/repo(/tree/branch/subpath)?
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('无法解析仓库地址，请使用 owner/repo 或 https://github.com/owner/repo');
  }
  if (!['https:', 'http:'].includes(url.protocol)) {
    throw new Error('仅支持 http/https 仓库地址');
  }
  const parts = url.pathname.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
  if (url.hostname === 'github.com' && parts.length >= 2) {
    const owner = parts[0];
    const repo = parts[1].replace(/\.git$/, '');
    let branch = null;
    let subpath = '';
    if (parts.length >= 4 && (parts[2] === 'tree' || parts[2] === 'blob')) {
      branch = parts[3];
      subpath = parts.slice(4).join('/');
      if (parts[2] === 'blob' && subpath.endsWith('/SKILL.md')) {
        subpath = subpath.slice(0, -'/SKILL.md'.length);
      }
    }
    return {
      repoUrl: `https://github.com/${owner}/${repo}.git`,
      branch,
      subpath
    };
  }

  return {
    repoUrl: raw,
    branch: null,
    subpath: ''
  };
}

async function installHostSkillFromGit(host, { source, targets = null, overwrite = false } = {}) {
  const parsed = parseGitHubSource(source);
  const safeTargets = sanitizeTargets(targets);

  const py = PY_SCAN_HELPERS + `
import tempfile

repo_url = PAYLOAD['repoUrl']
branch = PAYLOAD['branch']
subpath = PAYLOAD['subpath'] or ''
targets = PAYLOAD['targets']
overwrite = bool(PAYLOAD['overwrite'])

if shutil.which('git') is None:
    raise SystemExit('远端主机未安装 git，无法克隆仓库')

os.makedirs(HUB_DIR, exist_ok=True)
tmpdir = tempfile.mkdtemp(prefix='ssh-ai-skill-')
try:
    cmd = ['git', 'clone', '--depth', '1']
    if branch:
        cmd += ['--branch', branch]
    cmd += [repo_url, os.path.join(tmpdir, 'repo')]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
    if proc.returncode != 0:
        raise SystemExit('git clone 失败: ' + (proc.stderr.strip() or proc.stdout.strip() or '未知错误'))

    repo_dir = os.path.join(tmpdir, 'repo')
    search_root = os.path.normpath(os.path.join(repo_dir, subpath)) if subpath else repo_dir
    if not search_root.startswith(repo_dir) or not os.path.isdir(search_root):
        raise SystemExit('仓库中未找到指定子目录: ' + subpath)

    found = []
    # Check if search_root itself is a skill dir
    if os.path.isfile(os.path.join(search_root, 'SKILL.md')):
        meta = parse_skill_md(search_root) or {}
        raw_name = meta.get('title') or os.path.basename(search_root)
        if raw_name == 'repo':
            raw_name = os.path.basename(repo_url.rstrip('/')).replace('.git', '')
        found.append((raw_name, search_root))
    else:
        for root, dirs, files in os.walk(search_root):
            dirs[:] = [d for d in sorted(dirs) if not d.startswith('.') and d not in ('node_modules', '__pycache__', 'dist', 'build')]
            rel_depth = 0 if root == search_root else len(os.path.relpath(root, search_root).split(os.sep))
            if rel_depth > 4:
                dirs[:] = []
                continue
            if 'SKILL.md' in files:
                meta = parse_skill_md(root) or {}
                folder_name = os.path.basename(root)
                found.append((folder_name, root))
                dirs[:] = []
                if len(found) >= 30:
                    break

    if not found:
        raise SystemExit('该仓库中未发现包含 SKILL.md 的技能目录')

    installed = []
    skipped = []
    for raw_name, src_dir in found:
        clean_name = re.sub(r'[^a-zA-Z0-9._-]+', '-', raw_name.strip()).strip('.-')
        if not clean_name:
            clean_name = 'skill'
        dest_hub = os.path.join(HUB_DIR, clean_name)
        if os.path.exists(dest_hub) or os.path.islink(dest_hub):
            if not overwrite:
                skipped.append(clean_name)
                # Still ensure symlinks exist for already-installed skill
                for aid in targets:
                    adir = AGENT_DIRS[aid]
                    os.makedirs(adir, exist_ok=True)
                    adest = os.path.join(adir, clean_name)
                    if not os.path.exists(adest) and not os.path.islink(adest):
                        os.symlink(dest_hub, adest)
                continue
            if os.path.islink(dest_hub):
                os.unlink(dest_hub)
            else:
                shutil.rmtree(dest_hub)

        shutil.copytree(src_dir, dest_hub, ignore=shutil.ignore_patterns('.git', '.DS_Store', '__pycache__'))
        for aid in targets:
            adir = AGENT_DIRS[aid]
            os.makedirs(adir, exist_ok=True)
            adest = os.path.join(adir, clean_name)
            if os.path.islink(adest):
                os.unlink(adest)
                os.symlink(dest_hub, adest)
            elif not os.path.exists(adest):
                os.symlink(dest_hub, adest)
        installed.append(clean_name)

    result = scan_all_skills()
    result['installResult'] = {
        'installed': installed,
        'skipped': skipped,
        'totalFound': len(found),
    }
    print(json.dumps(result, ensure_ascii=False))
finally:
    shutil.rmtree(tmpdir, ignore_errors=True)
`;

  return runPythonJson(
    host,
    py,
    {
      repoUrl: parsed.repoUrl,
      branch: parsed.branch,
      subpath: parsed.subpath,
      targets: safeTargets,
      overwrite: Boolean(overwrite)
    },
    75000
  );
}

export {
  scanHostSkills,
  syncHostSkills,
  toggleHostSkill,
  readHostSkillContent,
  deleteHostSkill,
  installHostSkillFromGit
};
