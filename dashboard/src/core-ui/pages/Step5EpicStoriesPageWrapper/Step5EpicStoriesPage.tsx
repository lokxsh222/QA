import React, { useState, useMemo } from 'react';
import { useWizardStore } from '@/core-api/redux/wizardStore';
import { useProject } from '@/core-ui/hooks/useProject';
import { useScopeCreepContext } from '@/core-ui/hooks/useScopeCreepContext';
import { useWorkflowStepBusy } from '@/core-ui/hooks/useWorkflowStepBusy';
import { filterByScopeCreepTab, type ScopeCreepFilter } from '@/core-ui/utils/scopeCreepUtils';
import { ScopeCreepFilterTabs } from '@/core-ui/components/molecules/scope-creep/ScopeCreepFilterTabs';
import { IncrementalBadge } from '@/core-ui/components/molecules/scope-creep/IncrementalBadge';
import { BaselineBadge } from '@/core-ui/components/molecules/scope-creep/BaselineBadge';
import { Button } from '@/core-ui/components/atoms/ui/button';
import { Input } from '@/core-ui/components/atoms/ui/input';
import { Badge } from '@/core-ui/components/atoms/ui/badge';
import { CardContent } from '@/core-ui/components/atoms/ui/card';
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  Layers,
  Sparkles,
  Loader2,
  Send,
  X,
  BookOpen,
} from 'lucide-react';
import { storyTypePrefixLabel } from '@/core-ui/utils/storyTypeLabel';

export default function Step5_EpicStories() {
  const { isScopeCreepMode, baselineSets } = useScopeCreepContext();
  const showScopeCreepUi = isScopeCreepMode;
  const [storyTab, setStoryTab] = useState<ScopeCreepFilter>('all');
  const { setStep } = useWizardStore();
  const { project, refineStory } = useProject();

  const [expandedEpics, setExpandedEpics] = useState<Record<string, boolean>>({});
  const [expandedStories, setExpandedStories] = useState<Record<string, boolean>>({});

  // AI Edit per story
  const [aiEditingStory, setAiEditingStory] = useState<string | null>(null);
  const [aiPrompt, setAiPrompt] = useState('');
  const [isAiRefining, setIsAiRefining] = useState(false);

  useWorkflowStepBusy(isAiRefining || refineStory.isPending);

  const epics = project?.epics || [];
  const stories = project?.stories || [];
  const visibleStories = useMemo(
    () =>
      showScopeCreepUi
        ? filterByScopeCreepTab(stories, storyTab, (s) => s.id, baselineSets.stories)
        : stories,
    [showScopeCreepUi, stories, storyTab, baselineSets.stories],
  );
  const newStoryCount = stories.filter((s) => !baselineSets.stories.has(s.id)).length;
  const existingStoryCount = stories.length - newStoryCount;

  // Group stories by epicId
  const storiesByEpic = useMemo(() => {
    const map: Record<string, typeof visibleStories> = {};
    for (const story of visibleStories) {
      const eid = story.epicId || 'unmapped';
      if (!map[eid]) map[eid] = [];
      map[eid].push(story);
    }
    return map;
  }, [visibleStories]);

  const unmappedStories = storiesByEpic['unmapped'] || [];

  const visibleEpics = useMemo(() => {
    if (!showScopeCreepUi) return epics;
    const epicIdsWithStories = new Set(visibleStories.map((s) => s.epicId).filter(Boolean));
    return epics.filter((e) => epicIdsWithStories.has(e.id));
  }, [showScopeCreepUi, epics, visibleStories]);

  const toggleStoryExpand = (id: string) => setExpandedStories((prev) => ({ ...prev, [id]: !prev[id] }));
  const toggleEpicExpand = (id: string) => setExpandedEpics((prev) => ({ ...prev, [id]: !prev[id] }));

  const qualityColor = (q: number) => {
    if (q >= 85) return 'text-green-400 bg-green-500/10 border-green-500/20';
    if (q >= 60) return 'text-yellow-400 bg-yellow-500/10 border-yellow-500/20';
    return 'text-red-400 bg-red-500/10 border-red-500/20';
  };

  const handleAiEditStory = async (storyId: string) => {
    if (!aiPrompt.trim()) return;
    setIsAiRefining(true);
    try {
      await refineStory.mutateAsync({ storyId, prompt: aiPrompt });
    } catch (err) {
      console.error('AI story edit failed:', err);
    } finally {
      setIsAiRefining(false);
      setAiEditingStory(null);
      setAiPrompt('');
    }
  };

  const handleRunUSGovernance = () => {
    setStep(6);
  };

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <p className="text-sm text-muted-foreground" data-testid="text-step-title">
            {showScopeCreepUi
              ? 'Review user stories — Existing items are from the published baseline; New items were added in this session.'
              : 'Review and refine user stories mapped to each epic.'}
          </p>
        </div>
        <div className="flex gap-2">
          <Button onClick={handleRunUSGovernance} className="gap-2" data-testid="button-run-us-governance">
            Run US Governance <ArrowRight className="w-4 h-4" />
          </Button>
        </div>
      </div>

      {showScopeCreepUi && (
        <ScopeCreepFilterTabs
          value={storyTab}
          onChange={setStoryTab}
          newCount={newStoryCount}
          existingCount={existingStoryCount}
        />
      )}

      {/* Collapsible epic groups */}
      <div className="space-y-3">
        {visibleEpics.map((epic) => {
          const epicStories = storiesByEpic[epic.id] || [];
          const isEpicExpanded = !!expandedEpics[epic.id];
          const isBaselineEpic = showScopeCreepUi && baselineSets.epics.has(epic.id);
          return (
            <div
              key={epic.id}
              className={`rounded-xl border overflow-hidden ${
                showScopeCreepUi && !isBaselineEpic ? 'border-green-500/30' : 'border-border'
              }`}
            >
              {/* Epic header */}
              <button
                className="w-full flex items-center gap-3 px-5 py-3.5 bg-muted/20 hover:bg-muted/40 transition-colors text-left"
                onClick={() => toggleEpicExpand(epic.id)}
              >
                {isEpicExpanded
                  ? <ChevronDown className="w-4 h-4 text-primary shrink-0" />
                  : <ChevronRight className="w-4 h-4 text-primary shrink-0" />}
                <Layers className="w-4 h-4 text-primary shrink-0" />
                <span className="font-semibold text-sm flex-1 truncate">{epic.name}</span>
                {showScopeCreepUi && (isBaselineEpic ? <BaselineBadge /> : <IncrementalBadge />)}
                <Badge variant="outline" className="shrink-0 text-[#E8B867] border-[#E8B867]/30">
                  <BookOpen className="w-3 h-3 mr-1" />
                  {epicStories.length} {epicStories.length === 1 ? 'Story' : 'Stories'}
                </Badge>
              </button>

              {/* Story list */}
              {isEpicExpanded && (
                <div className="divide-y divide-border/30">
                  {epicStories.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-8 text-muted-foreground">
                      <BookOpen className="w-8 h-8 mb-2 opacity-20" />
                      <p className="text-sm">No stories for this epic.</p>
                    </div>
                  ) : epicStories.map((story) => {
                    const isExpanded = !!expandedStories[story.id];
                    const isAiEditing = aiEditingStory === story.id;
                    const typePrefix = storyTypePrefixLabel(story.type);
                    const isBaselineStory = showScopeCreepUi && baselineSets.stories.has(story.id);
                    return (
                      <div
                        key={story.id}
                        className={`bg-card ${showScopeCreepUi && !isBaselineStory ? 'border-l-2 border-l-green-500/30' : ''}`}
                        data-testid={`card-story-${story.id}`}
                      >
                        <div
                          className="flex items-center gap-3 px-5 py-3.5 cursor-pointer hover:bg-muted/20 transition-colors"
                          onClick={() => toggleStoryExpand(story.id)}
                        >
                          {isExpanded
                            ? <ChevronDown className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                            : <ChevronRight className="w-4 h-4 text-muted-foreground flex-shrink-0" />}
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 min-w-0 flex-wrap">
                              <span className="font-mono text-xs text-muted-foreground shrink-0">{story.id}</span>
                              {typePrefix ? (
                                <span className="text-xs font-semibold text-[#E8B867] shrink-0" title="Story type (same as Epic List feature prefix)">
                                  {typePrefix}
                                </span>
                              ) : null}
                              <span className="font-semibold text-sm truncate min-w-0">{story.title}</span>
                              {showScopeCreepUi && (isBaselineStory ? <BaselineBadge /> : <IncrementalBadge />)}
                            </div>
                          </div>
                          <Badge variant="outline" className={`${qualityColor(story.quality)} text-xs`}>
                            {story.quality}% Quality
                          </Badge>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 gap-1 text-cyan-400 hover:text-cyan-300 hover:bg-cyan-500/10"
                            onClick={(e) => {
                              e.stopPropagation();
                              setAiEditingStory(isAiEditing ? null : story.id);
                              setAiPrompt('');
                            }}
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            <span className="text-xs">AI Edit</span>
                          </Button>
                        </div>

                        {isAiEditing && (
                          <div className="px-5 py-2.5 bg-cyan-500/5 border-t border-cyan-500/20">
                            <div className="flex items-center gap-2">
                              <Sparkles className="w-3.5 h-3.5 text-cyan-400 flex-shrink-0" />
                              <Input
                                placeholder="e.g., Make this story more specific about error handling..."
                                value={aiPrompt}
                                onChange={(e) => setAiPrompt(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') handleAiEditStory(story.id);
                                  if (e.key === 'Escape') { setAiEditingStory(null); setAiPrompt(''); }
                                }}
                                disabled={isAiRefining}
                                className="flex-1 bg-background text-sm h-8"
                                autoFocus
                              />
                              <Button size="sm" onClick={() => handleAiEditStory(story.id)} disabled={!aiPrompt.trim() || isAiRefining} className="h-8 gap-1 bg-cyan-600 hover:bg-cyan-700">
                                {isAiRefining ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                              </Button>
                              <Button variant="ghost" size="sm" className="h-8 w-8 p-0" onClick={() => { setAiEditingStory(null); setAiPrompt(''); }}>
                                <X className="w-3.5 h-3.5" />
                              </Button>
                            </div>
                          </div>
                        )}

                        {isExpanded && (
                          <CardContent className="pt-0 pb-4 px-5 space-y-4 animate-in fade-in duration-200">
                            <div className="grid grid-cols-3 gap-3 mt-3">
                              <div className="p-3 rounded-md bg-muted/20 border border-border/50">
                                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">As a</span>
                                <p className="text-sm mt-1">{story.asA}</p>
                              </div>
                              <div className="p-3 rounded-md bg-muted/20 border border-border/50">
                                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">I want</span>
                                <p className="text-sm mt-1">{story.iWant}</p>
                              </div>
                              <div className="p-3 rounded-md bg-muted/20 border border-border/50">
                                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">So that</span>
                                <p className="text-sm mt-1">{story.soThat}</p>
                              </div>
                            </div>
                            <div className="rounded-md bg-muted/10 p-4 border border-border/30">
                              <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">
                                Acceptance Criteria ({story.ac.length})
                              </h4>
                              <div className="space-y-3">
                                {story.ac.map((criteria, i) => {
                                  if (typeof criteria === 'string') {
                                    return (
                                      <div key={i} className="flex items-start gap-2 text-sm">
                                        <CheckCircle2 className="w-4 h-4 text-green-500 mt-0.5 flex-shrink-0" />
                                        <span>{criteria}</span>
                                      </div>
                                    );
                                  }
                                  const ac = criteria as { id: string; title: string; type: string; given: string; when: string; then: string };
                                  const typeColor = ac.type === 'positive' ? 'text-green-400 bg-green-500/10 border-green-500/20'
                                    : ac.type === 'negative' ? 'text-red-400 bg-red-500/10 border-red-500/20'
                                    : 'text-yellow-400 bg-yellow-500/10 border-yellow-500/20';
                                  const typeLabel = ac.type === 'positive' ? 'Positive' : ac.type === 'negative' ? 'Negative' : 'Edge Case';
                                  return (
                                    <div key={i} className="border border-border/40 rounded-lg overflow-hidden bg-card/40">
                                      <div className="flex items-center justify-between px-3 py-2 bg-muted/20">
                                        <div className="flex items-center gap-2">
                                          <span className="text-xs font-mono text-muted-foreground">{ac.id}</span>
                                          <span className="text-sm font-medium">{ac.title}</span>
                                        </div>
                                        <Badge variant="outline" className={`text-[10px] ${typeColor}`}>{typeLabel}</Badge>
                                      </div>
                                      <div className="px-3 py-2 space-y-1 text-xs font-mono">
                                        <div><span className="font-semibold text-[#E8B867]">Given </span><span className="text-muted-foreground">{ac.given}</span></div>
                                        <div><span className="font-semibold text-yellow-400">When </span><span className="text-muted-foreground">{ac.when}</span></div>
                                        <div><span className="font-semibold text-green-400">Then </span><span className="text-muted-foreground">{ac.then}</span></div>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          </CardContent>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        {/* Unmapped stories */}
        {unmappedStories.length > 0 && (
          <div className="rounded-xl border border-border overflow-hidden">
            <button
              className="w-full flex items-center gap-3 px-5 py-3.5 bg-muted/20 hover:bg-muted/40 transition-colors text-left"
              onClick={() => toggleEpicExpand('unmapped')}
            >
              {expandedEpics['unmapped']
                ? <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
                : <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />}
              <BookOpen className="w-4 h-4 text-muted-foreground shrink-0" />
              <span className="font-semibold text-sm flex-1">Unmapped Stories</span>
              <Badge variant="outline" className="shrink-0">
                {unmappedStories.length} {unmappedStories.length === 1 ? 'Story' : 'Stories'}
              </Badge>
            </button>
            {expandedEpics['unmapped'] && (
              <div className="divide-y divide-border/30">
                {unmappedStories.map((story) => {
                  const isExpanded = !!expandedStories[story.id];
                  const isAiEditing = aiEditingStory === story.id;
                  return (
                    <div key={story.id} className="bg-card" data-testid={`card-story-${story.id}`}>
                      <div
                        className="flex items-center gap-3 px-5 py-3.5 cursor-pointer hover:bg-muted/20 transition-colors"
                        onClick={() => toggleStoryExpand(story.id)}
                      >
                        {isExpanded
                          ? <ChevronDown className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                          : <ChevronRight className="w-4 h-4 text-muted-foreground flex-shrink-0" />}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs text-muted-foreground">{story.id}</span>
                            <span className="font-semibold text-sm truncate">{story.title}</span>
                          </div>
                        </div>
                        <Badge variant="outline" className={`${qualityColor(story.quality)} text-xs`}>
                          {story.quality}% Quality
                        </Badge>
                        <Button
                          variant="ghost" size="sm"
                          className="h-7 px-2 gap-1 text-cyan-400 hover:text-cyan-300 hover:bg-cyan-500/10"
                          onClick={(e) => { e.stopPropagation(); setAiEditingStory(isAiEditing ? null : story.id); setAiPrompt(''); }}
                        >
                          <Sparkles className="w-3.5 h-3.5" /><span className="text-xs">AI Edit</span>
                        </Button>
                      </div>
                      {isExpanded && (
                        <CardContent className="pt-0 pb-4 px-5 space-y-4 animate-in fade-in duration-200">
                          <div className="grid grid-cols-3 gap-3 mt-3">
                            <div className="p-3 rounded-md bg-muted/20 border border-border/50">
                              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">As a</span>
                              <p className="text-sm mt-1">{story.asA}</p>
                            </div>
                            <div className="p-3 rounded-md bg-muted/20 border border-border/50">
                              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">I want</span>
                              <p className="text-sm mt-1">{story.iWant}</p>
                            </div>
                            <div className="p-3 rounded-md bg-muted/20 border border-border/50">
                              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">So that</span>
                              <p className="text-sm mt-1">{story.soThat}</p>
                            </div>
                          </div>
                        </CardContent>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {epics.length === 0 && (
          <div className="flex flex-col items-center justify-center py-16 text-muted-foreground bg-muted/10 rounded-lg border border-dashed">
            <BookOpen className="w-10 h-10 mb-3 opacity-20" />
            <p>No epics found. Complete the Epic generation step first.</p>
          </div>
        )}
      </div>
    </div>
  );
}