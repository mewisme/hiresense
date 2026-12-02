#!/usr/bin/env node
// Side-by-side benchmark and parity check of the Python (apps/ai) and Rust (apps/ai-rust)
// services over their shared /v2 contract. Both must already be running with the same
// models enabled; the services are exercised over HTTP, so numbers include everything a
// client of the service sees.
//
//   node scripts/benchmark.mjs <embeddings|llm|pdf|ocr|all> \
//     --python http://127.0.0.1:8010 --rust http://127.0.0.1:8001 [--key <AI_SERVICE_API_KEY>] [--runs 20]
//
// The key defaults to AI_SERVICE_API_KEY. Prints one JSON document with latency
// percentiles, throughput and (where outputs are comparable) parity metrics.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const suite = args[0] && !args[0].startsWith('--') ? args[0] : 'all';
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const only = option('only', '');
const allTargets = {
  python: option('python', 'http://127.0.0.1:8010'),
  rust: option('rust', 'http://127.0.0.1:8001'),
};
// `--only python|rust` measures one side (models that do not fit in GPU memory together).
const targets = Object.fromEntries(
  Object.entries(allTargets).filter(([side]) => !only || side === only),
);
const both = Object.keys(targets).length === 2;
const key = option('key', process.env.AI_SERVICE_API_KEY ?? '');
const runs = Number(option('runs', '20'));
const headers = key ? { authorization: `Bearer ${key}` } : {};

const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
};
const summarize = (samples) => ({
  n: samples.length,
  p50_ms: +percentile(samples, 50).toFixed(1),
  p95_ms: +percentile(samples, 95).toFixed(1),
  mean_ms: +(samples.reduce((a, b) => a + b, 0) / samples.length).toFixed(1),
});

async function call(base, path, init = {}) {
  const started = performance.now();
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: { ...headers, ...(init.headers ?? {}) },
  });
  const body = await response.arrayBuffer();
  const elapsed = performance.now() - started;
  let json;
  try {
    json = JSON.parse(Buffer.from(body).toString('utf8'));
  } catch {
    json = undefined;
  }
  return { status: response.status, ms: elapsed, json, bytes: Buffer.from(body) };
}

const post = (base, path, body) =>
  call(base, path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

async function timed(name, work, count) {
  const out = {};
  for (const [side, base] of Object.entries(targets)) {
    const samples = [];
    let last;
    await work(base).catch(() => undefined); // warm-up, not measured
    for (let i = 0; i < count; i += 1) {
      last = await work(base);
      if (last.status !== 200)
        throw new Error(
          `${name} on ${side}: HTTP ${last.status} ${JSON.stringify(last.json)?.slice(0, 200)}`,
        );
      samples.push(last.ms);
    }
    out[side] = {
      ...summarize(samples),
      total_s: +(samples.reduce((a, b) => a + b, 0) / 1000).toFixed(2),
    };
    out[`${side}_last`] = last;
  }
  if (both) out.speedup_p50 = +(out.python.p50_ms / out.rust.p50_ms).toFixed(2);
  return out;
}

const strip = (result) => {
  const { python_last, rust_last, ...rest } = result;
  return rest;
};

const cosine = (a, b) => {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / Math.sqrt(na * nb);
};

// ---- embeddings ---------------------------------------------------------------------

const corpus = [
  'Kỹ sư phần mềm NodeJS với 3 năm kinh nghiệm xây dựng REST API bằng NestJS, PostgreSQL và Redis.',
  'Senior backend engineer with strong experience in distributed systems, Kubernetes and observability.',
  'Tuyển dụng Frontend Developer thành thạo React, TypeScript, Next.js, có kinh nghiệm tối ưu hiệu năng.',
  'Data analyst: SQL, Python, dashboards, A/B testing and stakeholder communication.',
  'Nhân viên kinh doanh bất động sản, kỹ năng đàm phán, chăm sóc khách hàng, làm việc tại Hà Nội.',
  'DevOps engineer responsible for CI/CD pipelines, Terraform, AWS cost optimisation and incident response.',
];
const paragraph = (index) =>
  Array.from({ length: 6 }, (_, i) => corpus[(index + i) % corpus.length]).join(' ');

async function embeddings() {
  const result = {};
  const single = await timed(
    'embedding single',
    (b) => post(b, '/v2/embeddings', { texts: [corpus[0]], task: 'retrieval_query' }),
    runs,
  );
  result.single_short_text = strip(single);

  const batch = Array.from({ length: 16 }, (_, i) => paragraph(i));
  const batched = await timed(
    'embedding batch16',
    (b) => post(b, '/v2/embeddings', { texts: batch, task: 'retrieval_document' }),
    Math.max(5, Math.floor(runs / 2)),
  );
  result.batch_16_paragraphs = strip(batched);
  const textsPerSecond = (side) =>
    +((batch.length * 1000) / result.batch_16_paragraphs[side].p50_ms).toFixed(1);
  result.batch_16_paragraphs.texts_per_second = {
    python: textsPerSecond('python'),
    rust: textsPerSecond('rust'),
  };

  const long = Array.from({ length: 40 }, (_, i) => paragraph(i)).join('\n');
  const longRun = await timed(
    'embedding long',
    (b) => post(b, '/v2/embeddings', { texts: [long] }),
    Math.max(5, Math.floor(runs / 2)),
  );
  result.one_long_text = { ...strip(longRun), chars: long.length };

  const parityTexts = [...corpus, paragraph(3), long];
  const py = await post(targets.python, '/v2/embeddings', { texts: parityTexts });
  const rs = await post(targets.rust, '/v2/embeddings', { texts: parityTexts });
  for (const [side, r] of [
    ['python', py],
    ['rust', rs],
  ]) {
    if (r.status !== 200)
      throw new Error(
        `parity request on ${side}: HTTP ${r.status} ${JSON.stringify(r.json)?.slice(0, 300)}`,
      );
  }
  const similarities = py.json.embeddings.map((item, i) =>
    cosine(item.vector, rs.json.embeddings[i].vector),
  );
  result.parity = {
    min_cosine: +Math.min(...similarities).toFixed(6),
    mean_cosine: +(similarities.reduce((a, b) => a + b, 0) / similarities.length).toFixed(6),
    dims: [py.json.embeddings[0].vector.length, rs.json.embeddings[0].vector.length],
    input_hashes_equal: py.json.embeddings.every(
      (item, i) => item.inputHash === rs.json.embeddings[i].inputHash,
    ),
    python_profile: py.json.profile,
    rust_profile: rs.json.profile,
  };
  return result;
}

// ---- llm ----------------------------------------------------------------------------

const cvText = readFileSync(join(here, '..', 'tests', 'fixtures', 'cv-sample.txt'), 'utf8');
const extractionSchema = {
  type: 'object',
  properties: {
    fullName: { type: 'string' },
    headline: { type: 'string' },
    email: { type: 'string' },
    skills: { type: 'array', items: { type: 'string' }, maxItems: 12 },
    yearsOfExperience: { type: 'integer' },
    seniority: { enum: ['intern', 'junior', 'mid', 'senior'] },
  },
  required: ['fullName', 'headline', 'email', 'skills', 'yearsOfExperience', 'seniority'],
};
const extractionRequest = {
  messages: [
    { role: 'system', content: 'Extract the requested fields from the CV. Answer with JSON only.' },
    { role: 'user', content: cvText },
  ],
  jsonSchema: extractionSchema,
  maxNewTokens: 256,
  temperature: 0,
  timeoutMs: 120000,
};
const freeRequest = {
  messages: [
    { role: 'user', content: 'Viết 3 câu giới thiệu ngắn gọn về vai trò của một kỹ sư backend.' },
  ],
  maxNewTokens: 96,
  temperature: 0,
  timeoutMs: 120000,
};

const lastOf = (run, side) => run[`${side}_last`];

async function llm() {
  const result = {};
  const structured = await timed(
    'llm structured',
    (b) => post(b, '/v2/inference/generate', extractionRequest),
    Math.max(3, Math.floor(runs / 4)),
  );
  const free = await timed(
    'llm free text',
    (b) => post(b, '/v2/inference/generate', freeRequest),
    Math.max(3, Math.floor(runs / 4)),
  );
  const count = await timed(
    'llm token-count',
    (b) => post(b, '/v2/inference/token-count', { messages: extractionRequest.messages }),
    runs,
  );
  const tps = (run, side) =>
    +((lastOf(run, side).json.tokensGenerated * 1000) / run[side].p50_ms).toFixed(1);
  const parse = (r) => {
    try {
      return JSON.parse(r.json.text);
    } catch {
      return null;
    }
  };
  result.structured_extraction = { ...strip(structured), by_side: {} };
  result.free_text = { ...strip(free), by_side: {} };
  result.token_count = { ...strip(count), tokens: {} };
  for (const side of Object.keys(targets)) {
    const sr = lastOf(structured, side).json;
    const fr = lastOf(free, side).json;
    result.structured_extraction.by_side[side] = {
      tokens_generated: sr.tokensGenerated,
      tokens_per_second: tps(structured, side),
      valid_json: parse(lastOf(structured, side)) !== null,
      output: parse(lastOf(structured, side)),
      finish_reason: sr.finishReason,
      identity: sr.identity,
    };
    result.free_text.by_side[side] = {
      tokens_generated: fr.tokensGenerated,
      tokens_per_second: tps(free, side),
      finish_reason: fr.finishReason,
      text: fr.text,
    };
    result.token_count.tokens[side] = lastOf(count, side).json.tokens;
  }
  return result;
}

// ---- pdf / ocr -----------------------------------------------------------------------

function multipart(file, fields = {}) {
  const form = new FormData();
  form.append('file', new Blob([file], { type: 'application/pdf' }), 'cv.pdf');
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  return form;
}
const fixture = (name) => readFileSync(join(here, '..', 'tests', 'fixtures', name));

async function pdf() {
  const result = {};
  const mixed = fixture('mixed.pdf');
  const text = await timed(
    'pdf native',
    (b) => call(b, '/v2/tools/pdf/extract-native', { method: 'POST', body: multipart(mixed) }),
    runs * 2,
  );
  result.extract_native = {
    ...strip(text),
    page_text_equal_after_trim:
      text.python_last.json.pages.map((p) => p.text.trim()).join('|') ===
      text.rust_last.json.pages.map((p) => p.text.trim()).join('|'),
    has_images: [text.python_last.json.hasImages, text.rust_last.json.hasImages],
  };
  const manifest = await timed(
    'pdf manifest',
    (b) => call(b, '/v2/tools/pdf/image-manifest', { method: 'POST', body: multipart(mixed) }),
    runs * 2,
  );
  result.image_manifest = {
    ...strip(manifest),
    equal: JSON.stringify(manifest.python_last.json) === JSON.stringify(manifest.rust_last.json),
  };
  const wide = fixture('wide.pdf');
  const image = await timed(
    'pdf image',
    (b) =>
      call(b, '/v2/tools/pdf/image', {
        method: 'POST',
        body: multipart(wide, { page: '1', imageIndex: '0' }),
      }),
    runs,
  );
  result.render_image = {
    ...strip(image),
    png_bytes: [image.python_last.bytes.length, image.rust_last.bytes.length],
  };
  return result;
}

async function ocr() {
  const result = {};
  const mixed = fixture('mixed.pdf');
  const run = await timed(
    'ocr',
    (b) =>
      call(b, '/v2/tools/ocr/pdf', {
        method: 'POST',
        body: multipart(mixed, { imageSelection: 'largest' }),
      }),
    Math.max(3, Math.floor(runs / 4)),
  );
  result.ocr_pdf = {
    ...strip(run),
    provider: [run.python_last.json.provider, run.rust_last.json.provider],
    warnings: [run.python_last.json.warnings, run.rust_last.json.warnings],
  };
  return result;
}

const suites = { embeddings, llm, pdf, ocr };
const selected = suite === 'all' ? Object.keys(suites) : [suite];
const report = { targets, runs, suites: {} };
for (const name of selected) {
  if (!suites[name]) throw new Error(`unknown suite ${name}`);
  report.suites[name] = await suites[name]();
}
console.log(JSON.stringify(report, null, 2));
