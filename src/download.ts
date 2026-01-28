import { promises as fs } from 'fs';
import path from 'path';
import { DownloadOptions, TrackedPage } from './types.js';
import {
  log,
  logError,
  logProgress,
  delay,
  urlToFilename,
  loadStatus,
  saveStatus,
  ensureDirectories,
  fetchWithRetry,
  getStatusSummary,
  PAGES_DIR
} from './utils.js';

const WAYBACK_BASE = 'https://web.archive.org/web';

// Build wayback URL for a page
function buildWaybackUrl(page: TrackedPage): string {
  // Need to use the original URL format with :80 for wayback
  let url = page.url;
  if (!url.includes(':80') && url.includes('tvblog.ro/')) {
    url = url.replace('tvblog.ro/', 'tvblog.ro:80/');
  }
  // Ensure trailing slash
  if (!url.endsWith('/')) {
    url += '/';
  }
  // Ensure http protocol
  if (!url.startsWith('http')) {
    url = 'http://' + url;
  }
  return `${WAYBACK_BASE}/${page.timestamp}/${url}`;
}

// Download a single page
async function downloadPage(page: TrackedPage): Promise<{ success: boolean; filename?: string; error?: string }> {
  const waybackUrl = buildWaybackUrl(page);

  try {
    const response = await fetchWithRetry(waybackUrl);

    if (!response.ok) {
      if (response.status === 404) {
        return { success: false, error: `Not found (404)` };
      }
      return { success: false, error: `HTTP ${response.status}: ${response.statusText}` };
    }

    const html = await response.text();

    // Generate filename and save
    const filename = urlToFilename(page.url, page.timestamp);
    const filepath = path.join(PAGES_DIR, filename);

    await fs.writeFile(filepath, html, 'utf-8');

    return { success: true, filename };

  } catch (error) {
    return { success: false, error: (error as Error).message };
  }
}

// Main download function
export async function download(options: DownloadOptions = {}): Promise<void> {
  const delayMs = options.delay || 1000;
  const limit = options.limit;
  const retryFailed = options.retryFailed || false;

  log('Starting download process...');

  // Ensure directories exist
  await ensureDirectories();

  // Load status
  const status = await loadStatus();

  if (status.pages.length === 0) {
    logError('No pages found in status.json. Run "search" first.');
    return;
  }

  // Filter pages to download
  let pagesToDownload: TrackedPage[];
  if (retryFailed) {
    pagesToDownload = status.pages.filter(p => p.status === 'pending' || p.status === 'failed');
    log(`Found ${pagesToDownload.length} pending/failed pages to download`);
  } else {
    pagesToDownload = status.pages.filter(p => p.status === 'pending');
    log(`Found ${pagesToDownload.length} pending pages to download`);
  }

  // Apply limit if specified
  if (limit && limit < pagesToDownload.length) {
    pagesToDownload = pagesToDownload.slice(0, limit);
    log(`Limited to ${limit} pages`);
  }

  if (pagesToDownload.length === 0) {
    log('No pages to download.');
    const summary = getStatusSummary(status);
    console.log('\nCurrent status:');
    console.log(`  Total: ${summary.total}`);
    console.log(`  Downloaded: ${summary.downloaded}`);
    console.log(`  Parsed: ${summary.parsed}`);
    console.log(`  Failed: ${summary.failed}`);
    return;
  }

  // Download stats
  let downloaded = 0;
  let failed = 0;

  // Process each page
  for (let i = 0; i < pagesToDownload.length; i++) {
    const page = pagesToDownload[i];

    // Find the page in status.pages to update it
    const statusPage = status.pages.find(p => p.url === page.url && p.timestamp === page.timestamp);
    if (!statusPage) continue;

    logProgress(i + 1, pagesToDownload.length, `Downloading ${page.url}`);

    const result = await downloadPage(page);

    if (result.success) {
      statusPage.status = 'downloaded';
      statusPage.downloadedFile = result.filename!;
      statusPage.error = null;
      downloaded++;
    } else {
      if (result.error?.includes('404')) {
        statusPage.status = 'not_found';
      } else {
        statusPage.status = 'failed';
      }
      statusPage.error = result.error || 'Unknown error';
      failed++;
      logError(`Failed: ${page.url} - ${result.error}`);
    }

    // Save status after each download (in case of interruption)
    await saveStatus(status);

    // Rate limiting - wait before next request
    if (i < pagesToDownload.length - 1) {
      await delay(delayMs);
    }
  }

  // Final summary
  log('Download complete!');
  console.log('\nResults:');
  console.log(`  Downloaded: ${downloaded}`);
  console.log(`  Failed: ${failed}`);

  const summary = getStatusSummary(status);
  console.log('\nOverall status:');
  console.log(`  Total: ${summary.total}`);
  console.log(`  Pending: ${summary.pending}`);
  console.log(`  Downloaded: ${summary.downloaded}`);
  console.log(`  Parsed: ${summary.parsed}`);
  console.log(`  Failed: ${summary.failed}`);
  console.log(`  Not found: ${summary.not_found}`);
}
