/* global process, console, fetch, URL, AbortSignal */
// Prints the origin a bare host ends up on after redirects, e.g. "prophix.com" -> "https://www.prophix.com/".
// A crawl stays on one exact origin, so it must start where the site actually lives.
// Usage: node resolve-origin.mjs <host>   Exit code 1 if the site could not be reached.
const host = process.argv[2];
const userAgent =
  'webmastery-console research crawl (+https://github.com/jlk789/website-audit-console)';
try {
  const response = await fetch(`https://${host}/`, {
    redirect: 'follow',
    headers: { 'user-agent': userAgent },
    signal: AbortSignal.timeout(20_000),
  });
  await response.body?.cancel();
  console.log(new URL(response.url).origin + '/');
} catch (error) {
  console.error(`${host}: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
