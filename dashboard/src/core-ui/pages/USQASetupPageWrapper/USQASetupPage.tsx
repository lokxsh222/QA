import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useUSQAStore } from '@/core-api/redux/usqaStore';
import type { USQAAttachment } from '@/core-api/redux/usqaStore';
import type { USQAAssessmentResult } from '@shared/schema';
import { Button } from '@/core-ui/components/atoms/ui/button';
import { Input } from '@/core-ui/components/atoms/ui/input';
import { Label } from '@/core-ui/components/atoms/ui/label';
import { Textarea } from '@/core-ui/components/atoms/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/core-ui/components/atoms/ui/select';
import { Popover, PopoverContent, PopoverTrigger } from '@/core-ui/components/atoms/ui/popover';
import { Card, CardContent, CardHeader, CardTitle } from '@/core-ui/components/atoms/ui/card';
import { Badge } from '@/core-ui/components/atoms/ui/badge';
import { Checkbox } from '@/core-ui/components/atoms/ui/checkbox';
import { Progress } from '@/core-ui/components/atoms/ui/progress';
import { cn } from '@/core-ui/utils/utils';
import { DOMAIN_OPTIONS, PLATFORM_OPTIONS } from '@/core-ui/constants/domainPlatformOptions';
import {
  UPLOAD_DOC_ACCEPT,
  UPLOAD_DOC_LABEL,
  MAX_UPLOAD_PAYLOAD_MB,
  readDocFileContent,
  encodeDocContentForApi,
  estimateAttachmentPayloadBytes,
} from '@/core-ui/utils/uploadDocUtils';
import { useToast } from '@/core-ui/hooks/use-toast';
import { useAuthStore } from '@/core-api/redux/authStore';
import { apiFetchInit, parseApiJson } from '@/core-api/api/axiosInstance';
import { Upload, FileSpreadsheet, FileText, X, PlayCircle, AlertCircle, CheckCircle2, Boxes, FolderKanban, ChevronRight, ChevronDown, RotateCcw, BookOpen, Loader2 } from 'lucide-react';

type JiraProjectOption = { id: string; key: string; name: string };
type JiraEpicOption = { id: string; key: string; name: string };

function readFileAsBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

/** Parse SSE `data: {...}` lines; returns unconsumed tail (incomplete line). */
function consumeSseBuffer(
    buffer: string,
    onEvent: (event: { type: string; message?: string; percent?: number; data?: unknown }) => void,
): string {
    const lines = buffer.split('\n');
    const tail = lines.pop() ?? '';
    for (const raw of lines) {
        const line = raw.replace(/\r$/, '').trim();
        if (!line.startsWith('data: ')) continue;
        try {
            onEvent(JSON.parse(line.slice(6)));
        } catch {
            /* skip malformed line */
        }
    }
    return tail;
}

function flushSseBuffer(
    buffer: string,
    onEvent: (event: { type: string; message?: string; percent?: number; data?: unknown }) => void,
): void {
    const trimmed = buffer.trim();
    if (!trimmed) return;
    for (const raw of trimmed.split('\n')) {
        const line = raw.replace(/\r$/, '').trim();
        if (!line.startsWith('data: ')) continue;
        try {
            onEvent(JSON.parse(line.slice(6)));
        } catch {
            /* skip */
        }
    }
}

function StoryStreamPanel() {
    const streamingStories = useUSQAStore((s) => s.streamingStories);
    const currentPercent = useUSQAStore((s) => s.currentPercent);
    const scrollRef = useRef<HTMLDivElement>(null);

    const active = streamingStories.filter((s) => s.phase !== 'pending');
    const reading = streamingStories.filter((s) => s.phase === 'reading').length;
    const done = streamingStories.filter((s) => s.phase === 'done').length;
    const total = streamingStories.length;

    useEffect(() => {
        const el = scrollRef.current;
        if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }, [active.length, reading, done]);

    return (
        <div className="space-y-3">
            <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">
                    {total > 0
                        ? `Reading stories… ${done}/${total} evaluated`
                        : 'Preparing story list…'}
                </span>
                <span className="font-mono font-medium tabular-nums">{currentPercent}%</span>
            </div>
            <Progress value={currentPercent} className="h-1.5" />

            <div className="relative h-[340px] overflow-hidden rounded-xl border border-border/60 bg-gradient-to-b from-muted/10 to-background">
                <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-20 bg-gradient-to-b from-background via-background/80 to-transparent" />
                <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-12 bg-gradient-to-t from-background/90 to-transparent" />

                <div ref={scrollRef} className="h-full overflow-y-auto px-5 py-6 space-y-2 scroll-smooth">
                    {active.length === 0 && (
                        <div className="flex flex-col items-center justify-center h-full text-muted-foreground gap-3">
                            <Loader2 className="w-6 h-6 animate-spin text-primary/70" />
                            <p className="text-sm">Parsing and loading stories…</p>
                        </div>
                    )}
                    {active.map((s) => (
                        <div
                            key={`${s.storyId}-${s.phase}`}
                            className={`flex items-start gap-3 rounded-lg px-3 py-2 transition-all duration-500 animate-in slide-in-from-bottom-3 fade-in ${
                                s.phase === 'reading'
                                    ? 'bg-primary/10 border border-primary/20 text-foreground'
                                    : 'opacity-45 scale-[0.98] text-muted-foreground'
                            }`}
                        >
                            <div className="mt-0.5 shrink-0">
                                {s.phase === 'reading' ? (
                                    <BookOpen className="w-4 h-4 text-primary animate-pulse" />
                                ) : (
                                    <CheckCircle2 className="w-4 h-4 text-emerald-500/70" />
                                )}
                            </div>
                            <div className="min-w-0 flex-1">
                                <p className="text-[10px] uppercase tracking-wide text-muted-foreground truncate">
                                    {s.epicTitle || 'Epic'}
                                </p>
                                <p className="text-sm leading-snug truncate">{s.storyTitle}</p>
                            </div>
                            <span className="text-[10px] shrink-0 mt-1 tabular-nums text-muted-foreground">
                                {s.phase === 'reading' ? 'reading…' : 'done'}
                            </span>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
}

export default function USQASetup() {
    const {
        form, attachments, isAnalyzing, analysisError, currentPercent,
        updateForm, addAttachment, removeAttachment,
        setIsAnalyzing, setAnalysisError, setResult, addProgressStep, clearProgress, reset,
        setStreamingStories, updateStreamingStory,
    } = useUSQAStore();

    // Drop attachment metadata restored without file bytes (legacy localStorage).
    useEffect(() => {
        const stale = attachments.filter((a) => !a.content);
        if (stale.length > 0) {
            stale.forEach((a) => removeAttachment(a.name));
        }
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    const { toast } = useToast();
    const authProvider = useAuthStore((s) => s.authProvider);
    const jiraConnected = useAuthStore((s) => s.jiraConnected);
    const showJiraAuth = authProvider === 'jira' || jiraConnected;

    const excelInputRef = useRef<HTMLInputElement>(null);
    const prdInputRef = useRef<HTMLInputElement>(null);
    const [dragOver, setDragOver] = useState<'excel' | 'prd' | null>(null);
    const [prdProcessing, setPrdProcessing] = useState(false);

    const excelAttachment = attachments.find((a) => a.type === 'excel') ?? null;
    const prdAttachments = attachments.filter((a) => a.type === 'prd');

    // Project source toggle — 'manual' uses current flow; 'jira' loads from Jira API
    const [projectSource, setProjectSource] = useState<'manual' | 'jira'>('manual');
    const [jiraProjectKey, setJiraProjectKey] = useState<string>('');
    const [jiraSelectedEpicKeys, setJiraSelectedEpicKeys] = useState<string[]>([]);
    const [jiraProjects, setJiraProjects] = useState<JiraProjectOption[]>([]);
    const [jiraEpics, setJiraEpics] = useState<JiraEpicOption[]>([]);
    const [jiraProjectsLoading, setJiraProjectsLoading] = useState(false);
    const [jiraEpicsLoading, setJiraEpicsLoading] = useState(false);
    const [jiraLoadError, setJiraLoadError] = useState<string | null>(null);
    const [jiraSiteUrl, setJiraSiteUrl] = useState<string | null>(null);

    const loadJiraProjects = useCallback(async () => {
        setJiraProjectsLoading(true);
        setJiraLoadError(null);
        try {
            const res = await fetch('/api/jira/projects?all=1', apiFetchInit());
            const data = await parseApiJson<{
                projects?: JiraProjectOption[];
                jiraSiteUrl?: string | null;
                message?: string;
            }>(res);
            if (!res.ok) throw new Error(data.message || 'Failed to load Jira projects');
            setJiraProjects(data.projects ?? []);
            setJiraSiteUrl(data.jiraSiteUrl ?? null);
        } catch (e) {
            const msg = e instanceof Error ? e.message : 'Failed to load Jira projects';
            setJiraLoadError(msg);
            setJiraProjects([]);
        } finally {
            setJiraProjectsLoading(false);
        }
    }, []);

    const loadJiraEpics = useCallback(async (projectKey: string) => {
        if (!projectKey) {
            setJiraEpics([]);
            return;
        }
        setJiraEpicsLoading(true);
        setJiraLoadError(null);
        try {
            const res = await fetch(
                `/api/jira/epics?projectKey=${encodeURIComponent(projectKey)}`,
                apiFetchInit(),
            );
            const data = await parseApiJson<{
                epics?: JiraEpicOption[];
                message?: string;
            }>(res);
            if (!res.ok) throw new Error(data.message || 'Failed to load Jira epics');
            setJiraEpics(data.epics ?? []);
        } catch (e) {
            const msg = e instanceof Error ? e.message : 'Failed to load Jira epics';
            setJiraLoadError(msg);
            setJiraEpics([]);
        } finally {
            setJiraEpicsLoading(false);
        }
    }, []);

    useEffect(() => {
        if (projectSource !== 'jira' || !showJiraAuth) return;
        void loadJiraProjects();
    }, [projectSource, showJiraAuth, loadJiraProjects]);

    useEffect(() => {
        if (projectSource !== 'jira' || !jiraProjectKey) {
            setJiraEpics([]);
            setJiraSelectedEpicKeys([]);
            return;
        }
        setJiraSelectedEpicKeys([]);
        void loadJiraEpics(jiraProjectKey);
    }, [projectSource, jiraProjectKey, loadJiraEpics]);

    function toggleJiraEpic(epicKey: string) {
        setJiraSelectedEpicKeys((prev) =>
            prev.includes(epicKey) ? prev.filter((k) => k !== epicKey) : [...prev, epicKey],
        );
    }

    function selectAllJiraEpics() {
        setJiraSelectedEpicKeys(jiraEpics.map((e) => e.key));
    }

    function clearAllJiraEpics() {
        setJiraSelectedEpicKeys([]);
    }

    function handleNewAssessment() {
        reset();
        clearProgress();
        setProjectSource('manual');
        setJiraProjectKey('');
        setJiraSelectedEpicKeys([]);
        setJiraProjects([]);
        setJiraEpics([]);
        setJiraLoadError(null);
        if (excelInputRef.current) excelInputRef.current.value = '';
        if (prdInputRef.current) prdInputRef.current.value = '';
    }

    async function handleExcelFileChange(file: File) {
        try {
            const content = await readFileAsBase64(file);
            addAttachment({ name: file.name, size: file.size, type: 'excel', content });
        } catch {
            toast({ title: 'File read error', description: `Could not read ${file.name}`, variant: 'destructive' });
        }
    }

    async function handlePrdFiles(files: FileList | File[]) {
        setPrdProcessing(true);
        try {
            for (const file of Array.from(files)) {
                const doc = await readDocFileContent(file);
                if (!doc.content) {
                    toast({
                        title: 'Upload failed',
                        description: `Could not read ${file.name}`,
                        variant: 'destructive',
                    });
                    continue;
                }
                addAttachment({ name: doc.name, size: doc.size, type: 'prd', content: doc.content });
            }
        } catch {
            toast({ title: 'Upload failed', description: 'Could not read one or more PRD files.', variant: 'destructive' });
        } finally {
            setPrdProcessing(false);
        }
    }

    function handleDrop(e: React.DragEvent, type: 'excel' | 'prd') {
        e.preventDefault();
        setDragOver(null);
        const files = e.dataTransfer.files;
        if (!files.length) return;
        if (type === 'excel') {
            void handleExcelFileChange(files[0]);
            return;
        }
        void handlePrdFiles(files);
    }

    async function handleSubmit(e: React.FormEvent) {
        e.preventDefault();

        const isJira = projectSource === 'jira';
        if (isJira) {
            if (!showJiraAuth) {
                toast({ title: 'Jira not connected', description: 'Sign in with Atlassian from the login page.', variant: 'destructive' });
                return;
            }
            if (!jiraProjectKey) {
                toast({ title: 'Jira project required', variant: 'destructive' });
                return;
            }
            if (jiraSelectedEpicKeys.length === 0) {
                toast({ title: 'Select at least one epic', variant: 'destructive' });
                return;
            }
        } else {
            if (!form.projectName.trim()) { toast({ title: 'Project name required', variant: 'destructive' }); return; }
            if (!excelAttachment?.content) { toast({ title: 'Excel file required', description: 'Upload a spreadsheet with user stories.', variant: 'destructive' }); return; }
        }

        const estimatedBytes = estimateAttachmentPayloadBytes(
            isJira
                ? [...prdAttachments.map((a) => a.content), form.description]
                : [
                    excelAttachment!.content,
                    ...prdAttachments.map((a) => a.content),
                    form.projectName,
                    form.description,
                ],
        );
        if (estimatedBytes > MAX_UPLOAD_PAYLOAD_MB * 1024 * 1024) {
            toast({
                title: 'Upload too large',
                description: `Total upload size (~${Math.round(estimatedBytes / 1024 / 1024)}MB) exceeds the ${MAX_UPLOAD_PAYLOAD_MB}MB limit. Please reduce file sizes.`,
                variant: 'destructive',
            });
            return;
        }

        setIsAnalyzing(true);
        setAnalysisError(null);
        clearProgress();

        try {
            const encodedPrdAttachments = prdAttachments
                .filter((a) => a.content)
                .map((a) => ({
                    name: a.name,
                    content: encodeDocContentForApi(a.content!),
                }));

            const selectedJiraProject = jiraProjects.find((p) => p.key === jiraProjectKey);
            const jiraProjectLabel = selectedJiraProject
                ? `${selectedJiraProject.key} — ${selectedJiraProject.name}`
                : jiraProjectKey;

            const requestBody = isJira
                ? {
                    projectName: jiraProjectLabel,
                    domain: form.domain,
                    platform: form.platform,
                    description: form.description,
                    jiraProjectKey,
                    jiraEpicKeys: jiraSelectedEpicKeys,
                    jiraEpics: jiraEpics
                        .filter((epic) => jiraSelectedEpicKeys.includes(epic.key))
                        .map((epic) => ({ key: epic.key, name: epic.name })),
                    prdAttachments: encodedPrdAttachments,
                    prdContent: encodedPrdAttachments.length === 1 ? encodedPrdAttachments[0].content : null,
                    prdName: encodedPrdAttachments.length === 1 ? encodedPrdAttachments[0].name : null,
                }
                : {
                    projectName: form.projectName,
                    domain: form.domain,
                    platform: form.platform,
                    description: form.description,
                    excelContent: encodeDocContentForApi(excelAttachment!.content!),
                    excelName: excelAttachment!.name,
                    prdAttachments: encodedPrdAttachments,
                    prdContent: encodedPrdAttachments.length === 1 ? encodedPrdAttachments[0].content : null,
                    prdName: encodedPrdAttachments.length === 1 ? encodedPrdAttachments[0].name : null,
                };

            const res = await fetch('/api/usqa/assess', apiFetchInit({
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(requestBody),
            }));

            if (!res.ok) {
                const errText = await res.text().catch(() => res.statusText);
                let message = errText || `Server error ${res.status}`;
                try {
                    const parsed = JSON.parse(errText);
                    if (parsed?.message) message = parsed.message;
                    else if (parsed?.detail) message = String(parsed.detail);
                } catch {
                    /* use raw text */
                }
                throw new Error(message);
            }

            if (!res.body) throw new Error('No response body from server');

            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            let gotResult = false;
            let streamError: string | null = null;

            const handleEvent = (event: {
                type: string;
                message?: string;
                percent?: number;
                data?: unknown;
                stories?: { storyId: string; storyTitle: string; epicTitle: string }[];
                phase?: string;
                storyId?: string;
                storyTitle?: string;
                epicTitle?: string;
            }) => {
                if (event.type === 'progress') {
                    addProgressStep({ message: event.message ?? '', percent: event.percent ?? 0 });
                } else if (event.type === 'stories_preview' && event.stories?.length) {
                    setStreamingStories(
                        event.stories.map((s) => ({
                            storyId: s.storyId,
                            storyTitle: s.storyTitle,
                            epicTitle: s.epicTitle,
                            phase: 'pending' as const,
                        })),
                    );
                } else if (event.type === 'story' && event.storyId) {
                    updateStreamingStory(event.storyId, {
                        phase: event.phase === 'done' ? 'done' : 'reading',
                        storyTitle: event.storyTitle,
                        epicTitle: event.epicTitle,
                    });
                } else if (event.type === 'result') {
                    setResult(event.data as USQAAssessmentResult);
                    gotResult = true;
                } else if (event.type === 'error') {
                    streamError = event.message ?? 'Assessment failed';
                    setAnalysisError(streamError);
                }
            };

            while (true) {
                const { done, value } = await reader.read();
                if (value) {
                    buffer += decoder.decode(value, { stream: !done });
                }
                if (done) {
                    buffer += decoder.decode();
                    flushSseBuffer(buffer, handleEvent);
                    break;
                }
                buffer = consumeSseBuffer(buffer, handleEvent);
            }

            if (streamError) {
                toast({ title: 'Assessment failed', description: streamError, variant: 'destructive' });
            } else if (!gotResult) {
                setAnalysisError('Assessment completed but no result was returned. Please retry.');
            }
        } catch (err: any) {
            const message = err.message || 'An unexpected error occurred';
            setAnalysisError(message);
            toast({ title: 'Assessment failed', description: message, variant: 'destructive' });
        } finally {
            setIsAnalyzing(false);
            if (!useUSQAStore.getState().result) {
                clearProgress();
            }
        }
    }

    const excelReady = Boolean(excelAttachment?.content);
    const manualSubmitReady = Boolean(form.projectName.trim() && excelReady);
    const jiraSubmitReady = Boolean(showJiraAuth && jiraProjectKey && jiraSelectedEpicKeys.length > 0);
    const submitReady = projectSource === 'manual' ? manualSubmitReady : jiraSubmitReady;

    // Progress view — only while a run is actively in flight
    if (isAnalyzing) {
        return (
            <div className="space-y-6 animate-in fade-in duration-300 max-w-2xl mx-auto">
                <div className="text-center">
                    <h2 className="text-xl font-semibold">Analysing User Stories</h2>
                    <p className="text-sm text-muted-foreground mt-1">
                        AI is reading each story across 5 quality dimensions…
                    </p>
                </div>

                <Card className="border-border/60 bg-card/40 backdrop-blur-sm">
                    <CardContent className="pt-6">
                        <StoryStreamPanel />
                    </CardContent>
                </Card>

                {analysisError && (
                    <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <div className="flex-1">
                            <p className="font-medium">Assessment failed</p>
                            <p className="text-xs mt-0.5">{analysisError}</p>
                        </div>
                        <Button type="button" variant="outline" size="sm" className="shrink-0 gap-1.5" onClick={handleNewAssessment}>
                            <RotateCcw className="w-3.5 h-3.5" /> Start over
                        </Button>
                    </div>
                )}
            </div>
        );
    }

    const hasPriorSession =
        form.projectName.trim() ||
        form.description.trim() ||
        attachments.length > 0 ||
        Boolean(analysisError);

    return (
        <form onSubmit={handleSubmit} className="space-y-6 animate-in fade-in duration-300">
            <div className="flex items-start justify-between gap-4">
                <div>
                    <h2 className="text-xl font-semibold">User Story Quality Assessment</h2>
                    <p className="text-sm text-muted-foreground mt-1">Upload your user stories spreadsheet and let AI evaluate quality across 5 dimensions.</p>
                </div>
                {hasPriorSession && (
                    <Button type="button" variant="outline" size="sm" className="gap-2 shrink-0" onClick={handleNewAssessment}>
                        <RotateCcw className="w-4 h-4" /> New Assessment
                    </Button>
                )}
            </div>

            {analysisError && (
                <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="flex-1">
                        <p className="font-medium">Assessment failed</p>
                        <p className="text-xs mt-0.5">{analysisError}</p>
                    </div>
                </div>
            )}

            {/* ── Project Source Selector ───────────────────────────────────────── */}
            <div className="grid grid-cols-2 gap-3">
                <button
                    type="button"
                    onClick={() => setProjectSource('manual')}
                    className={`flex items-center gap-3 rounded-lg border p-4 text-left transition-colors ${projectSource === 'manual'
                            ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                            : 'border-border hover:border-primary/40 hover:bg-muted/20'
                        }`}
                >
                    <FolderKanban className={`w-5 h-5 shrink-0 ${projectSource === 'manual' ? 'text-primary' : 'text-muted-foreground'}`} />
                    <div>
                        <p className="text-sm font-medium">External / Manual</p>
                        <p className="text-xs text-muted-foreground">Upload stories from any source</p>
                    </div>
                    {projectSource === 'manual' && <ChevronRight className="w-4 h-4 ml-auto text-primary" />}
                </button>

                <button
                    type="button"
                    onClick={() => setProjectSource('jira')}
                    className={`flex items-center gap-3 rounded-lg border p-4 text-left transition-colors relative overflow-hidden ${projectSource === 'jira'
                            ? 'border-blue-500/60 bg-blue-500/5 ring-1 ring-blue-500/30'
                            : 'border-border hover:border-blue-500/40 hover:bg-muted/20'
                        }`}
                >
                    <Boxes className={`w-5 h-5 shrink-0 ${projectSource === 'jira' ? 'text-blue-400' : 'text-muted-foreground'}`} />
                    <div>
                        <p className="text-sm font-medium flex items-center gap-2">
                            Jira Project
                        </p>
                        <p className="text-xs text-muted-foreground">Fetch epics &amp; stories from Jira</p>
                    </div>
                    {projectSource === 'jira' && <ChevronRight className="w-4 h-4 ml-auto text-blue-400" />}
                </button>
            </div>

            {/* ── Jira placeholder panel ──────────────────────────────────────────── */}
            {projectSource === 'jira' && (
                <Card className="border-blue-500/20 bg-blue-500/5">
                    <CardHeader>
                        <CardTitle className="text-sm flex items-center gap-2 text-blue-400">
                            <Boxes className="w-4 h-4" />
                            Jira Integration
                            {showJiraAuth && (
                                <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/20 ml-1">
                                    Connected
                                </span>
                            )}
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        {!showJiraAuth ? (
                            <p className="text-xs text-muted-foreground">
                                Sign in with your Atlassian account from the login page to load Jira projects here.
                            </p>
                        ) : (
                            <>
                                <p className="text-xs text-muted-foreground">
                                    Select a Jira project to load its epics from your connected account.
                                    {jiraSiteUrl ? (
                                        <span className="block mt-1 font-mono text-foreground/80">{jiraSiteUrl}</span>
                                    ) : null}
                                </p>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                    <div className="space-y-1.5">
                                        <Label className="text-muted-foreground">Jira Project</Label>
                                        <Select
                                            value={jiraProjectKey || undefined}
                                            onValueChange={setJiraProjectKey}
                                            disabled={jiraProjectsLoading}
                                        >
                                            <SelectTrigger>
                                                <SelectValue
                                                    placeholder={
                                                        jiraProjectsLoading
                                                            ? 'Loading projects…'
                                                            : 'Select a Jira project'
                                                    }
                                                />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {jiraProjects.map((p) => (
                                                    <SelectItem key={p.key} value={p.key}>
                                                        {p.key} — {p.name}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label className="text-muted-foreground">Epics</Label>
                                        <Popover>
                                            <PopoverTrigger asChild>
                                                <button
                                                    type="button"
                                                    disabled={!jiraProjectKey || jiraEpicsLoading}
                                                    className={cn(
                                                        'flex h-9 w-full items-center justify-between rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm',
                                                        'ring-offset-background focus:outline-none focus:ring-1 focus:ring-ring',
                                                        'disabled:cursor-not-allowed disabled:opacity-50',
                                                    )}
                                                >
                                                    <span className="truncate text-left text-muted-foreground">
                                                        {!jiraProjectKey
                                                            ? '— select a project first —'
                                                            : jiraEpicsLoading
                                                              ? 'Loading epics…'
                                                              : jiraSelectedEpicKeys.length === 0
                                                                ? 'Select epics'
                                                                : `${jiraSelectedEpicKeys.length} selected`}
                                                    </span>
                                                    <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
                                                </button>
                                            </PopoverTrigger>
                                            <PopoverContent
                                                className="w-[var(--radix-popover-trigger-width)] p-0"
                                                align="start"
                                            >
                                                <div className="flex items-center gap-1 border-b border-border px-2 py-1.5">
                                                    <Button
                                                        type="button"
                                                        variant="ghost"
                                                        size="sm"
                                                        className="h-6 px-2 text-[11px]"
                                                        disabled={jiraEpics.length === 0}
                                                        onClick={selectAllJiraEpics}
                                                    >
                                                        Select all
                                                    </Button>
                                                    <Button
                                                        type="button"
                                                        variant="ghost"
                                                        size="sm"
                                                        className="h-6 px-2 text-[11px]"
                                                        disabled={jiraSelectedEpicKeys.length === 0}
                                                        onClick={clearAllJiraEpics}
                                                    >
                                                        Clear all
                                                    </Button>
                                                </div>
                                                <div className="max-h-[180px] overflow-y-auto p-1">
                                                    {jiraEpics.length === 0 ? (
                                                        <p className="px-2 py-3 text-xs text-muted-foreground text-center">
                                                            No epics found
                                                        </p>
                                                    ) : (
                                                        jiraEpics.map((epic) => {
                                                            const checked = jiraSelectedEpicKeys.includes(epic.key);
                                                            return (
                                                                <label
                                                                    key={epic.key}
                                                                    className={cn(
                                                                        'flex items-center gap-2 rounded-sm px-2 py-1.5 cursor-pointer hover:bg-muted/40 text-xs',
                                                                        checked && 'bg-primary/5',
                                                                    )}
                                                                >
                                                                    <Checkbox
                                                                        checked={checked}
                                                                        onCheckedChange={() => toggleJiraEpic(epic.key)}
                                                                        className="h-3.5 w-3.5"
                                                                    />
                                                                    <span className="min-w-0 truncate">
                                                                        <span className="font-mono text-muted-foreground">
                                                                            {epic.key}
                                                                        </span>
                                                                        {' — '}
                                                                        {epic.name}
                                                                    </span>
                                                                </label>
                                                            );
                                                        })
                                                    )}
                                                </div>
                                            </PopoverContent>
                                        </Popover>
                                    </div>
                                </div>
                                {jiraLoadError && (
                                    <p className="text-xs text-destructive">{jiraLoadError}</p>
                                )}
                            </>
                        )}
                    </CardContent>
                </Card>
            )}

            {projectSource === 'manual' && (
            <Card>
                <CardHeader><CardTitle className="text-sm">Project Details</CardTitle></CardHeader>
                <CardContent className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="space-y-1.5">
                            <Label>Project Name <span className="text-destructive">*</span></Label>
                            <Input value={form.projectName} onChange={(e) => updateForm({ projectName: e.target.value })} placeholder="e.g. E-commerce Platform" />
                        </div>
                        <div className="space-y-1.5">
                            <Label>Domain</Label>
                            <Select value={form.domain} onValueChange={(v) => updateForm({ domain: v })}>
                                <SelectTrigger><SelectValue placeholder="Select domain" /></SelectTrigger>
                                <SelectContent>
                                    {DOMAIN_OPTIONS.map((d) => <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>)}
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-1.5">
                            <Label>Platform</Label>
                            <Select value={form.platform} onValueChange={(v) => updateForm({ platform: v })}>
                                <SelectTrigger><SelectValue placeholder="Select platform" /></SelectTrigger>
                                <SelectContent>
                                    {PLATFORM_OPTIONS.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}
                                </SelectContent>
                            </Select>
                        </div>
                    </div>
                    <div className="space-y-1.5">
                        <Label>Description <span className="text-xs text-muted-foreground">(optional)</span></Label>
                        <Textarea value={form.description} onChange={(e) => updateForm({ description: e.target.value })} placeholder="Brief description of the project…" rows={3} />
                    </div>
                </CardContent>
            </Card>
            )}

            {projectSource === 'manual' && (
            <Card>
                <CardHeader>
                    <CardTitle className="text-sm flex items-center gap-2">
                        <FileSpreadsheet className="w-4 h-4 text-green-500" />
                        User Stories Spreadsheet <span className="text-destructive">*</span>
                    </CardTitle>
                </CardHeader>
                <CardContent>
                    {excelAttachment ? (
                        <div className="flex items-center gap-3 p-3 rounded-md border border-border bg-muted/20">
                            <FileSpreadsheet className="w-5 h-5 text-green-500 shrink-0" />
                            <div className="flex-1 min-w-0">
                                <p className="text-sm font-medium truncate">{excelAttachment.name}</p>
                                {excelAttachment.size && <p className="text-xs text-muted-foreground">{(excelAttachment.size / 1024).toFixed(1)} KB</p>}
                            </div>
                            <Button type="button" variant="ghost" size="icon" onClick={() => removeAttachment(excelAttachment.name)}>
                                <X className="w-4 h-4" />
                            </Button>
                        </div>
                    ) : (
                        <div
                            onClick={() => excelInputRef.current?.click()}
                            onDragOver={(e) => { e.preventDefault(); setDragOver('excel'); }}
                            onDragLeave={() => setDragOver(null)}
                            onDrop={(e) => handleDrop(e, 'excel')}
                            className={`border-2 border-dashed rounded-lg p-8 text-center cursor-pointer transition-colors ${dragOver === 'excel' ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/50 hover:bg-muted/20'}`}
                        >
                            <Upload className="w-8 h-8 mx-auto mb-2 text-muted-foreground" />
                            <p className="text-sm font-medium">Click to upload or drag & drop</p>
                            <p className="text-xs text-muted-foreground mt-1">Excel (.xlsx, .xls) or CSV</p>
                            <input ref={excelInputRef} type="file" accept=".xlsx,.xls,.csv" className="hidden"
                                onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleExcelFileChange(f); e.target.value = ''; }} />
                        </div>
                    )}
                    <p className="text-xs text-muted-foreground mt-2">Expected columns: Story ID, Epic ID, Title, As A, I Want, So That, Acceptance Criteria</p>
                </CardContent>
            </Card>
            )}

            {/* PRD Upload */}
            <Card>
                <CardHeader>
                    <CardTitle className="text-sm flex items-center gap-2">
                        <FileText className="w-4 h-4 text-blue-400" />
                        PRD Document <Badge variant="outline" className="text-xs">Optional</Badge>
                    </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                    {prdAttachments.length > 0 && (
                        <ul className="space-y-2">
                            {prdAttachments.map((prdAttachment) => (
                                <li
                                    key={prdAttachment.name}
                                    className="flex items-center gap-3 p-3 rounded-md border border-border bg-muted/20"
                                >
                                    <FileText className="w-5 h-5 text-blue-400 shrink-0" />
                                    <div className="flex-1 min-w-0">
                                        <p className="text-sm font-medium truncate">{prdAttachment.name}</p>
                                        {prdAttachment.size && (
                                            <p className="text-xs text-muted-foreground">
                                                {(prdAttachment.size / 1024).toFixed(1)} KB
                                            </p>
                                        )}
                                    </div>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        onClick={() => removeAttachment(prdAttachment.name)}
                                    >
                                        <X className="w-4 h-4" />
                                    </Button>
                                </li>
                            ))}
                        </ul>
                    )}

                    <div
                        onClick={() => !prdProcessing && prdInputRef.current?.click()}
                        onDragOver={(e) => { e.preventDefault(); setDragOver('prd'); }}
                        onDragLeave={() => setDragOver(null)}
                        onDrop={(e) => handleDrop(e, 'prd')}
                        className={`border-2 border-dashed rounded-lg p-6 text-center cursor-pointer transition-colors ${dragOver === 'prd' ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/50 hover:bg-muted/20'} ${prdProcessing ? 'opacity-60 pointer-events-none' : ''}`}
                    >
                        <Upload className="w-6 h-6 mx-auto mb-2 text-muted-foreground" />
                        <p className="text-sm font-medium">
                            {prdAttachments.length > 0 ? 'Add more PRD documents' : 'Upload PRD for alignment scoring'}
                        </p>
                        <p className="text-xs text-muted-foreground mt-1">{UPLOAD_DOC_LABEL}</p>
                        {prdProcessing && (
                            <p className="text-xs text-muted-foreground mt-2">Processing documents…</p>
                        )}
                        <input
                            ref={prdInputRef}
                            type="file"
                            multiple
                            accept={UPLOAD_DOC_ACCEPT}
                            className="hidden"
                            disabled={prdProcessing}
                            onChange={(e) => {
                                const files = e.target.files;
                                if (files?.length) void handlePrdFiles(files);
                                e.target.value = '';
                            }}
                        />
                    </div>
                </CardContent>
            </Card>

            <Button type="submit" size="lg" className="w-full gap-2" disabled={!submitReady || isAnalyzing}>
                <PlayCircle className="w-4 h-4" /> Run Quality Assessment
            </Button>
        </form>
    );
}
