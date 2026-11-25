#!/usr/bin/env node
/**
 * Behaviour baseline + benchmark for the deterministic skill-dictionary hot
 * paths (resume dictionary/intelligence/profile, job intelligence).
 *
 *   record  --out <dir>     snapshot catalog + corpus + original outputs + timings
 *   compare --data <dir>    replay snapshot inputs, deep-compare against originals
 *   bench   --data <dir> [--rounds 5] [--warmup 5]
 *
 * Only `record` touches the database (REPEATABLE READ READ ONLY transaction,
 * always rolled back). Nothing is written outside <dir>. Source TypeScript is
 * transpiled in memory; no Nest application, model, queue or provider is used.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API = path.join(ROOT, 'apps/api');
const AI = path.join(ROOT, 'apps/ai');
const REFERENCE_DATE = '2026-11-18';
const JD_SAMPLES = 120;
const PROFILE_SAMPLES = 24;
const apiRequire = createRequire(path.join(API, 'package.json'));

function fail(message) {
  console.error(`profile-skill-hotpaths: ${message}`);
  process.exit(1);
}

function args(argv) {
  const [mode, ...rest] = argv;
  const options = {};
  for (let i = 0; i < rest.length; i += 2) {
    if (!rest[i]?.startsWith('--') || rest[i + 1] === undefined)
      fail(`bad arguments near ${rest[i] ?? ''}`);
    options[rest[i].slice(2)] = rest[i + 1];
  }
  return { mode, options };
}

const sha = (data) => createHash('sha256').update(data).digest('hex');
const evenly = (items, count) =>
  Array.from(
    { length: Math.min(count, items.length) },
    (_, i) => items[Math.floor((i * items.length) / Math.min(count, items.length))],
  );

// ---------------------------------------------------------------- TS loader

function installTypeScriptLoader() {
  const ts = apiRequire('typescript');
  const options = {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
    experimentalDecorators: true,
    emitDecoratorMetadata: false,
    useDefineForClassFields: false,
    esModuleInterop: true,
  };
  const candidates = (base) => [base, `${base}.ts`, path.join(base, 'index.ts')];
  registerHooks({
    resolve(specifier, context, next) {
      if (
        (specifier.startsWith('.') || specifier.startsWith('/')) &&
        context.parentURL?.startsWith('file:')
      ) {
        const base = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
        for (const candidate of candidates(base))
          if (existsSync(candidate) && statSync(candidate).isFile())
            return {
              url: pathToFileURL(candidate).href,
              format: candidate.endsWith('.ts') ? 'module' : undefined,
              shortCircuit: true,
            };
      }
      return next(specifier, context);
    },
    load(url, context, next) {
      if (url.startsWith('file:') && url.endsWith('.ts')) {
        const source = readFileSync(fileURLToPath(url), 'utf8');
        const { outputText } = ts.transpileModule(source, {
          compilerOptions: options,
          fileName: fileURLToPath(url),
        });
        return { format: 'module', source: outputText, shortCircuit: true };
      }
      return next(url, context);
    },
  });
}

async function loadSources() {
  installTypeScriptLoader();
  const at = (rel) => pathToFileURL(path.join(API, 'src', rel)).href;
  const matcher = await import(at('modules/skills/skill-dictionary-matcher.ts'));
  const job = await import(at('modules/jobs/extraction/job-intelligence.ts'));
  const rule = await import(at('modules/resume-parsing/extraction/resume-rule-intelligence.ts'));
  const grounding = await import(at('modules/resume-parsing/extraction/resume-grounding.ts'));
  const builder = await import(at('modules/resume-parsing/extraction/resume-profile-builder.ts'));
  const pdf = await import(at('infrastructure/ai/pdf-text-merge.util.ts'));
  return { matcher, job, rule, grounding, builder, pdf };
}

// ---------------------------------------------------------------- statistics

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const q = (p) => sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
  return {
    samples: sorted.length,
    medianMs: q(0.5),
    p95Ms: q(0.95),
    meanMs: sorted.reduce((a, b) => a + b, 0) / sorted.length,
  };
}

// ----------------------------------------------------------------- workloads

function buildWorkloads(src, data) {
  const { skills, aliases } = data.catalog;
  const normalizedCvs = data.cvs;
  return {
    dictionaryCv: {
      items: normalizedCvs.map((cv) => cv.file),
      run: (index) =>
        src.matcher.extractSkillDictionaryMatches(
          normalizedCvs[index].normalizedText,
          skills,
          aliases,
        ),
    },
    dictionaryCvRaw: {
      items: normalizedCvs.map((cv) => cv.file),
      run: (index) =>
        src.matcher.extractSkillDictionaryMatches(normalizedCvs[index].rawText, skills, aliases),
    },
    resumeIntelligence: {
      items: normalizedCvs.map((cv) => cv.file),
      run: (index) =>
        src.rule.extractResumeIntelligence(
          normalizedCvs[index].normalizedText,
          REFERENCE_DATE,
          skills,
          aliases,
        ),
    },
    jobIntelligence: {
      items: data.jds.map((jd) => jd.id),
      run: (index) => src.job.extractJobIntelligence(data.jds[index].input, skills, aliases),
    },
    offlineProfile: {
      items: data.profileCvs.map((cv) => cv.file),
      run: async (index) => {
        const cv = data.profileCvs[index];
        const request = {
          text: cv.normalizedText,
          referenceDate: REFERENCE_DATE,
          skills,
          aliases,
          pages: cv.pages,
          links: cv.links,
        };
        const source = src.grounding.createGroundingSource(
          cv.normalizedText,
          REFERENCE_DATE,
          skills,
        );
        const intelligence = src.rule.extractResumeIntelligence(
          cv.normalizedText,
          REFERENCE_DATE,
          skills,
          aliases,
        );
        const base = src.grounding.buildResponseFromRuleBased(
          intelligence,
          [...intelligence.warnings],
          source,
        );
        return src.builder.buildProfile({
          request,
          text: cv.normalizedText,
          offsets: source.offsets,
          build: base,
          extractSection: null,
          warnNotReady: false,
        });
      },
    },
  };
}

const RECORDED = [
  ['dictionaryCv', 'dictionary-normalized'],
  ['dictionaryCvRaw', 'dictionary-raw'],
  ['resumeIntelligence', 'resume-intelligence'],
  ['jobIntelligence', 'job-intelligence'],
  ['offlineProfile', 'offline-profile'],
];

async function runAll(workloads) {
  const results = [];
  for (const [name, kind] of RECORDED) {
    const w = workloads[name];
    for (let i = 0; i < w.items.length; i++)
      results.push({
        id: `${kind}:${w.items[i]}`,
        kind,
        output: toJson(await w.run(i)),
      });
  }
  return results;
}

// Outputs are compared in their JSON form (undefined fields and absent fields
// are the same value on the wire; lone surrogates survive the round trip).
const toJson = (value) => JSON.parse(JSON.stringify(value ?? null));

async function benchmark(workloads, rounds, warmup) {
  const out = {};
  for (const name of Object.keys(workloads)) {
    const w = workloads[name];
    const count = w.items.length;
    const warm = Math.min(warmup, count);
    for (let i = 0; i < warm; i++) await w.run(i);
    const perItem = [];
    const batches = [];
    for (let round = 0; round < rounds; round++) {
      const begin = performance.now();
      for (let i = 0; i < count; i++) {
        const t = performance.now();
        await w.run(i);
        perItem.push(performance.now() - t);
      }
      batches.push(performance.now() - begin);
    }
    out[name] = {
      items: count,
      rounds,
      warmup: warm,
      perItem: stats(perItem),
      batchMedianMs: stats(batches).medianMs,
      itemsPerSecond: count / (stats(batches).medianMs / 1000),
    };
  }
  return out;
}

// -------------------------------------------------------------------- record

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else if (entry.name.toLowerCase().endsWith('.pdf')) files.push(full);
  }
  return files;
}

function extractPdfs(files) {
  const python =
    process.platform === 'win32'
      ? path.join(AI, '.venv/Scripts/python.exe')
      : path.join(AI, '.venv/bin/python');
  if (!existsSync(python)) fail(`AI interpreter not found: ${python}`);
  const script = `
import json, sys
sys.path.insert(0, ".")
import pymupdf
from app.pdf.native_text import extract_native_pdf_text
out = []
for file in json.loads(sys.stdin.read()):
    with pymupdf.open(file) as doc:
        r = extract_native_pdf_text(doc)
    out.append({"file": file, "pageCount": r.page_count, "warnings": r.warnings,
                "pages": [{"page": p.page, "text": p.text} for p in r.pages],
                "links": r.links, "hasImages": r.has_images})
sys.stdout.buffer.write(json.dumps(out, ensure_ascii=True).encode("ascii"))
`;
  const run = spawnSync(python, ['-B', '-c', script], {
    cwd: AI,
    input: JSON.stringify(files),
    maxBuffer: 1 << 30,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
  });
  if (run.status !== 0) fail(`PDF extraction failed: ${run.stderr?.toString().slice(-800)}`);
  return JSON.parse(run.stdout.toString('ascii'));
}

async function readCatalog() {
  const { Client } = apiRequire('pg');
  const url = process.env.DATABASE_URL;
  if (!url) fail('DATABASE_URL is not set (run via scripts/run-scoped-env.mjs database)');
  const client = new Client({
    connectionString: url,
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
    options: '-c default_transaction_read_only=on',
  });
  try {
    await client.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const dictionary = await client.query(
      `SELECT public_id, name, normalized_name FROM skills
        WHERE is_active = true ORDER BY normalized_name ASC`,
    );
    const aliasRows = await client.query(
      `SELECT a.alias, s.public_id FROM skill_aliases a
         JOIN skills s ON s.id = a.skill_id
        WHERE s.is_active = true AND s.canonical_skill_id IS NULL
        ORDER BY a.normalized_alias ASC`,
    );
    const variantRows = await client.query(
      `SELECT v.name, c.public_id FROM skills v
         JOIN skills c ON c.id = v.canonical_skill_id
        WHERE c.is_active = true ORDER BY v.normalized_name ASC`,
    );
    return {
      skills: dictionary.rows.map((r) => ({
        id: r.public_id,
        name: r.name,
        normalizedName: r.normalized_name,
      })),
      aliases: [
        ...aliasRows.rows.map((r) => ({ skillId: r.public_id, alias: r.alias })),
        ...variantRows.rows.map((r) => ({ skillId: r.public_id, alias: r.name })),
      ].sort((a, b) => a.skillId.localeCompare(b.skillId) || a.alias.localeCompare(b.alias)),
    };
  } catch (error) {
    fail(`catalog read failed: ${error.code ?? error.name}`);
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    await client.end().catch(() => undefined);
  }
}

function jsonLines(rows) {
  return rows.map((row) => JSON.stringify(row)).join('\n') + '\n';
}

async function record(options) {
  const out = options.out ?? fail('record needs --out <directory>');
  const rounds = Number(options.rounds ?? 5);
  const warmup = Number(options.warmup ?? 5);
  const target = path.resolve(out);
  if (existsSync(path.join(target, 'metadata.json')))
    fail(`baseline already exists in ${target}; refusing to overwrite`);

  const src = await loadSources();
  const catalog = await readCatalog();

  const pdfFiles = walk(path.join(ROOT, 'data/seed/cv')).sort();
  if (!pdfFiles.length) fail('no seed PDFs found');
  const extracted = extractPdfs(pdfFiles);
  const cvs = extracted.map((raw) => {
    const built = src.pdf.buildNativePdfText({
      pageCount: raw.pageCount,
      warnings: raw.warnings,
      pages: raw.pages,
      links: raw.links,
      hasImages: raw.hasImages,
    });
    if (!built.text) fail(`empty text layer: ${raw.file}`);
    return {
      file: path.relative(ROOT, raw.file).replaceAll('\\', '/'),
      rawText: raw.pages.map((p) => p.text).join('\n\n'),
      normalizedText: built.text,
      pages: built.pages,
      links: built.links,
    };
  });

  const jobsFile = path.join(ROOT, 'data/seed/market/jobs.json');
  const jobsBytes = readFileSync(jobsFile);
  const jobs = JSON.parse(jobsBytes.toString('utf8'));
  const jds = evenly(jobs, JD_SAMPLES).map((job, i) => ({
    id: `${String(i).padStart(3, '0')}:${job.externalJobId}`,
    input: {
      title: job.title ?? '',
      summary: job.summary ?? '',
      description: job.description ?? '',
      requirements: job.requirements ?? '',
      responsibilities: job.responsibilities ?? '',
    },
  }));
  const profileCvs = evenly(cvs, PROFILE_SAMPLES);
  const data = { catalog, cvs, jds, profileCvs };

  const workloads = buildWorkloads(src, data);
  const results = await runAll(workloads);
  const timings = await benchmark(workloads, rounds, warmup);

  mkdirSync(target, { recursive: true });
  const inputsText = JSON.stringify(data);
  writeFileSync(path.join(target, 'inputs.json'), inputsText);
  writeFileSync(path.join(target, 'original-results.jsonl'), jsonLines(results));
  writeFileSync(path.join(target, 'baseline-timings.json'), JSON.stringify(timings, null, 2));
  const sourceHash = (rel) => sha(readFileSync(path.join(API, 'src', rel)));
  writeFileSync(
    path.join(target, 'metadata.json'),
    JSON.stringify(
      {
        referenceDate: REFERENCE_DATE,
        node: process.version,
        platform: `${os.platform()} ${os.release()} ${os.arch()}`,
        cpu: os.cpus()[0]?.model,
        logicalCpus: os.cpus().length,
        records: results.length,
        corpus: cvs.map((cv) => cv.file),
        catalog: {
          skills: catalog.skills.length,
          aliases: catalog.aliases.length,
          sha256: sha(JSON.stringify(catalog)),
        },
        inputsSha256: sha(inputsText),
        jobsJsonSha256: sha(jobsBytes),
        sourceSha256: {
          matcher: sourceHash('modules/skills/skill-dictionary-matcher.ts'),
          jobIntelligence: sourceHash('modules/jobs/extraction/job-intelligence.ts'),
        },
        rounds,
        warmup,
      },
      null,
      2,
    ),
  );
  console.log(`recorded ${results.length} records to ${target}`);
  printTimings(timings);
}

// ------------------------------------------------------------ compare / bench

function loadSnapshot(options) {
  const dir = path.resolve(options.data ?? fail('--data <directory> required'));
  if (!existsSync(path.join(dir, 'metadata.json'))) fail(`no baseline in ${dir}`);
  const data = JSON.parse(readFileSync(path.join(dir, 'inputs.json'), 'utf8'));
  return { dir, data };
}

function firstDifference(a, b, at = '$') {
  if (Object.is(a, b)) return null;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object')
    return `${at}: ${JSON.stringify(a)?.slice(0, 80)} !== ${JSON.stringify(b)?.slice(0, 80)}`;
  if (Array.isArray(a) !== Array.isArray(b)) return `${at}: array/object mismatch`;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return `${at}: length ${a.length} !== ${b.length}`;
    for (let i = 0; i < a.length; i++) {
      const d = firstDifference(a[i], b[i], `${at}[${i}]`);
      if (d) return d;
    }
    return null;
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.join('\u0000') !== keysB.join('\u0000'))
    return `${at}: keys [${keysA}] !== [${keysB}]`.slice(0, 200);
  for (const key of keysA) {
    const d = firstDifference(a[key], b[key], `${at}.${key}`);
    if (d) return d;
  }
  return null;
}

async function compare(options) {
  const { dir, data } = loadSnapshot(options);
  const src = await loadSources();
  const originals = readFileSync(path.join(dir, 'original-results.jsonl'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const replay = await runAll(buildWorkloads(src, data));
  let mismatches = 0;
  if (replay.length !== originals.length) {
    console.error(`record count ${replay.length} !== ${originals.length}`);
    mismatches++;
  }
  for (let i = 0; i < Math.min(replay.length, originals.length); i++) {
    const diff =
      replay[i].id !== originals[i].id
        ? `id ${replay[i].id} !== ${originals[i].id}`
        : firstDifference(originals[i].output, replay[i].output);
    if (diff) {
      mismatches++;
      if (mismatches <= 20) console.error(`MISMATCH ${originals[i].id} ${diff}`);
    }
  }
  console.log(`compared ${originals.length} records, ${mismatches} mismatches`);
  if (mismatches) process.exit(2);
}

function printTimings(timings) {
  for (const [name, t] of Object.entries(timings))
    console.log(
      `${name.padEnd(20)} n=${t.perItem.samples} median=${t.perItem.medianMs.toFixed(3)}ms p95=${t.perItem.p95Ms.toFixed(3)}ms batch=${t.batchMedianMs.toFixed(1)}ms ${t.itemsPerSecond.toFixed(1)}/s`,
    );
}

async function bench(options) {
  const { dir, data } = loadSnapshot(options);
  const rounds = Number(options.rounds ?? 5);
  const warmup = Number(options.warmup ?? 5);
  const setupStart = performance.now();
  const src = await loadSources();
  const workloads = buildWorkloads(src, data);
  console.log(`setup ${(performance.now() - setupStart).toFixed(0)}ms node ${process.version}`);
  const timings = await benchmark(workloads, rounds, warmup);
  console.log('current:');
  printTimings(timings);
  const basePath = path.join(dir, 'baseline-timings.json');
  if (existsSync(basePath)) {
    const base = JSON.parse(readFileSync(basePath, 'utf8'));
    console.log('speedup vs baseline (median / p95 ratio, >1 is faster):');
    for (const name of Object.keys(timings))
      if (base[name])
        console.log(
          `${name.padEnd(20)} median x${(base[name].perItem.medianMs / timings[name].perItem.medianMs).toFixed(2)} p95 x${(base[name].perItem.p95Ms / timings[name].perItem.p95Ms).toFixed(2)}`,
        );
  }
}

const { mode, options } = args(process.argv.slice(2));
if (mode === 'record') await record(options);
else if (mode === 'compare') await compare(options);
else if (mode === 'bench') await bench(options);
else fail('usage: record --out <dir> | compare --data <dir> | bench --data <dir>');
