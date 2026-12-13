// 本机命令行 AI 后端抽象层（Claude Code / Antigravity CLI）
// 职责：CLI 检测、动态模型发现与思考强度折叠、非法配置归一化、权限沙箱、流式进程调用与错误归类。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn, execFile } from 'node:child_process';

export const EFFORT_ORDER = ['low', 'medium', 'high', 'xhigh', 'max'];
const PREFERRED_EFFORT_ORDER = ['high', 'medium', 'low', 'xhigh', 'max'];
export const EFFORT_LABELS = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', max: 'Max' };

export const SYSTEM_ZH = '你在学习者自己电脑上的学习页面里当导师。回答格式、规则和材料都在用户消息里，严格照着做。';
export const SYSTEM_EN = 'You are a tutor inside a local visual learning app on the learner’s computer. Follow the answer format, rules, and materials in the user message strictly.';

// Claude Code 工具权限：[能用的工具, 不用问就允许的]；没列进第二项的在 --permission-mode dontAsk 下一律拒绝
const CLAUDE_TOOLS = {
  learn: ['Read,Grep,Glob,WebSearch,WebFetch,Write,Edit', 'WebSearch,WebFetch,Edit(./files/**)'],
  research: ['Read,Grep,Glob,WebSearch,WebFetch', 'WebSearch,WebFetch'],
};
const READ_ANYWHERE = 'Read,Grep,Glob';

const NARROW = {
  zh: {
    claude: '\n\n这台电脑上，你只读得到这个学习项目的文件夹，和材料里列出的资料路径，别处的文件读不到。学习者想让你读他电脑上别的文件，可以在 Claude Code 里说「让 Vibe Learning 能读我电脑上的文件」。',
    agy: '\n\n这台电脑上，你只读得到这个学习项目的文件夹，和材料里列出的资料路径，别处的文件读不到。学习者想让你读他电脑上别的文件，可以在 Antigravity 里说「让 Vibe Learning 能读我电脑上的文件」。',
  },
  en: {
    claude: '\n\nOn this computer, you can only read this learning project folder and the source paths listed in the materials. If the learner wants you to read other files on their computer, they can ask Claude Code to enable readAnywhere for Vibe Learning.',
    agy: '\n\nOn this computer, you can only read this learning project folder and the source paths listed in the materials. If the learner wants you to read other files on their computer, they can ask Antigravity to enable readAnywhere for Vibe Learning.',
  },
};

// 从 Claude Code / Antigravity 里启动时会带上会话环境变量，传给子进程会让它以为自己是嵌套会话
const CLAUDE_SESSION_ENV = ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_SESSION_ATTENDED', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_EXECPATH', 'CLAUDE_PID', 'CLAUDE_EFFORT'];
const AGY_SESSION_ENV = ['ANTIGRAVITY_AGENT', 'ANTIGRAVITY_CONVERSATION_ID', 'ANTIGRAVITY_CSRF_TOKEN', 'ANTIGRAVITY_LS_ADDRESS', 'ANTIGRAVITY_LS_VERSION', 'ANTIGRAVITY_PROJECT_ID', 'ANTIGRAVITY_TRAJECTORY_ID', 'ANTIGRAVITY_SOURCE_METADATA', 'ANTIGRAVITY_PLUGIN_SHIM_DIR', 'AGY_REQUIRE_AUTHENTICATED_UI_BOOTSTRAP'];

const CLAUDE_DEFAULT_MODELS = [
  { id: 'opus', label: 'Claude Opus', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { id: 'sonnet', label: 'Claude Sonnet', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { id: 'haiku', label: 'Claude Haiku', efforts: ['low', 'medium', 'high'] },
];

const FALLBACK_AGY_MODELS = [
  {
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon',
    efforts: ['low', 'medium', 'high', 'xhigh'],
    variants: {
      low: 'gemini-4-neon-low',
      medium: 'gemini-4-neon-medium',
      high: 'gemini-4-neon-high',
      xhigh: 'gemini-4-neon-xhigh',
    },
  },
  {
    id: 'claude-opus-5-5',
    label: 'Claude Opus 5.5',
    efforts: ['low', 'medium', 'high'],
    variants: {
      low: 'claude-opus-5-5-low',
      medium: 'claude-opus-5-5-medium',
      high: 'claude-opus-5-5-high',
    },
  },
  {
    id: 'claude-sonnet-5-5',
    label: 'Claude Sonnet 5.5',
    efforts: ['low', 'medium', 'high'],
    variants: {
      low: 'claude-sonnet-5-5-low',
      medium: 'claude-sonnet-5-5-medium',
      high: 'claude-sonnet-5-5-high',
    },
  },
];

const AGY_CACHE_TTL_MS = 60_000;
let agyModelsCache = { at: 0, models: null };

function cloneModels(models) {
  return models.map((m) => ({
    ...m,
    efforts: [...m.efforts],
    ...(m.variants ? { variants: { ...m.variants } } : {}),
  }));
}

function stripAnsi(text) {
  return String(text ?? '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
}

// 解析 `agy models` 输出：去掉 spinner / ANSI 转义，将末尾带 -(low|medium|high|xhigh|max) 的变体按模型族折叠
export function parseAgyModels(raw) {
  const cleaned = stripAnsi(raw);
  const families = new Map();
  const order = [];
  const effortSuffix = /-(low|medium|high|xhigh|max)$/i;
  const labelSuffix = /\s*\((low|medium|high|xhigh|max)\)\s*$/i;

  for (const line of cleaned.split(/\r?\n/)) {
    // 同一行可能包含多个 \r 覆写的 spinner 帧，取最后一个非空段
    const segment = line.split('\r').map((s) => s.trim()).filter(Boolean).pop() || '';
    if (!segment || /Fetching available models/i.test(segment)) continue;
    const m = /^([a-z0-9][a-z0-9._-]*)(?:\t+|\s{2,})(.+?)\s*$/i.exec(segment);
    if (!m) continue;
    const slug = m[1].trim();
    const rawLabel = m[2].trim();
    const em = effortSuffix.exec(slug);
    if (em) {
      const effort = em[1].toLowerCase();
      const familyId = slug.slice(0, -(effort.length + 1));
      const baseLabel = rawLabel.replace(labelSuffix, '').trim() || familyId;
      let fam = families.get(familyId);
      if (!fam) {
        fam = { id: familyId, label: baseLabel, efforts: [], variants: {} };
        families.set(familyId, fam);
        order.push(fam);
      }
      if (!fam.variants) fam.variants = {};
      if (!fam.efforts.includes(effort)) fam.efforts.push(effort);
      fam.variants[effort] = slug;
    } else if (!families.has(slug)) {
      const fam = { id: slug, label: rawLabel, efforts: [], fixedSlug: slug };
      families.set(slug, fam);
      order.push(fam);
    }
  }

  for (const fam of order) {
    fam.efforts.sort((a, b) => EFFORT_ORDER.indexOf(a) - EFFORT_ORDER.indexOf(b));
  }
  return order.length ? order : cloneModels(FALLBACK_AGY_MODELS);
}

// 构造 Antigravity `--settings` 权限配置（Deny > Ask > Allow，且 deny write_file 不影响 read_file）
export function buildAgyPermissions(cwd, tools, dirs = [], wide = false) {
  const deny = ['command(*)', 'mcp(*)', 'execute_url(*)', 'download_url(*)'];
  const allow = [];
  const safeDirs = Array.isArray(dirs) ? dirs.filter(Boolean) : [];
  if (tools === 'learn') {
    deny.push(
      `write_file(${path.join(cwd, 'topic.json')})`,
      `write_file(${path.join(cwd, 'data')})`,
      `write_file(${path.join(cwd, 'media')})`,
      `write_file(${path.join(cwd, 'source')})`,
      ...safeDirs.map((d) => `write_file(${d})`),
    );
    allow.push(
      'read_url(*)',
      `read_file(${cwd})`,
      `write_file(${path.join(cwd, 'files')})`,
      ...safeDirs.map((d) => `read_file(${d})`),
    );
    if (wide) allow.push('read_file(*)');
  } else if (tools === 'research') {
    deny.push('write_file(*)');
    allow.push('read_url(*)', `read_file(${cwd})`, ...safeDirs.map((d) => `read_file(${d})`));
    if (wide) allow.push('read_file(*)');
  } else {
    deny.push('write_file(*)', 'read_file(*)', 'read_url(*)');
  }
  return { toolPermission: 'request-review', permissions: { deny, allow } };
}

function extraBinDirs() {
  const home = os.homedir();
  return [
    path.join(home, '.local', 'bin'),
    path.join(home, '.npm-global', 'bin'),
    path.join(home, '.claude', 'local'),
    path.join(home, '.gemini', 'antigravity', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ];
}

export function findCli(name, env = process.env) {
  const pathDirs = String(env?.PATH || '').split(path.delimiter).filter(Boolean);
  const seen = new Set();
  for (const dir of [...pathDirs, ...extraBinDirs()]) {
    if (!dir || seen.has(dir)) continue;
    seen.add(dir);
    const full = path.join(dir, name);
    try {
      fs.accessSync(full, fs.constants.X_OK);
      if (fs.statSync(full).isFile()) return full;
    } catch { /* 不在这里 */ }
  }
  return '';
}

export function detectBackends(env = process.env) {
  return {
    claude: !!findCli('claude', env),
    agy: !!findCli('agy', env),
  };
}

function cleanEnv(baseEnv, stripKeys) {
  const env = { ...baseEnv };
  for (const k of stripKeys) delete env[k];
  return env;
}

export async function fetchAgyModels({ refresh = false, env = process.env } = {}) {
  const now = Date.now();
  if (!refresh && agyModelsCache.models && now - agyModelsCache.at < AGY_CACHE_TTL_MS) {
    return cloneModels(agyModelsCache.models);
  }
  const bin = findCli('agy', env);
  if (!bin) return cloneModels(FALLBACK_AGY_MODELS);
  const raw = await new Promise((resolve) => {
    execFile(bin, ['models'], { env: cleanEnv(env, AGY_SESSION_ENV), timeout: 15_000, maxBuffer: 512 * 1024 }, (err, stdout, stderr) => {
      resolve(err && !stdout ? '' : String(stdout || '') + '\n' + String(stderr || ''));
    });
  });
  const parsed = parseAgyModels(raw);
  agyModelsCache = { at: Date.now(), models: cloneModels(parsed) };
  return parsed;
}

export async function getBackendCatalogs({ refresh = false, env = process.env } = {}) {
  const avail = detectBackends(env);
  const agyModels = avail.agy ? await fetchAgyModels({ refresh, env }) : cloneModels(FALLBACK_AGY_MODELS);
  const agyDefault = agyModels.find((m) => m.id === 'gemini-4-neon') || agyModels[0];
  const agyDefaultEffort = pickValidEffort(agyDefault?.efforts, 'high');
  return [
    {
      id: 'claude',
      label: 'Claude Code',
      available: avail.claude,
      defaultModel: 'opus',
      defaultEffort: 'high',
      models: cloneModels(CLAUDE_DEFAULT_MODELS),
    },
    {
      id: 'agy',
      label: 'Antigravity',
      available: avail.agy,
      defaultModel: agyDefault?.id || 'gemini-4-neon',
      defaultEffort: agyDefaultEffort,
      models: agyModels,
    },
  ];
}

function normalizeBackendId(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (s === 'claude' || s === 'agy') return s;
  return '';
}

function normalizeEffort(v) {
  const s = String(v ?? '').trim().toLowerCase();
  return EFFORT_ORDER.includes(s) ? s : '';
}

function pickValidEffort(efforts, desired) {
  if (!Array.isArray(efforts) || !efforts.length) return null;
  if (desired && efforts.includes(desired)) return desired;
  for (const level of PREFERRED_EFFORT_ORDER) {
    if (efforts.includes(level)) return level;
  }
  return efforts[0];
}

// 单一真相归一化：保证 backend / model / effort / resolvedModel 永远是合法组合
export function resolveConfigState({ settings = {}, env = {}, catalogs, override = {} }) {
  const s = settings && typeof settings === 'object' ? settings : {};
  const o = override && typeof override === 'object' ? override : {};
  const list = catalogs.map((c) => ({ ...c, models: cloneModels(c.models) }));
  const byId = new Map(list.map((c) => [c.id, c]));

  // 1. 解析 backend：单次请求覆盖 > settings.json > 环境变量 > 自动检测（claude 优先保兼容，仅装 agy 时自动选 agy）
  const explicitBackend = normalizeBackendId(o.backend) || normalizeBackendId(s.backend) || normalizeBackendId(env?.VIBE_LEARNING_BACKEND);
  const claudeAvail = !!byId.get('claude')?.available;
  const agyAvail = !!byId.get('agy')?.available;
  const autoBackend = claudeAvail ? 'claude' : agyAvail ? 'agy' : 'claude';
  const backendId = explicitBackend || autoBackend;
  const catalog = byId.get(backendId) || list[0];

  // 2. 解析期望的 model 和 effort
  const pref = s.backendPrefs && typeof s.backendPrefs === 'object' ? s.backendPrefs[backendId] : null;
  const activeMatchesSettings = !explicitBackend || normalizeBackendId(s.backend) === backendId || (!s.backend && backendId === autoBackend);
  const rawModel = String(
    o.model
    ?? (activeMatchesSettings ? s.model : undefined)
    ?? pref?.model
    ?? (backendId === normalizeBackendId(env?.VIBE_LEARNING_BACKEND) || !env?.VIBE_LEARNING_BACKEND ? env?.VIBE_LEARNING_MODEL : undefined)
    ?? catalog.defaultModel,
  ).trim();

  const rawEffort = normalizeEffort(
    o.effort
    ?? (activeMatchesSettings ? s.effort : undefined)
    ?? pref?.effort
    ?? env?.VIBE_LEARNING_EFFORT
    ?? catalog.defaultEffort,
  );

  // 3. 查找模型族（兼容老配置里直接写完整变体 slug，如 gemini-4-neon-xhigh）
  let family = catalog.models.find((m) => m.id === rawModel);
  let unpackedEffort = '';
  if (!family && rawModel) {
    for (const m of catalog.models) {
      if (m.fixedSlug === rawModel) { family = m; break; }
      if (m.variants) {
        const hit = Object.entries(m.variants).find(([, slug]) => slug === rawModel);
        if (hit) { family = m; unpackedEffort = hit[0]; break; }
      }
    }
  }
  // Claude 允许用户在 settings/env 里写自定义完整模型 ID
  if (!family && backendId === 'claude' && rawModel && /^[a-z0-9][a-z0-9._:-]{1,80}$/i.test(rawModel)) {
    family = { id: rawModel, label: rawModel, efforts: ['low', 'medium', 'high', 'xhigh', 'max'] };
    catalog.models.push(family);
  }
  if (!family) {
    family = catalog.models.find((m) => m.id === catalog.defaultModel) || catalog.models[0];
  }

  // 4. 校验思考强度：有显式 effort 用显式，其次用从 slug 解出的 effort，非法则夹紧到最近可用档位；固定预算模型归为 null
  const explicitEffort = normalizeEffort(o.effort)
    || (activeMatchesSettings ? normalizeEffort(s.effort) : '')
    || normalizeEffort(pref?.effort)
    || unpackedEffort
    || normalizeEffort(env?.VIBE_LEARNING_EFFORT);
  const effort = pickValidEffort(family.efforts, explicitEffort || rawEffort);
  const resolvedModel = backendId === 'agy'
    ? (effort && family.variants?.[effort]) || family.fixedSlug || family.id
    : family.id;

  return {
    backend: backendId,
    backendLabel: catalog.label,
    model: family.id,
    modelLabel: family.label,
    effort,
    effortLabel: effort ? EFFORT_LABELS[effort] : '',
    resolvedModel,
    backends: list,
  };
}

// topic.json 的 sources 里写的、确实存在的文件夹（是文件就用它所在的文件夹）
function sourceDirs(cwd) {
  let topic = null;
  try { topic = JSON.parse(fs.readFileSync(path.join(cwd, 'topic.json'), 'utf8')); } catch { /* 忽略 */ }
  const out = new Set();
  for (const s of Array.isArray(topic?.sources) ? topic.sources : []) {
    const p = typeof s?.path === 'string' ? s.path.replace(/^~(?=\/|$)/, os.homedir()) : '';
    if (!p || !path.isAbsolute(p)) continue;
    try { out.add(fs.statSync(p).isDirectory() ? p : path.dirname(p)); } catch { /* 不在了 */ }
  }
  return [...out].slice(0, 8);
}

export function startAgent({
  prompt,
  cwd,
  tools,
  settings = {},
  env = process.env,
  lang = 'zh',
  override = {},
  catalogs = null,
  onDelta = () => {},
  onStatus = () => {},
}) {
  let inner = null;
  let cancelled = false;
  let settle;
  const done = new Promise((r) => { settle = r; });

  (async () => {
    const cats = catalogs || await getBackendCatalogs({ env });
    if (cancelled) { settle({ error: 'cancelled', text: '' }); return; }
    const resolved = resolveConfigState({ settings, env, catalogs: cats, override });
    const opts = { prompt, cwd, tools, settings, env, lang: lang === 'en' ? 'en' : 'zh', resolved, onDelta, onStatus };
    inner = resolved.backend === 'agy' ? startAgy(opts) : startClaude(opts);
    const result = await inner.done;
    settle(result);
  })().catch((e) => {
    settle({ error: 'upstream_error', message: String(e?.message || e).slice(0, 400), text: '' });
  });

  return {
    done,
    kill() {
      cancelled = true;
      if (inner) inner.kill();
    },
  };
}

function startAgy({ prompt, cwd, tools, settings, env, lang, resolved, onDelta, onStatus }) {
  const childEnv = cleanEnv(env, AGY_SESSION_ENV);
  const bin = findCli('agy', env) || 'agy';
  const hasTools = tools === 'learn' || tools === 'research';
  const wide = hasTools && settings?.readAnywhere === true;
  const dirs = hasTools ? sourceDirs(cwd) : [];
  const perms = buildAgyPermissions(cwd, tools, dirs, wide);
  const system = lang === 'en' ? SYSTEM_EN : SYSTEM_ZH;
  const scopeNote = !hasTools
    ? (lang === 'en' ? '\n\nDo not call any tools for this turn. Output directly as instructed.' : '\n\n本次不要调用任何工具，直接按要求输出。')
    : (!wide ? NARROW[lang].agy : '') + (tools === 'learn'
      ? (lang === 'en'
        ? '\n\nYou may only write files inside ./files/ in the current directory. Never modify topic.json or data/, and never run shell commands.'
        : '\n\n只能往当前目录的 files/ 里保存文件，不要修改 topic.json 或 data/，不要执行终端命令。')
      : (lang === 'en'
        ? '\n\nOnly research and output the requested JSON. Do not modify or create any files, and do not run shell commands.'
        : '\n\n本次只需调研并输出 JSON，不要修改或创建任何文件，不要执行终端命令。'));
  const fullPrompt = system + scopeNote + '\n\n' + prompt;
  const args = [
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--disable-slash-commands',
    '--sandbox',
    '--model', resolved.resolvedModel,
    '--settings', JSON.stringify(perms),
    ...dirs.flatMap((d) => ['--add-dir', d]),
  ];
  const child = spawn(bin, args, { cwd, env: childEnv, stdio: ['pipe', 'pipe', 'pipe'] });
  let text = '';
  let stderr = '';
  const seenTools = new Set();
  let settle;
  const done = new Promise((r) => { settle = r; });
  let over = false;
  const meta = {
    backend: 'agy',
    model: resolved.model,
    modelLabel: resolved.modelLabel,
    effort: resolved.effort,
    resolvedModel: resolved.resolvedModel,
  };
  const finish = (o) => { if (!over) { over = true; settle(o); } };

  child.on('error', (e) => finish({ error: e.code === 'ENOENT' ? 'no_cli' : 'upstream_error', message: e.message, text }));
  child.stdin.on('error', () => {});
  child.stdin.end(JSON.stringify({ event: 'user', message: { content: fullPrompt } }) + '\n');
  child.stderr.on('data', (b) => { stderr = (stderr + b).slice(-4000); });
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let o;
    try { o = JSON.parse(line); } catch { return; }
    if (o.event === 'step_update') {
      const u = o.step_update;
      if (!u) return;
      if (u.step_type === 'agent_response' && typeof u.text_delta === 'string' && u.text_delta) {
        text += u.text_delta;
        if (!over) onDelta(u.text_delta);
      } else if (u.step_type === 'tool' && !seenTools.has(u.step_index)) {
        seenTools.add(u.step_index);
        text = '';
        if (!over) onStatus(toolStatus(u.tool_name || u.tool_info?.name, u.tool_info?.parameters, lang));
      }
    } else if (o.event === 'result') {
      const r = o.result ?? {};
      if (r.status !== 'SUCCESS') {
        finish({ error: errorCode(r.error || r.status), message: String(r.error || r.status || '').slice(0, 400), text });
      } else {
        finish({ text: typeof r.response === 'string' && r.response ? r.response : text, ...meta });
      }
    }
  });
  child.on('close', () => {
    if (over) return;
    if (stderr.trim()) console.error(new Date().toISOString(), 'agy：', stderr.trim().slice(-800));
    finish(text ? { text, ...meta } : { error: errorCode(stderr), message: stderr.trim().slice(-400), text });
  });
  return { done, kill: () => { if (!over) { finish({ error: 'cancelled', text }); child.kill('SIGTERM'); } } };
}

function startClaude({ prompt, cwd, tools, settings, env, lang, resolved, onDelta, onStatus }) {
  const childEnv = cleanEnv(env, CLAUDE_SESSION_ENV);
  const bin = findCli('claude', env) || 'claude';
  const t = CLAUDE_TOOLS[tools];
  const wide = t && settings?.readAnywhere === true;
  const access = !t ? [] : [
    '--allowedTools', wide ? READ_ANYWHERE + ',' + t[1] : t[1],
    ...sourceDirs(cwd).flatMap((d) => ['--add-dir', d]),
    '--permission-mode', 'dontAsk',
  ];
  const system = (lang === 'en' ? SYSTEM_EN : SYSTEM_ZH) + (t && !wide ? NARROW[lang].claude : '');
  const args = [
    '-p', '--safe-mode', '--tools', t ? t[0] : '', ...access,
    '--strict-mcp-config', '--no-session-persistence',
    '--model', resolved.resolvedModel,
    ...(resolved.effort ? ['--effort', resolved.effort] : []),
    '--system-prompt', system,
    '--output-format', 'stream-json', '--include-partial-messages', '--verbose',
  ];
  const child = spawn(bin, args, { cwd, env: childEnv, stdio: ['pipe', 'pipe', 'pipe'] });
  let text = '';
  let stderr = '';
  let settle;
  const done = new Promise((r) => { settle = r; });
  let over = false;
  const meta = {
    backend: 'claude',
    model: resolved.model,
    modelLabel: resolved.modelLabel,
    effort: resolved.effort,
    resolvedModel: resolved.resolvedModel,
  };
  const finish = (o) => { if (!over) { over = true; settle(o); } };

  child.on('error', (e) => finish({ error: e.code === 'ENOENT' ? 'no_cli' : 'upstream_error', message: e.message, text }));
  child.stdin.on('error', () => {});
  child.stdin.end(prompt);
  child.stderr.on('data', (b) => { stderr = (stderr + b).slice(-4000); });
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let o;
    try { o = JSON.parse(line); } catch { return; }
    if (o.type === 'stream_event' && o.event?.type === 'content_block_delta' && o.event.delta?.type === 'text_delta') {
      text += o.event.delta.text;
      if (!over) onDelta(o.event.delta.text);
    } else if (o.type === 'assistant' && Array.isArray(o.message?.content)) {
      for (const c of o.message.content) {
        if (c?.type !== 'tool_use') continue;
        text = '';
        if (!over) onStatus(toolStatus(c.name, c.input, lang));
      }
    } else if (o.type === 'result') {
      if (o.is_error || o.subtype !== 'success') {
        finish({ error: errorCode(o.result ?? o.subtype), message: String(o.result ?? o.subtype ?? '').slice(0, 400), text });
      } else {
        finish({ text: typeof o.result === 'string' && o.result ? o.result : text, ...meta });
      }
    }
  });
  child.on('close', () => {
    if (over) return;
    if (stderr.trim()) console.error(new Date().toISOString(), 'claude -p：', stderr.trim().slice(-800));
    finish(text ? { text, ...meta } : { error: errorCode(stderr), message: stderr.trim().slice(-400), text });
  });
  return { done, kill: () => { if (!over) { finish({ error: 'cancelled', text }); child.kill('SIGTERM'); } } };
}

export function toolStatus(name, input, lang = 'zh') {
  const i = input ?? {};
  const en = lang === 'en';
  const base = (f) => String(f ?? '').split('/').filter(Boolean).pop() ?? '';
  const cut = (v) => { const t = String(v ?? ''); return t.length > 40 ? t.slice(0, 40) + '…' : t; };
  if (name === 'Read' || name === 'view_file' || name === 'read_file') {
    const f = base(i.file_path || i.AbsolutePath || i.Path);
    return en ? 'Reading ' + f : '在读 ' + f;
  }
  if (name === 'Grep' || name === 'grep_search') {
    const q = cut(i.pattern || i.Query);
    return en ? `Searching "${q}"` : '在搜「' + q + '」';
  }
  if (name === 'Glob' || name === 'find_by_name' || name === 'list_dir') {
    const p = cut(i.pattern || i.Pattern || i.SearchDirectory || i.DirectoryPath);
    return en ? 'Finding files ' + p : '在找文件 ' + p;
  }
  if (name === 'WebSearch' || name === 'search_web') {
    const q = cut(i.query);
    return en ? `Searching web "${q}"` : '在网上搜「' + q + '」';
  }
  if (name === 'WebFetch' || name === 'read_url_content') {
    try {
      const host = new URL(i.url || i.Url).host;
      return en ? 'Reading ' + host : '在看网页 ' + host;
    } catch {
      return en ? 'Reading webpage' : '在看网页';
    }
  }
  if (name === 'Write' || name === 'Edit' || name === 'write_to_file' || name === 'write_file' || name === 'replace_file_content' || name === 'multi_replace_file_content' || name === 'edit_file') {
    const f = base(i.file_path || i.TargetFile || i.Path);
    return en ? 'Saving ' + f : '在存 ' + f;
  }
  return en ? 'Researching' : '在查资料';
}

export function errorCode(msg) {
  const s = String(msg ?? '');
  if (/not logged in|log ?in|\/login|auth|unauthenticated|credential|api key|401/i.test(s)) return 'session_expired';
  if (/ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|Unable to connect|fetch failed|network|socket hang up|timed? ?out/i.test(s)) return 'network';
  if (/rate.?limit|usage limit|limit reached|quota|overloaded|429|529/i.test(s)) return 'rate_limited';
  if (/prompt is too long|too long|context length/i.test(s)) return 'prompt_too_large';
  return 'upstream_error';
}
