// A workbook can be shared by the whole team. Match the exact owner AND tab.
export function sheetConnection(config, connections) {
    if (!config?.user_id || !config.spreadsheet_id || !config.sheet_title) return null;
    return connections.find(row => row.kind === 'sheets'
        && row.user_id === config.user_id && row.resource_id === config.spreadsheet_id
        && row.scope === config.sheet_title) || null;
}

export function currentSheetStatus(config, connections) {
    const source = sheetConnection(config, connections);
    if (!source || !source.enabled || !source.last_sync_at ||
        (config.last_sync_at && Date.parse(config.last_sync_at) >= Date.parse(source.last_sync_at))) return config;
    return { ...config, last_sync_at: source.last_sync_at,
        last_sync_status: source.last_error ? 'error' : 'ok', last_sync_error: source.last_error || null };
}
