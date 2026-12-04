// k6 load test for the whole NeuraHack backend API (read traffic of the console + optional writes).
//
// Run with Docker (no k6 install needed), from the repo root, stack already up:
//   docker compose --profile loadtest run --rm k6                          # PROFILE=load (default)
//   docker compose --profile loadtest run --rm -e PROFILE=smoke k6
//   docker compose --profile loadtest run --rm -e PROFILE=stress k6
//   docker compose --profile loadtest run --rm -e PROFILE=spike k6
//   docker compose --profile loadtest run --rm -e WRITE=1 k6              # also re-run the engine
//
// Or with a local k6:  k6 run -e BASE_URL=http://localhost:8080 loadtest/platform.js
//
// PROFILE  smoke | load | stress | spike     (default load)
// BASE_URL backend URL                        (default http://localhost:8080)
// WRITE    1 = add a low-rate scenario that POSTs /admin/intelligence/run (changes ranking history)
//
// Results: summary in the terminal + loadtest/results/summary.json

import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { Trend, Rate } from 'k6/metrics';

const BASE = (__ENV.BASE_URL || 'http://localhost:8080').replace(/\/$/, '');
const API = `${BASE}/api/v1`;
const PROFILE = (__ENV.PROFILE || 'load').toLowerCase();
const WRITE = __ENV.WRITE === '1' || __ENV.WRITE === 'true';

// Per-endpoint latency so the summary shows which call is slow.
const tPriorities = new Trend('t_priorities', true);
const tDmas = new Trend('t_dmas', true);
const tDmaDetail = new Trend('t_dma_detail', true);
const tCases = new Trend('t_cases', true);
const tCaseDetail = new Trend('t_case_detail', true);
const tStatus = new Trend('t_system_status', true);
const tExplain = new Trend('t_explanation', true);
const tRun = new Trend('t_intelligence_run', true);
const checksOk = new Rate('business_checks_ok');

const PROFILES = {
  smoke: [
    { duration: '30s', target: 2 },
  ],
  load: [
    { duration: '30s', target: 20 },
    { duration: '2m', target: 20 },
    { duration: '30s', target: 50 },
    { duration: '2m', target: 50 },
    { duration: '30s', target: 0 },
  ],
  stress: [
    { duration: '1m', target: 50 },
    { duration: '2m', target: 100 },
    { duration: '2m', target: 200 },
    { duration: '2m', target: 300 },
    { duration: '1m', target: 0 },
  ],
  spike: [
    { duration: '20s', target: 10 },
    { duration: '10s', target: 300 },
    { duration: '1m', target: 300 },
    { duration: '10s', target: 10 },
    { duration: '1m', target: 10 },
    { duration: '10s', target: 0 },
  ],
};

if (!PROFILES[PROFILE]) {
  throw new Error(`Unknown PROFILE "${PROFILE}". Use one of: ${Object.keys(PROFILES).join(', ')}`);
}

const scenarios = {
  console_users: {
    executor: 'ramping-vus',
    startVUs: 0,
    stages: PROFILES[PROFILE],
    gracefulRampDown: '15s',
    exec: 'consoleUser',
  },
};

if (WRITE) {
  scenarios.engine_reruns = {
    executor: 'constant-arrival-rate',
    rate: 1,
    timeUnit: '10s', // one engine run every 10 s
    duration: PROFILES[PROFILE].reduce((s, st) => s + toSeconds(st.duration), 0) + 's',
    preAllocatedVUs: 2,
    exec: 'engineRun',
  };
}

const strict = PROFILE === 'smoke' || PROFILE === 'load';

export const options = {
  scenarios,
  tags: { kind: 'api' },
  thresholds: {
    http_req_failed: [strict ? 'rate<0.01' : 'rate<0.05'],
    // core API calls only; explanations (DeepSeek, seconds) and engine runs have their own limits
    'http_req_duration{kind:api}': [strict ? 'p(95)<500' : 'p(95)<2000'],
    t_explanation: ['p(95)<10000'],
    t_intelligence_run: ['p(95)<15000'],
    t_priorities: [strict ? 'p(95)<300' : 'p(95)<1500'],
    business_checks_ok: ['rate>0.99'],
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

function toSeconds(d) {
  const m = /^(\d+)(s|m|h)$/.exec(d);
  return Number(m[1]) * { s: 1, m: 60, h: 3600 }[m[2]];
}

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function ok(res, name, extra) {
  const passed = check(res, {
    [`${name} status 200`]: (r) => r.status === 200,
    ...(extra ? { [`${name} body ok`]: extra } : {}),
  });
  checksOk.add(passed);
  return passed;
}

// ---------------------------------------------------------------- setup: discover real ids once
export function setup() {
  const health = http.get(`${BASE}/actuator/health`);
  if (health.status !== 200) {
    throw new Error(`Backend not healthy at ${BASE} (status ${health.status}). Start it with: docker compose up -d`);
  }
  const dmas = http.get(`${API}/dmas`).json() || [];
  const cases = http.get(`${API}/cases`).json() || [];
  const dmaIds = dmas.map((d) => d.dma_id);
  const caseIds = cases.map((c) => c.case_id);
  if (dmaIds.length === 0) throw new Error('No DMAs returned by /api/v1/dmas - is the Data_Pack loaded?');
  console.log(`profile=${PROFILE} write=${WRITE} base=${BASE} dmas=${dmaIds.length} cases=${caseIds.length}`);
  return { dmaIds, caseIds };
}

// ---------------------------------------------------------------- one coordinator session
// Mirrors the frontend: queue page -> DMA drill-down -> cases -> system page.
export function consoleUser(data) {
  const params = { headers: { 'X-Role': 'coordinator' } };

  group('queue', () => {
    const r = http.get(`${API}/priorities`, { ...params, tags: { name: 'GET /priorities' } });
    tPriorities.add(r.timings.duration);
    ok(r, 'priorities', (x) => Array.isArray(x.json('items')) && x.json('items').length > 0);

    if (Math.random() < 0.3) {
      const f = http.get(`${API}/priorities?review_only=true`, { ...params, tags: { name: 'GET /priorities?review_only' } });
      tPriorities.add(f.timings.duration);
      ok(f, 'priorities review_only');
    }
  });
  sleep(Math.random() * 1 + 0.5);

  group('dma', () => {
    const list = http.get(`${API}/dmas`, { ...params, tags: { name: 'GET /dmas' } });
    tDmas.add(list.timings.duration);
    ok(list, 'dmas', (x) => Array.isArray(x.json()));

    const id = pick(data.dmaIds);
    const d = http.get(`${API}/dmas/${id}`, { ...params, tags: { name: 'GET /dmas/{id}' } });
    tDmaDetail.add(d.timings.duration);
    ok(d, 'dma detail');

    if (Math.random() < 0.2) {
      const e = http.get(`${API}/dmas/${id}/explanation?lang=${Math.random() < 0.5 ? 'en' : 'bn'}`, {
        ...params, tags: { name: 'GET /dmas/{id}/explanation', kind: 'llm' }, timeout: '15s',
      });
      tExplain.add(e.timings.duration);
      ok(e, 'dma explanation');
    }
  });
  sleep(Math.random() * 1 + 0.5);

  group('cases', () => {
    const list = http.get(`${API}/cases`, { ...params, tags: { name: 'GET /cases' } });
    tCases.add(list.timings.duration);
    ok(list, 'cases', (x) => Array.isArray(x.json()));

    if (data.caseIds.length > 0) {
      const c = http.get(`${API}/cases/${pick(data.caseIds)}`, { ...params, tags: { name: 'GET /cases/{id}' } });
      tCaseDetail.add(c.timings.duration);
      ok(c, 'case detail');
    }
  });
  sleep(Math.random() * 1 + 0.5);

  if (Math.random() < 0.3) {
    group('system', () => {
      const s = http.get(`${API}/system/status`, { ...params, tags: { name: 'GET /system/status' } });
      tStatus.add(s.timings.duration);
      ok(s, 'system status', (x) => x.json('global_ingest_status') !== undefined);
      const runs = http.get(`${API}/system/runs`, { ...params, tags: { name: 'GET /system/runs' } });
      ok(runs, 'system runs');
    });
    sleep(Math.random() * 2 + 1);
  }
}

// ---------------------------------------------------------------- optional write load
export function engineRun() {
  const r = http.post(`${API}/admin/intelligence/run`, null, {
    headers: { 'X-Role': 'system' }, tags: { name: 'POST /admin/intelligence/run', kind: 'write' }, timeout: '30s',
  });
  tRun.add(r.timings.duration);
  ok(r, 'intelligence run');
}

// ---------------------------------------------------------------- report
export function handleSummary(data) {
  const m = data.metrics;
  const line = (name, key) => {
    const v = m[key] && m[key].values;
    if (!v) return '';
    return `  ${name.padEnd(22)} avg ${v.avg.toFixed(1).padStart(8)} ms   p95 ${v['p(95)'].toFixed(1).padStart(8)} ms   max ${v.max.toFixed(1).padStart(8)} ms\n`;
  };
  const failed = m.http_req_failed ? (m.http_req_failed.values.rate * 100).toFixed(2) : '0';
  const reqs = m.http_reqs ? m.http_reqs.values : { count: 0, rate: 0 };
  const breached = Object.entries(data.metrics)
    .filter(([, v]) => v.thresholds && Object.values(v.thresholds).some((t) => !t.ok))
    .map(([k]) => k);

  const text =
    `\n===== NeuraHack k6 result (profile: ${PROFILE}, write: ${WRITE}) =====\n` +
    `  requests: ${reqs.count}  (${reqs.rate.toFixed(1)}/s)   failed: ${failed}%\n` +
    line('all requests', 'http_req_duration') +
    line('GET /priorities', 't_priorities') +
    line('GET /dmas', 't_dmas') +
    line('GET /dmas/{id}', 't_dma_detail') +
    line('GET /cases', 't_cases') +
    line('GET /cases/{id}', 't_case_detail') +
    line('GET /system/status', 't_system_status') +
    line('explanations', 't_explanation') +
    line('POST engine run', 't_intelligence_run') +
    `  thresholds: ${breached.length ? 'FAILED -> ' + breached.join(', ') : 'all passed'}\n`;

  return {
    stdout: text,
    'loadtest/results/summary.json': JSON.stringify(data, null, 2),
  };
}
