const loopbackHosts = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
export function dashboardAccess(req, res, next) {
  try {
    const host = req.get('host');
    if (!host || /[\s/@?#\\]/.test(host)) throw new Error();
    const authority = new URL('http://' + host);
    if (!loopbackHosts.has(authority.hostname)) throw new Error();
    const origin = req.get('origin');
    if (origin && origin !== authority.origin) throw new Error();
    if (req.get('sec-fetch-site') === 'cross-site') throw new Error();
  } catch {
    return res.status(403).json({ error: '控制台拒绝此来源' });
  }
  res.set('Cache-Control', 'no-store');
  next();
}

export function publicConfig({ hfToken, hfTokenOrigin, ...config }, trustedExecutable) {
  return { ...config, executablePath: trustedExecutable || config.executablePath, hasHfToken: Boolean(hfToken), hfTokenOrigin: hfTokenOrigin || null };
}
