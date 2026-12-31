import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';

test('packages identical browser assets, Firefox metadata, and clean review sources', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'csui-packaging-'));
    try {
        for (const file of [
            'scripts',
            'src',
            'test',
            'docs',
            'public',
            'README.md',
            'package.json',
            'package-lock.json',
            'manifest.json',
            'manifest.firefox.json',
            'build.mjs',
            '.nvmrc',
            '.prettierrc',
            '.prettierignore',
            '.gitignore',
        ]) {
            await cp(file, path.join(root, file), { recursive: true });
        }
        await symlink(path.resolve('node_modules'), path.join(root, 'node_modules'), 'dir');
        // Tests also run before the first build in a fresh checkout.
        for (const file of [
            'main.js',
            'main.css',
            'csui-modern-bridge.js',
            'csui-consumption-chart.js',
            'demo.js',
        ]) {
            await writeFile(path.join(root, 'public', file), 'fixture');
        }
        await mkdir(path.join(root, '.local'));
        await writeFile(path.join(root, '.local', 'private.txt'), 'must not ship');
        await writeFile(path.join(root, '.env'), 'must not ship');
        execFileSync(process.execPath, ['scripts/package-extension.mjs'], { cwd: root });
        const pkg = JSON.parse(await readFile('package.json', 'utf8'));
        const base = `${pkg.name}-v${pkg.version}`;
        const readArchive = async (suffix) =>
            unzipSync(await readFile(path.join(root, 'dist', `${base}${suffix}.zip`)));
        const chromium = await readArchive('');
        const firefox = await readArchive('-firefox');
        const sources = await readArchive('-sources');
        assert.deepEqual(Object.keys(chromium), Object.keys(firefox));
        for (const file of Object.keys(chromium).filter((file) => file !== 'manifest.json')) {
            assert.deepEqual(chromium[file], firefox[file], file);
        }
        const chromeManifest = JSON.parse(strFromU8(chromium['manifest.json']));
        const firefoxManifest = JSON.parse(strFromU8(firefox['manifest.json']));
        const settings = JSON.parse(await readFile('manifest.firefox.json', 'utf8'));
        assert.equal(chromeManifest.browser_specific_settings, undefined);
        assert.deepEqual(firefoxManifest, { ...chromeManifest, ...settings });
        assert.equal(firefoxManifest.version, pkg.version);
        assert.ok(sources['package-lock.json']);
        assert.ok(sources['manifest.firefox.json']);
        assert.ok(sources['src/scripts/main.js']);
        assert.ok(sources['docs/BROWSER_PACKAGES.md']);
        assert.equal(sources['public/main.js'], undefined);
        assert.equal(sources['public/demo.js'], undefined);
        for (const entries of [chromium, firefox, sources]) {
            assert.equal(
                Object.keys(entries).some((file) =>
                    /^(?:\.local|\.env|node_modules|dist|\.git\/)/.test(file)
                ),
                false
            );
        }
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});
