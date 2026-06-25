import { bffAbsoluteUrl } from '@/apiBase';

/** BFF-proxied Playwright `.webm` from QA-Agent-Frontend-Testing `out/behave_videos/`. */
export function frontendPocVideoUrl(filename: string): string {
  const name = (filename || '').trim().replace(/^.*[/\\]/, '');
  if (!name) return '';
  return bffAbsoluteUrl(`/api/qa/frontend-poc/behave-videos/${encodeURIComponent(name)}`);
}
