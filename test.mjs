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
