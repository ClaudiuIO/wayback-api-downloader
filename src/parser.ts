import { promises as fs } from 'fs';
import path from 'path';
import * as cheerio from 'cheerio';
import { Article, ArticleImage, Author, ParseOptions, TrackedPage } from './types.js';
import {
  log,
  logError,
  logProgress,
  urlToSlug,
  parseEpisodeInfo,
  parseDate,
  loadStatus,
  saveStatus,
  ensureDirectories,
  getStatusSummary,
  PAGES_DIR,
  ARTICLES_DIR
} from './utils.js';

// Extract author information from the chronodata span
function extractAuthor($: cheerio.CheerioAPI): Author | null {
  const chronodata = $('span.chronodata').first();
  if (!chronodata.length) return null;

  const authorLink = chronodata.find('a[href*="/author/"]').first();
  if (authorLink.length) {
    // Clean up wayback URL to get original author URL
    let authorUrl = authorLink.attr('href') || '';
    const originalUrlMatch = authorUrl.match(/\/web\/\d+\/(https?:\/\/.+)/);
    if (originalUrlMatch) {
      authorUrl = originalUrlMatch[1];
    }

    return {
      name: authorLink.text().trim(),
      url: authorUrl
    };
  }

  // Try to extract from text if no link
  const text = chronodata.text();
  const match = text.match(/Publicat by\s+(\w+)/i);
  if (match) {
    return {
      name: match[1],
      url: null
    };
  }

  return null;
}

// Extract date from chronodata span
function extractDate($: cheerio.CheerioAPI): { original: string | null; iso: string | null } {
  const chronodata = $('span.chronodata').first();
  if (!chronodata.length) return { original: null, iso: null };

  const text = chronodata.text();

  // Look for date patterns after author name
  // "Publicat by biotudor April 19, 2007 in ..."
  const match = text.match(/(?:by\s+\w+\s+)?((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d+,?\s+\d{4})/i);

  if (match) {
    const original = match[1];
    const iso = parseDate(original);
    return { original, iso };
  }

  // Try Romanian format
  const roMatch = text.match(/(\d+\s+(?:ianuarie|februarie|martie|aprilie|mai|iunie|iulie|august|septembrie|octombrie|noiembrie|decembrie)\s+\d{4})/i);
  if (roMatch) {
    const original = roMatch[1];
    const iso = parseDate(original);
    return { original, iso };
  }

  return { original: null, iso: null };
}

// Extract title from the article
function extractTitle($: cheerio.CheerioAPI): string {
  // Try h3 in itemhead first
  const h3 = $('.itemhead h3 a').first();
  if (h3.length) {
    return h3.text().trim();
  }

  // Try just h3
  const h3Plain = $('.itemhead h3').first();
  if (h3Plain.length) {
    return h3Plain.text().trim();
  }

  // Fallback to page title
  return $('title').text().trim() || 'Untitled';
}

// Extract episode title from full title
function extractEpisodeTitle(fullTitle: string): string | null {
  // "Lost - 3×17 "Catch-22"" -> "Catch-22"
  const match = fullTitle.match(/["""]([^"""]+)["""]|['']([^'']+)['']/);
  if (match) {
    return match[1] || match[2];
  }

  // Try after the episode number
  const match2 = fullTitle.match(/\d+[x×]\d+\s*[-–—]\s*(.+)/i);
  if (match2) {
    return match2[1].trim();
  }

  return null;
}

// Extract images from content
function extractImages($: cheerio.CheerioAPI, contentEl: cheerio.Cheerio<cheerio.Element>): ArticleImage[] {
  const images: ArticleImage[] = [];

  contentEl.find('img').each((_, el) => {
    const $img = $(el);
    let src = $img.attr('src') || '';

    // Skip rating/loading images
    if (src.includes('rating_') || src.includes('loading.gif')) {
      return;
    }

    // Clean up wayback URL to identify the image
    // Format: https://web.archive.org/web/20071007031805im_/http://www.tvblog.ro/...
    images.push({
      originalUrl: src,
      localPath: null,
      alt: $img.attr('alt') || $img.attr('title') || null,
      downloaded: false
    });
  });

  return images;
}

// Extract content HTML and text
function extractContent($: cheerio.CheerioAPI): { html: string; text: string } {
  const itemtext = $('.itemtext').first();

  if (!itemtext.length) {
    return { html: '', text: '' };
  }

  // Clone to avoid modifying original
  const content = itemtext.clone();

  // Remove rating divs and other non-content elements
  content.find('.post-ratings, .post-ratings-loading, input[type="hidden"]').remove();

  // Sanitize: remove script, object, embed, iframe, and other problematic elements
  // These won't work in the archived context and can cause errors
  content.find('script, object, embed, iframe, noscript, style, link').remove();

  // Get HTML (clean up wayback URLs in links)
  let html = content.html() || '';

  // Get plain text
  const text = content.text()
    .replace(/Da-i o nota\s*!/gi, '')  // Remove rating prompt
    .replace(/\s+/g, ' ')
    .trim();

  return { html, text };
}

// Parse a single HTML file into an Article
async function parseHtmlFile(page: TrackedPage): Promise<Article | null> {
  const filepath = path.join(PAGES_DIR, page.downloadedFile!);

  try {
    const html = await fs.readFile(filepath, 'utf-8');
    const $ = cheerio.load(html);

    // Check if this is a valid article page
    const postDiv = $('div[id^="post-"]').first();
    if (!postDiv.length) {
      return null;
    }

    const slug = urlToSlug(page.url);
    const title = extractTitle($);
    const author = extractAuthor($);
    const date = extractDate($);
    const content = extractContent($);

    // Parse episode info from URL or title
    const episodeMatch = parseEpisodeInfo(page.url) || parseEpisodeInfo(title);
    const episodeTitle = extractEpisodeTitle(title);

    // Build wayback URL
    let waybackUrl = page.url;
    if (!waybackUrl.startsWith('http')) {
      waybackUrl = 'http://' + waybackUrl;
    }
    if (!waybackUrl.includes(':80') && waybackUrl.includes('tvblog.ro/')) {
      waybackUrl = waybackUrl.replace('tvblog.ro/', 'tvblog.ro:80/');
    }
    if (!waybackUrl.endsWith('/')) {
      waybackUrl += '/';
    }
    waybackUrl = `https://web.archive.org/web/${page.timestamp}/${waybackUrl}`;

    // Extract images from content
    const images = extractImages($, $('.itemtext').first());

    const article: Article = {
      id: slug,
      title,
      author,
      date: date.original,
      dateISO: date.iso,
      episode: episodeMatch ? {
        season: episodeMatch.season,
        episode: episodeMatch.episode,
        title: episodeTitle
      } : null,
      content,
      images,
      sourceUrl: page.url.startsWith('http') ? page.url : 'http://' + page.url,
      waybackUrl,
      waybackTimestamp: page.timestamp
    };

    return article;

  } catch (error) {
    logError(`Error parsing ${page.downloadedFile}: ${(error as Error).message}`);
    return null;
  }
}

// Main parse function
export async function parse(options: ParseOptions = {}): Promise<void> {
  const force = options.force || false;

  log('Starting parse process...');

  // Ensure directories exist
  await ensureDirectories();

  // Load status
  const status = await loadStatus();

  if (status.pages.length === 0) {
    logError('No pages found in status.json. Run "search" first.');
    return;
  }

  // Filter pages to parse
  let pagesToParse: TrackedPage[];
  if (force) {
    pagesToParse = status.pages.filter(p => p.status === 'downloaded' || p.status === 'parsed');
    log(`Found ${pagesToParse.length} downloaded pages to parse (force mode)`);
  } else {
    pagesToParse = status.pages.filter(p => p.status === 'downloaded');
    log(`Found ${pagesToParse.length} downloaded pages to parse`);
  }

  if (pagesToParse.length === 0) {
    log('No pages to parse.');
    const summary = getStatusSummary(status);
    console.log('\nCurrent status:');
    console.log(`  Total: ${summary.total}`);
    console.log(`  Downloaded: ${summary.downloaded}`);
    console.log(`  Parsed: ${summary.parsed}`);
    return;
  }

  // Parse stats
  let parsed = 0;
  let skipped = 0;
  let failed = 0;

  // Process each page
  for (let i = 0; i < pagesToParse.length; i++) {
    const page = pagesToParse[i];

    // Find the page in status.pages to update it
    const statusPage = status.pages.find(p => p.url === page.url && p.timestamp === page.timestamp);
    if (!statusPage) continue;

    logProgress(i + 1, pagesToParse.length, `Parsing ${page.downloadedFile}`);

    const article = await parseHtmlFile(page);

    if (article) {
      // Save article JSON
      const articleFilename = `${article.id}.json`;
      const articlePath = path.join(ARTICLES_DIR, articleFilename);

      await fs.writeFile(articlePath, JSON.stringify(article, null, 2), 'utf-8');

      statusPage.status = 'parsed';
      statusPage.parsedFile = articleFilename;
      statusPage.error = null;
      parsed++;
    } else {
      // Page doesn't have article content (might be a list page, etc.)
      skipped++;
      log(`Skipped ${page.url} - no article content found`);
    }

    // Save status periodically
    if (i % 10 === 0) {
      await saveStatus(status);
    }
  }

  // Final save
  await saveStatus(status);

  // Summary
  log('Parse complete!');
  console.log('\nResults:');
  console.log(`  Parsed: ${parsed}`);
  console.log(`  Skipped: ${skipped}`);
  console.log(`  Failed: ${failed}`);

  const summary = getStatusSummary(status);
  console.log('\nOverall status:');
  console.log(`  Total: ${summary.total}`);
  console.log(`  Pending: ${summary.pending}`);
  console.log(`  Downloaded: ${summary.downloaded}`);
  console.log(`  Parsed: ${summary.parsed}`);
  console.log(`  Failed: ${summary.failed}`);
}
