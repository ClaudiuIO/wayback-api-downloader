import { promises as fs } from 'fs';
import path from 'path';
import { Article, ImagesOptions } from './types.js';
import {
  log,
  logError,
  logProgress,
  delay,
  fetchWithRetry,
  ensureDirectories,
  ARTICLES_DIR,
  IMAGES_DIR
} from './utils.js';

// Extract filename from URL
function getImageFilename(url: string, articleId: string, index: number): string {
  // Try to get original filename from wayback URL
  // Format: https://web.archive.org/web/20071007031805im_/http://www.tvblog.ro/wp-content/uploads/2007/04/3x17.jpg
  const match = url.match(/\/([^/]+\.(jpg|jpeg|png|gif|webp))(\?.*)?$/i);

  if (match) {
    // Add article prefix to avoid collisions
    return `${articleId}_${match[1].toLowerCase()}`;
  }

  // Fallback to generic name
  const ext = url.match(/\.(jpg|jpeg|png|gif|webp)/i)?.[1] || 'jpg';
  return `${articleId}_image${index + 1}.${ext}`;
}

// Download a single image
async function downloadImage(url: string, filename: string): Promise<boolean> {
  try {
    const response = await fetchWithRetry(url);

    if (!response.ok) {
      logError(`Failed to download image: ${response.status} ${response.statusText}`);
      return false;
    }

    const buffer = await response.arrayBuffer();
    const filepath = path.join(IMAGES_DIR, filename);

    await fs.writeFile(filepath, Buffer.from(buffer));

    return true;

  } catch (error) {
    logError(`Error downloading image: ${(error as Error).message}`);
    return false;
  }
}

// Load all article JSON files
async function loadArticles(): Promise<Article[]> {
  const articles: Article[] = [];

  try {
    const files = await fs.readdir(ARTICLES_DIR);
    const jsonFiles = files.filter(f => f.endsWith('.json'));

    for (const file of jsonFiles) {
      const filepath = path.join(ARTICLES_DIR, file);
      const content = await fs.readFile(filepath, 'utf-8');
      const article = JSON.parse(content) as Article;
      articles.push(article);
    }

  } catch (error) {
    // Directory might not exist yet
  }

  return articles;
}

// Save article back to JSON
async function saveArticle(article: Article): Promise<void> {
  const filepath = path.join(ARTICLES_DIR, `${article.id}.json`);
  await fs.writeFile(filepath, JSON.stringify(article, null, 2), 'utf-8');
}

// Check if image already exists
async function imageExists(filename: string): Promise<boolean> {
  try {
    await fs.access(path.join(IMAGES_DIR, filename));
    return true;
  } catch {
    return false;
  }
}

// Main image download function
export async function downloadImages(options: ImagesOptions = {}): Promise<void> {
  const delayMs = options.delay || 1000;

  log('Starting image download process...');

  // Ensure directories exist
  await ensureDirectories();

  // Load all articles
  const articles = await loadArticles();

  if (articles.length === 0) {
    logError('No parsed articles found. Run "parse" first.');
    return;
  }

  log(`Found ${articles.length} articles to process`);

  // Collect all images that need downloading
  const imagesToDownload: Array<{
    url: string;
    filename: string;
    article: Article;
    imageIndex: number;
  }> = [];

  for (const article of articles) {
    for (let i = 0; i < article.images.length; i++) {
      const image = article.images[i];

      // Skip if already downloaded
      if (image.downloaded && image.localPath) {
        const exists = await imageExists(path.basename(image.localPath));
        if (exists) continue;
      }

      const filename = getImageFilename(image.originalUrl, article.id, i);

      // Check if file already exists on disk
      const exists = await imageExists(filename);
      if (exists) {
        // Update article with local path
        image.localPath = `images/${filename}`;
        image.downloaded = true;
        await saveArticle(article);
        continue;
      }

      imagesToDownload.push({
        url: image.originalUrl,
        filename,
        article,
        imageIndex: i
      });
    }
  }

  if (imagesToDownload.length === 0) {
    log('No images to download. All images are already downloaded.');
    return;
  }

  log(`Found ${imagesToDownload.length} images to download`);

  // Download stats
  let downloaded = 0;
  let failed = 0;

  // Download each image
  for (let i = 0; i < imagesToDownload.length; i++) {
    const { url, filename, article, imageIndex } = imagesToDownload[i];

    logProgress(i + 1, imagesToDownload.length, `Downloading ${filename}`);

    const success = await downloadImage(url, filename);

    if (success) {
      // Update article with local path
      article.images[imageIndex].localPath = `images/${filename}`;
      article.images[imageIndex].downloaded = true;
      await saveArticle(article);
      downloaded++;
    } else {
      failed++;
    }

    // Rate limiting
    if (i < imagesToDownload.length - 1) {
      await delay(delayMs);
    }
  }

  // Summary
  log('Image download complete!');
  console.log('\nResults:');
  console.log(`  Downloaded: ${downloaded}`);
  console.log(`  Failed: ${failed}`);
}
