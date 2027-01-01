export { buildAtlas, topicsOf, wordsOf, PURPOSES, TOPICS } from "./atlas.ts";
export type { Atlas, AtlasOptions, CloneClass, Member, PurposeRow, RepoRow, SharedName } from "./atlas.ts";
export { API_DURATION_METRIC, API_KINDS, API_NAMES_METRIC, apiDeclarations, apiKindOf, apiKinds, apiKindsMarkdown, ghFiles, kindsOfReport, matchOfReport, shareOf, WRAP_FORMAT, wrapOf, WRAPS_REPO } from "./api-kinds.ts";
export type { ApiDeclaration, ApiFiles, ApiHome, ApiKind, ApiKindsReport, ApiMatch, AreaKinds, FailedRead, KindCounts, KindTable, PackageDeclarations, PackageKinds, Wrap } from "./api-kinds.ts";
export { hostOf, outsideOfSource, programOf } from "./outside-source.ts";
export type { FileUse } from "./outside-source.ts";
export { OUTSIDE_DURATION_METRIC, PAGE_HOSTS, SERVICES, SERVICE_SUFFIXES, isPageHost, outsideMarkdown, outsideUse, serviceOf } from "./outside-use.ts";
export type { OutsideCount, OutsideReport, OutsideRepo, OutsideRow, UnreadFile } from "./outside-use.ts";
export { CHURN_DAYS, churnLogArgs, churnOfLog, churnOfRepo, isShallow } from "./churn.ts";
export type { FileChurn } from "./churn.ts";
export { CLONE_ARGS, clonePublic, cloneStop, cloneUrl, isSafeName, listArgs, originOf, ownedRepos, ownerMap, ownerOfCheckout, ownerOfRemote, ownersOption, publicNames, repoNames } from "./clone.ts";
export type { CloneResult, FailedClone, OwnedRepo } from "./clone.ts";
export { ATLAS_SCOPE, GH_BACKOFF, GH_DOWNLOAD_TIMEOUT_MS, GH_DURATION_METRIC, GH_TIMEOUT_MS, GH_TRIES, GH_TRIES_METRIC, GhError, gh, ghCommand, ghFault } from "./gh.ts";
export type { GhCall, GhFault, GhOptions } from "./gh.ts";
export { CLONE_STALL_S, CLONE_TIMEOUT_MS, GIT_DURATION_METRIC, GIT_TRIES_METRIC, GitError, gitClone, gitFault } from "./git-clone.ts";
export type { GitCloneOptions } from "./git-clone.ts";
export { CALL_BACKOFF, CALL_TRIES, CallError, callWithTries } from "./tries.ts";
export type { CallFault, TriedCall, TriedProgram, TryOptions } from "./tries.ts";
export { LOGINS, OWNERS, sharedNames } from "./owners.ts";
export type { Owner } from "./owners.ts";
export { DEFAULT_IO, FIRST_DEPLOY_EXIT, PAGES_ARTIFACT, TREND_PATH, artifactArgs, lastRunArgs, previousTrend, trendUrls } from "./previous-trend.ts";
export type { FetchReply, PreviousTrend, PreviousTrendIo, PreviousTrendOptions } from "./previous-trend.ts";
export {
  changedRepos,
  DELAY_DAYS,
  delayStats,
  freshMarkdown,
  FRESHNESS_HOURS,
  headOfLsRemote,
  indexedHeads,
  lsRemoteArgs,
  remoteHeads,
  staleRepos,
  type DelayStats,
  type FreshReport,
  type IndexedHead,
  type RemoteHead,
  type BehindRepo,
} from "./fresh.ts";
export { corpusSize, corpusSizeMarkdown, readCorpusSize, SIZE_QUERY, sizeArgs, sizesOf } from "./size.ts";
export type { CorpusSize, GroupSize, RepoSize } from "./size.ts";
export { atlasMarkdown } from "./report.ts";
export { commitTimeOf, gitFiles, hasGeneratedHeader, headerOf, headOf, isChosen, isFileChoice, isSource, lineOf, lineStarts, linguistGenerated, maxBytesOf, packageOf, scanRepo, scanSource, FILE_CHOICES, GENERATED, GENERATED_HEADER, HEADER_BYTES, MAX_BYTES, PUBLISHED_MAX_BYTES, SKIP, SOURCE, TEST } from "./scan.ts";
export type { Export, FileChoice, FileScan, RepoScan, Unit } from "./scan.ts";
export { shapeOf, shapeTokens } from "./shape.ts";
export type { AstNode, Shape } from "./shape.ts";
export { buildCorpus, corpusMarkdown, corpusOfRepo, countRepo, kindOf, lineCounts, FILE_KINDS } from "./corpus.ts";
export type { Corpus, CorpusFile, FileKind, KindCount, RepoCorpus } from "./corpus.ts";
export { calleeText, cognitiveOf, commentsOf, complexityOf, factsOf, syntaxOf, typeShapeOf, FACTS_VERSION } from "./facts.ts";
export type { CallSiteFact, ExportFact, FileFacts, FunctionFact, GlobalFact, GlobalUse, ImportFact, ImportKind, MarkerFact, MarkerKind, SymbolFact, SymbolKind, Syntax } from "./facts.ts";
export { cloneHashes, literalText, statementHashes, typeHash } from "./hashes.ts";
export type { StatementHash } from "./hashes.ts";
export { likenessOf, nearClones, nearCopiesOf, nearPairs, statementsOf, statementText, NEAR_MIN_LIKENESS, NEAR_MIN_STATEMENTS } from "./near.ts";
export type { Likeness, NearCopy, NearGroupPair, NearOptions, NearPair } from "./near.ts";
export type { CloneHashes } from "./hashes.ts";
export { cacheOf, factsKey, factsOfRepo, treeOf } from "./blobs.ts";
export type { BlobFacts, FactsCache, FactsLine, FileRecord, ScanCounts, TreeEntry } from "./blobs.ts";
export { factsMarkdown, factsSummary, gateVerdict, CLASS_MIN_NODES } from "./summary.ts";
export type { FactsSummary, GateVerdict, Unread } from "./summary.ts";
export { Catalog, CATALOG_SCHEMA, readOnlyCatalog } from "./store.ts";
export type { Label, ReadSubject } from "./store.ts";
export { DEBT_KINDS, debtOf } from "./debt.ts";
export type { Debt, DebtKind } from "./debt.ts";
export { PULL_PAGE, ghGraphql, pullsOfOwner, pullsOfOwners } from "./pulls.ts";
export type { GraphqlCall, OpenPull, PullsByRepo, PullsRead } from "./pulls.ts";
export { ATLAS_GATES, ATLAS_REPO, GATE_REPOS_METRIC, gateRecordsOfRepo, gatesMarkdown, gateStepsOf, gateUse } from "./gates.ts";
export type { AtlasGate, GateRecords, GateReport, GateStep, GateUse, GateUser } from "./gates.ts";
export { PULL_AGE_LIMIT, TENET_CHECKS, TENETS_VERSION, debtMarkers, pullAges, tenetExport, tenetsMarkdown } from "./tenets.ts";
export type { DebtMarker, PullAge, TenetCheck, TenetCheckId, TenetCheckRule, TenetExport, TenetRow, TenetTotal, TenetUnread } from "./tenets.ts";
export { CATALOG_COLUMNS, CATALOG_VIEWS, queryOf } from "./query.ts";
export type { CatalogColumns, CatalogQuery, CatalogTables, ColumnType, ValueOf } from "./query.ts";
export { CLONE_LEVELS, cloneClasses, complexFunctions, copiesOf, duplication, importersOf, markerCounts, membersOf } from "./queries.ts";
export type { CloneLevel, CloneOptions, HashClass, ComplexFunction, Duplication, FunctionPlace, ImportPlace, LevelDuplication, MarkerCount } from "./queries.ts";
export { agreementOf, OTHER_LIMIT } from "./agreement.ts";
export type { AgreementFile, ConfusionCell, DraftLabel, OtherCheck, TaskAgreement } from "./agreement.ts";
export { verdictOf } from "./verdict.ts";
export type { PersonAnswer, TaskVerdict, TruthLabel, VerdictFile } from "./verdict.ts";
export { COVERAGE_GATE_METRIC, COVERAGE_GATE_STATES, coverageGate } from "./coverage-gate.ts";
export type { CoverageGateReport, CoverageGateState, CoverageUnread } from "./coverage-gate.ts";
export { ANSWERS_METRIC, categoryAnswers, categorySheet, CategorySheetSchema, CheckAnswerSchema, sheetOf, withAnswers } from "./category-answers.ts";
export type { CategorySheet, CheckAnswer, SheetItem } from "./category-answers.ts";
export { categoryCheck, categoryCheckMarkdown, CategoryCheckSchema, categoryFigures, categorySample, CHECK_DURATION_METRIC, CHECK_ITEMS_METRIC, CHECK_MIN_ITEMS, CHECK_PLAN, CHECK_TARGET, CHECK_VERSION, drawCheck, GivenLabelSchema, recallOf } from "./category-check.ts";
export type { CategoryCheck, CategoryCheckResult, CategoryFigure, CheckItem, CheckShare, CheckState, GivenLabel } from "./category-check.ts";
export { spanOf } from "./span.ts";
export { categoriesOf, categoryTable, homeFacts, labelsOfLine, OTHER_RATERS_NOTE, PERSON_NOTE, precisionOf, precisionOfRater, raterOfText, REFERENCE_NOTE, REFERENCE_VERSION, referenceMarkdown, referenceOf, TEST_SUPPORT, MONOREPOS, moveOf, packageCallsOf, placeKey } from "./reference.ts";
export type { FactLabel, LabelPair, LabelPrecision, MoveCaller, MoveKind, PrecisionFile, Rater, RaterLabel, ReferenceFile, ReferenceLabel, ReferenceTask } from "./reference.ts";
export { AUDIT_EXPECTED, SAMPLE_PLAN, SAMPLE_VERSION, auditOf, drawSample, populationOf, sampleFile, sizedTasks } from "./sample.ts";
export type { SampleFile, SampleItem, SizedTask, TaskTarget } from "./sample.ts";
export { TREND_VERSION, addPoint, filterTrend, pointTotals, trendPoint } from "./trend.ts";
export type { PointTotals, RepoPoint, Trend, TrendPoint } from "./trend.ts";
export { homeCandidates } from "./candidates.ts";
export type { HomeCandidate, HomeCopy } from "./candidates.ts";
export { CATALOG_READ_EFFECTS, CATALOG_WRITE_EFFECTS, NAME_MATCHES, TOOL_ROW_LIMIT, atlasTools, catalogRepos, findFunctions } from "./tools.ts";
export type { AtlasToolsOptions, CatalogRepo, CopyCounts, FindOptions, FoundFunction, NameMatch } from "./tools.ts";
export { MCP_INSTRUCTIONS, mcpCommand, toolCommand } from "./tools-cli.ts";
export { DEPENDENCY_FIELDS, manifestOf, manifestsOfRepo, rangeKind } from "./manifests.ts";
export type { DependencyFact, DependencyField, ManifestFacts, ManifestRecord, RangeKind } from "./manifests.ts";
export { UNRESOLVED_KINDS, pinnedDependencies, rangeDrift, versionDrift } from "./dependencies.ts";
export type { DependencyPlace, DependencyRange, PinnedDependency, RangeDrift, ResolvedVersion, VersionDrift } from "./dependencies.ts";
export { LOCK_FIELDS, MAX_LOCK_BYTES, bareVersion, lockfileOf, lockfilesOfRepo } from "./lockfiles.ts";
export { roadmapOf, roadmapsOfRepo } from "./roadmaps.ts";
export type { RoadmapItemFact, RoadmapRecord, StatusClass } from "./roadmaps.ts";
export { PLAN_STOP_WORDS, PLANNED_VERSION, planWords, plannedDuplication, plannedMarkdown, plannedPairs } from "./planned.ts";
export type { PlanItem, PlannedOptions, PlannedPair } from "./planned.ts";
export { HOTSPOT_LIMIT, hotspotReading } from "./ratchet-hotspot.ts";
export type { HotspotFacts, HotspotReading, HotspotRow } from "./ratchet-hotspot.ts";
export { notes, printer } from "./print.ts";
export { FAN_OUT_BATCH, FIRST_PROMPT_VERSION, JUDGMENT_COST, fanOutMarkdown, fanOutPlan, judgmentTokens, planFanOut } from "./fan-out.ts";
export type { FanOutOptions, FanOutPlan, PaidJudgment } from "./fan-out.ts";
export { FAN_IN_SITES_METRIC, fanInKey, fanInOf, repoFanIn } from "./fan-in.ts";
export type { FanInFile, FanInPackage, FanInSymbol, RepoFanIn } from "./fan-in.ts";
export { DIMENSION_PRECISION_GATE, DIMENSIONS, DIMENSIONS_VERSION, codeIndex, dimensionCatalog, dimensionCounts, dimensionSummaries, dimensionsMarkdown } from "./dimensions.ts";
export type { CodeIndex, Dimension, DimensionCatalog, DimensionGap, DimensionPrecision, DimensionRow, DimensionScope, DimensionSummary, Extractor, FunctionIndexRow, ModuleIndexRow, PullIndexRow, RepoIndexRow } from "./dimensions.ts";
export { formulaLeads, formulaLeadsMarkdown } from "./formula-leads.ts";
export type { FormulaLeads } from "./formula-leads.ts";
export { KNOWN_FORMULAS, formulaHome } from "./formula-homes.ts";
export type { FormulaHome, KnownFormula } from "./formula-homes.ts";
export {
  CLAIM_MIN_JUDGED,
  FIRST_FORMULAS_VERSION,
  FORMULA_MIN_LEAD,
  FORMULA_MIN_RECORD,
  FORMULA_COPY_GATE,
  FORMULA_HOME_GATE,
  FORMULA_MEMBER_GATE,
  FORMULAS_VERSION,
  GENERIC_FORMULAS,
  LABEL_CLAIMS,
  claimPrecision,
  fileKey,
  formulaClasses,
  formulaHash,
  formulaOf,
  formulaPrecision,
  formulaRecall,
  formulaReport,
  formulaRows,
  formulasMarkdown,
  skeletonOf,
} from "./formulas.ts";
export type {
  ClaimPrecision,
  FormulaClaim,
  FormulaClass,
  FormulaClassOptions,
  FormulaFact,
  FormulaLabel,
  FormulaMember,
  FormulaPrecision,
  FormulaRecall,
  FormulaReport,
  FormulaRow,
  FormulaVerdict,
  GenericFormula,
  OwnerFind,
  Skeleton,
} from "./formulas.ts";
export type { LockfileFacts, LockfileRecord, ResolvedFact } from "./lockfiles.ts";
export {
  DRIFT_STATES,
  STAMP_PATH,
  STAMP_MAIN,
  TEMPLATE_CLONE,
  TEMPLATE_REPO,
  driftMarkdown,
  fileOfTarget,
  keepListOf,
  keepListOfRepo,
  localForm,
  pinAge,
  pinFreshness,
  pinLag,
  PIN_AGE_LIMIT,
  stampFreshness,
  stampCheckOfRepo,
  pinsOf,
  templateDrift,
  templateRecordsOfRepo,
  templateVersionsOfRepo,
  workflowForm,
} from "./templates.ts";
export type { DriftState, PinAgeOptions, PinAges, PinDrift, PinFreshness, PinLag, PinLags, RepoPinAge, StaleRepo, StampCheck, StampFileCheck, StampFreshness, TemplateChange, TemplateVersion, TemplateVersions, RepoDrift, TemplateDrift, TemplateFileRecord, TemplatePin, TemplateRecords } from "./templates.ts";
export { CONVENTIONS_VERSION, INSTALL_RULES, conventionsBreaks, conventionsCheckOfRepo, conventionsMarkdown } from "./conventions.ts";
export type { ConventionsBreak, ConventionsBreaks, ConventionsCheck, ConventionsRule, RuleBreaks, RuleStatus } from "./conventions.ts";
export { ISSUE_LABEL, ISSUE_STEPS_METRIC, ISSUE_VERDICTS, ISSUES_READ_LIMIT, NEW_ISSUES_LIMIT, applyIssues, complexFindings, findingPrecision, findingsOfRepo, inTurns, issueBody, issuesOf, markOfBody, planIssues, stepCalls, verdictLabel, verdictOfLabels } from "./issues.ts";
export type { Finding, FindingSpot } from "./finding.ts";
export type { AtlasIssue, FindingPlace, FindingPrecision, FindingsRead, IssuePlan, IssueStep, IssueVerdict } from "./issues.ts";
export { COPIED_KIND, COPIED_LIMIT, copiedFindings } from "./copied-findings.ts";
export { PLANNED_STEPS_METRIC, PLAN_DURATION_METRIC, planOfFindings, scanFindings } from "./issue-plan.ts";
export type { IssueDryRun } from "./issue-plan.ts";
export { issuesMarkdown } from "./issues-cli.ts";
export { syncIssues } from "./issue-sync.ts";
export type { IssuesResult, SyncOptions } from "./issue-sync.ts";
export { CI_BASE_VARIABLE, commitBefore, defaultBase } from "./ratchet-base.ts";
export type { GitCall } from "./ratchet-base.ts";
export { RATCHET_CHECKS_METRIC, RATCHET_DIMENSIONS, RATCHET_DURATION_METRIC, RATCHET_LIMITS, RATCHET_VERSION, allowancesOf, blobsOf, changedFilesOf, compareRatchet, crossedOf, earlierForms, functionsOfSource, ratchet, ratchetAnnotations, ratchetMarkdown, ratchetVerdict } from "./ratchet.ts";
export { CONTEXT_BUDGET, CONTEXT_DURATION_METRIC, CONTEXT_PARTS_METRIC, changeContext } from "./change-context.ts";
export type { ChangeContext, ChangeContextOptions } from "./change-context.ts";
export { HISTORY_CHANGES, HISTORY_CHANGES_METRIC, HISTORY_DURATION_METRIC, HISTORY_LIMITS, HISTORY_MIN_COMPARED, HISTORY_RULES, RATCHET_HISTORY_VERSION, brokenRules, ratchetHistory, ratchetHistoryMarkdown } from "./ratchet-history.ts";
export type { HistoryBreak, HistoryNoRead, HistoryRepo, HistoryRule, HistoryShare, LimitShare, RatchetHistory, RatchetHistoryOptions } from "./ratchet-history.ts";
export { SUMMARY_CHECK, ratchetPatch } from "./ratchet-patch.ts";
export { RATCHET_STATES, RATCHET_USE_DURATION_METRIC, RATCHET_USE_METRIC, gatesOfOwner, gatesOfOwners, ratchetJobsOf, ratchetUse, ratchetUseMarkdown, ratchetUseOf, ratchetUserOf, requiredChecks, withReplacement, withShared, workflowOfCheck } from "./ratchet-use.ts";
export type { GatesRead, RatchetJob, RatchetState, RatchetUseRead, RatchetUseReport, RatchetUser, RepoGates, RepositoryRuleset, WorkflowReplacement, WorkflowText } from "./ratchet-use.ts";
export type { ChangedFile, RatchetAllowance, RatchetComparison, RatchetDimension, RatchetFunction, RatchetOptions, RatchetReport, RatchetRow, RatchetUnread, RatchetValues, RatchetVerdict } from "./ratchet.ts";
export { repoOfRemote, rescanRepo, scanRepoInto } from "./rescan.ts";
export type { RepoScanResult, RescanResult } from "./rescan.ts";
export { QUERY_SET_LIMITS, QUERY_SET_VERSION, querySet } from "./query-set.ts";
export type { ExactClass, QuerySet, QuerySetLimits, RepoCommit } from "./query-set.ts";
