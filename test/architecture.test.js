import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const SRC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');

function listSourceFiles(dir) {
  const result = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) result.push(...listSourceFiles(full));
    else if (entry.name.endsWith('.js')) result.push(full);
  }
  return result;
}

function layerOf(filePath) {
  const relative = path.relative(SRC_DIR, filePath).split(path.sep).join('/');
  if (relative === 'main.js') return 'main';
  return relative.split('/')[0];
}

function extractImports(source) {
  const specifiers = [];
  const patterns = [
    /\bfrom\s+['"]([^'"]+)['"]/g,
    /\bimport\s+['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) specifiers.push(match[1]);
  }
  return specifiers;
}

// Dependency rule: outer layers may depend on inner ones, never the reverse; application depends on no runtime; domain allows only node:crypto
const ALLOWED_INTERNAL = {
  domain: new Set(['domain']),
  application: new Set(['domain', 'application']),
  adapters: new Set(['domain', 'application', 'adapters']),
  infrastructure: new Set(['domain', 'application', 'adapters', 'infrastructure']),
  main: new Set(['domain', 'application', 'adapters', 'infrastructure', 'main']),
};
// node:* built-ins: allowed in adapters / infrastructure / main; only node:crypto in domain
const ALLOWED_NODE_BUILTINS = {
  domain: new Set(['node:crypto']),
  application: new Set(),
  adapters: new Set(['*']),
  infrastructure: new Set(['*']),
  main: new Set(['*']),
};
// bun:* built-ins: bun:sqlite is allowed only in adapters (persistence adapters)
const ALLOWED_BUN_BUILTINS = {
  domain: new Set(),
  application: new Set(),
  adapters: new Set(['bun:sqlite']),
  infrastructure: new Set(),
  main: new Set(),
};
// Third-party dependencies are allowed only in infrastructure (Express is used only for HTTP transport and static site)
const ALLOWED_EXTERNAL = {
  infrastructure: new Set(['express', 'nodemailer']),
};

const files = listSourceFiles(SRC_DIR);

test('source layers are complete (domain / application / adapters / infrastructure / main)', () => {
  const layers = new Set(files.map(layerOf));
  for (const layer of ['domain', 'application', 'adapters', 'infrastructure', 'main']) {
    assert.ok(layers.has(layer), `missing layer: ${layer}`);
  }
});

test('dependency direction follows Clean Architecture: inner layers never depend on outer ones, third-party deps limited to infrastructure/express', () => {
  for (const file of files) {
    const layer = layerOf(file);
    const source = fs.readFileSync(file, 'utf8');
    for (const specifier of extractImports(source)) {
      const where = `${path.relative(SRC_DIR, file)} → ${specifier}`;
      if (specifier.startsWith('.')) {
        const target = path.resolve(path.dirname(file), specifier);
        assert.ok(
          target.startsWith(SRC_DIR + path.sep),
          `source must not reference files outside src: ${where}`,
        );
        const targetLayer = layerOf(target);
        assert.ok(
          ALLOWED_INTERNAL[layer].has(targetLayer),
          `dependency direction violation: ${where} (${layer} must not depend on ${targetLayer})`,
        );
      } else if (specifier.startsWith('node:')) {
        const allowed = ALLOWED_NODE_BUILTINS[layer];
        assert.ok(
          allowed.has('*') || allowed.has(specifier),
          `this layer must not use Node built-ins: ${where}`,
        );
      } else if (specifier.startsWith('bun:')) {
        const allowed = ALLOWED_BUN_BUILTINS[layer];
        assert.ok(
          allowed.has(specifier),
          `this layer must not use Bun built-ins: ${where}`,
        );
      } else {
        const allowed = ALLOWED_EXTERNAL[layer];
        const name = specifier.startsWith('express/') ? 'express' : specifier;
        assert.ok(allowed && allowed.has(name), `this layer must not use third-party dependencies: ${where}`);
      }
    }
  }
});

test('domain and application layers do not reference HTTP / SQLite or other infrastructure concepts', () => {
  for (const file of files) {
    const layer = layerOf(file);
    if (layer !== 'domain' && layer !== 'application') continue;
    const source = fs.readFileSync(file, 'utf8');
    for (const forbidden of ['node:http', 'node:sqlite', 'bun:sqlite', 'node:fs', 'node:path', 'express', 'If-Match']) {
      assert.ok(!source.includes(forbidden), `${path.relative(SRC_DIR, file)} must not contain ${forbidden}`);
    }
  }
});
