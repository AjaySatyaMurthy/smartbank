async function api(url, options = {}) {
    const res = await fetch(url, {
        headers: { 'Content-Type': 'application/json' },
        ...options,
        body: options.body ? JSON.stringify(options.body) : undefined
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
}

function showToast(message, type = 'success') {
    const existing = document.querySelector('.toast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    document.body.appendChild(toast);
    requestAnimationFrame(() => {
        requestAnimationFrame(() => toast.classList.add('show'));
    });
    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 300);
    }, 3000);

    if (typeof speak === 'function') speak(message);
}

function formatCurrency(amount) {
    return '\u20b9' + Number(amount).toLocaleString('en-IN', { minimumFractionDigits: 2 });
}

function formatDate(dateStr) {
    return new Date(dateStr).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// ── Theme Toggle ──
(function() {
    const stored = localStorage.getItem('theme') || 'dark';
    document.documentElement.setAttribute('data-theme', stored);

    function injectToggle() {
        const btn = document.createElement('button');
        btn.className = 'theme-toggle';
        btn.title = 'Toggle theme';
        btn.setAttribute('aria-label', 'Toggle light/dark mode');
        btn.innerHTML = `
            <svg class="icon-moon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z"/></svg>
            <svg class="icon-sun" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>
        `;
        btn.addEventListener('click', () => {
            const current = document.documentElement.getAttribute('data-theme');
            const next = current === 'dark' ? 'light' : 'dark';
            document.documentElement.setAttribute('data-theme', next);
            localStorage.setItem('theme', next);
        });

        // Insert into nav-right (landing), lang-switcher area (auth), or sidebar-footer (dashboard)
        const navRight = document.querySelector('.nav-right');
        const langSwitcher = document.querySelector('.lang-switcher');
        const sidebarFooter = document.querySelector('.sidebar-footer');

        if (navRight) {
            const sel = navRight.querySelector('select');
            sel.after(btn);
        } else if (langSwitcher) {
            langSwitcher.appendChild(btn);
        } else if (sidebarFooter) {
            sidebarFooter.appendChild(btn);
            // Also inject sound button into sidebar footer on dashboard
            injectSoundBtn(sidebarFooter);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', injectToggle);
    } else {
        injectToggle();
    }
})();

// ── Sound Button (sidebar footer on dashboard) ──
function injectSoundBtn(container) {
    if (document.getElementById('soundBtn')) return; // already exists
    const btn = document.createElement('button');
    btn.id = 'soundBtn';
    btn.className = 'theme-toggle';
    btn.title = 'Toggle Voice';
    btn.setAttribute('aria-label', 'Toggle voice narration');
    btn.innerHTML = `
        <span id="soundIcon">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M19.07 4.93a10 10 0 010 14.14M15.54 8.46a5 5 0 010 7.07"/></svg>
        </span>
    `;
    btn.onclick = function() {
        if (typeof toggleSoundBtn === 'function') toggleSoundBtn();
    };
    container.appendChild(btn);
    // Sync icon with saved preference
    if (typeof window._soundEnabled !== 'undefined' && !window._soundEnabled) {
        document.getElementById('soundIcon').innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';
    }
}

// ── Scroll Reveal Animations ──
(function() {
    const revealSelectors = '.feature-card, .stat-card, .cta-card, .overview-card, .balance-card, .form-card, .service-card, .glass-card, .table-container';

    const revealObserver = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                entry.target.classList.add('revealed');
                revealObserver.unobserve(entry.target);
            }
        });
    }, { threshold: 0.08, rootMargin: '0px 0px -40px 0px' });

    function initReveals() {
        document.querySelectorAll(revealSelectors).forEach((el, i) => {
            el.classList.add('reveal-on-scroll');
            el.style.transitionDelay = `${Math.min(i % 6, 5) * 0.07}s`;
            revealObserver.observe(el);
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initReveals);
    } else {
        initReveals();
    }
})();

// ── Ripple Effect on Buttons + Voice ──
document.addEventListener('click', function(e) {
    const btn = e.target.closest('.btn, .btn-primary, .btn-hero-primary, .btn-nav-primary, .quick-action-btn, .chip, .service-card');
    if (!btn) return;

    // Ripple
    const ripple = document.createElement('span');
    ripple.className = 'ripple-effect';
    const rect = btn.getBoundingClientRect();
    ripple.style.left = (e.clientX - rect.left) + 'px';
    ripple.style.top = (e.clientY - rect.top) + 'px';
    btn.style.position = btn.style.position || 'relative';
    btn.style.overflow = 'hidden';
    btn.appendChild(ripple);
    ripple.addEventListener('animationend', () => ripple.remove());

    // Voice — skip if it's a submit button (the form handler will speak the result)
    if (typeof speak === 'function' && btn.type !== 'submit') {
        const label = btn.getAttribute('aria-label') || btn.title ||
                      btn.querySelector('span:not(.ripple-effect)')?.textContent?.trim() ||
                      btn.textContent?.replace(/\s+/g, ' ').trim();
        if (label && label.length > 0 && label.length < 100) speak(label);
    }
});

// ── Tilt Effect on Cards (desktop only) ──
if (window.matchMedia('(hover: hover)').matches) {
    document.addEventListener('mousemove', function(e) {
        const card = e.target.closest('.feature-card, .overview-card, .stat-card');
        if (!card) return;
        const rect = card.getBoundingClientRect();
        const x = (e.clientX - rect.left) / rect.width - 0.5;
        const y = (e.clientY - rect.top) / rect.height - 0.5;
        card.style.transform = `perspective(600px) rotateY(${x * 6}deg) rotateX(${-y * 6}deg) translateY(-2px)`;
    });
    document.addEventListener('mouseleave', function(e) {
        const card = e.target.closest('.feature-card, .overview-card, .stat-card');
        if (card) card.style.transform = '';
    }, true);
}

// ── Smooth Page Load ──
document.documentElement.classList.add('app-loading');
window.addEventListener('load', () => {
    requestAnimationFrame(() => document.documentElement.classList.remove('app-loading'));
});
