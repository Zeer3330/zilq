// electron/updateChannels.cjs
// Resolves the user-facing release lane to the electron-updater channel stored in packaged metadata.

const RELEASE_CHANNELS = {
  realeco: {
    id: 'realeco',
    label: 'Realeco',
    updaterChannel: 'latest',
    allowPrerelease: false,
    updateEnabled: true,
    // fork：稳定版发到固定 tag `stable` 的滚动 release（`build/publishStable.mjs` 覆盖资产），
    // 这样更新地址不变、可以挂在公共 GitHub 镜像后面。上游这里是 null（每个版本一个 tag）。
    rollingReleaseTag: 'stable',
  },
  limo: {
    id: 'limo',
    label: 'Limo',
    updaterChannel: 'beta',
    allowPrerelease: true,
    updateEnabled: true,
    rollingReleaseTag: 'limo',
  },
  cielo: {
    id: 'cielo',
    label: 'Cielo',
    updaterChannel: 'alpha',
    allowPrerelease: true,
    updateEnabled: true,
    rollingReleaseTag: 'cielo',
  },
  internal: {
    id: 'internal',
    label: 'Internal',
    updaterChannel: null,
    allowPrerelease: false,
    updateEnabled: false,
    rollingReleaseTag: null,
  },
};

function normalizeReleaseChannel(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function resolveReleaseChannel(version, declaredChannel) {
  const declared = normalizeReleaseChannel(declaredChannel);
  if (RELEASE_CHANNELS[declared]) {
    return RELEASE_CHANNELS[declared];
  }

  const normalizedVersion = typeof version === 'string' ? version.toLowerCase() : '';
  if (/-alpha(?:[.\-]|$)/.test(normalizedVersion)) {
    return RELEASE_CHANNELS.cielo;
  }
  if (/-beta(?:[.\-]|$)/.test(normalizedVersion)) {
    return RELEASE_CHANNELS.limo;
  }
  return RELEASE_CHANNELS.realeco;
}

function getReleaseUrl(channel, version, releasesUrl) {
  const base = typeof releasesUrl === 'string' ? releasesUrl.trim().replace(/\/+$/, '') : '';
  const release = resolveReleaseChannel(version, channel);
  if (release.rollingReleaseTag) {
    return `${base}/tag/${release.rollingReleaseTag}`;
  }

  const normalizedVersion = typeof version === 'string' ? version.trim().replace(/^v/i, '') : '';
  return normalizedVersion ? `${base}/tag/v${normalizedVersion}` : base;
}

// fork: the public GitHub proxy going in front of github.com. Anything that is not a bare http(s) host
// is dropped: a half-written mirror (`ghfast.top`, or a missing trailing slash) would produce a URL the
// updater cannot even parse, and setFeedURL throwing takes the main window down with it.
function normalizeMirrorPrefix(mirror) {
  if (typeof mirror !== 'string') {
    return '';
  }
  const trimmed = mirror.trim();
  if (!/^https?:\/\/[^/?#]+\/?$/.test(trimmed)) {
    return '';
  }
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
}

// fork: the rolling tag a release lane overwrites on every publish. Publishing the stable channel to one
// fixed release (instead of one release per version) keeps the download URL constant, which is what lets
// it sit behind a mirror.
function resolveRollingTag(releaseChannel) {
  return releaseChannel?.rollingReleaseTag || null;
}

// Directory the updater reads `<channel>.yml` and the installer from: the rolling release's assets,
// optionally behind a public GitHub proxy.
function getReleaseAssetBase(releaseChannel, github) {
  const tag = resolveRollingTag(releaseChannel);
  if (!tag || !github?.owner || !github?.repo) {
    return null;
  }
  const prefix = normalizeMirrorPrefix(github.mirror);
  return `${prefix}https://github.com/${github.owner}/${github.repo}/releases/download/${tag}/`;
}

// Builds a provider configuration that can read rolling prerelease assets without GitHub's release-feed selection.
function getUpdateProviderConfig(releaseChannel, github) {
  if (!releaseChannel?.updateEnabled) {
    return null;
  }

  // fork: a rolling release is read through the generic provider, so neither the check nor the download
  // touches api.github.com (unreachable behind the GFW) and both can go through `github.mirror`.
  const assetBase = getReleaseAssetBase(releaseChannel, github);
  if (assetBase) {
    return {
      provider: 'generic',
      url: assetBase,
      channel: releaseChannel.updaterChannel,
      useMultipleRangeRequest: false,
    };
  }

  return {
    provider: 'github',
    owner: github.owner,
    repo: github.repo,
    channel: releaseChannel.updaterChannel,
  };
}

function getUpdateDiscoveryConfig(releaseChannel, github) {
  if (!releaseChannel?.updateEnabled) {
    return null;
  }

  const assetBase = getReleaseAssetBase(releaseChannel, github);
  if (assetBase) {
    return {
      format: 'yaml',
      url: `${assetBase}${releaseChannel.updaterChannel}.yml`,
    };
  }

  return {
    format: 'yaml',
    url: `https://github.com/${github.owner}/${github.repo}/releases/latest/download/${releaseChannel.updaterChannel}.yml`,
  };
}

function normalizeVersion(value) {
  return typeof value === 'string' ? value.trim().replace(/^v/i, '') : '';
}

// Compares the stable and timestamped prerelease versions used by all three Folia channels.
function compareVersions(leftValue, rightValue) {
  const parse = (value) => {
    const normalized = normalizeVersion(value).split('+', 1)[0];
    const [core, prerelease = ''] = normalized.split('-', 2);
    const numbers = core.split('.').map((part) => Number.parseInt(part, 10) || 0);
    return { numbers, prerelease: prerelease ? prerelease.split('.') : [] };
  };
  const left = parse(leftValue);
  const right = parse(rightValue);
  const coreLength = Math.max(left.numbers.length, right.numbers.length, 3);

  for (let index = 0; index < coreLength; index += 1) {
    const difference = (left.numbers[index] || 0) - (right.numbers[index] || 0);
    if (difference !== 0) {
      return difference > 0 ? 1 : -1;
    }
  }

  if (left.prerelease.length === 0 || right.prerelease.length === 0) {
    if (left.prerelease.length === right.prerelease.length) return 0;
    return left.prerelease.length === 0 ? 1 : -1;
  }

  const prereleaseLength = Math.max(left.prerelease.length, right.prerelease.length);
  for (let index = 0; index < prereleaseLength; index += 1) {
    const leftPart = left.prerelease[index];
    const rightPart = right.prerelease[index];
    if (leftPart === undefined || rightPart === undefined) {
      return leftPart === rightPart ? 0 : leftPart === undefined ? -1 : 1;
    }
    if (leftPart === rightPart) continue;

    const leftNumber = /^\d+$/.test(leftPart) ? Number(leftPart) : null;
    const rightNumber = /^\d+$/.test(rightPart) ? Number(rightPart) : null;
    if (leftNumber !== null && rightNumber !== null) return leftNumber > rightNumber ? 1 : -1;
    if (leftNumber !== null || rightNumber !== null) return leftNumber !== null ? -1 : 1;
    return leftPart > rightPart ? 1 : -1;
  }

  return 0;
}

function parseUpdateMetadataVersion(text) {
  if (typeof text !== 'string') return '';
  const match = /^version:\s*['"]?([^'"\s]+)['"]?\s*$/m.exec(text);
  return normalizeVersion(match?.[1]);
}

module.exports = {
  RELEASE_CHANNELS,
  compareVersions,
  getReleaseUrl,
  getUpdateDiscoveryConfig,
  getUpdateProviderConfig,
  parseUpdateMetadataVersion,
  resolveReleaseChannel,
};
