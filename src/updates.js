'use strict';

const https = require('https');

const MAX_BODY_BYTES = 512 * 1024;

function parseVersion(value) {
  const match = String(value || '')
    .trim()
    .match(/^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/i);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function isNewerVersion(latest, current) {
  const next = parseVersion(latest);
  const prev = parseVersion(current);
  if (!next || !prev) return false;
  for (let i = 0; i < next.length; i += 1) {
    if (next[i] !== prev[i]) return next[i] > prev[i];
  }
  return false;
}

function normalizeAssets(raw) {
  if (!Array.isArray(raw)) return [];
  const assets = [];
  for (const asset of raw) {
    if (!asset || typeof asset.name !== 'string' || typeof asset.browser_download_url !== 'string') {
      continue;
    }
    assets.push({
      name: asset.name,
      url: asset.browser_download_url,
      size: Number(asset.size) || 0,
      digest: typeof asset.digest === 'string' ? asset.digest : null,
    });
  }
  return assets;
}

function fetchLatestRelease({ repo, userAgent = 'mem-monitor', timeout = 12000 } = {}) {
  return new Promise((resolve, reject) => {
    if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
      reject(new Error('Invalid GitHub repository'));
      return;
    }

    const request = https.get(
      {
        hostname: 'api.github.com',
        path: `/repos/${repo}/releases/latest`,
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': userAgent,
        },
        timeout,
      },
      (response) => {
        if (response.statusCode !== 200) {
          response.resume();
          reject(new Error(`GitHub responded with HTTP ${response.statusCode}`));
          return;
        }

        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          body += chunk;
          if (body.length > MAX_BODY_BYTES) {
            request.destroy(new Error('GitHub response was too large'));
          }
        });
        response.on('end', () => {
          try {
            const data = JSON.parse(body);
            if (!data || typeof data.tag_name !== 'string') {
              throw new Error('Malformed release payload');
            }
            resolve({
              tag: data.tag_name,
              version: data.tag_name.replace(/^v/i, ''),
              name: typeof data.name === 'string' && data.name ? data.name : data.tag_name,
              url: typeof data.html_url === 'string' ? data.html_url : '',
              publishedAt: data.published_at || null,
              assets: normalizeAssets(data.assets),
            });
          } catch (error) {
            reject(error);
          }
        });
      }
    );

    request.on('timeout', () => request.destroy(new Error('GitHub request timed out')));
    request.on('error', reject);
  });
}

module.exports = {
  parseVersion,
  isNewerVersion,
  fetchLatestRelease,
};
