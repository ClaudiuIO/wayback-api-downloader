// Page status in the tracking system
export type PageStatus = 'pending' | 'downloaded' | 'parsed' | 'failed' | 'not_found';

// A single page entry from the Wayback CDX API
export interface CdxEntry {
  urlKey: string;           // e.g., "ro,tvblog)/lost-3x17-catch-22"
  timestamp: string;        // e.g., "20071007031805"
  originalUrl: string;      // e.g., "http://www.tvblog.ro:80/lost-3x17-catch-22/"
  mimeType: string;         // e.g., "text/html"
  statusCode: string;       // e.g., "200"
  digest: string;           // Content hash
  length: string;           // Content length
}

// Tracked page in our status file
export interface TrackedPage {
  url: string;              // Normalized URL without port
  timestamp: string;        // Wayback timestamp
  status: PageStatus;
  originalKey: string;      // CDX URL key
  downloadedFile: string | null;
  parsedFile: string | null;
  error: string | null;
}

// The main status tracking file structure
export interface StatusFile {
  lastSearchDate: string;
  totalPages: number;
  pages: TrackedPage[];
}

// Author information extracted from article
export interface Author {
  name: string;
  url: string | null;
}

// Episode information parsed from URL/title
export interface EpisodeInfo {
  season: number;
  episode: number;
  title: string | null;
}

// Image information
export interface ArticleImage {
  originalUrl: string;
  localPath: string | null;
  alt: string | null;
  downloaded: boolean;
}

// Parsed article content
export interface ArticleContent {
  html: string;
  text: string;
}

// Complete parsed article
export interface Article {
  id: string;               // Slug from URL
  title: string;
  author: Author | null;
  date: string | null;      // Original date string
  dateISO: string | null;   // Parsed ISO date
  episode: EpisodeInfo | null;
  content: ArticleContent;
  images: ArticleImage[];
  sourceUrl: string;
  waybackUrl: string;
  waybackTimestamp: string;
}

// CLI options
export interface SearchOptions {
  limit?: number;
}

export interface DownloadOptions {
  limit?: number;
  delay?: number;
  retryFailed?: boolean;
}

export interface ParseOptions {
  force?: boolean;
}

export interface ImagesOptions {
  delay?: number;
}

export interface BuildOptions {
  output?: string;
}
