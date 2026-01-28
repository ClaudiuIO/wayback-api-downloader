import { CdxEntry, StatusFile, TrackedPage, SearchOptions } from './types.js';
import {
  log,
  logError,
  normalizeUrl,
  loadStatus,
  saveStatus,
  fetchWithRetry,
  getStatusSummary
} from './utils.js';

const CDX_API_BASE = 'http://web.archive.org/cdx/search/cdx';
const SEARCH_URL = 'http://www.tvblog.ro/lost';

// Parse a single line from CDX API response
function parseCdxLine(line: string): CdxEntry | null {
  const parts = line.trim().split(/\s+/);
  if (parts.length < 7) return null;

  return {
    urlKey: parts[0],
    timestamp: parts[1],
    originalUrl: parts[2],
    mimeType: parts[3],
    statusCode: parts[4],
    digest: parts[5],
    length: parts[6]
  };
}

// Fetch all pages from CDX API
async function fetchCdxEntries(limit: number = 10000): Promise<CdxEntry[]> {
  const url = `${CDX_API_BASE}?url=${encodeURIComponent(SEARCH_URL)}&matchType=prefix&limit=${limit}`;

  log(`Fetching from CDX API: ${url}`);

  const response = await fetchWithRetry(url);

  if (!response.ok) {
    throw new Error(`CDX API returned ${response.status}: ${response.statusText}`);
  }

  const text = await response.text();
  const lines = text.trim().split('\n').filter(line => line.trim());

  log(`Received ${lines.length} lines from CDX API`);

  const entries: CdxEntry[] = [];
  for (const line of lines) {
    const entry = parseCdxLine(line);
    if (entry) {
      entries.push(entry);
    }
  }

  return entries;
}

// Group entries by URL and keep only the newest timestamp for each
function deduplicateByNewestTimestamp(entries: CdxEntry[]): CdxEntry[] {
  const urlMap = new Map<string, CdxEntry>();

  for (const entry of entries) {
    // Only keep HTML pages with 200 status
    if (entry.mimeType !== 'text/html' || entry.statusCode !== '200') {
      continue;
    }

    const normalizedUrl = normalizeUrl(entry.originalUrl);
    const existing = urlMap.get(normalizedUrl);

    // Keep the entry with the newest (largest) timestamp
    if (!existing || entry.timestamp > existing.timestamp) {
      urlMap.set(normalizedUrl, entry);
    }
  }

  return Array.from(urlMap.values());
}

// Convert CDX entries to tracked pages
function entriesToTrackedPages(entries: CdxEntry[], existingPages: TrackedPage[]): TrackedPage[] {
  // Create a map of existing pages by URL for quick lookup
  const existingMap = new Map<string, TrackedPage>();
  for (const page of existingPages) {
    existingMap.set(normalizeUrl(page.url), page);
  }

  const trackedPages: TrackedPage[] = [];

  for (const entry of entries) {
    const normalizedUrl = normalizeUrl(entry.originalUrl);
    const existing = existingMap.get(normalizedUrl);

    if (existing) {
      // Check if we have a newer timestamp
      if (entry.timestamp > existing.timestamp) {
        // Reset status for newer version
        trackedPages.push({
          url: normalizedUrl,
          timestamp: entry.timestamp,
          status: 'pending',
          originalKey: entry.urlKey,
          downloadedFile: null,
          parsedFile: null,
          error: null
        });
        log(`Updated: ${normalizedUrl} (newer timestamp: ${entry.timestamp})`);
      } else {
        // Keep existing entry
        trackedPages.push(existing);
      }
    } else {
      // New page
      trackedPages.push({
        url: normalizedUrl,
        timestamp: entry.timestamp,
        status: 'pending',
        originalKey: entry.urlKey,
        downloadedFile: null,
        parsedFile: null,
        error: null
      });
    }
  }

  return trackedPages;
}

// Main search function
export async function search(options: SearchOptions = {}): Promise<void> {
  const limit = options.limit || 10000;

  log('Starting Wayback Machine search...');

  try {
    // Fetch entries from CDX API
    const entries = await fetchCdxEntries(limit);
    log(`Found ${entries.length} total entries`);

    // Filter to HTML pages with 200 status and deduplicate
    const deduplicated = deduplicateByNewestTimestamp(entries);
    log(`After deduplication: ${deduplicated.length} unique pages`);

    // Load existing status
    const existingStatus = await loadStatus();
    log(`Existing status has ${existingStatus.pages.length} pages`);

    // Merge with existing tracked pages
    const trackedPages = entriesToTrackedPages(deduplicated, existingStatus.pages);

    // Sort by timestamp (oldest first) for more logical processing order
    trackedPages.sort((a, b) => a.timestamp.localeCompare(b.timestamp));

    // Create new status
    const newStatus: StatusFile = {
      lastSearchDate: new Date().toISOString(),
      totalPages: trackedPages.length,
      pages: trackedPages
    };

    // Save status
    await saveStatus(newStatus);

    // Print summary
    const summary = getStatusSummary(newStatus);
    log('Search complete!');
    console.log('\nSummary:');
    console.log(`  Total pages: ${summary.total}`);
    console.log(`  Pending: ${summary.pending}`);
    console.log(`  Downloaded: ${summary.downloaded}`);
    console.log(`  Parsed: ${summary.parsed}`);
    console.log(`  Failed: ${summary.failed}`);

  } catch (error) {
    logError(`Search failed: ${(error as Error).message}`);
    throw error;
  }
}
