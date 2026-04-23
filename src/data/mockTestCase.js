/**
 * Mock data matching public.test_case schema.
 * created_at spread from 5 days to 10 months ago for dashboard time-range filtering.
 */

const ms = (days) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
const now = ms(0);
const twoDaysAgo = ms(2);
const lastWeek = ms(7);
const twoWeeksAgo = ms(14);
const sixWeeksAgo = ms(45);
const threeMonthsAgo = ms(90);
const fiveMonthsAgo = ms(150);
const tenMonthsAgo = ms(300);

export const mockTestCase = [
  { oid: '10000000-0000-4000-8000-000000000001', name: 'Create user - valid payload', method: 'POST', endpoint: '/api/users', payloads: { body: { email: 'test@example.com', name: 'Test User' } }, expected_status: 201, assertions: ['response.status === 201', 'response.body.id is defined'], intent_hash: 'hash-create-user-001', status: 'Passed', comments: null, created_at: ms(5), updated_at: twoDaysAgo },
  { oid: '10000000-0000-4000-8000-000000000002', name: 'Create user - duplicate email', method: 'POST', endpoint: '/api/users', payloads: { body: { email: 'existing@example.com', name: 'Other' } }, expected_status: 409, assertions: ['response.status === 409'], intent_hash: 'hash-create-user-002', status: 'Passed', comments: null, created_at: lastWeek, updated_at: twoDaysAgo },
  { oid: '10000000-0000-4000-8000-000000000003', name: 'Get user by ID', method: 'GET', endpoint: '/api/users/:id', payloads: { path: { id: 'usr-123' } }, expected_status: 200, assertions: ['response.body.id === "usr-123"', 'response.body.email is defined'], intent_hash: 'hash-get-user-001', status: 'Passed', comments: null, created_at: twoWeeksAgo, updated_at: twoDaysAgo },
  { oid: '10000000-0000-4000-8000-000000000004', name: 'Get user - not found', method: 'GET', endpoint: '/api/users/:id', payloads: { path: { id: 'invalid' } }, expected_status: 404, assertions: ['response.status === 404'], intent_hash: 'hash-get-user-002', status: 'Failed', comments: 'Env timeout', created_at: lastWeek, updated_at: now },
  { oid: '10000000-0000-4000-8000-000000000005', name: 'Update user', method: 'PUT', endpoint: '/api/users/:id', payloads: { path: { id: 'usr-123' }, body: { name: 'Updated Name' } }, expected_status: 200, assertions: ['response.body.name === "Updated Name"'], intent_hash: 'hash-put-user-001', status: 'Passed', comments: null, created_at: sixWeeksAgo, updated_at: twoDaysAgo },
  { oid: '10000000-0000-4000-8000-000000000006', name: 'Delete user', method: 'DELETE', endpoint: '/api/users/:id', payloads: { path: { id: 'usr-123' } }, expected_status: 204, assertions: ['response.status === 204'], intent_hash: 'hash-delete-user-001', status: 'Pending', comments: null, created_at: lastWeek, updated_at: lastWeek },
  { oid: '10000000-0000-4000-8000-000000000007', name: 'List users with pagination', method: 'GET', endpoint: '/api/users', payloads: { query: { page: 1, limit: 10 } }, expected_status: 200, assertions: ['Array.isArray(response.body.items)', 'response.body.total >= 0'], intent_hash: 'hash-list-users-001', status: 'Passed', comments: null, created_at: threeMonthsAgo, updated_at: twoDaysAgo },
  { oid: '10000000-0000-4000-8000-000000000008', name: 'Login with valid credentials', method: 'POST', endpoint: '/api/auth/login', payloads: { body: { email: 'u@ex.com', password: 'secret' } }, expected_status: 200, assertions: ['response.body.token is defined'], intent_hash: 'hash-login-001', status: 'Passed', comments: null, created_at: twoWeeksAgo, updated_at: twoDaysAgo },
  { oid: '10000000-0000-4000-8000-000000000009', name: 'Login - invalid password', method: 'POST', endpoint: '/api/auth/login', payloads: { body: { email: 'u@ex.com', password: 'wrong' } }, expected_status: 401, assertions: ['response.status === 401'], intent_hash: 'hash-login-002', status: 'Failed', comments: null, created_at: lastWeek, updated_at: now },
  { oid: '10000000-0000-4000-8000-000000000010', name: 'Create order', method: 'POST', endpoint: '/api/orders', payloads: { body: { userId: 'usr-123', items: [{ sku: 'A1', qty: 2 }] } }, expected_status: 201, assertions: ['response.body.orderId is defined'], intent_hash: 'hash-order-001', status: 'Blocked', comments: 'Waiting on payment service', created_at: fiveMonthsAgo, updated_at: lastWeek },
  { oid: '10000000-0000-4000-8000-000000000011', name: 'Get order by ID', method: 'GET', endpoint: '/api/orders/:id', payloads: { path: { id: 'ord-456' } }, expected_status: 200, assertions: ['response.body.id === "ord-456"'], intent_hash: 'hash-order-get-001', status: 'Passed', comments: null, created_at: threeMonthsAgo, updated_at: twoDaysAgo },
  { oid: '10000000-0000-4000-8000-000000000012', name: 'Patch order status', method: 'PATCH', endpoint: '/api/orders/:id', payloads: { path: { id: 'ord-456' }, body: { status: 'shipped' } }, expected_status: 200, assertions: ['response.body.status === "shipped"'], intent_hash: 'hash-order-patch-001', status: 'Pending', comments: null, created_at: tenMonthsAgo, updated_at: lastWeek }
];

/**
 * Count test cases by status for pie chart.
 * @param {Array<{ status?: string }>} cases
 * @returns {Array<{ status: string, value: number }>}
 */
export function testCaseCountsByStatus(cases) {
  if (!Array.isArray(cases)) return [];
  const counts = {};
  cases.forEach((tc) => {
    const s = (tc.status || 'Unknown').trim() || 'Unknown';
    counts[s] = (counts[s] || 0) + 1;
  });
  return Object.entries(counts).map(([status, value]) => ({ status, value }));
}

/**
 * Count test cases by HTTP method for bar chart.
 * @param {Array<{ method?: string }>} cases
 * @returns {Array<{ method: string, count: number }>}
 */
export function testCaseCountsByMethod(cases) {
  if (!Array.isArray(cases)) return [];
  const counts = {};
  cases.forEach((tc) => {
    const m = (tc.method || 'OTHER').toUpperCase().trim() || 'OTHER';
    counts[m] = (counts[m] || 0) + 1;
  });
  const order = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
  const rest = Object.keys(counts).filter((k) => !order.includes(k)).sort();
  return [...order.filter((k) => counts[k]), ...rest].map((method) => ({
    method,
    count: counts[method]
  }));
}
