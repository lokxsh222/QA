import { apiUrl } from '../apiBase';

/**
 * Persists a .feature file under the session workspace (backend:
 * WORKSPACE_ROOT/behave/features/<session>/<story>/<basename>.feature).
 *
 * @returns {Promise<{ ok: boolean, file_name?: string }>}
 */
export async function saveFeatureToWorkspace({ sessionId, storyId, featureBasename, content }) {
  const safeName = encodeURIComponent(featureBasename);
  const params = new URLSearchParams();
  params.set('session_id', sessionId);
  if (storyId) params.set('story_id', String(storyId));

  const url = `${apiUrl(`/api/features/file/${safeName}`)}?${params.toString()}`;

  const resp = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content }),
  });

  const data = await resp.json().catch(() => ({}));

  if (!resp.ok) {
    const detail = data?.detail;
    let message = 'Save failed';
    if (typeof detail === 'string') message = detail;
    else if (Array.isArray(detail)) {
      message = detail
        .map((d) => (typeof d === 'string' ? d : d?.msg || String(d)))
        .join('\n');
    } else if (data?.error) message = String(data.error);
    throw new Error(message);
  }

  return { ok: true, file_name: data?.file_name || featureBasename };
}
