import { Label } from '@/core-ui/components/atoms/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/core-ui/components/atoms/ui/select';
import { useJiraProjectPicker } from '@/core-ui/hooks/useJiraProjectPicker';

type JiraProjectNameFieldProps = {
  enabled: boolean;
  selectedProjectKey: string;
  selectedSiteUrl: string;
  disabled?: boolean;
  onSelect: (selection: {
    name: string;
    jiraProjectKey: string;
    jiraSiteUrl: string;
    jiraProjectName: string;
  }) => void;
};

export default function JiraProjectNameField({
  enabled,
  selectedProjectKey,
  selectedSiteUrl,
  disabled = false,
  onSelect,
}: JiraProjectNameFieldProps) {
  const picker = useJiraProjectPicker({
    enabled,
    initialProjectKey: selectedProjectKey,
    initialSiteUrl: selectedSiteUrl,
  });

  const activeKey = selectedProjectKey || picker.selectedProjectKey;
  const siteUrl = picker.jiraSiteUrl ?? selectedSiteUrl;

  const handleProjectChange = (key: string) => {
    const match = picker.jiraProjects.find((p) => p.key.toUpperCase() === key.toUpperCase());
    if (!match || !siteUrl) return;
    picker.selectProject(key);
    onSelect({
      name: match.name,
      jiraProjectKey: match.key.trim().toUpperCase(),
      jiraSiteUrl: siteUrl,
      jiraProjectName: match.name,
    });
  };

  if (!enabled) return null;

  return (
    <div className="step1-form-field min-w-0 space-y-2">
      {picker.jiraSites.length > 1 && (
        <div className="flex min-w-0 flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
          <Label htmlFor="jira-site-step1" className="shrink-0 text-xs text-muted-foreground">
            Jira site
          </Label>
          <Select
            value={picker.selectedCloudId ?? undefined}
            onValueChange={(v) => void picker.handleJiraSiteChange(v)}
            disabled={disabled || picker.siteSwitching || picker.jiraLoading}
          >
            <SelectTrigger id="jira-site-step1" className="min-w-0 w-full sm:max-w-md">
              <SelectValue placeholder="Select Jira site" />
            </SelectTrigger>
            <SelectContent>
              {picker.jiraSites.map((s) => (
                <SelectItem key={s.cloudId} value={s.cloudId}>
                  {s.url || s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      <Select
        value={activeKey || undefined}
        onValueChange={handleProjectChange}
        disabled={disabled || picker.jiraLoading || picker.siteSwitching || picker.jiraProjects.length === 0}
      >
        <SelectTrigger id="name" data-testid="select-project-name" className="min-w-0 w-full">
          <SelectValue
            placeholder={
              picker.jiraLoading || picker.siteSwitching
                ? 'Loading your Jira projects…'
                : 'Select a Jira project'
            }
          />
        </SelectTrigger>
        <SelectContent className="max-h-[280px]">
          {picker.jiraProjects.map((p) => (
            <SelectItem key={p.id} value={p.key}>
              <span className="font-mono text-xs mr-2">{p.key}</span>
              <span className="truncate">{p.name}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {picker.jiraError && <p className="text-sm text-destructive">{picker.jiraError}</p>}

      {!picker.jiraLoading && !picker.siteSwitching && picker.jiraProjects.length === 0 && !picker.jiraError && (
        <p className="text-xs text-muted-foreground">No Jira projects found for your account on this site.</p>
      )}
    </div>
  );
}
