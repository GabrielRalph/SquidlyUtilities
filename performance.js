/**
 * Measures download speed in Mbps by streaming a binary payload.
 * @param {string} testUrl - URL to a known, uncompressed binary file (e.g., 1MB - 5MB)
 * @returns {Promise<number>} Download speed in Mbps
 */
async function downloadSpeed(testUrl = 'https://speed.cloudflare.com/__down?bytes=2097152') {
  // 1. Append a timestamp to bypass browser/CDN caching
  const cacheBusterUrl = `${testUrl}${testUrl.includes('?') ? '&' : '?'}cb=${Date.now()}`;

  const startTime = performance.now();
  const response = await fetch(cacheBusterUrl, { cache: 'no-store' });

  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }

  // 2. Read the stream chunk-by-chunk to count exact bytes transferred
  const reader = response.body.getReader();
  let receivedBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    receivedBytes += value.length;
  }

  const endTime = performance.now();

  // 3. Calculate speed: (bytes * 8 bits) / (seconds) / 1,000,000 = Mbps
  const durationInSeconds = (endTime - startTime) / 1000;
  const bitsLoaded = receivedBytes * 8;
  const speedMbps = bitsLoaded / durationInSeconds / 1_000_000;

  return Number(speedMbps.toFixed(2));
}

// Usage Example
downloadSpeed("https://firebasestorage.googleapis.com/v0/b/eyesee-d0a42.appspot.com/o/speed-test-2mb.bin?alt=media&token=3c94b973-55e1-497d-99f1-0c2ae41f138f")
  .then((mbps) => console.log(`(FIREBSAE) Measured Download Speed: ${mbps} Mbps`))
  .catch((err) => console.error('Speed test failed:', err));

downloadSpeed().then(mbps => console.log(`(CLOUDFLARE) Measured speed: ${mbps} Mbps`))
