import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { USQAAssessmentResult } from '@shared/schema';
import type { USQAImprovementField } from '@/core-ui/utils/usqaStoryEdit';
import { computeChangedFields } from '@/core-ui/utils/usqaStoryEdit';

export type USQAStep = 'setup' | 'analyzing' | 'results';

export interface USQAAttachment {
    name: string;
    size?: number;
    type: 'excel' | 'prd';
    content?: string;
}

export interface USQASetupForm {
    projectName: string;
    domain: string;
    platform: string;
    description: string;
}

export interface USQAProgressStep {
    message: string;
    percent: number;
}

export interface USQAImprovement {
    asA: string;
    iWant: string;
    soThat: string;
    ac: string[];
    edited: boolean;
}

export interface USQAStoryEditMeta {
    accepted?: boolean;
    estimatedScore?: number;
    aiBaseline?: USQAImprovement;
    /** Snapshot before last AI Edit Apply — used for Reset. */
    preAiEditSnapshot?: USQAImprovement;
    preAiEditScore?: number;
    changedFields?: USQAImprovementField[];
}

export interface USQAStreamingStory {
    storyId: string;
    storyTitle: string;
    epicTitle: string;
    phase: 'pending' | 'reading' | 'done';
}

interface USQAState {
    step: USQAStep;
    form: USQASetupForm;
    attachments: USQAAttachment[];
    isAnalyzing: boolean;
    analysisError: string | null;
    result: USQAAssessmentResult | null;
    selectedStoryId: string | null;
    activeResultTab: 'summary' | 'stories' | 'consolidated';

    progressSteps: USQAProgressStep[];
    currentPercent: number;
    streamingStories: USQAStreamingStory[];

    editedImprovements: Record<string, USQAImprovement>;
    storyEditMeta: Record<string, USQAStoryEditMeta>;
    /** Story IDs marked for rewrite on next assessment run (future: selective rewrite). */
    rewriteSelection: Record<string, boolean>;

    setStep: (step: USQAStep) => void;
    updateForm: (data: Partial<USQASetupForm>) => void;
    setAttachments: (attachments: USQAAttachment[]) => void;
    addAttachment: (attachment: USQAAttachment) => void;
    removeAttachment: (name: string) => void;
    setIsAnalyzing: (v: boolean) => void;
    setAnalysisError: (err: string | null) => void;
    setResult: (result: USQAAssessmentResult) => void;
    setSelectedStoryId: (id: string | null) => void;
    setActiveResultTab: (tab: USQAState['activeResultTab']) => void;
    addProgressStep: (step: USQAProgressStep) => void;
    clearProgress: () => void;
    setStreamingStories: (stories: USQAStreamingStory[]) => void;
    updateStreamingStory: (storyId: string, patch: Partial<USQAStreamingStory>) => void;
    clearStreamingStories: () => void;
    setImprovement: (storyId: string, imp: USQAImprovement) => void;
    updateImprovement: (storyId: string, patch: Partial<USQAImprovement>) => void;
    setStoryEditMeta: (storyId: string, patch: Partial<USQAStoryEditMeta>) => void;
    initStoryBaseline: (storyId: string, baseline: USQAImprovement) => void;
    toggleRewriteSelection: (storyId: string, selected?: boolean) => void;
    updateStoryEvaluation: (storyId: string, patch: Partial<import('@shared/schema').USQAStoryEvaluation>) => void;
    resetImprovements: () => void;
    reset: () => void;
}

const DEFAULT_FORM: USQASetupForm = {
    projectName: '',
    domain: '',
    platform: '',
    description: '',
};

export const useUSQAStore = create<USQAState>()(
    persist(
        (set, get) => ({
            step: 'setup',
            form: { ...DEFAULT_FORM },
            attachments: [],
            isAnalyzing: false,
            analysisError: null,
            result: null,
            selectedStoryId: null,
            activeResultTab: 'summary',
            progressSteps: [],
            currentPercent: 0,
            streamingStories: [],
            editedImprovements: {},
            storyEditMeta: {},
            rewriteSelection: {},

            setStep: (step) => set({ step }),
            updateForm: (data) => set((s) => ({ form: { ...s.form, ...data } })),
            setAttachments: (attachments) => set({ attachments }),
            addAttachment: (attachment) =>
                set((s) => {
                    if (attachment.type === 'excel') {
                        return {
                            attachments: [
                                ...s.attachments.filter((a) => a.type !== 'excel'),
                                attachment,
                            ],
                        };
                    }
                    return {
                        attachments: [
                            ...s.attachments.filter(
                                (a) => !(a.type === attachment.type && a.name === attachment.name),
                            ),
                            attachment,
                        ],
                    };
                }),
            removeAttachment: (name) =>
                set((s) => ({ attachments: s.attachments.filter((a) => a.name !== name) })),
            setIsAnalyzing: (isAnalyzing) => set({ isAnalyzing }),
            setAnalysisError: (analysisError) => set({ analysisError }),
            setResult: (result) =>
                set({
                    result,
                    step: 'results',
                    editedImprovements: {},
                    storyEditMeta: {},
                    rewriteSelection: {},
                    streamingStories: [],
                }),
            setSelectedStoryId: (selectedStoryId) => set({ selectedStoryId }),
            setActiveResultTab: (activeResultTab) => set({ activeResultTab }),
            addProgressStep: (step) =>
                set((s) => ({
                    progressSteps: [...s.progressSteps, step],
                    currentPercent: step.percent,
                })),
            clearProgress: () => set({ progressSteps: [], currentPercent: 0, streamingStories: [] }),
            setStreamingStories: (streamingStories) => set({ streamingStories }),
            updateStreamingStory: (storyId, patch) =>
                set((s) => ({
                    streamingStories: s.streamingStories.map((st) =>
                        st.storyId === storyId ? { ...st, ...patch } : st,
                    ),
                })),
            clearStreamingStories: () => set({ streamingStories: [] }),
            setImprovement: (storyId, imp) =>
                set((s) => ({ editedImprovements: { ...s.editedImprovements, [storyId]: imp } })),
            updateImprovement: (storyId, patch) =>
                set((s) => {
                    const prev = s.editedImprovements[storyId];
                    if (!prev) return s;
                    const next = { ...prev, ...patch, edited: true };
                    const baseline = s.storyEditMeta[storyId]?.aiBaseline;
                    const changedFields = computeChangedFields(baseline, next);
                    const meta = s.storyEditMeta[storyId] ?? {};
                    return {
                        editedImprovements: { ...s.editedImprovements, [storyId]: next },
                        storyEditMeta: {
                            ...s.storyEditMeta,
                            [storyId]: {
                                ...meta,
                                changedFields,
                                accepted: meta.accepted ? false : meta.accepted,
                            },
                        },
                    };
                }),
            setStoryEditMeta: (storyId, patch) =>
                set((s) => {
                    const prev = s.storyEditMeta[storyId] ?? {};
                    const next: USQAStoryEditMeta = { ...prev, ...patch };
                    if ('preAiEditSnapshot' in patch && patch.preAiEditSnapshot === undefined) {
                        delete next.preAiEditSnapshot;
                    }
                    if ('preAiEditScore' in patch && patch.preAiEditScore === undefined) {
                        delete next.preAiEditScore;
                    }
                    return {
                        storyEditMeta: {
                            ...s.storyEditMeta,
                            [storyId]: next,
                        },
                    };
                }),
            initStoryBaseline: (storyId, baseline) =>
                set((s) => {
                    if (s.storyEditMeta[storyId]?.aiBaseline) return s;
                    return {
                        storyEditMeta: {
                            ...s.storyEditMeta,
                            [storyId]: { ...s.storyEditMeta[storyId], aiBaseline: baseline },
                        },
                    };
                }),
            toggleRewriteSelection: (storyId, selected) =>
                set((s) => ({
                    rewriteSelection: {
                        ...s.rewriteSelection,
                        [storyId]: selected ?? !s.rewriteSelection[storyId],
                    },
                })),
            updateStoryEvaluation: (storyId, patch) =>
                set((s) => {
                    if (!s.result) return s;
                    return {
                        result: {
                            ...s.result,
                            storyEvaluations: s.result.storyEvaluations.map((ev) =>
                                ev.storyId === storyId ? { ...ev, ...patch } : ev,
                            ),
                        },
                    };
                }),
            resetImprovements: () => set({ editedImprovements: {}, storyEditMeta: {} }),
            reset: () =>
                set({
                    step: 'setup',
                    form: { ...DEFAULT_FORM },
                    attachments: [],
                    isAnalyzing: false,
                    analysisError: null,
                    result: null,
                    selectedStoryId: null,
                    activeResultTab: 'summary',
                    progressSteps: [],
                    currentPercent: 0,
                    editedImprovements: {},
                    storyEditMeta: {},
                    rewriteSelection: {},
                    streamingStories: [],
                }),
        }),
        {
            name: 'usqa-store',
            version: 2,
            migrate: (persisted) => {
                const s = persisted as Partial<USQAState> | undefined;
                if (s?.step === 'results' && s?.result && !(s.result as { epicGroups?: unknown }).epicGroups) {
                    return {};
                }
                if (s?.step === 'results' && s?.result) {
                    return {
                        step: 'results' as const,
                        result: s.result,
                        activeResultTab: s.activeResultTab ?? 'summary',
                    };
                }
                return {};
            },
            partialize: (state) => {
                if (state.step === 'results' && state.result) {
                    return {
                        step: state.step,
                        result: state.result,
                        activeResultTab: state.activeResultTab,
                    };
                }
                return {};
            },
            merge: (persisted, current) => {
                const saved = (persisted ?? {}) as Partial<USQAState>;
                if (saved.step === 'results' && saved.result) {
                    const tab = saved.activeResultTab === 'rewritten' ? 'stories' : (saved.activeResultTab ?? current.activeResultTab);
                    return {
                        ...current,
                        step: 'results',
                        result: saved.result,
                        activeResultTab: tab === 'export' ? 'stories' : tab === 'summary' || tab === 'stories' || tab === 'consolidated' ? tab : 'stories',
                    };
                }
                return current;
            },
        }
    )
);
