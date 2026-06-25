import { apiUrl, jsonRequest } from '@/apiBase';

export interface PutFeatureFileBody {
  session_id: string;
  story_id: string;
  file_name: string;
  content: string;
  jira_key?: string;
}

export interface PutFeatureFileResponse {
  ok: boolean;
  path?: string;
  content?: string;
  db_synced?: boolean;
}

export async function putFeatureFile(body: PutFeatureFileBody): Promise<PutFeatureFileResponse> {
  return jsonRequest<PutFeatureFileResponse>(apiUrl('/api/features/file'), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}
