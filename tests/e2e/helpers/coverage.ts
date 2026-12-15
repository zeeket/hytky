import { type Page } from '@playwright/test';
import { writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';
import { createHash } from 'crypto';

const COVERAGE_DIR = join(process.cwd(), '.nyc_output');
const SOURCES_DIR = join(COVERAGE_DIR, 'sources');

/**
 * Coverage helper for Playwright tests
 *
 * Collects V8 coverage from Chromium browser during test execution.
 * Coverage is collected from bundled JavaScript files served by Next.js.
 *
 * Note: This collects browser-side execution coverage. For server-side
 * coverage, you would need a separate Node.js instrumentation approach.
 */
type JSCoverageEntries = Awaited<
  ReturnType<Page['coverage']['stopJSCoverage']>
>;

export class CoverageHelper {
  private coverageStarted = false;

  /**
   * Start collecting JS coverage (Chromium only)
   *
   * Playwright's coverage API is only available in Chromium.
   * Firefox and WebKit tests will skip coverage collection.
   */
  async startCoverage(page: Page, browserName: string): Promise<void> {
    if (browserName !== 'chromium') {
      return;
    }

    try {
      await page.coverage.startJSCoverage({
        resetOnNavigation: false, // Keep coverage across page navigations
      });
      this.coverageStarted = true;
    } catch (error) {
      console.warn('[Coverage] Failed to start coverage:', error);
    }
  }

  /**
   * Stop collecting coverage and save to disk
   *
   * Coverage is saved in V8 format to .nyc_output/ directory.
   * Source files are saved locally so c8 can access them.
   * Use c8 to generate reports from the saved coverage data.
   */
  async stopCoverage(
    page: Page,
    browserName: string,
    testName: string
  ): Promise<void> {
    if (browserName !== 'chromium' || !this.coverageStarted) {
      return;
    }

    try {
      const coverage = await page.coverage.stopJSCoverage();

      // Extract hostname from base URL for filtering
      const baseURL =
        process.env.PLAYWRIGHT_BASE_URL || 'https://local.hytky.org';
      const baseHostname = new URL(baseURL).hostname;

      // Filter to keep only application code (exclude external resources)
      const filteredCoverage = coverage.filter((entry) => {
        const url = entry.url;
        return (
          (url.includes(baseHostname) ||
            url.includes('localhost') ||
            url.includes('127.0.0.1')) &&
          !url.includes('chrome-extension://')
        );
      });

      if (filteredCoverage.length > 0) {
        await this.saveCoverage(page, filteredCoverage, testName);
      }

      this.coverageStarted = false;
    } catch (error) {
      console.warn('[Coverage] Failed to stop coverage:', error);
    }
  }

  /**
   * Save the source captured by Chromium, fetching it only when missing.
   * Returns the local file path
   */
  private async saveSource(
    page: Page,
    { url, source }: JSCoverageEntries[number]
  ): Promise<string> {
    try {
      // Extract meaningful path from URL (e.g., "/_next/static/chunks/pages/index.js")
      const urlObj = new URL(url);
      const pathname = urlObj.pathname;

      // Create a safe filename by replacing slashes with underscores
      // Remove leading slash and replace remaining slashes
      const safeName = pathname.substring(1).replace(/\//g, '_');

      // Add hash suffix to ensure uniqueness (use short hash)
      const hash = createHash('md5').update(url).digest('hex').substring(0, 8);
      const filename = `${safeName}_${hash}.js`;
      const localPath = join(SOURCES_DIR, filename);

      mkdirSync(SOURCES_DIR, { recursive: true });
      let content = source;
      if (content === undefined) {
        const response = await page.context().request.get(url, {
          ignoreHTTPSErrors: true,
        });
        content = await response.text();
      }

      // Parallel workers may collect the same script. Only the first creates it.
      try {
        writeFileSync(localPath, content, { flag: 'wx' });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }

      return localPath;
    } catch (error) {
      console.warn(`[Coverage] Failed to download source: ${url}`, error);
      // Fallback: create a sanitized path for URLs that can't be downloaded
      // Replace characters that are invalid in file paths (especially colons for Windows/NTFS)
      const sanitized = url
        .replace(/[:"<>|*?\r\n]/g, '_')
        .replace(/^https?_+\/\//, '')
        .replace(/\/+/g, '_');
      return join(SOURCES_DIR, `${sanitized}.js`);
    }
  }

  /**
   * Save coverage to .nyc_output directory in V8 format
   * Saves source files and transforms URLs to local paths for c8
   */
  private async saveCoverage(
    page: Page,
    coverage: JSCoverageEntries,
    testName: string
  ): Promise<void> {
    mkdirSync(COVERAGE_DIR, { recursive: true });

    // Download all source files and transform URLs
    const transformedCoverage = await Promise.all(
      coverage.map(async (entry) => {
        let localPath = await this.saveSource(page, entry);
        // Ensure path is filesystem-safe (remove any remaining invalid characters)
        // This handles cases where URLs slip through with colons or other invalid chars
        localPath = localPath.replace(/[:"<>|*?\r\n]/g, '_');
        return {
          scriptId: '0',
          url: localPath,
          functions: entry.functions || [],
        };
      })
    );

    const sanitizedTestName = testName
      .replace(/[^a-z0-9]/gi, '_')
      .toLowerCase();
    const timestamp = Date.now();
    const filename = `coverage_${sanitizedTestName}_${timestamp}.json`;
    const filepath = join(COVERAGE_DIR, filename);

    // V8 coverage format for c8
    const v8Coverage = {
      result: transformedCoverage,
    };

    writeFileSync(filepath, JSON.stringify(v8Coverage, null, 2));
  }
}
