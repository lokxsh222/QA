import { apiUrl, jsonRequest } from '@/apiBase';

export interface GovernanceFeatureFilePayload {
  path: string;
  content: string;
}

export interface GovernanceCoverageRequestBody {
  session_id: string;
  story_id: string;
  user_text?: string;
  intent_plan?: unknown[];
  openapi?: Record<string, unknown>;
  /** In-memory Gherkin when Web App generation has not been persisted to the BFF workspace yet. */
  files?: GovernanceFeatureFilePayload[];
  /** Optional; not sent from Run QA Governance UI (full audit only). Reserved for direct API use. */
  governance_refinement_note?: string;
  /** Optional; not sent from Run QA Governance UI. Reserved for direct API use. */
  governance_refinement_target_types?: string[];
}

export interface GovernanceCoverageResponse {
  coverage_analysis: {
    overall_score?: number;
    risk_level?: string;
    dimensions?: Record<string, number>;
    dimension_notes?: Record<string, string>;
  };
  story_id: string;
}

export async function postGovernanceCoverage(
  body: GovernanceCoverageRequestBody
): Promise<GovernanceCoverageResponse> {
  return jsonRequest<GovernanceCoverageResponse>(apiUrl('/api/qa/governance/coverage'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}
