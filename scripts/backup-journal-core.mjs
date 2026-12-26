// Read-only journal export. Keeps original PostgreSQL text, including numeric precision.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { archiveHash, sealArchive, openArchive } from '../lib/recovery_archive.js';

const run = promisify(execFile);
const root = resolve(process.env.BACKUP_WORKDIR || '.recovery');
const folder = join(root, 'free-tier-archive');
await mkdir(folder, { recursive: true });
const cli = resolve('node_modules/supabase/dist/supabase.js');
if ((await readFile('supabase/.temp/project-ref','utf8')).trim() !== 'gijarvlerztfggxhuvow') throw new Error('Unexpected linked Supabase project');
let queryId = 0;
async function query(sql) {
    const file = join(folder, `query-${process.pid}-${queryId++}.sql`);
    await writeFile(file, sql);
    try {
        const command = process.env.SUPABASE_CLI_BIN || process.execPath;
        const prefix = process.env.SUPABASE_CLI_BIN ? [] : [cli];
        const result = await run(command, [...prefix, 'db', 'query', '--linked', '--output', 'json', '--file', file], { maxBuffer: 128 * 1024 * 1024 })
            .catch(error=>{throw new Error(`Maintenance SQL failed (${error.code || 'database unavailable'}); query output was withheld`);});
        const response = JSON.parse(result.stdout);
        return response.rows || [];
    } finally { await rm(file, { force: true }); }
}
const rclone = process.env.RCLONE_BIN || (process.platform === 'win32'
    ? resolve('.tools/rclone/expanded-v1.75.1/rclone-v1.75.1-windows-amd64/rclone.exe') : 'rclone');
const rcloneArgs = process.env.RCLONE_CONFIG ? ['--config', process.env.RCLONE_CONFIG] : [];
const remote = process.env.RECOVERY_ARCHIVE_REMOTE || 'gdrive:TraderJournalBackups/free-tier-archive';
const password = process.env.RESTIC_PASSWORD || await readFile(join(root, 'restic-recovery-key.txt'), 'utf8').then(value => value.trim()).catch(() => '');

if(password.length<16) throw Error('Missing backup key');
const tables = ['profiles','teams','journal_days','journal_months','trades','user_settings','screenshots','stop_reviews','stop_mistakes','stop_review_mistakes','daily_reviews','trade_criteria_snapshots','integration_connections','google_sheet_sync_configs','source_sync_jobs','bots','shs_desk_archives','data_recovery.owner_state'];
const stamp = new Date().toISOString().replace(/[:.]/g,'-');
async function save(name,statement) {
    // Return zero bytes of the snapshot if the logical source is over budget.
    // Check and read in a single statement for a consistent snapshot.
    if (name === 'journal') statement = "select payload from ("+statement+") j where octet_length(payload)<=60000000";
    const [row] = await query("with data as materialized ("+statement+") select payload,encode(sha256(convert_to(payload,'UTF8')),'hex') checksum from data");
    if(!row) throw Error('Snapshot exceeds the weekly core budget or a page changed');
    if(archiveHash(Buffer.from(row.payload))!==row.checksum) throw Error('Snapshot verification failed');
    const bytes=sealArchive({stamp,name,...row},password);
    const filename=stamp+'-'+name+'.tjarch';
    const file=join(folder,filename);
    await writeFile(file,bytes,{flag:'wx',mode:0o600});
    const verify = encrypted => {
        if(archiveHash(encrypted)!==archiveHash(bytes)) throw Error('Backup checksum mismatch');
        const restored=openArchive(encrypted,password);
        if(restored.payload!==row.payload) throw Error('Archive content mismatch');
        return Object.values(JSON.parse(restored.payload)).reduce((n,rows)=>n+rows.length,0);
    };
    console.log(name,verify(await readFile(file)),'rows',bytes.length,'bytes verified locally');
    if(process.argv.includes('--offsite')){
        const dest=remote+'/'+filename;
        await run(rclone,[...rcloneArgs,'copyto','--immutable',file,dest]);
        const copy=await run(rclone,[...rcloneArgs,'cat',dest],{encoding:'buffer',maxBuffer:128*1024*1024});
        console.log(name,verify(copy.stdout),'rows verified on Drive');
    }
}
const tableQuery = names => "select json_build_object("+names.map(t=>"'"+t+"',coalesce((select json_agg(t) from "+(t.includes('.')?t:'public.'+t)+" t),'[]'::json)").join(',')+")::text payload";
if(!process.argv.includes('--conflicts-only')) await save('journal',tableQuery(tables));
if(process.argv.includes('--core-only')) process.exit(0);
// Stable ID pages keep large reconciliation payloads under the CLI response limit.
const ids = (await query("select id::text from data_recovery.data_conflicts order by id")).map(row => row.id);
if(ids.some(id => !/^[0-9a-f-]+$/i.test(id))) throw Error('Invalid conflict key');
const start = Number(process.argv.find(arg=>arg.startsWith('--start='))?.split('=')[1] || 0);
if (!Number.isSafeInteger(start) || start < 0 || start > ids.length) throw Error('Invalid starting offset');
for(let i=start;i<ids.length;i+=5) {
    const page=ids.slice(i,i+5);
    await save('conflicts-'+i,"select json_build_object('data_recovery.data_conflicts',json_agg(t))::text payload from data_recovery.data_conflicts t where id::text in ('"+page.join("','")+"') having count(*)="+page.length);
}
