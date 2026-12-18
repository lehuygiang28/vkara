import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const read = (path) => readFileSync(path, 'utf8');
const router = join(repo, '.agents/skills/openspec/SKILL.md');
const text = read(router);

assert.match(text, /^---\nname: openspec\ndescription: \S[^\n]*\n/);
assert.equal(realpathSync(join(repo, '.claude/skills/openspec/SKILL.md')), realpathSync(router));
const routeLinks = Array.from(text.matchAll(/\]\(([^)]+)\)/g), ([, link]) => link);
const expectedAnchors = ['#write-missing-artifacts', '#verify-before-archiving'];
for (const anchor of expectedAnchors) {
    assert.ok(routeLinks.includes(anchor), `Missing route to ${anchor}`);
}
for (const skill of [
    'explore',
    'propose',
    'update-change',
    'apply-change',
    'sync-specs',
    'archive-change',
]) {
    assert.ok(routeLinks.includes(`../openspec-${skill}/SKILL.md`), `Missing route to ${skill}`);
}
for (const link of routeLinks) {
    if (link.startsWith('#')) {
        const headings = Array.from(text.matchAll(/^#+ (.+)$/gm), ([, heading]) =>
            heading.toLowerCase().replaceAll(' ', '-'),
        );
        assert.ok(headings.includes(link.slice(1)), `Missing router heading ${link}`);
    } else {
        assert.ok(existsSync(resolve(dirname(router), link)), `Broken router link ${link}`);
    }
}

for (const path of [
    'docs/README.md',
    'docs/maintenance.md',
    'docs/agents/openspec-router-ablation.md',
    'docs/superpowers/plans/2026-11-14-phone-cabinet.md',
    'docs/superpowers/specs/2026-11-14-phone-cabinet-design.md',
]) {
    for (const [, link] of read(join(repo, path)).matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)) {
        if (!link.includes(':')) {
            assert.ok(
                existsSync(resolve(repo, dirname(path), link)),
                `${path}: broken link ${link}`,
            );
        }
    }
}

const require = createRequire(import.meta.url);
const installedPackage = require.resolve('@fission-ai/openspec/package.json');
const cli = resolve(dirname(installedPackage), require(installedPackage).bin.openspec);
const pin = JSON.parse(read(join(repo, 'package.json'))).devDependencies['@fission-ai/openspec'];
const fixture = mkdtempSync(join(tmpdir(), 'vkara-openspec-router-'));
try {
    const run = (...args) =>
        execFileSync(process.execPath, [cli, ...args], {
            cwd: fixture,
            encoding: 'utf8',
            env: {
                ...process.env,
                XDG_CONFIG_HOME: join(fixture, 'config'),
                OPENSPEC_TELEMETRY: '0',
            },
        }).trim();
    const json = (...args) => JSON.parse(run(...args, '--json'));
    assert.equal(run('--version'), pin);
    run('init', '--tools', 'none');
    assert.deepEqual(json('list').changes, []);
    assert.equal(realpathSync(json('instructions', 'create').root.path), realpathSync(fixture));

    const change = 'router-fixture';
    run('new', 'change', change);
    const status = () => json('status', '--change', change);
    const ready = () =>
        status()
            .artifacts.filter(({ status }) => status === 'ready')
            .map(({ id }) => id);
    assert.deepEqual(ready(), ['proposal']);
    const { resolvedOutputPath } = json('instructions', 'proposal', '--change', change);
    assert.equal(resolvedOutputPath, join(status().changeRoot, 'proposal.md'));
    writeFileSync(
        resolvedOutputPath,
        '## Why\n\nTest the router.\n\n## What Changes\n\nNo product changes.\n',
    );
    assert.deepEqual(ready().sort(), ['design', 'specs']);
    assert.equal(json('status', '--all').changes[0].changeName, change);

    const root = status().changeRoot;
    const spec = join(root, 'specs', 'router-fixture', 'spec.md');
    mkdirSync(dirname(spec), { recursive: true });
    writeFileSync(
        spec,
        '## ADDED Requirements\n\n### Requirement: Ready state\nThe fixture SHALL show ready.\n\n#### Scenario: Open the fixture\n- **WHEN** a user opens the fixture\n- **THEN** it shows ready\n',
    );
    writeFileSync(join(root, 'design.md'), '## Decisions\n\nShow a ready label.\n');
    assert.deepEqual(ready(), ['tasks']);
    writeFileSync(join(root, 'tasks.md'), '## 1. Fixture\n\n- [ ] 1.1 Show ready\n');
    assert.equal(status().isPlanningComplete, true);
    const validation = json('validate', change, '--type', 'change', '--strict');
    assert.equal(validation.summary.totals.passed, 1);
    console.log(`OpenSpec router links and pinned CLI ${pin} passed`);
} finally {
    rmSync(fixture, { recursive: true, force: true });
}
