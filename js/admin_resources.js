import { state } from './state.js';
import { supabase } from './supabase.js';
import { acceptPolicy, modes, resolvePolicy } from './resource_policy.js';

const mb = bytes => (bytes / 1e6).toLocaleString('uk-UA', { maximumFractionDigits: 1 }) + ' МБ';
const when = value => value ? new Date(value).toLocaleString('uk-UA', {dateStyle:'short',timeStyle:'short'}) : 'немає даних';
let pending = false;

export async function renderResources(save = false) {
    const panel = document.getElementById('admin-resources');
    if (!panel) return;
    panel.hidden = state.myRole !== 'admin';
    if (panel.hidden || pending) return;
    pending = true;
    const select = panel.querySelector('select');
    const buttons = panel.querySelectorAll('button, select');
    const status = panel.querySelector('[role=status]');
    const owner = state.myUserId;
    buttons.forEach(el => el.disabled = true);
    status.textContent = save ? 'Зберігаємо режим…' : 'Перевіряємо ресурси…';
    try {
        const {data, error} = await supabase.rpc('journal_resource_report', {p_mode: save ? select.value : null});
        if (error || !data) throw error;
        if (state.myRole !== 'admin' || state.myUserId !== owner) return;
        acceptPolicy(data);
        const policy = resolvePolicy(data);
        select.value = data.requested;
        for (const key of ['database','storage']) {
            const meter = panel.querySelector('[data-resource='+key+']');
            meter.value = data[key];
            meter.previousElementSibling.textContent = mb(data[key]) + ' / ' + mb(meter.max);
        }
        const jobs = data.jobs || {};
        const growth = data.dailyGrowth;
        const estimate = growth > 0 && data.database < 425000000
            ? ' До паузи фонових завдань орієнтовно ' + Math.ceil((425000000-data.database)/growth) + ' дн.' : '';
        const lines = [
            'Ринковий кеш у базі — ' + mb(data.market) + '. Точок відновлення — ' + data.points + '.',
            growth == null ? 'Прогноз з’явиться після двох днів вимірювань.' : 'Зміна бази за добу в середньому — ' + mb(growth) + '.' + estimate,
            'У черзі — ' + (jobs.queued || 0) + ', у роботі — ' + (jobs.running || 0) + ', з помилками — ' + (jobs.error || 0) + '. Остання синхронізація — ' + when(data.latestSync) + '.',
            'Остання підтверджена автоматична копія — ' + when(data.verified) + '.',
        ];
        panel.querySelector('.resource-details').textContent = lines.join('\n');
        const info = policy.paused ? 'Нові фонові імпорти призупинено.' :
            'Діє режим «' + policy.title + '». Орієнтовний інтервал у хвилинах для Sheets — ' + policy.sheets + ', Drive — ' + policy.drive + ', новин — ' + policy.news + '.';
        status.textContent = (save ? 'Збережено. ' : '') + info + (policy.critical ? ' Терміново звільніть місце у базі.' : '');
        status.classList.toggle('resource-alert', policy.paused || data.storage >= 850000000);
    } catch {
        status.textContent = 'Не вдалося отримати підтвердження від сервера. Оновіть показники.';
    } finally {
        pending = false;
        buttons.forEach(el => el.disabled = false);
    }
}
