const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

if (!process.versions.electron) {
  const electron = require('electron');
  const result = spawnSync(electron, [__filename, ...process.argv.slice(2)], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, 'Electron runtime probe failed');
} else {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.equal(process.versions.electron, pkg.devDependencies.electron);
  if (pkg.build?.electronVersion) {
    assert.equal(process.versions.electron, pkg.build.electronVersion);
  }
  // This is a conservative full-Node-and-V8-update gate, not a per-CVE exposure test.
  // Electron 45 uses Chromium 156's already-fixed Brotli implementation even
  // though its Node version predates the October security release. Application HTTP
  // now uses Chromium too; the embedded Node TLS API remains affected below.
  // Independently, Electron 43/44/45 bundle V8 15.0/15.2/15.6 which are affected by
  // CVE-2026-143945 (JSON.parse() memory corruption, fixed upstream in V8 commit
  // c00d450dc609, Node 26.15.1, and Electron PRs #56392/#56393/#56394).
  const patchedNode = { 22: [23, 4], 24: [22, 1], 26: [15, 1] };
  const [major, minor, patch] = process.versions.node.split('-')[0].split('.').map(Number);
  const floor = patchedNode[major];
  const nodeHasOctoberFixes = Boolean(floor) && (minor > floor[0] || (minor === floor[0] && patch >= floor[1]));
  if (!nodeHasOctoberFixes) {
    // Development checks disclose exposure; publishing must use the strict gate.
    console.log(`::warning::Electron ${process.versions.electron} embeds Node ${process.versions.node}, which predates the required Node security floor (22.23.4+, 24.22.1+, or 26.15.1+; application HTTP mitigated via Chromium; embedded Node APIs remain unpatched). Upgrade Electron once a release embeds a patched runtime.`);
  }
  const patchedElectronJsonParse = { 43: [10, 1], 44: [13, 3], 45: [8, 2] };
  const [eMajor, eMinor, ePatch] = process.versions.electron.split('-')[0].split('.').map(Number);
  const [v8Major, v8Minor] = process.versions.v8.split('-')[0].split('.').map(Number);
  const eFloor = patchedElectronJsonParse[eMajor];
  const electronHasJsonParseFix =
    v8Major < 14 ||
    (v8Major === 14 && v8Minor < 6) ||
    v8Major >= 16 ||
    eMajor >= 46 ||
    (Boolean(eFloor) && (eMinor > eFloor[0] || (eMinor === eFloor[0] && ePatch >= eFloor[1])));
  if (!electronHasJsonParseFix) {
    console.log(`::warning::Electron ${process.versions.electron} embeds V8 ${process.versions.v8}, which is missing upstream V8 commit c00d450dc609 (CVE-2026-143945 JSON.parse() memory corruption). Upgrade Electron once 43.10.1+ / 44.13.3+ / 45.8.2+ (or 46+) is published.`);
  }
  if (process.argv.includes('--require-patched-node')) {
    assert.ok(nodeHasOctoberFixes, 'Publishing blocked: Electron embeds a Node version missing the October/December 2026 security fixes.');
    assert.ok(electronHasJsonParseFix, 'Publishing blocked: Electron embeds a V8 runtime missing the CVE-2026-143945 JSON.parse() fix (c00d450dc609).');
  }
  const zlib = require('node:zlib');
  const input = Buffer.from(Array.from({ length: 131072 }, (_, i) => i % 251));
  assert.deepEqual(zlib.brotliDecompressSync(zlib.brotliCompressSync(input)), input);
  assert.throws(() => zlib.brotliDecompressSync(Buffer.from([255])));
  const tls = require('node:tls');
  const cert = { subjectaltname: 'DNS:expected.test, IP Address:127.0.0.1' };
  assert.equal(tls.checkServerIdentity('expected.test', cert), undefined);
  assert.equal(tls.checkServerIdentity('127.0.0.1', cert), undefined);
  assert.ok(tls.checkServerIdentity('other.test', cert) instanceof Error);
  const numericCert = { subjectaltname: 'DNS:127.0.0.1, DNS:87.0.0.1' };
  const tlsRejectsNonCanonicalIPs = ['１２７.0.0.1', '127.1', '0127.0.0.1'].every(
    (host) => tls.checkServerIdentity(host, numericCert) instanceof Error,
  );
  console.log(JSON.stringify({
    electron: process.versions.electron,
    node: process.versions.node,
    v8: process.versions.v8,
    chrome: process.versions.chrome,
    nodeHasOctoberFixes,
    electronHasJsonParseFix,
    tlsRejectsNonCanonicalIPs,
    brotli: 'smoke test passed (does not detect CVE-2026-111497)',
    tls: 'basic controls passed; non-canonical IP bypass cases measured separately above',
  }));
}
