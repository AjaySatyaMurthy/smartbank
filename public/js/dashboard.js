let userData = null;
let accountId = null;
let allTransactions = [];
let goldRates = {};
let accountMasked = true;
let inactivityTimer = null;
let pendingTransfer = null;
const LOAN_RATES = { agriculture: 4.0, personal: 10.5, gold: 7.0, home: 8.5 };
const HISTORY_PAGE_SIZE = 20;
let historyPage = 1;
const INACTIVITY_TIMEOUT = 10 * 60 * 1000;

document.addEventListener('DOMContentLoaded', () => {
    const langSelect = document.getElementById('langSelect');
    if (langSelect) langSelect.value = getLang();
    loadDashboard();
    setupNavigation();
    setupForms();
    loadGoldRates();
    setupInactivityTimer();
    setupTransferModeSelector();
    setupTransferOtpBoxes();
    setupVoiceInteractions();
});

function setupVoiceInteractions() {
    // Speak input label on focus
    document.addEventListener('focusin', function(e) {
        const el = e.target;
        if (!['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName)) return;
        const label = el.closest('.form-group')?.querySelector('label')?.textContent?.trim()
                   || el.getAttribute('placeholder') || el.getAttribute('aria-label') || el.name;
        if (label) speak(label);
    });

    // Speak select value on change
    document.addEventListener('change', function(e) {
        if (e.target.tagName !== 'SELECT') return;
        if (e.target.id === 'langSelect') return; // language select handled separately
        const selected = e.target.options[e.target.selectedIndex]?.text;
        if (selected) speak(selected);
    });

    // Speak nav link on click
    document.addEventListener('click', function(e) {
        const link = e.target.closest('.nav-link');
        if (!link) return;
        const text = link.querySelector('span')?.textContent?.trim() || link.textContent?.trim();
        if (text) speak(text);
    });
}

async function loadDashboard() {
    try {
        showLoading();
        const data = await api('/api/auth/me');
        userData = data.user;
        accountId = data.accounts[0]?.id;
        document.getElementById('welcomeMsg').textContent = t('common.welcome', { name: userData.full_name });
        document.getElementById('accountNum').textContent = t('common.account_number', { number: userData.account_number });
        if (userData.profile_photo) {
            document.getElementById('profileAvatar').innerHTML = `<img src="${userData.profile_photo}" alt="Profile" style="width:100%;height:100%;object-fit:cover;border-radius:50%">`;
        }
        const activeSection = document.querySelector('.nav-link.active')?.dataset.section || 'overview';
        loadSection(activeSection);
    } catch (err) {
        window.location.href = '/login.html';
    } finally {
        hideLoading();
    }
}

function setupNavigation() {
    document.querySelectorAll('.nav-link[data-section]').forEach(link => {
        link.addEventListener('click', (e) => {
            e.preventDefault();
            document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'));
            link.classList.add('active');
            const section = link.dataset.section;
            document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
            document.getElementById(`sec-${section}`).classList.add('active');
            loadSection(section);
            closeSidebar();
        });
    });
    document.getElementById('logoutBtn').addEventListener('click', (e) => {
        e.preventDefault();
        document.getElementById('logoutModal').style.display = 'flex';
    });
    document.getElementById('menuToggle').addEventListener('click', () => {
        document.getElementById('sidebar').classList.toggle('open');
        document.getElementById('sidebarOverlay').classList.toggle('active');
    });
}

async function confirmLogout() {
    await api('/api/auth/logout', { method: 'POST' });
    speakKey('common.logout_success');
    window.location.href = '/';
}
function closeLogoutModal() { document.getElementById('logoutModal').style.display = 'none'; }

function loadSection(section) {
    const map = { overview: loadOverview, balance: loadBalance, deposit: loadFDList, history: loadHistory, gold: loadGoldDeposits, loans: loadLoans, services: loadServiceRequests, profile: loadProfile, transfer: loadBeneficiaries };
    const names = { overview: 'Overview', balance: 'Balance Enquiry', deposit: 'Deposits', history: 'Transaction History', gold: 'Gold Deposit', loans: 'Loan Management', services: 'Bank Services', profile: 'Profile', transfer: 'Fund Transfer' };
    if (map[section]) map[section]();
    if (typeof speak === 'function' && names[section]) speak(names[section]);
}

// ═══════════ LOADING SPINNER ═══════════
function showLoading() { document.getElementById('loadingSpinner').style.display = 'flex'; }
function hideLoading() { document.getElementById('loadingSpinner').style.display = 'none'; }

// ═══════════ INACTIVITY AUTO-LOGOUT ═══════════
function setupInactivityTimer() {
    const events = ['mousedown', 'mousemove', 'keydown', 'scroll', 'touchstart'];
    const resetTimer = () => {
        clearTimeout(inactivityTimer);
        inactivityTimer = setTimeout(async () => {
            showToast('Session expired due to inactivity', 'info');
            await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
            setTimeout(() => { window.location.href = '/'; }, 1500);
        }, INACTIVITY_TIMEOUT);
    };
    events.forEach(ev => document.addEventListener(ev, resetTimer));
    resetTimer();
}

// ═══════════ OVERVIEW ═══════════
async function loadOverview() {
    showLoading();
    try {
        const [balData, txData, loanData, goldData, fdData] = await Promise.all([
            api('/api/balance'),
            api('/api/transactions'),
            api('/api/loans'),
            api('/api/gold/deposits'),
            api('/api/deposits')
        ]);

        const totalBalance = (balData.accounts || []).reduce((s, a) => s + a.balance, 0);
        document.getElementById('ovBalance').textContent = formatCurrency(totalBalance);

        const now = new Date();
        const txs = txData.transactions || [];
        const thisMonth = txs.filter(tx => {
            const d = new Date(tx.created_at);
            return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
        });
        const income = thisMonth.filter(tx => tx.type === 'deposit' || tx.type === 'transfer_in').reduce((s, tx) => s + tx.amount, 0);
        const expense = thisMonth.filter(tx => tx.type !== 'deposit' && tx.type !== 'transfer_in').reduce((s, tx) => s + tx.amount, 0);
        document.getElementById('ovIncome').textContent = formatCurrency(income);
        document.getElementById('ovExpense').textContent = formatCurrency(expense);

        const activeLoans = (loanData.loans || []).filter(l => l.status === 'approved' || l.status === 'active');
        document.getElementById('ovLoans').textContent = activeLoans.length;

        if (userData?.last_login_at) {
            document.getElementById('lastLoginInfo').textContent = 'Last login: ' + new Date(userData.last_login_at).toLocaleString();
        } else {
            document.getElementById('lastLoginInfo').textContent = 'Welcome! This is your first session.';
        }

        try { renderBarChart(txs); } catch(e) { console.error('barChart', e); }
        try { renderRecentTx(txs.slice(0, 5)); } catch(e) { console.error('recentTx', e); }
        try { renderHealthScore(totalBalance, txs, activeLoans, userData); } catch(e) { console.error('health', e); }
        try { renderDepositSummary(fdData, txs); } catch(e) { console.error('deposits', e); document.getElementById('ovDepositSummary').innerHTML = '<div class="ov-empty">Could not load deposit data</div>'; }
        try { renderLoanSummary(activeLoans); } catch(e) { console.error('loans', e); document.getElementById('ovLoanSummary').innerHTML = '<div class="ov-empty">Could not load loan data</div>'; }
        try { renderGoldSummary(goldData); } catch(e) { console.error('gold', e); document.getElementById('ovGoldSummary').innerHTML = '<div class="ov-empty">Could not load gold data</div>'; }

    } catch (err) {
        console.error('loadOverview failed:', err);
        showToast('Failed to load overview: ' + err.message, 'error');
    } finally {
        hideLoading();
    }
}

function renderHealthScore(balance, txs, loans, user) {
    let score = 0;
    const factors = [];

    const hasBalance = balance > 0;
    score += hasBalance ? 25 : 0;
    factors.push({ label: 'Positive Balance', ok: hasBalance });

    const kycOk = user?.kyc_status === 'verified';
    score += kycOk ? 25 : 0;
    factors.push({ label: 'KYC Verified', ok: kycOk });

    const hasActivity = txs.length > 0;
    score += hasActivity ? 25 : 0;
    factors.push({ label: 'Account Activity', ok: hasActivity });

    const noOverdueLoans = loans.length === 0;
    score += noOverdueLoans ? 25 : 10;
    factors.push({ label: 'No Overdue Loans', ok: noOverdueLoans });

    document.getElementById('healthPct').textContent = score + '%';
    const arc = document.getElementById('healthArc');
    setTimeout(() => { arc.style.strokeDashoffset = 201 - (201 * score / 100); }, 100);

    document.getElementById('healthFactors').innerHTML = factors.map(f => `
        <div class="health-factor">
            <span class="health-factor-dot" style="background:${f.ok ? 'var(--success)' : 'var(--danger)'}"></span>
            <span style="color:${f.ok ? 'var(--text-secondary)' : 'var(--text-muted)'}">${f.label}</span>
        </div>
    `).join('');
}

function renderDepositSummary(fdData, txs) {
    const el = document.getElementById('ovDepositSummary');
    const all = (fdData.deposits || []).filter(d => d.status === 'active');
    const fds = all.filter(d => d.deposit_type === 'FD');
    const rds = all.filter(d => d.deposit_type === 'RD');
    const totalFD = fds.reduce((s, d) => s + (d.amount || 0), 0);
    const totalRD = rds.reduce((s, d) => s + (d.monthly_amount || 0), 0);

    const cashDeposits = (txs || []).filter(tx => tx.type === 'deposit' || tx.type === 'transfer_in');
    const totalCash = cashDeposits.reduce((s, tx) => s + tx.amount, 0);

    el.innerHTML = `
        <div class="ov-summary-item"><span class="ov-summary-label">Cash Deposited</span><span class="ov-summary-value amount-credit">${formatCurrency(totalCash)}</span></div>
        <div class="ov-summary-item"><span class="ov-summary-label">Total Transactions</span><span class="ov-summary-value">${cashDeposits.length}</span></div>
        <div class="ov-summary-item"><span class="ov-summary-label">Fixed Deposits</span><span class="ov-summary-value">${fds.length ? fds.length + ' active — ' + formatCurrency(totalFD) : 'None'}</span></div>
        <div class="ov-summary-item"><span class="ov-summary-label">Recurring Deposits</span><span class="ov-summary-value">${rds.length ? rds.length + ' active — ' + formatCurrency(totalRD) + '/mo' : 'None'}</span></div>
    `;
}

function renderLoanSummary(loans) {
    const el = document.getElementById('ovLoanSummary');
    if (!loans.length) {
        el.innerHTML = '<div class="ov-empty">No active loans</div>'; return;
    }
    const totalPrincipal = loans.reduce((s, l) => s + (l.principal || 0), 0);
    const totalEmi = loans.reduce((s, l) => s + (l.emi || 0), 0);
    el.innerHTML = `
        <div class="ov-summary-item"><span class="ov-summary-label">Active Loans</span><span class="ov-summary-value">${loans.length}</span></div>
        <div class="ov-summary-item"><span class="ov-summary-label">Total Principal</span><span class="ov-summary-value amount-debit">${formatCurrency(totalPrincipal)}</span></div>
        <div class="ov-summary-item"><span class="ov-summary-label">Monthly EMI</span><span class="ov-summary-value amount-debit">${formatCurrency(totalEmi)}</span></div>
        ${loans.slice(0, 1).map(l => `<div class="ov-summary-item"><span class="ov-summary-label">${l.loan_type}</span><span class="ov-summary-value">${l.interest_rate}% p.a.</span></div>`).join('')}
    `;
}

function renderGoldSummary(goldData) {
    const el = document.getElementById('ovGoldSummary');
    const deposits = (goldData.deposits || []).filter(d => !d.withdrawn_at);
    if (!deposits.length) {
        el.innerHTML = '<div class="ov-empty">No gold deposited</div>'; return;
    }
    const totalGrams = deposits.reduce((s, d) => s + d.weight_grams, 0);
    const totalValue = deposits.reduce((s, d) => s + (d.current_value || d.appraised_value), 0);
    const totalDeposited = deposits.reduce((s, d) => s + d.appraised_value, 0);
    const gain = totalValue - totalDeposited;
    el.innerHTML = `
        <div class="ov-summary-item"><span class="ov-summary-label">Holdings</span><span class="ov-summary-value">${deposits.length} deposit(s)</span></div>
        <div class="ov-summary-item"><span class="ov-summary-label">Total Weight</span><span class="ov-summary-value">${totalGrams.toFixed(2)}g</span></div>
        <div class="ov-summary-item"><span class="ov-summary-label">Current Value</span><span class="ov-summary-value amount-credit">${formatCurrency(totalValue)}</span></div>
        <div class="ov-summary-item"><span class="ov-summary-label">Gain / Loss</span><span class="ov-summary-value ${gain >= 0 ? 'amount-credit' : 'amount-debit'}">${gain >= 0 ? '+' : ''}${formatCurrency(gain)}</span></div>
    `;
}

function renderBarChart(transactions) {
    const chart = document.getElementById('barChart');
    const labels = document.getElementById('chartLabels');
    const months = [];
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        months.push({ month: d.getMonth(), year: d.getFullYear(), label: d.toLocaleString('default', { month: 'short' }) });
    }
    const monthData = months.map(m => {
        const mtx = transactions.filter(tx => { const d = new Date(tx.created_at); return d.getMonth() === m.month && d.getFullYear() === m.year; });
        return { ...m, credits: mtx.filter(tx => tx.type === 'deposit' || tx.type === 'transfer_in').reduce((s, tx) => s + tx.amount, 0), debits: mtx.filter(tx => tx.type !== 'deposit' && tx.type !== 'transfer_in').reduce((s, tx) => s + tx.amount, 0) };
    });
    const maxVal = Math.max(...monthData.map(m => Math.max(m.credits, m.debits)), 1);
    chart.innerHTML = monthData.map(m => {
        const creditH = (m.credits / maxVal) * 150;
        const debitH = (m.debits / maxVal) * 150;
        return `<div class="bar-group">
            <div class="bar bar-credit" style="height:${creditH}px" data-tooltip="Credit: ${formatCurrency(m.credits)}"></div>
            <div class="bar bar-debit" style="height:${debitH}px" data-tooltip="Debit: ${formatCurrency(m.debits)}"></div>
        </div>`;
    }).join('');
    labels.innerHTML = monthData.map(m => `<span>${m.label}</span>`).join('');
}

function renderRecentTx(transactions) {
    const c = document.getElementById('recentTxList');
    if (!transactions.length) { c.innerHTML = `<p class="empty">${t('history.no_transactions')}</p>`; return; }
    c.innerHTML = transactions.map(tx => {
        const cr = tx.type === 'deposit' || tx.type === 'transfer_in';
        const icon = getTypeIcon(tx.type);
        return `<div class="tx-item ${cr ? 'tx-credit' : 'tx-debit'}" onclick="showTxDetail(${JSON.stringify(tx).replace(/"/g, '&quot;')})"><div class="tx-icon">${icon}</div><div class="tx-info"><span class="tx-desc">${tx.description || tx.type.replace('_', ' ')}</span><span class="tx-date">${formatDate(tx.created_at)}</span></div><span class="tx-amount ${cr ? 'amount-credit' : 'amount-debit'}">${cr ? '+' : '-'}${formatCurrency(tx.amount)}</span></div>`;
    }).join('');
}

function getTypeIcon(type) {
    const icons = { deposit: '&#128181;', transfer_out: '&#8593;', transfer_in: '&#8595;', fd_deposit: '&#127974;', loan_payment: '&#128179;' };
    return icons[type] || (type.includes('in') || type === 'deposit' ? '&#8595;' : '&#8593;');
}

// ═══════════ BALANCE ═══════════
async function loadBalance() {
    showLoading();
    try {
        const [balData, miniData] = await Promise.all([api('/api/balance'), api('/api/mini-statement')]);
        document.getElementById('balanceTimestamp').textContent = 'Last updated: ' + new Date().toLocaleTimeString();
        document.getElementById('balanceCards').innerHTML = balData.accounts.map(acc => {
            const ledgerBal = acc.balance;
            return `<div class="balance-card">
                <div class="balance-type">${acc.account_type.toUpperCase()}</div>
                <div class="balance-amount">${formatCurrency(acc.balance)}</div>
                <div class="balance-detail-row"><span class="balance-detail-label">Available Balance</span><span class="amount-credit">${formatCurrency(acc.balance)}</span></div>
                <div class="balance-detail-row"><span class="balance-detail-label">Ledger Balance</span><span>${formatCurrency(ledgerBal)}</span></div>
                <div class="balance-status"><span class="status-badge status-${acc.status}">${acc.status}</span></div>
            </div>`;
        }).join('');
        updateMaskedAccount();
        const c = document.getElementById('miniStatement');
        if (!miniData.transactions.length) { c.innerHTML = '<p class="empty">No recent transactions</p>'; }
        else {
            c.innerHTML = `<table><thead><tr><th>Date</th><th>Type</th><th>Amount</th><th>Balance</th></tr></thead><tbody>${miniData.transactions.map(tx => { const cr = tx.type === 'deposit' || tx.type === 'transfer_in'; return `<tr class="${cr ? 'row-credit' : 'row-debit'}"><td>${formatDate(tx.created_at)}</td><td><span class="tx-type-badge ${cr ? 'badge-credit' : 'badge-debit'}">${tx.type.replace(/_/g, ' ')}</span></td><td class="${cr ? 'amount-credit' : 'amount-debit'}">${cr ? '+' : '-'}${formatCurrency(tx.amount)}</td><td>${formatCurrency(tx.balance_after)}</td></tr>`; }).join('')}</tbody></table>`;
        }
    } catch(err) { console.error(err); }
    finally { hideLoading(); }
}

function updateMaskedAccount() {
    if (!userData) return;
    const acc = userData.account_number;
    const el = document.getElementById('maskedAccount');
    const btn = document.getElementById('toggleMaskBtn');
    if (accountMasked) {
        el.textContent = '**** **** ' + acc.slice(-4);
        btn.textContent = 'Show';
    } else {
        el.textContent = acc.replace(/(.{4})/g, '$1 ').trim();
        btn.textContent = 'Hide';
    }
}
function toggleAccountMask() { accountMasked = !accountMasked; updateMaskedAccount(); }
function copyAccountNumber() {
    if (!userData) return;
    navigator.clipboard.writeText(userData.account_number).then(() => showToast('Account number copied!')).catch(() => {
        const ta = document.createElement('textarea'); ta.value = userData.account_number; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta); showToast('Account number copied!');
    });
}
function shareAccountDetails() {
    if (!userData) return;
    const text = `Account: ${userData.account_number}\nName: ${userData.full_name}\nBank: SmartBank Rural`;
    if (navigator.share) {
        navigator.share({ title: 'My Bank Details', text }).catch(() => {});
    } else {
        navigator.clipboard.writeText(text).then(() => showToast('Details copied to clipboard!')).catch(() => {});
    }
}

// ═══════════ DEPOSITS (FD/RD) ═══════════
function switchDepositTab(tab) {
    document.querySelectorAll('.sub-tab').forEach((t, i) => t.classList.toggle('active', ['cash', 'fd', 'rd'][i] === tab));
    document.querySelectorAll('.deposit-tab').forEach(t => t.classList.remove('active'));
    document.getElementById(`depositTab-${tab}`).classList.add('active');
}

async function calcFD() {
    const amount = parseFloat(document.getElementById('fdAmount').value);
    const tenure = parseInt(document.getElementById('fdTenure').value);
    if (!amount || amount < 1000) { showToast('Min ₹1,000', 'error'); return; }
    try {
        const data = await api('/api/deposits/fd/calculate', { method: 'POST', body: { amount, tenure_months: tenure } });
        document.getElementById('fdRate').textContent = data.interest_rate + '% p.a.';
        document.getElementById('fdMaturity').textContent = formatCurrency(data.maturity_value);
        document.getElementById('fdInterest').textContent = '+' + formatCurrency(data.interest_earned);
        document.getElementById('fdPreview').style.display = 'flex';
    } catch (err) { showToast(err.message, 'error'); }
}

async function loadFDList() {
    try {
        const data = await api('/api/deposits');
        const c = document.getElementById('fdList');
        if (!data.deposits.length) { c.innerHTML = '<p class="empty">No FD/RD found</p>'; return; }
        c.innerHTML = `<table><thead><tr><th>Type</th><th>Amount</th><th>Rate</th><th>Tenure</th><th>Maturity</th><th>Nominee</th><th>Status</th><th>Date</th><th>Actions</th></tr></thead><tbody>${data.deposits.map(d => {
            const isActive = d.status === 'active';
            const autoDebitBadge = d.auto_debit ? '<span class="status-badge status-active" style="font-size:.65rem;margin-left:.25rem">Auto-debit</span>' : '';
            return `<tr>
                <td><span class="tx-type-badge badge-credit">${d.deposit_type}</span>${autoDebitBadge}</td>
                <td>${formatCurrency(d.amount)}</td>
                <td>${d.interest_rate}%</td>
                <td>${d.tenure_months}m</td>
                <td class="amount-credit">${formatCurrency(d.maturity_value)}</td>
                <td>${d.nominee_name || '-'}</td>
                <td><span class="status-badge status-${d.status === 'closed' ? 'closed' : d.status}">${d.status}</span></td>
                <td>${formatDate(d.created_at)}</td>
                <td>${isActive ? `<button class="btn btn-small" style="background:var(--danger)" onclick="closeDeposit(${d.id},'${d.deposit_type}')">Close</button>` : (d.closed_at ? '<small>Closed ' + formatDate(d.closed_at) + '</small>' : '-')}</td>
            </tr>`;
        }).join('')}</tbody></table>`;
    } catch (err) { /* no deposits yet */ }
}

async function closeDeposit(id, type) {
    if (!confirm(`Close this ${type}? A 1% penalty on interest rate will apply for premature closure.`)) return;
    showLoading();
    try {
        const data = await api(`/api/deposits/${id}/close`, { method: 'POST' });
        showToast(data.message);
        loadFDList();
        loadBalance();
    } catch (err) { showToast(err.message, 'error'); }
    finally { hideLoading(); }
}

// ═══════════ GOLD ═══════════
async function loadGoldRates() {
    try { const data = await api('/api/gold/rates'); goldRates = data.rates; renderGoldRates(); } catch (e) {}
}
function renderGoldRates() {
    const c = document.getElementById('goldRates');
    if (!c || !Object.keys(goldRates).length) return;
    c.innerHTML = `<div class="gold-rate-cards">${Object.entries(goldRates).map(([k, v]) => `<div class="gold-rate-card"><span class="gold-k">${k}K</span><span class="gold-v">₹${v}/g</span></div>`).join('')}</div>`;
}
function estimateGold() {
    const w = parseFloat(document.getElementById('goldWeight').value) || 0;
    const p = parseInt(document.getElementById('goldPurity').value);
    const rate = goldRates[p];
    const est = document.getElementById('goldEstimate');
    if (w > 0 && rate) { document.getElementById('goldEstValue').textContent = formatCurrency(w * rate); est.style.display = 'flex'; }
    else { est.style.display = 'none'; }
}
async function loadGoldDeposits() {
    renderGoldRates();
    const data = await api('/api/gold/deposits');
    const c = document.getElementById('goldList');
    const summary = document.getElementById('goldSummary');

    const heldDeposits = data.deposits.filter(d => d.status === 'held');
    if (heldDeposits.length) {
        const totalWeight = heldDeposits.reduce((s, d) => s + d.weight_grams, 0);
        const totalValue = heldDeposits.reduce((s, d) => s + (d.weight_grams * (goldRates[d.purity_carat] || 0)), 0);
        document.getElementById('goldTotalWeight').textContent = totalWeight.toFixed(3) + 'g';
        document.getElementById('goldTotalValue').textContent = formatCurrency(totalValue);
        summary.style.display = 'block';
    } else {
        summary.style.display = 'none';
    }

    if (!data.deposits.length) { c.innerHTML = `<p class="empty">${t('gold.no_deposits')}</p>`; return; }
    c.innerHTML = `<table><thead><tr><th>${t('gold.weight')}</th><th>${t('gold.purity')}</th><th>Deposited Value</th><th>Current Value</th><th>Status</th><th>Date</th><th>Actions</th></tr></thead><tbody>${data.deposits.map(d => {
        const currentVal = d.weight_grams * (goldRates[d.purity_carat] || 0);
        const isHeld = d.status === 'held';
        return `<tr>
            <td>${d.weight_grams}g</td>
            <td>${d.purity_carat}K</td>
            <td>${formatCurrency(d.appraised_value)}</td>
            <td class="amount-credit">${formatCurrency(currentVal)}</td>
            <td><span class="status-badge status-${d.status === 'held' ? 'active' : d.status === 'pledged' ? 'pending' : 'closed'}">${d.status}</span></td>
            <td>${formatDate(d.deposited_at)}</td>
            <td class="action-btns">${isHeld ? `<button class="btn btn-small" onclick="withdrawGold(${d.id})">Withdraw</button><button class="btn btn-small btn-outline" onclick="convertGold(${d.id})">Convert ₹</button>` : (d.status === 'pledged' ? '<small>Pledged for loan</small>' : '-')}</td>
        </tr>`;
    }).join('')}</tbody></table>`;
}

async function withdrawGold(id) {
    if (!confirm('Withdraw this gold? You will need to visit the branch to collect.')) return;
    showLoading();
    try {
        const data = await api(`/api/gold/${id}/withdraw`, { method: 'POST' });
        showToast(data.message);
        loadGoldDeposits();
    } catch (err) { showToast(err.message, 'error'); }
    finally { hideLoading(); }
}

async function convertGold(id) {
    if (!confirm('Convert this gold deposit to cash? Current market rate will be applied.')) return;
    showLoading();
    try {
        const data = await api(`/api/gold/${id}/convert`, { method: 'POST' });
        showToast(`${formatCurrency(data.credited_amount)} credited to your account!`);
        loadGoldDeposits();
        loadBalance();
    } catch (err) { showToast(err.message, 'error'); }
    finally { hideLoading(); }
}

// ═══════════ LOANS ═══════════
function showLoanRate() {
    const type = document.getElementById('loanType').value;
    document.getElementById('loanRateInfo').innerHTML = `Interest Rate: <strong>${LOAN_RATES[type]}%</strong> p.a.`;
}

function calcEmiPreview() {
    const P = parseFloat(document.getElementById('loanAmount').value);
    const N = parseInt(document.getElementById('loanTenure').value);
    const type = document.getElementById('loanType').value;
    const R = LOAN_RATES[type];
    const preview = document.getElementById('emiPreview');
    if (!P || P < 1000 || !N || N < 1) { preview.style.display = 'none'; return; }
    const r = R / 12 / 100;
    const emi = r > 0 ? (P * r * Math.pow(1 + r, N)) / (Math.pow(1 + r, N) - 1) : P / N;
    const totalPayable = emi * N;
    const totalInterest = totalPayable - P;
    document.getElementById('previewEmi').textContent = formatCurrency(emi);
    document.getElementById('previewInterest').textContent = formatCurrency(totalInterest);
    document.getElementById('previewTotal').textContent = formatCurrency(totalPayable);
    preview.style.display = 'flex';
}

async function loadLoans() {
    const data = await api('/api/loans');
    const c = document.getElementById('loanList');
    if (!data.loans.length) { c.innerHTML = `<p class="empty">${t('loans.no_loans')}</p>`; return; }
    c.innerHTML = `<table><thead><tr><th>${t('loans.type')}</th><th>Principal</th><th>Rate</th><th>EMI</th><th>Balance Due</th><th>Status</th><th>Actions</th></tr></thead><tbody>${data.loans.map(l => `<tr><td>${l.loan_type}</td><td>${formatCurrency(l.principal)}</td><td>${l.interest_rate}%</td><td>${formatCurrency(l.emi)}</td><td>${formatCurrency(l.balance_due)}</td><td><span class="status-badge status-${l.status}">${l.status}</span></td><td class="action-btns">${l.status === 'approved' ? `<button class="btn btn-small" onclick="repayLoan(${l.id},${l.emi})">Pay EMI</button><button class="btn btn-small btn-outline" onclick="showEmiSchedule(${l.id})">Schedule</button>` : '-'}</td></tr>`).join('')}</tbody></table>`;
}
async function repayLoan(id, emi) {
    showLoading();
    try {
        const data = await api(`/api/loans/${id}/repay`, { method: 'POST', body: { amount: emi } });
        showToast(t('loans.repay_success', { balance: data.balance_due }));
        speakKey('loans.repay_success', { balance: data.balance_due });
        loadLoans();
    } catch (err) { showToast(err.message, 'error'); }
    finally { hideLoading(); }
}
async function showEmiSchedule(id) {
    try {
        const data = await api(`/api/loans/${id}`);
        const l = data.loan;
        document.getElementById('emiModalSubtitle').textContent = `${l.loan_type} Loan | ${formatCurrency(l.principal)} | ${l.interest_rate}% | ${l.tenure_months} months`;

        const schedule = data.schedule || [];
        let rows;
        if (schedule.length) {
            rows = schedule.map(s => `<tr class="${s.paid ? 'row-credit' : ''}">
                <td>${s.month}</td>
                <td>${formatCurrency(s.emi)}</td>
                <td>${formatCurrency(s.principal)}</td>
                <td>${formatCurrency(s.interest)}</td>
                <td>${formatCurrency(s.outstanding)}</td>
                <td>${s.paid ? '<span class="status-badge status-active">Paid</span>' : '<span class="status-badge status-pending">Pending</span>'}</td>
            </tr>`);
            document.getElementById('emiSchedule').innerHTML = `<table><thead><tr><th>#</th><th>EMI</th><th>Principal</th><th>Interest</th><th>Outstanding</th><th>Status</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
        } else {
            const frows = [];
            let bal = l.emi * l.tenure_months;
            let remaining = bal;
            for (let i = 1; i <= l.tenure_months; i++) {
                remaining -= l.emi;
                if (remaining < 0) remaining = 0;
                const paid = data.repayments.find((r, idx) => idx === i - 1);
                frows.push(`<tr class="${paid ? 'row-credit' : ''}"><td>${i}</td><td>${formatCurrency(l.emi)}</td><td>${formatCurrency(remaining)}</td><td>${paid ? '<span class="status-badge status-active">Paid</span>' : '<span class="status-badge status-pending">Pending</span>'}</td></tr>`);
            }
            document.getElementById('emiSchedule').innerHTML = `<table><thead><tr><th>#</th><th>EMI Amount</th><th>Remaining</th><th>Status</th></tr></thead><tbody>${frows.join('')}</tbody></table>`;
        }
        document.getElementById('emiModal').style.display = 'flex';
    } catch (err) { showToast(err.message, 'error'); }
}
function closeEmiModal() { document.getElementById('emiModal').style.display = 'none'; }

async function checkCibil() {
    const modal = document.getElementById('cibilModal');
    const scoreEl = document.getElementById('cibilScoreVal');
    const labelEl = document.getElementById('cibilScoreLabel');
    const arc = document.getElementById('cibilArc');
    const factorsEl = document.getElementById('cibilFactors');

    // Reset
    scoreEl.textContent = '--';
    labelEl.textContent = 'Calculating...';
    arc.style.strokeDashoffset = '251';
    factorsEl.innerHTML = '';
    modal.style.display = 'flex';

    // Fetch real data to compute score
    let score = 650;
    try {
        const [bal, txData, loanData] = await Promise.all([
            api('/api/balance'),
            api('/api/transactions?limit=50'),
            api('/api/loans')
        ]);

        const balance = bal.accounts?.[0]?.balance || 0;
        const txs = txData.transactions || [];
        const loans = loanData.loans || [];

        // Scoring logic based on account data
        score = 300;
        // Balance factor (up to 150 pts)
        score += Math.min(150, Math.floor(balance / 1000));
        // Transaction history factor (up to 150 pts)
        score += Math.min(150, txs.length * 5);
        // Active loans — penalise overdue (up to 100 pts)
        const activeLoans = loans.filter(l => l.status === 'active');
        score += activeLoans.length === 0 ? 100 : Math.max(0, 100 - activeLoans.length * 20);
        // Repayment discipline (up to 200 pts)
        const closedLoans = loans.filter(l => l.status === 'closed');
        score += Math.min(200, closedLoans.length * 50);

        score = Math.min(900, Math.max(300, score));
    } catch(e) {
        score = Math.floor(Math.random() * 300) + 600; // demo fallback
    }

    // Animate after short delay
    setTimeout(() => {
        scoreEl.textContent = score;
        const pct = (score - 300) / 600; // 0-1 over 300-900
        arc.style.strokeDashoffset = 251 - (251 * pct);

        if (score >= 750) { labelEl.textContent = 'Excellent — Eligible for best rates'; labelEl.style.color = 'var(--success)'; }
        else if (score >= 700) { labelEl.textContent = 'Good — Likely to be approved'; labelEl.style.color = 'var(--accent)'; }
        else if (score >= 550) { labelEl.textContent = 'Fair — May be approved with conditions'; labelEl.style.color = 'var(--warning)'; }
        else { labelEl.textContent = 'Poor — Work on improving your score'; labelEl.style.color = 'var(--danger)'; }

        const factors = [
            { label: 'Payment History', pct: Math.min(100, Math.round(pct * 110)) },
            { label: 'Credit Utilisation', pct: Math.min(100, Math.round((1 - pct * 0.4) * 100)) },
            { label: 'Account Age', pct: Math.min(100, Math.round(pct * 90 + 10)) },
            { label: 'Loan Mix', pct: Math.min(100, Math.round(pct * 80 + 20)) },
        ];
        factorsEl.innerHTML = factors.map(f => `
            <div class="cibil-factor">
                <div style="flex:1">
                    <div style="display:flex;justify-content:space-between;margin-bottom:.3rem">
                        <span>${f.label}</span><span style="font-weight:700">${f.pct}%</span>
                    </div>
                    <div style="height:4px;border-radius:2px;background:var(--border);overflow:hidden">
                        <div style="height:100%;width:0;border-radius:2px;background:var(--gradient);transition:width 1.2s ease" data-w="${f.pct}%"></div>
                    </div>
                </div>
            </div>
        `).join('');
        // Trigger bar animations
        setTimeout(() => {
            factorsEl.querySelectorAll('[data-w]').forEach(el => el.style.width = el.dataset.w);
        }, 50);
    }, 800);
}

// ═══════════ TRANSFER (with OTP, beneficiaries, success/failure screens) ═══════════
async function loadBeneficiaries() {
    try {
        const data = await api('/api/beneficiaries');
        const container = document.getElementById('savedBeneficiaries');
        const chips = document.getElementById('beneficiaryChips');
        if (data.beneficiaries.length) {
            container.style.display = 'block';
            chips.innerHTML = data.beneficiaries.map(b => `<button type="button" class="chip beneficiary-chip" onclick="selectBeneficiary('${b.account_number}','${b.name || ''}','${b.ifsc || ''}')">${b.name || b.account_number}<small>${b.account_number}</small></button>`).join('');
        } else { container.style.display = 'none'; }
    } catch(e) {}
}
function selectBeneficiary(acc, name, ifsc) {
    document.getElementById('transferTo').value = acc;
    document.getElementById('transferName').value = name;
    document.getElementById('transferIFSC').value = ifsc;
}
function resetTransferForm() {
    document.getElementById('transferFormWrap').style.display = 'block';
    document.getElementById('transferSuccess').style.display = 'none';
    document.getElementById('transferFailure').style.display = 'none';
    document.getElementById('transferOtpWrap').style.display = 'none';
    document.getElementById('transferForm').reset();
    pendingTransfer = null;
}
function setupTransferModeSelector() {
    document.querySelectorAll('.mode-option input').forEach(radio => {
        radio.addEventListener('change', () => {
            document.querySelectorAll('.mode-option').forEach(o => o.classList.remove('active'));
            radio.closest('.mode-option').classList.add('active');
        });
    });
}

function setupTransferOtpBoxes() {
    const boxes = document.querySelectorAll('.transfer-otp-box');
    boxes.forEach((box, i) => {
        box.addEventListener('input', (e) => {
            if (e.target.value && i < boxes.length - 1) boxes[i + 1].focus();
        });
        box.addEventListener('keydown', (e) => {
            if (e.key === 'Backspace' && !e.target.value && i > 0) boxes[i - 1].focus();
        });
    });
}

function getTransferOtp() {
    return Array.from(document.querySelectorAll('.transfer-otp-box')).map(b => b.value).join('');
}

async function confirmTransferOtp() {
    const otp = getTransferOtp();
    if (otp.length !== 6) { showToast('Enter complete 6-digit OTP', 'error'); return; }
    if (!pendingTransfer) return;

    showLoading();
    try {
        const data = await api('/api/transfer', { method: 'POST', body: { ...pendingTransfer, otp } });

        if (document.getElementById('saveBeneficiary').checked) {
            const name = document.getElementById('transferName').value;
            const ifsc = document.getElementById('transferIFSC').value;
            api('/api/beneficiaries', { method: 'POST', body: { account_number: pendingTransfer.to_account_number, name, ifsc } }).catch(() => {});
        }

        const txId = 'TXN' + String(data.transaction_id).padStart(8, '0');
        document.getElementById('txSuccessAmt').textContent = formatCurrency(pendingTransfer.amount);
        document.getElementById('txSuccessTo').textContent = pendingTransfer.to_account_number;
        document.getElementById('txSuccessName').textContent = pendingTransfer.recipient_name || document.getElementById('transferName').value || '-';
        document.getElementById('txSuccessMode').textContent = pendingTransfer.mode;
        document.getElementById('txSuccessId').textContent = txId;
        document.getElementById('txSuccessDate').textContent = new Date().toLocaleString();
        document.getElementById('txSuccessBalance').textContent = formatCurrency(data.balance);

        document.getElementById('transferOtpWrap').style.display = 'none';
        document.getElementById('transferSuccess').style.display = 'block';

        showToast(t('transfer.success', { amount: pendingTransfer.amount, balance: data.balance }));
        speakKey('transfer.success', { amount: pendingTransfer.amount, balance: data.balance });
        loadBalance();
    } catch (err) {
        document.getElementById('transferOtpWrap').style.display = 'none';
        document.getElementById('transferFailureMsg').textContent = err.message;
        document.getElementById('transferFailure').style.display = 'block';
    }
    finally { hideLoading(); }
}

function cancelTransferOtp() {
    document.getElementById('transferOtpWrap').style.display = 'none';
    document.getElementById('transferFormWrap').style.display = 'block';
    pendingTransfer = null;
    document.querySelectorAll('.transfer-otp-box').forEach(b => { b.value = ''; });
}

function retryTransfer() {
    document.getElementById('transferFailure').style.display = 'none';
    document.getElementById('transferFormWrap').style.display = 'block';
}

// ═══════════ HISTORY (filters, search, sort, export, pagination, detail) ═══════════
async function loadHistory() {
    showLoading();
    const data = await api('/api/transactions');
    allTransactions = data.transactions;
    historyPage = 1;
    filterHistory();
    hideLoading();
}
function filterHistory() {
    const search = (document.getElementById('historySearch').value || '').toLowerCase();
    const typeFilter = document.getElementById('historyTypeFilter').value;
    const sortOrder = document.getElementById('historySortOrder').value;
    const fromDate = document.getElementById('historyFromDate').value;
    const toDate = document.getElementById('historyToDate').value;
    let filtered = allTransactions;
    if (search) filtered = filtered.filter(tx => (tx.description || '').toLowerCase().includes(search) || tx.type.includes(search) || String(tx.amount).includes(search));
    if (typeFilter) filtered = filtered.filter(tx => tx.type === typeFilter);
    if (fromDate) filtered = filtered.filter(tx => tx.created_at >= fromDate);
    if (toDate) filtered = filtered.filter(tx => tx.created_at <= toDate + 'T23:59:59');
    if (sortOrder === 'oldest') filtered = [...filtered].reverse();
    const total = filtered.length;
    const totalPages = Math.ceil(total / HISTORY_PAGE_SIZE) || 1;
    if (historyPage > totalPages) historyPage = totalPages;
    const start = (historyPage - 1) * HISTORY_PAGE_SIZE;
    const page = filtered.slice(start, start + HISTORY_PAGE_SIZE);
    const c = document.getElementById('historyTable');
    if (!page.length) { c.innerHTML = `<p class="empty">${t('history.no_transactions')}</p>`; document.getElementById('historyPagination').innerHTML = ''; return; }
    c.innerHTML = `<table><thead><tr><th>ID</th><th>${t('history.date')}</th><th>${t('history.type')}</th><th>${t('history.amount')}</th><th>${t('history.balance')}</th><th>${t('history.description')}</th></tr></thead><tbody>${page.map(tx => { const cr = tx.type === 'deposit' || tx.type === 'transfer_in'; return `<tr class="${cr ? 'row-credit' : 'row-debit'}" style="cursor:pointer" onclick='showTxDetail(${JSON.stringify(tx)})'><td class="tx-id">TXN${String(tx.id).padStart(8,'0')}</td><td>${formatDate(tx.created_at)}</td><td><span class="tx-type-badge ${cr ? 'badge-credit' : 'badge-debit'}">${tx.type.replace(/_/g, ' ')}</span></td><td class="${cr ? 'amount-credit' : 'amount-debit'}">${cr ? '+' : '-'}${formatCurrency(tx.amount)}</td><td>${formatCurrency(tx.balance_after)}</td><td>${tx.description || '-'}</td></tr>`; }).join('')}</tbody></table>`;
    const paginationInfo = `Showing ${start + 1}-${Math.min(start + HISTORY_PAGE_SIZE, total)} of ${total}`;
    document.getElementById('historyPagination').innerHTML = `<span class="page-info">${paginationInfo}</span>` + (totalPages > 1 ? `<button class="btn btn-secondary" ${historyPage <= 1 ? 'disabled' : ''} onclick="historyPage--;filterHistory()">Prev</button><span class="page-info">Page ${historyPage} of ${totalPages}</span><button class="btn btn-secondary" ${historyPage >= totalPages ? 'disabled' : ''} onclick="historyPage++;filterHistory()">Next</button>` : '');
}

function showTxDetail(tx) {
    const cr = tx.type === 'deposit' || tx.type === 'transfer_in';
    document.getElementById('txDetailBody').innerHTML = `
        <div class="tx-detail-icon ${cr ? 'tx-credit' : 'tx-debit'}">${getTypeIcon(tx.type)}</div>
        <div class="tx-detail-amount ${cr ? 'amount-credit' : 'amount-debit'}">${cr ? '+' : '-'}${formatCurrency(tx.amount)}</div>
        <div class="tx-detail-rows">
            <div class="profile-row"><strong>Transaction ID</strong><span class="tx-id">TXN${String(tx.id).padStart(8, '0')}</span></div>
            <div class="profile-row"><strong>Type</strong><span><span class="tx-type-badge ${cr ? 'badge-credit' : 'badge-debit'}">${tx.type.replace(/_/g, ' ')}</span></span></div>
            <div class="profile-row"><strong>Date & Time</strong><span>${new Date(tx.created_at).toLocaleString()}</span></div>
            <div class="profile-row"><strong>Status</strong><span class="status-badge status-active">Completed</span></div>
            <div class="profile-row"><strong>Balance After</strong><span>${formatCurrency(tx.balance_after)}</span></div>
            <div class="profile-row"><strong>Description</strong><span>${tx.description || '-'}</span></div>
            ${tx.ref_account ? `<div class="profile-row"><strong>Reference Account</strong><span>${tx.ref_account}</span></div>` : ''}
        </div>`;
    document.getElementById('txDetailModal').style.display = 'flex';
}
function closeTxDetail() { document.getElementById('txDetailModal').style.display = 'none'; }

function exportHistory() {
    if (!allTransactions.length) return;
    const rows = [['Transaction ID', 'Date', 'Type', 'Amount', 'Balance After', 'Description']];
    allTransactions.forEach(tx => rows.push(['TXN' + String(tx.id).padStart(8, '0'), tx.created_at, tx.type, tx.amount, tx.balance_after, tx.description || '']));
    const csv = rows.map(r => r.map(c => `"${c}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `transactions_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
}

function exportHistoryPDF() {
    if (!allTransactions.length) return;
    const w = window.open('', '_blank');
    const rows = allTransactions.map(tx => {
        const cr = tx.type === 'deposit' || tx.type === 'transfer_in';
        return `<tr><td>TXN${String(tx.id).padStart(8,'0')}</td><td>${formatDate(tx.created_at)}</td><td>${tx.type.replace(/_/g,' ')}</td><td style="color:${cr?'#0f766e':'#dc2626'}">${cr?'+':'-'}${formatCurrency(tx.amount)}</td><td>${formatCurrency(tx.balance_after)}</td><td>${tx.description||'-'}</td></tr>`;
    }).join('');
    w.document.write(`<html><head><title>Transaction History</title><style>body{font-family:sans-serif;padding:20px}h2{text-align:center;color:#0f172a}table{width:100%;border-collapse:collapse;margin-top:20px}th,td{border:1px solid #e2e8f0;padding:8px;text-align:left;font-size:13px}th{background:#f1f5f9;color:#475569;font-size:11px;text-transform:uppercase}p{color:#64748b;font-size:13px}</style></head><body><h2>SmartBank Rural - Transaction History</h2><p><strong>${userData.full_name}</strong> | Account: ${userData.account_number} | Generated: ${new Date().toLocaleString()}</p><table><thead><tr><th>ID</th><th>Date</th><th>Type</th><th>Amount</th><th>Balance</th><th>Description</th></tr></thead><tbody>${rows}</tbody></table></body></html>`);
    w.document.close();
    setTimeout(() => w.print(), 300);
}

// ═══════════ SERVICES ═══════════
async function loadServiceRequests() {
    const data = await api('/api/services/requests');
    const c = document.getElementById('serviceList');
    if (!data.requests.length) { c.innerHTML = `<p class="empty">${t('services.no_requests')}</p>`; return; }
    c.innerHTML = `<table><thead><tr><th>Type</th><th>${t('services.details')}</th><th>Status</th><th>Date</th></tr></thead><tbody>${data.requests.map(r => `<tr><td>${r.type.replace(/_/g, ' ')}</td><td>${r.details || '-'}</td><td><span class="status-badge status-${r.status}">${r.status}</span></td><td>${formatDate(r.created_at)}</td></tr>`).join('')}</tbody></table>`;
}
const SERVICE_LABELS = { aadhaar_link: 'services.aadhaar_number', bill_payment: 'services.bill_details', kyc_update: 'services.details', atm_card: 'services.details' };
const SERVICE_TITLES = { kyc_update: 'services.kyc', aadhaar_link: 'services.aadhaar', atm_card: 'services.atm', bill_payment: 'services.bill' };
const KYC_DOCS = {
    aadhaar: {
        note: 'Aadhaar is the primary KYC document. Links your bank account for DBT benefits.',
        fields: [
            { id: 'kycNum', label: 'Aadhaar Number', type: 'text', placeholder: 'XXXX XXXX XXXX', maxlength: 14 },
            { id: 'kycMobile', label: 'Registered Mobile', type: 'tel', placeholder: '10-digit mobile', maxlength: 10 },
            { id: 'kycDob', label: 'Date of Birth', type: 'date' },
        ]
    },
    pan: {
        note: 'PAN is mandatory for transactions above ₹50,000 and for income tax purposes.',
        fields: [
            { id: 'kycNum', label: 'PAN Number', type: 'text', placeholder: 'ABCDE1234F', maxlength: 10 },
            { id: 'kycName', label: 'Name as on PAN', type: 'text', placeholder: 'Full Name' },
            { id: 'kycDob', label: 'Date of Birth', type: 'date' },
        ]
    },
    passport: {
        note: 'Passport is accepted as both identity and address proof for KYC.',
        fields: [
            { id: 'kycNum', label: 'Passport Number', type: 'text', placeholder: 'A1234567' },
            { id: 'kycName', label: 'Name as on Passport', type: 'text', placeholder: 'Full Name' },
            { id: 'kycExpiry', label: 'Expiry Date', type: 'date' },
        ]
    },
    voter: {
        note: 'Voter ID (EPIC) is valid as identity proof. Address proof may be needed separately.',
        fields: [
            { id: 'kycNum', label: 'Voter ID Number', type: 'text', placeholder: 'ABC1234567' },
            { id: 'kycName', label: 'Name as on Voter ID', type: 'text', placeholder: 'Full Name' },
            { id: 'kycDob', label: 'Date of Birth', type: 'date' },
        ]
    },
    driving: {
        note: 'Driving Licence is valid as both identity and address proof.',
        fields: [
            { id: 'kycNum', label: 'Licence Number', type: 'text', placeholder: 'DL-XXXXXXXXXXXXXX' },
            { id: 'kycName', label: 'Name as on Licence', type: 'text', placeholder: 'Full Name' },
            { id: 'kycExpiry', label: 'Expiry Date', type: 'date' },
        ]
    }
};

function showKycModal() {
    document.getElementById('kycModal').style.display = 'flex';
    speak('KYC Update. Select your document type from the dropdown.');
    selectKycDoc('aadhaar');
}
function closeKycModal() { document.getElementById('kycModal').style.display = 'none'; }

function selectKycDoc(doc) {
    document.getElementById('kycDocType').value = doc;
    const sel = document.getElementById('kycDocSelect');
    if (sel) sel.value = doc;
    const cfg = KYC_DOCS[doc];
    document.getElementById('kycNote').textContent = cfg.note;
    document.getElementById('kycFields').innerHTML = cfg.fields.map(f => `
        <div class="form-group">
            <label>${f.label}</label>
            <input type="${f.type}" id="${f.id}_${doc}" ${f.placeholder ? `placeholder="${f.placeholder}"` : ''} ${f.maxlength ? `maxlength="${f.maxlength}"` : ''} required>
        </div>
    `).join('');
}

async function submitKyc(e) {
    e.preventDefault();
    const doc = document.getElementById('kycDocType').value;
    const cfg = KYC_DOCS[doc];
    const details = cfg.fields.map(f => {
        const el = document.getElementById(`${f.id}_${doc}`);
        return `${f.label}: ${el ? el.value : ''}`;
    }).join(' | ');
    try {
        await api('/api/services/request', { method: 'POST', body: { type: 'kyc_update', details: `${doc.toUpperCase()} KYC — ${details}` } });
        closeKycModal();
        showToast('KYC request submitted successfully', 'success');
        loadServiceRequests();
    } catch(err) { showToast(err.message, 'error'); }
}

function showServiceForm(type) { document.getElementById('serviceType').value = type; document.getElementById('serviceModalTitle').textContent = t(SERVICE_TITLES[type] || 'services.title'); document.getElementById('serviceLabel').textContent = t(SERVICE_LABELS[type] || 'services.details'); document.getElementById('serviceDetails').value = ''; document.getElementById('serviceModal').style.display = 'flex'; speak(t(SERVICE_TITLES[type] || 'services.title')); }
function closeServiceModal() { document.getElementById('serviceModal').style.display = 'none'; }
function showPanModal() { document.getElementById('panModal').style.display = 'flex'; speak('PAN Card Linking. Enter your PAN number and date of birth.'); }
function closePanModal() { document.getElementById('panModal').style.display = 'none'; document.getElementById('panForm').reset(); }
function showAadhaarModal() { document.getElementById('aadhaarModal').style.display = 'flex'; speak('Aadhaar Linking. Enter your 12-digit Aadhaar number.'); }
function closeAadhaarModal() { document.getElementById('aadhaarModal').style.display = 'none'; document.getElementById('aadhaarForm').reset(); }
function showComplaintModal() { document.getElementById('complaintModal').style.display = 'flex'; speak('Complaint or Grievance. Select category and describe your issue.'); }
function closeComplaintModal() { document.getElementById('complaintModal').style.display = 'none'; document.getElementById('complaintForm').reset(); }
async function submitService(type) {
    showLoading();
    try { await api('/api/services/request', { method: 'POST', body: { type } }); showToast(t('services.success')); speakKey('services.success'); loadServiceRequests(); } catch (err) { showToast(err.message, 'error'); }
    finally { hideLoading(); }
}
function openStatement() { document.getElementById('statementModal').style.display = 'flex'; document.getElementById('statementContent').innerHTML = ''; speak('Bank Statement. Select a date range and click Fetch Statement.'); }
function closeStatementModal() { document.getElementById('statementModal').style.display = 'none'; }
async function fetchStatement() {
    const from = document.getElementById('stmtFrom').value, to = document.getElementById('stmtTo').value;
    let url = '/api/statement?';
    if (from) url += `from=${from}&`;
    if (to) url += `to=${to}`;
    showLoading();
    const data = await api(url);
    hideLoading();
    const c = document.getElementById('statementContent');
    if (!data.statement.length) { c.innerHTML = `<p class="empty">${t('history.no_transactions')}</p>`; return; }
    c.innerHTML = `<div id="printArea"><h2 style="text-align:center">SmartBank Rural</h2><p><strong>${userData.full_name}</strong> | ${t('common.account_number', { number: userData.account_number })}</p><table><thead><tr><th>${t('history.date')}</th><th>${t('history.type')}</th><th>${t('history.amount')}</th><th>${t('history.balance')}</th><th>${t('history.description')}</th></tr></thead><tbody>${data.statement.map(tx => `<tr><td>${formatDate(tx.created_at)}</td><td>${tx.type}</td><td>${formatCurrency(tx.amount)}</td><td>${formatCurrency(tx.balance_after)}</td><td>${tx.description || '-'}</td></tr>`).join('')}</tbody></table></div>`;
}
function printStatement() { const c = document.getElementById('printArea'); if (!c) return; const w = window.open('', '_blank'); w.document.write(`<html><head><title>Bank Statement</title><style>body{font-family:sans-serif;padding:20px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #ccc;padding:8px;text-align:left}th{background:#f5f5f5}</style></head><body>${c.innerHTML}</body></html>`); w.document.close(); w.print(); }

// ═══════════ PROFILE ═══════════
function loadProfile() {
    if (!userData) return;
    const accStatus = 'active';
    const avatar = document.getElementById('profileAvatar');
    if (userData.profile_photo) {
        avatar.innerHTML = `<img src="${userData.profile_photo}" alt="Profile" style="width:100%;height:100%;object-fit:cover;border-radius:50%">`;
    }
    // Populate name badge in the left panel
    const nameDisplay = document.getElementById('profileNameDisplay');
    const accDisplay = document.getElementById('profileAccDisplay');
    if (nameDisplay) nameDisplay.textContent = userData.full_name;
    if (accDisplay) accDisplay.textContent = 'Acc: ' + userData.account_number;

    const items = [
        { label: 'Full Name',       value: userData.full_name },
        { label: 'Phone',           value: userData.phone },
        { label: 'Email',           value: userData.email || '-' },
        { label: 'Date of Birth',   value: userData.dob || '-' },
        { label: 'Account Number',  value: `<span style="font-family:var(--font-mono)">${userData.account_number}</span>` },
        { label: 'Account Status',  value: `<span class="status-badge status-active">${accStatus}</span>` },
        { label: 'KYC Status',      value: `<span class="status-badge status-${userData.kyc_status === 'verified' ? 'verified' : 'unverified'}">${userData.kyc_status}</span>` },
        { label: 'PAN',             value: userData.pan || 'Not linked' },
        { label: 'Aadhaar',         value: userData.aadhaar ? '●●●● ●●●● ' + userData.aadhaar.slice(-4) : 'Not linked' },
        { label: 'Language',        value: ({en:'English',te:'Telugu',hi:'Hindi'})[userData.preferred_lang] || userData.preferred_lang },
        { label: 'Address',         value: userData.address || '-' },
        { label: 'Member Since',    value: formatDate(userData.created_at) },
    ];
    document.getElementById('profileDetails').innerHTML = items.map(it =>
        `<div class="profile-detail-item"><strong>${it.label}</strong><span>${it.value}</span></div>`
    ).join('');
}
function toggleProfileEdit() {
    const card = document.getElementById('profileEditCard');
    const show = card.style.display === 'none';
    card.style.display = show ? 'block' : 'none';
    document.getElementById('passwordChangeCard').style.display = 'none';
    if (show) {
        document.getElementById('editName').value = userData.full_name;
        document.getElementById('editEmail').value = userData.email || '';
        document.getElementById('editDob').value = userData.dob || '';
        document.getElementById('editAddress').value = userData.address || '';
        document.getElementById('editLang').value = userData.preferred_lang || 'en';
    }
}
function togglePasswordChange() {
    const card = document.getElementById('passwordChangeCard');
    const show = card.style.display === 'none';
    card.style.display = show ? 'block' : 'none';
    document.getElementById('profileEditCard').style.display = 'none';
    if (show) document.getElementById('passwordChangeForm').reset();
}

async function uploadProfilePhoto(input) {
    const file = input.files[0];
    if (!file) return;
    if (file.size > 512 * 1024) { showToast('Photo must be under 512KB', 'error'); return; }
    const reader = new FileReader();
    reader.onload = async (e) => {
        const dataUrl = e.target.result;
        showLoading();
        try {
            await api('/api/auth/profile/update', { method: 'POST', body: { profile_photo: dataUrl } });
            userData.profile_photo = dataUrl;
            document.getElementById('profileAvatar').innerHTML = `<img src="${dataUrl}" alt="Profile" style="width:100%;height:100%;object-fit:cover;border-radius:50%">`;
            showToast('Profile photo updated!');
        } catch (err) { showToast(err.message, 'error'); }
        finally { hideLoading(); }
    };
    reader.readAsDataURL(file);
}

// ═══════════ ALL FORMS ═══════════
function setupForms() {
    // Cash deposit
    document.getElementById('depositForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        showLoading();
        try {
            const amount = parseFloat(document.getElementById('depositAmount').value);
            const data = await api('/api/deposit', { method: 'POST', body: { amount, account_id: accountId } });
            showToast(t('deposit.success', { amount, balance: data.balance })); speakKey('deposit.success', { amount, balance: data.balance });
            document.getElementById('depositAmount').value = ''; loadBalance();
        } catch (err) { showToast(err.message, 'error'); }
        finally { hideLoading(); }
    });
    // FD
    document.getElementById('fdForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        showLoading();
        try {
            const nominee_name = document.getElementById('fdNominee').value;
            const data = await api('/api/deposits/fd/create', { method: 'POST', body: { amount: parseFloat(document.getElementById('fdAmount').value), tenure_months: parseInt(document.getElementById('fdTenure').value), account_id: accountId, nominee_name } });
            showToast(`FD created! Maturity: ${formatCurrency(data.maturity_value)} @ ${data.interest_rate}%`);
            document.getElementById('fdForm').reset(); document.getElementById('fdPreview').style.display = 'none'; loadFDList(); loadBalance();
        } catch (err) { showToast(err.message, 'error'); }
        finally { hideLoading(); }
    });
    // RD
    document.getElementById('rdForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        showLoading();
        try {
            const nominee_name = document.getElementById('rdNominee').value;
            const auto_debit = document.getElementById('rdAutoDebit').checked;
            const data = await api('/api/deposits/rd/create', { method: 'POST', body: { monthly_amount: parseFloat(document.getElementById('rdAmount').value), tenure_months: parseInt(document.getElementById('rdTenure').value), account_id: accountId, nominee_name, auto_debit } });
            showToast(`RD created! Maturity: ${formatCurrency(data.maturity_value)} @ ${data.interest_rate}%`);
            document.getElementById('rdForm').reset(); loadFDList();
        } catch (err) { showToast(err.message, 'error'); }
        finally { hideLoading(); }
    });
    // Transfer with OTP flow
    const transferTo = document.getElementById('transferTo');
    transferTo.addEventListener('input', () => {
        const hint = document.getElementById('transferToHint');
        hint.textContent = transferTo.value.length > 0 && transferTo.value.length < 12 ? 'Account number must be 12 digits' : '';
        hint.className = 'field-hint ' + (transferTo.value.length > 0 && transferTo.value.length < 12 ? 'hint-error' : '');
    });
    document.getElementById('transferForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = document.getElementById('transferBtn');
        btn.disabled = true; btn.textContent = 'Verifying...';
        showLoading();
        try {
            const amount = parseFloat(document.getElementById('transferAmount').value);
            const to = document.getElementById('transferTo').value;
            const remarks = document.getElementById('transferRemarks').value;
            const mode = document.querySelector('input[name="transferMode"]:checked').value;

            // Step 1: Request OTP
            const verifyData = await api('/api/transfer/verify', { method: 'POST', body: { amount, to_account_number: to, account_id: accountId } });

            pendingTransfer = { amount, to_account_number: to, account_id: accountId, remarks, mode, recipient_name: verifyData.recipient_name };

            // Show OTP screen
            document.getElementById('transferFormWrap').style.display = 'none';
            document.getElementById('transferOtpWrap').style.display = 'block';
            document.getElementById('transferOtpInfo').textContent = `Sending ${formatCurrency(amount)} to ${verifyData.recipient_name || to}. Enter OTP to confirm.`;
            document.querySelectorAll('.transfer-otp-box').forEach(b => { b.value = ''; });
            document.querySelector('.transfer-otp-box').focus();

            if (verifyData.otp_demo) {
                const demo = document.getElementById('transferOtpDemo');
                demo.textContent = `Demo OTP: ${verifyData.otp_demo}`;
                demo.style.display = 'inline-block';
            }
        } catch (err) {
            showToast(err.message, 'error');
        }
        finally { btn.disabled = false; btn.textContent = 'Transfer Funds'; hideLoading(); }
    });
    // Gold
    document.getElementById('goldForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        showLoading();
        try {
            const data = await api('/api/gold/deposit', { method: 'POST', body: { weight_grams: parseFloat(document.getElementById('goldWeight').value), purity_carat: parseInt(document.getElementById('goldPurity').value) } });
            showToast(t('gold.success', { value: data.appraised_value })); speakKey('gold.success', { value: data.appraised_value });
            document.getElementById('goldForm').reset(); document.getElementById('goldEstimate').style.display = 'none'; loadGoldDeposits();
        } catch (err) { showToast(err.message, 'error'); }
        finally { hideLoading(); }
    });
    // Loan
    document.getElementById('loanForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        showLoading();
        try {
            const data = await api('/api/loans/apply', { method: 'POST', body: { loan_type: document.getElementById('loanType').value, principal: parseFloat(document.getElementById('loanAmount').value), tenure_months: parseInt(document.getElementById('loanTenure').value) } });
            showToast(t('loans.success', { emi: data.emi, rate: data.interest_rate })); speakKey('loans.success', { emi: data.emi, rate: data.interest_rate });
            document.getElementById('loanForm').reset(); document.getElementById('emiPreview').style.display = 'none'; loadLoans();
        } catch (err) { showToast(err.message, 'error'); }
        finally { hideLoading(); }
    });
    // Service forms
    document.getElementById('serviceForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        showLoading();
        try { await api('/api/services/request', { method: 'POST', body: { type: document.getElementById('serviceType').value, details: document.getElementById('serviceDetails').value } }); showToast(t('services.success')); speakKey('services.success'); closeServiceModal(); loadServiceRequests(); } catch (err) { showToast(err.message, 'error'); }
        finally { hideLoading(); }
    });
    document.getElementById('panForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        showLoading();
        try { const pan = document.getElementById('panNumber').value.toUpperCase(); await api('/api/services/request', { method: 'POST', body: { type: 'pan_link', details: `PAN: ${pan}, DOB: ${document.getElementById('panDob').value}, Name: ${document.getElementById('panFullName').value}` } }); showToast(t('services.success')); closePanModal(); loadServiceRequests(); } catch (err) { showToast(err.message, 'error'); }
        finally { hideLoading(); }
    });
    document.getElementById('aadhaarForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        showLoading();
        try { await api('/api/services/request', { method: 'POST', body: { type: 'aadhaar_link', details: `Aadhaar: ${document.getElementById('aadhaarNumber').value}, Mobile: ${document.getElementById('aadhaarMobile').value}` } }); showToast(t('services.success')); closeAadhaarModal(); loadServiceRequests(); } catch (err) { showToast(err.message, 'error'); }
        finally { hideLoading(); }
    });
    document.getElementById('complaintForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        showLoading();
        try { await api('/api/services/request', { method: 'POST', body: { type: 'complaint', details: `[${document.getElementById('complaintCategory').value}] ${document.getElementById('complaintText').value}${document.getElementById('complaintPhone').value ? ' | Contact: ' + document.getElementById('complaintPhone').value : ''}` } }); showToast(t('services.success')); closeComplaintModal(); loadServiceRequests(); } catch (err) { showToast(err.message, 'error'); }
        finally { hideLoading(); }
    });
    // Profile edit
    document.getElementById('profileEditForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        showLoading();
        try {
            const newLang = document.getElementById('editLang').value;
            await api('/api/auth/profile/update', { method: 'POST', body: { full_name: document.getElementById('editName').value, email: document.getElementById('editEmail').value, address: document.getElementById('editAddress').value, dob: document.getElementById('editDob').value, preferred_lang: newLang } });
            if (newLang !== getLang()) { loadLanguage(newLang); }
            showToast('Profile updated'); toggleProfileEdit();
            const data = await api('/api/auth/me'); userData = data.user; loadProfile(); document.getElementById('welcomeMsg').textContent = t('common.welcome', { name: userData.full_name });
        } catch (err) { showToast(err.message, 'error'); }
        finally { hideLoading(); }
    });
    // Change password
    document.getElementById('passwordChangeForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const newPw = document.getElementById('newPassword').value;
        const confirmPw = document.getElementById('confirmNewPassword').value;
        if (newPw !== confirmPw) { showToast('Passwords do not match', 'error'); return; }
        showLoading();
        try {
            await api('/api/auth/change-password', { method: 'POST', body: { current_password: document.getElementById('currentPassword').value, new_password: newPw } });
            showToast('Password changed successfully');
            togglePasswordChange();
        } catch (err) { showToast(err.message, 'error'); }
        finally { hideLoading(); }
    });
}

// ═══════════ UTILS ═══════════
function closeSidebar() { document.getElementById('sidebar').classList.remove('open'); document.getElementById('sidebarOverlay').classList.remove('active'); }
function setAmount(id, val) { document.getElementById(id).value = val; }
function toggleSoundBtn() {
    window._soundEnabled = !window._soundEnabled;
    localStorage.setItem('soundEnabled', window._soundEnabled);
    const icon = document.getElementById('soundIcon');
    if (icon) icon.innerHTML = window._soundEnabled
        ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M19.07 4.93a10 10 0 010 14.14M15.54 8.46a5 5 0 010 7.07"/></svg>'
        : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';
    if (window._soundEnabled) speak('Voice narration on');
}
function toggleHelpChat() { const p = document.getElementById('helpPanel'); p.style.display = p.style.display === 'none' ? 'flex' : 'none'; }
const HELP_ANSWERS = { transfer: 'Go to "Fund Transfer", enter recipient account, amount, and click Transfer. You will receive an OTP to confirm.', loan: 'Go to "Loan Management", pick type, enter amount and tenure, then Apply.', gold: 'Go to "Gold Deposit", enter weight and purity. Value is calculated automatically. You can also withdraw or convert gold to cash.', contact: 'Call 1800-XXX-XXXX (toll free) or file a complaint from Bank Services.' };
function helpAction(type) { const r = document.getElementById('helpResponse'); r.textContent = HELP_ANSWERS[type] || ''; speak(HELP_ANSWERS[type] || ''); }
