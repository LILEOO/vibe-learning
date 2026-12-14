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
import { mergeTopicSources, normalizeLocalFolder } from './serve.mjs';

const REPO_DIR = path.dirname(fileURLToPath(import.meta.url));

test('normalizeLocalFolder validates directories, expands home, and reports path errors', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'vl-normalize-'));
  const dir = path.join(base, 'folder');
  const file = path.join(base, 'file.txt');
  fs.mkdirSync(dir);
  fs.writeFileSync(file, 'x');
  const oldHome = process.env.HOME;
  try {
    assert.deepEqual(normalizeLocalFolder(`  ${dir}/  `), { path: dir });

    process.env.HOME = base;
    assert.deepEqual(normalizeLocalFolder('~/folder'), { path: dir });

    assert.deepEqual(normalizeLocalFolder('relative/folder'), { error: 'invalid_path' });
    assert.deepEqual(normalizeLocalFolder(path.join(base, 'missing')), { error: 'not_found' });
    assert.deepEqual(normalizeLocalFolder(file), { error: 'not_directory' });
  } finally {
    if (oldHome === undefined) delete process.env.HOME;
    else process.env.HOME = oldHome;
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('mergeTopicSources keeps user folders before AI folders and preserves URLs without duplicates', () => {
  const merged = mergeTopicSources(
    [
      { path: '/tmp/vl-user-a', note: 'mine' },
      { path: '/tmp/vl-user-a/', note: 'duplicate' },
      { url: 'https://user.example/docs', note: 'user docs' },
      { url: 'https://user.example/docs', note: 'duplicate docs' },
    ],
    [
      { path: '/tmp/vl-ai-a', note: 'from AI' },
      { path: '/tmp/vl-user-a', note: 'duplicate folder' },
      { path: '/tmp/vl-user-a/architecture.md', note: 'child file inside user folder' },
      { path: '/tmp/vl-user-a/nested', note: 'child dir inside user folder' },
      { url: 'https://ai.example/docs', note: 'AI docs' },
      { url: 'https://user.example/docs', note: 'duplicate docs' },
    ],
  );

  assert.deepEqual(merged, [
    { path: '/tmp/vl-user-a', note: 'mine' },
    { url: 'https://user.example/docs', note: 'user docs' },
    { path: '/tmp/vl-ai-a', note: 'from AI' },
    { url: 'https://ai.example/docs', note: 'AI docs' },
  ]);
});

test('mergeTopicSources caps local folders and URLs at eight without dropping user folders', () => {
  const existing = Array.from({ length: 7 }, (_, index) => ({
    path: `/tmp/vl-existing-${index}`,
    note: `existing ${index}`,
  }));
  existing.push(
    { url: 'https://existing.example/1', note: 'one' },
    { url: 'https://existing.example/2', note: 'two' },
    { url: 'https://existing.example/3', note: 'three' },
  );
  const ai = Array.from({ length: 3 }, (_, index) => ({
    path: `/tmp/vl-new-${index}`,
    note: `new ${index}`,
  }));
  ai.push(...Array.from({ length: 6 }, (_, index) => ({
    url: `https://new.example/${index}`,
    note: `new url ${index}`,
  })));

  const merged = mergeTopicSources(existing, ai);
  const folders = merged.filter((source) => source.path);
  const urls = merged.filter((source) => source.url);
  assert.deepEqual(folders, [
    ...existing.slice(0, 7),
    { path: '/tmp/vl-new-0', note: 'new 0' },
  ]);
  assert.deepEqual(urls, [
    ...existing.slice(7),
    ...ai.slice(3, 8),
  ]);
});

async function startTempServer({ topicSources = [], claudeResponse = '{"title":"AI title","sources":[]}' } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vl-test-'));
  fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify({ readAnywhere: true }, null, 2) + '\n');
  const binDir = path.join(home, '.test-bin');
  fs.mkdirSync(binDir);
  const claudeLine = JSON.stringify({ type: 'result', subtype: 'success', result: claudeResponse }) + '\n';
  fs.writeFileSync(path.join(binDir, 'claude'), `#!/usr/bin/env node
process.stdin.resume();
process.stdin.on('end', () => process.stdout.write(${JSON.stringify(claudeLine)}));
`, { mode: 0o755 });
  const agyResult = JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: claudeResponse } }) + '\n';
  fs.writeFileSync(path.join(binDir, 'agy'), `#!/usr/bin/env node
if (process.argv[2] === 'models') {
  process.stdout.write('gemini-4-neon-high\\tGemini 4 Neon (High)\\n');
} else {
  process.stdin.resume();
  process.stdin.on('end', () => process.stdout.write(${JSON.stringify(agyResult)}));
}
`, { mode: 0o755 });
  const topicDir = path.join(home, 'demo');
  fs.mkdirSync(path.join(topicDir, 'data', 'qa'), { recursive: true });
  fs.writeFileSync(path.join(topicDir, 'topic.json'), JSON.stringify({
    schema: 2,
    slug: 'demo',
    title: 'Demo Topic',
    scope: 'Test scope',
    learner: 'Beginner',
    sources: topicSources,
    brief: 'Demo brief',
    starters: ['What is this?'],
    createdAt: '2026-12-14T00:00:00.000Z',
  }, null, 2) + '\n');

  const port = 4300 + Math.floor(Math.random() * 500);
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [path.join(REPO_DIR, 'serve.mjs'), 'run'], {
    env: {
      ...process.env,
      PATH: binDir + path.delimiter + (process.env.PATH ?? ''),
      VIBE_LEARNING_HOME: home,
      VIBE_LEARNING_PORT: String(port),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  let exited = false;
  child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000); });
  child.once('exit', () => { exited = true; });

  let ready = false;
  for (let i = 0; i < 60 && !exited; i++) {
    try {
      const r = await fetch(base + '/__vl', { signal: AbortSignal.timeout(300) });
      if (r.ok) { ready = true; break; }
    } catch { /* wait */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!ready) {
    child.kill('SIGTERM');
    fs.rmSync(home, { recursive: true, force: true });
    assert.fail(`temp serve.mjs failed to start${stderr.trim() ? ': ' + stderr.trim() : ''}`);
  }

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

test('POST /api/new saves validated folders and recentFolders without losing config', async () => {
  const srv = await startTempServer();
  const folderA = path.join(srv.home, 'folder-a');
  const folderB = path.join(srv.home, 'folder-b');
  fs.mkdirSync(folderA);
  fs.mkdirSync(folderB);
  try {
    const created = await fetch(srv.base + '/api/new', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: srv.base },
      body: JSON.stringify({
        q: 'Learn these folders',
        folders: [folderA, folderB, folderA + '/'],
      }),
    });
    assert.equal(created.status, 200);
    const { slug } = await created.json();
    assert.match(slug, /^[a-z0-9-]+$/);

    const topic = JSON.parse(fs.readFileSync(path.join(srv.home, slug, 'topic.json'), 'utf8'));
    assert.deepEqual(topic.sources, [
      { path: folderA, note: '' },
      { path: folderB, note: '' },
    ]);

    const saved = JSON.parse(fs.readFileSync(path.join(srv.home, 'settings.json'), 'utf8'));
    assert.equal(saved.readAnywhere, true);
    assert.deepEqual(saved.recentFolders, [folderA, folderB]);

    const config = await (await fetch(srv.base + '/api/config')).json();
    assert.deepEqual(config.recentFolders, [folderA, folderB]);

    const home = await (await fetch(srv.base + '/api/home')).json();
    assert.deepEqual(home.config.recentFolders, [folderA, folderB]);

    const updated = await fetch(srv.base + '/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Origin: srv.base },
      body: JSON.stringify({ lang: 'en' }),
    });
    assert.equal(updated.status, 200);
    assert.deepEqual((await updated.json()).recentFolders, [folderA, folderB]);

    const afterUpdate = JSON.parse(fs.readFileSync(path.join(srv.home, 'settings.json'), 'utf8'));
    assert.equal(afterUpdate.readAnywhere, true);
    assert.deepEqual(afterUpdate.recentFolders, [folderA, folderB]);
  } finally {
    srv.stop();
  }
});

test('POST /api/new rejects invalid folders before creating a topic', async () => {
  const srv = await startTempServer();
  const missing = path.join(srv.home, 'missing-folder');
  const file = path.join(srv.home, 'not-a-folder.txt');
  fs.writeFileSync(file, 'x');
  try {
    const before = fs.readdirSync(srv.home).sort();
    for (const [folder, error] of [
      ['relative/folder', 'invalid_path'],
      [missing, 'not_found'],
      [file, 'not_directory'],
    ]) {
      const response = await fetch(srv.base + '/api/new', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: srv.base },
        body: JSON.stringify({ q: 'Should not create a topic', folders: [folder] }),
      });
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { error });
      assert.deepEqual(fs.readdirSync(srv.home).sort(), before);
    }
  } finally {
    srv.stop();
  }
});

test('POST /api/new rejects more than eight unique folders before creating a topic', async () => {
  const srv = await startTempServer();
  const folders = Array.from({ length: 9 }, (_, index) => path.join(srv.home, `folder-${index}`));
  for (const folder of folders) fs.mkdirSync(folder);
  try {
    const before = fs.readdirSync(srv.home).sort();
    const response = await fetch(srv.base + '/api/new', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: srv.base },
      body: JSON.stringify({ q: 'Too many folders', folders }),
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'too_many' });
    assert.deepEqual(fs.readdirSync(srv.home).sort(), before);
  } finally {
    srv.stop();
  }
});

test('prepareTopic merges AI sources after the user folders copied into topic.json', async () => {
  const aiResponse = JSON.stringify({
    title: 'Merged topic',
    sources: [
      { path: '/tmp/vl-ai-source', note: 'AI folder' },
      { url: 'https://ai.example/docs', note: 'AI docs' },
    ],
  });
  const srv = await startTempServer({ claudeResponse: aiResponse });
  const userFolder = path.join(srv.home, 'user-folder');
  fs.mkdirSync(userFolder);
  try {
    const response = await fetch(srv.base + '/api/new', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: srv.base },
      body: JSON.stringify({ q: 'Merge my folder', folders: [userFolder] }),
    });
    assert.equal(response.status, 200);
    const { slug } = await response.json();
    const topicFile = path.join(srv.home, slug, 'topic.json');

    let topic;
    for (let i = 0; i < 100; i++) {
      topic = JSON.parse(fs.readFileSync(topicFile, 'utf8'));
      if (!topic.preparing) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(topic.preparing, undefined);
    assert.deepEqual(topic.sources, [
      { path: userFolder, note: '' },
      { path: '/tmp/vl-ai-source', note: 'AI folder' },
      { url: 'https://ai.example/docs', note: 'AI docs' },
    ]);
  } finally {
    srv.stop();
  }
});

test('POST /demo/api/sources adds folders, deduplicates, preserves URLs, enforces the cap, and records recent folders', async () => {
  const urlSource = { url: 'https://example.com/docs', note: 'keep this' };
  const srv = await startTempServer({ topicSources: [urlSource] });
  const folders = Array.from({ length: 9 }, (_, index) => path.join(srv.home, `source-${index}`));
  for (const folder of folders) fs.mkdirSync(folder);
  const add = (folder, note) => fetch(srv.base + '/demo/api/sources', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: srv.base },
    body: JSON.stringify({ path: folder, note }),
  });
  try {
    let response = await add(folders[0], 'first');
    assert.equal(response.status, 200);
    let body = await response.json();
    assert.deepEqual(body.sources.find((source) => source.url), urlSource);
    assert.deepEqual(body.sources.find((source) => source.path === folders[0]), {
      path: folders[0],
      note: 'first',
    });

    response = await add(folders[0] + '/', 'updated');
    assert.equal(response.status, 200);
    body = await response.json();
    const zeroFolders = body.sources.filter((source) => source.path === folders[0]);
    assert.equal(zeroFolders.length, 1);
    assert.equal(zeroFolders[0].note, 'updated');
    assert.deepEqual(body.sources.find((source) => source.url), urlSource);

    for (let index = 1; index < 8; index++) {
      response = await add(folders[index], `folder ${index}`);
      assert.equal(response.status, 200);
    }

    response = await add(folders[8], 'too many');
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'too_many' });

    const topic = JSON.parse(fs.readFileSync(path.join(srv.home, 'demo', 'topic.json'), 'utf8'));
    assert.equal(topic.sources.filter((source) => source.path).length, 8);
    assert.equal(topic.sources.some((source) => source.path === folders[8]), false);
    assert.deepEqual(topic.sources.find((source) => source.url), urlSource);

    const expectedRecent = folders.slice(0, 8).reverse();
    const config = await (await fetch(srv.base + '/api/config')).json();
    assert.deepEqual(config.recentFolders, expectedRecent);
    const saved = JSON.parse(fs.readFileSync(path.join(srv.home, 'settings.json'), 'utf8'));
    assert.equal(saved.readAnywhere, true);
    assert.deepEqual(saved.recentFolders, expectedRecent);
  } finally {
    srv.stop();
  }
});

test('DELETE /demo/api/sources removes a missing folder while preserving URLs and other folders', async () => {
  const folderA = path.join(os.tmpdir(), `vl-delete-a-${process.pid}-${Date.now()}`);
  const folderB = path.join(os.tmpdir(), `vl-delete-b-${process.pid}-${Date.now()}`);
  fs.mkdirSync(folderA);
  fs.mkdirSync(folderB);
  const urlSource = { url: 'https://example.com/keep', note: 'still here' };
  const srv = await startTempServer({
    topicSources: [
      urlSource,
      { path: folderA, note: 'to delete' },
      { path: folderB, note: 'keep folder' },
    ],
  });
  try {
    fs.rmSync(folderA, { recursive: true });
    const target = new URL(srv.base + '/demo/api/sources');
    target.searchParams.set('path', folderA);
    const response = await fetch(target, {
      method: 'DELETE',
      headers: { Origin: srv.base },
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.sources, [
      urlSource,
      { path: folderB, note: 'keep folder' },
    ]);

    const topic = JSON.parse(fs.readFileSync(path.join(srv.home, 'demo', 'topic.json'), 'utf8'));
    assert.deepEqual(topic.sources, body.sources);
  } finally {
    srv.stop();
    fs.rmSync(folderB, { recursive: true, force: true });
  }
});

test('POST /api/pick-folder enforces origin and content-type and parses JSON before opening a picker', async () => {
  const srv = await startTempServer();
  try {
    const badOrigin = await fetch(srv.base + '/api/pick-folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example' },
      body: '{}',
    });
    assert.equal(badOrigin.status, 403);

    const badType = await fetch(srv.base + '/api/pick-folder', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain', Origin: srv.base },
      body: '{}',
    });
    assert.equal(badType.status, 415);

    const badJson = await fetch(srv.base + '/api/pick-folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: srv.base },
      body: '{',
    });
    assert.equal(badJson.status, 400);
    assert.deepEqual(await badJson.json(), { error: 'json' });
  } finally {
    srv.stop();
  }
});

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
