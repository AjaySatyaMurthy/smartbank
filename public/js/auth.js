document.addEventListener('DOMContentLoaded', () => {
    const langSelect = document.getElementById('langSelect');
    if (langSelect) langSelect.value = getLang();

    // Check URL params
    const params = new URLSearchParams(window.location.search);
    if (params.get('mode') === 'face') {
        switchLoginMode('face');
    }
    // Prefill phone from landing page
    if (params.get('phone')) {
        const phoneField = document.getElementById('otpPhone');
        if (phoneField) phoneField.value = params.get('phone');
    }

    // === OTP Stepper Login ===
    const getOtpBtn = document.getElementById('getOtpBtn');
    if (getOtpBtn) {
        getOtpBtn.addEventListener('click', async () => {
            const phone = document.getElementById('otpPhone').value;
            if (!phone || phone.length < 10) {
                showToast('Please enter a valid 10-digit phone number', 'error');
                return;
            }
            try {
                const data = await api('/api/auth/send-otp', { method: 'POST', body: { phone } });
                showToast(t('otp.sent'));
                speakKey('otp.sent');
                goToStep(2);
                // Show OTP in note for demo
                if (data.otp_demo) {
                    document.getElementById('otpNote').textContent = `Demo OTP: ${data.otp_demo}`;
                }
                document.querySelector('.otp-box')?.focus();
            } catch (err) {
                showToast(err.message, 'error');
            }
        });
    }

    // OTP box auto-advance
    document.querySelectorAll('.otp-box').forEach((box, i, boxes) => {
        box.addEventListener('input', (e) => {
            if (e.target.value && i < boxes.length - 1) boxes[i + 1].focus();
        });
        box.addEventListener('keydown', (e) => {
            if (e.key === 'Backspace' && !e.target.value && i > 0) boxes[i - 1].focus();
        });
    });

    const verifyOtpStepBtn = document.getElementById('verifyOtpStepBtn');
    if (verifyOtpStepBtn) {
        verifyOtpStepBtn.addEventListener('click', async () => {
            const phone = document.getElementById('otpPhone').value;
            const otp = Array.from(document.querySelectorAll('.otp-box')).map(b => b.value).join('');
            if (otp.length !== 6) {
                showToast('Please enter the complete 6-digit OTP', 'error');
                return;
            }
            try {
                await api('/api/auth/verify-otp', { method: 'POST', body: { phone, otp } });
                // Login after OTP verification
                await api('/api/auth/otp-login', { method: 'POST', body: { phone } });
                goToStep(3);
                showToast(t('otp.verified'));
                speakKey('otp.verified');
                setTimeout(() => window.location.href = '/dashboard.html', 1500);
            } catch (err) {
                showToast(t('otp.invalid'), 'error');
                speakKey('otp.invalid');
            }
        });
    }

    const changeNumberBtn = document.getElementById('changeNumberBtn');
    if (changeNumberBtn) {
        changeNumberBtn.addEventListener('click', () => {
            goToStep(1);
            document.querySelectorAll('.otp-box').forEach(b => b.value = '');
            document.getElementById('otpNote').textContent = '';
        });
    }

    // === Password Login ===
    const loginForm = document.getElementById('loginForm');
    if (loginForm) {
        loginForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            try {
                await api('/api/auth/login', {
                    method: 'POST',
                    body: {
                        phone: document.getElementById('phone').value,
                        password: document.getElementById('password').value
                    }
                });
                showToast(t('login.success'));
                speakKey('login.success');
                setTimeout(() => window.location.href = '/dashboard.html', 500);
            } catch (err) {
                showToast(err.message, 'error');
                speakKey('login.error');
            }
        });
    }

    // === Face Login ===
    const startFaceBtn = document.getElementById('startFaceBtn');
    if (startFaceBtn) {
        startFaceBtn.addEventListener('click', async () => {
            const video = document.getElementById('faceVideo');
            const status = document.getElementById('faceStatus');
            try {
                const stream = await navigator.mediaDevices.getUserMedia({ video: true });
                video.srcObject = stream;
                status.textContent = 'Scanning face...';
                document.getElementById('faceCircle').classList.add('scanning');
                // Simulate face recognition (demo)
                setTimeout(() => {
                    stream.getTracks().forEach(track => track.stop());
                    document.getElementById('faceCircle').classList.remove('scanning');
                    status.textContent = 'Face login is a demo feature. Please use OTP or password login.';
                    showToast('Face recognition is a demo feature', 'info');
                }, 3000);
            } catch (err) {
                status.textContent = 'Camera access denied. Please allow camera access.';
                showToast('Camera access required for face login', 'error');
            }
        });
    }

    // === Register Form ===
    const registerForm = document.getElementById('registerForm');
    if (registerForm) {
        registerForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const password = document.getElementById('password').value;
            const confirm = document.getElementById('confirm_password').value;
            if (password !== confirm) {
                showToast(t('register.password_mismatch'), 'error');
                speakKey('register.password_mismatch');
                return;
            }
            try {
                const data = await api('/api/auth/register', {
                    method: 'POST',
                    body: {
                        full_name: document.getElementById('full_name').value,
                        phone: document.getElementById('phone').value,
                        email: document.getElementById('email').value,
                        password,
                        address: document.getElementById('address').value,
                        preferred_lang: getLang()
                    }
                });
                const msg = t('register.success', { account_number: data.account_number });
                showToast(msg);
                speak(msg);
                setTimeout(() => window.location.href = '/dashboard.html', 2000);
            } catch (err) {
                showToast(err.message, 'error');
            }
        });
    }
});

function switchLoginMode(mode) {
    document.querySelectorAll('.login-tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.login-mode').forEach(m => m.classList.remove('active'));

    if (mode === 'otp') {
        document.getElementById('tabOtp').classList.add('active');
        document.getElementById('otpLogin').classList.add('active');
    } else if (mode === 'password') {
        document.getElementById('tabPassword').classList.add('active');
        document.getElementById('passwordLogin').classList.add('active');
    } else if (mode === 'face') {
        document.getElementById('tabFace').classList.add('active');
        document.getElementById('faceLogin').classList.add('active');
    }
}

function goToStep(n) {
    document.querySelectorAll('.step').forEach((s, i) => {
        s.classList.toggle('active', i < n);
        s.classList.toggle('done', i < n - 1);
    });
    document.querySelectorAll('.step-content').forEach((c, i) => {
        c.classList.toggle('active', i === n - 1);
    });
}
