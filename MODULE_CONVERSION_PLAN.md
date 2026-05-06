# S2J Module-by-Module Conversion Plan
## Enterprise-Scale Smalltalk to Java/React/MongoDB Migration Strategy

### Executive Summary

The client has 70+ modules representing 30+ years of Smalltalk legacy code (Cincom Object Studio 8.x). The current S2J system handles single-file conversions well. This plan extends it to support module-by-module enterprise migration — converting one module at a time with dependency tracking, progress monitoring, and quality gates at each stage.

---

## 1. Understanding Smalltalk Module Structure

### How Enterprise Smalltalk Codebases Are Organized

A Smalltalk "module" is not a single file — it is a logical grouping that typically spans:

| Layer | Contains | Maps To |
|-------|----------|---------|
| Front-End (UI) | Morphic/VisualWorks views, Seaside WAComponents, CwWidgets | React components, pages, state management |
| Business Logic | Domain models, services, transaction handlers, message dispatchers | Spring Boot services, controllers, DTOs |
| Data Access | GLORP mappings, database adapters, stored procedures, SQL | Spring Data repositories, MongoDB schemas, ETL scripts |
| Cross-Cutting | Logging, auth, config, exception handling, event buses | Spring AOP, middleware, shared libraries |

### Cincom Object Studio 8.x Specifics
- Parcels — the deployment unit (like a JAR), can contain multiple packages
- Packages — named groups of classes (e.g., Finance-Core, Finance-UI)
- Categories — sub-groupings within a package (e.g., initialization, operations, rendering)
- Class prefixes — common convention: Os (Object Studio), Cw (Common Widgets), Ep (Enterprise Platform)
- Namespaces — Cincom supports formal namespaces, often matching module boundaries

### Key Insight
A single "module" in the client's system likely maps to a Parcel containing:
- 1 front-end package (5-50 UI classes)
- 1-3 business logic packages (10-100 domain classes)
- 1 data access package (5-30 classes)
- Shared dependencies on 2-5 other modules

---

## 2. Module Detection — Already Built Into S2J

The smalltalk_analyzer_agent already has a detect.module_boundaries skill that:

1. Analyzes class name prefixes — clusters classes by shared prefixes
2. Traces dependency graphs — maps inter-class and inter-package dependencies
3. Identifies module boundaries — outputs a structured module_boundaries object with:
   - Module ID, name, list of classes
   - Complexity estimate
   - Inter-module dependencies

What needs to change: Currently this runs once per uploaded file. For module-by-module conversion, we need a two-phase approach:
- Phase 1: Discovery — Upload the entire codebase for analysis only (no conversion). Get the module map.
- Phase 2: Convert — Convert one module at a time using the module map for context.

---

## 3. Proposed Architecture Changes

### 3.1 New API Endpoints

    POST /api/project/create
      Upload full codebase, run module detection only
      Returns: project_id, module_map, dependency_graph

    GET /api/project/{project_id}/modules
      List all detected modules with status

    POST /api/project/{project_id}/module/{module_id}/convert
      Convert a single module (middleware, web, or data layer)
      Uses context from previously converted modules

    GET /api/project/{project_id}/module/{module_id}/status
      Conversion progress for a specific module

    GET /api/project/{project_id}/progress
      Overall project progress (X/70 modules done)

    POST /api/project/{project_id}/module/{module_id}/validate
      Run integration validation against other converted modules

### 3.2 Project-Level State Management

    /projects/
      {project_id}/
        project.json           <- Module map, dependencies, overall config
        module_map.json        <- All detected modules with metadata
        dependency_graph.json  <- Inter-module dependency DAG
        modules/
          {module_id}/
            config.json        <- Module-specific conversion settings
            status.json        <- Current status (pending/in-progress/completed/failed)
            analysis/          <- Smalltalk analysis output
            middleware/        <- Java/Spring Boot output
            web/               <- React output
            data/              <- MongoDB output
            validation/        <- Cross-module validation results

### 3.3 Dependency-Aware Conversion Order

The system should automatically suggest a conversion order based on the dependency graph:

1. Foundation modules first — Shared libraries, utilities, base classes (no dependencies)
2. Data layer modules — Database schemas, data access (depends only on foundation)
3. Business logic modules — Core domain (depends on data + foundation)
4. UI modules — Presentation layer (depends on business logic)
5. Integration modules — Cross-cutting concerns (depends on everything)

### 3.4 Cross-Module Context

When converting Module B that depends on Module A (already converted):
- Pass Module A's converted Java interfaces/DTOs as context to Module B's conversion
- The code_transformation_agent can reference Module A's Spring Boot services
- The react_generator_agent can reference Module A's React components
- This prevents duplicate code and ensures type compatibility

---

## 4. Dashboard Changes

### 4.1 New Project View
Replace single-file upload with a project management view showing:
- Project name and overall progress bar
- Module dependency graph (interactive visualization)
- Module list with status indicators (Done/Running/Queued/Blocked)
- Convert Next Module button and View Reports button

### 4.2 Module Detail View
Each module should show:
- Class list with complexity scores
- Dependencies (which other modules it imports from)
- Conversion type recommendation (middleware/web/data)
- Conversion output files
- Cross-module validation results

### 4.3 Progress Tracking
- Per-module status: Not started -> Analysis -> Conversion -> Validation -> Complete
- Per-layer status: Middleware / Web / Data (each tracked independently)
- Batch operations: Queue multiple modules for sequential conversion
- Dashboard metrics: Total classes converted, lines of code, time estimates

---

## 5. Conversion Strategy for 70+ Modules

### Phase 1: Discovery and Planning (Week 1-2)
1. Upload the entire Smalltalk codebase
2. Run module detection (no conversion)
3. Generate dependency graph and module map
4. Identify conversion order
5. Classify each module by type (UI-heavy, data-heavy, business logic)
6. Estimate effort per module based on complexity scores

### Phase 2: Foundation Modules (Week 3-4)
- Convert 5-10 foundation modules (shared utilities, base classes)
- These have no dependencies — safest starting point
- Establish the Java project structure, build system, shared libraries

### Phase 3: Core Business Modules (Week 5-12)
- Convert 20-30 core business logic modules
- Use bottom-up order from dependency graph
- Each module gets the context of previously converted modules
- Run cross-module validation after each batch

### Phase 4: UI and Integration Modules (Week 13-20)
- Convert remaining UI and integration modules
- These depend on business logic being done first
- React components can reference already-converted APIs

### Phase 5: System Integration and Testing (Week 21-24)
- Full system integration testing
- Cross-module validation
- Performance benchmarking
- Migration playbook finalization

### Estimated Timeline
| Phase | Modules | Duration |
|-------|---------|----------|
| Discovery | All 70+ | 2 weeks |
| Foundation | 5-10 | 2 weeks |
| Core Business | 20-30 | 8 weeks |
| UI and Integration | 30-40 | 8 weeks |
| System Testing | — | 4 weeks |
| Total | 70+ | ~24 weeks |

---

## 6. Technical Implementation Priorities

### Immediate (Can do now)
1. Add test samples — Use small Smalltalk files to verify each workstream (DONE)
2. Test all 3 workstreams end-to-end — Middleware, Web, Data
3. Fix any remaining pipeline issues — JMESPath routing, output extraction (DONE)

### Short-Term (Next 2-4 weeks)
4. Add project-level API endpoints — /api/project/create, module listing
5. Add module detection as standalone step — Run analysis without conversion
6. Add cross-module context passing — Share converted interfaces between modules
7. Update dashboard for project/module views

### Medium-Term (1-2 months)
8. Batch conversion queue — Convert multiple modules sequentially
9. Cross-module validation — Check converted modules work together
10. Progress tracking and reporting — Per-module, per-project metrics
11. Conversion order optimizer — Auto-suggest order from dependency graph

---

## 7. Key Risks and Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Cross-module dependencies not captured | Conversion errors, broken imports | Run full dependency analysis first; validate at each step |
| Module boundary detection inaccurate | Wrong conversion groupings | Manual override capability in dashboard; HITL review |
| LLM costs for 70+ modules | Budget overrun | Use small chunks; cache analysis results; only re-convert changed modules |
| Cincom-specific idioms not supported | Conversion failures | Extend analyzer with Cincom-specific parsing rules |
| Circular dependencies between modules | No valid conversion order | Break cycles with interface extraction; convert interfaces first |

---

## 8. Current System Status

| Capability | Status |
|-----------|--------|
| Smalltalk analysis (AST, hierarchy, dependencies) | Working |
| Module boundary detection | Built into analyzer |
| Type inference and mapping | Working |
| Middleware conversion (Java/Spring Boot) | Working |
| Web/UI conversion (React) | Working |
| Data conversion (SQL to MongoDB) | Needs verification |
| 3-workstream routing | Fixed (JMESPath, condition routing) |
| Output file extraction | Fixed (scans shared_state, agent_outputs) |
| Dashboard configuration | Fixed (auto-sets targets per workstream) |
| gpt-5.4 model across all branches | Done |
| Module-level project management | Needs building |
| Cross-module context passing | Needs building |
| Batch conversion queue | Needs building |
