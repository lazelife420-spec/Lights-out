'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const policy = require('../updaterPolicy');

const current = '11.1.2';
const portableName = 'Lights-Out-Portable-v11.1.3-win-x64.zip';
const digest = 'A'.repeat(64);
const zipUrl = `https://downloads.theprooffoundry.com/lights-out/v11.1.3/${portableName}`;

function truth(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'lights-out',
    release: { releaseStatus: 'PUBLIC_RELEASE', publicVersion: '11.1.3' },
    download: { available: true, url: zipUrl, sha256: digest },
    artifacts: [{
      filename: portableName,
      sizeBytes: 123,
      sha256: digest,
      downloadUrl: zipUrl,
      platform: 'Windows',
      distType: 'Portable ZIP (unsigned)'
    }],
    ...overrides
  };
}

test('updater: newer public version resolves the verified portable ZIP', () => {
  const result = policy.resolveTruth(truth(), current);
  assert.equal(result.available, true);
  assert.equal(result.distribution, 'portable-zip');
  assert.equal(result.assetName, portableName);
  assert.equal(result.assetDigest, digest);
  assert.equal(result.downloadUrl, zipUrl);
  assert.equal(result.manualInstall, true);
  assert.equal(result.latestVersion, '11.1.3');
});

test('updater: same public version is not an update', () => {
  const result = policy.resolveTruth(truth({ release: { publicVersion: current } }), current);
  assert.equal(result.available, false);
  assert.equal(result.latestVersion, current);
  assert.equal(result.error, undefined);
});

test('updater: older public version never downgrades', () => {
  const result = policy.resolveTruth(truth({ release: { publicVersion: '10.0.0' } }), current);
  assert.equal(result.available, false);
  assert.equal(result.latestVersion, '10.0.0');
});

test('updater: malformed or missing version is rejected', () => {
  assert.equal(policy.resolveTruth(truth({ release: { publicVersion: 'latest' } }), current).code, 'INVALID_RELEASE_VERSION');
  assert.equal(policy.resolveTruth(truth({ release: {} }), current).code, 'INVALID_RELEASE_VERSION');
});

test('updater: malformed truth record is rejected, never an update', () => {
  assert.equal(policy.resolveTruth(null, current).code, 'INVALID_RELEASE_METADATA');
  assert.equal(policy.resolveTruth([], current).code, 'INVALID_RELEASE_METADATA');
  assert.equal(policy.resolveTruth(truth({ schemaVersion: 2 }), current).code, 'INVALID_RELEASE_METADATA');
  assert.equal(policy.resolveTruth(truth({ id: 'other-product' }), current).code, 'INVALID_RELEASE_METADATA');
});

test('updater: download marked unavailable fails closed', () => {
  const data = truth();
  data.download.available = false;
  assert.equal(policy.resolveTruth(data, current).code, 'DOWNLOAD_UNAVAILABLE');
});

test('updater: truth HTTP failure preserves status truth', () => {
  assert.deepEqual(policy.truthDiscoveryHttpError(503), {
    available: false,
    error: 'Proof Foundry release truth returned HTTP 503',
    code: 'RELEASE_DISCOVERY_HTTP_ERROR',
    httpStatus: 503
  });
});

test('updater: a portable copy never takes the installer artifact', () => {
  const data = truth({ artifacts: [{ filename: 'Lights-Out-v11.1.3-Win-x64.exe', sha256: digest, downloadUrl: 'https://downloads.theprooffoundry.com/lights-out/v11.1.3/installer.exe', platform: 'Windows', distType: 'Windows installer EXE (unsigned)' }] });
  const result = policy.resolveTruth(data, current);
  // artifacts[] lacks the portable entry, but the download block still names
  // the same portable ZIP and remains a valid explicit fallback.
  assert.equal(result.available, true);
  assert.equal(result.assetName, portableName);
});

test('updater: missing portable artifact and unusable download block fails closed', () => {
  const data = truth({
    artifacts: [],
    download: { available: true, url: 'https://downloads.theprooffoundry.com/lights-out/v11.1.3/Lights-Out-v11.1.3-Win-x64.exe', sha256: digest }
  });
  assert.equal(policy.resolveTruth(data, current).code, 'MISSING_PORTABLE_ZIP');
});

test('updater: download URL outside the trusted host is rejected', () => {
  const data = truth();
  data.artifacts[0].downloadUrl = 'https://evil.example.com/lights-out.zip';
  assert.equal(policy.resolveTruth(data, current).code, 'UNTRUSTED_DOWNLOAD_HOST');
  const http = truth();
  http.artifacts[0].downloadUrl = 'http://downloads.theprooffoundry.com/x.zip';
  assert.equal(policy.resolveTruth(http, current).code, 'UNTRUSTED_DOWNLOAD_HOST');
});

test('updater: missing or malformed SHA-256 digest fails closed', () => {
  const missing = truth();
  delete missing.artifacts[0].sha256;
  assert.equal(policy.resolveTruth(missing, current).code, 'MISSING_ASSET_DIGEST');
  const bad = truth();
  bad.artifacts[0].sha256 = 'not-a-digest';
  assert.equal(policy.resolveTruth(bad, current).code, 'MISSING_ASSET_DIGEST');
});

test('updater: absurd artifact size is rejected', () => {
  const data = truth();
  data.artifacts[0].sizeBytes = policy.MAX_ARTIFACT_BYTES + 1;
  assert.equal(policy.resolveTruth(data, current).code, 'INVALID_ARTIFACT_SIZE');
});

test('updater: digest mismatch is rejected and match accepted', () => {
  const bytes = Buffer.from('portable ZIP bytes');
  const expected = policy.sha256(bytes);
  assert.equal(policy.verifyDownloadBuffer(bytes, expected).ok, true);
  const wrong = policy.verifyDownloadBuffer(bytes, digest);
  assert.equal(wrong.ok, false);
  assert.notEqual(wrong.actualDigest, wrong.expectedDigest);
});

test('updater: result carries no GitHub or NSIS assumptions', () => {
  const result = policy.resolveTruth(truth(), current);
  assert.equal(result.available, true);
  const serialized = JSON.stringify(result) + JSON.stringify(policy.TRUTH_URL);
  assert.doesNotMatch(serialized, /github\.com|Lights\.Out\.Setup/i);
});

test('updater: artifact filename must be the derived portable name', () => {
  const data = truth();
  data.artifacts[0].filename = 'lights-out-latest.zip';
  const result = policy.resolveTruth(data, current);
  // artifacts[] entry no longer qualifies; download block still points at the
  // correctly-named portable ZIP and remains the valid explicit fallback.
  assert.equal(result.available, true);
  assert.equal(result.assetName, portableName);
});

// Installed copies (Setup) are offered the installer, so running it upgrades
// the install in place. installKind comes from installKind.js, never a guess.
const installerName = 'Lights-Out-Setup-v11.1.3.exe';
const installerDigest = 'B'.repeat(64);
const exeUrl = `https://downloads.theprooffoundry.com/lights-out/v11.1.3/${installerName}`;
const installerArtifact = (overrides = {}) => ({
  filename: installerName,
  sizeBytes: 456,
  sha256: installerDigest,
  downloadUrl: exeUrl,
  platform: 'Windows',
  distType: 'Windows installer EXE (unsigned)',
  ...overrides
});
const withInstaller = (overrides = {}) => {
  const data = truth();
  data.artifacts.push(installerArtifact(overrides));
  return data;
};
const installed = { installKind: 'installed' };

test('installer: an installed copy is offered the verified installer EXE', () => {
  const result = policy.resolveTruth(withInstaller(), current, installed);
  assert.equal(result.available, true);
  assert.equal(result.installKind, 'installed');
  assert.equal(result.distribution, 'installer-exe');
  assert.equal(result.assetName, installerName);
  assert.equal(result.assetDigest, installerDigest);
  assert.equal(result.assetBytes, 456);
  assert.equal(result.downloadUrl, exeUrl);
  assert.equal(result.manualInstall, true);
  assert.equal(result.installerMissing, undefined);
});

test('installer: a portable copy keeps the ZIP, whatever else the record lists', () => {
  for (const options of [undefined, {}, { installKind: 'portable' }, { installKind: 'Installed' }, { installKind: true }, { installKind: null }]) {
    const result = policy.resolveTruth(withInstaller(), current, options);
    assert.equal(result.available, true);
    assert.equal(result.installKind, 'portable');
    assert.equal(result.distribution, 'portable-zip');
    assert.equal(result.assetName, portableName);
    assert.equal(result.downloadUrl, zipUrl);
    assert.equal(result.installerMissing, undefined);
  }
});

test('installer: the portable result is unchanged by the installer work', () => {
  assert.deepEqual(policy.resolveTruth(truth(), current), {
    available: true,
    currentVersion: current,
    latestVersion: '11.1.3',
    releaseUrl: policy.TRUTH_PAGE_URL,
    installKind: 'portable',
    distribution: 'portable-zip',
    assetName: portableName,
    assetBytes: 123,
    assetDigest: digest,
    downloadUrl: zipUrl,
    manualInstall: true
  });
});

test('installer: none listed, so an installed copy is offered the ZIP and told it stays old', () => {
  const result = policy.resolveTruth(truth(), current, installed);
  assert.equal(result.available, true);
  assert.equal(result.installKind, 'installed');
  assert.equal(result.distribution, 'portable-zip');
  assert.equal(result.assetName, portableName);
  assert.equal(result.installerMissing, true);
});

test('installer: no installer and no usable ZIP fails closed for an installed copy too', () => {
  const data = truth({ artifacts: [], download: { available: true, url: exeUrl, sha256: digest } });
  const result = policy.resolveTruth(data, current, installed);
  assert.equal(result.available, false);
  assert.equal(result.code, 'MISSING_PORTABLE_ZIP');
});

test('installer: selection is exact; a near miss is not an installer', () => {
  const nearMisses = [
    { filename: 'Lights-Out-Setup-v11.1.2.exe' },
    { filename: 'lights-out-setup-v11.1.3.exe' },
    { filename: 'Lights-Out-Setup-v11.1.3.EXE' },
    { filename: 'Lights-Out-Setup-latest.exe' },
    { filename: 'Lights-Out-Setup-v11.1.3.exe.zip' },
    { platform: 'windows' },
    { platform: 'macOS' },
    { distType: 'Portable ZIP (unsigned)' },
    { distType: 'Windows EXE' },
    { distType: undefined }
  ];
  for (const change of nearMisses) {
    const result = policy.resolveTruth(withInstaller(change), current, installed);
    assert.equal(result.distribution, 'portable-zip', JSON.stringify(change));
    assert.equal(result.installerMissing, true, JSON.stringify(change));
  }
  assert.equal(policy.selectInstallerArtifact({ artifacts: 'nope' }, '11.1.3'), null);
  assert.equal(policy.selectInstallerArtifact(null, '11.1.3'), null);
  assert.equal(policy.selectInstallerArtifact(withInstaller(), 'latest'), null);
  assert.equal(policy.installerNameFor('11.1.3'), installerName);
  assert.match(installerName, policy.INSTALLER_NAME_RE);
});

test('installer: the top-level download block is never taken as the installer', () => {
  const data = truth({ download: { available: true, url: exeUrl, sha256: installerDigest } });
  const result = policy.resolveTruth(data, current, installed);
  assert.equal(result.distribution, 'portable-zip');
  assert.equal(result.assetName, portableName);
});

test('installer: a listed installer that fails a check fails closed, with no ZIP instead', () => {
  const cases = [
    [{ downloadUrl: 'https://evil.example.com/Lights-Out-Setup-v11.1.3.exe' }, 'UNTRUSTED_DOWNLOAD_HOST'],
    [{ downloadUrl: `http://downloads.theprooffoundry.com/lights-out/v11.1.3/${installerName}` }, 'UNTRUSTED_DOWNLOAD_HOST'],
    [{ downloadUrl: `https://downloads.theprooffoundry.com:8443/${installerName}` }, 'UNTRUSTED_DOWNLOAD_HOST'],
    [{ downloadUrl: undefined }, 'UNTRUSTED_DOWNLOAD_HOST'],
    [{ sha256: undefined }, 'MISSING_ASSET_DIGEST'],
    [{ sha256: 'abc' }, 'MISSING_ASSET_DIGEST'],
    [{ sizeBytes: undefined }, 'INVALID_ARTIFACT_SIZE'],
    [{ sizeBytes: null }, 'INVALID_ARTIFACT_SIZE'],
    [{ sizeBytes: 0 }, 'INVALID_ARTIFACT_SIZE'],
    [{ sizeBytes: -1 }, 'INVALID_ARTIFACT_SIZE'],
    [{ sizeBytes: 1.5 }, 'INVALID_ARTIFACT_SIZE'],
    [{ sizeBytes: '456' }, 'INVALID_ARTIFACT_SIZE'],
    [{ sizeBytes: policy.MAX_ARTIFACT_BYTES + 1 }, 'INVALID_ARTIFACT_SIZE']
  ];
  for (const [change, code] of cases) {
    const result = policy.resolveTruth(withInstaller(change), current, installed);
    assert.equal(result.available, false, JSON.stringify(change));
    assert.equal(result.code, code, JSON.stringify(change));
    assert.equal(result.downloadUrl, undefined, 'nothing to download');
  }
  const atLimit = policy.resolveTruth(withInstaller({ sizeBytes: policy.MAX_ARTIFACT_BYTES }), current, installed);
  assert.equal(atLimit.distribution, 'installer-exe');
});

test('installer: two qualifying installer entries are ambiguous, never picked between', () => {
  const data = withInstaller();
  data.artifacts.push(installerArtifact({ sha256: 'C'.repeat(64) }));
  const result = policy.resolveTruth(data, current, installed);
  assert.equal(result.available, false);
  assert.equal(result.code, 'AMBIGUOUS_INSTALLER_EXE');
});

test('installer: the record still governs an installed copy (unavailable, same, older)', () => {
  const off = withInstaller();
  off.download.available = false;
  assert.equal(policy.resolveTruth(off, current, installed).code, 'DOWNLOAD_UNAVAILABLE');
  const same = policy.resolveTruth(withInstaller({}), '11.1.3', installed);
  assert.equal(same.available, false);
  assert.equal(same.error, undefined);
  assert.equal(policy.resolveTruth(withInstaller(), '12.0.0', installed).available, false);
});

test('installer: the live record shape (v11.5.1) resolves both ways', () => {
  const live = {
    schemaVersion: 1,
    id: 'lights-out',
    release: { publicVersion: '11.5.1', releaseStatus: 'PUBLIC_RELEASE' },
    download: { available: true, url: 'https://downloads.theprooffoundry.com/lights-out/v11.5.1/Lights-Out-Portable-v11.5.1-win-x64.zip', sha256: '33393af260b5421a31a52a830aee109e6b4b62260270fc658e4faddedf1f6176' },
    artifacts: [
      { filename: 'Lights-Out-Portable-v11.5.1-win-x64.zip', sizeBytes: 154628166, sha256: '33393af260b5421a31a52a830aee109e6b4b62260270fc658e4faddedf1f6176', downloadUrl: 'https://downloads.theprooffoundry.com/lights-out/v11.5.1/Lights-Out-Portable-v11.5.1-win-x64.zip', signingStatus: 'UNSIGNED', platform: 'Windows', distType: 'Portable ZIP (unsigned)' },
      { filename: 'Lights-Out-Setup-v11.5.1.exe', sizeBytes: 110654598, sha256: '0795ea86406bd2a048caeae01fc9dfccbfa935ebb164e69d2bd27d8abb17777a', downloadUrl: 'https://downloads.theprooffoundry.com/lights-out/v11.5.1/Lights-Out-Setup-v11.5.1.exe', signingStatus: 'UNSIGNED', platform: 'Windows', distType: 'Windows installer EXE (unsigned)' }
    ]
  };
  const asInstalled = policy.resolveTruth(live, '11.5.0', installed);
  assert.equal(asInstalled.distribution, 'installer-exe');
  assert.equal(asInstalled.assetName, 'Lights-Out-Setup-v11.5.1.exe');
  assert.equal(asInstalled.assetBytes, 110654598);
  const asPortable = policy.resolveTruth(live, '11.5.0');
  assert.equal(asPortable.distribution, 'portable-zip');
  assert.equal(asPortable.assetName, 'Lights-Out-Portable-v11.5.1-win-x64.zip');
});

// The shape the site publishes for a withdrawn product (schema v1).
function withdrawnTruth(release = {}, rest = {}) {
  return truth({ ...rest, release: { releaseStatus: 'PUBLIC_RELEASE', publicVersion: '11.1.3', withdrawnVersion: null, withdrawalReason: null, ...release } });
}

test('updater: a withdrawn release is never offered, even with its download left on', () => {
  const cases = [
    withdrawnTruth({ withdrawnVersion: '11.1.3', withdrawalReason: 'Packaging defect.' }),
    withdrawnTruth({ releaseStatus: 'WITHDRAWN' }),
    withdrawnTruth({}, { state: 'withdrawn' }),
    withdrawnTruth({ releaseStatus: 'WITHDRAWN', publicVersion: null, withdrawnVersion: '11.1.3' }, { state: 'withdrawn', download: { available: false, url: null } })
  ];
  for (const data of cases) {
    for (const installKind of ['installed', 'portable']) {
      const result = policy.resolveTruth(data, current, { installKind });
      assert.equal(result.available, false);
      assert.equal(result.code, 'RELEASE_WITHDRAWN');
      assert.equal(result.downloadUrl, undefined);
      assert.equal(result.currentWithdrawn, undefined, 'this PC is on an older, sound version');
    }
  }
});

test('updater: a PC on the withdrawn version is told, with or without a newer one', () => {
  const back = policy.resolveTruth(withdrawnTruth({ publicVersion: '11.1.1', withdrawnVersion: current, withdrawalReason: 'Timer\n fault. ' }), current);
  assert.equal(back.available, false);
  assert.equal(back.currentWithdrawn, true);
  assert.equal(back.withdrawalReason, 'Timer fault.');
  const fixed = policy.resolveTruth(withdrawnTruth({ withdrawnVersion: current }), current);
  assert.equal(fixed.available, true, 'the fixed release is still offered');
  assert.equal(fixed.currentWithdrawn, true);
  const gone = policy.resolveTruth(withdrawnTruth({ releaseStatus: 'WITHDRAWN', publicVersion: null, withdrawnVersion: current }), current);
  assert.equal(gone.code, 'RELEASE_WITHDRAWN');
  assert.equal(gone.currentWithdrawn, true);
});

test('updater: an older withdrawn version changes nothing for a sound release', () => {
  const result = policy.resolveTruth(withdrawnTruth({ withdrawnVersion: '11.0.0' }), current);
  assert.equal(result.available, true);
  assert.equal(result.currentWithdrawn, undefined);
});
