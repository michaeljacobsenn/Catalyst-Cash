#!/usr/bin/env node

const fs = require("fs");
const path = require("path");

const IGNORED_DIRS = new Set([
  ".git",
  ".wrangler",
  "DerivedData",
  "build",
  "coverage",
  "dist",
  "node_modules",
  "Pods",
]);

// Finder appends a space plus a copy number (for example, "report 2.pdf").
// Requiring the space keeps legitimate numeric routes such as site/404.html.
const DUPLICATE_COPY_PATTERN = / \d+(?=\.[^.]+$|$)/;

function shouldIgnoreDir(dirPath) {
  const name = path.basename(dirPath);
  return IGNORED_DIRS.has(name);
}

function walk(dir, matches = []) {
  if (!fs.existsSync(dir) || shouldIgnoreDir(dir)) return matches;

  for (const name of fs.readdirSync(dir)) {
    const fullPath = path.join(dir, name);
    const stat = fs.statSync(fullPath);
    if (stat.isDirectory()) {
      walk(fullPath, matches);
      continue;
    }
    if (DUPLICATE_COPY_PATTERN.test(path.basename(fullPath))) {
      matches.push(path.relative(process.cwd(), fullPath));
    }
  }

  return matches;
}

const matches = walk(process.cwd()).sort();

if (matches.length > 0) {
  console.error("Duplicate copy-style files found:");
  for (const match of matches) console.error(`- ${match}`);
  process.exit(1);
}

console.log("No duplicate copy-style files found.");
