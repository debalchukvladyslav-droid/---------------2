// Only discretionary tasks use this policy. Saving and replaying edits always run.
export const modes = Object.freeze({
    economy: { title: 'Економний', sheets: 30, drive: 60, news: 60, market: 60, ocr: 'manual', autoAI: false },
    normal:  { title: 'Звичайний', sheets: 15, drive: 15, news: 30, market: 30, ocr: 'visible', autoAI: false },
    max:     { title: 'Розширений', sheets: 5, drive: 5, news: 10, market: 10, ocr: 'extended', autoAI: true },
});
export function resolvePolicy(data) {
    const mode = Object.hasOwn(modes, data?.mode) ? data.mode : 'economy';
    const paused = data?.pauseBackground === true;
    return { ...modes[paused ? 'economy' : mode], mode, paused, critical: data?.critical === true };
}
let active = resolvePolicy();
let owner = null;
let epoch = 0;
let refreshed = 0;
export const resourcePolicy = () => active;
export function acceptPolicy(data) {
    epoch++;
    refreshed = Date.now();
    active = resolvePolicy(data);
}
export function monitorPolicy(client, userId) {
    owner = userId;
    active = resolvePolicy();
    const version = ++epoch;
    refreshed = Date.now();
    if (!owner) return;
    void (async () => {
        try {
            const {data, error} = await client.rpc('journal_resource_mode');
            if (!error && data && version === epoch) acceptPolicy(data);
        } catch { /* An offline device still opens and saves the journal. */ }
    })();
}
export function refreshPolicyIfDue(client, userId) {
    if (userId && owner === userId && Date.now() - refreshed >= 15 * 60_000) monitorPolicy(client, userId);
}
