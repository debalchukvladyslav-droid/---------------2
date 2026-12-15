// === js/main.js ===

// 1. ІМПОРТИ
import { supabase } from './supabase.js';
import { isSupabaseAuthUnavailable, isSupabaseProjectRestricted, SUPABASE_RESTRICTED_MESSAGE } from './supabase_errors.js';
import { loadBootProfile, isExpiredSessionError } from './boot_profile.js';
import { createDeferredAuthHandler, shouldRestartForAccountSwitch } from './auth_event_dispatch.js';
import { cacheValue, readCachedValue } from './local_data_store.js';
import { state } from './state.js';
import { getDefaultDayEntry, resolveMonthlyDayloss } from './data_utils.js';
import { hasImportedNetPnl } from './trade_filters.js';
import { toggleAuthMode, toggleAuthPasswordVisibility, handleAuth, logout, loadMentorStatusForAccount, activateMentorMode, deactivateMentorMode, applyAccessRights, saveMentorComment, savePrivateNote, loadPrivateNote, showResetStep, sendResetCode, verifyResetCode, applyNewPassword, resetPassword, showMigrationForm, canAccessMentorReviewQueue, mentorAcceptReviewRequest, ensureAuthUserProfile, rejectBlockedProfile, rejectPendingProfile, submitRegistrationRequest, isPasswordRecoveryUrl, showPasswordRecoveryForm } from './auth.js';
import { loadTeams, openTeamManager, createNewTeam, moveTrader, deleteTeam, renameTeam, deleteTraderProfile, renderTeamSidebar, switchUser } from './teams.js';
import { saveToLocal, saveJournalData, saveSettings, markJournalDayDirty, markAllJournalDirty, initializeApp, resetRuntimeDataForAccountSwitch, exportData, importData, loadMonth, loadTradeDays, resolveViewedUserId, setCurrentViewedUserId,
         loadBackgroundGallery, flushPendingDataSync } from './storage.js';
import { applyTheme, resetCustomTheme, saveThemeSettings, switchTab, toggleMobileSidebar, switchMainTab, scrollMainTabs, toggleMoreTabs, toggleMobileMoreMenu, closeMobileMoreMenu, bindMainTabRoutes, syncMainTabFromRoute, refreshCurrentMainTitle } from './ui.js';
import { shiftDate, selectDateFromInput, saveEntry, autoSaveCurrentDay, renderView, selectDate, updateAutoFlags, updateDashboardWidgets, initSelectors, renderSidebarTradesList } from './calendar.js';
import { onDayFormVisibilityChanged } from './day_stage.js';
import { toggleStatsDropdown, toggleTree, toggleStatsFilter, refreshStatsView, closeStatsDropdown, renderStatsSourceSelector, selectStatsSource, renderTradeTypeSelector, selectTradeTypeFilter, toggleStatsEquityMode, toggleStatsCompareMode, closeStatsCompareMode, openStatsComparisonWithTrader } from './stats.js';
import { buildExceptionKfRows, combineStatsSheetRows } from './stats_sheet_metrics.js';
import { pickSessionCriteriaHints, sessionCriteriaDateMatches } from './session_criteria_core.js';
import { renderErrorsList, addNewErrorType, deleteErrorType, renderChecklistDisplay, renderSettingsChecklist, addNewChecklistItem, deleteChecklistItem, saveChecklist, renderSidebarSliders, renderSettingsSliders, addNewSliderItem, deleteSliderItem, saveSlidersSettings, renderSettingsTradeTypes, addNewTradeType, deleteTradeType, saveTradeTypes, renderMyTradeTypes, addMyTradeType, deleteMyTradeType, saveMyTradeTypes, renderSettingsSituations, addPlaybookSituation, deletePlaybookSituation, savePlaybookSituations } from './settings.js';
import { openZoom, openZoomGallery, closeZoom, openOriginal, zoomStep, loadMoreUnassigned, assignImage, removeAssignedImage, deleteFileFromPC, loadImages, renderAssignedScreens, disposeScreensView, openScreenshotForTrade, getStorageUrl } from './gallery.js';
import { initStopReview, refreshStopReview } from './stop_review.js';
import { renderJournalScore } from './journal_score.js';
import { renderMarkdown } from './sanitize.js';
import { getAIAdvice, analyzeChart, analyzeTagPatterns, openSOSModal, closeSOSModal, sendSOSMessage, sendDataChatMessage, renderAIAdviceUI, loadAIChatHistory, switchAITab, bookmarkAIChat, renderSavedAIChats, deleteSavedAI, applyAIQuickPrompt } from './ai.js';
import { cleanupUnusedAIRequests } from './ai/client.js';
import { loadLatestCoachInsight, requestSessionCoachAnalysis } from './proactive_coach.js';
import { setupOCRDrawing, loadLatestImageForOCR, saveVisualOCRSettings, editTicker, forceScan, updateBadgeUI, runOCR, enqueueOCR, enqueueBackgroundOCRForAllScreens, getOCRQueueStatus } from './ocr.js';
import { importFondexxReport, importPPROReport, importFondexxTrades, importFondexxSummaryByDate } from './parsers.js';
import { renderPlaybook, addPlaybookSetup, editPlaybookSetup, savePlaybookSetup, deletePlaybookSetup, getPlaybookContext, getPlaybookForSituation, loadPlaybook } from './playbook.js';
import { initSidebarAccount, refreshSidebarAccount } from './sidebar_account.js';
import { initMentorReviewUI, refreshMentorReviewQueue, setMentorReviewNavBadges } from './mentor_review.js';

import { initTradesView, populateDateSelect, populateSymbolSelect, loadTradeChart, openTradesAtDayIndex, getActiveTradeContext } from './trades_view2.js';
import { initSheetTableView, saveSheetMapping, backfillCumulativeCalendarGaps } from './sheet_table.js';
import { renderTradesDatagrid, disposeTradesDatagrid, TRADE_TYPES } from './trades_datagrid.js';
import { initNotifications } from './notifications.js';
import { submitReviewRequest, refreshReviewRequestButtons } from './review_requests.js';
import { parseDecimalInput, showToast } from './utils.js';
import { connectGoogleDrive, syncDriveScreenshots, updateDriveUI, disconnectGoogleDrive, startDriveAutoSync, tryRestoreDriveToken } from './drive.js';
import { initPlaybookChart } from './playbook_chart.js';
import { renderDashboardNews, refreshDashboardNews, refreshLiveNewsModal, openLiveNewsModal, closeLiveNewsModal } from './news.js';
import { renderDashQuote } from './dash_quotes.js';
import { renderMarketSentiment, refreshMarketSentiment, openMarketSentimentSource } from './market_sentiment.js';
import { renderMarketAggressiveness } from './market_aggressiveness.js';
import { renderNextSessionAggressiveness } from './next_session_aggressiveness.js';
import {
    createCompressedBackup,
    deleteCompressedBackup,
    downloadCompressedBackup,
    listCompressedBackups,
    refreshServerBackups,
    restoreCompressedBackup,
    restoreCompressedBackupEntry,
    prepareBackupRestore,
    restorePreparedBackup,
} from './backups.js';
import { loadPartials } from './partials.js';
import { applyPersistedBackground, initBackgroundControls } from './backgrounds.js';
import { initAuthKeyboardEvents, initGlobalAppEvents } from './app_events.js';
import { showGlobalLoader, hideGlobalLoader } from './loading.js';
import { initOnboarding, startOnboardingTour, resetOnboardingRuntime } from './onboarding.js';
import { getTrustedServerNow, isEndOfSessionReviewTime } from './session_schedule.js';
import { renderDashboardAI, refreshDashboardAI, toggleDashboardAIHistory, rotateDashboardAI, openDashboardMentor, closeDashboardMentor, sendDashboardMentorMessage, switchDashboardMentorTab } from './dashboard_ai.js';
import { analyzeLossPatterns, renderLossPatternAnalysis } from './loss_pattern_analysis.js';
import { lazyActions } from './lazy_actions.js';
import {
    initAssistantPanel,
    toggleAssistantPanel,
    sendAssistantPanelMessage,
    applyAssistantChip,
    applyAssistantUiHint,
    refreshAssistantChips,
} from './assistant/panel.js';
import { closeCumulativeWeekly, openCumulativeWeekly, saveCumulativeDayloss, toggleCumulativeDayloss } from './cumulative_weekly_ui.js';
import { initTerminalShortcuts } from './terminal_shortcuts.js';
import { initExcelExport } from './excel_export.js';
import { initTeamReport, renderTeamReport } from './team_report.js';
import { initPwa, initTradeCardGestures } from './pwa.js';
import { initRealtimeSync } from './realtime_sync.js';
import { initDurableUploads } from './durable_uploads.js';
import { initDataHealth, refreshDataHealth } from './data_health.js';
import { syncClientErrorReporter } from './client_error_report.js';
let appShellPromise = null;
let appShellEventsReady = false;

const { openAnalyticsExport, closeAnalyticsExport, analyticsExportNext, analyticsExportPrev, addAnalyticsReportPeriod, resetAnalyticsExport, saveAnalyticsExportPreset, loadAnalyticsExportPreset, generateCurrentAnalyticsPdf } = lazyActions(
    () => import('./analytics_export.js'),
    ['openAnalyticsExport', 'closeAnalyticsExport', 'analyticsExportNext', 'analyticsExportPrev', 'addAnalyticsReportPeriod', 'resetAnalyticsExport', 'saveAnalyticsExportPreset', 'loadAnalyticsExportPreset', 'generateCurrentAnalyticsPdf'],
);
const { loadLearnContent, renderLearnCache } = lazyActions(() => import('./learn.js'), ['loadLearnContent', 'renderLearnCache']);
const { renderAdminPanel, renderTestingPanel } = lazyActions(() => import('./admin.js'), ['renderAdminPanel', 'renderTestingPanel']);
const { continueAILearning, evaluateAILearning, initAILearningCenter, renderAILearningCenter, runAILearning, runAIPaperDecision, startNewAILearning, toggleAILearningDay, reviewAILearningExample } = lazyActions(
    () => import('./ai_learning.js'),
    ['continueAILearning', 'evaluateAILearning', 'initAILearningCenter', 'renderAILearningCenter', 'runAILearning', 'runAIPaperDecision', 'startNewAILearning', 'toggleAILearningDay', 'reviewAILearningExample'],
);

await loadPartials(document.querySelector('[data-partial="partials/modals/auth-overlay.html"]'));
initAuthKeyboardEvents();

async function ensureAppShellLoaded() {
    if (!appShellPromise) {
        appShellPromise = (async () => {
            showGlobalLoader('app-shell', 'Завантаження інтерфейсу...');
            await loadPartials();
            renderDashQuote();
            initBackgroundControls();
            if (!appShellEventsReady) {
                initGlobalAppEvents({ shiftDate, closeSOSModal });
                appShellEventsReady = true;
            }
            document.dispatchEvent(new CustomEvent('app:shell-ready'));
            hideGlobalLoader('app-shell');
        })().catch((error) => {
            showGlobalLoader('app-shell', `Помилка інтерфейсу: ${error?.message || error}`, { type: 'error' });
            hideGlobalLoader('app-shell', 2800);
            appShellPromise = null;
            throw error;
        });
    }
    return appShellPromise;
}

// 2. ПРОКИДАННЯ ФУНКЦІЙ ДЛЯ HTML (window)
window.toggleRightSidebar = function() {
    const sidebar = document.getElementById('form-sidebar') || document.querySelector('.sidebar');
    const backdrop = document.getElementById('form-sidebar-backdrop');
    const btn = document.getElementById('sidebar-toggle-btn');
    const isMobile = window.innerWidth <= 1024;

    // On mobile, reuse mobile handler which also controls backdrop
    if (isMobile) {
        if (window.toggleMobileSidebar) window.toggleMobileSidebar();
        return;
    }

    if (!sidebar) return;

    const isCollapsed = sidebar.classList.contains('collapsed');
    if (isCollapsed) {
        sidebar.classList.remove('collapsed');
        if (backdrop) backdrop.classList.add('visible');
        const desk = btn?.querySelector('.sidebar-btn-desktop');
        if (desk) desk.innerHTML = '◂ Сховати';
        if (btn) btn.style.color = 'var(--text-muted)';
    } else {
        sidebar.classList.add('collapsed');
        if (backdrop) backdrop.classList.remove('visible');
        const desk = btn?.querySelector('.sidebar-btn-desktop');
        if (desk) desk.innerHTML = '▸ Панель';
        if (btn) btn.style.color = 'var(--accent)';
    }

    setTimeout(() => { window.dispatchEvent(new Event('resize')); }, 320);
    onDayFormVisibilityChanged();
};

window.closeDayPanel = function() {
    const sidebar = document.getElementById('form-sidebar') || document.querySelector('.sidebar');
    if (!sidebar) return;
    if (window.innerWidth <= 1024) {
        if (sidebar.classList.contains('open') && window.toggleMobileSidebar) window.toggleMobileSidebar(false);
        return;
    }
    if (!sidebar.classList.contains('collapsed')) window.toggleRightSidebar();
    else onDayFormVisibilityChanged();
};
window.getDefaultDayEntry = getDefaultDayEntry;
window.state = state;
window.startOnboardingTour = startOnboardingTour;
window.renderDashboardAI = renderDashboardAI;
window.refreshDashboardAI = refreshDashboardAI;
window.toggleDashboardAIHistory = toggleDashboardAIHistory;
window.rotateDashboardAI = rotateDashboardAI;
window.openDashboardMentor = openDashboardMentor;
window.closeDashboardMentor = closeDashboardMentor;
window.sendDashboardMentorMessage = sendDashboardMentorMessage;
window.switchDashboardMentorTab = switchDashboardMentorTab;
window.analyzeLossPatterns = analyzeLossPatterns;
window.renderLossPatternAnalysis = renderLossPatternAnalysis;

let manualSyncInProgress = false;
let manualSyncIntervalId = null;
const MANUAL_SYNC_INTERVAL_MS = 5 * 60 * 1000;
const AUTO_MANUAL_SYNC_DISABLED = true;

async function runManualSyncStep(name, fn, options = {}) {
    const optional = options.optional !== false;
    if (typeof fn !== 'function') return { name, ok: true, skipped: true };
    try {
        await fn();
        return { name, ok: true };
    } catch (error) {
        if (!optional) throw error;
        console.warn(`[Manual sync] ${name}:`, error?.message || error);
        return { name, ok: false, error };
    }
}

async function manualSyncAll(trigger = null, options = {}) {
    if (manualSyncInProgress) return;
    manualSyncInProgress = true;
    const quiet = options.quiet === true;
    const startup = options.startup === true;
    const btn = quiet ? null : (trigger || document.getElementById('manual-sync-btn'));
    const prevTitle = btn?.getAttribute('title') || '';
    if (btn) {
        btn.classList.add('is-syncing');
        btn.disabled = true;
        btn.setAttribute('aria-busy', 'true');
        btn.setAttribute('title', 'Синхронізація...');
    }

    if (!quiet) showToast('Синхронізація запущена...');
    try {
        const isOwnProfile = state.CURRENT_VIEWED_USER === state.USER_DOC_NAME;
        // Те, що користувач бачить на головній, має з'явитися першим. Новини
        // та індекс страху незалежні, тому завантажуємо їх паралельно ще до
        // Trades, Drive, резервної копії та фонового OCR.
        if (document.getElementById('view-dash')?.classList.contains('active')) {
            void Promise.all([
                runManualSyncStep('dashboard-news', () => renderDashboardNews()),
                runManualSyncStep('market-sentiment', () => renderMarketSentiment()),
                runManualSyncStep('market-aggressiveness', () => renderMarketAggressiveness({ force: true })),
                runManualSyncStep('next-session', () => renderNextSessionAggressiveness()),
            ]).catch((error) => console.warn('[Dashboard feeds]', error?.message || error));
        }
        const steps = [
            await runManualSyncStep('save-server', () => flushPendingDataSync(), { optional: false }),
            // initializeApp already loaded complete daily_metrics (including
            // Trades) for the current and previous months. A startup sync must
            // not immediately repeat the old all-history journal query.
            await runManualSyncStep('load-trades', () => startup ? null : loadTradeDays()),
            // Google Sheets must be checked before optional services: a backup or
            // Drive failure must never prevent a new trade from reaching calendar PnL.
            await runManualSyncStep('google-sheet', () => isOwnProfile ? window.refreshSheetMatchesAfterTradesImport?.({
                quiet: true,
                requireFresh: true,
                forceFresh: !quiet,
            }) : null),
            await runManualSyncStep('backup', () => isOwnProfile ? createCompressedBackup({
                reason: startup ? 'startup-sync' : 'manual-sync',
                minIntervalMs: 6 * 60 * 60 * 1000,
            }) : null),
            await runManualSyncStep('drive-screenshots', () => isOwnProfile ? syncDriveScreenshots(true) : null),
            await runManualSyncStep('background-ocr', () => isOwnProfile ? window.enqueueBackgroundOCRForAllScreens?.() : null),
            await runManualSyncStep('calendar-view', () => window.renderView?.()),
            await runManualSyncStep('screens-view', () => document.getElementById('view-screens')?.classList.contains('active') ? loadImages() : null),
            await runManualSyncStep('stats-view', () => document.getElementById('view-stats')?.classList.contains('active') ? refreshStatsView() : null),
            await runManualSyncStep('datagrid-view', () => document.getElementById('view-datagrid')?.classList.contains('active') ? renderTradesDatagrid() : null),
            await runManualSyncStep('mentor-review', () => canAccessMentorReviewQueue() ? refreshMentorReviewQueue() : null),
            await runManualSyncStep('dashboard-ai', () => document.getElementById('view-dash')?.classList.contains('active') ? renderDashboardAI() : null),
            await runManualSyncStep('sidebar-account', () => refreshSidebarAccount()),
            await runManualSyncStep('drive-ui', () => updateDriveUI()),
        ];
        const failed = steps.filter((step) => step && !step.ok);
        if (!quiet) showToast(failed.length ? `Синхронізацію завершено, але ${failed.length} процес(и) пропущено/не вдалося.` : 'Синхронізацію завершено.');
    } catch (error) {
        if (!['SYNC_CONFLICT', 'SYNC_PENDING'].includes(error?.code)) throw error;
        showToast(error.message);
        if (!quiet) {
            await switchMainTab('settings');
            await refreshDataHealth();
            const panel = document.getElementById('data-health-panel');
            panel?.querySelectorAll('details').forEach(item => { item.open = true; });
            panel?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
        return { ok: false, needsAttention: true, code: error.code };
    } finally {
        manualSyncInProgress = false;
        if (btn) {
            btn.classList.remove('is-syncing');
            btn.disabled = false;
            btn.removeAttribute('aria-busy');
            btn.setAttribute('title', prevTitle || 'Синхронізувати все');
        }
    }
}

function startManualSyncScheduler() {
    stopManualSyncScheduler();
    if (AUTO_MANUAL_SYNC_DISABLED) return;
    const runScheduledSync = () => {
        if (!state.USER_DOC_NAME) return;
        void manualSyncAll(null, { quiet: true }).catch((error) => {
            console.warn('[Scheduled sync]', error?.message || error);
        });
    };
    // Let the initial app render finish before starting the full network sync.
    setTimeout(runScheduledSync, 30000);
    manualSyncIntervalId = setInterval(runScheduledSync, MANUAL_SYNC_INTERVAL_MS);
}

function stopManualSyncScheduler() {
    if (!manualSyncIntervalId) return;
    clearInterval(manualSyncIntervalId);
    manualSyncIntervalId = null;
}

function runStartupManualSync(userId) {
    // Run the same full sync as the header button after the primary profile and
    // the two calendar months are visible. Dashboard feeds start in parallel and
    // can never hold the journal synchronization queue.
    setTimeout(() => {
        if (!state.USER_DOC_NAME || state.myUserId !== userId) return;
        void manualSyncAll(null, { quiet: true, startup: true }).catch((error) => {
            console.warn('[Startup sync]', error?.message || error);
        });
    }, 800);
}

window.manualSyncAll = manualSyncAll;
window.refreshSidebarAccount = refreshSidebarAccount;
window.refreshMentorReviewQueue = refreshMentorReviewQueue;
window.setMentorReviewNavBadges = setMentorReviewNavBadges;
window.renderDashboardNews = renderDashboardNews;
window.refreshDashboardNews = refreshDashboardNews;
window.refreshLiveNewsModal = refreshLiveNewsModal;
window.openLiveNewsModal = openLiveNewsModal;
window.closeLiveNewsModal = closeLiveNewsModal;
window.renderMarketSentiment = renderMarketSentiment;
window.refreshMarketSentiment = refreshMarketSentiment;
window.openMarketSentimentSource = openMarketSentimentSource;
window.toggleAuthMode = toggleAuthMode;
window.toggleAuthPasswordVisibility = toggleAuthPasswordVisibility;
window.handleAuth = handleAuth;
window.logout = logout;
window.activateMentorMode = activateMentorMode;
window.openTeamManager = openTeamManager;
window.createNewTeam = createNewTeam;
window.switchAITab = switchAITab;
window.applyAIQuickPrompt = applyAIQuickPrompt;
window.bookmarkAIChat = bookmarkAIChat;
window.renderSavedAIChats = renderSavedAIChats;
window.initAILearningCenter = initAILearningCenter;
window.renderAILearningCenter = renderAILearningCenter;
window.runAILearning = runAILearning;
window.runAIPaperDecision = runAIPaperDecision;
window.startNewAILearning = startNewAILearning;
window.continueAILearning = continueAILearning;
window.evaluateAILearning = evaluateAILearning;
window.toggleAILearningDay = toggleAILearningDay;
window.reviewAILearningExample = reviewAILearningExample;
window.deleteSavedAI = deleteSavedAI;
window.moveTrader = moveTrader;
window.deleteTeam = deleteTeam;
window.renameTeam = renameTeam;
window.deleteTraderProfile = deleteTraderProfile;
window.exportData = exportData;
window.openAnalyticsExport = openAnalyticsExport;
window.closeAnalyticsExport = closeAnalyticsExport;
window.analyticsExportNext = analyticsExportNext;
window.analyticsExportPrev = analyticsExportPrev;
window.addAnalyticsReportPeriod = addAnalyticsReportPeriod;
window.resetAnalyticsExport = resetAnalyticsExport;
window.saveAnalyticsExportPreset = saveAnalyticsExportPreset;
window.loadAnalyticsExportPreset = loadAnalyticsExportPreset;
window.generateCurrentAnalyticsPdf = generateCurrentAnalyticsPdf;
window.importData = importData;
window.applyTheme = applyTheme;
window.resetCustomTheme = resetCustomTheme;
window.saveThemeSettings = saveThemeSettings;
window.switchTab = switchTab;
window.toggleMobileSidebar = toggleMobileSidebar;
window.switchMainTab = switchMainTab;
window.refreshCurrentMainTitle = refreshCurrentMainTitle;
window.scrollMainTabs = scrollMainTabs;
window.toggleMoreTabs = toggleMoreTabs;
window.toggleMobileMoreMenu = toggleMobileMoreMenu;
window.closeMobileMoreMenu = closeMobileMoreMenu;
bindMainTabRoutes();
window.shiftDate = shiftDate;
window.selectDateFromInput = selectDateFromInput;
window.saveEntry = saveEntry;
window.autoSaveCurrentDay = autoSaveCurrentDay;
window.renderView = renderView;
window.selectDate = selectDate;
window.updateAutoFlags = updateAutoFlags;
window.toggleStatsDropdown = toggleStatsDropdown;
window.toggleTree = toggleTree;
// Ensure these functions are available on window for inline HTML handlers (modules scope may hide them)
window.toggleRightSidebar = window.toggleRightSidebar;
window.openTeamSidebar = window.openTeamSidebar;
window.closeTeamSidebar = window.closeTeamSidebar;
window.toggleStatsFilter = toggleStatsFilter;
window.refreshStatsView = refreshStatsView;
window.closeStatsDropdown = closeStatsDropdown;
window.renderStatsSourceSelector = renderStatsSourceSelector;
window.selectStatsSource = selectStatsSource;
window.renderTradeTypeSelector = renderTradeTypeSelector;
window.selectTradeTypeFilter = selectTradeTypeFilter;
window.toggleStatsEquityMode = toggleStatsEquityMode;
window.toggleStatsCompareMode = toggleStatsCompareMode;
window.closeStatsCompareMode = closeStatsCompareMode;
window.openStatsComparisonWithTrader = openStatsComparisonWithTrader;
window.renderErrorsList = renderErrorsList;
window.renderJournalScore = renderJournalScore;
window.addNewErrorType = addNewErrorType;
window.deleteErrorType = deleteErrorType;
window.renderChecklistDisplay = renderChecklistDisplay;
window.renderSettingsChecklist = renderSettingsChecklist;
window.addNewChecklistItem = addNewChecklistItem;
window.deleteChecklistItem = deleteChecklistItem;
window.saveChecklist = saveChecklist;
window.renderSidebarSliders = renderSidebarSliders;
window.renderSettingsSliders = renderSettingsSliders;
window.addNewSliderItem = addNewSliderItem;
window.deleteSliderItem = deleteSliderItem;
window.saveSlidersSettings = saveSlidersSettings;
window.openZoom = openZoom;
window.openZoomGallery = openZoomGallery;
window.closeZoom = closeZoom;
window.openOriginal = openOriginal;
window.zoomStep = zoomStep;
window.loadMoreUnassigned = loadMoreUnassigned;
window.assignImage = assignImage;
window.removeAssignedImage = removeAssignedImage;
window.deleteFileFromPC = deleteFileFromPC;
window.loadImages = loadImages;
window.initStopReview = initStopReview;
window.refreshStopReview = refreshStopReview;
window.renderAssignedScreens = renderAssignedScreens;
window.disposeScreensView = disposeScreensView;
window.openScreenshotForTrade = openScreenshotForTrade;
window.submitReviewRequest = submitReviewRequest;
window.refreshReviewRequestButtons = refreshReviewRequestButtons;
window.mentorAcceptReviewRequest = mentorAcceptReviewRequest;
window.getAIAdvice = getAIAdvice;
window.analyzeChart = analyzeChart;
window.analyzeTagPatterns = analyzeTagPatterns;
window.renderPlaybook = renderPlaybook;
window.addPlaybookSetup = addPlaybookSetup;
window.editPlaybookSetup = editPlaybookSetup;
window.savePlaybookSetup = savePlaybookSetup;
window.deletePlaybookSetup = deletePlaybookSetup;
window.getPlaybookContext = getPlaybookContext;
window.loadLearnContent = loadLearnContent;
window.renderLearnCache = renderLearnCache;
window.renderAdminPanel = renderAdminPanel;
window.renderTestingPanel = renderTestingPanel;

function formatSessionKf(value) {
    const num = Number(value) || 0;
    return `${num > 0 ? '+' : ''}${num.toFixed(2)} КФ`;
}

function sessionTradeCountLabel(count) {
    const n = Math.abs(Number(count) || 0);
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return `${n} угода`;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} угоди`;
    return `${n} угод`;
}

function appendSessionCriteriaGroup(parent, title, rows, tone) {
    const group = document.createElement('div');
    group.className = `session-criteria-group is-${tone}`;
    const kicker = document.createElement('div');
    kicker.className = 'session-criteria-kicker';
    kicker.textContent = title;
    group.appendChild(kicker);
    if (!rows.length) {
        const empty = document.createElement('div');
        empty.className = 'session-criteria-empty';
        empty.textContent = tone === 'profit' ? 'Немає плюсових критеріїв' : 'Немає мінусових критеріїв';
        group.appendChild(empty);
        parent.appendChild(group);
        return;
    }
    rows.forEach((row) => {
        const line = document.createElement('div');
        line.className = 'session-criteria-row';
        const name = document.createElement('span');
        name.className = 'session-criteria-name';
        name.textContent = row.criterion;
        const meta = document.createElement('span');
        meta.className = `session-criteria-kf is-${tone}`;
        meta.textContent = `${formatSessionKf(row.kf)} · ${sessionTradeCountLabel(row.trades)}`;
        line.append(name, meta);
        group.appendChild(line);
    });
    parent.appendChild(group);
}

function sheetStoreDayCount(store) {
    if (!store || typeof store !== 'object') return 0;
    let count = 0;
    Object.values(store).forEach((byDay) => {
        if (byDay && typeof byDay === 'object') count += Object.keys(byDay).length;
    });
    return count;
}

function sheetStoreTradeCount(store) {
    if (!store || typeof store !== 'object') return 0;
    let count = 0;
    Object.values(store).forEach((byDay) => {
        if (!byDay || typeof byDay !== 'object') return;
        Object.values(byDay).forEach((rows) => {
            if (Array.isArray(rows)) count += rows.length;
        });
    });
    return count;
}

function sheetStoreIsNewer(incoming, current) {
    if (sheetStoreDayCount(incoming) > sheetStoreDayCount(current)) return true;
    return sheetStoreTradeCount(incoming) > sheetStoreTradeCount(current);
}

function adoptSheetStore(key) {
    const current = state.appData?.[key];
    if (sheetStoreDayCount(current) > 0) return current;
    const nested = state.appData?.settings?.[key];
    if (sheetStoreDayCount(nested) > 0) {
        state.appData[key] = nested;
        return nested;
    }
    return current && typeof current === 'object' ? current : {};
}

function sessionCriteriaRows(anchorDateStr) {
    const anchor = anchorDateStr || getTodayEST();
    return buildExceptionKfRows([], null, {
        sheetRows: combineStatsSheetRows(adoptSheetStore('sheetRows'), adoptSheetStore('cumulativeSheetRows')),
        dateMatches: sessionCriteriaDateMatches(anchor, 2),
    });
}

function paintSessionCriteria(container, anchorDateStr) {
    if (!container) return 0;
    const hints = pickSessionCriteriaHints(sessionCriteriaRows(anchorDateStr), 2);
    container.replaceChildren();
    if (!hints.strong.length && !hints.avoid.length) {
        const empty = document.createElement('div');
        empty.className = 'session-criteria-empty';
        empty.textContent = 'У таблицях ще немає критеріїв із КФ за цей період.';
        container.appendChild(empty);
        return 0;
    }
    appendSessionCriteriaGroup(container, 'Тримати', hints.strong, 'profit');
    appendSessionCriteriaGroup(container, 'Уникати', hints.avoid, 'loss');
    return hints.strong.length + hints.avoid.length;
}

function parseStoredSheetValue(value) {
    if (typeof value === 'string') {
        try { return JSON.parse(value); } catch { return null; }
    }
    return value && typeof value === 'object' ? value : null;
}

let sessionSheetRowsPromise = null;
let sessionSheetRowsContext = null;

function ensureSessionSheetRows() {
    if (state._sheetRowsReconciled) return Promise.resolve();
    if (!sessionSheetRowsPromise || sessionSheetRowsContext !== state.appData) {
        sessionSheetRowsContext = state.appData;
        const pending = loadSessionSheetRows().finally(() => {
            if (sessionSheetRowsPromise === pending) {
                sessionSheetRowsPromise = null;
                sessionSheetRowsContext = null;
            }
        });
        sessionSheetRowsPromise = pending;
    }
    return sessionSheetRowsPromise;
}

async function loadSessionSheetRows() {
    adoptSheetStore('sheetRows');
    adoptSheetStore('cumulativeSheetRows');
    const userId = state.myUserId;
    const appData = state.appData;
    if (!userId || state._sheetRowsReconciled) return;
    try {
        const { data, error } = await supabase
            .from('user_settings')
            .select('key, value')
            .eq('user_id', userId)
            .in('key', ['sheetRows', 'cumulativeSheetRows']);
        if (error || !Array.isArray(data) || userId !== state.myUserId || appData !== state.appData) return;
        let replaced = false;
        data.forEach((row) => {
            const value = parseStoredSheetValue(row.value);
            if (!sheetStoreIsNewer(value, state.appData?.[row.key])) return;
            state.appData[row.key] = value;
            replaced = true;
        });
        state._sheetRowsReconciled = true;
        if (!replaced) return;
        const now = state.todayObj instanceof Date ? state.todayObj : new Date();
        updateDashboardWidgets(now.getFullYear(), now.getMonth());
        window.requestTradesDatagridRefresh?.();
    } catch (error) {
        console.warn('[session criteria] settings reload failed:', error?.message || error);
    }
}

window.reconcileSheetRows = ensureSessionSheetRows;

function showSessionCriteriaLoading(container) {
    if (!container) return;
    container.replaceChildren();
    const loading = document.createElement('div');
    loading.className = 'session-criteria-empty';
    loading.textContent = 'Завантаження критеріїв…';
    container.appendChild(loading);
}

async function renderSessionCriteriaHints(containerId) {
    const container = document.getElementById(containerId);
    if (!container) return;
    const anchor = getTodayEST();
    const generation = String(Number(container.dataset.criteriaGeneration || 0) + 1);
    container.dataset.criteriaGeneration = generation;
    if (paintSessionCriteria(container, anchor) > 0) {
        void ensureSessionSheetRows().then(() => {
            if (container.dataset.criteriaGeneration !== generation) return;
            paintSessionCriteria(container, anchor);
        });
        return;
    }
    showSessionCriteriaLoading(container);
    await ensureSessionSheetRows();
    if (container.dataset.criteriaGeneration !== generation) return;
    paintSessionCriteria(container, anchor);
}

window.refreshSessionCriteria = function() {
    const anchor = getTodayEST();
    ['session-criteria-hints', 'sm-criteria-hints', 'day-prep-criteria'].forEach((id) => {
        const container = document.getElementById(id);
        if (!container || container.textContent.startsWith('Завантаження')) return;
        paintSessionCriteria(container, anchor);
    });
};

window.renderSessionPlaybook = function() {
    void renderSessionCriteriaHints('session-criteria-hints');
    void renderSessionCriteriaHints('day-prep-criteria');
};

window.saveSessionData = function() {
    if (!state.appData.journal[state.selectedDateStr]) return;
    const goal = document.getElementById('session-goal')?.value || '';
    const plan = document.getElementById('session-plan')?.value || '';
    const readiness = document.getElementById('session-readiness')?.value || 5;
    state.appData.journal[state.selectedDateStr].sessionGoal = goal;
    state.appData.journal[state.selectedDateStr].sessionPlan = plan;
    state.appData.journal[state.selectedDateStr].sessionReadiness = parseInt(readiness);
    state.appData.journal[state.selectedDateStr].sessionStartRecorded = true;
    state.appData.journal[state.selectedDateStr].__detailsLoaded = true;
    markJournalDayDirty(state.selectedDateStr);
    saveJournalData();
};

// === SESSION MODAL ===
const SESSION_MODAL_SNOOZE_KEY = 'tj:session-modal-snooze';
const SESSION_REVIEW_SNOOZE_KEY = 'tj:session-review-snooze';

function readStoredSnooze(key) {
    try {
        const value = Number(sessionStorage.getItem(key) || 0);
        return Number.isFinite(value) ? value : 0;
    } catch {
        return 0;
    }
}

function writeStoredSnooze(key, until) {
    try { sessionStorage.setItem(key, String(until)); } catch { /* private mode */ }
}

let sessionModalSnoozeUntil = readStoredSnooze(SESSION_MODAL_SNOOZE_KEY);

function getTodayEST() {
    const now = new Date();
    const estStr = now.toLocaleString('en-CA', { timeZone: 'America/New_York' });
    return estStr.split(',')[0];
}

function getHourEST() {
    const now = new Date();
    const estStr = now.toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false });
    return parseInt(estStr);
}

function isSessionTime() {
    const h = getHourEST();
    return h >= 3 && h < 7;
}

function renderSessionModalPlaybook() {
    void renderSessionCriteriaHints('sm-criteria-hints');
}

function fillSessionModalFromSaved() {
    const today = getTodayEST();
    const dayData = state.appData.journal?.[today] || {};
    const goalEl = document.getElementById('sm-goal');
    const planEl = document.getElementById('sm-plan');
    const readEl = document.getElementById('sm-readiness');
    const readValEl = document.getElementById('sm-readiness-val');
    if (goalEl) goalEl.value = dayData.sessionGoal || '';
    if (planEl) planEl.value = dayData.sessionPlan || '';
    const r = dayData.sessionReadiness || 5;
    if (readEl) readEl.value = r;
    if (readValEl) readValEl.textContent = r + '/10';
    const dateEl = document.getElementById('session-modal-date');
    if (dateEl) dateEl.textContent = today;
    renderSessionModalPlaybook();
}

window.saveSessionModal = async function() {
    const today = getTodayEST();
    if (!state.appData.journal[today]) {
        state.appData.journal[today] = window.getDefaultDayEntry ? window.getDefaultDayEntry() : {};
    }
    state.appData.journal[today].sessionGoal = document.getElementById('sm-goal')?.value || '';
    state.appData.journal[today].sessionPlan = document.getElementById('sm-plan')?.value || '';
    state.appData.journal[today].sessionReadiness = parseInt(document.getElementById('sm-readiness')?.value) || 5;
    state.appData.journal[today].sessionDone = true;
    state.appData.journal[today].sessionStartRecorded = true;
    state.appData.journal[today].__detailsLoaded = true;
    markJournalDayDirty(today);
    await saveJournalData();
    if (state.selectedDateStr === today) {
        const goalEl = document.getElementById('session-goal');
        const planEl = document.getElementById('session-plan');
        const readEl = document.getElementById('session-readiness');
        if (goalEl) goalEl.value = state.appData.journal[today].sessionGoal;
        if (planEl) planEl.value = state.appData.journal[today].sessionPlan;
        if (readEl) readEl.value = state.appData.journal[today].sessionReadiness;
    }
    sessionModalSnoozeUntil = 0;
    document.getElementById('session-modal').style.display = 'none';
};

window.snoozeSessionModal = function() {
    sessionModalSnoozeUntil = Date.now() + 12 * 60 * 60 * 1000;
    writeStoredSnooze(SESSION_MODAL_SNOOZE_KEY, sessionModalSnoozeUntil);
    document.getElementById('session-modal').style.display = 'none';
};

window.openSessionModalManual = function() {
    fillSessionModalFromSaved();
    const modal = document.getElementById('session-modal');
    if (modal) modal.style.display = 'flex';
};

window.checkSessionModalReadiness = async function() {
    const goal = document.getElementById('sm-goal')?.value || '';
    const plan = document.getElementById('sm-plan')?.value || '';
    const readiness = document.getElementById('sm-readiness')?.value || 5;
    const resultEl = document.getElementById('sm-ai-result');
    resultEl.style.display = 'block';
    resultEl.textContent = '⏳ AI аналізує...';
    try {
        const { callGemini, getGeminiKeys } = await import('./ai.js');
        const prompt = buildSessionReadinessPrompt({ goal, plan, readiness });
        const res = await callGemini(getGeminiKeys()[0], {
            systemInstruction: { parts: [{ text: 'Ти передторговий ментальний чекер. Оцінюй лише поточну психологічну та процесну готовність. Фінансові результати не є доказом готовності або неготовності.' }] },
            contents: [{ parts: [{ text: prompt }] }]
        });
        resultEl.style.background = 'rgba(139,92,246,0.08)';
        resultEl.style.border = '1px solid var(--accent)';
        resultEl.innerHTML = renderMarkdown(res);
    } catch(e) {
        resultEl.textContent = '⚠️ Помилка: ' + e.message;
    }
};

function checkAndShowSessionModal() {
    if (!state.USER_DOC_NAME) return;
    if (!isSessionTime()) return;
    if (Date.now() < sessionModalSnoozeUntil) return;
    const today = getTodayEST();
    if (state.appData.journal?.[today]?.sessionDone) return;
    fillSessionModalFromSaved();
    document.getElementById('session-modal').style.display = 'flex';
}

setInterval(checkAndShowSessionModal, 5 * 60 * 1000);
window._checkSessionModal = checkAndShowSessionModal;

// === END-OF-SESSION REVIEW ===
let sessionReviewSnoozeUntil = readStoredSnooze(SESSION_REVIEW_SNOOZE_KEY);
let sessionReviewScreens = [];
let sessionReviewScreenIndex = 0;
let sessionReviewRenderToken = 0;
let sessionReviewReviewed = new Set();
let sessionReviewIncludesYesterday = false;

async function isSessionReviewTime() {
    return isEndOfSessionReviewTime(await getTrustedServerNow());
}

function buildSessionReadinessPrompt({ goal = '', plan = '', readiness = 5, stateSignals = [] } = {}) {
    const previousReadiness = Object.entries(state.appData.journal || {})
        .filter(([date, day]) => /^\d{4}-\d{2}-\d{2}$/.test(date) && day?.sessionReadiness)
        .sort(([a], [b]) => b.localeCompare(a))
        .slice(0, 5)
        .map(([date, day]) => `${date}: самооцінка ${day.sessionReadiness}/10`)
        .join('; ');

    return `Це ПЕРЕДТОРГОВА перевірка ментальної та процесної готовності, а не аналіз результатів.

Поточний стан:
- Самооцінка готовності: ${readiness}/10
- Ціль сесії: ${goal || 'не сформульована'}
- План сесії: ${plan || 'не сформульований'}
- Самооцінки стану: ${stateSignals.join(', ') || 'не заповнені'}
- Попередні самооцінки готовності: ${previousReadiness || 'немає даних'}

Оціни лише готовність трейдера до безпечного виконання плану зараз: ясність плану, емоційний стан, концентрацію, втому/напруження, імпульсивність і наявність обмежень.
Не аналізуй PnL, прибутковість, winrate, типи входів, минулі плюси/мінуси та не роби висновок про готовність із фінансового результату.
Якщо даних про стан недостатньо, прямо скажи, що саме потрібно уточнити.

Відповідь українською у 3 коротких рядках:
Вердикт: Готовий / Обережно / Не готовий
Чому: одна конкретна причина
Перед стартом: одна конкретна дія або умова.`;
}

function localDateKey(value) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '';
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function previousDateKey(dateKey) {
    const date = new Date(`${dateKey}T12:00:00`);
    date.setDate(date.getDate() - 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function collectSessionReviewScreens(today, includeYesterday = false) {
    const meta = state.appData.screenMeta || {};
    const skipped = new Set(state.appData?.settings?.sessionReviewSkippedScreens || []);
    const seen = new Set();
    const rows = [];
    const dates = includeYesterday ? [previousDateKey(today), today] : [today];
    dates.forEach((dateKey) => {
        const day = state.appData.journal?.[dateKey] || {};
        ['good', 'normal', 'bad', 'error'].forEach((category) => {
            (day.screenshots?.[category] || []).forEach((path) => {
                if (!path || seen.has(path) || skipped.has(path)) return;
                const createdAt = meta[path]?.createdAt || meta[path]?.driveCreatedTime || '';
                if (createdAt && !dates.includes(localDateKey(createdAt))) return;
                seen.add(path);
                rows.push({ path, category, createdAt, date: dateKey });
            });
        });
    });
    (state.appData.unassignedImages || []).forEach((path) => {
        if (!path || seen.has(path) || skipped.has(path)) return;
        const createdAt = meta[path]?.createdAt || meta[path]?.driveCreatedTime || '';
        const createdDate = localDateKey(createdAt);
        if (!createdAt || !dates.includes(createdDate)) return;
        seen.add(path);
        rows.push({ path, category: 'unassigned', createdAt, date: createdDate });
    });
    return rows.sort((a, b) => Date.parse(a.createdAt || 0) - Date.parse(b.createdAt || 0));
}

async function renderSessionReviewScreen() {
    const stage = document.getElementById('session-review-screen-stage');
    const progress = document.getElementById('session-review-screen-progress');
    const categories = document.getElementById('session-review-categories');
    if (!stage || !progress) return;
    const total = sessionReviewScreens.length;
    sessionReviewScreenIndex = total ? Math.max(0, Math.min(sessionReviewScreenIndex, total - 1)) : 0;
    progress.textContent = total ? `${sessionReviewScreenIndex + 1} / ${total} · перевірено ${sessionReviewReviewed.size}` : '0 / 0';
    if (categories) categories.hidden = !total;
    if (!total) { stage.innerHTML = '<p>Скріншотів за сьогодні немає</p>'; return; }
    const current = sessionReviewScreens[sessionReviewScreenIndex];
    categories?.querySelectorAll('[data-category]').forEach((button) => button.classList.toggle('active', button.dataset.category === current.category));
    const token = ++sessionReviewRenderToken;
    stage.innerHTML = '<p>Завантажую скріншот…</p>';
    try {
        const src = await getStorageUrl(current.path);
        if (token !== sessionReviewRenderToken) return;
        stage.textContent = '';
        const image = document.createElement('img'); image.src = src; image.alt = `Скріншот ${sessionReviewScreenIndex + 1}`; stage.appendChild(image);
    } catch {
        if (token === sessionReviewRenderToken) stage.innerHTML = '<p>Не вдалося завантажити скріншот</p>';
    }
}

window.stepSessionReviewScreen = function(direction = 1) {
    if (!sessionReviewScreens.length) return;
    sessionReviewScreenIndex = (sessionReviewScreenIndex + (Number(direction) < 0 ? -1 : 1) + sessionReviewScreens.length) % sessionReviewScreens.length;
    void renderSessionReviewScreen();
};

window.skipSessionReviewScreen = function() {
    if (!sessionReviewScreens.length) return;
    const current = sessionReviewScreens[sessionReviewScreenIndex];
    if (!current?.path) return;
    const settings = state.appData.settings || (state.appData.settings = {});
    const skipped = new Set(Array.isArray(settings.sessionReviewSkippedScreens) ? settings.sessionReviewSkippedScreens : []);
    skipped.add(current.path);
    settings.sessionReviewSkippedScreens = [...skipped].slice(-1000);
    current.category = 'skipped';
    sessionReviewReviewed.add(current.path);
    void saveSettings();
    const nextIndex = sessionReviewScreens.findIndex((screen, index) => index > sessionReviewScreenIndex && !sessionReviewReviewed.has(screen.path));
    if (nextIndex >= 0) sessionReviewScreenIndex = nextIndex;
    else {
        const firstPending = sessionReviewScreens.findIndex((screen) => !sessionReviewReviewed.has(screen.path));
        if (firstPending >= 0) sessionReviewScreenIndex = firstPending;
    }
    void renderSessionReviewScreen();
};

function setSessionReviewCategory(category) {
    if (!['good', 'normal', 'bad', 'error'].includes(category) || !sessionReviewScreens.length) return;
    const current = sessionReviewScreens[sessionReviewScreenIndex];
    const targetDate = current?.date || getTodayEST();
    if (!state.appData.journal[targetDate]) state.appData.journal[targetDate] = getDefaultDayEntry();
    const day = state.appData.journal[targetDate];
    if (!day || !current) return;
    if (!day.screenshots) day.screenshots = { good: [], normal: [], bad: [], error: [] };
    Object.keys(day.screenshots).forEach((key) => { if (Array.isArray(day.screenshots[key])) day.screenshots[key] = day.screenshots[key].filter((path) => path !== current.path); });
    if (Array.isArray(state.appData.unassignedImages)) state.appData.unassignedImages = state.appData.unassignedImages.filter((path) => path !== current.path);
    day.screenshots[category] = [...new Set([...(day.screenshots[category] || []), current.path])];
    current.category = category;
    sessionReviewReviewed.add(current.path);
    markJournalDayDirty(targetDate);
    void saveSettings();
    void renderSessionReviewScreen();
};

function openSessionReview() {
    const today = getTodayEST();
    if (!state.appData.journal[today]) state.appData.journal[today] = getDefaultDayEntry();
    const day = state.appData.journal[today];
    document.getElementById('session-review-date').textContent = today;
    document.getElementById('session-review-notes').value = day.notes || '';
    document.getElementById('session-review-improvement').value = day.nextSessionImprovement || '';
    document.getElementById('session-review-pnl').value = day.gross_pnl ?? '';
    document.getElementById('session-review-kf').value = day.kf ?? '';
    sessionReviewIncludesYesterday = false;
    sessionReviewScreens = collectSessionReviewScreens(today, false);
    sessionReviewScreenIndex = 0;
    sessionReviewReviewed = new Set();
    const yesterdayButton = document.getElementById('session-review-yesterday-btn');
    const screensTitle = document.getElementById('session-review-screens-title');
    if (yesterdayButton) { yesterdayButton.classList.remove('active'); yesterdayButton.textContent = 'Посортувати вчорашні'; }
    if (screensTitle) screensTitle.textContent = 'Скріншоти за сьогодні';
    const categories = document.getElementById('session-review-categories');
    if (categories && !categories.dataset.bound) {
        categories.dataset.bound = 'true';
        categories.addEventListener('click', (event) => setSessionReviewCategory(event.target?.closest?.('[data-category]')?.dataset?.category || ''));
    }
    document.getElementById('session-review-modal').style.display = 'flex';
    void renderSessionReviewScreen();
}

window.toggleSessionReviewYesterday = function() {
    const today = getTodayEST();
    sessionReviewIncludesYesterday = !sessionReviewIncludesYesterday;
    sessionReviewScreens = collectSessionReviewScreens(today, sessionReviewIncludesYesterday);
    sessionReviewScreenIndex = 0;
    sessionReviewReviewed = new Set();
    const button = document.getElementById('session-review-yesterday-btn');
    const title = document.getElementById('session-review-screens-title');
    if (button) { button.classList.toggle('active', sessionReviewIncludesYesterday); button.textContent = sessionReviewIncludesYesterday ? 'Лише сьогоднішні' : 'Посортувати вчорашні'; }
    if (title) title.textContent = sessionReviewIncludesYesterday ? 'Скріншоти за сьогодні та вчора' : 'Скріншоти за сьогодні';
    void renderSessionReviewScreen();
};

window.openSessionReviewTest = function() {
    if (state.myRole !== 'admin') return;
    openSessionReview();
};

window.openSessionReviewManual = function() {
    if (!state.USER_DOC_NAME || state.CURRENT_VIEWED_USER !== state.USER_DOC_NAME) return;
    openSessionReview();
};

window.syncSessionReviewScreens = async function() {
    const button = document.getElementById('session-review-sync-btn');
    if (button?.disabled) return;
    const originalText = button?.textContent || '↻ Синхронізувати';
    if (button) { button.disabled = true; button.textContent = '↻ Синхронізація…'; }
    try {
        await syncDriveScreenshots(true);
        const today = getTodayEST();
        sessionReviewScreens = collectSessionReviewScreens(today, sessionReviewIncludesYesterday);
        sessionReviewScreenIndex = 0;
        sessionReviewReviewed = new Set();
        await renderSessionReviewScreen();
        showToast('Скріншоти синхронізовано');
    } catch (error) {
        showToast(`Не вдалося синхронізувати скріншоти: ${error?.message || error}`);
    } finally {
        if (button) { button.disabled = false; button.textContent = originalText; }
    }
};

window.saveSessionReview = async function() {
    const today = getTodayEST();
    if (sessionReviewScreens.length && sessionReviewReviewed.size < sessionReviewScreens.length) {
        const nextIndex = sessionReviewScreens.findIndex((screen) => !sessionReviewReviewed.has(screen.path));
        if (nextIndex >= 0) sessionReviewScreenIndex = nextIndex;
        showToast(`Переглянь і класифікуй усі скріншоти: ${sessionReviewReviewed.size} із ${sessionReviewScreens.length}`);
        void renderSessionReviewScreen();
        return;
    }
    const day = state.appData.journal?.[today] || getDefaultDayEntry();
    day.gross_pnl = parseDecimalInput(document.getElementById('session-review-pnl')?.value);
    if (!hasImportedNetPnl(day)) day.pnl = null;
    day.kf = parseDecimalInput(document.getElementById('session-review-kf')?.value);
    day.notes = document.getElementById('session-review-notes')?.value || '';
    day.nextSessionImprovement = document.getElementById('session-review-improvement')?.value || '';
    day.sessionReviewDone = true;
    day.sessionEndRecorded = true;
    day.sessionReviewCompletedAt = new Date().toISOString();
    day.__detailsLoaded = true;
    state.appData.journal[today] = day;
    markJournalDayDirty(today);
    await saveJournalData();
    void requestSessionCoachAnalysis(today).catch((error) => console.warn('[Proactive coach] session analysis deferred:', error?.message || error));
    document.getElementById('session-review-modal').style.display = 'none';
    if (state.selectedDateStr === today) renderView();
};

window.snoozeSessionReview = function() {
    sessionReviewSnoozeUntil = Date.now() + 12 * 60 * 60 * 1000;
    writeStoredSnooze(SESSION_REVIEW_SNOOZE_KEY, sessionReviewSnoozeUntil);
    document.getElementById('session-review-modal').style.display = 'none';
};

let sessionReviewCheckRunning = false;
async function checkAndShowSessionReview() {
    if (sessionReviewCheckRunning) return;
    if (!state.USER_DOC_NAME || state.CURRENT_VIEWED_USER !== state.USER_DOC_NAME) return;
    if (Date.now() < sessionReviewSnoozeUntil || document.body.classList.contains('onboarding-active')) return;
    const today = getTodayEST();
    if (state.appData.journal?.[today]?.sessionReviewDone) return;
    const modal = document.getElementById('session-review-modal');
    if (!modal || modal.style.display === 'flex') return;
    sessionReviewCheckRunning = true;
    try {
        if (await isSessionReviewTime()) openSessionReview();
    } finally {
        sessionReviewCheckRunning = false;
    }
}

setInterval(checkAndShowSessionReview, 60 * 1000);
window._checkSessionReview = checkAndShowSessionReview;

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkAndShowSessionReview();
});
window.addEventListener('focus', checkAndShowSessionReview);
document.addEventListener('onboarding:closed', checkAndShowSessionReview);

window.checkSessionReadiness = async function() {
    const goal = document.getElementById('session-goal')?.value || '';
    const plan = document.getElementById('session-plan')?.value || '';
    const readiness = document.getElementById('session-readiness')?.value || 5;
    const sliders = [];
    document.querySelectorAll('.slider-input').forEach(el => {
        const f = state.appData.settings.sliders?.find(p => p.id === el.getAttribute('data-id'));
        if (f) sliders.push(`${f.name}: ${el.value}/10`);
    });
    const resultEl = document.getElementById('session-ai-result');
    resultEl.style.display = 'block';
    resultEl.style.background = 'var(--bg-main)';
    resultEl.textContent = '⏳ AI аналізує...';
    try {
        const { callGemini, getGeminiKeys } = await import('./ai.js');
        const prompt = buildSessionReadinessPrompt({
            goal,
            plan,
            readiness,
            stateSignals: sliders,
        });
        const res = await callGemini(getGeminiKeys()[0], {
            systemInstruction: { parts: [{ text: 'Ти передторговий ментальний чекер. Оцінюй лише поточну психологічну та процесну готовність. Фінансові результати не є доказом готовності або неготовності. Не командуй і не залякуй.' }] },
            contents: [{ parts: [{ text: prompt }] }]
        });
        resultEl.style.background = 'rgba(139,92,246,0.08)';
        resultEl.style.border = '1px solid var(--accent)';
        resultEl.innerHTML = renderMarkdown(res);
        const prepResult = document.getElementById('day-prep-ai-result');
        if (prepResult) {
            prepResult.style.display = 'block';
            prepResult.style.background = resultEl.style.background;
            prepResult.style.border = resultEl.style.border;
            prepResult.innerHTML = resultEl.innerHTML;
        }
        if (!state.appData.journal[state.selectedDateStr]) state.appData.journal[state.selectedDateStr] = {};
        state.appData.journal[state.selectedDateStr].sessionAiResult = res;
        markJournalDayDirty(state.selectedDateStr);
        saveJournalData();
    } catch(e) {
        resultEl.textContent = '⚠️ Помилка: ' + e.message;
    }
};

window.openSOSModal = openSOSModal;
window.closeSOSModal = closeSOSModal;
window.sendSOSMessage = sendSOSMessage;
window.sendDataChatMessage = sendDataChatMessage;
window.toggleAssistantPanel = toggleAssistantPanel;
window.sendAssistantPanelMessage = sendAssistantPanelMessage;
window.applyAssistantChip = applyAssistantChip;
window.applyAssistantUiHint = applyAssistantUiHint;
window.refreshAssistantChips = refreshAssistantChips;
window.getActiveTradeContext = getActiveTradeContext;
window.renderAIAdviceUI = renderAIAdviceUI;
window.setupOCRDrawing = setupOCRDrawing;
window.loadLatestImageForOCR = loadLatestImageForOCR;
window.saveVisualOCRSettings = saveVisualOCRSettings;
window.editTicker = editTicker;
window.forceScan = forceScan;
window.updateBadgeUI = updateBadgeUI;
window.runOCR = runOCR;
window.enqueueOCR = enqueueOCR;
window.enqueueBackgroundOCRForAllScreens = enqueueBackgroundOCRForAllScreens;
window.getOCRQueueStatus = getOCRQueueStatus;
window.importFondexxReport = importFondexxReport;
window.importFondexxSummaryByDate = importFondexxSummaryByDate;
window.importPPROReport = importPPROReport;
window.importFondexxTrades = importFondexxTrades;
window.openCumulativeWeekly = openCumulativeWeekly;
window.closeCumulativeWeekly = closeCumulativeWeekly;
window.toggleCumulativeDayloss = toggleCumulativeDayloss;
window.saveCumulativeDayloss = saveCumulativeDayloss;
window.loadTradeChart = loadTradeChart;
window.populateDateSelect = populateDateSelect;
window.populateSymbolSelect = populateSymbolSelect;
window.openTradesAtDayIndex = openTradesAtDayIndex;
window.renderSidebarTradesList = renderSidebarTradesList;
window.renderTeamSidebar = renderTeamSidebar;
window.switchUser = switchUser;
window.openTeamSidebar = function() {
    document.getElementById('team-sidebar')?.classList.add('open');
    document.getElementById('team-sidebar-backdrop')?.classList.add('visible');
    void renderTeamSidebar();
};
window.closeTeamSidebar = function() { document.getElementById('team-sidebar').classList.remove('open'); document.getElementById('team-sidebar-backdrop').classList.remove('visible'); };
window.initSelectors = initSelectors;
window.activateMentorMode = activateMentorMode;
window.deactivateMentorMode = deactivateMentorMode;
window.applyAccessRights = applyAccessRights;
window.saveMentorComment = saveMentorComment;
window.showMigrationForm = showMigrationForm;
window.resetPassword = resetPassword;
window.showResetStep = showResetStep;
window.showPasswordRecoveryForm = showPasswordRecoveryForm;
window.sendResetCode = sendResetCode;
window.verifyResetCode = verifyResetCode;
window.applyNewPassword = applyNewPassword;
window.addNewTradeType = addNewTradeType;
window.deleteTradeType = deleteTradeType;
window.saveTradeTypes = saveTradeTypes;
window.renderSettingsTradeTypes = renderSettingsTradeTypes;
window.renderMyTradeTypes = renderMyTradeTypes;
window.addMyTradeType = addMyTradeType;
window.deleteMyTradeType = deleteMyTradeType;
window.saveMyTradeTypes = saveMyTradeTypes;
window.renderSettingsSituations = renderSettingsSituations;
window.addPlaybookSituation = addPlaybookSituation;
window.deletePlaybookSituation = deletePlaybookSituation;
window.savePlaybookSituations = savePlaybookSituations;
window.getPlaybookForSituation = getPlaybookForSituation;
window.loadAIChatHistory = loadAIChatHistory;
window.savePrivateNote = savePrivateNote;
window.loadMonth = loadMonth;
window.connectGoogleDrive = connectGoogleDrive;
window.syncDriveScreenshots = syncDriveScreenshots;
window.updateDriveUI = updateDriveUI;
window.disconnectGoogleDrive = disconnectGoogleDrive;
window.loadBackgroundGallery = loadBackgroundGallery;

function escapeBackupHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function formatBackupDate(value) {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return 'unknown date';
    return d.toLocaleString('uk-UA', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
    });
}

const BACKUP_REASON_LABELS = {
    manual: 'вручну',
    'manual-sync': 'синхронізація',
    'startup-sync': 'відкриття журналу',
    'before-restore': 'перед відкатом',
    'legacy-import': 'імпорт файлу',
    backup: 'копія',
};

let settingsBackupsLoading = false;
let settingsBackupsError = '';

function settingsBackupFetchLimit() {
    const visibleCount = Math.max(4, Number(localStorage.getItem('tj:settings-backups:visible')) || 4);
    return visibleCount + 4;
}

function renderSettingsBackups() {
    const host = document.getElementById('settings-backup-list');
    if (!host) return;
    const toggle = document.getElementById('settings-backup-toggle');
    const isHidden = localStorage.getItem('tj:settings-backups:hidden') === '1';
    host.hidden = isHidden;
    if (toggle) {
        toggle.textContent = isHidden ? 'Показати список' : 'Сховати список';
        toggle.setAttribute('aria-expanded', String(!isHidden));
    }
    const backups = listCompressedBackups();
    if (!backups.length) {
        host.innerHTML = settingsBackupsLoading
            ? '<p class="settings-copy-sm">Завантажуємо точки відновлення…</p>'
            : settingsBackupsError
                ? '<p class="settings-copy-sm">Список точок зараз не відкрився. Решта налаштувань уже доступна.</p>'
                : '<p class="settings-copy-sm">Точок ще немає. Натисніть «Створити зараз», щоб зафіксувати журнал.</p>';
        return;
    }

    const visibleCount = Math.max(4, Number(localStorage.getItem('tj:settings-backups:visible')) || 4);
    const visibleBackups = backups.slice(0, visibleCount);
    host.innerHTML = visibleBackups.map((backup) => {
        const reason = BACKUP_REASON_LABELS[backup.reason] || backup.reason || 'копія';
        const days = backup.days || backup.counts?.journal_days || 0;
        const where = backup.serverBackedUp ? 'сервер · останні 3 копії' : 'цей браузер';
        const remove = backup.serverBackedUp ? '' : `<button type="button" class="btn-secondary" data-action="backup-delete" data-backup-id="${escapeBackupHtml(backup.id)}">Видалити</button>`;
        return `
        <article class="settings-backup-item">
            <div class="settings-backup-meta">
                <div class="settings-backup-name">${escapeBackupHtml(formatBackupDate(backup.createdAt))} · ${escapeBackupHtml(reason)}</div>
                <div class="settings-backup-sub">${escapeBackupHtml(days)} днів · ${escapeBackupHtml(where)}</div>
            </div>
            <div class="settings-backup-actions">
                <button type="button" class="btn-primary" data-action="backup-restore" data-backup-id="${escapeBackupHtml(backup.id)}">Відкотити сюди</button>
                <button type="button" class="btn-secondary" data-action="backup-download" data-backup-id="${escapeBackupHtml(backup.id)}">Скачати</button>
                ${remove}
            </div>
        </article>`;
    }).join('') + (visibleCount < backups.length ? `
        <button type="button" class="btn-secondary settings-backup-more">Показати ще</button>
    ` : '');
    host.querySelector('.settings-backup-more')?.addEventListener('click', () => {
        const nextCount = visibleCount + 4;
        localStorage.setItem('tj:settings-backups:visible', String(nextCount));
        if (listCompressedBackups().length <= nextCount) void window.refreshSettingsBackups();
        else renderSettingsBackups();
    });
}

window.renderSettingsBackups = renderSettingsBackups;
window.toggleSettingsBackupList = function() {
    const host = document.getElementById('settings-backup-list');
    const nextHidden = !host?.hidden;
    localStorage.setItem('tj:settings-backups:hidden', nextHidden ? '1' : '0');
    if (!nextHidden) localStorage.setItem('tj:settings-backups:visible', '4');
    renderSettingsBackups();
};
window.refreshSettingsBackups = async function() {
    settingsBackupsLoading = true;
    settingsBackupsError = '';
    if (!listCompressedBackups().length) renderSettingsBackups();
    try {
        await refreshServerBackups(settingsBackupFetchLimit());
    } catch (error) {
        settingsBackupsError = error?.message || String(error);
        console.warn('[Backups] server list failed:', settingsBackupsError);
    } finally {
        settingsBackupsLoading = false;
        renderSettingsBackups();
    }
};
window.rollbackLatestBackup = async function() {
    try {
        await refreshServerBackups();
        const latest = listCompressedBackups().find(item => item.version === 2 && item.serverBackedUp && !item.incomplete);
        if (!latest) {
            showToast('Немає серверної точки для відкату. Створіть її кнопкою «Створити зараз».');
            return;
        }
        await window.restoreSettingsBackup(latest.id);
    } catch (error) {
        showToast('Не вдалося відкотити: ' + (error?.message || error));
    }
};
window.createSettingsBackup = async function() {
    try {
        await flushPendingDataSync();
        await createCompressedBackup({ reason: 'manual', force: true, requireServer: true });
        renderSettingsBackups();
        showToast('Бекап створено');
    } catch (error) {
        console.error('[Backups] create failed', error);
        showToast('Не вдалося створити бекап: ' + (error?.message || error));
    }
};
window.downloadSettingsBackup = async function(id) {
    try {
        await downloadCompressedBackup(id);
    } catch (error) {
        showToast('Не вдалося скачати бекап: ' + (error?.message || error));
    }
};
window.deleteSettingsBackup = function(id) {
    if (!window.confirm('Видалити цей локальний бекап?')) return;
    deleteCompressedBackup(id);
    renderSettingsBackups();
    showToast('Бекап видалено');
};
function confirmRestorePreview(preview) {
    if (!preview.canRestore) throw new Error('Відновлення заблоковано: контрольна сума хибна або відсутні файли.');
    const days = preview.counts?.journal_days || 0;
    const current = preview.currentCounts?.journal_days || 0;
    return window.confirm('Відновити ' + days + ' днів (зараз ' + current + ')? ' +
        (preview.incomplete ? 'Старий формат: буде виконано безпечне злиття без видалення інших даних. ' : 'Усі дані профілю буде відновлено до обраної точки. ') +
        'Перед операцією сервер автоматично створить ще одну точку відновлення.');
}
window.restoreSettingsBackup = async function(id) {
    try {
        const entry = listCompressedBackups().find(item => item.id === id);
        if (!entry) throw new Error('Копію не знайдено.');
        const preview = await prepareBackupRestore(entry);
        if (!confirmRestorePreview(preview)) return;
        await restorePreparedBackup(preview);
        renderSettingsBackups(); window.renderView?.();
        showToast('Дані відновлено з копії.');
    } catch (error) { showToast('Не вдалося відновити: ' + error.message); }
};
window.importSettingsBackup = async function(event) {
    const file = event?.target?.files?.[0];
    if (!file) return;
    try {
        if (file.size > 32 * 1024 * 1024) throw new Error('Файл перевищує 32 МБ.');
        const entry = { ...JSON.parse(await file.text()), importedFile: true };
        const preview = await prepareBackupRestore(entry);
        if (!confirmRestorePreview(preview)) return;
        await restorePreparedBackup(preview);
        renderSettingsBackups(); window.renderView?.();
        showToast('Копію перевірено та відновлено.');
    } catch (error) { showToast('Не вдалося імпортувати: ' + error.message); }
    finally { if (event?.target) event.target.value = ''; }
};

function getCalendarMonthKey() {
    const yearEl = document.getElementById('cal-view-year');
    const monthEl = document.getElementById('cal-view-month');
    if (!yearEl || !monthEl) return new Date().toISOString().slice(0, 7);
    return `${yearEl.value}-${String(parseInt(monthEl.value, 10) + 1).padStart(2, '0')}`;
}

function ensureMonthlyDayloss() {
    if (!state.appData.settings) state.appData.settings = {};
    if (!state.appData.settings.monthlyDayloss || typeof state.appData.settings.monthlyDayloss !== 'object') {
        state.appData.settings.monthlyDayloss = {};
    }
    return state.appData.settings.monthlyDayloss;
}

function normalizeDaylossInput(value) {
    const parsed = parseDecimalInput(value);
    if (parsed === null || !Number.isFinite(parsed)) return null;
    return parsed > 0 ? -parsed : parsed;
}

function formatMonthLabel(monthKey) {
    const [year, month] = String(monthKey || '').split('-').map(Number);
    if (!year || !month) return monthKey || '';
    return new Date(year, month - 1, 1).toLocaleDateString('uk-UA', { month: 'long', year: 'numeric' });
}

function getJournalMonthKeys() {
    const fromJournal = Object.keys(state.appData?.journal || {})
        .filter((key) => /^\d{4}-\d{2}-\d{2}$/.test(key))
        .map((key) => key.slice(0, 7));
    const fromSettings = Object.keys(state.appData?.settings?.monthlyDayloss || {})
        .filter((key) => /^\d{4}-\d{2}$/.test(key));
    return [...new Set([...fromJournal, ...fromSettings, getCalendarMonthKey()])]
        .sort((a, b) => b.localeCompare(a));
}

function syncDaylossInputs(monthKey = null) {
    const selectedMonth = monthKey || document.getElementById('setting-dayloss-month')?.value || getCalendarMonthKey();
    const monthInput = document.getElementById('setting-dayloss-month');
    const daylossInput = document.getElementById('setting-dayloss-limit');
    const value = resolveMonthlyDayloss(state.appData?.settings, selectedMonth);
    if (monthInput) monthInput.value = selectedMonth;
    if (daylossInput) daylossInput.value = value;
}

function renderDaylossMonthsList() {
    const list = document.getElementById('settings-dayloss-months-list');
    if (!list) return;
    const months = getJournalMonthKeys();
    const monthly = state.appData?.settings?.monthlyDayloss || {};
    if (!months.length) {
        list.innerHTML = '<p class="settings-copy-sm">Місяців з даними ще немає.</p>';
        return;
    }
    list.innerHTML = months.map((monthKey) => `
        <label class="settings-dayloss-month-item">
            <span>${escapeBackupHtml(formatMonthLabel(monthKey))}</span>
            <input type="number" step="1" value="${escapeBackupHtml(resolveMonthlyDayloss(state.appData?.settings, monthKey))}" placeholder="-1000" data-dayloss-month="${escapeBackupHtml(monthKey)}">
        </label>
    `).join('');
}

window.renderDaylossSettings = function() {
    syncDaylossInputs();
    renderDaylossMonthsList();
    const depositInput = document.getElementById('setting-deposit');
    const deposit = Number(state.appData?.settings?.deposit);
    if (depositInput && document.activeElement !== depositInput) {
        depositInput.value = Number.isFinite(deposit) && deposit > 0 ? deposit : '';
    }
};

window.toggleDaylossMonthsPanel = function() {
    const panel = document.getElementById('settings-dayloss-months-panel');
    if (!panel) return;
    panel.hidden = !panel.hidden;
    if (!panel.hidden) renderDaylossMonthsList();
};

window.saveDaylossSetting = function() {
    const input = document.getElementById('setting-dayloss-limit');
    const monthInput = document.getElementById('setting-dayloss-month');
    if (!input) return;
    const val = normalizeDaylossInput(input.value);
    if (val === null) {
        showToast('Введіть коректний дейлос');
        return;
    }
    const mk = monthInput?.value || getCalendarMonthKey();
    ensureMonthlyDayloss()[mk] = val;
    saveToLocal().then(() => {
        syncDaylossInputs(mk);
        renderDaylossMonthsList();
        if (window.renderView) window.renderView();
        showToast(`Дейлос для ${mk} збережено: ${val}$`);
    });
};

window.saveAllDaylossMonths = function() {
    const inputs = Array.from(document.querySelectorAll('[data-dayloss-month]'));
    const monthly = ensureMonthlyDayloss();
    let saved = 0;
    for (const input of inputs) {
        const monthKey = input.dataset.daylossMonth;
        const raw = String(input.value || '').trim();
        if (!raw) {
            delete monthly[monthKey];
            continue;
        }
        const val = normalizeDaylossInput(raw);
        if (val === null) continue;
        monthly[monthKey] = val;
        input.value = val;
        saved++;
    }
    saveToLocal().then(() => {
        syncDaylossInputs();
        renderDaylossMonthsList();
        if (window.renderView) window.renderView();
        showToast(`Дейлоси збережено: ${saved}`);
    });
};

window.retryInitApp = function() { hideLoadingToast(); initializeApp(); };
window._debugDay = () => console.log(state.appData.journal[state.selectedDateStr]);

function hideLoadingToast() {
    const t = document.getElementById('_load-toast');
    if (t) { t.style.opacity = '0'; setTimeout(() => t.style.display = 'none', 300); }
}

// 3. СИНХРОНІЗАЦІЯ БАЗИ
function startLiveSync() {}

// 5. МОДАЛКА ІМ'Я/ПРІЗВИЩЕ
window.saveProfileName = async function() {
    const fname = document.getElementById('modal-fname').value.trim();
    const lname = document.getElementById('modal-lname').value.trim();
    const errEl = document.getElementById('name-modal-error');
    if (!fname || !lname) {
        if (errEl) { errEl.textContent = "Введіть і ім'я, і прізвище!"; errEl.style.display = 'block'; }
        return;
    }
    if (errEl) errEl.style.display = 'none';
    try {
        const nick = state.USER_DOC_NAME.replace('_stats', '');
        const { error: profileError } = await supabase
            .from('profiles')
            .update({ first_name: fname, last_name: lname })
            .eq('nick', nick);
        if (profileError) throw profileError;

        const displayName = `${lname} ${fname} (${nick})`;
        let changed = false;
        for (let group in state.TEAM_GROUPS) {
            const arr = state.TEAM_GROUPS[group];
            const idx = arr.findIndex(t => t === nick || t.endsWith(`(${nick})`));
            if (idx > -1) { arr[idx] = displayName; changed = true; }
        }
        document.getElementById('name-modal').style.display = 'none';
        void loadTeams().catch((error) => console.warn('[Init] teams:', error?.message || error));
        if (window.renderTeamSidebar) window.renderTeamSidebar();
        if (window.refreshSidebarAccount) await window.refreshSidebarAccount();
    } catch(e) {
        if (errEl) { errEl.textContent = 'Помилка збереження: ' + e.message; errEl.style.display = 'block'; }
    }
};

// === ІНІЦІАЛІЗАЦІЯ ===

let _appInitialized = false;

// ─── TIMEOUT (10 s) ──────────────────────────────────────────────────────────
let _initTimeoutId = null;
let authSessionRetryToast = null;

function clearAuthSessionRetry() {
    authSessionRetryToast?.remove();
    authSessionRetryToast = null;
}

function withBootDeadline(operation, label, timeoutMs = 10000) {
    let timeoutId;
    const deadline = new Promise((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error(`${label}: timeout after ${timeoutMs}ms`)), timeoutMs);
    });
    return Promise.race([Promise.resolve(operation), deadline])
        .finally(() => clearTimeout(timeoutId));
}

function showBootRetry(message = 'Не вдалося завершити запуск сайту.') {
    let toast = document.getElementById('_load-toast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = '_load-toast';
        toast.style.cssText = 'position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:var(--bg-panel);border:1px solid var(--border);color:var(--text-main);padding:10px 20px;border-radius:8px;z-index:99999;font-size:0.9rem;transition:opacity 0.3s;text-align:center;';
        document.body.appendChild(toast);
    }
    toast.textContent = message;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '🔄 Повторити запуск';
    button.style.cssText = 'display:block;margin:8px auto 0;padding:6px 16px;border-radius:6px;border:none;background:var(--accent);color:#fff;cursor:pointer;font-size:0.9rem;';
    button.addEventListener('click', () => location.reload());
    toast.appendChild(button);
    toast.style.opacity = '1';
    toast.style.display = 'block';
    return toast;
}

function startInitTimeout() {
    _initTimeoutId = setTimeout(() => {
        console.warn('[DIAG] ⏱ Init timeout > 10 s');
        let t = document.getElementById('_load-toast');
        if (!t) {
            t = document.createElement('div');
            t.id = '_load-toast';
            t.style.cssText = 'position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:var(--bg-panel);border:1px solid var(--border);color:var(--text-main);padding:10px 20px;border-radius:8px;z-index:99999;font-size:0.9rem;transition:opacity 0.3s;text-align:center;';
            document.body.appendChild(t);
        }
        t.innerHTML = '⏱ Завантаження займає надто довго...';
        const btn = document.createElement('button');
        btn.style.cssText = 'display:block;margin:8px auto 0;padding:6px 16px;border-radius:6px;border:none;background:var(--accent);color:#fff;cursor:pointer;font-size:0.9rem;';
        btn.textContent = '🔄 Повторити';
        btn.addEventListener('click', () => { location.reload(); });
        t.appendChild(btn);
        t.style.opacity = '1'; t.style.display = 'block';
    }, 10000);
}
function clearInitTimeout() { if (_initTimeoutId) { clearTimeout(_initTimeoutId); _initTimeoutId = null; } }

// ─── SPINNER ─────────────────────────────────────────────────────────────────
function showAuthSpinner() {
    const overlay = document.getElementById('auth-overlay');
    if (!overlay || document.getElementById('_auth-spinner')) return;
    const spinner = document.createElement('div');
    spinner.id = '_auth-spinner';
    spinner.style.cssText = 'margin-top:18px;color:var(--text-muted,#94a3b8);font-size:0.85rem;text-align:center;';
    spinner.innerHTML = '⏳ Перевірка сесії...';
    overlay.querySelector('.auth-card')?.appendChild(spinner);
}
function hideAuthSpinner() {
    document.getElementById('_auth-spinner')?.remove();
}

// ─── ЯДРО ІНІЦІАЛІЗАЦІЇ ───────────────────────────────────────────────────────
async function bootApp(user) {
    if (_appInitialized) return;
    clearAuthSessionRetry();
    _appInitialized = true;
    startInitTimeout();
    resetRuntimeDataForAccountSwitch();

    let bootProfile;
    let bootProfileError;
    try {
        console.log('[INIT] 1/4 loading profile');
        const profileResponse = await loadBootProfile(user.id, {
            readCached: readCachedValue, cache: cacheValue, online: navigator.onLine !== false,
            refreshSession: () => supabase.auth.refreshSession(),
            read: () => withBootDeadline(
            supabase
                .from('profiles')
                .select('nick, role, mentor_enabled, settings')
                .eq('id', user.id)
                .maybeSingle(),
            'profile load',
            10000,
            ),
        });
        bootProfile = profileResponse.data;
        state.offlineBoot = profileResponse.offline === true;
        bootProfileError = profileResponse.error;
        console.log('[INIT] 1/4 profile loaded');
    } catch (error) {
        console.error('[INIT] profile load failed:', error);
        _appInitialized = false;
        clearInitTimeout();
        hideAuthSpinner();
        if (isExpiredSessionError(error)) {
            showLoginScreen();
            showToast('Сесія закінчилась. Увійдіть у свій акаунт повторно.');
            return;
        }
        showBootRetry(isSupabaseProjectRestricted(error)
            ? SUPABASE_RESTRICTED_MESSAGE
            : 'Профіль не відповів вчасно. Перевірте з’єднання та повторіть запуск.');
        return;
    }
    if (bootProfileError) console.warn('[AUTH] Could not load profile nick:', bootProfileError);

    if (!bootProfile?.nick) {
        try {
            await withBootDeadline(ensureAuthUserProfile(user), 'profile creation', 10000);
            const refetched = await withBootDeadline(
                supabase
                    .from('profiles')
                    .select('nick, role, mentor_enabled, settings')
                    .eq('id', user.id)
                    .maybeSingle(),
                'profile reload',
                10000,
            );
            bootProfile = refetched.data;
        } catch (e) {
            console.error('[AUTH] ensureAuthUserProfile:', e);
        }
    }

    if (bootProfile?.role !== 'admin' && bootProfile?.settings?.account_approved !== true) {
        try {
            await withBootDeadline(submitRegistrationRequest(), 'registration request', 10000);
            const refreshed = await withBootDeadline(
                supabase
                    .from('profiles')
                    .select('nick, role, mentor_enabled, settings')
                    .eq('id', user.id)
                    .maybeSingle(),
                'registration status',
                10000,
            );
            bootProfile = refreshed.data || bootProfile;
        } catch (error) {
            console.error('[AUTH] registration request:', error);
        }
    }

    if (await rejectBlockedProfile(bootProfile)) {
        _appInitialized = false;
        hideAuthSpinner();
        return;
    }
    if (await rejectPendingProfile(bootProfile)) {
        _appInitialized = false;
        hideAuthSpinner();
        return;
    }

    const nick =
        bootProfile?.nick ||
        user.user_metadata?.nick ||
        user.user_metadata?.display_name ||
        (user.email ? user.email.split('@')[0] : '') ||
        'user';
    state.myRole = bootProfile?.role || 'trader';
    state.IS_MENTOR_MODE = !!(bootProfile?.mentor_enabled || bootProfile?.role === 'mentor');
    state.authProvider =
        (bootProfile?.settings && typeof bootProfile.settings === 'object' && bootProfile.settings.auth_provider) ||
        user.app_metadata?.provider ||
        'email';
    state.USER_DOC_NAME = `${nick}_stats`;
    state.CURRENT_VIEWED_USER = state.USER_DOC_NAME;
    state.myUserId = user.id || null;
    setCurrentViewedUserId(user.id || null);
    if (await reloadIfSignedInAccountChanged(user.id)) {
        clearInitTimeout();
        return;
    }
    syncClientErrorReporter(state.myRole);
    console.log('[INIT] 2/4 profile context ready');

    try {
        console.log('[INIT] 3/4 loading interface');
        await withBootDeadline(ensureAppShellLoaded(), 'interface load', 15000);
        document.querySelectorAll('.testing-nav-item, .testing-tab-mobile').forEach((item) => {
            item.classList.toggle('initially-hidden', state.myRole !== 'admin');
        });
        initNotifications();

        document.getElementById('auth-overlay').style.display = 'none';
        const errEl = document.getElementById('auth-error');
        if (errEl) errEl.style.display = 'none';

        console.log('[INIT] 4/4 loading journal');
        await withBootDeadline(initializeApp(), 'journal load', 25000);
        console.log('[INIT] boot completed');
        initTerminalShortcuts();
        void backfillCumulativeCalendarGaps().catch((error) => {
            console.warn('[cumulative calendar] backfill failed', error?.message || error);
        });

        if (canAccessMentorReviewQueue()) {
            document.querySelectorAll('.mentor-review-nav-item').forEach((el) => {
                el.classList.remove('initially-hidden');
            });
            initMentorReviewUI();
            setTimeout(() => {
                void refreshMentorReviewQueue();
            }, 2800);
        }

        if (window.renderTeamSidebar) window.renderTeamSidebar();
        initSidebarAccount();
        if (window.refreshSidebarAccount) await window.refreshSidebarAccount();
        if (window.renderStatsSourceSelector) window.renderStatsSourceSelector();
        if (window.renderSettingsTradeTypes) window.renderSettingsTradeTypes();
        if (window.renderSettingsSituations) window.renderSettingsSituations();
        if (window.applyAccessRights) window.applyAccessRights();
        syncMainTabFromRoute();
        applyPersistedBackground();
    } catch (e) {
        console.error('[INIT] Помилка ініціалізації:', e);
        _appInitialized = false;
        showBootRetry(
            String(e?.message || '').includes('timeout')
                ? 'Завантаження не відповіло вчасно. Натисніть, щоб повторити запуск.'
                : 'Під час запуску сталася помилка. Натисніть, щоб повторити.',
        );
    } finally {
        clearInitTimeout();
        if (_appInitialized) hideLoadingToast();
    }

    if (!_appInitialized) return;

    setTimeout(async () => {
        if (!state.USER_DOC_NAME) return;
        await loadMentorStatusForAccount().catch((error) => console.warn('[Deferred init] mentor:', error?.message || error));
        startLiveSync();
        await tryRestoreDriveToken().catch((error) => console.warn('[Deferred init] Drive token:', error?.message || error));
        if (window.updateDriveUI) window.updateDriveUI();
        startDriveAutoSync();
        setupOCRDrawing();
        cleanupUnusedAIRequests();
    }, 5000);
    startManualSyncScheduler();
    runStartupManualSync(user.id || null);
    initOnboarding({ user, saveSettings, switchMainTab });
    void import('./google_sheet_connector.js')
        .then((module) => module.autoConnectTraderSheet())
        .catch((error) => console.warn('[Auto table] startup check deferred:', error?.message || error));
    setTimeout(() => window._checkSessionModal?.(), 1500);
    setTimeout(() => window._checkSessionReview?.(), 1800);
}

function resetRouteForLoginScreen() {
    if (!window.history?.replaceState || isPasswordRecoveryUrl()) return;
    const cleanPath = '/';
    if (window.location.pathname === cleanPath && !window.location.search && !window.location.hash) return;
    window.history.replaceState({}, '', cleanPath);
}

async function reloadIfSignedInAccountChanged(expectedUserId) {
    if (!expectedUserId) return false;
    const { data, error } = await supabase.auth.getSession();
    if (error) return false;
    if (!shouldRestartForAccountSwitch(data?.session?.user?.id, expectedUserId)) return false;
    window.location.reload();
    return true;
}

function showLoginScreen() {
    clearAuthSessionRetry();
    _appInitialized = false;
    stopManualSyncScheduler();
    resetOnboardingRuntime();
    resetRouteForLoginScreen();
    resetRuntimeDataForAccountSwitch();
    state.USER_DOC_NAME = '';
    state.CURRENT_VIEWED_USER = '';
    state.myUserId = null;
    state.myRole = 'trader';
    syncClientErrorReporter(null);
    state.IS_MENTOR_MODE = false;
    state.authProvider = 'email';
    setCurrentViewedUserId(null);
    const overlay = document.getElementById('auth-overlay');
    if (overlay) overlay.style.display = 'flex';
    document.querySelectorAll('.mentor-review-nav-item').forEach((el) => {
        el.classList.add('initially-hidden');
    });
    document.querySelectorAll('.admin-nav-item, .admin-tab-mobile, .testing-nav-item, .testing-tab-mobile').forEach((el) => {
        el.classList.add('initially-hidden');
    });
    setMentorReviewNavBadges(0);
    loadTeams();
}

// ─── CLEAR CACHE ──────────────────────────────────────────────────────────────
window.clearAuthCache = async function() {
    try { await supabase.auth.signOut(); } catch (_) {}
    localStorage.clear();
    sessionStorage.clear();
    location.reload();
};

// getSession() can contact Supabase to refresh an expired local session.
async function restoreInitialSession() {
    showAuthSpinner();
    try {
        const isRecovery = isPasswordRecoveryUrl();
        const { data: { session }, error } = await supabase.auth.getSession();
        if (error) throw error;

        if (session?.user) {
            console.log('[AUTH] getSession: session found, booting app');
            await bootApp(session.user);
            if (isRecovery) showPasswordRecoveryForm();
        } else {
            console.log('[AUTH] getSession: no session, showing login');
            showLoginScreen();
            if (isRecovery) showPasswordRecoveryForm();
        }
    } catch (e) {
        console.error('[AUTH] getSession error:', e);
        if (isSupabaseProjectRestricted(e)) {
            authSessionRetryToast = showBootRetry(SUPABASE_RESTRICTED_MESSAGE);
        } else if (isSupabaseAuthUnavailable(e)) {
            authSessionRetryToast = showBootRetry('Не вдалося з’єднатися із сервісом входу. Зачекайте трохи й повторіть запуск.');
        } else {
            showLoginScreen();
        }
    } finally {
        hideAuthSpinner();
    }
}

void restoreInitialSession();

// ─── КРОК 2: onAuthStateChange — реагуємо на вхід/вихід після старту ─────────
// Не дублюємо bootApp якщо вже ініціалізовано через getSession.
async function handleAuthStateChange(event, session) {
    if (event === 'PASSWORD_RECOVERY') {
        console.log('[AUTH] onAuthStateChange: PASSWORD_RECOVERY');
        if (session?.user && !_appInitialized) {
            await bootApp(session.user);
            showPasswordRecoveryForm();
        } else {
            showPasswordRecoveryForm();
        }
        return;
    }
    const recoveredSession = event === 'TOKEN_REFRESHED' && authSessionRetryToast;
    if ((event === 'SIGNED_IN' || recoveredSession) && session?.user && !_appInitialized) {
        console.log(`[AUTH] onAuthStateChange: ${event}`);
        await bootApp(session.user);
        if (recoveredSession && isPasswordRecoveryUrl()) showPasswordRecoveryForm();
    } else if (shouldRestartForAccountSwitch(session?.user?.id, state.myUserId)) {
        console.log('[AUTH] signed in as a different account, reloading');
        window.location.reload();
    }
    if (event === 'SIGNED_OUT') {
        console.log('[AUTH] onAuthStateChange: SIGNED_OUT');
        showLoginScreen();
    }
}

supabase.auth.onAuthStateChange(createDeferredAuthHandler(handleAuthStateChange));

window.addEventListener('online', () => {
    state.offlineBoot = false;
    if (_appInitialized) return;
    void supabase.auth.getSession().then(({ data }) => {
        if (data?.session?.user && !_appInitialized) return bootApp(data.session.user);
    }).catch(error => console.warn('[Boot reconnect]', error));
});

window.appendReviewTag = function (chunk) {
    const ta = document.getElementById('trade-notes');
    const t = String(chunk || '').trim();
    if (!ta) {
        showToast('Відкрийте панель дня (кнопка +)');
        return;
    }
    if (!t) return;
    const needle = t.toLowerCase();
    const cur = String(ta.value || '');
    if (cur.toLowerCase().includes(needle)) {
        showToast('Такий тег уже є в нотатках');
        return;
    }
    ta.value = cur ? `${cur.trimEnd()} ${t}` : t;
    if (window.switchTab) window.switchTab('tab-mind');
    const sb = document.getElementById('form-sidebar');
    if (sb?.classList.contains('collapsed') && window.toggleRightSidebar) window.toggleRightSidebar();
    ta.focus();
    showToast('Додано. Натисніть «Зберегти день».');
};

initTradesView();
initExcelExport();
document.addEventListener('app:shell-ready', initExcelExport);
initTeamReport(); window.renderTeamReport=renderTeamReport;
document.addEventListener('app:shell-ready', initTeamReport);
initAssistantPanel();
document.addEventListener('app:shell-ready', initAssistantPanel);
initPwa(); initTradeCardGestures();
initRealtimeSync();
initDurableUploads();
initDataHealth();
initNotifications();
initSheetTableView({ deferGoogleRestore: true });
window.initSheetTableView = initSheetTableView;
window.saveSheetMapping = saveSheetMapping;
window.renderTradesDatagrid = renderTradesDatagrid;
window.disposeTradesDatagrid = disposeTradesDatagrid;
window.TRADE_TYPES = TRADE_TYPES;
