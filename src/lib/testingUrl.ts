/** SUT/testing base URL: per-story override from Generate step, else global orchestration default. */
export function resolveStoryTestingUrl(
  storyKey: string,
  storyTestUrls: Record<string, string>,
  apiBaseUrl: string
): string {
  return (storyTestUrls[storyKey] || apiBaseUrl || '').trim();
}
