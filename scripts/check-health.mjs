const url = process.env.HEALTHCHECK_URL || 'http://127.0.0.1:4173/api/health';
const timeoutMs = Number(process.env.HEALTHCHECK_TIMEOUT_MS || 5000);
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), timeoutMs);

try {
  const response = await fetch(url, {
    cache: 'no-store',
    signal: controller.signal,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${text.slice(0, 200)}`);
  }
  let payload = null;
  try {
    payload = JSON.parse(text);
  } catch {
    payload = null;
  }
  if (payload && payload.ok === false) {
    throw new Error(`Health endpoint returned ok=false: ${text.slice(0, 200)}`);
  }
  console.log(`OK ${url} (${payload?.storage ?? 'healthy'})`);
} catch (error) {
  console.error(
    `Health check failed for ${url}: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
} finally {
  clearTimeout(timer);
}
