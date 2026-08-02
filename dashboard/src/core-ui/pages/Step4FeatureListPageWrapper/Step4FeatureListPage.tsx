import React, { useState } from 'react';
import { useLocation } from 'wouter';
import { useWizardStore } from '@/core-api/redux/wizardStore';
import { useOrchestrationStore } from '@/core-api/redux/orchestrationStore';
import { useProject } from '@/core-ui/hooks/useProject';
import { useScopeCreepContext } from '@/core-ui/hooks/useScopeCreepContext';
import { useWorkflowStepBusy } from '@/core-ui/hooks/useWorkflowStepBusy';
import { filterByScopeCreepTab } from '@/core-ui/utils/scopeCreepUtils';
import { ScopeCreepFilterTabs } from '@/core-ui/components/molecules/scope-creep/ScopeCreepFilterTabs';
import { IncrementalBadge } from '@/core-ui/components/molecules/scope-creep/IncrementalBadge';
import { BaselineBadge } from '@/core-ui/components/molecules/scope-creep/BaselineBadge';
import { useToast } from '@/core-ui/hooks/use-toast';
import { Button } from '@/core-ui/components/atoms/ui/button';
import { Input } from '@/core-ui/components/atoms/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/core-ui/components/atoms/ui/table';
import { Card, CardContent } from '@/core-ui/components/atoms/ui/card';
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Layers,
  Box,
  Plus,
  Trash2,
  Pencil,
  Check,
  X,
  Loader2,
  Sparkles,
} from 'lucide-react';
import { apiRequest } from '@/core-api/api/queryClient';
import { EpicDefinitionDisplay } from '@/core-ui/utils/epicDefinitionDisplay';
import type { ScopeCreepFilter } from '@/core-ui/utils/scopeCreepUtils';

export default function Step4_FeatureList() {
  const { isScopeCreepMode, baselineSets } = useScopeCreepContext();
  const showScopeCreepUi = isScopeCreepMode;
  const [epicTab, setEpicTab] = useState<ScopeCreepFilter>('all');
  const { setStep, setLoadingOperation } = useWizardStore();
  const isGenerating = useWizardStore((state) => state.loadingOperations['generate-stories'] || false);
  const { project, runPipeline, updateProject } = useProject();
  const { toast } = useToast();

  const [expandedEpics, setExpandedEpics] = useState<Record<string, boolean>>({});
  /** Epic definition / numbered description — hidden until user opens the row below the epic heading */
  const [epicDescOpen, setEpicDescOpen] = useState<Record<string, boolean>>({});

  // Inline editing
  const [editingFeature, setEditingFeature] = useState<{ epicId: string; featureId: string } | null>(null);
  const [editValue, setEditValue] = useState('');
  const [addingToEpic, setAddingToEpic] = useState<string | null>(null);
  const [newFeatureName, setNewFeatureName] = useState('');
  const [isGeneratingTitle, setIsGeneratingTitle] = useState(false);
  const [aiGenerated, setAiGenerated] = useState(false);

  useWorkflowStepBusy(
    isGenerating || runPipeline.isPending || isGeneratingTitle || updateProject.isPending
  );

  const epics = project?.epics || [];
  const visibleEpics = showScopeCreepUi
    ? filterByScopeCreepTab(epics, epicTab, (e) => e.id, baselineSets.epics)
    : epics;
  const newEpicCount = epics.filter((e) => !baselineSets.epics.has(e.id)).length;
  const existingEpicCount = epics.length - newEpicCount;

  // Expand
  const toggleExpand = (id: string) => setExpandedEpics((prev) => ({ ...prev, [id]: !prev[id] }));

  const toggleEpicDescription = (id: string) => {
    setEpicDescOpen((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // Feature CRUD
  const confirmAddFeature = async (epicId: string) => {
    if (!newFeatureName.trim()) return;
    const updatedEpics = epics.map((epic) => {
      if (epic.id === epicId) {
        return {
          ...epic,
          features: [...(epic.features || []), { id: `feat-${epicId}-${Date.now()}`, name: newFeatureName.trim() }],
        };
      }
      return epic;
    });
    try {
      await updateProject.mutateAsync({ epics: updatedEpics });
      setAddingToEpic(null);
      setNewFeatureName('');
      setAiGenerated(false);
    } catch (err) {
      console.error('Failed to add feature:', err);
    }
  };

  // AI-powered title generation
  const handleGenerateTitle = async (epicId: string) => {
    if (!newFeatureName.trim()) return;
    const projectId = useWizardStore.getState().projectId;
    if (!projectId) return;

    setIsGeneratingTitle(true);
    try {
      const res = await apiRequest('POST', `/api/projects/${projectId}/generate-feature-title`, {
        epicId,
        userDescription: newFeatureName.trim(),
      });
      const data = await res.json();
      if (data.featureTitle) {
        setNewFeatureName(data.featureTitle);
        setAiGenerated(true);
      }
    } catch (err) {
      console.error('Failed to generate feature title:', err);
      // On failure, keep user's text so they can use it as-is or retry
    } finally {
      setIsGeneratingTitle(false);
    }
  };

  const confirmEditFeature = async () => {
    if (!editingFeature || !editValue.trim()) return;
    const updatedEpics = epics.map((epic) => {
      if (epic.id === editingFeature.epicId) {
        return {
          ...epic,
          features: epic.features.map((f: any) => {
            const fid = typeof f === 'object' ? f.id : f;
            return fid === editingFeature.featureId ? { id: fid, name: editValue.trim() } : f;
          }),
        };
      }
      return epic;
    });
    try {
      await updateProject.mutateAsync({ epics: updatedEpics });
      setEditingFeature(null);
      setEditValue('');
    } catch (err) {
      console.error('Failed to edit feature:', err);
    }
  };

  const deleteFeature = async (epicId: string, featureId: string) => {
    const updatedEpics = epics.map((epic) => {
      if (epic.id === epicId) {
        return { ...epic, features: epic.features.filter((f: any) => (typeof f === 'object' ? f.id : f) !== featureId) };
      }
      return epic;
    });
    try {
      await updateProject.mutateAsync({ epics: updatedEpics });
    } catch (err) {
      console.error('Failed to delete feature:', err);
    }
  };

  // Generate stories for all epics
  const handleContinue = async () => {
    setLoadingOperation('generate-stories', true);
    try {
      const store = useOrchestrationStore.getState();
      const runId = store.ensureRun();

      store.addEvent({ runId, type: 'AGENT_STARTED', agentId: 'stories', timestamp: new Date().toISOString(), message: 'Generating user stories for all epics...' });
      await runPipeline.mutateAsync({ step: 'stories' });
      store.addEvent({ runId, type: 'AGENT_COMPLETED', agentId: 'stories', timestamp: new Date().toISOString(), message: 'User stories generated.' });
      setStep(5);
    } catch (err: any) {
      console.error('Story generation failed:', err);
      const _store = useOrchestrationStore.getState();
      const _runId = _store.ensureRun();
      _store.addEvent({ runId: _runId, type: 'RUN_FAILED', agentId: 'stories', timestamp: new Date().toISOString(), message: err?.message || 'Story generation failed' });
      const isNotFound = err?.status === 404 || err?.message?.toLowerCase().includes('not found');
      const isTimeout = err?.message?.toLowerCase().includes('timed out');
      toast({
        title: isNotFound ? 'Project not found' : isTimeout ? 'Request timed out' : 'Story generation failed',
        description: isNotFound
          ? 'Please start a new project.'
          : isTimeout
            ? 'The Story Generator agent may be slow to start. Please try again in a moment.'
            : err?.message || 'Please try again.',
        variant: 'destructive',
      });
    } finally {
      setLoadingOperation('generate-stories', false);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <p className="text-sm text-muted-foreground" data-testid="text-step-title">
            {showScopeCreepUi
              ? 'Review epics — Existing items are from the published baseline; New items were added in this session.'
              : 'Review generated epics before creating user stories.'}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-sm text-muted-foreground">
            <span className="font-semibold text-foreground">{epics.length}</span> Epics
          </div>
        </div>
      </div>

      {showScopeCreepUi && (
        <ScopeCreepFilterTabs
          value={epicTab}
          onChange={setEpicTab}
          newCount={newEpicCount}
          existingCount={existingEpicCount}
        />
      )}

      {/* Epic Table */}
      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/30">
                <TableHead className="w-[40px]"></TableHead>
                <TableHead>Epic Name</TableHead>
                <TableHead className="w-[110px] text-center">User Stories</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleEpics.map((epic) => {
                const isExpanded = !!expandedEpics[epic.id];
                const storyCount = epic.features?.length || 0;
                const isBaselineEpic = showScopeCreepUi && baselineSets.epics.has(epic.id);

                return (
                  <React.Fragment key={epic.id}>
                    {/* Epic row */}
                    <TableRow
                      className={`cursor-pointer transition-colors hover:bg-muted/30 ${
                        showScopeCreepUi && !isBaselineEpic ? 'border-l-2 border-l-green-500/40' : ''
                      }`}
                      data-testid={`row-epic-${epic.id}`}
                    >
                      <TableCell onClick={() => toggleExpand(epic.id)}>
                        {isExpanded ? (
                          <ChevronDown className="w-4 h-4 text-muted-foreground" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-muted-foreground" />
                        )}
                      </TableCell>
                      <TableCell onClick={() => toggleExpand(epic.id)}>
                        <div className="flex items-center gap-2">
                          <Layers className="w-4 h-4 text-primary" />
                          <span className="font-semibold">{epic.name}</span>
                          {showScopeCreepUi && (isBaselineEpic ? <BaselineBadge /> : <IncrementalBadge />)}
                        </div>
                      </TableCell>
                      <TableCell className="text-center">
                        <span className="text-xs font-mono">{storyCount}</span>
                      </TableCell>
                    </TableRow>

                    {/* Expanded features */}
                    {isExpanded && (
                      <TableRow className="bg-muted/10">
                        <TableCell colSpan={3} className="p-0">
                          <div className="pl-16 pr-4 py-3 space-y-3 border-l-2 border-primary/20 ml-6">
                            {/* Epic definition — collapsed by default; chevron toggles visibility only */}
                            {epic.epic_definition && (
                              <div className="space-y-2">
                                <button
                                  type="button"
                                  className="flex w-full items-center gap-2 rounded-md border border-primary/15 bg-primary/5 px-3 py-2 text-left text-xs font-semibold text-primary transition-colors hover:bg-primary/10"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleEpicDescription(epic.id);
                                  }}
                                  aria-expanded={!!epicDescOpen[epic.id]}
                                >
                                  {epicDescOpen[epic.id] ? (
                                    <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
                                  ) : (
                                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                                  )}
                                  Epic description
                                </button>
                                {epicDescOpen[epic.id] ? (
                                  <EpicDefinitionDisplay definition={epic.epic_definition} />
                                ) : null}
                              </div>
                            )}
                            
                            {/* Features List */}
                            <div className="space-y-1.5">
                              {epic.features?.map((feature, idx) => {
                                const fid = typeof feature === 'object' ? feature.id : `feat-${epic.id}-${idx}`;
                                const fname = typeof feature === 'object' ? feature.name : String(feature);
                                const isEditing = editingFeature?.epicId === epic.id && editingFeature?.featureId === fid;

                                return (
                                  <div
                                    key={fid}
                                    className="flex items-center gap-2.5 px-3 py-2 rounded-md bg-background/60 hover:bg-background/90 transition-colors group"
                                  >
                                    <Box className="w-3.5 h-3.5 text-muted-foreground/60" />
                                    {isEditing ? (
                                      <>
                                        <Input
                                          value={editValue}
                                          onChange={(e) => setEditValue(e.target.value)}
                                          className="flex-1 h-7 text-sm"
                                          autoFocus
                                          onKeyDown={(e) => {
                                            if (e.key === 'Enter') confirmEditFeature();
                                            if (e.key === 'Escape') { setEditingFeature(null); setEditValue(''); }
                                          }}
                                        />
                                        <Button variant="ghost" size="sm" className="h-6 w-6 p-0 text-green-500" onClick={confirmEditFeature}>
                                          <Check className="w-3 h-3" />
                                        </Button>
                                        <Button variant="ghost" size="sm" className="h-6 w-6 p-0" onClick={() => { setEditingFeature(null); setEditValue(''); }}>
                                          <X className="w-3 h-3" />
                                        </Button>
                                      </>
                                    ) : (
                                      <>
                                        <span className="text-sm flex-1">{fname}</span>
                                        <div className="flex gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                                          <Button
                                            variant="ghost"
                                            size="sm"
                                            className="h-6 w-6 p-0 text-muted-foreground hover:text-primary"
                                            disabled={isGenerating}
                                            onClick={() => { setEditingFeature({ epicId: epic.id, featureId: fid }); setEditValue(fname); }}
                                          >
                                            <Pencil className="w-3 h-3" />
                                          </Button>
                                          <Button
                                            variant="ghost"
                                            size="sm"
                                            className="h-6 w-6 p-0 text-muted-foreground hover:text-red-500"
                                            disabled={isGenerating}
                                            onClick={() => deleteFeature(epic.id, fid)}
                                          >
                                            <Trash2 className="w-3 h-3" />
                                          </Button>
                                        </div>
                                      </>
                                    )}
                                  </div>
                                );
                              })}
                            </div>

                            {/* Add feature inline */}
                            {addingToEpic === epic.id ? (
                              <div className="space-y-2">
                                <div className="flex items-center gap-2.5 px-3 py-2 rounded-md bg-primary/5 border border-primary/20">
                                  {isGeneratingTitle ? (
                                    <Loader2 className="w-3.5 h-3.5 text-primary animate-spin" />
                                  ) : (
                                    <Plus className="w-3.5 h-3.5 text-primary" />
                                  )}
                                  <Input
                                    value={newFeatureName}
                                    onChange={(e) => { setNewFeatureName(e.target.value); setAiGenerated(false); }}
                                    placeholder={aiGenerated ? 'AI-generated title — edit or confirm' : 'Describe what you want...'}
                                    className="flex-1 h-7 text-sm"
                                    autoFocus
                                    disabled={isGeneratingTitle}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        if (aiGenerated) {
                                          confirmAddFeature(epic.id);
                                        } else if (newFeatureName.trim()) {
                                          handleGenerateTitle(epic.id);
                                        }
                                      }
                                      if (e.key === 'Escape') { setAddingToEpic(null); setNewFeatureName(''); setAiGenerated(false); }
                                    }}
                                  />
                                  {!aiGenerated ? (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-6 px-2 text-xs gap-1 text-primary hover:text-primary"
                                      disabled={!newFeatureName.trim() || isGeneratingTitle}
                                      onClick={() => handleGenerateTitle(epic.id)}
                                      title="Generate AI title"
                                    >
                                      {isGeneratingTitle ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                                      {isGeneratingTitle ? 'Generating...' : 'Generate'}
                                    </Button>
                                  ) : (
                                    <Button variant="ghost" size="sm" className="h-6 w-6 p-0 text-green-500" onClick={() => confirmAddFeature(epic.id)}>
                                      <Check className="w-3 h-3" />
                                    </Button>
                                  )}
                                  <Button variant="ghost" size="sm" className="h-6 w-6 p-0" onClick={() => { setAddingToEpic(null); setNewFeatureName(''); setAiGenerated(false); }}>
                                    <X className="w-3 h-3" />
                                  </Button>
                                </div>
                                {!aiGenerated && !isGeneratingTitle && (
                                  <p className="text-[10px] text-muted-foreground ml-3">Describe what you need and press Generate — AI will create a proper feature title</p>
                                )}
                              </div>
                            ) : (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 text-xs gap-1 text-muted-foreground hover:text-primary ml-3"
                                disabled={isGenerating}
                                onClick={() => { setAddingToEpic(epic.id); setNewFeatureName(''); setAiGenerated(false); }}
                              >
                                <Plus className="w-3 h-3" /> Add User Story
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    )}
                  </React.Fragment>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Footer */}
      <div className="flex justify-end pt-4">
        <Button
          size="lg"
          onClick={handleContinue}
          disabled={epics.length === 0 || isGenerating}
          className="gap-2"
          data-testid="button-continue"
        >
          {isGenerating ? (
            <><Loader2 className="w-4 h-4 animate-spin" /> Generating Stories...</>
          ) : (
            <>Generate User Stories <ArrowRight className="w-4 h-4" /></>
          )}
        </Button>
      </div>
    </div>
  );
}