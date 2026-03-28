const LANG_MAP = { en: 'en-IN', te: 'te-IN', hi: 'hi-IN' };

// Persist sound preference across sessions
window._soundEnabled = localStorage.getItem('soundEnabled') !== 'false';

function speak(text, lang) {
    if (!('speechSynthesis' in window)) return;
    if (!window._soundEnabled) return;
    if (!text || !text.trim()) return;
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text.trim());
    utterance.lang = LANG_MAP[lang || getLang()] || 'en-IN';
    utterance.rate = 0.9;
    speechSynthesis.speak(utterance);
}

function speakKey(key, vars = {}) {
    speak(t(key, vars));
}

// Read the meaningful label of any element
function speakEl(el) {
    if (!el) return;
    const text = el.getAttribute('aria-label') || el.title ||
                 el.querySelector('[data-i18n]')?.textContent?.trim() ||
                 el.textContent?.trim();
    if (text && text.length < 120) speak(text);
}
