#!/usr/bin/env node

import { Command } from 'commander';
import { search } from './search.js';
import { download } from './download.js';
import { parse } from './parser.js';
import { downloadImages } from './imageDownloader.js';
import { build } from './builder.js';
import { loadStatus, getStatusSummary, log } from './utils.js';

const program = new Command();

program
  .name('wayback-lost')
  .description('CLI tool to download and process Lost TV series articles from tvblog.ro via Wayback Machine')
  .version('1.0.0');

// Search command
program
  .command('search')
  .description('Search Wayback Machine for all Lost articles and build index')
  .option('-l, --limit <number>', 'Maximum number of results to fetch', '10000')
  .action(async (options) => {
    await search({ limit: parseInt(options.limit, 10) });
  });

// Download command
program
  .command('download')
  .description('Download HTML pages from Wayback Machine')
  .option('-l, --limit <number>', 'Maximum number of pages to download')
  .option('-d, --delay <ms>', 'Delay between requests in ms', '1000')
  .option('-r, --retry-failed', 'Retry previously failed downloads')
  .action(async (options) => {
    await download({
      limit: options.limit ? parseInt(options.limit, 10) : undefined,
      delay: parseInt(options.delay, 10),
      retryFailed: options.retryFailed || false
    });
  });

// Parse command
program
  .command('parse')
  .description('Parse downloaded HTML pages and extract article content')
  .option('-f, --force', 'Re-parse already parsed pages')
  .action(async (options) => {
    await parse({ force: options.force || false });
  });

// Images command
program
  .command('images')
  .description('Download images from parsed articles')
  .option('-d, --delay <ms>', 'Delay between requests in ms', '1000')
  .action(async (options) => {
    await downloadImages({ delay: parseInt(options.delay, 10) });
  });

// Build command
program
  .command('build')
  .description('Build the presentation page')
  .action(async () => {
    await build();
  });

// Status command
program
  .command('status')
  .description('Show current status of the download/parse process')
  .action(async () => {
    const status = await loadStatus();

    if (status.pages.length === 0) {
      console.log('No status data. Run "search" first.');
      return;
    }

    const summary = getStatusSummary(status);

    console.log('Current Status:');
    console.log(`  Last search: ${status.lastSearchDate || 'Never'}`);
    console.log('');
    console.log(`  Total pages: ${summary.total}`);
    console.log(`  Pending:     ${summary.pending}`);
    console.log(`  Downloaded:  ${summary.downloaded}`);
    console.log(`  Parsed:      ${summary.parsed}`);
    console.log(`  Failed:      ${summary.failed}`);
    console.log(`  Not found:   ${summary.not_found}`);
  });

// All command - run the full pipeline
program
  .command('all')
  .description('Run the full pipeline: search, download, parse, images, build')
  .option('-d, --delay <ms>', 'Delay between requests in ms', '1000')
  .action(async (options) => {
    const delayMs = parseInt(options.delay, 10);

    log('Starting full pipeline...');
    console.log('');

    console.log('=== Step 1: Search ===');
    await search();
    console.log('');

    console.log('=== Step 2: Download ===');
    await download({ delay: delayMs });
    console.log('');

    console.log('=== Step 3: Parse ===');
    await parse();
    console.log('');

    console.log('=== Step 4: Download Images ===');
    await downloadImages({ delay: delayMs });
    console.log('');

    console.log('=== Step 5: Build Presentation ===');
    await build();
    console.log('');

    log('Full pipeline complete!');
  });

program.parse();
