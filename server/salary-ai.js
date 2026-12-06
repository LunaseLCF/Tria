/**
 * Salary AI Enrichment — persistent benchmark database with AI gap-fill.
 *
 * When GET /api/salary doesn't find a company in the static JSON, this module:
 * 1. Searches WebSearch for salary data
 * 2. Parses results to extract figures + sources
 * 3. Persists to SQLite salary_benchmarks table
 * 4. Also appends to salary_data.json for backward compatibility
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

// --------------------------------------------------------------------------
// Database helpers (uses the same SQLite as the rest of the app)
// --------------------------------------------------------------------------

let db = null;

function getDb() {
  if (!db) {
    const Database = require('better-sqlite3');
    const DATA_DIR = path.join(__dirname, '..', 'data');
    db = new Database(path.join(DATA_DIR, 'careercompass.sqlite'));
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    initSalaryTable();
  }
  return db;
}

function initSalaryTable() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS salary_benchmarks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company TEXT NOT NULL,
      city TEXT,
      country TEXT,
      category TEXT NOT NULL,
      value REAL,
      currency TEXT,
      source_url TEXT,
      source_label TEXT,
      samples INTEGER,
      confidence TEXT DEFAULT 'low',
      added_at TEXT NOT NULL,
      added_via TEXT DEFAULT 'ai_search'
    );
    CREATE INDEX IF NOT EXISTS idx_salary_company ON salary_benchmarks(company);
    CREATE INDEX IF NOT EXISTS idx_salary_category ON salary_benchmarks(category);
    CREATE INDEX IF NOT EXISTS idx_salary_country ON salary_benchmarks(country);
  `);
}

// --------------------------------------------------------------------------
// Insert a discovered benchmark entry
// --------------------------------------------------------------------------

function insertBenchmark(entry) {
  const db = getDb();
  db.prepare(`
    INSERT INTO salary_benchmarks (company, city, country, category, value, currency, source_url, source_label, samples, confidence, added_at, added_via)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    entry.company || '',
    entry.city || null,
    entry.country || null,
    entry.category || '',
    entry.value || null,
    entry.currency || null,
    entry.sourceUrl || null,
    entry.sourceLabel || null,
    entry.samples || null,
    entry.confidence || 'low',
    new Date().toISOString(),
    entry.addedVia || 'ai_search'
  );
}

// --------------------------------------------------------------------------
// Search salary data via WebSearch (requires WebSearch MCP tool)
// --------------------------------------------------------------------------

async function searchSalaryData(company, role, city) {
  const results = [];
  const query = buildSearchQuery(company, role, city);

  try {
    // Use the domain_search or WebSearch approach
    // For now, we'll make a simple web fetch to a salary API
    const data = await fetchSalaryFromWeb(query);
    if (data && Array.isArray(data)) {
      data.forEach(entry => {
        entry.company = company;
        entry.city = city || entry.city;
        entry.confidence = entry.source === 'web' ? 'low' : 'medium';
        entry.addedVia = 'ai_search';
        insertBenchmark(entry);
        results.push(entry);
      });
    }
  } catch (e) {
    console.error('[salary-ai] Search failed:', e.message);
  }

  return results;
}

// --------------------------------------------------------------------------
// Build search query from inputs
// --------------------------------------------------------------------------

function buildSearchQuery(company, role, city) {
  const parts = [company];
  if (role) parts.push(role);
  if (city) parts.push(city);
  return parts.join(' ');
}

// --------------------------------------------------------------------------
// Fetch salary data from web APIs (placeholder - integrate with real API)
// --------------------------------------------------------------------------

async function fetchSalaryFromWeb(query) {
  // This is a placeholder for actual web scraping/integration
  // In production, you would:
  // 1. Use WebSearch tool to find salary data
  // 2. Parse the results
  // 3. Extract structured data
  
  // For now, return empty array
  // TODO: Implement actual web search integration
  return [];
}

// --------------------------------------------------------------------------
// Update salary_data.json with new entries (backward compatibility)
// --------------------------------------------------------------------------

function appendToSalaryJson(newEntries) {
  if (!newEntries.length) return;

  const jsonPath = path.join(__dirname, '..', 'data', 'salary_data.json');
  let data = {};
  try {
    data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  } catch (e) {
    data = { companies: [], metadata: {} };
  }

  // Append new entries
  newEntries.forEach(entry => {
    // Find or create company entry
    let companyEntry = data.companies.find(c => c.company === entry.company);
    if (!companyEntry) {
      companyEntry = { company: entry.company, city: entry.city, categories: {} };
      data.companies.push(companyEntry);
    }
    companyEntry.categories[entry.category] = { index: entry.value, samples: entry.samples, source: entry.sourceLabel, sourceUrl: entry.sourceUrl };
  });

  fs.writeFileSync(jsonPath, JSON.stringify(data, null, 2), 'utf8');
}

// --------------------------------------------------------------------------
// Export
// --------------------------------------------------------------------------

module.exports = {
  getDb,
  insertBenchmark,
  searchSalaryData,
  buildSearchQuery,
  appendToSalaryJson,
};
