import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetchInit, parseApiJson } from '@/core-api/api/axiosInstance';
import { normalizeJiraSiteUrl } from '@/core-ui/interface/jiraTarget';

export type JiraProjectOption = { id: string; key: string; name: string; fromExecutions?: boolean };
export type JiraSiteOption = { cloudId: string; url: string; name: string };

type UseJiraProjectPickerOptions = {
  enabled: boolean;
  initialProjectKey?: string;
  initialSiteUrl?: string;
  initialCloudId?: string;
};

export function useJiraProjectPicker({
  enabled,
  initialProjectKey,
  initialSiteUrl,
  initialCloudId,
}: UseJiraProjectPickerOptions) {
  const [jiraSites, setJiraSites] = useState<JiraSiteOption[]>([]);
  const [jiraProjects, setJiraProjects] = useState<JiraProjectOption[]>([]);
  const [jiraSiteUrl, setJiraSiteUrl] = useState<string | null>(initialSiteUrl ? normalizeJiraSiteUrl(initialSiteUrl) : null);
  const [selectedCloudId, setSelectedCloudId] = useState<string | null>(initialCloudId ?? null);
  const [selectedProjectKey, setSelectedProjectKey] = useState<string>(initialProjectKey?.trim().toUpperCase() ?? '');
  const [showAllJiraProjects, setShowAllJiraProjects] = useState(false);
  const [jiraLoading, setJiraLoading] = useState(false);
  const [siteSwitching, setSiteSwitching] = useState(false);
  const [jiraError, setJiraError] = useState<string | null>(null);

  const loadSeqRef = useRef(0);
  const showAllMountedRef = useRef(false);
  const selectedCloudIdRef = useRef(selectedCloudId);
  selectedCloudIdRef.current = selectedCloudId;

  const loadJiraProjects = useCallback(async (cloudId?: string | null, includeAll = false) => {
    const seq = ++loadSeqRef.current;
    setJiraLoading(true);
    setJiraError(null);
    try {
      const params = new URLSearchParams();
      if (cloudId) params.set('cloudId', cloudId);
      if (includeAll) params.set('all', '1');
      const qs = params.toString();
      const url = qs ? `/api/jira/projects?${qs}` : '/api/jira/projects';
      const res = await fetch(url, apiFetchInit());
      const data = await parseApiJson<{
        projects?: JiraProjectOption[];
        jiraSiteUrl?: string | null;
        cloudId?: string | null;
        message?: string;
      }>(res);
      if (seq !== loadSeqRef.current) return;
      if (!res.ok) throw new Error(data.message || 'Failed to load Jira projects');
      setJiraProjects(data.projects ?? []);
      setJiraSiteUrl(data.jiraSiteUrl ? normalizeJiraSiteUrl(data.jiraSiteUrl) : null);
      if (data.cloudId) setSelectedCloudId(data.cloudId);
    } catch (e) {
      if (seq !== loadSeqRef.current) return;
      const msg = e instanceof Error ? e.message : 'Failed to load Jira projects';
      setJiraError(msg);
      setJiraProjects([]);
    } finally {
      if (seq === loadSeqRef.current) setJiraLoading(false);
    }
  }, []);

  const loadJiraSites = useCallback(async () => {
    try {
      const res = await fetch('/api/jira/sites', apiFetchInit());
      const data = await parseApiJson<{
        sites?: JiraSiteOption[];
        activeCloudId?: string | null;
        activeSiteUrl?: string | null;
        message?: string;
      }>(res);
      if (!res.ok) throw new Error(data.message || 'Failed to load Jira sites');
      setJiraSites(data.sites ?? []);
      if (data.activeCloudId) setSelectedCloudId(data.activeCloudId);
      if (data.activeSiteUrl) setJiraSiteUrl(normalizeJiraSiteUrl(data.activeSiteUrl));
    } catch {
      /* Non-blocking: project list can still load for the active site via DB auth. */
      setJiraSites([]);
    }
  }, []);

  const handleJiraSiteChange = useCallback(async (cloudId: string) => {
    setSiteSwitching(true);
    setJiraError(null);
    try {
      const res = await fetch('/api/jira/site', apiFetchInit({
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cloudId }),
      }));
      const data = await parseApiJson<{ jiraSiteUrl?: string; message?: string }>(res);
      if (!res.ok) throw new Error(data.message || 'Failed to switch Jira site');
      setSelectedCloudId(cloudId);
      setJiraSiteUrl(data.jiraSiteUrl ? normalizeJiraSiteUrl(data.jiraSiteUrl) : null);
      setSelectedProjectKey('');
      await loadJiraProjects(cloudId, showAllJiraProjects);
    } catch (e) {
      setJiraError(e instanceof Error ? e.message : 'Failed to switch Jira site');
    } finally {
      setSiteSwitching(false);
    }
  }, [loadJiraProjects, showAllJiraProjects]);

  useEffect(() => {
    if (!enabled) {
      showAllMountedRef.current = false;
      loadSeqRef.current += 1;
      setJiraLoading(false);
      setJiraProjects([]);
      setJiraSites([]);
      return;
    }
    showAllMountedRef.current = false;
    setJiraLoading(true);
    void Promise.all([
      loadJiraSites(),
      loadJiraProjects(initialCloudId ?? undefined, showAllJiraProjects),
    ]);
  }, [enabled, loadJiraSites, loadJiraProjects, initialCloudId, showAllJiraProjects]);

  useEffect(() => {
    if (!enabled) return;
    if (!showAllMountedRef.current) {
      showAllMountedRef.current = true;
      return;
    }
    void loadJiraProjects(selectedCloudIdRef.current, showAllJiraProjects);
  }, [enabled, showAllJiraProjects, loadJiraProjects]);

  const selectProject = useCallback((projectKey: string) => {
    setSelectedProjectKey(projectKey.trim().toUpperCase());
  }, []);

  const selectedProject = jiraProjects.find(
    (p) => p.key.toUpperCase() === selectedProjectKey.toUpperCase(),
  ) ?? null;

  return {
    jiraSites,
    jiraProjects,
    jiraSiteUrl,
    selectedCloudId,
    selectedProjectKey,
    selectedProject,
    showAllJiraProjects,
    setShowAllJiraProjects,
    jiraLoading,
    siteSwitching,
    jiraError,
    loadJiraProjects,
    handleJiraSiteChange,
    selectProject,
  };
}
