import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EFFORT_ORDER,
  parseAgyModels,
  buildAgyPermissions,
  resolveConfigState,
  toolStatus,
  errorCode,
} from './agents.mjs';

const SAMPLE_AGY_MODELS = [
  '\r\x1b[36m⠋\x1b[0m Fetching available models...\r\x1b[K',
  'gemini-4-neon-high             Gemini 4 Neon (High)',
  'gemini-4-neon-xhigh            Gemini 4 Neon (XHigh)',
  'gemini-4-neon-medium           Gemini 4 Neon (Medium)',
  'gemini-4-neon-low              Gemini 4 Neon (Low)',
  'gemini-pro-orchestrator-neon   Orchestrator (Neon)',
  'claude-opus-5-5-low            Claude Opus 5.5 (Low)',
  'claude-opus-5-5-medium         Claude Opus 5.5 (Medium)',
  'claude-opus-5-5-high           Claude Opus 5.5 (High)',
].join('\n');

test('parseAgyModels strips ANSI/spinner frames, groups effort families, and preserves fixed models', () => {
  const models = parseAgyModels(SAMPLE_AGY_MODELS);
  assert.deepEqual(EFFORT_ORDER, ['low', 'medium', 'high', 'xhigh', 'max']);

  const neon = models.find((m) => m.id === 'gemini-4-neon');
  assert.ok(neon, 'expected gemini-4-neon family');
  assert.equal(neon.label, 'Gemini 4 Neon');
  assert.deepEqual(neon.efforts, ['low', 'medium', 'high', 'xhigh']);
  assert.equal(neon.variants.xhigh, 'gemini-4-neon-xhigh');
  assert.equal(neon.variants.high, 'gemini-4-neon-high');

  const orch = models.find((m) => m.id === 'gemini-pro-orchestrator-neon');
  assert.ok(orch, 'expected orchestrator model');
  assert.equal(orch.label, 'Orchestrator (Neon)');
  assert.deepEqual(orch.efforts, []);
  assert.equal(orch.fixedSlug, 'gemini-pro-orchestrator-neon');

  const opus = models.find((m) => m.id === 'claude-opus-5-5');
  assert.ok(opus);
  assert.deepEqual(opus.efforts, ['low', 'medium', 'high']);
});

test('parseAgyModels falls back cleanly on empty or malformed output', () => {
  const fallback = parseAgyModels('\r⠋ Fetching...\n');
  assert.ok(fallback.length >= 2);
  const neon = fallback.find((m) => m.id === 'gemini-4-neon');
  assert.ok(neon);
  assert.ok(neon.efforts.includes('high'));
});

function makeCatalogs({ claudeAvailable = true, agyAvailable = true } = {}) {
  return [
    {
      id: 'claude',
      label: 'Claude Code',
      available: claudeAvailable,
      defaultModel: 'opus',
      defaultEffort: 'high',
      models: [
        { id: 'opus', label: 'Claude Opus', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
        { id: 'sonnet', label: 'Claude Sonnet', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
        { id: 'haiku', label: 'Claude Haiku', efforts: ['low', 'medium', 'high'] },
      ],
    },
    {
      id: 'agy',
      label: 'Antigravity',
      available: agyAvailable,
      defaultModel: 'gemini-4-neon',
      defaultEffort: 'high',
      models: parseAgyModels(SAMPLE_AGY_MODELS),
    },
  ];
}

test('resolveConfigState preserves claude default when both CLIs exist, auto-picks agy when only agy exists', () => {
  const both = resolveConfigState({ settings: {}, env: {}, catalogs: makeCatalogs({ claudeAvailable: true, agyAvailable: true }) });
  assert.equal(both.backend, 'claude');
  assert.equal(both.model, 'opus');
  assert.equal(both.effort, 'high');
  assert.equal(both.resolvedModel, 'opus');

  const agyOnly = resolveConfigState({ settings: {}, env: {}, catalogs: makeCatalogs({ claudeAvailable: false, agyAvailable: true }) });
  assert.equal(agyOnly.backend, 'agy');
  assert.equal(agyOnly.model, 'gemini-4-neon');
  assert.equal(agyOnly.effort, 'high');
  assert.equal(agyOnly.resolvedModel, 'gemini-4-neon-high');
});

test('resolveConfigState gives settings precedence over env vars, unpacks legacy slugs, and prevents illegal efforts', () => {
  const catalogs = makeCatalogs();
  // settings.json overrides env var so UI switching always takes effect
  const fromSettings = resolveConfigState({
    settings: { backend: 'agy', model: 'gemini-4-neon-xhigh' },
    env: { VIBE_LEARNING_BACKEND: 'claude', VIBE_LEARNING_MODEL: 'sonnet' },
    catalogs,
  });
  assert.equal(fromSettings.backend, 'agy');
  assert.equal(fromSettings.model, 'gemini-4-neon');
  assert.equal(fromSettings.effort, 'xhigh');
  assert.equal(fromSettings.resolvedModel, 'gemini-4-neon-xhigh');

  // Fixed-budget orchestrator model drops effort to null
  const fixed = resolveConfigState({
    settings: { backend: 'agy', model: 'gemini-pro-orchestrator-neon', effort: 'high' },
    env: {},
    catalogs,
  });
  assert.equal(fixed.model, 'gemini-pro-orchestrator-neon');
  assert.equal(fixed.effort, null);
  assert.equal(fixed.resolvedModel, 'gemini-pro-orchestrator-neon');

  // Invalid effort 'max' on claude-opus-5-5 clamps to 'high'
  const clamped = resolveConfigState({
    settings: { backend: 'agy', model: 'claude-opus-5-5', effort: 'max' },
    env: {},
    catalogs,
  });
  assert.equal(clamped.model, 'claude-opus-5-5');
  assert.equal(clamped.effort, 'high');
  assert.equal(clamped.resolvedModel, 'claude-opus-5-5-high');

  // Custom Claude model ID is preserved and selectable
  const customClaude = resolveConfigState({
    settings: { backend: 'claude', model: 'claude-opus-4-6', effort: 'medium' },
    env: {},
    catalogs,
  });
  assert.equal(customClaude.backend, 'claude');
  assert.equal(customClaude.model, 'claude-opus-4-6');
  assert.equal(customClaude.effort, 'medium');
  const claudeCat = customClaude.backends.find((b) => b.id === 'claude');
  assert.ok(claudeCat.models.some((m) => m.id === 'claude-opus-4-6'));
});

test('buildAgyPermissions confines writes to files/ and denies writes on sensitive paths and --add-dir sources', () => {
  const cwd = '/tmp/vl-topic';
  const dirs = ['/Users/me/repo-a', '/Users/me/notes'];
  const learn = buildAgyPermissions(cwd, 'learn', dirs, false);

  assert.equal(learn.toolPermission, 'request-review');
  for (const rule of ['command(*)', 'mcp(*)', 'execute_url(*)', 'download_url(*)']) {
    assert.ok(learn.permissions.deny.includes(rule), `missing deny ${rule}`);
  }
  for (const p of ['topic.json', 'data', 'media', 'source']) {
    assert.ok(learn.permissions.deny.includes(`write_file(${cwd}/${p})`), `missing deny for ${p}`);
  }
  for (const d of dirs) {
    assert.ok(learn.permissions.deny.includes(`write_file(${d})`), `missing write deny for source dir ${d}`);
    assert.ok(learn.permissions.allow.includes(`read_file(${d})`), `missing read allow for source dir ${d}`);
  }
  assert.ok(learn.permissions.allow.includes(`write_file(${cwd}/files)`));
  assert.ok(!learn.permissions.allow.includes('read_file(*)'));

  const wideLearn = buildAgyPermissions(cwd, 'learn', dirs, true);
  assert.ok(wideLearn.permissions.allow.includes('read_file(*)'));

  const research = buildAgyPermissions(cwd, 'research', dirs, false);
  assert.ok(research.permissions.deny.includes('write_file(*)'));
  assert.ok(research.permissions.allow.includes('read_url(*)'));

  const none = buildAgyPermissions(cwd, 'none', dirs, false);
  assert.ok(none.permissions.deny.includes('write_file(*)'));
  assert.ok(none.permissions.deny.includes('read_url(*)'));
});

test('toolStatus and errorCode handle both Claude and Antigravity tool names', () => {
  assert.equal(toolStatus('read_file', { Path: '/a/b/foo.js' }), '在读 foo.js');
  assert.equal(toolStatus('search_web', { query: 'MCP protocol' }), '在网上搜「MCP protocol」');
  assert.equal(toolStatus('write_file', { Path: '/a/files/notes.md' }), '在存 notes.md');
  assert.equal(errorCode('401 unauthenticated'), 'session_expired');
  assert.equal(errorCode('rate limit 429'), 'rate_limited');
  assert.equal(errorCode('ECONNREFUSED'), 'network');
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO_DIR = path.dirname(fileURLToPath(import.meta.url));

async function startTempServer() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vl-test-'));
  fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify({ readAnywhere: true }, null, 2) + '\n');
  const topicDir = path.join(home, 'demo');
  fs.mkdirSync(path.join(topicDir, 'data', 'qa'), { recursive: true });
  fs.writeFileSync(path.join(topicDir, 'topic.json'), JSON.stringify({
    schema: 2,
    slug: 'demo',
    title: 'Demo Topic',
    scope: 'Test scope',
    learner: 'Beginner',
    sources: [],
    brief: 'Demo brief',
    starters: ['What is this?'],
    createdAt: '2026-12-14T00:00:00.000Z',
  }, null, 2) + '\n');

  const port = 4300 + Math.floor(Math.random() * 500);
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [path.join(REPO_DIR, 'serve.mjs'), 'run'], {
    env: { ...process.env, VIBE_LEARNING_HOME: home, VIBE_LEARNING_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let ready = false;
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(base + '/__vl', { signal: AbortSignal.timeout(300) });
      if (r.ok) { ready = true; break; }
    } catch { /* wait */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.ok(ready, 'temp serve.mjs failed to start');

  return {
    home,
    port,
    base,
    stop() {
      child.kill('SIGTERM');
      fs.rmSync(home, { recursive: true, force: true });
    },
  };
}

test('HTTP /api/config gets, updates, persists backendPrefs, preserves readAnywhere, and enforces origin/content-type', async () => {
  const srv = await startTempServer();
  try {
    // 1. GET /api/config
    const r1 = await fetch(srv.base + '/api/config');
    assert.equal(r1.status, 200);
    const c1 = await r1.json();
    assert.ok(['claude', 'agy'].includes(c1.backend));
    assert.ok(typeof c1.model === 'string' && c1.model.length > 0);
    assert.ok(Array.isArray(c1.backends) && c1.backends.length === 2);
    assert.ok(typeof c1.configRev === 'number');

    // 2. Origin & Content-Type guards
    const badOrigin = await fetch(srv.base + '/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example' },
      body: JSON.stringify({ backend: 'agy' }),
    });
    assert.equal(badOrigin.status, 403);

    const badType = await fetch(srv.base + '/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'text/plain', Origin: srv.base },
      body: '{}',
    });
    assert.equal(badType.status, 415);

    const revBefore = await (await fetch(srv.base + '/demo/api/rev')).json();
    assert.ok(typeof revBefore.configRev === 'number');

    // 3. Switch to agy + specific model/effort
    await new Promise((r) => setTimeout(r, 20));
    const agyCat = c1.backends.find((b) => b.id === 'agy');
    const agyModelWithEfforts = agyCat.models.find((m) => m.efforts.length >= 2) || agyCat.models[0];
    const targetEffort = agyModelWithEfforts.efforts[0] || null;
    const r2 = await fetch(srv.base + '/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Origin: srv.base },
      body: JSON.stringify({ backend: 'agy', model: agyModelWithEfforts.id, effort: targetEffort }),
    });
    assert.equal(r2.status, 200);
    const c2 = await r2.json();
    assert.equal(c2.backend, 'agy');
    assert.equal(c2.model, agyModelWithEfforts.id);
    assert.equal(c2.effort, targetEffort);

    // Verify settings.json preserves readAnywhere: true and stores backendPrefs
    const saved = JSON.parse(fs.readFileSync(path.join(srv.home, 'settings.json'), 'utf8'));
    assert.equal(saved.readAnywhere, true);
    assert.equal(saved.backend, 'agy');
    assert.equal(saved.backendPrefs.agy.model, agyModelWithEfforts.id);

    // 4. Switch to claude -> sonnet/medium, then back to agy and verify agy prefs restored
    const r3 = await fetch(srv.base + '/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Origin: srv.base },
      body: JSON.stringify({ backend: 'claude', model: 'sonnet', effort: 'medium' }),
    });
    const c3 = await r3.json();
    assert.equal(c3.backend, 'claude');
    assert.equal(c3.model, 'sonnet');
    assert.equal(c3.effort, 'medium');

    const r4 = await fetch(srv.base + '/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Origin: srv.base },
      body: JSON.stringify({ backend: 'agy' }),
    });
    const c4 = await r4.json();
    assert.equal(c4.backend, 'agy');
    assert.equal(c4.model, agyModelWithEfforts.id);
    assert.equal(c4.effort, targetEffort);

    // 5. rev endpoint reflects updated configRev
    const revAfter = await (await fetch(srv.base + '/demo/api/rev')).json();
    assert.ok(revAfter.configRev >= revBefore.configRev);
  } finally {
    srv.stop();
  }
});

test('i18n dictionary has 100% zh/en key parity and localizes tool statuses', async () => {
  const { LANGS, normalizeLang, DICT, STARTERS, t } = await import('./i18n.mjs');
  assert.deepEqual(LANGS, ['zh', 'en']);
  assert.equal(normalizeLang('en'), 'en');
  assert.equal(normalizeLang('EN'), 'en');
  assert.equal(normalizeLang('fr'), 'zh');

  const zhKeys = Object.keys(DICT.zh).sort();
  const enKeys = Object.keys(DICT.en).sort();
  assert.deepEqual(zhKeys, enKeys, 'zh and en dictionaries must have identical keys');
  for (const k of zhKeys) {
    assert.ok(typeof DICT.zh[k] === 'string' && DICT.zh[k].length > 0, `empty zh key ${k}`);
    assert.ok(typeof DICT.en[k] === 'string' && DICT.en[k].length > 0, `empty en key ${k}`);
  }
  assert.ok(Array.isArray(STARTERS.zh) && STARTERS.zh.length >= 3);
  assert.ok(Array.isArray(STARTERS.en) && STARTERS.en.length >= 3);
  assert.ok(t('en', 'map').length > 0);

  assert.equal(toolStatus('WebSearch', { query: 'MCP' }, 'en'), 'Searching web "MCP"');
  assert.equal(toolStatus('WebSearch', { query: 'MCP' }, 'zh'), '在网上搜「MCP」');
});

test('HTTP /api/spec and lang switching serve English specs and <html lang="en">', async () => {
  const srv = await startTempServer();
  try {
    const spEn = await fetch(srv.base + '/api/spec?lang=en');
    assert.equal(spEn.status, 200);
    const jEn = await spEn.json();
    assert.equal(jEn.lang, 'en');
    assert.match(jEn.spec, /Answer Format/i);

    const spZh = await fetch(srv.base + '/api/spec?lang=zh');
    assert.equal(spZh.status, 200);
    const jZh = await spZh.json();
    assert.equal(jZh.lang, 'zh');
    assert.match(jZh.spec, /回答格式/);

    const rPut = await fetch(srv.base + '/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Origin: srv.base },
      body: JSON.stringify({ lang: 'en' }),
    });
    assert.equal(rPut.status, 200);
    const cfg = await rPut.json();
    assert.equal(cfg.lang, 'en');

    const homeHtml = await (await fetch(srv.base + '/')).text();
    assert.match(homeHtml, /<html lang="en">/);

    const topicHtml = await (await fetch(srv.base + '/demo/')).text();
    assert.match(topicHtml, /<html lang="en">/);
    assert.match(topicHtml, /Answer Format/);
  } finally {
    srv.stop();
  }
});

test('parseAgyModels parses single-tab-separated piped agy models output and bare-before-variant order', () => {
  const piped = [
    'gemini-4-neon-high\tGemini 4 Neon (High)',
    'gemini-4-neon-low\tGemini 4 Neon (Low)',
    'gemini-4-carbon-high\tGemini 4 Carbon (High)',
    'gemini-pro-orchestrator-neon\tOrchestrator (Neon)',
    'custom-foo\tCustom Foo',
    'custom-foo-high\tCustom Foo (High)',
  ].join('\n');
  const models = parseAgyModels(piped);
  assert.ok(models.some((m) => m.id === 'gemini-4-carbon'), 'must parse tab-separated models without falling back');
  assert.ok(models.some((m) => m.id === 'gemini-pro-orchestrator-neon'), 'must parse tab-separated fixed models');
  const foo = models.find((m) => m.id === 'custom-foo');
  assert.ok(foo && foo.variants?.high === 'custom-foo-high', 'must initialize variants if bare slug preceded variant');
});

test('template.html renderComposer preserves note-page placeholder and localizes English sub-prompts/views', () => {
  const tpl = fs.readFileSync(path.join(REPO_DIR, 'template.html'), 'utf8');
  assert.ok(
    !tpl.includes("retellOf(S.page) && !pageQAs(S.page).length ? L('retellPlaceholder') : L('askPlaceholder')"),
    'renderComposer must check S.page for askPagePlaceholder instead of overwriting note-page placeholder',
  );
  assert.ok(tpl.includes("L('colorMark')"), 'note color picker button must use L("colorMark")');
  assert.ok(tpl.includes("L('clearColor')"), 'color popover clear button must use L("clearColor")');
  assert.ok(tpl.includes('[Retell Page]'), 'retellBrief must support English prompt framing');
  assert.ok(tpl.includes('Q: '), 'qaGist must support English framing');

  const home = fs.readFileSync(path.join(REPO_DIR, 'home.html'), 'utf8');
  assert.ok(home.includes('cfgSig('), 'home.html poll() must guard renderModelPop() with config signature');
});
