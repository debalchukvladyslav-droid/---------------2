import test from 'node:test';
import assert from 'node:assert/strict';
import {sheetConnection, currentSheetStatus} from '../lib/sheet_schedule.js';
const config = {user_id:'a',spreadsheet_id:'file',sheet_title:'desk',last_sync_at:'2026-12-24',last_sync_status:'error'};
const connection = {user_id:'a',resource_id:'file',scope:'desk',kind:'sheets',enabled:true,last_sync_at:'2026-12-25'};
test('never replay a managed source through the legacy cron, even if paused',()=>{
    assert.equal(sheetConnection(config,[connection]),connection);
    assert.equal(sheetConnection(config,[{...connection,enabled:false}]).enabled,false);
    for (const diff of [{user_id:'b'},{resource_id:'second'},{scope:'other'},{kind:'drive'}])
        assert.equal(sheetConnection(config,[{...connection,...diff}]),null);
});
test('status comes only from a newer sync of the exact same source',()=>{
    assert.equal(currentSheetStatus(config,[connection]).last_sync_status,'ok');
    assert.equal(currentSheetStatus(config,[{...connection,scope:'other'}]),config);
    assert.equal(currentSheetStatus(config,[{...connection,last_sync_at:'2026-12-21'}]),config);
});
