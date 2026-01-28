import { promises as fs } from 'fs';
import path from 'path';
import { StatusFile, TrackedPage } from './types.js';

// Project paths
export const DATA_DIR = path.join(process.cwd(), 'data');
export const PAGES_DIR = path.join(DATA_DIR, 'pages');
export const ARTICLES_DIR = path.join(DATA_DIR, 'articles');
export const IMAGES_DIR = path.join(DATA_DIR, 'images');
export const STATUS_FILE = path.join(DATA_DIR, 'status.json');
export const PRESENTATION_DIR = path.join(process.cwd(), 'presentation');

// Delay helper for rate limiting
export function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Logging with timestamp
export function log(message: string): void {
  const timestamp = new Date().toISOString().slice(11, 19);
  console.log(`[${timestamp}] ${message}`);
}

export function logError(message: string): void {
  const timestamp = new Date().toISOString().slice(11, 19);
  console.error(`[${timestamp}] ERROR: ${message}`);
}

export function logProgress(current: number, total: number, message: string): void {
  const timestamp = new Date().toISOString().slice(11, 19);
  console.log(`[${timestamp}] [${current}/${total}] ${message}`);
}

// Sanitize URL to create a safe filename
export function urlToFilename(url: string, timestamp: string): string {
  // Remove protocol and domain
  let slug = url
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/tvblog\.ro(:80)?\//, '')
    .replace(/\/$/, '')  // Remove trailing slash
    .replace(/[^a-zA-Z0-9-]/g, '-')  // Replace unsafe chars
    .replace(/-+/g, '-')  // Collapse multiple dashes
    .toLowerCase();

  return `${timestamp}_${slug}.html`;
}

// Extract slug from URL for article ID
export function urlToSlug(url: string): string {
  return url
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/tvblog\.ro(:80)?\//, '')
    .replace(/\/$/, '')  // Remove trailing slash
    .replace(/[^a-zA-Z0-9-]/g, '-')  // Replace slashes and unsafe chars with dashes
    .replace(/-+/g, '-')  // Collapse multiple dashes
    .replace(/^-|-$/g, '')  // Remove leading/trailing dashes
    .toLowerCase();
}

// Normalize URL (remove :80 port, ensure consistent format)
export function normalizeUrl(url: string): string {
  return url
    .replace(':80/', '/')
    .replace(':80', '')
    .replace(/\/$/, '');  // Remove trailing slash for comparison
}

// Load status file
export async function loadStatus(): Promise<StatusFile> {
  try {
    const content = await fs.readFile(STATUS_FILE, 'utf-8');
    return JSON.parse(content);
  } catch {
    // Return empty status if file doesn't exist
    return {
      lastSearchDate: '',
      totalPages: 0,
      pages: []
    };
  }
}

// Save status file
export async function saveStatus(status: StatusFile): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(STATUS_FILE, JSON.stringify(status, null, 2));
}

// Ensure directories exist
export async function ensureDirectories(): Promise<void> {
  await fs.mkdir(PAGES_DIR, { recursive: true });
  await fs.mkdir(ARTICLES_DIR, { recursive: true });
  await fs.mkdir(IMAGES_DIR, { recursive: true });
  await fs.mkdir(PRESENTATION_DIR, { recursive: true });
}

// Parse episode info from URL or title
// Matches patterns like: lost-3x17, lost-3×17, lost-6x04
export function parseEpisodeInfo(urlOrTitle: string): { season: number; episode: number } | null {
  // Try different episode patterns
  const patterns = [
    /lost[- ](\d+)[x×](\d+)/i,           // lost-3x17 or lost 3x17
    /lost[- ]s(\d+)e(\d+)/i,              // lost-s03e17
    /(\d+)[x×](\d+)/i,                    // Just 3x17
  ];

  for (const pattern of patterns) {
    const match = urlOrTitle.match(pattern);
    if (match) {
      return {
        season: parseInt(match[1], 10),
        episode: parseInt(match[2], 10)
      };
    }
  }

  return null;
}

// Parse Romanian date strings
// Examples: "April 19, 2007", "19 aprilie 2007"
export function parseDate(dateStr: string): string | null {
  const months: Record<string, number> = {
    'january': 0, 'ianuarie': 0,
    'february': 1, 'februarie': 1,
    'march': 2, 'martie': 2,
    'april': 3, 'aprilie': 3,
    'may': 4, 'mai': 4,
    'june': 5, 'iunie': 5,
    'july': 6, 'iulie': 6,
    'august': 7,
    'september': 8, 'septembrie': 8,
    'october': 9, 'octombrie': 9,
    'november': 10, 'noiembrie': 10,
    'december': 11, 'decembrie': 11
  };

  // Try "Month Day, Year" format
  const match1 = dateStr.match(/(\w+)\s+(\d+),?\s+(\d{4})/i);
  if (match1) {
    const month = months[match1[1].toLowerCase()];
    if (month !== undefined) {
      const date = new Date(parseInt(match1[3]), month, parseInt(match1[2]));
      return date.toISOString().split('T')[0];
    }
  }

  // Try "Day Month Year" format
  const match2 = dateStr.match(/(\d+)\s+(\w+)\s+(\d{4})/i);
  if (match2) {
    const month = months[match2[2].toLowerCase()];
    if (month !== undefined) {
      const date = new Date(parseInt(match2[3]), month, parseInt(match2[1]));
      return date.toISOString().split('T')[0];
    }
  }

  return null;
}

// Fetch with retry and exponential backoff
export async function fetchWithRetry(
  url: string,
  maxRetries = 3,
  baseDelay = 1000
): Promise<Response> {
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      const response = await fetch(url);

      // Handle rate limiting
      if (response.status === 429 || response.status === 503) {
        const waitTime = baseDelay * Math.pow(2, attempt);
        log(`Rate limited, waiting ${waitTime}ms before retry...`);
        await delay(waitTime);
        continue;
      }

      return response;
    } catch (error) {
      lastError = error as Error;
      const waitTime = baseDelay * Math.pow(2, attempt);
      log(`Request failed, retrying in ${waitTime}ms...`);
      await delay(waitTime);
    }
  }

  throw lastError || new Error('Max retries exceeded');
}

// Get summary statistics from status
export function getStatusSummary(status: StatusFile): Record<string, number> {
  const summary: Record<string, number> = {
    total: status.pages.length,
    pending: 0,
    downloaded: 0,
    parsed: 0,
    failed: 0,
    not_found: 0
  };

  for (const page of status.pages) {
    summary[page.status] = (summary[page.status] || 0) + 1;
  }

  return summary;
}
