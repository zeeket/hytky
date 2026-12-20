import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

import { ESLint } from 'eslint';

import {
  dependencyDirectories,
  generatedDirectories,
  generatedFiles,
} from './lint-ignores.mjs';

/**
 * ESLint omits ignored files from directory results.
 * @param {string} cwd
 * @param {Set<string>} checked
 */
const findIgnored = (cwd, checked) => {
  const generated = new Map();
  /** @type {string[]} */
  const source = [];
  /**
   * @param {string} directory
   * @param {string} [outputDirectory]
   */
  const visit = (directory, outputDirectory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      const name = relative(cwd, path);
      if (entry.isDirectory()) {
        if (entry.name === '.git' || dependencyDirectories.includes(entry.name))
          continue;
        const output = generatedDirectories.find(
          (dir) => name === dir || name.endsWith('/' + dir)
        );
        visit(path, outputDirectory ?? output);
      } else if (
        entry.isFile() &&
        /\.(?:[cm]?[jt]s|[jt]sx)$/.test(entry.name) &&
        !checked.has(path)
      ) {
        const rule =
          outputDirectory ?? (generatedFiles.includes(name) ? name : undefined);
        if (rule) generated.set(rule, (generated.get(rule) ?? 0) + 1);
        else source.push(name);
      }
    }
  };
  visit(cwd);
  return { generated, source };
};

/**
 * @param {ESLint.LintResult[]} results
 * @param {{ cwd: string }} context
 */
const format = async (results, { cwd }) => {
  const stylish = await new ESLint().loadFormatter('stylish');
  const diagnostics = await stylish.format(results);
  const checked = new Set(results.map(({ filePath }) => filePath));
  const groups = Object.groupBy(results, ({ filePath }) => {
    const path = relative(cwd, filePath);
    return path.includes('/') ? path.split('/')[0] + '/' : 'root';
  });
  const breakdown = Object.entries(groups)
    .map(([directory, files = []]) => `${directory} ${files.length}`)
    .join(', ');
  const { generated, source } = findIgnored(cwd, checked);
  const total = [...generated.values()].reduce((sum, count) => sum + count, 0);
  return [
    `Checked ${checked.size} files (${breakdown})`,
    `Ignored ${total} generated JS/TS files`,
    ...[...generated].map(([rule, count]) => `  ${rule}: ${count}`),
    `Ignored ${source.length} source JS/TS files`,
    ...source.map((name) => `  ${name}`),
    diagnostics || 'No errors or warnings.',
  ].join('\n');
};

export default format;
