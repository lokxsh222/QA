import React, { useState } from 'react';
import { useWizardStore } from '@/core-api/redux/wizardStore';
import { useProject } from '@/core-ui/hooks/useProject';
import { Button } from '@/core-ui/components/atoms/ui/button';
import { Input } from '@/core-ui/components/atoms/ui/input';
import { ArrowRight, ChevronRight, ChevronDown, Layers, Box, Plus, Trash2, Pencil, Check, X } from 'lucide-react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/core-ui/components/atoms/ui/collapsible';
import { useOrchestrationStore } from '@/core-api/redux/orchestrationStore';

interface Feature {
  id: string;
  name: string;
}

interface Epic {
  id: string;
  name: string;
  features: Feature[];
}

export default function Step5_EpicsFeatures() {
  const setStep = useWizardStore((state) => state.setStep);
  const { project, runPipeline, updateProject } = useProject();
  const [openEpics, setOpenEpics] = React.useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    (project?.epics || []).forEach((e) => { initial[e.id] = true; });
    return initial;
  });

  // State for editing features
  const [editingFeature, setEditingFeature] = useState<{epicId: string, featureId: string} | null>(null);
  const [editValue, setEditValue] = useState('');

  // State for adding new features
  const [addingToEpic, setAddingToEpic] = useState<string | null>(null);
  const [newFeatureName, setNewFeatureName] = useState('');

  const epics = project?.epics || [];

  const toggleEpic = (id: string) => {
    setOpenEpics(prev => ({ ...prev, [id]: !prev[id] }));
  };

  // Handle adding a new feature to an epic
  const handleAddFeature = (epicId: string) => {
    setAddingToEpic(epicId);
    setNewFeatureName('');
  };

  // Confirm adding new feature
  const confirmAddFeature = async (epicId: string) => {
    if (!newFeatureName.trim()) return;

    const updatedEpics = epics.map(epic => {
      if (epic.id === epicId) {
        const newFeature: Feature = {
          id: `feat-${epicId}-${Date.now()}`,
          name: newFeatureName.trim()
        };
        return {
          ...epic,
          features: [...(epic.features || []), newFeature]
        };
      }
      return epic;
    });

    try {
      await updateProject.mutateAsync({ epics: updatedEpics });
      setAddingToEpic(null);
      setNewFeatureName('');
    } catch (error) {
      console.error('Failed to add feature:', error);
      alert('Failed to add feature. Please try again.');
    }
  };

  // Cancel adding feature
  const cancelAddFeature = () => {
    setAddingToEpic(null);
    setNewFeatureName('');
  };

  // Handle editing a feature
  const handleEditFeature = (epicId: string, featureId: string, currentName: string) => {
    setEditingFeature({ epicId, featureId });
    setEditValue(currentName);
  };

  // Confirm edit
  const confirmEdit = async () => {
    if (!editingFeature || !editValue.trim()) return;

    const updatedEpics = epics.map(epic => {
      if (epic.id === editingFeature.epicId) {
        return {
          ...epic,
          features: epic.features.map((feature: any) => {
            const featId = typeof feature === 'object' ? feature.id : feature;
            if (featId === editingFeature.featureId) {
              return { id: featId, name: editValue.trim() };
            }
            return feature;
          })
        };
      }
      return epic;
    });

    try {
      await updateProject.mutateAsync({ epics: updatedEpics });
      setEditingFeature(null);
      setEditValue('');
    } catch (error) {
      console.error('Failed to update feature:', error);
      alert('Failed to update feature. Please try again.');
    }
  };

  // Cancel edit
  const cancelEdit = () => {
    setEditingFeature(null);
    setEditValue('');
  };

  // Handle deleting a feature
  const handleDeleteFeature = async (epicId: string, featureId: string) => {
    if (!confirm('Are you sure you want to delete this feature?')) return;

    const updatedEpics = epics.map(epic => {
      if (epic.id === epicId) {
        return {
          ...epic,
          features: epic.features.filter((feature: any) => {
            const featId = typeof feature === 'object' ? feature.id : feature;
            return featId !== featureId;
          })
        };
      }
      return epic;
    });

    try {
      await updateProject.mutateAsync({ epics: updatedEpics });
    } catch (error) {
      console.error('Failed to delete feature:', error);
      alert('Failed to delete feature. Please try again.');
    }
  };

  const handleContinue = async () => {
    const store = useOrchestrationStore.getState();
    const runId = store.ensureRun();
    
    // Start stories agent
    store.addEvent({ runId, type: 'AGENT_STARTED', agentId: 'stories', timestamp: new Date().toISOString(), message: 'Generating user stories...' });
    
    try {
      await runPipeline.mutateAsync({ step: 'stories' });

      store.addEvent({ runId, type: 'AGENT_COMPLETED', agentId: 'stories', timestamp: new Date().toISOString(), message: 'Stories generated.' });
      
      setStep(6);
    } catch (err: any) {
      console.error('Pipeline stories failed:', err);
      store.addEvent({ runId, type: 'RUN_FAILED', agentId: 'stories', timestamp: new Date().toISOString(), message: `Failed: ${err.message}` });
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="space-y-1">
        <p className="text-sm text-muted-foreground" data-testid="text-step-title">Edit epics and features before generating stories.</p>
      </div>

      <div className="space-y-4">
        {epics.map((epic) => (
          <Collapsible 
            key={epic.id} 
            open={openEpics[epic.id]} 
            onOpenChange={() => toggleEpic(epic.id)}
            className="border rounded-lg bg-card"
            data-testid={`card-epic-${epic.id}`}
          >
            <div className="flex items-center justify-between p-4">
              <div className="flex items-center gap-3">
                <CollapsibleTrigger asChild>
                  <Button variant="ghost" size="sm" className="p-0 h-6 w-6">
                    {openEpics[epic.id] ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                  </Button>
                </CollapsibleTrigger>
                <Layers className="h-5 w-5 text-primary" />
                <span className="font-semibold text-lg">{epic.name}</span>
                <span className="text-xs text-muted-foreground ml-2 px-2 py-0.5 bg-muted rounded-full">Epic</span>
              </div>
              <div className="flex items-center gap-2">
                {/* Add Feature Button */}
                <Button 
                  variant="ghost" 
                  size="sm" 
                  className="h-7 px-2 text-xs gap-1 text-muted-foreground hover:text-primary"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleAddFeature(epic.id);
                  }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add
                </Button>
                <div className="text-sm text-muted-foreground">{epic.features?.length || 0} Features</div>
              </div>
            </div>
            
            <CollapsibleContent>
              <div className="px-4 pb-4 pt-0 space-y-2 ml-9 border-l-2 border-muted pl-4">
                {epic.features && epic.features.length > 0 ? (
                  epic.features.map((feature, idx) => {
                    // Handle both object and string formats for backward compatibility
                    const featureId = typeof feature === 'object' && feature?.id ? feature.id : `feat-${epic.id}-${idx}`;
                    const featureName = typeof feature === 'object' && feature?.name ? feature.name : String(feature || 'Unnamed Feature');
                    
                    const isEditing = editingFeature?.epicId === epic.id && editingFeature?.featureId === featureId;
                    
                    return (
                      <div key={featureId} className="flex items-center gap-3 p-3 rounded-md bg-muted/30 hover:bg-muted/50 transition-colors cursor-pointer group" data-testid={`card-feature-${featureId}`}>
                        <Box className="h-4 w-4 text-muted-foreground group-hover:text-primary transition-colors" />
                        
                        {isEditing ? (
                          // Edit Mode
                          <>
                            <Input 
                              value={editValue}
                              onChange={(e) => setEditValue(e.target.value)}
                              className="flex-1 h-8 text-sm"
                              autoFocus
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') confirmEdit();
                                if (e.key === 'Escape') cancelEdit();
                              }}
                            />
                            <div className="flex items-center gap-1">
                              <Button 
                                variant="ghost" 
                                size="sm" 
                                className="h-6 w-6 p-0 text-green-500 hover:text-green-600"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  confirmEdit();
                                }}
                                title="Save"
                              >
                                <Check className="h-3 w-3" />
                              </Button>
                              <Button 
                                variant="ghost" 
                                size="sm" 
                                className="h-6 w-6 p-0 text-muted-foreground hover:text-red-500"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  cancelEdit();
                                }}
                                title="Cancel"
                              >
                                <X className="h-3 w-3" />
                              </Button>
                            </div>
                          </>
                        ) : (
                          // View Mode
                          <>
                            <span className="text-sm font-medium flex-1">{featureName}</span>
                            {/* Action Buttons - visible on hover */}
                            <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                              <Button 
                                variant="ghost" 
                                size="sm" 
                                className="h-6 w-6 p-0 text-muted-foreground hover:text-primary"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleEditFeature(epic.id, featureId, featureName);
                                }}
                                title="Edit"
                              >
                                <Pencil className="h-3 w-3" />
                              </Button>
                              <Button 
                                variant="ghost" 
                                size="sm" 
                                className="h-6 w-6 p-0 text-muted-foreground hover:text-red-500"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteFeature(epic.id, featureId);
                                }}
                                title="Delete"
                              >
                                <Trash2 className="h-3 w-3" />
                              </Button>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })
                ) : (
                  <div className="text-sm text-muted-foreground italic py-2">No features available</div>
                )}
                
                {/* Add New Feature Input */}
                {addingToEpic === epic.id ? (
                  <div className="flex items-center gap-3 p-3 rounded-md bg-primary/5 border border-primary/20">
                    <Plus className="h-4 w-4 text-primary" />
                    <Input 
                      value={newFeatureName}
                      onChange={(e) => setNewFeatureName(e.target.value)}
                      placeholder="Enter feature name..."
                      className="flex-1 h-8 text-sm"
                      autoFocus
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') confirmAddFeature(epic.id);
                        if (e.key === 'Escape') cancelAddFeature();
                      }}
                    />
                    <div className="flex items-center gap-1">
                      <Button 
                        variant="ghost" 
                        size="sm" 
                        className="h-6 w-6 p-0 text-green-500 hover:text-green-600"
                        onClick={() => confirmAddFeature(epic.id)}
                        title="Add"
                      >
                        <Check className="h-3 w-3" />
                      </Button>
                      <Button 
                        variant="ghost" 
                        size="sm" 
                        className="h-6 w-6 p-0 text-muted-foreground hover:text-red-500"
                        onClick={cancelAddFeature}
                        title="Cancel"
                      >
                        <X className="h-3 w-3" />
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            </CollapsibleContent>
          </Collapsible>
        ))}
      </div>

      <div className="flex justify-end pt-4">
        <Button size="lg" onClick={handleContinue} className="gap-2" data-testid="button-continue">
          Generate User Stories <ArrowRight className="w-4 h-4" />
        </Button>
      </div>
    </div>
  );
}
