import React, { useCallback, useEffect, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import JiraIssueDetail from './JiraIssueDetail';
import { apiUrl, bffAbsoluteUrl } from '../apiBase';
import '../styles/InputSection.css';

function InputSection({
  accessToken,
  setAccessToken,
  fileContent,
  setFileContent,
  uploadStatus,
  setUploadStatus,
  jiraIssueKey,
  setJiraIssueKey,
  jiraDescription,
  setJiraDescription,
  jiraSummary,
  setJiraSummary,
  setJiraBaseUrl,
  jiraTextFileContent,
  setJiraTextFileContent,
  jiraTextFileName,
  setJiraTextFileName,
  jiraProject,
  setJiraProject,
  jiraEpic,
  setJiraEpic,
  jiraStory,
  setJiraStory,
  jiraStories,
  setJiraStories,
  storyTestUrls,
  setStoryTestUrls,
  handleGenerate,
  generateStatus
}) {
  const jiraTextFileInputRef = useRef(null);

  // Lifted fetch state
  const [jiraIssue, setJiraIssue] = useState(null);
  const [jiraLoading, setJiraLoading] = useState(false);
  const [jiraFetchError, setJiraFetchError] = useState(null);
  const [jiraTestCases, setJiraTestCases] = useState([]);
  const [jiraTCLoading, setJiraTCLoading] = useState(false);
  const [jiraTCError, setJiraTCError] = useState(null);
  const [showJiraModal, setShowJiraModal] = useState(false);

  // Projects state
  const [jiraProjects, setJiraProjects] = useState([]);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [projectsError, setProjectsError] = useState(null);

  // Epics state
  const [jiraEpics, setJiraEpics] = useState([]);
  const [epicsLoading, setEpicsLoading] = useState(false);
  const [epicsError, setEpicsError] = useState(null);

  // Epic multi-select state
  const [epicSearchTerm, setEpicSearchTerm] = useState('');
  const [epicDropdownOpen, setEpicDropdownOpen] = useState(false);
  const [dropdownPosition, setDropdownPosition] = useState({ top: 0, left: 0, width: 0 });
  const epicDropdownRef = useRef(null);
  const epicInputRef = useRef(null);

  // Story multi-select state
  const [storySearchTerm, setStorySearchTerm] = useState('');
  const [storyDropdownOpen, setStoryDropdownOpen] = useState(false);
  const [storyDropdownPosition, setStoryDropdownPosition] = useState({ top: 0, left: 0, width: 0 });
  const storyDropdownRef = useRef(null);
  const storyInputRef = useRef(null);
  const [storiesLoading, setStoriesLoading] = useState(false);
  const [storiesError, setStoriesError] = useState(null);

  // View modals for selected items
  const [showEpicViewModal, setShowEpicViewModal] = useState(false);
  const [showStoryViewModal, setShowStoryViewModal] = useState(false);
  const [showStatusViewModal, setShowStatusViewModal] = useState(false);

  // Status filter state
  const [selectedStatus, setSelectedStatus] = useState('');
  const [availableStatuses, setAvailableStatuses] = useState([]);
  const [statusesLoading, setStatusesLoading] = useState(false);

  // Update dropdown position
  const updateDropdownPosition = () => {
    if (epicInputRef.current) {
      const rect = epicInputRef.current.getBoundingClientRect();
      setDropdownPosition({
        top: rect.bottom + window.scrollY + 4,
        left: rect.left + window.scrollX,
        width: rect.width,
      });
    }
  };

  // Close epic dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e) => {
      // Check if clicked inside the container or the dropdown options (rendered via portal)
      const clickedInContainer = epicDropdownRef.current && epicDropdownRef.current.contains(e.target);
      const clickedInDropdown = e.target.closest('.epic-dropdown-options');
      if (!clickedInContainer && !clickedInDropdown) {
        setEpicDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Update position on scroll/resize
  useEffect(() => {
    if (epicDropdownOpen) {
      updateDropdownPosition();
      window.addEventListener('scroll', updateDropdownPosition, true);
      window.addEventListener('resize', updateDropdownPosition);
      return () => {
        window.removeEventListener('scroll', updateDropdownPosition, true);
        window.removeEventListener('resize', updateDropdownPosition);
      };
    }
  }, [epicDropdownOpen]);

  // Filter epics by search term
  const filteredEpics = jiraEpics.filter((ep) => {
    const search = epicSearchTerm.toLowerCase();
    return ep.key.toLowerCase().includes(search) || ep.summary.toLowerCase().includes(search);
  });

  const toggleEpicSelection = (epicKey) => {
    if (jiraEpic.includes(epicKey)) {
      setJiraEpic(jiraEpic.filter((k) => k !== epicKey));
    } else {
      setJiraEpic([...jiraEpic, epicKey]);
    }
  };

  const selectAllEpics = () => {
    const allKeys = filteredEpics.map(ep => ep.key);
    const allSelected = allKeys.every(key => jiraEpic.includes(key));
    if (allSelected) {
      // Deselect all filtered epics
      setJiraEpic(jiraEpic.filter(k => !allKeys.includes(k)));
    } else {
      // Select all filtered epics
      const newSelection = [...new Set([...jiraEpic, ...allKeys])];
      setJiraEpic(newSelection);
    }
  };

  const removeEpic = (epicKey) => {
    setJiraEpic(jiraEpic.filter((k) => k !== epicKey));
  };

  // Update story dropdown position
  const updateStoryDropdownPosition = () => {
    if (storyInputRef.current) {
      const rect = storyInputRef.current.getBoundingClientRect();
      setStoryDropdownPosition({
        top: rect.bottom + window.scrollY + 4,
        left: rect.left + window.scrollX,
        width: rect.width,
      });
    }
  };

  // Close story dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e) => {
      const clickedInContainer = storyDropdownRef.current && storyDropdownRef.current.contains(e.target);
      const clickedInDropdown = e.target.closest('.story-dropdown-options');
      if (!clickedInContainer && !clickedInDropdown) {
        setStoryDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Update story dropdown position on scroll/resize
  useEffect(() => {
    if (storyDropdownOpen) {
      updateStoryDropdownPosition();
      window.addEventListener('scroll', updateStoryDropdownPosition, true);
      window.addEventListener('resize', updateStoryDropdownPosition);
      return () => {
        window.removeEventListener('scroll', updateStoryDropdownPosition, true);
        window.removeEventListener('resize', updateStoryDropdownPosition);
      };
    }
  }, [storyDropdownOpen]);

  // Filter stories by search term
  const filteredStories = (jiraStories || []).filter((st) => {
    const search = storySearchTerm.toLowerCase();
    return st.key.toLowerCase().includes(search) || st.summary.toLowerCase().includes(search);
  });

  const toggleStorySelection = (storyKey) => {
    if (jiraStory.includes(storyKey)) {
      setJiraStory(jiraStory.filter((k) => k !== storyKey));
      // Clean up URL mapping
      setStoryTestUrls(prev => {
        const { [storyKey]: _, ...rest } = prev;
        return rest;
      });
    } else {
      setJiraStory([...jiraStory, storyKey]);
      // Initialize with empty URL
      setStoryTestUrls(prev => ({ ...prev, [storyKey]: '' }));
    }
  };

  const selectAllStories = () => {
    const allKeys = filteredStories.map(st => st.key);
    const allSelected = allKeys.every(key => jiraStory.includes(key));
    if (allSelected) {
      // Deselect all filtered stories
      setJiraStory(jiraStory.filter(k => !allKeys.includes(k)));
      // Clean up URL mappings
      setStoryTestUrls(prev => {
        const updated = { ...prev };
        allKeys.forEach(key => delete updated[key]);
        return updated;
      });
    } else {
      // Select all filtered stories
      const newSelection = [...new Set([...jiraStory, ...allKeys])];
      setJiraStory(newSelection);
      // Initialize URLs for newly selected stories
      setStoryTestUrls(prev => {
        const updated = { ...prev };
        allKeys.forEach(key => {
          if (!updated[key]) updated[key] = '';
        });
        return updated;
      });
    }
  };

  const removeStory = (storyKey) => {
    setJiraStory(jiraStory.filter((k) => k !== storyKey));
    // Clean up URL mapping
    setStoryTestUrls(prev => {
      const { [storyKey]: _, ...rest } = prev;
      return rest;
    });
  };

  // Update testing URL for a specific story
  const updateStoryTestUrl = (storyKey, url) => {
    setStoryTestUrls(prev => ({ ...prev, [storyKey]: url }));
  };

  const redirectJiraLogin = () => {
    window.location.href = bffAbsoluteUrl('/api/qa/jira/login');
  };

  const jiraFetch = useCallback(
    async (path, init = {}) => {
      const headers = { ...(init.headers || {}), ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) };
      const resp = await fetch(apiUrl(path), { ...init, headers });
      if (resp.status === 401) {
        try {
          window.localStorage.removeItem('jira_access_token');
        } catch (_) {
          /* ignore */
        }
        setAccessToken(null);
        throw new Error('Jira login required — use Sign in to Jira below.');
      }
      return resp;
    },
    [accessToken, setAccessToken]
  );

  // Fetch Jira projects on mount (and when OAuth token appears)
  useEffect(() => {
    const fetchProjects = async () => {
      setProjectsLoading(true);
      setProjectsError(null);
      try {
        const resp = await jiraFetch('/api/jira/projects');
        if (!resp.ok) throw new Error(`Failed to fetch projects (${resp.status})`);
        const data = await resp.json();
        setJiraProjects(data.projects || []);
      } catch (e) {
        setProjectsError(e.message);
        setJiraProjects([]);
      } finally {
        setProjectsLoading(false);
      }
    };
    fetchProjects();
  }, [accessToken, jiraFetch]);

  // Fetch Jira epics when project changes
  useEffect(() => {
    if (!jiraProject) {
      setJiraEpics([]);
      setJiraEpic([]);
      return;
    }
    const fetchEpics = async () => {
      setEpicsLoading(true);
      setEpicsError(null);
      setJiraEpic([]);
      try {
        const resp = await jiraFetch(`/api/jira/projects/${encodeURIComponent(jiraProject)}/epics`);
        if (!resp.ok) throw new Error(`Failed to fetch epics (${resp.status})`);
        const data = await resp.json();
        setJiraEpics(data.epics || []);
      } catch (e) {
        setEpicsError(e.message);
        setJiraEpics([]);
      } finally {
        setEpicsLoading(false);
      }
    };
    fetchEpics();
  }, [jiraProject, accessToken, jiraFetch]);

  // Fetch Jira statuses when project changes
  useEffect(() => {
    if (!jiraProject) {
      setAvailableStatuses([]);
      setSelectedStatus('');
      return;
    }
    const fetchStatuses = async () => {
      setStatusesLoading(true);
      setSelectedStatus('');
      try {
        const resp = await jiraFetch(`/api/jira/projects/${encodeURIComponent(jiraProject)}/statuses`);
        if (!resp.ok) throw new Error(`Failed to fetch statuses (${resp.status})`);
        const data = await resp.json();
        setAvailableStatuses(data.statuses || []);
      } catch (e) {
        console.error('Failed to fetch statuses:', e);
        setAvailableStatuses([]);
      } finally {
        setStatusesLoading(false);
      }
    };
    fetchStatuses();
  }, [jiraProject, accessToken, jiraFetch]);

  // Fetch Jira stories when epics or status change
  useEffect(() => {
    if (jiraEpic.length === 0) {
      setJiraStories([]);
      setJiraStory([]);
      return;
    }
    const fetchStories = async () => {
      setStoriesLoading(true);
      setStoriesError(null);
      setJiraStory([]);
      try {
        const payload = { epic_keys: jiraEpic };
        if (selectedStatus) {
          payload.status = selectedStatus;
        }
        const resp = await jiraFetch('/api/jira/stories', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!resp.ok) throw new Error(`Failed to fetch stories (${resp.status})`);
        const data = await resp.json();
        setJiraStories(data.stories || []);
      } catch (e) {
        setStoriesError(e.message);
        setJiraStories([]);
      } finally {
        setStoriesLoading(false);
      }
    };
    fetchStories();
  }, [jiraEpic, selectedStatus, accessToken, jiraFetch]);

  // When a text file is loaded, synthesise the issue object immediately
  useEffect(() => {
    if (jiraTextFileContent?.trim()) {
      const parsedSummary =
        jiraTextFileContent.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ||
        jiraTextFileName ||
        'Uploaded file';
      const uploadedIssue = {
        key: jiraTextFileName || 'Uploaded Text File',
        summary: parsedSummary,
        description: jiraTextFileContent,
        source: 'text-file',
      };
      setJiraIssue(uploadedIssue);
      setJiraFetchError(null);
      setJiraDescription(uploadedIssue.description || '');
      setJiraSummary(uploadedIssue.summary || '');
      setJiraBaseUrl('');
    } else if (!jiraIssueKey) {
      setJiraIssue(null);
      setJiraFetchError(null);
    }
  }, [jiraTextFileContent]); // eslint-disable-line react-hooks/exhaustive-deps

  const fetchJiraIssue = async () => {
    if (!jiraIssueKey) return;
    setJiraLoading(true);
    setJiraFetchError(null);
    setJiraIssue(null);
    try {
      const resp = await jiraFetch(`/api/jira/issue/${jiraIssueKey}`);
      if (!resp.ok) throw new Error(`Failed to fetch issue (${resp.status})`);
      const data = await resp.json();
      setJiraIssue(data);
      setJiraDescription(data.description || '');
      setJiraSummary(data.summary || '');
      setJiraBaseUrl(data.jira_base_url || '');
      setShowJiraModal(true);
      // Fetch linked test cases (do not require user to click)
      try {
        setJiraTCLoading(true);
        setJiraTCError(null);
        const tcResp = await jiraFetch(`/api/jira/issue/${jiraIssueKey}/test_cases`);
        if (tcResp.ok) {
          const tcData = await tcResp.json();
          setJiraTestCases(tcData.test_cases || []);
        } else {
          setJiraTestCases([]);
          setJiraTCError(`Failed to fetch test cases (${tcResp.status})`);
        }
      } catch (err) {
        setJiraTestCases([]);
        setJiraTCError(err.message || String(err));
      } finally {
        setJiraTCLoading(false);
      }
    } catch (e) {
      setJiraFetchError(e.message);
    } finally {
      setJiraLoading(false);
    }
  };

  const handleJiraTextUpload = () => {
    const file = jiraTextFileInputRef.current?.files[0];
    if (!file) { setUploadStatus({ message: 'Please select a file.', type: 'error' }); return; }
    if (!file.name.endsWith('.txt')) { setUploadStatus({ message: 'Only .txt files are supported.', type: 'error' }); return; }
    setUploadStatus({ message: 'Loading file...', type: 'loading' });
    const reader = new FileReader();
    reader.onload = (e) => {
      const content = e.target.result || '';
      const summaryFromFile = content.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || file.name;
      setJiraTextFileContent(content);
      setJiraTextFileName(file.name);
      setJiraDescription(content);
      setJiraSummary(summaryFromFile.slice(0, 180));
      setJiraBaseUrl('');
      setUploadStatus({ message: 'Jira text file loaded.', type: 'success' });
    };
    reader.onerror = () => setUploadStatus({ message: 'Error reading file.', type: 'error' });
    reader.readAsText(file);
  };

  const hasJiraInput = !!(jiraIssueKey || jiraTextFileContent);

  const containerVariants = {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: {
        staggerChildren: 0.1
      }
    }
  };

  const itemVariants = {
    hidden: { opacity: 0, y: 20 },
    visible: { opacity: 1, y: 0 }
  };

  return (
    <motion.div 
      className="input-section"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
    >
      <motion.div 
        className="jira-section-inner"
        variants={containerVariants}
        initial="hidden"
        animate="visible"
      >

        {/* Project dropdown */}
        <motion.div className="jira-input-area" variants={itemVariants}>
          <label className="jira-input-label" htmlFor="jiraProject">Project</label>
          <div className="jira-input-row">
            <select
              id="jiraProject"
              className="endpoint-dropdown"
              value={jiraProject}
              onChange={(e) => setJiraProject(e.target.value)}
              disabled={projectsLoading}
            >
              <option value="">
                {projectsLoading ? 'Loading projects...' : 'Select a project'}
              </option>
              {jiraProjects.map((p) => (
                <option key={p.id} value={p.key}>
                  {p.key} - {p.name}
                </option>
              ))}
            </select>
          </div>
          {projectsError && <div className="jira-error">{projectsError}</div>}
        </motion.div>

        {/* Epic multi-select dropdown */}
        <motion.div className="jira-input-area" variants={itemVariants}>
          <label className="jira-input-label" htmlFor="jiraEpicSearch">Epic</label>
          <div className="epic-multiselect" ref={epicDropdownRef}>
            <div className="input-wrapper">
              <input
                ref={epicInputRef}
                id="jiraEpicSearch"
                type="text"
                className={`epic-search-input ${jiraEpic.length > 0 ? 'has-selection' : ''}`}
                placeholder={
                  !jiraProject ? 'Select a project first' 
                  : epicsLoading ? 'Loading epics...' 
                  : jiraEpic.length > 0 ? `${jiraEpic.length} epic${jiraEpic.length > 1 ? 's' : ''} selected`
                  : 'Search and select epics...'
                }
                value={epicSearchTerm}
                onChange={(e) => setEpicSearchTerm(e.target.value)}
                onFocus={() => {
                  updateDropdownPosition();
                  setEpicDropdownOpen(true);
                }}
                disabled={epicsLoading || !jiraProject}
              />
              {jiraEpic.length > 0 && (
                <span
                  className="view-icon epic-view-icon"
                  onClick={(e) => { e.stopPropagation(); setShowEpicViewModal(true); }}
                  title="View selected epics"
                >
                  👁 {jiraEpic.length}
                </span>
              )}
            </div>
            {/* Dropdown options - rendered via portal */}
            {epicDropdownOpen && jiraProject && !epicsLoading && ReactDOM.createPortal(
              <div
                className="epic-dropdown-options"
                style={{
                  position: 'absolute',
                  top: dropdownPosition.top,
                  left: dropdownPosition.left,
                  width: dropdownPosition.width,
                }}
              >
                {filteredEpics.length === 0 ? (
                  <div className="epic-dropdown-empty">
                    {epicSearchTerm ? 'No epics match your search' : 'No epics found'}
                  </div>
                ) : (
                  <>
                    {/* Select All option */}
                    <div
                      className={`epic-dropdown-option select-all-option ${filteredEpics.every(ep => jiraEpic.includes(ep.key)) ? 'selected' : ''}`}
                      onClick={selectAllEpics}
                    >
                      <input
                        type="checkbox"
                        checked={filteredEpics.every(ep => jiraEpic.includes(ep.key))}
                        onChange={() => {}}
                        className="epic-checkbox"
                      />
                      <span className="epic-option-text select-all-text">All ({filteredEpics.length})</span>
                    </div>
                    {filteredEpics.map((ep) => (
                      <div
                        key={ep.id}
                        className={`epic-dropdown-option ${jiraEpic.includes(ep.key) ? 'selected' : ''}`}
                        onClick={() => toggleEpicSelection(ep.key)}
                      >
                        <input
                          type="checkbox"
                          checked={jiraEpic.includes(ep.key)}
                        onChange={() => {}}
                        className="epic-checkbox"
                      />
                      <span className="epic-option-text">{ep.key} - {ep.summary}</span>
                    </div>
                  ))}
                  </>
                )}
              </div>,
              document.body
            )}
          </div>
          {epicsError && <div className="jira-error">{epicsError}</div>}
        </motion.div>

        {/* Status dropdown */}
        <motion.div className="jira-input-area" variants={itemVariants}>
          <label className="jira-input-label" htmlFor="statusSelect">Status</label>
          <div className="jira-input-row status-row">
            <select
              id="statusSelect"
              className="endpoint-dropdown"
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value)}
              disabled={statusesLoading || availableStatuses.length === 0}
            >
              <option value="">
                {!jiraProject ? 'Select project first' : statusesLoading ? 'Loading...' : 'All Statuses'}
              </option>
              {availableStatuses.map((status) => (
                <option key={status.id} value={status.name}>{status.name}</option>
              ))}
            </select>
            {selectedStatus && (
              <span
                className="view-icon status-view-icon"
                onClick={(e) => { e.stopPropagation(); setShowStatusViewModal(true); }}
                title="View selected status"
              >
                👁
              </span>
            )}
          </div>
        </motion.div>

        {/* Story multi-select dropdown */}
        <motion.div className="jira-input-area" variants={itemVariants}>
          <label className="jira-input-label" htmlFor="jiraStorySearch">Story</label>
          <div className="story-multiselect" ref={storyDropdownRef}>
            <div className="input-wrapper">
              <input
                ref={storyInputRef}
                id="jiraStorySearch"
                type="text"
                className={`story-search-input ${jiraStory.length > 0 ? 'has-selection' : ''}`}
                placeholder={
                  jiraEpic.length === 0 ? 'Select epic(s) first' 
                  : storiesLoading ? 'Loading stories...' 
                  : jiraStory.length > 0 ? `${jiraStory.length} stor${jiraStory.length > 1 ? 'ies' : 'y'} selected`
                  : 'Search and select stories...'
                }
                value={storySearchTerm}
                onChange={(e) => setStorySearchTerm(e.target.value)}
                onFocus={() => {
                  updateStoryDropdownPosition();
                  setStoryDropdownOpen(true);
                }}
                disabled={storiesLoading || jiraEpic.length === 0}
              />
              {jiraStory.length > 0 && (
                <span
                  className="view-icon story-view-icon"
                  onClick={(e) => { e.stopPropagation(); setShowStoryViewModal(true); }}
                  title="View selected stories"
                >
                  👁 {jiraStory.length}
                </span>
              )}
            </div>
            {/* Dropdown options - rendered via portal */}
            {storyDropdownOpen && jiraEpic.length > 0 && !storiesLoading && ReactDOM.createPortal(
              <div
                className="story-dropdown-options"
                style={{
                  position: 'absolute',
                  top: storyDropdownPosition.top,
                  left: storyDropdownPosition.left,
                  width: storyDropdownPosition.width,
                }}
              >
                {filteredStories.length === 0 ? (
                  <div className="story-dropdown-empty">
                    {storySearchTerm ? 'No stories match your search' : 'No stories found'}
                  </div>
                ) : (
                  <>
                    {/* Select All option */}
                    <div
                      className={`story-dropdown-option select-all-option ${filteredStories.every(st => jiraStory.includes(st.key)) ? 'selected' : ''}`}
                      onClick={selectAllStories}
                    >
                      <input
                        type="checkbox"
                        checked={filteredStories.every(st => jiraStory.includes(st.key))}
                        onChange={() => {}}
                        className="story-checkbox"
                      />
                      <span className="story-option-text select-all-text">All ({filteredStories.length})</span>
                    </div>
                    {filteredStories.map((st) => (
                      <div
                        key={st.id}
                        className={`story-dropdown-option ${jiraStory.includes(st.key) ? 'selected' : ''}`}
                        onClick={() => toggleStorySelection(st.key)}
                      >
                        <input
                          type="checkbox"
                          checked={jiraStory.includes(st.key)}
                          onChange={() => {}}
                          className="story-checkbox"
                        />
                        <span className="story-option-text">{st.key} - {st.summary}</span>
                      </div>
                    ))}
                  </>
                )}
              </div>,
              document.body
            )}
          </div>
          {storiesError && <div className="jira-error">{storiesError}</div>}
          {/* Generate Tests Button - COMMENTED OUT
          <div className="fetch-button-row">
            <motion.button
              className="generate-tests-btn"
              onClick={handleGenerate}
              disabled={jiraStory.length === 0 || generateStatus?.type === 'loading'}
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
            >
              {generateStatus?.type === 'loading' ? 'Generating...' : 'Generate Tests'}
            </motion.button>
          </div>
          */}
        </motion.div>

        {/* Jira Ticket input row - COMMENTED OUT
        <motion.div className="jira-input-area" variants={itemVariants}>
          <label className="jira-input-label" htmlFor="jiraIssueKey">Jira Ticket</label>
          <div className="jira-input-row">
            <input
              id="jiraIssueKey"
              type="text"
              value={jiraIssueKey}
              className="endpoint-input"
              onChange={(e) => {
                setJiraIssueKey(e.target.value);
                if (jiraTextFileContent) {
                  setJiraTextFileContent('');
                  setJiraTextFileName('');
                  setJiraIssue(null);
                  setJiraFetchError(null);
                }
              }}
              placeholder="e.g. ABC-123"
              onKeyDown={(e) => { if (e.key === 'Enter') fetchJiraIssue(); }}
            />
            <motion.button
              className="fetch-jira-btn"
              onClick={fetchJiraIssue}
              disabled={!jiraIssueKey || jiraLoading || !!jiraTextFileContent}
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
            >
              {jiraLoading ? '…' : 'Fetch'}
            </motion.button>
          </div>
        </motion.div>
        */}

        {/* Jira details panel placeholder */}
        <motion.div className="jira-details-panel" variants={itemVariants}>
          {jiraFetchError ? (
            <div className="jira-panel-error">
              <span className="error-icon">⚠️</span>
              <p>{jiraFetchError}</p>
            </div>
          ) : jiraLoading ? (
            <div className="jira-panel-loading">
              <motion.div 
                className="loading-spinner"
                animate={{ rotate: 360 }}
                transition={{ duration: 1, repeat: Infinity, ease: "linear" }}
              >
                ⏳
              </motion.div>
              <p>Fetching Jira issue...</p>
            </div>
          ) : jiraIssue ? (
            <div className="jira-panel-success">
              <span className="success-icon">✅</span>
              <p>Issue <strong>{jiraIssue.key}</strong> loaded successfully.</p>
              <button 
                className="view-details-btn"
                onClick={() => setShowJiraModal(true)}
              >
                View Details
              </button>
            </div>
          ) : (
            <div className="jira-panel-empty">
              <motion.div 
                className="jira-panel-empty-icon"
                animate={{ 
                  scale: [1, 1.1, 1],
                  rotate: [0, 5, -5, 0]
                }}
                transition={{ duration: 2, repeat: Infinity }}
              >
                🎫
              </motion.div>
              <p>Enter a Jira ticket key and click <strong>Fetch Issue</strong>, or upload a <strong>.txt</strong> file below.</p>
            </div>
          )}
        </motion.div>

        {/* Jira Details Modal */}
        {showJiraModal && jiraIssue && ReactDOM.createPortal(
          <div className="modal-overlay jira-modal-overlay" onClick={() => setShowJiraModal(false)}>
            <motion.div 
              className="modal jira-modal"
              onClick={(e) => e.stopPropagation()}
              initial={{ opacity: 0, scale: 0.95, y: -20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: -20 }}
              transition={{ duration: 0.25 }}
            >
              <div className="jira-modal-header">
                <h3>🎫 Jira Issue Details</h3>
                <button className="modal-close-btn" onClick={() => setShowJiraModal(false)}>×</button>
              </div>
              <div className="jira-modal-content">
                <JiraIssueDetail
                  issue={jiraIssue}
                  loading={jiraLoading}
                  error={jiraFetchError}
                  testCases={jiraTestCases}
                  onClear={() => {
                    setJiraIssueKey('');
                    setJiraIssue(null);
                    setJiraTextFileContent('');
                    setJiraTextFileName('');
                    setJiraTestCases([]);
                    setJiraDescription('');
                    setJiraSummary('');
                    setJiraBaseUrl('');
                    setShowJiraModal(false);
                  }}
                />
              </div>
              <div className="modal-buttons">
                <button 
                  className="modal-btn cancel" 
                  onClick={() => {
                    setJiraIssueKey('');
                    setJiraIssue(null);
                    setJiraTextFileContent('');
                    setJiraTextFileName('');
                    setJiraTestCases([]);
                    setJiraDescription('');
                    setJiraSummary('');
                    setJiraBaseUrl('');
                    setShowJiraModal(false);
                  }}
                >
                  Cancel
                </button>
                <button 
                  className="modal-btn ok" 
                  onClick={() => setShowJiraModal(false)}
                >
                  OK
                </button>
              </div>
            </motion.div>
          </div>,
          document.body
        )}

        {/* Epic View Modal */}
        {showEpicViewModal && ReactDOM.createPortal(
          <div className="modal-overlay selection-modal-overlay" onClick={() => setShowEpicViewModal(false)}>
            <motion.div 
              className="modal selection-modal"
              onClick={(e) => e.stopPropagation()}
              initial={{ opacity: 0, scale: 0.95, y: -20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: -20 }}
              transition={{ duration: 0.2 }}
            >
              <div className="selection-modal-header">
                <h3>📋 Selected Epics ({jiraEpic.length})</h3>
                <button className="modal-close-btn" onClick={() => setShowEpicViewModal(false)}>×</button>
              </div>
              <div className="selection-modal-content">
                {jiraEpic.length === 0 ? (
                  <p className="no-selection">No epics selected</p>
                ) : (
                  <div className="selection-chips">
                    {jiraEpic.map((epicKey) => {
                      const ep = jiraEpics.find((e) => e.key === epicKey);
                      return (
                        <div key={epicKey} className="selection-chip epic-chip">
                          <span className="chip-key">{epicKey}</span>
                          <span className="chip-summary">{ep?.summary || 'Loading...'}</span>
                          <button
                            type="button"
                            className="chip-remove"
                            onClick={() => removeEpic(epicKey)}
                            title="Remove"
                          >
                            ×
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className="modal-buttons">
                <button className="modal-btn ok" onClick={() => setShowEpicViewModal(false)}>
                  Done
                </button>
              </div>
            </motion.div>
          </div>,
          document.body
        )}

        {/* Story View Modal */}
        {showStoryViewModal && ReactDOM.createPortal(
          <div className="modal-overlay selection-modal-overlay" onClick={() => setShowStoryViewModal(false)}>
            <motion.div 
              className="modal selection-modal story-url-modal"
              onClick={(e) => e.stopPropagation()}
              initial={{ opacity: 0, scale: 0.95, y: -20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: -20 }}
              transition={{ duration: 0.2 }}
            >
              <div className="selection-modal-header">
                <h3>📝 Selected Stories ({jiraStory.length})</h3>
                <button className="modal-close-btn" onClick={() => setShowStoryViewModal(false)}>×</button>
              </div>
              <div className="selection-modal-content">
                {jiraStory.length === 0 ? (
                  <p className="no-selection">No stories selected</p>
                ) : (
                  <div className="story-url-list">
                    {jiraStory.map((storyKey) => {
                      const st = (jiraStories || []).find((s) => s.key === storyKey);
                      return (
                        <div key={storyKey} className="story-url-item">
                          <div className="story-url-header">
                            <span className="chip-key">{storyKey}</span>
                            <span className="chip-summary">{st?.summary || 'Loading...'}</span>
                            <button
                              type="button"
                              className="chip-remove"
                              onClick={() => removeStory(storyKey)}
                              title="Remove"
                            >
                              ×
                            </button>
                          </div>
                          <div className="story-url-input-row">
                            <label className="story-url-label">Testing URL</label>
                            <input
                              type="text"
                              className="story-url-input"
                              placeholder="http://localhost:4000"
                              value={storyTestUrls[storyKey] || ''}
                              onChange={(e) => updateStoryTestUrl(storyKey, e.target.value)}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className="modal-buttons">
                <button className="modal-btn ok" onClick={() => setShowStoryViewModal(false)}>
                  Done
                </button>
              </div>
            </motion.div>
          </div>,
          document.body
        )}

        {/* Status View Modal */}
        {showStatusViewModal && ReactDOM.createPortal(
          <div className="modal-overlay selection-modal-overlay" onClick={() => setShowStatusViewModal(false)}>
            <motion.div 
              className="modal selection-modal status-view-modal"
              onClick={(e) => e.stopPropagation()}
              initial={{ opacity: 0, scale: 0.95, y: -20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: -20 }}
              transition={{ duration: 0.2 }}
            >
              <div className="selection-modal-header">
                <h3>📋 Selected Status</h3>
                <button className="modal-close-btn" onClick={() => setShowStatusViewModal(false)}>×</button>
              </div>
              <div className="selection-modal-content">
                {!selectedStatus ? (
                  <p className="no-selection">No status selected</p>
                ) : (
                  <div className="selection-chips">
                    <div className="selection-chip status-chip">
                      <span className="chip-key">{selectedStatus}</span>
                      <button
                        type="button"
                        className="chip-remove"
                        onClick={() => { setSelectedStatus(''); setShowStatusViewModal(false); }}
                        title="Clear"
                      >
                        ×
                      </button>
                    </div>
                  </div>
                )}
              </div>
              <div className="modal-buttons">
                <button className="modal-btn ok" onClick={() => setShowStatusViewModal(false)}>
                  Done
                </button>
              </div>
            </motion.div>
          </div>,
          document.body
        )}

        {/* Upload Jira Text — pinned to bottom */}
        <motion.div className="jira-upload-footer" variants={itemVariants}>
          <input
            ref={jiraTextFileInputRef}
            type="file"
            accept=".txt,text/plain"
            style={{ display: 'none' }}
            onChange={handleJiraTextUpload}
          />
          <motion.button
            className="endpoint-btn-row upload-jira-text-btn"
            onClick={() => jiraTextFileInputRef.current?.click()}
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
          >
            Upload Jira Text
          </motion.button>
          {!accessToken ? (
            <button
              type="button"
              className="endpoint-btn-row jira-oauth-link-btn"
              onClick={redirectJiraLogin}
            >
              Sign in to Jira
            </button>
          ) : (
            <button
              type="button"
              className="endpoint-btn-row jira-oauth-link-btn"
              onClick={() => {
                setAccessToken(null);
                try {
                  localStorage.removeItem('jira_access_token');
                } catch (_) {
                  /* ignore */
                }
              }}
            >
              Disconnect Jira
            </button>
          )}
        </motion.div>

      </motion.div>
    </motion.div>
  );
}

export default InputSection;
