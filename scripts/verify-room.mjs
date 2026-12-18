import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const web = join(root, 'apps/web');
const requireFromWeb = createRequire(join(web, 'package.json'));

const [scenario, ...extraArgs] = process.argv.slice(2).filter((arg) => arg !== '--');
if (scenario !== 'playback-order' || extraArgs.length > 0) {
    console.error('Usage: bun run verify:room -- playback-order');
    process.exit(2);
}

const run = await mkdtemp(join(resolve(tmpdir()), 'vkara-room-'));
const evidence = join(run, 'evidence');
const workspace = join(run, 'workspace');
const isolatedWeb = join(workspace, 'apps/web');
const redis = `vkara-room-${randomUUID()}`;
const env = Object.fromEntries(
    ['PATH', 'HOME', 'SystemRoot', 'TMPDIR', 'PLAYWRIGHT_BROWSERS_PATH']
        .filter((key) => process.env[key] !== undefined)
        .map((key) => [key, process.env[key]]),
);

function docker(...args) {
    const result = spawnSync('docker', args, {
        // Let Docker finish before cleanup even if the terminal interrupts our process group.
        detached: true,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (result.error) throw result.error;
    const stderr = result.stderr.trim();
    if (
        (result.status === 0 || result.status === 1) &&
        args[0] === 'rm' &&
        stderr === `Error response from daemon: No such container: ${redis}`
    ) {
        return '';
    }
    if (result.status !== 0) {
        throw new Error(`docker ${args[0]} failed (${result.signal ?? result.status}): ${stderr}`);
    }
    if (stderr) console.error(stderr);
    return result.stdout.trim();
}

async function freePort() {
    const server = createServer();
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = server.address();
    await new Promise((resolve) => server.close(resolve));
    return port;
}

let child;
let interrupted;
function interrupt(signal) {
    interrupted = signal;
    child?.kill('SIGINT');
}
process.on('SIGINT', interrupt);
process.on('SIGTERM', interrupt);

let redisLaunchAttempted = false;
try {
    const cli = requireFromWeb.resolve('@playwright/test/cli');
    await mkdir(evidence);
    console.log(`Room evidence: ${evidence}`);
    await mkdir(isolatedWeb, { recursive: true });
    for (const path of ['package.json', 'node_modules', 'packages']) {
        await symlink(join(root, path), join(workspace, path));
    }
    await symlink(join(web, 'node_modules'), join(isolatedWeb, 'node_modules'));
    for (const path of [
        'src',
        'public',
        'package.json',
        'next.config.ts',
        'tsconfig.json',
        'tailwind.config.ts',
        'postcss.config.mjs',
        'sentry.server.config.ts',
        'sentry.edge.config.ts',
    ]) {
        await cp(join(web, path), join(isolatedWeb, path), { recursive: true });
    }

    if (!interrupted) {
        redisLaunchAttempted = true;
        docker(
            'run',
            '--detach',
            '--rm',
            '--name',
            redis,
            '--publish',
            '127.0.0.1::6379',
            '--tmpfs',
            '/data',
            'redis:7.4-alpine',
            'redis-server',
            '--save',
            '',
            '--appendonly',
            'no',
        );
        const portMatch = /^127\.0\.0\.1:(\d+)$/.exec(docker('port', redis, '6379/tcp'));
        if (!portMatch) throw new Error('Docker did not publish the disposable Redis on loopback');

        const [webPort, apiPort] = await Promise.all([freePort(), freePort()]);
        if (!interrupted) {
            child = spawn(
                process.execPath,
                [
                    cli,
                    'test',
                    '-c',
                    'tests/e2e/playwright.config.ts',
                    '--project=Pixel 7',
                    'playback-command-order.spec.ts',
                ],
                {
                    cwd: web,
                    stdio: 'inherit',
                    env: {
                        ...env,
                        REDIS_HOST: '127.0.0.1',
                        REDIS_PORT: portMatch[1],
                        NEXT_TELEMETRY_DISABLED: '1',
                        VKARA_E2E_EVIDENCE: evidence,
                        VKARA_E2E_WEB_DIR: isolatedWeb,
                        VKARA_E2E_WEB_PORT: String(webPort),
                        VKARA_E2E_API_PORT: String(apiPort),
                    },
                },
            );
            process.exitCode = await new Promise((resolve, reject) => {
                child.once('error', reject);
                child.once('exit', (code) => resolve(code ?? 1));
            });
        }
    }
} catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
} finally {
    try {
        if (redisLaunchAttempted) docker('rm', '--force', redis);
    } catch (error) {
        console.error(error instanceof Error ? error.message : error);
        process.exitCode = 1;
    }
    await rm(workspace, { recursive: true, force: true });
    if (interrupted) process.exitCode = interrupted === 'SIGINT' ? 130 : 143;
}
