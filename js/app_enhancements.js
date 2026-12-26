import { closeAggressivenessInfo, flipMarketGauge, setAggressivenessRange, toggleAggressivenessDetails, toggleAggressivenessRow } from './market_aggressiveness.js';
import { closeNextSessionDetails, openNextSessionDetails } from './next_session_aggressiveness.js';
import { renderNextSessionBacktest } from './next_session_backtest.js';
import { renderAggressivenessBacktest } from './aggressiveness_backtest.js';
import { rememberShsTrader } from './shs_sync.js';
import { parseDecimalInput, showToast } from './utils.js';
import { state } from './state.js';
import { INVALID_IMAGE_FORMAT_MESSAGE, isJpegOrPng } from './image_file_validation.js';
import { lazyActions } from './lazy_actions.js';

const { cancelLearnReplaySetup, enterLearnReplay, focusLearnReplayStop, onLearnRunButton, setLearnReplaySpeed, showLearnMode, toggleLearnReplay } = lazyActions(
    () => import('./learn_replay.js'),
    ['cancelLearnReplaySetup', 'enterLearnReplay', 'focusLearnReplayStop', 'onLearnRunButton', 'setLearnReplaySpeed', 'showLearnMode', 'toggleLearnReplay'],
);

const MAX_IMPORT_SIZE_MB = 35;
let dayFormDirty = false;
let offlineBanner = null;
let globalEnhancementsReady = false;
let dayFormTrackingReady = false;
let networkListenersReady = false;
let imageFormatGuardReady = false;

function guardImageFileFormats() {
    document.querySelectorAll('input[type="file"][accept*="image/"]').forEach((input) => {
        input.setAttribute('accept', 'image/jpeg,image/png');
    });
    if (imageFormatGuardReady) return;
    imageFormatGuardReady = true;
    document.addEventListener('change', (event) => {
        const input = event.target;
        if (!(input instanceof HTMLInputElement) || input.type !== 'file' || !input.accept.includes('image/')) return;
        const files = Array.from(input.files || []);
        if (!files.some((file) => !isJpegOrPng(file))) return;
        event.stopImmediatePropagation();
        input.value = '';
        showToast(INVALID_IMAGE_FORMAT_MESSAGE);
    }, true);
}

function markBusy(button, duration = 900) {
    if (!button || button.dataset.busy === 'true') return;
    button.dataset.busy = 'true';
    window.setTimeout(() => {
        delete button.dataset.busy;
    }, duration);
}

function setExternalLinkDefaults() {
    document.querySelectorAll('a[href^="http"]').forEach((link) => {
        const href = link.getAttribute('href') || '';
        if (!href || href.startsWith(window.location.origin)) return;
        link.setAttribute('rel', 'noopener noreferrer');
        if (!link.getAttribute('target')) link.setAttribute('target', '_blank');
    });
}

function saveDepositSetting() {
    const input = document.getElementById('setting-deposit');
    if (!input || !state.appData) return;
    const raw = String(input.value || '').trim();
    if (!state.appData.settings) state.appData.settings = {};
    if (!raw) {
        state.appData.settings.deposit = null;
    } else {
        const value = parseDecimalInput(raw);
        if (value === null || value <= 0) {
            showToast('Введіть депозит більший за нуль');
            return;
        }
        state.appData.settings.deposit = value;
    }
    const saved = state.appData.settings.deposit;
    import('./storage.js').then(({ saveToLocal }) => saveToLocal()).then(() => {
        window.renderDaylossSettings?.();
        window.renderView?.();
        showToast(saved ? `Депозит збережено: ${saved}$` : 'Депозит прибрано');
    }).catch((error) => {
        showToast(`Не вдалося зберегти депозит: ${error?.message || 'помилка'}`);
    });
}

function enhanceIconButtons() {
    document.querySelectorAll('button').forEach((button) => {
        if (button.getAttribute('aria-label')) return;
        const title = button.getAttribute('title');
        if (title) button.setAttribute('aria-label', title);
    });
}

function guardLargeImports() {
    document.querySelectorAll('input[type="file"]').forEach((input) => {
        input.addEventListener('change', () => {
            const files = Array.from(input.files || []);
            const tooLarge = files.find((file) => file.size / 1024 / 1024 > MAX_IMPORT_SIZE_MB);
            if (!tooLarge) return;
            const sizeMb = tooLarge.size / 1024 / 1024;
            input.value = '';
            showToast(`Файл завеликий: ${tooLarge.name} (${sizeMb.toFixed(1)} MB). Ліміт ${MAX_IMPORT_SIZE_MB} MB.`);
        });
    });
}

function improveResetCodeInput() {
    const codeInput = document.getElementById('reset-code');
    if (!codeInput) return;
    codeInput.addEventListener('input', () => {
        codeInput.value = codeInput.value.replace(/\D/g, '').slice(0, 6);
    });
}

function trackDayFormChanges() {
    if (dayFormTrackingReady) return;
    const sidebar = document.getElementById('form-sidebar');
    if (!sidebar) return;
    dayFormTrackingReady = true;

    sidebar.addEventListener('input', (event) => {
        const target = event.target;
        if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement)) return;
        if (target.type === 'file') return;
        dayFormDirty = true;
    });

    document.getElementById('btn-save-day')?.addEventListener('click', () => {
        markBusy(document.getElementById('btn-save-day'), 1300);
    });
    window.addEventListener('journal:day-saved', () => { dayFormDirty = false; });

    window.addEventListener('beforeunload', (event) => {
        if (!dayFormDirty) return;
        event.preventDefault();
        event.returnValue = '';
    });
}

function addKeyboardShortcuts() {
    document.addEventListener('keydown', async (event) => {
        const isSave = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's';
        if (!isSave || event.defaultPrevented || event.isComposing) return;
        event.preventDefault();
        if (typeof window.saveEntry === 'function') {
            markBusy(document.getElementById('btn-save-day'), 1300);
            try {
                await window.saveEntry();
            } catch (error) {
                showToast(`Не вдалося зберегти день: ${error?.message || 'помилка'}`);
            }
        }
    });
}

function setNetworkState() {
    const offline = !navigator.onLine;
    document.body.classList.toggle('is-offline', offline);

    if (!offline) {
        offlineBanner?.remove();
        offlineBanner = null;
        return;
    }

    if (offlineBanner) return;
    offlineBanner = document.createElement('div');
    offlineBanner.className = 'offline-banner';
    offlineBanner.setAttribute('role', 'status');
    offlineBanner.textContent = 'Немає інтернету. Локальні зміни залишаться у браузері, синхронізація відновиться після підключення.';
    document.body.appendChild(offlineBanner);
}

function addLiveRegions() {
    ['auth-error', 'reset-error', 'reset-error-2', 'session-ai-result', 'sm-ai-result', 'ai-response'].forEach((id) => {
        const el = document.getElementById(id);
        if (!el) return;
        if (!el.getAttribute('aria-live')) el.setAttribute('aria-live', 'polite');
    });
}

function activateAction(action, trigger, event = null) {
    if (!action) return false;

    const toggleBackupList = () => {
        if (typeof window.toggleSettingsBackupList === 'function') {
            window.toggleSettingsBackupList();
            return true;
        }
        const host = document.getElementById('settings-backup-list');
        const button = document.getElementById('settings-backup-toggle');
        if (!host) return false;
        const nextHidden = !host.hidden;
        host.hidden = nextHidden;
        try {
            localStorage.setItem('tj:settings-backups:hidden', nextHidden ? '1' : '0');
        } catch {}
        if (button) {
            button.textContent = nextHidden ? 'Показати список' : 'Сховати список';
            button.setAttribute('aria-expanded', String(!nextHidden));
        }
        return true;
    };

    const actions = {
        'auth-submit': () => window.handleAuth?.(),
        'auth-toggle-mode': () => window.toggleAuthMode?.(),
        'auth-toggle-password': () => window.toggleAuthPasswordVisibility?.(trigger),
        'reset-send': () => window.sendResetCode?.(),
        'reset-verify': () => window.verifyResetCode?.(),
        'reset-apply': () => window.applyNewPassword?.(),
        'learn-refresh': () => window.loadLearnContent?.(),
        'learn-mode': () => showLearnMode(trigger?.dataset?.learnMode),
        'learn-replay-new': () => onLearnRunButton(),
        'learn-replay-play': () => toggleLearnReplay(),
        'learn-replay-speed': () => setLearnReplaySpeed(trigger),
        'learn-replay-entry': () => enterLearnReplay(),
        'learn-replay-stop': () => focusLearnReplayStop(),
        'learn-replay-cancel': () => cancelLearnReplaySetup(),
        'dashboard-ai-refresh': () => window.refreshDashboardAI?.(),
        'dashboard-ai-history': () => window.toggleDashboardAIHistory?.(),
        'dashboard-ai-prev': () => window.rotateDashboardAI?.(-1),
        'dashboard-ai-next': () => window.rotateDashboardAI?.(1),
        'dashboard-mentor-open': () => window.openDashboardMentor?.(),
        'dashboard-mentor-close': () => window.closeDashboardMentor?.(),
        'dashboard-mentor-tab': () => window.switchDashboardMentorTab?.(trigger?.dataset?.mentorTab || 'chat'),
        'left-sidebar-toggle': () => window.toggleLeftSidebar?.(),
        'mobile-sidebar-toggle': () => window.toggleMobileSidebar?.(),
        'mobile-more-toggle': () => window.toggleMobileMoreMenu?.(),
        'analytics-export-open': () => window.openAnalyticsExport?.(),
        'analytics-export-close': () => window.closeAnalyticsExport?.(),
        'analytics-export-next': () => window.analyticsExportNext?.(),
        'analytics-export-prev': () => window.analyticsExportPrev?.(),
        'analytics-period-add': () => window.addAnalyticsReportPeriod?.(),
        'analytics-export-reset': () => window.resetAnalyticsExport?.(),
        'analytics-preset-save': () => window.saveAnalyticsExportPreset?.(),
        'analytics-preset-load': () => window.loadAnalyticsExportPreset?.(),
        'analytics-export-generate': () => window.generateCurrentAnalyticsPdf?.(),
        'research-exit-show': () => {
            void import('./research.js').then((module) => module.showResearchExit());
            return true;
        },
        'research-show': () => {
            void import('./research.js').then((module) => module.showResearch());
            return true;
        },
        'research-load': () => {
            void import('./research.js').then((module) => module.loadResearchCriteria());
            return true;
        },
        'research-preset': () => {
            void import('./research.js').then((module) => module.applyResearchPreset(trigger?.dataset?.months));
            return true;
        },
        'research-trade-type': () => {
            void import('./research.js').then((module) => module.selectResearchTradeType(trigger?.dataset?.tradeType || ''));
            return true;
        },
        'research-export-preset': () => {
            void import('./research_export.js').then((module) => module.applyResearchExportPreset(trigger?.dataset?.months));
            return true;
        },
        'research-export-pdf': () => {
            void import('./research_export.js').then((module) => module.exportResearchPdf());
            return true;
        },
        'research-export-ai': () => {
            void import('./research_export.js').then((module) => module.exportResearchAi());
            return true;
        },
        'right-sidebar-toggle': () => window.toggleRightSidebar?.(),
        'team-sidebar-open': () => window.openTeamSidebar?.(),
        'notifications-toggle': () => window.toggleNotificationPanel?.(),
        'manual-sync-all': () => {
            const task = window.manualSyncAll?.(trigger);
            task?.catch?.((error) => {
                console.error('[Manual sync]', error);
                window.showToast?.(error?.message || 'Синхронізацію не завершено. Дані залишилися на пристрої.');
            });
            return task;
        },
        'zoom-close': () => window.closeZoom?.(event),
        'zoom-prev': () => window.zoomStep?.(-1),
        'zoom-next': () => window.zoomStep?.(1),
        'zoom-open-original': () => window.openOriginal?.(event),
        'mentor-comment-save': () => window.saveMentorComment?.(),
        'private-note-save': () => window.savePrivateNote?.(),
        'ai-advice': () => window.getAIAdvice?.(),
        'error-type-add': () => window.addNewErrorType?.(),
        'session-readiness-check': () => window.checkSessionReadiness?.(),
        'day-save': () => window.saveEntry?.(),
        'view-retry': () => window.switchMainTab?.(trigger?.dataset?.tab, { refresh: true, updateRoute: false }),
        'date-picker': () => {
            if (trigger?.id === 'day-stage-date') {
                void import('./day_stage.js').then((module) => module.toggleDayDateCalendar());
                return;
            }
            const input = document.getElementById('trade-date');
            if (input?.showPicker) input.showPicker();
            else input?.focus();
        },
        'day-date-month': () => {
            const offset = Number(trigger?.dataset?.offset ?? 0);
            void import('./day_stage.js').then((module) => module.shiftDayDateCalendar(offset));
        },
        'day-date-pick': () => {
            void import('./day_stage.js').then((module) => module.pickDayDate(trigger?.dataset?.date || ''));
        },
        'date-shift': () => {
            const offset = Number(trigger?.dataset?.offset ?? 0);
            if (Number.isFinite(offset)) window.shiftDate?.(offset);
        },
        'day-stage-close': () => {
            void import('./day_stage.js').then((module) => {
                module.closeDayStage();
                window.closeDayPanel?.();
            });
        },
        'day-stage-form': () => window.toggleMobileSidebar?.(true),
        'day-grade-open': () => {
            const menu = document.getElementById('day-grade-menu');
            if (menu) menu.hidden = !menu.hidden;
        },
        'day-grade-set': () => {
            void import('./day_stage.js').then((module) => module.setDayGrade(trigger?.dataset?.grade || ''));
        },
        'day-tag-add': () => {
            void import('./day_stage.js').then((module) => module.addDayTag());
        },
        'day-tag-remove': () => {
            void import('./day_stage.js').then((module) => module.removeDayTag(trigger?.dataset?.tag || ''));
        },
        'day-prep-add': () => {
            void import('./day_stage.js').then((module) => module.addPrepItem());
        },
        'settings-checklist-add': () => window.addNewChecklistItem?.(),
        'settings-checklist-save': () => window.saveChecklist?.(),
        'settings-slider-add': () => window.addNewSliderItem?.(),
        'settings-slider-save': () => window.saveSlidersSettings?.(),
        'my-trade-type-add': () => window.addMyTradeType?.(),
        'my-trade-type-save': () => window.saveMyTradeTypes?.(),
        'playbook-situation-add': () => window.addPlaybookSituation?.(),
        'playbook-situation-save': () => window.savePlaybookSituations?.(),
        'trade-type-add': () => window.addNewTradeType?.(),
        'trade-type-save': () => window.saveTradeTypes?.(),
        'theme-save': () => window.saveThemeSettings?.(),
        'theme-custom-reset': () => window.resetCustomTheme?.(),
        'dayloss-save': () => window.saveDaylossSetting?.(),
        'deposit-save': () => saveDepositSetting(),
        'dayloss-months-toggle': () => window.toggleDaylossMonthsPanel?.(),
        'dayloss-months-save': () => window.saveAllDaylossMonths?.(),
        'backup-rollback-latest': () => window.rollbackLatestBackup?.(),
        'backup-create': () => window.createSettingsBackup?.(),
        'backup-download': () => window.downloadSettingsBackup?.(trigger?.dataset?.backupId || ''),
        'backup-restore': () => window.restoreSettingsBackup?.(trigger?.dataset?.backupId || ''),
        'backup-delete': () => window.deleteSettingsBackup?.(trigger?.dataset?.backupId || ''),
        'backup-list-toggle': toggleBackupList,
        'ocr-save': () => window.saveVisualOCRSettings?.(),
        'stats-dropdown': () => window.toggleStatsDropdown?.(trigger?.dataset?.dropdown || ''),
        'stats-compare-toggle': () => window.toggleStatsCompareMode?.(),
        'stats-compare-close': () => window.closeStatsCompareMode?.(),
        'loss-pattern-analyze': () => window.analyzeLossPatterns?.(),
        'review-request': () => window.submitReviewRequest?.(trigger?.dataset?.reviewType || ''),
        'ai-tab': () => window.switchAITab?.(trigger?.dataset?.aiTab || 'chat'),
        'ai-learning-run': () => window.runAILearning?.(),
        'ai-paper-run': () => window.runAIPaperDecision?.(),
        'ai-learning-new': () => window.startNewAILearning?.(),
        'ai-learning-continue': () => window.continueAILearning?.(),
        'ai-learning-evaluate': () => window.evaluateAILearning?.(),
        'ai-learning-day': () => window.toggleAILearningDay?.(),
        'ai-learning-review': () => window.reviewAILearningExample?.(trigger),
        'ai-quick-prompt': () => window.applyAIQuickPrompt?.(trigger?.dataset?.aiPrompt || ''),
        'data-chat-send': () => window.sendDataChatMessage?.(),
        'assistant-toggle': () => window.toggleAssistantPanel?.(),
        'assistant-send': () => window.sendAssistantPanelMessage?.(),
        'assistant-chip': () => window.applyAssistantChip?.(trigger?.dataset?.assistantPrompt || ''),
        'assistant-ui-hint': () => {
            try {
                const hint = JSON.parse(trigger?.dataset?.hint || '{}');
                window.applyAssistantUiHint?.(hint);
            } catch { /* ignore */ }
        },
        'google-auth': () => window.loadSpreadsheetFromServiceInput
            ? window.loadSpreadsheetFromServiceInput()
            : import('./google_sheet_connector.js').then((m) => m.loadSpreadsheetFromServiceInput?.()),
        'google-logout': () => window.googleSheetsLogout?.(),
        'google-picker': () => window.loadSpreadsheetFromServiceInput
            ? window.loadSpreadsheetFromServiceInput()
            : import('./google_sheet_connector.js').then((m) => m.loadSpreadsheetFromServiceInput?.()),
        'sheet-service-load': () => window.loadSpreadsheetFromServiceInput
            ? window.loadSpreadsheetFromServiceInput(trigger)
            : import('./google_sheet_connector.js').then((m) => m.loadSpreadsheetFromServiceInput?.(trigger)),
        'sheet-preset-load': () => {
            const spreadsheetId = trigger?.dataset?.spreadsheetId || '';
            const input = trigger?.closest?.('.sheet-workspace')
                ? document.getElementById('sheet-service-url-input-workspace')
                : document.getElementById('sheet-service-url-input');
            if (input) input.value = spreadsheetId;
            return window.loadSpreadsheetFromServiceInput
                ? window.loadSpreadsheetFromServiceInput(trigger)
                : import('./google_sheet_connector.js').then((m) => m.loadSpreadsheetFromServiceInput?.(trigger));
        },
        'sheet-toggle-mapping': () => window.toggleMappingMode?.(trigger),
        'sheet-import-mode': () => window.switchSheetImportMode?.(trigger?.dataset?.sheetMode || 'main'),
        'sheet-duplicate-mapping': () => window.duplicateMainSheetMappingToCumulative?.(),
        'sheet-auto-map': async () => {
            const result = window.autoMapSheetColumns?.();
            if (result?.ok) await window.saveSheetMapping?.();
        },
        'sheet-mapping-edit': () => {
            const workspace = trigger?.closest?.('.sheet-workspace');
            const advanced = document.getElementById('sheet-mapping-advanced');
            const expanded = trigger?.getAttribute('aria-expanded') !== 'true';
            if (advanced) advanced.hidden = !expanded;
            workspace?.classList.toggle('is-mapping-editing', expanded);
            if (trigger) {
                trigger.setAttribute('aria-expanded', String(expanded));
                trigger.textContent = expanded ? 'Згорнути' : 'Редагувати';
            }
        },
        'sheet-add-mapping-column': () => window.armSheetMultiColumnAdd?.(trigger?.dataset?.sheetMapField || 'exceptions'),
        'sheet-clear-mapping': () => window.clearSheetMappingField?.(trigger?.dataset?.sheetMapField || ''),
        'sheet-grid-zoom': () => window.changeSheetGridZoom?.(Number(trigger?.dataset?.zoomDelta || 0)),
        'tag-search-toggle': () => window.toggleTagSearch?.(),
        'screens-distribution-toggle': () => window.toggleScreensDistribution?.(),
        'screens-settings-toggle': () => window.toggleScreensSettings?.(),
        'screens-settings-open': () => window.toggleScreensSettings?.(true),
        'drive-instruction-toggle': () => {
            const panel = document.getElementById('drive-folder-instruction');
            if (!panel) return;
            const expanded = trigger?.getAttribute('aria-expanded') !== 'true';
            panel.hidden = !expanded;
            trigger?.setAttribute('aria-expanded', String(expanded));
            if (trigger) trigger.textContent = expanded ? 'Сховати інструкцію' : 'Показати інструкцію';
            if (expanded) panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        },
        'leader-screens': () => window.viewLeaderScreens?.(),
        'tag-search-run': () => window.runTagSearch?.(),
        'tag-search-clear': () => window.clearTagSearch?.(),
        'playbook-setup-add': () => window.addPlaybookSetup?.(),
        'drive-service-sync': async () => (await import('./drive.js')).syncDriveScreenshotsFromServiceButton(),
        'export-data': () => window.exportData?.(),
        'file-picker': () => document.getElementById(trigger?.dataset?.target || '')?.click(),
        'logout': () => window.logout?.(),
        'resource-refresh': () => import('./admin_resources.js').then(m => m.renderResources()),
        'resource-save': () => import('./admin_resources.js').then(m => m.renderResources(true)),
        'admin-refresh': () => window.renderAdminPanel?.(),
        'admin-session-review-test': () => window.openSessionReviewTest?.(),
        'team-manager-open': () => window.openTeamManager?.(),
        'profile-name-save': () => window.saveProfileName?.(),
        'session-modal-snooze': () => window.snoozeSessionModal?.(),
        'session-modal-check': () => window.checkSessionModalReadiness?.(),
        'session-modal-save': () => window.saveSessionModal?.(),
        'session-review-save': () => window.saveSessionReview?.(),
        'session-review-sync': () => window.syncSessionReviewScreens?.(),
        'session-modal-open': () => window.openSessionModalManual?.(),
        'session-review-open': () => window.openSessionReviewManual?.(),
        'session-review-snooze': () => window.snoozeSessionReview?.(),
        'session-review-screen-prev': () => window.stepSessionReviewScreen?.(-1),
        'session-review-screen-next': () => window.stepSessionReviewScreen?.(1),
        'session-review-screen-skip': () => window.skipSessionReviewScreen?.(),
        'session-review-yesterday': () => window.toggleSessionReviewYesterday?.(),
        'screens-unassigned-open': () => {
            window.switchMainTab?.('screens');
            window.setTimeout(() => document.getElementById('unassigned-container')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120);
        },
        'cumulative-weekly-open': () => window.openCumulativeWeekly?.(),
        'cumulative-weekly-close': () => window.closeCumulativeWeekly?.(),
        'cumulative-weekly-backdrop': () => {
            if (event?.target !== trigger) return false;
            window.closeCumulativeWeekly?.();
            return true;
        },
        'cumulative-dayloss-toggle': () => window.toggleCumulativeDayloss?.(),
        'cumulative-dayloss-save': () => window.saveCumulativeDayloss?.(),
        'live-news-open': () => window.openLiveNewsModal?.(),
        'live-news-refresh': () => window.refreshLiveNewsModal?.(),
        'live-news-close': () => window.closeLiveNewsModal?.(),
        'live-news-backdrop': () => {
            if (event?.target !== trigger) return false;
            window.closeLiveNewsModal?.();
            return true;
        },
        'market-sentiment-open': () => window.openMarketSentimentSource?.(),
        'market-gauge-flip': () => flipMarketGauge(),
        'aggressiveness-details': () => toggleAggressivenessDetails(),
        'aggressiveness-row': () => toggleAggressivenessRow(trigger?.dataset?.row),
        'aggressiveness-range': () => setAggressivenessRange(trigger?.dataset?.days),
        'aggressiveness-info-close': () => closeAggressivenessInfo(),
        'next-session-details': () => openNextSessionDetails(),
        'next-session-close': () => closeNextSessionDetails(),
        'next-session-backdrop': () => {
            if (event?.target !== trigger) return false;
            closeNextSessionDetails();
            return true;
        },
        'aggressiveness-info-backdrop': () => {
            if (event?.target !== trigger) return false;
            closeAggressivenessInfo();
            return true;
        },
        'aggressiveness-backtest-refresh': () => {
            renderAggressivenessBacktest();
            renderNextSessionBacktest();
        },
        'sos-open': () => window.openSOSModal?.(),
        'sos-close': () => window.closeSOSModal?.(),
        'sos-send': () => window.sendSOSMessage?.(),
        'team-sidebar-close': () => window.closeTeamSidebar?.(),
        'team-manager-close': () => {
            const modal = document.getElementById('team-manager-modal');
            if (modal) modal.style.display = 'none';
        },
        'team-manager-backdrop': () => {
            if (event?.target !== trigger) return false;
            trigger.style.display = 'none';
            return true;
        },
        'team-create': () => window.createNewTeam?.(),
        'team-rename': () => window.renameTeam?.(trigger?.dataset?.teamName || ''),
        'team-delete': () => window.deleteTeam?.(trigger?.dataset?.teamName || ''),
        'team-move-trader': () => window.moveTrader?.(),
        'team-delete-trader': () => window.deleteTraderProfile?.(),
        'reset-step': () => {
            const step = Number(trigger?.dataset?.step ?? 0);
            window.showResetStep?.(Number.isFinite(step) ? step : 0);
        },
    };

    const fn = actions[action];
    if (!fn) return false;
    const result = fn();
    if (result?.catch) result.catch((error) => {
        console.error(`[Action ${action}]`, error);
        showToast('Не вдалося виконати дію. Спробуйте ще раз.');
    });
    return result !== false;
}

function updateRangeOutput(input) {
    const outputId = input?.dataset?.output;
    if (!outputId) return false;
    const output = document.getElementById(outputId);
    if (!output) return false;
    output.textContent = `${input.value}${input.dataset.suffix || ''}`;
    return true;
}

function isThemeControl(target) {
    return target?.matches?.('input[name="theme"], input[name="font"], input[type="color"][id^="ct-"], #ct-gradient-enabled');
}

function handleImportInput(event) {
    const target = event.target;
    const kind = target?.dataset?.import;
    if (!kind) return false;
    const handlers = {
        json: window.importData,
        fondexx: window.importFondexxReport,
        'fondexx-summary': window.importFondexxSummaryByDate,
        'fondexx-trades': window.importFondexxTrades,
        ppro: window.importPPROReport,
        backup: window.importSettingsBackup,
    };
    const fn = handlers[kind];
    if (typeof fn !== 'function') return false;
    const files = Array.from(target.files || []);
    if (files.length <= 1) {
        fn(event);
        return true;
    }

    files.forEach((file) => {
        fn({
            ...event,
            target: {
                files: [file],
                dataset: target.dataset,
                value: '',
            },
        });
    });
    target.value = '';
    showToast(`Запущено імпорт ${files.length} файлів`);
    return true;
}

function recordMainTabActivity(tab) {
    try {
        const key = 'trader_workspace_activity_v1';
        const now = new Date();
        const bucket = `${now.getDay()}-${now.getHours()}`;
        const data = JSON.parse(localStorage.getItem(key) || '{}');
        data.tabs = data.tabs && typeof data.tabs === 'object' ? data.tabs : {};
        data.hours = data.hours && typeof data.hours === 'object' ? data.hours : {};
        data.patterns = data.patterns && typeof data.patterns === 'object' ? data.patterns : {};
        data.tabs[tab] = Math.min(5000, Number(data.tabs[tab] || 0) + 1);
        data.hours[bucket] = Math.min(5000, Number(data.hours[bucket] || 0) + 1);
        data.patterns[`${bucket}|${tab}`] = Math.min(5000, Number(data.patterns[`${bucket}|${tab}`] || 0) + 1);
        data.lastTab = tab;
        data.updatedAt = now.toISOString();
        localStorage.setItem(key, JSON.stringify(data));
    } catch { /* Activity hints are optional. */ }
}

function activateMainTab(trigger) {
    const tab = trigger?.dataset?.tab;
    if (!tab || typeof window.switchMainTab !== 'function') return false;
    window.closeMobileMoreMenu?.();
    recordMainTabActivity(tab);
    Promise.resolve(window.switchMainTab(tab)).then(() => {
        const compareTrader = trigger?.dataset?.compareTrader;
        if (tab === 'stats' && compareTrader) return window.openStatsComparisonWithTrader?.(compareTrader);
        return null;
    });
    if (trigger?.closest?.('#dashboard-mentor-modal')) window.closeDashboardMentor?.();
    if (trigger.classList?.contains('mobile-more-item')) window.closeMobileMoreMenu?.();
    return true;
}

function activateSidebarFormTab(trigger) {
    const tab = trigger?.dataset?.tab;
    if (!tab || typeof window.switchTab !== 'function') return false;
    window.switchTab(tab);
    return true;
}

function bindDeclarativeActions() {
    document.addEventListener('click', (event) => {
        const trigger = event.target?.closest?.('[data-action]');
        if (trigger && activateAction(trigger.dataset.action, trigger, event)) {
            event.preventDefault();
            return;
        }

        const tabTrigger = event.target?.closest?.('.sidebar-nav-item[data-tab], .mobile-nav-btn[data-tab], .mobile-more-item[data-tab], .dash-open-calendar-tab-btn[data-tab], .recent-trades-link[data-tab], .day-mode-link[data-tab], .dashboard-ai-point__action[data-tab], .dashboard-ai-open-chat[data-tab]');
        if (tabTrigger && activateMainTab(tabTrigger)) event.preventDefault();

        const formTabTrigger = event.target?.closest?.('.sidebar .tab-btn[data-tab]');
        if (formTabTrigger && activateSidebarFormTab(formTabTrigger)) event.preventDefault();
    });

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && document.getElementById('aggressiveness-info-modal')?.style.display === 'flex') {
            closeAggressivenessInfo();
        }
        if (event.key === 'Escape' && document.getElementById('next-session-info-modal')?.style.display === 'flex') {
            closeNextSessionDetails();
        }
        if (event.target?.matches?.('[data-action="tag-search-input"]') && event.key === 'Enter') {
            event.preventDefault();
            window.runTagSearch?.();
            return;
        }
        if (event.target?.matches?.('#dashboard-mentor-input') && event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            window.sendDashboardMentorMessage?.();
            return;
        }
        if (event.target?.matches?.('[data-action="sos-input"]') && event.key === 'Enter') {
            event.preventDefault();
            window.sendSOSMessage?.();
            return;
        }

        if (event.target?.matches?.('[data-action="data-chat-input"]') && event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            window.sendDataChatMessage?.();
            return;
        }
        if (event.target?.matches?.('[data-action="assistant-input"]') && event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            window.sendAssistantPanelMessage?.();
            return;
        }

        if (event.key !== 'Enter' && event.key !== ' ') return;
        const trigger = event.target?.closest?.('[data-action]');
        if (trigger?.matches('[role="button"], button') && activateAction(trigger.dataset.action, trigger, event)) {
            event.preventDefault();
            return;
        }

        const tabTrigger = event.target?.closest?.('.sidebar-nav-item[data-tab], .mobile-nav-btn[data-tab], .mobile-more-item[data-tab], .dash-open-calendar-tab-btn[data-tab], .recent-trades-link[data-tab], .day-mode-link[data-tab], .dashboard-ai-point__action[data-tab], .dashboard-ai-open-chat[data-tab]');
        if (tabTrigger?.matches('button, [role="button"]') && activateMainTab(tabTrigger)) event.preventDefault();

        const formTabTrigger = event.target?.closest?.('.sidebar .tab-btn[data-tab]');
        if (formTabTrigger?.matches('button, [role="button"]') && activateSidebarFormTab(formTabTrigger)) event.preventDefault();
    });

    document.addEventListener('change', (event) => {
        const target = event.target;
        if (handleImportInput(event)) return;
        if (isThemeControl(target)) {
            window.applyTheme?.();
            window.saveThemeSettings?.({ quiet: true });
            return;
        }
        if (target?.matches?.('[data-action="date-select"]')) {
            window.selectDateFromInput?.(target.value);
            return;
        }
        if (target?.matches?.('[data-action="stats-equity-mode"]')) {
            window.toggleStatsEquityMode?.(target.checked, target.id === 'compare-stats-equity-advanced-toggle' ? 'compare' : 'main');
            return;
        }
        if (target?.matches?.('[data-action="shs-trader-pick"]')) {
            void rememberShsTrader(target.value);
            return;
        }
        if (target?.matches?.('[data-action="sheet-tab-select"]')) {
            window.handleSheetTabChange?.(target);
            return;
        }
        if (target?.matches?.('[data-action="trade-date-symbol-select"]')) {
            window.populateSymbolSelect?.(target.value);
            return;
        }
        if (target?.matches?.('#setting-dayloss-month')) {
            window.renderDaylossSettings?.();
        }
    });

    document.addEventListener('input', (event) => {
        const target = event.target;
        if (target?.matches?.('[data-action="tag-search-input"]')) {
            window.showTagSearchSuggestions?.(target);
            return;
        }
        if (isThemeControl(target)) {
            window.applyTheme?.();
            return;
        }
        if (target?.matches?.('input[type="range"][data-output]')) updateRangeOutput(target);
    });

    document.addEventListener('focusin', (event) => {
        const target = event.target;
        if (target?.matches?.('[data-action="tag-search-input"]')) window.showTagSearchSuggestions?.(target);
    });

    document.addEventListener('focusout', (event) => {
        if (!event.target?.matches?.('[data-action="tag-search-input"]')) return;
        window.setTimeout(() => {
            const suggestions = document.getElementById('tag-search-suggestions');
            if (suggestions) suggestions.style.display = 'none';
        }, 150);
    });

    document.addEventListener('submit', (event) => {
        const form = event.target;
        if (form?.matches?.('#dashboard-mentor-compose')) {
            event.preventDefault();
            window.sendDashboardMentorMessage?.();
            return;
        }
        if (!form?.matches?.('[data-action="sheet-mapping-form"]')) return;
        event.preventDefault();
        window.saveSheetMapping?.();
    });
}

function refreshDomEnhancements() {
    setExternalLinkDefaults();
    enhanceIconButtons();
    guardLargeImports();
    guardImageFileFormats();
    improveResetCodeInput();
    trackDayFormChanges();
    addLiveRegions();
}

async function initEnhancements() {
    refreshDomEnhancements();
    if (!globalEnhancementsReady) addKeyboardShortcuts();
    addLiveRegions();
    if (!globalEnhancementsReady) bindDeclarativeActions();
    globalEnhancementsReady = true;
    setNetworkState();

    if (!networkListenersReady) {
        networkListenersReady = true;
        window.addEventListener('online', () => {
        setNetworkState();
        showToast('Інтернет знову є');
    });
        window.addEventListener('offline', setNetworkState);
        document.addEventListener('DOMContentLoaded', () => {
        setExternalLinkDefaults();
        enhanceIconButtons();
        });
        document.addEventListener('app:shell-ready', refreshDomEnhancements);
        document.addEventListener('app:view-partial-ready', refreshDomEnhancements);
    }

    window.setTimeout(() => {
        if (window.renderView) window.renderView();
    }, 600);
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initEnhancements, { once: true });
} else {
    initEnhancements();
}
