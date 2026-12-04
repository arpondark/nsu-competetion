// k6 load test for the queue API (BACKEND.md section 19).
// Run:  k6 run loadtest/priorities.js        (backend on http://localhost:8080)
//       BASE_URL=http://host:8080 k6 run loadtest/priorities.js
import http from 'k6/http';
import { check } from 'k6';

const BASE = __ENV.BASE_URL || 'http://localhost:8080';

export const options = {
  stages: [
    { duration: '10s', target: 10 }, { duration: '60s', target: 10 },
    { duration: '10s', target: 25 }, { duration: '60s', target: 25 },
    { duration: '10s', target: 50 }, { duration: '60s', target: 50 },
    { duration: '10s', target: 0 },
  ],
  thresholds: {
    http_req_duration: ['p(95)<300'],
    http_req_failed: ['rate<0.01'],
  },
};

export default function () {
  const res = http.get(`${BASE}/api/v1/priorities`);
  check(res, { 'status 200': (r) => r.status === 200, 'has items': (r) => r.json('items').length > 0 });
}
