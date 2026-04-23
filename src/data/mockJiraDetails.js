/**
 * Mock data matching public.jira_details schema.
 * Includes test result counts (passed, failed, pending) per issue for dashboard charts.
 * created_at spread across 2 weeks to 11 months ago for time-range filtering.
 */

const ms = (days) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
const now = ms(0);
const twoDaysAgo = ms(2);
const lastWeek = ms(7);
const twoWeeksAgo = ms(14);
const twoMonthsAgo = ms(60);
const fiveMonthsAgo = ms(150);
const elevenMonthsAgo = ms(335);

export const mockJiraDetails = [
  {
    oid: 'a1b2c3d4-e5f6-4a5b-8c9d-0e1f2a3b4c5d',
    key: 'QA-101',
    summary: 'User Registration flow',
    description: 'As a user I want to register with email and password so that I can access the app.',
    jira_base_url: 'https://jira.example.com',
    status: 'Done',
    assignee: 'john.doe',
    reporter: 'jane.smith',
    created: lastWeek,
    updated: twoDaysAgo,
    labels: ['authentication', 'regression'],
    comments: [{ author: 'john.doe', body: 'Tests added.', created: lastWeek }],
    attachments: [],
    created_at: lastWeek,
    updated_at: twoDaysAgo,
    passed: 8,
    failed: 1,
    pending: 1
  },
  {
    oid: 'b2c3d4e5-f6a7-5b6c-9d0e-1f2a3b4c5d6e',
    key: 'QA-102',
    summary: 'Login Flow',
    description: 'Verify login with valid/invalid credentials and session handling.',
    jira_base_url: 'https://jira.example.com',
    status: 'In Progress',
    assignee: 'jane.smith',
    reporter: 'john.doe',
    created: lastWeek,
    updated: now,
    labels: ['authentication', 'critical'],
    comments: [],
    attachments: [],
    created_at: twoWeeksAgo,
    updated_at: now,
    passed: 12,
    failed: 2,
    pending: 0
  },
  {
    oid: 'c3d4e5f6-a7b8-6c7d-0e1f-2a3b4c5d6e7f',
    key: 'QA-103',
    summary: 'Payment API',
    description: 'Stripe integration: create payment intent, confirm, refund.',
    jira_base_url: 'https://jira.example.com',
    status: 'Done',
    assignee: 'alice.dev',
    reporter: 'jane.smith',
    created: lastWeek,
    updated: twoDaysAgo,
    labels: ['api', 'payments'],
    comments: [{ author: 'alice.dev', body: 'Edge cases covered.', created: twoDaysAgo }],
    attachments: [],
    created_at: twoMonthsAgo,
    updated_at: twoDaysAgo,
    passed: 15,
    failed: 3,
    pending: 0
  },
  {
    oid: 'd4e5f6a7-b8c9-7d8e-1f2a-3b4c5d6e7f8a',
    key: 'QA-104',
    summary: 'Data Export',
    description: 'Export user data as CSV/JSON with filters and pagination.',
    jira_base_url: 'https://jira.example.com',
    status: 'To Do',
    assignee: 'bob.qa',
    reporter: 'alice.dev',
    created: lastWeek,
    updated: lastWeek,
    labels: ['export', 'backend'],
    comments: [],
    attachments: [],
    created_at: fiveMonthsAgo,
    updated_at: lastWeek,
    passed: 6,
    failed: 2,
    pending: 2
  },
  {
    oid: 'e5f6a7b8-c9d0-8e9f-2a3b-4c5d6e7f8a9b',
    key: 'QA-105',
    summary: 'Email Service',
    description: 'Send transactional emails: welcome, password reset, notifications.',
    jira_base_url: 'https://jira.example.com',
    status: 'In Progress',
    assignee: 'jane.smith',
    reporter: 'john.doe',
    created: lastWeek,
    updated: now,
    labels: ['email', 'integration'],
    comments: [],
    attachments: [],
    created_at: lastWeek,
    updated_at: now,
    passed: 4,
    failed: 4,
    pending: 0
  },
  {
    oid: 'f6a7b8c9-d0e1-9f0a-3b4c-5d6e7f8a9b0c',
    key: 'QA-106',
    summary: 'Search and Filters',
    description: 'Global search and filter by status, assignee, date range.',
    jira_base_url: 'https://jira.example.com',
    status: 'Done',
    assignee: 'alice.dev',
    reporter: 'bob.qa',
    created: lastWeek,
    updated: twoDaysAgo,
    labels: ['frontend', 'search'],
    comments: [],
    attachments: [],
    created_at: elevenMonthsAgo,
    updated_at: twoDaysAgo,
    passed: 10,
    failed: 0,
    pending: 1
  }
];

/**
 * Derives chart-ready data from jira_details (one row per issue with name + passed/failed/pending).
 * @param {Array<{ key: string, summary?: string, passed?: number, failed?: number, pending?: number }>} issues
 * @returns {Array<{ name: string, passed: number, failed: number, pending: number }>}
 */
export function chartDataFromJiraDetails(issues) {
  if (!Array.isArray(issues)) return [];
  return issues.map((issue) => ({
    name: issue.summary || issue.key || 'Unknown',
    passed: issue.passed ?? 0,
    failed: issue.failed ?? 0,
    pending: issue.pending ?? 0
  }));
}
