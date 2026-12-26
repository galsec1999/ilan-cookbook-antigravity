#!/usr/bin/env node
/**
 * Ilan's Cookbook — Public Edition Recipe Integrator (Item 20)
 * Safely validates and merges an exported approved recipe JSON (from the app's
 * "ייצוא מתכון מאושר למהדורה הציבורית" button) into data/public-additions.json
 * without editing HTML manually and without storing any secrets in browser code.
 *
 * Usage:
 *   node scripts/add-public-recipe.mjs path/to/exported-recipe.json
 */
import fs from 'node:fs';
import path from 'node:path';

const fileArg = process.argv[2];
if (!fileArg) {
  console.error('שימוש: node scripts/add-public-recipe.mjs <path-to-exported-recipe.json>');
  process.exit(1);
}

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const additionsPath = path.join(repoRoot, 'data', 'public-additions.json');
const basePath = path.join(repoRoot, 'data', 'recipes.json');

const incoming = JSON.parse(fs.readFileSync(fileArg, 'utf8'));
const items = Array.isArray(incoming) ? incoming : [incoming];

const existingAdditions = fs.existsSync(additionsPath)
  ? JSON.parse(fs.readFileSync(additionsPath, 'utf8'))
  : [];
const baseIds = new Set(JSON.parse(fs.readFileSync(basePath, 'utf8')).map((r) => r.id));

let added = 0;
let updated = 0;

for (const raw of items) {
  if (!raw || typeof raw.title !== 'string' || !raw.title.trim()) {
    throw new Error('מתכון לא תקין: חסר שם מתכון (title)');
  }
  if (!Array.isArray(raw.ingredients) || raw.ingredients.length === 0) {
    throw new Error(`מתכון "${raw.title}" חסר רשימת מצרכים.`);
  }
  if (!Array.isArray(raw.steps) || raw.steps.length === 0) {
    throw new Error(`מתכון "${raw.title}" חסר שלבי הכנה.`);
  }

  // Strip any accidental personal fields before public merge
  const clean = { ...raw };
  delete clean.personalNotes;
  delete clean.personalRating;
  delete clean.isLocal;
  clean.isPublicAddition = true;
  if (!clean.id || baseIds.has(clean.id)) {
    const slug = Date.now().toString(36);
    clean.id = `pub-${slug}-${added + 1}`;
  }

  const idx = existingAdditions.findIndex((r) => r.id === clean.id);
  if (idx >= 0) {
    existingAdditions[idx] = clean;
    updated += 1;
  } else {
    existingAdditions.push(clean);
    added += 1;
  }
}

fs.writeFileSync(additionsPath, JSON.stringify(existingAdditions, null, 2), 'utf8');
console.log(`הושלם בהצלחה! נוספו ${added}, עודכנו ${updated}. סה״כ תוספות ציבוריות: ${existingAdditions.length}`);
console.log('השלב הבא: git add data/public-additions.json && git commit -m "הוספת מתכון ציבורי" && git push');
