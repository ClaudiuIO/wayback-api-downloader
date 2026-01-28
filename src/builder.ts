import { promises as fs } from 'fs';
import path from 'path';
import { Article, BuildOptions } from './types.js';
import {
  log,
  ensureDirectories,
  ARTICLES_DIR,
  PRESENTATION_DIR,
  IMAGES_DIR
} from './utils.js';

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

// Group articles by season
function groupBySeason(articles: Article[]): Map<number | 'other', Article[]> {
  const groups = new Map<number | 'other', Article[]>();

  for (const article of articles) {
    const key = article.episode?.season ?? 'other';

    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key)!.push(article);
  }

  // Sort articles within each season by episode number, then by date
  for (const [key, arts] of groups) {
    arts.sort((a, b) => {
      if (a.episode && b.episode) {
        return a.episode.episode - b.episode.episode;
      }
      if (a.dateISO && b.dateISO) {
        return a.dateISO.localeCompare(b.dateISO);
      }
      return a.title.localeCompare(b.title);
    });
  }

  return groups;
}

// Generate the HTML template
function generateHtml(articles: Article[]): string {
  const grouped = groupBySeason(articles);

  // Sort season keys (numbers first, then 'other')
  const seasonKeys = Array.from(grouped.keys()).sort((a, b) => {
    if (a === 'other') return 1;
    if (b === 'other') return -1;
    return (a as number) - (b as number);
  });

  // Build navigation HTML
  let navHtml = '';
  for (const season of seasonKeys) {
    const seasonArticles = grouped.get(season)!;
    const seasonLabel = season === 'other' ? 'Other Articles' : `Season ${season}`;

    navHtml += `
      <div class="season">
        <div class="season-header" data-season="${season}">
          <span class="toggle">▶</span>
          ${seasonLabel}
          <span class="count">(${seasonArticles.length})</span>
        </div>
        <ul class="episode-list" data-season="${season}">`;

    for (const article of seasonArticles) {
      const episodeLabel = article.episode
        ? `${article.episode.season}x${String(article.episode.episode).padStart(2, '0')}`
        : '';

      navHtml += `
          <li data-id="${article.id}">
            ${episodeLabel ? `<span class="ep-num">${episodeLabel}</span>` : ''}
            <span class="ep-title">${escapeHtml(article.episode?.title || article.title)}</span>
          </li>`;
    }

    navHtml += `
        </ul>
      </div>`;
  }

  // Build articles data as JSON for embedding
  // We need to escape sequences that can break HTML/script parsing
  const articlesJson = JSON.stringify(articles.map(a => ({
    id: a.id,
    title: a.title,
    author: a.author,
    date: a.date,
    episode: a.episode,
    content: a.content.html,
    images: a.images,
    waybackUrl: a.waybackUrl
  })))
    // Escape </script> tags that could terminate the script block
    .replace(/<\/script/gi, '<\\/script')
    // Escape <!-- that could cause issues
    .replace(/<!--/g, '<\\!--')
    // Escape closing tags in general
    .replace(/<\//g, '<\\/');

  return `<!DOCTYPE html>
<html lang="ro">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Lost - TVBlog.ro Archive</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <div class="container">
    <aside class="sidebar">
      <h1>Lost Articles</h1>
      <p class="subtitle">TVBlog.ro Archive</p>
      <nav id="nav">
        ${navHtml}
      </nav>
    </aside>
    <main class="content" id="content">
      <div class="welcome">
        <h2>Welcome to the Lost TVBlog Archive</h2>
        <p>This archive contains ${articles.length} articles about the TV series "Lost" from TVBlog.ro.</p>
        <p>Select an episode from the sidebar to read its recap and discussion.</p>
        <p class="stats">
          ${seasonKeys.filter(k => k !== 'other').map(s => `Season ${s}: ${grouped.get(s)!.length} articles`).join('<br>')}
          ${grouped.has('other') ? `<br>Other: ${grouped.get('other')!.length} articles` : ''}
        </p>
      </div>
    </main>
  </div>
  <script>
    const articles = ${articlesJson};
    const articleMap = new Map(articles.map(a => [a.id, a]));
  </script>
  <script src="script.js"></script>
</body>
</html>`;
}

// Generate CSS
function generateCss(): string {
  return `* {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
}

body {
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, sans-serif;
  background: #1a1a2e;
  color: #eee;
  line-height: 1.6;
}

.container {
  display: flex;
  min-height: 100vh;
}

.sidebar {
  width: 320px;
  background: #16213e;
  padding: 20px;
  overflow-y: auto;
  height: 100vh;
  position: sticky;
  top: 0;
  border-right: 1px solid #0f3460;
}

.sidebar h1 {
  color: #e94560;
  font-size: 1.5rem;
  margin-bottom: 5px;
}

.sidebar .subtitle {
  color: #888;
  font-size: 0.9rem;
  margin-bottom: 20px;
  padding-bottom: 20px;
  border-bottom: 1px solid #0f3460;
}

.season {
  margin-bottom: 10px;
}

.season-header {
  cursor: pointer;
  padding: 10px;
  background: #0f3460;
  border-radius: 5px;
  display: flex;
  align-items: center;
  gap: 8px;
  transition: background 0.2s;
}

.season-header:hover {
  background: #1a4980;
}

.season-header .toggle {
  font-size: 0.8rem;
  transition: transform 0.2s;
}

.season-header.open .toggle {
  transform: rotate(90deg);
}

.season-header .count {
  color: #888;
  font-size: 0.85rem;
  margin-left: auto;
}

.episode-list {
  list-style: none;
  display: none;
  padding-left: 10px;
  margin-top: 5px;
}

.episode-list.open {
  display: block;
}

.episode-list li {
  padding: 8px 10px;
  cursor: pointer;
  border-radius: 4px;
  display: flex;
  gap: 8px;
  font-size: 0.9rem;
  transition: background 0.2s;
}

.episode-list li:hover {
  background: #0f3460;
}

.episode-list li.active {
  background: #e94560;
}

.ep-num {
  color: #e94560;
  font-weight: bold;
  min-width: 40px;
}

.episode-list li.active .ep-num {
  color: #fff;
}

.ep-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.content {
  flex: 1;
  padding: 40px;
  max-width: 900px;
  overflow-y: auto;
}

.welcome {
  text-align: center;
  padding: 60px 20px;
}

.welcome h2 {
  color: #e94560;
  margin-bottom: 20px;
}

.welcome .stats {
  margin-top: 30px;
  color: #888;
  font-size: 0.9rem;
}

.article {
  animation: fadeIn 0.3s ease;
}

@keyframes fadeIn {
  from { opacity: 0; transform: translateY(10px); }
  to { opacity: 1; transform: translateY(0); }
}

.article-header {
  margin-bottom: 30px;
  padding-bottom: 20px;
  border-bottom: 1px solid #0f3460;
}

.article-header h2 {
  color: #e94560;
  font-size: 1.8rem;
  margin-bottom: 10px;
}

.article-meta {
  color: #888;
  font-size: 0.9rem;
}

.article-meta a {
  color: #4da8da;
  text-decoration: none;
}

.article-meta a:hover {
  text-decoration: underline;
}

.article-content {
  font-size: 1.05rem;
}

.article-content p {
  margin-bottom: 1em;
}

.article-content img {
  max-width: 100%;
  height: auto;
  border-radius: 8px;
  margin: 20px 0;
}

.article-content a {
  color: #4da8da;
}

.article-footer {
  margin-top: 40px;
  padding-top: 20px;
  border-top: 1px solid #0f3460;
  font-size: 0.85rem;
  color: #888;
}

.article-footer a {
  color: #4da8da;
}

@media (max-width: 768px) {
  .container {
    flex-direction: column;
  }

  .sidebar {
    width: 100%;
    height: auto;
    position: relative;
    max-height: 50vh;
  }

  .content {
    padding: 20px;
  }
}`;
}

// Generate JavaScript
function generateJs(): string {
  return `// Navigation toggle
document.querySelectorAll('.season-header').forEach(header => {
  header.addEventListener('click', () => {
    header.classList.toggle('open');
    const list = header.nextElementSibling;
    list.classList.toggle('open');
  });
});

// Episode selection
document.querySelectorAll('.episode-list li').forEach(item => {
  item.addEventListener('click', () => {
    const id = item.dataset.id;
    loadArticle(id);

    // Update active state
    document.querySelectorAll('.episode-list li').forEach(li => li.classList.remove('active'));
    item.classList.add('active');
  });
});

// Load article content
function loadArticle(id) {
  const article = articleMap.get(id);
  if (!article) return;

  const content = document.getElementById('content');

  // Process content to update image paths
  let htmlContent = article.content;

  // Update image sources if we have local copies
  if (article.images) {
    article.images.forEach(img => {
      if (img.localPath && img.downloaded) {
        // Replace wayback URL with local path
        htmlContent = htmlContent.replace(
          new RegExp(escapeRegex(img.originalUrl), 'g'),
          '../data/' + img.localPath
        );
      }
    });
  }

  content.innerHTML = \`
    <article class="article">
      <header class="article-header">
        <h2>\${article.title}</h2>
        <p class="article-meta">
          \${article.author ? \`By <strong>\${article.author.name}</strong>\` : ''}
          \${article.date ? \` • \${article.date}\` : ''}
          \${article.episode ? \` • Season \${article.episode.season}, Episode \${article.episode.episode}\` : ''}
        </p>
      </header>
      <div class="article-content">
        \${htmlContent}
      </div>
      <footer class="article-footer">
        <a href="\${article.waybackUrl}" target="_blank" rel="noopener">View original on Wayback Machine</a>
      </footer>
    </article>
  \`;

  // Scroll to top
  content.scrollTop = 0;
}

function escapeRegex(string) {
  return string.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&');
}

// Open first season by default
const firstSeason = document.querySelector('.season-header');
if (firstSeason) {
  firstSeason.click();
}`;
}

// Escape HTML
function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// Main build function
export async function build(options: BuildOptions = {}): Promise<void> {
  log('Starting presentation build...');

  // Ensure directories exist
  await ensureDirectories();

  // Load all articles
  const articles = await loadArticles();

  if (articles.length === 0) {
    log('No articles found. Run "parse" first.');
    return;
  }

  log(`Building presentation with ${articles.length} articles`);

  // Generate files
  const html = generateHtml(articles);
  const css = generateCss();
  const js = generateJs();

  // Write files
  await fs.writeFile(path.join(PRESENTATION_DIR, 'index.html'), html, 'utf-8');
  await fs.writeFile(path.join(PRESENTATION_DIR, 'style.css'), css, 'utf-8');
  await fs.writeFile(path.join(PRESENTATION_DIR, 'script.js'), js, 'utf-8');

  log('Presentation build complete!');
  console.log(`\nGenerated files in ${PRESENTATION_DIR}:`);
  console.log('  - index.html');
  console.log('  - style.css');
  console.log('  - script.js');
  console.log(`\nOpen ${path.join(PRESENTATION_DIR, 'index.html')} in a browser to view.`);
}
