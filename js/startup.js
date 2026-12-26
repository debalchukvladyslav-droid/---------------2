// This guard must stay independent of the module graph: it is also needed when
// a dependency or the first auth fragment fails before main.js can initialize.
(function guardStartup() {
    const root = document.getElementById('auth-startup');
    const message = document.getElementById('auth-startup-message');
    const retry = document.getElementById('auth-startup-retry');
    if (!root || !message || !retry) return;

    let timeout;
    const showRetry = (text) => {
        if (!root.isConnected) return;
        clearTimeout(timeout);
        root.setAttribute('aria-busy', 'false');
        message.textContent = text;
        retry.hidden = false;
    };
    const onFailure = (event) => {
        if (event.type === 'error' && event.target !== window && event.target?.tagName !== 'SCRIPT') return;
        showRetry('Не вдалося завантажити інтерфейс. Перевірте з’єднання та спробуйте ще раз.');
    };
    window.addEventListener('error', onFailure, true);
    window.addEventListener('unhandledrejection', onFailure);
    retry.addEventListener('click', () => window.location.reload());
    timeout = setTimeout(() => showRetry('Завантаження триває довше, ніж очікувалося. Можна зачекати або повторити спробу.'), 20000);
})();
