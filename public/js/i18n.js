let translations = {};
let currentLang = localStorage.getItem('lang') || 'en';

async function loadLanguage(lang) {
    try {
        const res = await fetch(`/lang/${lang}.json`);
        if (!res.ok) throw new Error('not found');
        translations = await res.json();
    } catch (e) {
        console.warn('Language file not found:', lang);
        return;
    }
    currentLang = lang;
    localStorage.setItem('lang', lang);
    document.documentElement.lang = lang;
    document.querySelectorAll('#langSelect').forEach(sel => { sel.value = lang; });
    translatePage();
}

function t(key, vars = {}) {
    let text = translations[key] || key;
    for (const [k, v] of Object.entries(vars)) {
        text = text.replace(`{${k}}`, v);
    }
    return text;
}

function translatePage() {
    document.querySelectorAll('[data-i18n]').forEach(el => {
        const key = el.getAttribute('data-i18n');
        const val = t(key);
        if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
            el.placeholder = val;
        } else if (el.tagName === 'BUTTON' || el.tagName === 'LABEL' || el.tagName === 'SPAN' || el.tagName === 'P' || el.tagName === 'H1' || el.tagName === 'H2' || el.tagName === 'H3' || el.tagName === 'A') {
            el.textContent = val;
        } else {
            el.textContent = val;
        }
    });
}

function getLang() { return currentLang; }

loadLanguage(currentLang).then(() => {
    // Sync all language selects to the stored language
    document.querySelectorAll('#langSelect').forEach(sel => {
        sel.value = currentLang;
    });
});
